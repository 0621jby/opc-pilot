import { randomBytes } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createLocalPostgres } from "./postgres-runtime";
import { startLocalAssistant } from "./local-assistant";
import { prepareStandalone, standaloneRoot, standaloneServer } from "./web-runtime";

const mode = process.argv[2] ?? "--start";
if (!["--start", "--dev", "--verify", "--integration", "--e2e", "--smoke", "--build", "--ai-check"].includes(mode)) {
  throw new Error("Unknown pilot startup option.");
}
const testing = ["--verify", "--integration", "--e2e", "--smoke", "--ai-check"].includes(mode);
const dev = mode === "--dev";
const dbPort = testing ? 55441 : dev ? 55440 : 55439;
const webPort = dev ? 3371 : 3370;
const dir = resolve(".local", testing ? "pilot-qa" : dev ? "pilot-dev" : "pilot");
const file = resolve(dir, "runtime.json");
const webURL = "http://127.0.0.1:" + webPort;
const dbName = "pilot_studio";
const children = new Set<ChildProcess>();
let stopping = false;
let stop: () => void;
const stopped = new Promise<void>((done) => { stop = () => { stopping = true; done(); }; });
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());

async function ensureFree(port: number) {
  const server = createServer();
  return new Promise<void>((done, fail) => {
    server.once("error", () => fail(new Error("本机端口 " + port + " 不可用，请检查是否已有工作台运行。")));
    server.listen(port, "127.0.0.1", () => server.close(() => done()));
  });
}

async function keys() {
  await mkdir(dir, { recursive: true });
  if (!existsSync(file)) {
    if (existsSync(resolve(dir, "postgres"))) throw new Error("本地配置缺失，请从同一份备份恢复 runtime.json。");
    await writeFile(file, JSON.stringify({
      password: randomBytes(32).toString("hex"), auth: randomBytes(48).toString("hex"),
    }), { flag: "wx", mode: 0o600 });
  }
  const parsed = JSON.parse(await readFile(file, "utf8"));
  if (!/^[\da-f]{64}$/.test(parsed.password) || !/^[\da-f]{96}$/.test(parsed.auth)) throw new Error("本地配置损坏，请恢复备份。");
  return parsed as { password: string; auth: string };
}

async function outdated() {
  const marker = resolve(".next", "BUILD_ID");
  if (!existsSync(marker) || !existsSync(standaloneServer)) return true;
  const { mtimeMs } = await stat(marker);
  async function newer(path: string): Promise<boolean> {
    const info = await stat(path);
    if (!info.isDirectory()) return info.mtimeMs > mtimeMs;
    if (info.mtimeMs > mtimeMs) return true;
    for (const entry of await readdir(path, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || entry.name === "generated") continue;
      if (await newer(resolve(path, entry.name))) return true;
    }
    return false;
  }
  for (const path of ["src", "prisma/schema.prisma", "next.config.ts", "package.json", "pnpm-lock.yaml", "postcss.config.mjs"]) {
    if (await newer(path)) return true;
  }
  return false;
}

