import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { cp, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { createDatabase } from "../src/lib/database";
import { createProject } from "../src/modules/projects/service";
import { startWorkflow } from "../src/modules/workflows/service";
import { processNext } from "../src/modules/workflows/execute";
import { mockProvider } from "../src/providers/mock";
import { createLocalPostgres } from "./postgres-runtime";

const appRoot = await realpath(process.cwd());
const scratchRoot = resolve(appRoot, ".local");
await mkdir(scratchRoot, { recursive: true });
const physicalRoot = await realpath(scratchRoot);
const inside = relative(appRoot, physicalRoot);
if (!inside || inside.startsWith("..") || isAbsolute(inside)) throw new Error("Backup rehearsal must stay inside the workspace.");
const temp = await mkdtemp(resolve(physicalRoot, "opc-rehearsal-"));
const source = resolve(temp, "source");
const restored = resolve(temp, "restored");
await mkdir(source); await mkdir(restored);
const secret = randomBytes(32).toString("hex");
const sourcePort = 55434, restoredPort = 55435;
const connect = (port: number) => "postgresql://opc:" + secret + "@127.0.0.1:" + port + "/opc_rehearsal";

let safeToRemove = true;
async function withCluster(dir: string, port: number, initialize: boolean, action: () => Promise<void>) {
  const server = await createLocalPostgres(dir, secret, port);
  let started = false;
  try {
    if (initialize) await server.initialise();
    safeToRemove = false;
    await server.start(); started = true;
    await action();
  } finally {
    if (started) { await server.stop(); safeToRemove = true; }
    await server.dispose();
  }
}

try {
  let workflowId = "";
  await withCluster(source, sourcePort, true, async () => {
    const admin = await createLocalConnection(sourcePort);
    try { await admin.query('CREATE DATABASE "opc_rehearsal"'); }
    finally { await admin.end(); }
    const url = connect(sourcePort);
    const migration = spawnSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "migrate", "deploy"], {
      env: { ...process.env, DATABASE_URL: url }, stdio: "inherit", windowsHide: true,
    });
    assert.equal(migration.status, 0);
    const db = createDatabase(url);
    try {
      const actor = await db.user.create({ data: { name: "Backup rehearsal", email: "backup@opc.invalid" } });
      const project = await createProject(db, actor.id, { name: "备份演练", goal: "验证项目成果跨实例恢复" });
      const workflow = await startWorkflow(db, actor.id, project.id, { kind: "single", task: "prd", mode: "mock", requestKey: randomUUID() });
      workflowId = workflow.id;
      assert(await processNext(db, "backup-rehearsal", { mock: mockProvider }, new AbortController().signal));
      assert.equal(await db.approval.count({ where: { task: { workflowId }, status: "pending" } }), 1);
    } finally { await db.$disconnect(); }
  });
  await cp(resolve(source, "postgres"), resolve(restored, "postgres"), { recursive: true, errorOnExist: true, force: false });
  await withCluster(restored, restoredPort, false, async () => {
    const db = createDatabase(connect(restoredPort));
    try {
      const result = await db.workflowRun.findUniqueOrThrow({ where: { id: workflowId }, include: {
        project: { select: { goal: true } }, tasks: { include: { outputs: { include: { version: true } }, approvals: true } },
      } });
      assert.equal(result.status, "waiting_approval");
      assert.equal(result.project.goal, "验证项目成果跨实例恢复");
      assert.equal(result.tasks[0].outputs[0].version.version, 1);
      assert.equal(result.tasks[0].approvals[0].status, "pending");
      console.info("PASS: isolated cold backup restored project, workflow, artifact version and pending approval.");
    } finally { await db.$disconnect(); }
  });
} finally {
  const path = await realpath(temp);
  const child = relative(physicalRoot, path);
  if (safeToRemove && /^opc-rehearsal-[A-Za-z0-9]+$/.test(child)) await rm(path, { recursive: true, force: true, maxRetries: 3 });
  else console.error("Preserved the rehearsal directory for inspection.");
}

async function createLocalConnection(port: number) {
  const { Client } = await import("pg");
  const client = new Client({ host: "127.0.0.1", port, user: "opc", password: secret, database: "postgres", connectionTimeoutMillis: 3000 });
  await client.connect();
  return client;
}
