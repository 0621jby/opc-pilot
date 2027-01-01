import "dotenv/config";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn, spawnSync, execFileSync, type ChildProcess } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import pg from "pg";
import { parseServerEnv } from "../src/lib/env";
import { createDatabase } from "../src/lib/database";
import { createAuth } from "../src/modules/auth/auth";
import { parseAuthConfig } from "../src/modules/auth/config";
import { prepareStandalone, standaloneRoot, standaloneServer } from "./web-runtime";

const live = process.argv.includes("--live");
const url = new URL(parseServerEnv(process.env).DATABASE_URL);
if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw Error("App tests require a local database");
const name = "opc_app_test_" + randomUUID().replaceAll("-", "");
const adminUrl = new URL(url); adminUrl.pathname = "/postgres"; url.pathname = "/" + name;
const admin = new pg.Client({ connectionString: adminUrl.toString(), connectionTimeoutMillis: 5000 });
const results = resolve(".local/app-trials", name); await mkdir(results, { recursive: true });
const configuredCli = process.env.OPC_FACTORY_CODEX_EXE;
const installed = live && !configuredCli ? execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation"], { windowsHide: true, encoding: "utf8" }).trim() : "";
// A machine-wide proxy may otherwise receive the private preview URL. Both
// addresses are loopback services created by this runner.
const noProxy = [process.env.no_proxy || process.env.NO_PROXY, "127.0.0.1", "127.0.0.2", "localhost"].filter(Boolean).join(",");
const env: NodeJS.ProcessEnv = { ...process.env, NO_PROXY: noProxy, no_proxy: noProxy, DATABASE_URL: url.toString(), TEST_DATABASE_URL: url.toString(),
  AUTH_SECRET: randomBytes(48).toString("hex"), APP_URL: "http://127.0.0.1:3213", NODE_ENV: "test", AI_PROVIDER: "mock",
  OPC_FACTORY_MODE: "codex", OPC_FACTORY_REPOSITORIES: "[]", OPC_FACTORY_CODEX_USER_IDS: "",
  OPC_FACTORY_DATA_ROOT: resolve(".local/software-factory"), OPC_WORKBENCH_BINDINGS_FILE: join(results, "bindings.json"),
  OPC_FACTORY_CODEX_EXE: live ? configuredCli || join(installed, "app/resources/codex.exe") : process.execPath,
  OPC_FACTORY_CODEX_HOME: process.env.OPC_FACTORY_CODEX_HOME || resolve(".local/factory-codex-auth"),
  OPC_FACTORY_CODEX_VERSION: process.env.OPC_FACTORY_CODEX_VERSION || "0.169.0-alpha.11.1", APP_TEST_RESULTS: results,
  NEXT_TELEMETRY_DISABLED: "1", WORKER_POLL_INTERVAL_MS: "1000",
};
const children: { process: ChildProcess; closed: Promise<void> }[] = [];
function run(args: string[]) {
  const child = spawnSync(process.execPath, args, { env, windowsHide: true, stdio: "inherit" });
  if (child.error || child.status !== 0) throw Error("App verification failed");
}
function launch(args: string[], cwd = process.cwd(), extra: Partial<NodeJS.ProcessEnv> = {}) {
  const child = spawn(process.execPath, args, { env: { ...env, ...extra }, cwd, windowsHide: true, stdio: "inherit" });
  children.push({ process: child, closed: new Promise(done => { child.once("close", () => done()); child.once("error", () => done()); }) });
}
let created = false;
let passed = false;
try {
  await admin.connect(); await admin.query(`CREATE DATABASE "${name}"`); created = true;
  run(["node_modules/prisma/build/index.js", "migrate", "deploy"]);
  run(["node_modules/prisma/build/index.js", "migrate", "deploy"]);
  if (!live) run(["--import", "tsx", "--test", "tests/app-delivery/contracts.test.ts", "tests/app-delivery/lifecycle.test.ts"]);
  else {
    const db = createDatabase(url.toString());
    try {
      const email = randomUUID() + "@opc.invalid", password = "App-QA-" + randomUUID();
      const auth = createAuth(db, parseAuthConfig(env));
      const user = await auth.api.signUpEmail({ body: { name: "应用交付验收", email, password } });
      env.APP_TEST_EMAIL = email; env.APP_TEST_PASSWORD = password; env.APP_TEST_USER = user.user.id;
    } finally { await db.$disconnect(); }
    await prepareStandalone();
    launch(["--import", "tsx", resolve("src/worker/index.ts")]);
    launch([standaloneServer], standaloneRoot, { NODE_ENV: "production", PORT: "3213", HOSTNAME: "127.0.0.1" });
    let ready = false;
    for (let i = 0; i < 80; i++) {
      if (await fetch(env.APP_URL + "/api/health/ready").then(r => r.ok, () => false)) { ready = true; break; }
      await new Promise(done => setTimeout(done, 400));
    }
    if (!ready) throw Error("Local test workbench did not start");
    run(["--import", "tsx", "--test", "tests/app-delivery/live.test.ts"]);
  }
  passed = true;
} finally {
  for (const child of children.reverse()) { child.process.kill("SIGTERM"); await child.closed; }
  if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
  await admin.end();
  await writeFile(join(results, "runner.json"), JSON.stringify({ live, passed, database: name, removed: created, time: new Date().toISOString() }, null, 2));
}