async function main() {
  if (process.versions.node.split(".")[0] !== "24") throw new Error("请使用 Node.js 24。");
  await ensureFree(dbPort);
  if (!testing) await ensureFree(webPort);
  const credentials = await keys();
  const db = await createLocalPostgres(dir, credentials.password, dbPort);
  let assistant: Awaited<ReturnType<typeof startLocalAssistant>> = null;
  const env = {
    ...process.env,
    OPC_ASSISTANT_PORT: "", OPC_ASSISTANT_MODEL: "", OPC_ASSISTANT_DIGEST: "", OPC_ASSISTANT_TEST: "",
    DATABASE_URL: "postgresql://opc:" + credentials.password + "@127.0.0.1:" + dbPort + "/" + dbName,
    APP_URL: webURL, AUTH_SECRET: credentials.auth, AI_PROVIDER: "mock", WORKER_POLL_INTERVAL_MS: "1200",
    OPC_FACTORY_MODE: "off", OPC_FACTORY_REPOSITORIES: "[]", OPC_FACTORY_DATA_ROOT: resolve(dir, "factory"),
    NEXT_TELEMETRY_DISABLED: "1", CHECKPOINT_DISABLE: "1", PRISMA_HIDE_UPDATE_MESSAGE: "1",
  };
  type Server = "web" | "worker";
  function launch(args: string[], type?: Server) {
    if (stopping) throw new Error("工作台正在退出。");
    const web = type === "web";
    const engine = assistant?.engine;
    const runtime = engine && (web || mode === "--ai-check") ? { ...env,
      OPC_ASSISTANT_PORT: String(engine.port), OPC_ASSISTANT_MODEL: engine.model,
      OPC_ASSISTANT_DIGEST: engine.digest, OPC_ASSISTANT_TEST: mode === "--ai-check" ? "1" : "",
    } : env;
    const child = spawn(process.execPath, args, {
      windowsHide: true, stdio: "inherit", cwd: web && !dev ? standaloneRoot : process.cwd(),
      env: web ? { ...runtime, NODE_ENV: dev ? "development" : "production", PORT: String(webPort), HOSTNAME: "127.0.0.1" } : runtime,
    });
    children.add(child);
    return new Promise<void>((done, fail) => {
      child.once("error", fail);
      child.once("close", (code) => {
        children.delete(child);
        if (stopping || (code === 0 && !type)) done();
        else fail(new Error((type ?? args[0]) + " 进程未正常完成，请检查上方日志。"));
      });
    });
  }
  async function build() {
    await launch(["node_modules/prisma/build/index.js", "generate"]);
    await launch(["--import", "tsx", "scripts/build-web.ts"]);
  }
  let started = false;
  try {
    if (!existsSync(resolve(dir, "postgres", "PG_VERSION"))) await db.initialise();
    await db.start();
    started = true;
    const client = db.getPgClient();
    await client.connect();
    try {
      const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
      if (exists.rowCount === 0) await client.query('CREATE DATABASE "pilot_studio"');
    } finally { await client.end(); }
    const prisma = "node_modules/prisma/build/index.js";
    if (mode === "--verify" || mode === "--integration") {
      await launch([prisma, "generate"]);
      await launch(["node_modules/next/dist/bin/next", "typegen"]);
      await launch(["node_modules/typescript/bin/tsc", "--noEmit"]);
      await launch(["node_modules/vitest/vitest.mjs", "run", "--project", "unit"]);
      await launch(["--import", "tsx", "scripts/integration-test.ts"]);
      if (mode === "--integration") return;
      await launch(["--import", "tsx", "scripts/factory-test.ts"]);
      await launch(["--import", "tsx", "scripts/app-test.ts"]);
    }
    await launch([prisma, "migrate", "deploy"]);
    if (dev) await launch([prisma, "generate"]);
    else if (mode === "--verify" || mode === "--build" || await outdated()) await build();
    else await prepareStandalone();
    if (!testing || mode === "--ai-check") {
      assistant = await startLocalAssistant(dir).catch(() => null);
      if (!assistant && mode === "--ai-check") throw new Error("未找到可核验的本地 Ollama 模型。");
      console.info(assistant ? "经营助手已连接本机模型 " + assistant.engine.model : "经营助手使用本地数据分析。");
    }
    if (testing) {
      if (mode !== "--e2e" && mode !== "--ai-check") await launch(["--import", "tsx", "scripts/smoke-test.ts"]);
      if (mode !== "--smoke") await launch(["--import", "tsx", "scripts/integration-test.ts", "--e2e"]);
      if (mode === "--verify") {
        await launch(["--import", "tsx", "scripts/factory-test.ts", "--browser"]);
        await launch(["--import", "tsx", "scripts/backup-rehearsal.ts"]);
      }
      return;
    }
    const worker = launch(["--import", "tsx", "src/worker/index.ts"], "worker");
    const web = launch(dev ? ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", String(webPort)] : [standaloneServer], "web");
    const services = Promise.race([worker, web, stopped]);
    const announce = async () => {
      for (let n = 0; n < 120 && !stopping; n++) {
        if (await fetch(webURL + "/api/health/ready", { signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false)) {
          console.info("\nOPC Pilot 已启动  " + webURL + "   示例 " + webURL + "/demo\n按 Ctrl+C 停止。\n");
          return;
        }
        await delay(350);
      }
      if (!stopping) throw new Error("未能通过本地就绪检查。");
    };
    await Promise.race([announce(), services]);
    await services;
  } finally {
    stop();
    await Promise.all([...children].map((child) => new Promise<void>((done) => {
      if (child.exitCode !== null || child.signalCode !== null) return done();
      child.once("close", () => done());
      child.kill("SIGTERM");
    })));
    await assistant?.close();
    if (started) await db.stop();
    await db.dispose();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error && !error.message.includes("://") ? error.message : "本机服务启动失败，请检查依赖与端口。");
  process.exitCode = 1;
});
