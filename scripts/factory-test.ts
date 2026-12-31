import "dotenv/config";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import pg from "pg";
import { parseServerEnv } from "../src/lib/env";
import { prepareStandalone, standaloneRoot, standaloneServer } from "./web-runtime";

const tryout = process.argv.includes("--tryout");
const browser = process.argv.includes("--browser") || tryout;
const live = process.argv.includes("--live");
if ((live || tryout) && (!process.env.OPC_FACTORY_CODEX_HOME || !process.env.OPC_FACTORY_CODEX_EXE || !process.env.OPC_FACTORY_CODEX_VERSION)) {
  throw new Error("Live verification requires an explicitly configured dedicated Codex login and pinned CLI.");
}
const sourceUrl = new URL(parseServerEnv(process.env).DATABASE_URL);
if (!["localhost", "127.0.0.1", "[::1]"].includes(sourceUrl.hostname)) throw new Error("Factory tests require a local database.");
const name = `opc_factory_test_${randomUUID().replaceAll("-", "")}`;
const adminUrl = new URL(sourceUrl);
adminUrl.pathname = "/postgres";
sourceUrl.pathname = "/" + name;
const admin = new pg.Client({ connectionString: adminUrl.toString(), connectionTimeoutMillis: 5000 });
const port = tryout ? "3202" : "3201";
const appUrl = "http://127.0.0.1:" + port;
const environment = {
  ...process.env, NODE_ENV: "test" as const, DATABASE_URL: sourceUrl.toString(), TEST_DATABASE_URL: sourceUrl.toString(),
  AUTH_SECRET: randomBytes(48).toString("hex"), APP_URL: appUrl, NEXT_TELEMETRY_DISABLED: "1", AI_PROVIDER: "mock", WORKER_POLL_INTERVAL_MS: "1000",
  OPC_FACTORY_MODE: "off", OPC_FACTORY_REPOSITORIES: "[]", OPC_FACTORY_DATA_ROOT: resolve(".local/software-factory"),
  OPC_WORKBENCH_BINDINGS_FILE: undefined,
};
const children: { child: ChildProcess; closed: Promise<void> }[] = [];
let created = false;

function run(args: string[], env: NodeJS.ProcessEnv = environment, capture = false) {
  const child = spawnSync(process.execPath, args, { windowsHide: true, env, stdio: capture ? "pipe" : "inherit", encoding: "utf8" });
  if (child.error || child.status !== 0) throw new Error("Factory verification command failed: " + args.at(-1));
  return child.stdout;
}

function launch(args: string[], env: NodeJS.ProcessEnv, cwd = process.cwd()) {
  const child = spawn(process.execPath, args, { windowsHide: true, env, cwd, stdio: "inherit" });
  const closed = new Promise<void>((done) => { child.once("error", () => done()); child.once("close", () => done()); });
  children.push({ child, closed });
  return child;
}

try {
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  created = true;
  for (const _ of [1, 2]) run(["node_modules/prisma/build/index.js", "migrate", "deploy"]);
  if (live) {
    run(["--import", "tsx", "--test", "tests/factory/live.test.ts"]);
  } else if (browser) {
    await prepareStandalone();
    const raw = run(["--import", "tsx", "tests/factory/browser-seed.ts", ...(tryout ? ["--tryout"] : [])], environment, true);
    const seeded = JSON.parse(raw) as { repositories: string; projectId?: string; userId?: string; email: string; password: string };
    const trialDirectory = resolve(".local/workbench-trials", name);
    const runtime = { ...environment, OPC_FACTORY_MODE: tryout ? "codex" : "demo", OPC_FACTORY_REPOSITORIES: seeded.repositories,
      OPC_WORKBENCH_BINDINGS_FILE: tryout ? resolve(trialDirectory, "repositories.json") : undefined };
    launch(["--import", "tsx", resolve("src/worker/index.ts")], runtime);
    const server = launch([standaloneServer], { ...runtime, NODE_ENV: "production", PORT: port, HOSTNAME: "127.0.0.1" }, standaloneRoot);
    let ready = false;
    for (let attempt = 0; attempt < 60 && server.exitCode === null; attempt++) {
      if (await fetch(appUrl + "/api/health/ready", { signal: AbortSignal.timeout(500) }).then((response) => response.ok, () => false)) {
        ready = true; break;
      }
      await wait(250);
    }
    if (!ready) throw new Error("Factory test server did not start.");
    run(["--import", "tsx", "--test", tryout ? "tests/factory/tryout.test.ts" : "tests/factory/browser.test.ts"], {
      ...runtime, FACTORY_TEST_PROJECT: seeded.projectId, FACTORY_TEST_EMAIL: seeded.email, FACTORY_TEST_PASSWORD: seeded.password,
      FACTORY_TEST_USER: seeded.userId, FACTORY_TEST_RESULTS: trialDirectory,
    });
  } else run(["--import", "tsx", "--test", "tests/factory/workspace.test.ts", "tests/factory/host.test.ts", "tests/factory/delivery.test.ts", "tests/factory/local-binding.test.ts"]);
} finally {
  for (const { child, closed } of children.reverse()) { child.kill("SIGTERM"); await closed; }
  if (created) {
    // Only the random, newly created test database is ever dropped.
    await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    console.info("Removed the isolated Factory test database.");
  }
  await admin.end();
}
