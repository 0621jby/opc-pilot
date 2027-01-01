import "dotenv/config";
import { randomUUID, randomBytes } from "node:crypto";
import { spawnSync, spawn, type ChildProcess } from "node:child_process";
import { setTimeout } from "node:timers/promises";
import { resolve } from "node:path";
import pg from "pg";
import { parseServerEnv } from "../src/lib/env";
import { prepareStandalone, standaloneRoot, standaloneServer } from "./web-runtime";

const sourceUrl = new URL(parseServerEnv(process.env).DATABASE_URL);
if (!["localhost", "127.0.0.1", "[::1]"].includes(sourceUrl.hostname)) {
  throw new Error("Integration tests require a local PostgreSQL development server.");
}
const databaseName = `opc_test_${randomUUID().replaceAll("-", "")}`;
if (!/^opc_test_[a-f0-9]{32}$/.test(databaseName)) throw new Error("Invalid test database name.");
const adminUrl = new URL(sourceUrl);
adminUrl.pathname = "/postgres";
const testUrl = new URL(sourceUrl);
testUrl.pathname = `/${databaseName}`;
const admin = new pg.Client({ connectionString: adminUrl.toString(), connectionTimeoutMillis: 5000 });
let created = false;
let server: ChildProcess | undefined;
let serverClosed: Promise<void> | undefined;
let worker: ChildProcess | undefined;
let workerClosed: Promise<void> | undefined;
const browserTests = process.argv.includes("--e2e");
const testEnvironment = {
  ...process.env, DATABASE_URL: testUrl.toString(), TEST_DATABASE_URL: testUrl.toString(), NODE_ENV: "test",
  AUTH_SECRET: randomBytes(48).toString("hex"), APP_URL: "http://127.0.0.1:3200", E2E_BASE_URL: "http://127.0.0.1:3200", NEXT_TELEMETRY_DISABLED: "1",
  AI_PROVIDER: "mock", WORKER_POLL_INTERVAL_MS: "1000",
} as const;

function run(script: string, args: string[], typescript = false) {
  const child = spawnSync(process.execPath, [...(typescript ? ["--import", "tsx"] : []), resolve(script), ...args], {
    cwd: process.cwd(), windowsHide: true, stdio: "inherit",
    env: testEnvironment,
  });
  if (child.error || child.status !== 0) throw new Error(`Test command failed: ${script}`);
}

try {
  await admin.connect();
  // Only a freshly generated database name is ever created or dropped.
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  created = true;
  run("node_modules/prisma/build/index.js", ["migrate", "deploy"]);
  run("node_modules/prisma/build/index.js", ["migrate", "deploy"]);
  if (!browserTests) {
    run("node_modules/vitest/vitest.mjs", ["run", "--project", "integration"]);
  } else {
    await prepareStandalone();
    run("prisma/seed.ts", [], true);
    worker = spawn(process.execPath, ["--import", "tsx", resolve("src/worker/index.ts")], {
      windowsHide: true, stdio: "inherit", env: testEnvironment,
    });
    workerClosed = new Promise<void>((done) => worker!.once("close", () => done()));
    server = spawn(process.execPath, [standaloneServer], {
      cwd: standaloneRoot, windowsHide: true, stdio: "inherit",
      env: { ...testEnvironment, NODE_ENV: "production", PORT: "3200", HOSTNAME: "127.0.0.1" },
    });
    serverClosed = new Promise<void>((done) => server!.once("close", () => done()));
    let ready = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      if (server.exitCode !== null) throw new Error("Test command failed: production server startup");
      try {
        const response = await fetch(`${testEnvironment.APP_URL}/api/health/ready`, { signal: AbortSignal.timeout(1000) });
        if (response.ok) { ready = true; break; }
      } catch {}
      await setTimeout(250);
    }
    if (!ready) throw new Error("Test command failed: production server readiness");
    run("node_modules/@playwright/test/cli.js", process.env.OPC_ASSISTANT_TEST === "1"
      ? ["test", "assistant.spec.ts", "--grep", "本机推理"] : ["test"]);
  }
} catch (error) {
  console.error(error instanceof Error && error.message.startsWith("Test command") ? error.message : "Integration database setup or cleanup failed. Check local PostgreSQL.");
  process.exitCode = 1;
} finally {
  if (server) { server.kill("SIGTERM"); await serverClosed; }
  if (worker) { worker.kill("SIGTERM"); await workerClosed; }
  if (created) {
    await admin.query(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
    console.info("Removed the isolated test database. Development database was not reset.");
  }
  await admin.end();
}
