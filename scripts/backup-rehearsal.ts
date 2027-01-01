import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { cp, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { createDatabase, type Database } from "../src/lib/database";
import { statementCsv, statementFor } from "../src/modules/operations/collections";
import type { Operation } from "../src/modules/operations/model";
import { executeOperation } from "../src/modules/operations/storage";
import { readDeal, readHistory, readLedger, readPortfolio } from "../src/modules/operations/queries";
import { ledgerCsv } from "../src/modules/operations/report";
import { businessDay, offset } from "../src/modules/operations/values";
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

async function seedOperations(db: Database, ownerId: string) {
  const today = businessDay();
  const past = offset(today, -4);
  const later = offset(today, 14);
  const post = (input: Operation) => executeOperation(db, ownerId, { requestId: randomUUID(), input });
  const { dealId, clientId } = await post({
    kind: "newDeal", client: { name: "演练客户", contact: "", channel: "", notes: "仅限内部" },
    title: "演练交付", nextOn: today, brief: "仅限内部", amount: 123451,
  });
  assert(dealId);
  await post({ kind: "quote", dealId, version: 1, clientVersion: 1, seller: "演练工作室",
    lines: [{ name: "设计", quantity: 1, unit: 123451 }], validUntil: later, nextOn: today, terms: "" });
  await post({ kind: "sign", dealId, signedOn: past, deliverOn: later, revision: 1, version: 2, note: "",
    installments: [{ title: "首款", dueOn: past, amount: 50000 }, { title: "尾款", dueOn: later, amount: 73451 }],
    milestones: [{ title: "设计", dueOn: later }] });
  const [first, last] = (await readDeal(db, ownerId, dealId)).deal.installments;
  await post({ kind: "collection", dealId, version: 3, installmentId: first.id, note: "仅限内部", nextOn: later });
  await post({ kind: "cost", dealId, version: 4, amount: 1034, bookedOn: today, note: "仅限内部" });
  const allocation = {
    kind: "splitReceipt", dealId, version: 5, bookedOn: today, amount: 60001, note: "仅限内部",
    allocations: [{ installmentId: first.id, amount: 45000 }, { installmentId: last.id, amount: 15001 }],
  } satisfies Operation;
  await post(allocation);
  const entry = (await readLedger(db, ownerId, { page: 1, flow: "receipt" })).rows[0];
  await post({ kind: "reverse", dealId, version: 6, entryId: entry.id, note: "演练更正" });
  const request = { requestId: randomUUID(), input: { ...allocation, version: 7, amount: 60002,
    allocations: [allocation.allocations[0], { ...allocation.allocations[1], amount: 15002 }] } };
  await executeOperation(db, ownerId, request);
  return { ownerId, dealId, clientId, request, today };
}

async function operationSnapshot(db: Database, seeded: Awaited<ReturnType<typeof seedOperations>>) {
  const { ownerId, dealId, clientId, today } = seeded;
  const detail = await readDeal(db, ownerId, dealId);
  const history = await readHistory(db, ownerId, { page: 1, dealId });
  const ledger = await readLedger(db, ownerId, { page: 1, dealId }, true);
  const book = await readPortfolio(db, ownerId);
  // Use the same statement date even if a rehearsal crosses midnight.
  const statement = statementFor({ ...book, today }, clientId, false);
  assert(statement);
  assert.equal(detail.deal.version, 8);
  assert.equal(history.total, 8);
  assert.equal(ledger.total, 7);
  assert.equal(ledger.receipt, 60002);
  assert.equal(ledger.cost, 1034);
  assert.equal(ledger.rows.filter((r) => r.reversed).length, 2);
  assert.equal(detail.deal.installments[0].followUpOn, offset(today, 14));
  assert.equal(statement.totals.remaining, 63449);
  assert.equal(statement.totals.overdue, 5000);
  assert(!statementCsv(statement, false).includes("仅限内部"));
  return { detail, history, ledger, csv: ledgerCsv(ledger.rows), statement: statementCsv(statement, false) };
}

try {
  let workflowId = "";
  let saved: Awaited<ReturnType<typeof seedOperations>> | undefined;
  let expected: Awaited<ReturnType<typeof operationSnapshot>> | undefined;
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
      saved = await seedOperations(db, actor.id);
      expected = await operationSnapshot(db, saved);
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
      assert(saved && expected);
      assert.deepEqual(await operationSnapshot(db, saved), expected);
      assert.equal((await executeOperation(db, saved.ownerId, saved.request)).replayed, true);
      assert.deepEqual(await operationSnapshot(db, saved), expected);
      console.info("PASS: deal, reminder, 8 operations, 7 ledger rows, corrections and customer statement reconcile after restore and replay.");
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
