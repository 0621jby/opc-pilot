import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { AppError } from "../../lib/errors";
import { entityId, hash, objectId, type Repository } from "./config";

const maxFiles = 2400;
const maxBytes = 20 * 1024 * 1024;
const maxPatchBytes = 512 * 1024;
const utf8 = new TextDecoder("utf-8", { fatal: true });
const blockedNames = /^(?:(?:\.git|\.gitattributes|\.gitmodules|\.agents|\.aws|\.codex|\.ssh|\.npmrc|node_modules|\.next|auth\.json|id_rsa|id_ed25519)$|\.env(?:\.|$)|git~[1-9])/i;
const reserved = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;
const credential = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----|\bsk-proj-[a-z0-9_-]{32,}\b|\bgh[pousr]_[a-z0-9]{30,}\b/i;

function unsafe(message = "仓库含有不受支持的路径、链接或文件，未继续执行。") {
  return new AppError(422, "UNSAFE_REPOSITORY", message);
}

export function validRepoPath(path: string) {
  const parts = path.split("/");
  return path.length <= 240 && parts.every((part) => part && part !== "." && part !== ".." &&
    !/[<>:"\\|?*\u0000-\u001f\u007f]/.test(part) && !/[. ]$/.test(part) && !reserved.test(part) &&
    (!blockedNames.test(part) || part.toLowerCase() === ".env.example") &&
    !/\.(?:pem|pfx|p12|key)$/i.test(part));
}

function requireRepoPath(path: string) {
  if (!validRepoPath(path)) throw unsafe();
  return path;
}

export function isInside(root: string, path: string) {
  const child = relative(root, path);
  return child === "" || (!isAbsolute(child) && child !== ".." && !child.startsWith(".." + sep));
}

async function exactDirectory(path: string) {
  const absolute = resolve(path);
  const info = await lstat(absolute);
  if (!info.isDirectory() || info.isSymbolicLink() || relative(absolute, await realpath(absolute)) !== "") throw unsafe();
  return absolute;
}

async function fileInPlace(path: string) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || relative(path, await realpath(path)) !== "") throw unsafe();
  return info;
}

let gitExecutable: Promise<string> | undefined;
async function findGit() {
  const binary = process.platform === "win32" ? "git.exe" : "git";
  for (const directory of (process.env.Path ?? process.env.PATH ?? "").split(delimiter)) {
    if (!isAbsolute(directory)) continue;
    const path = await realpath(join(directory, binary)).catch(() => "");
    if (path && (await lstat(path)).isFile()) return path;
  }
  throw new AppError(503, "GIT_UNAVAILABLE", "代码工作台找不到本机 Git。");
}

export async function git(args: string[], input?: Buffer | string) {
  const executable = await (gitExecutable ??= findGit());
  const nullFile = process.platform === "win32" ? "NUL" : "/dev/null";
  return await new Promise<Buffer>((done, reject) => {
    const child = execFile(executable, ["--no-optional-locks", "-c", "core.hooksPath=" + nullFile, "-c", "core.fsmonitor=false",
      "-c", "core.quotepath=false", "-c", "core.autocrlf=false", ...args], {
      windowsHide: true, encoding: "buffer", timeout: 20_000, maxBuffer: maxBytes + 1024 * 1024,
      env: {
        NODE_ENV: "production",
        SystemRoot: process.env.SystemRoot, SystemDrive: process.env.SystemDrive,
        PATH: dirname(executable), GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: nullFile,
        GIT_TERMINAL_PROMPT: "0", GIT_NO_REPLACE_OBJECTS: "1", GIT_NO_LAZY_FETCH: "1",
      },
    }, (error, stdout) => error ? reject(new AppError(422, "GIT_FAILED", "无法读取仓库或生成 Git 变更，请核对仓库状态。")) : done(stdout));
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
  });
}

const gitText = async (...args: string[]) => utf8.decode(await git(args)).trim();

async function verifyObjectStorage(path: string, depth = 0) {
  if (depth > 2) throw unsafe();
  await exactDirectory(path);
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) await verifyObjectStorage(child, depth + 1);
    // Alternates and promisor packs can read or fetch other repositories.
    else if (/^(?:http-)?alternates$|\.promisor$/i.test(entry.name)) throw unsafe();
    else await fileInPlace(child);
  }
}

