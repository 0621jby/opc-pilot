import "dotenv/config";
import { execFile, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { lstat, mkdir, realpath } from "node:fs/promises";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs, promisify } from "node:util";
import { parseServerEnv } from "../src/lib/env";
import { AppError } from "../src/lib/errors";
import { entityId, factoryConfig, hash, readLocalBindings, repositorySchema } from "../src/modules/software-factory/config";
import { cleanEnvironment } from "../src/modules/software-factory/process";
import { sampleRepositoryId } from "../src/modules/software-factory/sample";
import { git, inspectBinding } from "../src/modules/software-factory/workspace";
import { saveLocalBinding } from "./factory/local-binding";
import { copySampleRepository, createSampleProject } from "./factory/sample-project";
import { prepareStandalone, standaloneRoot, standaloneServer } from "./web-runtime";

const launch = promisify(execFile);
const verifiedVersion = "0.169.0-alpha.11.1";
const base = resolve(".local/workbench");
const bindingsFile = process.env.OPC_WORKBENCH_BINDINGS_FILE || join(base, "repositories.json");
const dedicatedProfile = process.env.OPC_FACTORY_CODEX_HOME || resolve(".local/factory-codex-auth");
const executionRoot = process.env.OPC_FACTORY_DATA_ROOT || resolve(".local/software-factory");
const loopback = ["localhost", "127.0.0.1", "[::1]"];

const { values, positionals: [command, projectOrUser, owner] } = parseArgs({ allowPositionals: true, options: {
  demo: { type: "boolean" }, device: { type: "boolean" }, path: { type: "string" }, test: { type: "string" }, name: { type: "string" },
} });

async function codexExecutable() {
  if (process.platform !== "win32") return undefined;
  const configured = process.env.OPC_FACTORY_CODEX_EXE;
  const paths = configured ? [configured] : (process.env.Path ?? process.env.PATH ?? "").split(delimiter)
    .filter(isAbsolute).map((directory) => join(directory, "codex.exe"));
  if (!configured) {
    const powerShell = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const location = await launch(powerShell, ["-NoProfile", "-NonInteractive", "-Command", "(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation"],
      { timeout: 5000, windowsHide: true }).then(({ stdout }) => stdout.trim(), () => "");
    if (isAbsolute(location)) paths.unshift(join(location, "app", "resources", "codex.exe"));
  }
  for (const path of paths) {
    if (isAbsolute(path) && path.toLowerCase().endsWith(".exe") && (await lstat(path).catch(() => null))?.isFile()) return realpath(path);
  }
}

async function localCodex(executable?: string, authenticate = false) {
  if (!executable) return { installed: false, version: "", loggedIn: false };
  const control = join(base, "check");
  await mkdir(control, { recursive: true });
  const versionEnv = { ...cleanEnvironment(control), CODEX_HOME: control, USERPROFILE: control, LOCALAPPDATA: control, APPDATA: control };
  const version = await launch(executable, ["--version"], { env: versionEnv, timeout: 5000, windowsHide: true })
    .then(({ stdout }) => stdout.trim().match(/^codex-cli (\S+)$/)?.[1] ?? "", () => "");
  const authFile = isAbsolute(dedicatedProfile) ? await lstat(join(dedicatedProfile, "auth.json")).catch(() => null) : null;
  const personalProfile = process.env.USERPROFILE && resolve(process.env.USERPROFILE, ".codex").toLowerCase() === normalizePath(dedicatedProfile);
  const loggedIn = authenticate && !personalProfile && authFile?.isFile() && !authFile.isSymbolicLink() && authFile.nlink === 1
    ? await launch(executable, ["-c", 'cli_auth_credentials_store="file"', "login", "status"], {
      env: { ...versionEnv, CODEX_HOME: dedicatedProfile }, timeout: 5000, windowsHide: true,
    }).then(({ stdout, stderr }) => /Logged in using ChatGPT/i.test(`${stdout}\n${stderr}`), () => false)
    : false;
  return { installed: true, version, loggedIn };
}

const normalizePath = (path: string) => resolve(path).toLowerCase();

async function login() {
  const executable = await codexExecutable();
  if (!executable) throw new Error("本机还没有可用的 Codex CLI。请安装 Windows 版 Codex 后重试。");
  if (!isAbsolute(dedicatedProfile) || (process.env.USERPROFILE && normalizePath(dedicatedProfile) === normalizePath(join(process.env.USERPROFILE, ".codex")))) {
    throw new Error("本地工作台需要一个独立的 Codex 登录目录。");
  }
  if ((await localCodex(executable, true)).loggedIn) {
    console.info("专用目录已经使用 ChatGPT 登录。");
    return;
  }
  await mkdir(dedicatedProfile, { recursive: true });
  if (normalizePath(await realpath(dedicatedProfile)) !== normalizePath(dedicatedProfile)) throw new Error("本地专用登录目录不能是链接。");
  const env: NodeJS.ProcessEnv = { ...process.env, CODEX_HOME: dedicatedProfile };
  delete env.CODEX_API_KEY;
  delete env.OPENAI_API_KEY;
  const result = spawnSync(executable, ["-c", 'cli_auth_credentials_store="file"', "login", ...(values.device ? ["--device-auth"] : [])], {
    env, stdio: "inherit", windowsHide: true,
  });
  process.exitCode = result.status ?? 1;
}

