import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createDatabase } from "../../src/lib/database";
import { createDelivery, mutateDelivery, deliveryPage, launchDelivery, downloadDelivery } from "../../src/modules/app-delivery/service";
import { factoryConfig, hash } from "../../src/modules/software-factory/config";
import { changeCodeTask, stableReport } from "../../src/modules/software-factory/service";
import { specificationHash } from "../../src/modules/app-delivery/contracts";
import { monitorDeliveries, runDeliveryQueue } from "../../src/modules/app-delivery/worker";
import { readLocalBindings } from "../../src/modules/software-factory/config";
import { openWorkspace, prepareWorkspace, freezeCandidate } from "../../src/modules/software-factory/workspace";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
const url = process.env.TEST_DATABASE_URL;
if (!url || !/^\/opc_app_test_[a-f0-9]{32}$/.test(new URL(url).pathname)) throw Error("Use pnpm test:apps");
const db = createDatabase(url); after(() => db.$disconnect());
// Non-Windows hosts must still reject the real executor. Then use the existing
// demo task mode to exercise the same database, Git, preview and review paths.
const native = process.platform === "win32";
const watch = native ? runDeliveryQueue : monitorDeliveries;
const originalMode = process.env.OPC_FACTORY_MODE;
afterEach(() => { process.env.OPC_FACTORY_MODE = originalMode; });
async function launchFixture(id: string) {
  if (!native) {
    await assert.rejects(launchDelivery(db, id), { code: "FACTORY_DISABLED" });
    process.env.OPC_FACTORY_MODE = "demo";
  }
  await launchDelivery(db, id);
  const task = await db.codeTask.findFirstOrThrow({ where: { projectId: id } });
  assert.equal(task.mode, native ? "codex" : "demo");
}
const spec = { name: "真实独立项目", summary: "一个可以添加任务并在刷新后保留内容的本地清单。", features: ["添加任务", "浏览器保存"], constraints: ["不使用外部依赖"] };
const acceptance = [{ id: "add", title: "添加任务", steps: [{ action: "text", target: "list", value: "hello" }] },
  { id: "persist", title: "刷新后数据还在", steps: [{ action: "reload" }, { action: "text", target: "list", value: "hello" }] }];
test("new app membership, frozen confirmation, independent source and existing code approval lifecycle", { timeout: 30000 }, async () => {
  const user = await db.user.create({ data: { name: "本地开发者", email: randomUUID() + "@opc.invalid" } });
  const other = await db.user.create({ data: { name: "另一个用户", email: randomUUID() + "@opc.invalid" } });
  const input = { idea: "做一个能添加和保存任务的本地清单应用。", requestKey: randomUUID() };
  const created = await createDelivery(db, user.id, input);
  assert.deepEqual(await createDelivery(db, user.id, input), created);
  await assert.rejects(deliveryPage(db, other.id, created.id), { status: 404 });
  await assert.rejects(mutateDelivery(db, other.id, created.id, { action: "replan", revision: 0 }), { status: 404 });
  // Explicit planner fixture; this test does not claim a real model call.
  await db.appDelivery.update({ where: { projectId: created.id }, data: { state: "ready", specification: spec, acceptance } });
  await mutateDelivery(db, user.id, created.id, { action: "confirm", revision: 0, specification: spec, acceptance, authorized: true });
  const frozen = await deliveryPage(db, user.id, created.id);
  assert.equal(frozen.app.specificationHash, specificationHash(spec, acceptance));
  assert.ok(frozen.app.confirmedAt && frozen.app.planVersionId);
  await assert.rejects(db.appDelivery.update({ where: { projectId: created.id }, data: { acceptance: [] } }), /immutable/);
  await assert.rejects(db.appDelivery.update({ where: { projectId: created.id }, data: { specification: { ...spec, name: "未经确认的变化" } } }), /immutable/);
  await assert.rejects(mutateDelivery(db, user.id, created.id, { action: "replan", revision: frozen.app.revision }), { code: "SPEC_FROZEN" });
  await assert.rejects(mutateDelivery(db, user.id, created.id, { action: "confirm", revision: frozen.app.revision, specification: spec, acceptance, authorized: true }), { code: "NOT_READY" });
  await launchFixture(created.id);
  const launched = await deliveryPage(db, user.id, created.id);
  assert.ok(launched.app.codeTaskId); assert.equal(launched.code?.task.status, "queued");
  assert.equal(await db.task.count({ where: { projectId: created.id, key: "app_confirmation" } }), 1, "one real human confirmation checkpoint");
  assert.equal(await db.agentRun.count({ where: { projectId: created.id } }), 0, "do not fake six completed AI executions");
  const memories = await db.projectMemory.count({ where: { projectId: created.id, type: "approved_decision", status: "active" } }); assert.equal(memories, 1);
  await assert.rejects(downloadDelivery(db, user.id, created.id), { code: "NO_CANDIDATE" });
  await changeCodeTask(db, user.id, created.id, launched.app.codeTaskId!, { action: "pause", revision: launched.code!.task.revision }, factoryConfig());
  const paused = await deliveryPage(db, user.id, created.id); assert.equal(paused.code?.task.status, "paused");
  await changeCodeTask(db, user.id, created.id, launched.app.codeTaskId!, { action: "resume", revision: paused.code!.task.revision }, factoryConfig());
  const resumed = await deliveryPage(db, user.id, created.id); assert.equal(resumed.code?.task.status, "queued");
  // A recorded failure fixture exercises scheduling only; no model execution is claimed here.
  const task = await db.codeTask.findUniqueOrThrow({ where: { id: launched.app.codeTaskId! } });
  async function failedCandidate(version: number) {
    const run = await db.codeRun.create({ data: { taskId: task.id, projectId: task.projectId, attempt: version, phase: "tests", status: "completed", workerId: "failure-fixture", leaseUntil: new Date(), endedAt: new Date() } });
    const report = { tree: task.baseTree, status: "failed", executed: 1, passed: 0, failed: 1, exitCode: 1, output: "fixture business check failed", durationMs: 1, profile: "failure-fixture" };
    await db.codeCandidate.create({ data: { taskId: task.id, projectId: task.projectId, runId: run.id, version, tree: task.baseTree,
      patch: "fixture diff", patchHash: hash("fixture diff"), files: [], testReport: report, testHash: hash(stableReport(report)) } });
    await db.codeTask.update({ where: { id: task.id }, data: { status: "review_ready", phase: "tests", candidateVersion: version } });
  }
  await failedCandidate(1);
  const abort = new AbortController();
  const scheduling = watch(db, "repair-fixture", abort.signal);
  try {
    for (let i = 0; i < 40; i++) {
      if ((await db.codeTask.findUniqueOrThrow({ where: { id: task.id } })).status === "queued") break;
      await new Promise(done => setTimeout(done, 100));
    }
    const corrected = await db.codeTask.findUniqueOrThrow({ where: { id: task.id } });
    assert.equal(corrected.status, "queued"); assert.match(corrected.feedback!, /最多一次/);
    assert.equal((await db.appDelivery.findUniqueOrThrow({ where: { projectId: task.projectId } })).repairCount, 1);
    await failedCandidate(2);
    await new Promise(done => setTimeout(done, 1800));
    assert.equal((await db.codeTask.findUniqueOrThrow({ where: { id: task.id } })).status, "review_ready", "a second automatic correction must never be queued");
  } finally { abort.abort(); await scheduling; }
});