async function sourceDirectory(repository: Repository, factoryRoot: string) {
  try {
    const source = await exactDirectory(repository.path);
    if (isInside(factoryRoot, source) || isInside(source, factoryRoot)) throw unsafe("源仓库与执行目录必须分开。");
    const admin = await exactDirectory(join(source, ".git"));
    const common = await lstat(join(admin, "commondir")).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; return null; });
    if (common) throw unsafe();
    const configPath = join(admin, "config");
    if ((await fileInPlace(configPath)).size > 128 * 1024) throw unsafe();
    const config = await readFile(configPath, "utf8");
    // Source reads use Git plumbing. Reject config indirection and extensions that resolve elsewhere.
    if (/^\s*\[\s*(?:include\w*|extensions)(?=[\s."'\]])|^\s*worktree\s*=/im.test(config)) throw unsafe();
    await verifyObjectStorage(join(admin, "objects"));
    await exactDirectory(join(admin, "refs"));
    const refs = await readdir(join(admin, "refs"), { recursive: true, withFileTypes: true });
    if (refs.some((entry) => entry.isSymbolicLink())) throw unsafe();
    for (const name of ["HEAD", "packed-refs", "shallow"]) {
      await fileInPlace(join(admin, name)).catch((error: NodeJS.ErrnoException) => { if (name === "HEAD" || error.code !== "ENOENT") throw error; });
    }
    return admin;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(422, "REPOSITORY_UNAVAILABLE", "找不到授权仓库，或仓库管理目录不可读取。");
  }
}

export async function inspectRepository(repository: Repository, factoryRoot: string, pinnedCommit?: string) {
  requireRepoPath(repository.testEntry);
  const admin = await sourceDirectory(repository, factoryRoot);
  const commit = objectId.parse(await gitText("--git-dir=" + admin, "rev-parse", "--verify", (pinnedCommit ? objectId.parse(pinnedCommit) : "HEAD") + "^{commit}"));
  const tree = objectId.parse(await gitText("--git-dir=" + admin, "rev-parse", "--verify", commit + "^{tree}"));
  return { admin, commit, tree };
}

type GitFile = { path: string; oid: string; mode: string; size: number };

async function listTree(admin: string, tree: string) {
  const raw = utf8.decode(await git(["--git-dir=" + admin, "ls-tree", "-r", "-l", "-z", objectId.parse(tree)]));
  const entries = raw.split("\0").filter(Boolean);
  if (entries.length > maxFiles) throw unsafe("仓库文件数量超过当前工作台限额。");
  let bytes = 0;
  const paths = new Set<string>();
  const directories = new Map<string, string>();
  return entries.map((entry): GitFile => {
    const match = /^(100644|100755) blob ([a-f0-9]{40}) +(\d+)\t(.+)$/u.exec(entry);
    if (!match) throw unsafe();
    const path = requireRepoPath(match[4]);
    const normalized = path.normalize("NFC").toLowerCase();
    if (paths.has(normalized)) throw unsafe("仓库包含无法在 Windows 区分的路径。");
    paths.add(normalized);
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) {
      const folder = parts.slice(0, i).join("/");
      const key = folder.normalize("NFC").toLowerCase();
      if (directories.has(key) && directories.get(key) !== folder) throw unsafe();
      directories.set(key, folder);
    }
    const size = Number(match[3]);
    bytes += size;
    if (bytes > maxBytes || size > 4 * 1024 * 1024) throw unsafe("仓库文件大小超过当前工作台限额。");
    return { path, size, mode: match[1], oid: match[2] };
  });
}

export async function inspectBinding(repository: Repository, factoryRoot: string) {
  const snapshot = await inspectRepository(repository, factoryRoot);
  const files = await listTree(snapshot.admin, snapshot.tree);
  if (!files.some(({ path }) => path === repository.testEntry)) {
    throw new AppError(422, "TEST_ENTRY_MISSING", "当前提交中找不到这个测试文件。请先提交文件，或重新选择正确的测试入口。");
  }
  return snapshot;
}

async function materialize(admin: string, tree: string, destination: string) {
  const entries = await listTree(admin, tree);
  const data = entries.length ? await git(["--git-dir=" + admin, "cat-file", "--batch"], entries.map(({ oid }) => oid).join("\n") + "\n") : Buffer.alloc(0);
  await mkdir(destination);
  let offset = 0;
  for (const { path, oid, size, mode } of entries) {
    const header = Buffer.from(oid + " blob " + size + "\n");
    if (!data.subarray(offset, offset + header.length).equals(header)) throw unsafe("仓库对象读取不完整。");
    offset += header.length;
    const content = data.subarray(offset, offset + size);
    if (content.length !== size || data[offset + size] !== 10) throw unsafe("仓库对象读取不完整。");
    if (credential.test(content.toString("utf8"))) throw unsafe("仓库版本包含疑似凭证，请先从选用的提交移除。");
    offset += size + 1;
    const file = join(destination, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content, { flag: "wx", mode: mode === "100755" ? 0o755 : 0o644 });
  }
  if (offset !== data.length) throw unsafe("仓库对象读取不完整。");
  return entries;
}

export type Workspace = { root: string; work: string; admin: string; control: string; scratch: string };

export async function openWorkspace(root: string, taskId: string, canCreate: boolean) {
  entityId.parse(taskId);
  await exactDirectory(dirname(dirname(root)));
  if (canCreate) {
    await mkdir(dirname(root), { recursive: true });
    await exactDirectory(dirname(root));
    await mkdir(root, { recursive: true });
  }
  await exactDirectory(root);
  const home = join(root, taskId);
  if (canCreate) await mkdir(home, { recursive: true });
  await exactDirectory(home);
  const result = { root: home, work: join(home, "work"), admin: join(home, "git"), control: join(home, "control"), scratch: join(home, "scratch") };
  for (const path of [result.control, result.scratch]) {
    if (canCreate) await mkdir(path, { recursive: true });
    await exactDirectory(path);
  }
  return result;
}

function repoArgs(workspace: Workspace) {
  return ["-C", workspace.work, "--git-dir=" + workspace.admin, "--work-tree=" + workspace.work];
}

export async function prepareWorkspace(workspace: Workspace, repository: Repository, root: string, commit: string, tree: string) {
  const initialized = await readFile(join(workspace.control, "base"), "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (initialized !== null) {
    if (initialized !== commit + "\n" + tree) throw unsafe();
    await exactDirectory(workspace.admin);
    await exactDirectory(workspace.work);
    await verifyWorktree(workspace.work);
    return;
  }
  const source = await inspectRepository(repository, root, commit);
  if (source.tree !== tree) throw unsafe("仓库快照与授权时的版本不一致。");
  const entries = await materialize(source.admin, tree, workspace.work);
  if (!entries.some(({ path }) => path === repository.testEntry)) throw unsafe("已配置的测试入口不在授权提交中。");
  const args = repoArgs(workspace);
  // Only the Worker knows these paths; the executing copy has no .git pointer.
  await git([...args, "init", "--quiet", "--template=", "--object-format=sha1"]);
  await git([...args, "add", "-f", "-A", "--", "."]);
  const executable = entries.filter(({ mode }) => mode === "100755").map(({ path }) => path);
  if (executable.length) await git([...args, "update-index", "--chmod=+x", "-z", "--stdin"], executable.join("\0") + "\0");
  if (await gitText(...args, "write-tree") !== tree) throw unsafe("工作副本与源提交的树校验值不同。");
  await git([...args, "-c", "user.name=OPC Pilot", "-c", "user.email=factory@opc.invalid", "commit", "--quiet", "--allow-empty", "-m", "Authorized base snapshot"]);
  await writeFile(join(workspace.control, "base"), commit + "\n" + tree, { flag: "wx" });
}

async function verifyWorktree(path: string) {
  await exactDirectory(path);
  let count = 0;
  let bytes = 0;
  const names = new Set<string>();
  for (const entry of await readdir(path, { recursive: true, withFileTypes: true })) {
    const child = join(entry.parentPath, entry.name);
    const rel = relative(path, child).split(sep).join("/");
    if (++count > maxFiles * 2) throw unsafe();
    requireRepoPath(rel);
    const key = rel.normalize("NFC").toLowerCase();
    if (names.has(key)) throw unsafe();
    names.add(key);
    if (entry.isDirectory()) {
      await exactDirectory(child);
    } else {
      const info = await fileInPlace(child);
      bytes += info.size;
      if (info.size > 4 * 1024 * 1024 || bytes > maxBytes) throw unsafe();
      if (credential.test(await readFile(child, "utf8"))) throw unsafe("工作区包含疑似凭证。");
    }
  }
}

export async function freezeCandidate(workspace: Workspace, baseTree: string) {
  await verifyWorktree(workspace.work);
  const args = repoArgs(workspace);
  await git([...args, "add", "-f", "-A", "--", "."]);
  const tree = objectId.parse(await gitText(...args, "write-tree"));
  if (baseTree === tree) throw new AppError(422, "NO_CHANGES", "本次执行没有产生可审查的改动。");
  const diffArgs = [...args, "diff", "--no-ext-diff", "--no-textconv", "--no-renames"];
  const raw = await git([...diffArgs, "--full-index", "--binary", baseTree, tree, "--"]);
  if (raw.length > maxPatchBytes || raw.includes(Buffer.from("\nGIT binary patch\n"))) {
    throw new AppError(422, "DIFF_UNSUPPORTED", "改动过大或包含需要单独审查的二进制文件。");
  }
  const patch = utf8.decode(raw);
  const files = utf8.decode(await git([...diffArgs, "--name-status", "-z", baseTree, tree, "--"])).split("\0");
  files.pop();
  return { tree, patch, patchHash: hash(raw), files: files.filter((_, index) => index % 2 === 0).map((status, index) => ({ status, path: files[index * 2 + 1]! })) };
}

export async function makeTestSnapshot(workspace: Workspace, tree: string, runId: string, testEntry: string) {
  const destination = join(workspace.root, "test-" + entityId.parse(runId));
  const entries = await materialize(workspace.admin, tree, destination);
  if (!entries.some(({ path }) => path === testEntry)) throw new AppError(422, "TEST_ENTRY_MISSING", "候选版本中缺少已授权的测试入口。");
  return destination;
}

export async function assertTestSnapshot(workspace: Workspace, snapshot: string, tree: string) {
  await verifyWorktree(snapshot);
  const expected = await listTree(workspace.admin, tree);
  const actual = (await readdir(snapshot, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile());
  if (actual.length !== expected.length) throw unsafe("测试期间候选快照发生变化，测试结果已作废。");
  for (const entry of expected) {
    const bytes = await readFile(join(snapshot, entry.path));
    const oid = createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");
    if (oid !== entry.oid) throw unsafe("测试期间候选快照发生变化，测试结果已作废。");
  }
}