function runtimeEnv(executable?: string, version?: string): NodeJS.ProcessEnv {
  const pinned = process.env.OPC_FACTORY_CODEX_VERSION || verifiedVersion;
  return { ...process.env, OPC_FACTORY_MODE: values.demo ? "demo" : "codex", OPC_WORKBENCH_BINDINGS_FILE: bindingsFile,
    OPC_FACTORY_DATA_ROOT: executionRoot, OPC_FACTORY_CODEX_EXE: executable, OPC_FACTORY_CODEX_VERSION: pinned,
    OPC_FACTORY_CODEX_HOME: dedicatedProfile, OPC_WORKBENCH_CLI_VERSION: executable && version !== pinned ? "mismatch" : "ready",
    NEXT_TELEMETRY_DISABLED: "1", CHECKPOINT_DISABLE: "1" };
}

function localDatabaseUrl() {
  const url = new URL(parseServerEnv(process.env).DATABASE_URL);
  if (!loopback.includes(url.hostname)) throw new Error("工作台启动和仓库授权需要本机数据库。请检查 DATABASE_URL。");
  return url.toString();
}

function appAddress() {
  const url = new URL(process.env.APP_URL || "http://127.0.0.1:3000");
  if (!loopback.includes(url.hostname) || url.protocol !== "http:") throw new Error("本地工作台的 APP_URL 必须是本机 HTTP 地址。");
  const port = url.port || "80";
  return { url: "http://127.0.0.1:" + port, port };
}

async function check() {
  const executable = await codexExecutable();
  const version = process.env.OPC_FACTORY_CODEX_VERSION || verifiedVersion;
  const database = async () => {
    const { createDatabase } = await import("../src/lib/database");
    const db = createDatabase(localDatabaseUrl());
    try {
      await db.codeTask.findFirst({ select: { id: true } });
      const worker = await db.workerHeartbeat.findFirst({ where: { status: "ready", lastSeen: { gte: new Date(Date.now() - 45_000) } }, select: { id: true } });
      return { ready: true, worker: Boolean(worker) };
    } finally { await db.$disconnect(); }
  };
  const [codex, db, gitInstalled] = await Promise.all([
    localCodex(executable, true), database().catch(() => ({ ready: false, worker: false })), git(["--version"]).then(() => true, () => false),
  ]);
  const pinned = codex.version === version;
  const allowedRepositories = (() => {
    try { return factoryConfig(runtimeEnv(executable, codex.version)).repositories.length; }
    catch { return null; }
  })();
  console.info(`本机 Git ${gitInstalled ? "已安装" : "未找到"}`);
  console.info(`本机 Codex ${codex.installed ? codex.version || "无法读取版本" : "未找到"}${codex.installed && !pinned ? `（工作台需要 ${version}）` : ""}`);
  console.info(`Codex 专用登录 ${codex.loggedIn ? "已使用 ChatGPT 登录" : "未验证，请从工作台查看登录步骤"}`);
  console.info(`本地数据库 ${db.ready ? "已连接" : "未就绪，请先运行 pnpm db:local"}`);
  console.info(`后台执行服务 ${db.worker ? "正在运行" : "未运行，请运行 pnpm workbench:start"}`);
  console.info(allowedRepositories === null ? "本机仓库授权 配置不可读" : `本机仓库授权 已载入 ${allowedRepositories} 项`);
  if (allowedRepositories === null || !db.ready || !db.worker || !gitInstalled || (!values.demo && (!pinned || !codex.loggedIn))) process.exitCode = 1;
}