test("stopped preview means its actual listener is closed, and restart waits for shutdown", { timeout: 20000 }, async () => {
  const user = await db.user.create({ data: { name: "预览验收", email: randomUUID() + "@opc.invalid" } });
  const { id } = await createDelivery(db, user.id, { idea: "创建一个能在本机启动和停止的任务清单。", requestKey: randomUUID() });
  await db.appDelivery.update({ where: { projectId: id }, data: { state: "ready", specification: spec, acceptance } });
  await mutateDelivery(db, user.id, id, { action: "confirm", revision: 0, specification: spec, acceptance, authorized: true });
  await launchFixture(id);
  const app = await db.appDelivery.findUniqueOrThrow({ where: { projectId: id } });
  const task = await db.codeTask.findUniqueOrThrow({ where: { id: app.codeTaskId! } });
  const repository = readLocalBindings(process.env.OPC_WORKBENCH_BINDINGS_FILE!).find(binding => binding.repository.projectId === id)!.repository;
  const config = factoryConfig();
  const workspace = await openWorkspace(config.root, task.id, true);
  await prepareWorkspace(workspace, repository, config.root, task.baseCommit, task.baseTree);
  // Explicit candidate fixture; this check exercises real preview lifecycle, not a model call.
  await writeFile(join(workspace.work, "app.js"), "document.querySelector('#app').textContent='实际预览生命周期';\n");
  const frozen = await freezeCandidate(workspace, task.baseTree);
  const run = await db.codeRun.create({ data: { taskId: task.id, projectId: id, attempt: 1, phase: "tests", status: "completed", workerId: "preview-fixture", leaseUntil: new Date(), endedAt: new Date() } });
  const previewReport = { tree: frozen.tree, status: "passed", profile: "preview-fixture", executed: 1, passed: 1, failed: 0 };
  await db.codeCandidate.create({ data: { taskId: task.id, projectId: id, runId: run.id, version: 1, ...frozen,
    testReport: previewReport, testHash: hash(stableReport(previewReport)) } });
  await db.codeTask.update({ where: { id: task.id }, data: { status: "review_ready", phase: "tests", candidateVersion: 1 } });
  const abort = new AbortController();
  const queue = watch(db, "preview-fixture", abort.signal);
  try {
    await mutateDelivery(db, user.id, id, { action: "preview", revision: app.revision, start: true });
    let running = await deliveryPage(db, user.id, id);
    for (let i = 0; i < 60 && !running.app.previewUrl; i++) {
      await new Promise(done => setTimeout(done, 100)); running = await deliveryPage(db, user.id, id);
    }
    const address = running.app.previewUrl; assert.ok(address);
    assert.equal((await fetch(address)).status, 200);
    await mutateDelivery(db, user.id, id, { action: "preview", revision: running.app.revision, start: false });
    const stopping = await deliveryPage(db, user.id, id);
    assert.equal(stopping.app.previewState, "stopping", "do not claim stopped while the listener is still alive");
    await assert.rejects(mutateDelivery(db, user.id, id, { action: "preview", revision: stopping.app.revision, start: true }), { code: "PREVIEW_STOPPING" });
    let stopped = stopping;
    for (let i = 0; i < 60 && stopped.app.previewState !== "stopped"; i++) {
      await new Promise(done => setTimeout(done, 100)); stopped = await deliveryPage(db, user.id, id);
    }
    assert.equal(stopped.app.previewState, "stopped");
    await assert.rejects(fetch(address));
    await mutateDelivery(db, user.id, id, { action: "preview", revision: stopped.app.revision, start: true });
    let restarted = await deliveryPage(db, user.id, id);
    for (let i = 0; i < 60 && !restarted.app.previewUrl; i++) {
      await new Promise(done => setTimeout(done, 100)); restarted = await deliveryPage(db, user.id, id);
    }
    assert.ok(restarted.app.previewUrl); assert.notEqual(restarted.app.previewUrl, address);
    assert.equal((await fetch(restarted.app.previewUrl)).status, 200);
  } finally { abort.abort(); await queue; }
});
