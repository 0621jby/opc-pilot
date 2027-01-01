import { execFile, spawn } from "node:child_process";
import { mkdir, lstat, realpath, readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { createServer } from "node:net";
import { isAbsolute, join, relative, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { promisify } from "node:util";
import { localIdentity, localModels, unload, type Engine, type Model } from "../src/modules/assistant/ollama";

type LocalRuntime = { engine: Engine; close: () => Promise<void> };
const runFile = promisify(execFile);

async function loopbackPort() {
  const server = createServer();
  return new Promise<number>((done, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => address && typeof address !== "string" ? done(address.port) : fail(new Error("No local port")));
    });
  });
}

async function modelFile(models: string, name: Model) {
  const [family, tag] = name.split(":");
  const path = join(models, "manifests", "registry.ollama.ai", "library", family, tag);
  const file = await lstat(path).catch(() => null);
  if (!file?.isFile() || file.size > 65536) return null;
  const bytes = await readFile(path);
  const data = JSON.parse(bytes.toString());
  if (!Array.isArray(data.layers) || data.layers.length > 50 || !data.layers.some((layer: {mediaType:string}) =>
    layer.mediaType === "application/vnd.ollama.image.model")) return null;
  for (const part of [data.config, ...data.layers]) {
    if (typeof part?.digest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(part.digest)) return null;
    const blob = await stat(join(models, "blobs", part.digest.replace(":", "-"))).catch(() => null);
    if (!blob?.isFile() || blob.size !== part.size) return null;
  }
  // Multi-platform packages include a native child manifest. Ollama lists
  // its digest in /api/tags, while older packages identify the file itself.
  const identities = [createHash("sha256").update(bytes).digest("hex")];
  for (const layer of data.layers) {
    if (layer.mediaType !== "application/vnd.docker.distribution.manifest.v2+json" || layer.size > 65536) continue;
    const native = await readFile(join(models, "blobs", layer.digest.replace(":", "-")));
    const digest = createHash("sha256").update(native).digest("hex");
    if ("sha256:" + digest !== layer.digest) return null;
    const child = JSON.parse(native.toString());
    if (child.config?.digest === data.config.digest && Array.isArray(child.layers) &&
        child.layers.some((item: {mediaType:string}) => item.mediaType === "application/vnd.ollama.image.model") &&
        child.layers.every((item: {digest:string; size:number}) => data.layers.some(
          (other: {digest:string; size:number}) => item.digest === other.digest && item.size === other.size))) {
      identities.push(digest);
    }
  }
  return identities;
}

export async function startLocalAssistant(root: string, env = process.env): Promise<LocalRuntime | null> {
  if (env.OPC_LOCAL_AI === "off") return null;
  const binary = process.platform === "win32"
    ? join(homedir(), "AppData", "Local", "Programs", "Ollama", "ollama.exe")
    : "/usr/local/bin/ollama";
  const models = env.OLLAMA_MODELS || join(homedir(), ".ollama", "models");
  if (!isAbsolute(models) || models.startsWith("\\\\") || !(await stat(binary).catch(() => null))?.isFile()) return null;
  let selected: { model: Model; identities: string[] } | undefined;
  for (const model of localModels) {
    if (env.OPC_LOCAL_MODEL && env.OPC_LOCAL_MODEL !== model) continue;
    const identities = await modelFile(models, model).catch(() => null);
    if (identities) { selected = { model, identities }; break; }
  }
  if (!selected) return null;

  const home = resolve(root, "inference");
  await mkdir(home, { recursive: true });
  const inside = relative(await realpath(process.cwd()), await realpath(home));
  if (!inside || isAbsolute(inside) || inside.startsWith("..")) throw new Error("推理目录不在工作区中。");
  const engine: Engine = { model: selected.model, digest: selected.identities[0], port: await loopbackPort() };
  const childEnv: NodeJS.ProcessEnv = {
    NODE_ENV: "production",
    OLLAMA_HOST: "127.0.0.1:" + engine.port, OLLAMA_MODELS: models, OLLAMA_NO_CLOUD: "1",
    OLLAMA_NOPRUNE: "1", OLLAMA_NOHISTORY: "1", OLLAMA_NUM_PARALLEL: "1",
    OLLAMA_MAX_LOADED_MODELS: "1", OLLAMA_KEEP_ALIVE: "3m", OLLAMA_CONTEXT_LENGTH: "4096",
    HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home,
    NO_PROXY: "127.0.0.1,localhost",
  };
  for (const key of ["SystemRoot", "WINDIR", "PATH", "PATHEXT", "TEMP", "TMP", "TMPDIR", "ProgramFiles", "ProgramData", "LANG"]) {
    if (env[key]) childEnv[key] = env[key];
  }
  const options = { cwd: home, env: childEnv, windowsHide: true };
  const help = await runFile(binary, ["serve", "--help"], { ...options, timeout: 5000 });
  if (!/OLLAMA_NO_CLOUD/.test(help.stdout + help.stderr) || !/OLLAMA_NOPRUNE/.test(help.stdout + help.stderr)) return null;
  const child = spawn(binary, ["serve"], { ...options, stdio: "ignore" });
  let running = true;
  const closed = new Promise<void>((done) => {
    const finish = () => { running = false; done(); };
    child.once("error", finish); child.once("exit", finish);
  });
  const close = async () => {
    if (!running) return;
    await unload(engine).catch(() => {});
    if (running) child.kill("SIGTERM");
    await closed;
  };
  for (let i = 0; i < 45 && running; i++) {
    await pause(200);
    const identity = await localIdentity(engine.port, engine.model).catch(() => null);
    if (running && identity && selected.identities.includes(identity.replace(/^sha256:/, ""))) {
      engine.digest = identity;
      return { engine, close };
    }
  }
  await close();
  return null;
}