async function start() {
  localDatabaseUrl();
  const address = appAddress();
  const executable = await codexExecutable();
  const codex = await localCodex(executable);
  const env: NodeJS.ProcessEnv = { ...runtimeEnv(executable, codex.version), APP_URL: address.url };
  delete env.NODE_PATH;
  factoryConfig(env);
  const prisma = resolve("node_modules/prisma/build/index.js");
  const options = { stdio: "inherit" as const, env, windowsHide: true };
  if (!(await lstat(resolve("src/generated/prisma/client.ts")).catch(() => null))?.isFile()) {
    const client = spawnSync(process.execPath, [prisma, "generate"], options);
    if (client.status !== 0) throw new Error("工作台数据库客户端生成失败。请检查项目依赖后重试。");
  }
  const migration = spawnSync(process.execPath, [prisma, "migrate", "deploy"], options);
  if (migration.status !== 0) throw new Error("数据库未就绪。请启动 pnpm db:local 后重试。");

  if (!(await lstat(standaloneServer).catch(() => null))?.isFile()) {
    console.info("首次启动正在构建工作台。构建完成后会显示访问地址。");
    const build = spawnSync(process.execPath, ["--import", "tsx", "scripts/build-web.ts"], options);
    if (build.status !== 0) throw new Error("工作台构建失败。请查看上面的构建信息。");
  } else {
    await prepareStandalone();
  }

  const children: ChildProcess[] = [
    spawn(process.execPath, ["--import", "tsx", "src/worker/index.ts"], options),
    spawn(process.execPath, [standaloneServer], { ...options, cwd: standaloneRoot,
      env: { ...env, NODE_ENV: "production", HOSTNAME: "127.0.0.1", PORT: address.port } }),
  ];
  const stop = () => { for (const child of children) child.kill("SIGTERM"); };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  console.info("AI 软件工厂 " + address.url + "/factory");
  try {
    const result = await Promise.race(children.map((child) => new Promise<number>((done) => {
      child.once("error", () => done(1));
      child.once("exit", (code) => done(code ?? 0));
    })));
    process.exitCode = result;
  } finally { stop(); }
}

async function bind() {
  const projectId = entityId.parse(projectOrUser);
  const userId = entityId.parse(owner);
  const { createDatabase } = await import("../src/lib/database");
  const db = createDatabase(localDatabaseUrl());
  try {
    const project = await db.project.findFirst({ where: { id: projectId, status: "active", members: { some: { userId, role: "owner" } } }, select: { name: true } });
    if (!project) throw new AppError(404, "BIND_PROJECT", "找不到此账号负责的项目。请在项目的代码工作台重新复制授权命令。");
    console.info("为项目「" + project.name + "」授权本地仓库。");
    let path = values.path;
    let testEntry = values.test;
    if (!path || !testEntry) {
      const input = createInterface({ input: process.stdin, output: process.stdout });
      try {
        path ??= (await input.question("粘贴仓库根目录的完整路径：")).trim().replace(/^"|"$/g, "");
        testEntry ??= (await input.question("输入仓库内的测试文件，例如 test/order-total.test.mjs：")).trim();
      } finally { input.close(); }
    }
    if (!isAbsolute(path)) throw new AppError(422, "BIND_PATH", "请输入本机 Git 仓库根目录的完整路径。");
    const absolute = resolve(path);
    const entry = testEntry.replaceAll("\\", "/");
    const repository = repositorySchema.parse({ id: "local-" + hash(JSON.stringify([normalizedWindowsPath(absolute), entry, userId])).slice(0, 20),
      projectId, path: absolute, name: values.name || absolute.split(/[\\/]/).at(-1), testEntry: entry });
    const snapshot = await inspectBinding(repository, executionRoot);
    await saveLocalBinding(bindingsFile, { ownerId: userId, repository });
    console.info("授权已保存。任务可使用提交 " + snapshot.commit.slice(0, 12) + "。返回浏览器刷新工作台。");
  } finally { await db.$disconnect(); }
}

const normalizedWindowsPath = (path: string) => process.platform === "win32" ? path.toLowerCase() : path;

async function sample() {
  const userId = entityId.parse(projectOrUser);
  const { createDatabase } = await import("../src/lib/database");
  const db = createDatabase(localDatabaseUrl());
  try {
    const projectId = await createSampleProject(db, userId);
    const existing = readLocalBindings(bindingsFile).find(({ ownerId, repository }) => ownerId === userId && repository.projectId === projectId && repository.id === sampleRepositoryId);
    const repository = existing?.repository ?? await copySampleRepository(projectId, join(dirname(bindingsFile), "samples"));
    await inspectBinding(repository, executionRoot);
    if (!existing) await saveLocalBinding(bindingsFile, { ownerId: userId, repository });
    console.info("打开样例 " + appAddress().url + "/projects/" + projectId + "/code");
  } finally { await db.$disconnect(); }
}

try {
  if (command === "start") await start();
  else if (command === "check") await check();
  else if (command === "bind") await bind();
  else if (command === "sample") await sample();
  else if (command === "login") await login();
  else throw new Error("请选择 workbench:start、workbench:check、workbench:bind、workbench:sample 或 workbench:login。");
} catch (error) {
  console.error(error instanceof AppError ? error.message : error instanceof Error && /^(本地|本机|工作台|数据库|请选择)/.test(error.message)
    ? error.message : "本地工作台操作失败。请核对数据库、授权命令和输入路径后重试。");
  process.exitCode = 1;
}
