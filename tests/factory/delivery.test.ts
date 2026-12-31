import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createDatabase } from "../../src/lib/database";
import { registerAgents } from "../../src/modules/agents/registry";
import { approvedPatch, changeCodeTask, createCodeTask, previewBinding, readCodeTask } from "../../src/modules/software-factory/service";
import { processCodeTask } from "../../src/modules/software-factory/queue";
import { createCodexProvider } from "../../src/modules/software-factory/cli";
import { demoProvider, type CodeExecutionProvider } from "../../src/modules/software-factory/provider";
import type { FactoryConfig } from "../../src/modules/software-factory/config";
import { approvedPlan, sourceFixture } from "./fixtures";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/^opc_factory_test_[a-f0-9]{32}$/.test(new URL(url).pathname.slice(1))) throw new Error("Run with pnpm test:factory.");
const db = createDatabase(url);
const signal = new AbortController().signal;
after(() => db.$disconnect());

test("V1 plan feeds an idempotent scoped task; pause, failed tests, revision and export are version-bound", { timeout: 45_000 }, async (context) => {
  await db.$transaction(registerAgents);
  const owner = await db.user.create({ data: { email: randomUUID() + "@opc.invalid", name: "开发项目负责人" } });
  const stranger = await db.user.create({ data: { email: randomUUID() + "@opc.invalid", name: "无权限账户" } });
  const { projectId, planVersionId } = await approvedPlan(db, owner.id);
  const { repository, runtime, parent } = await sourceFixture(projectId);
  const config: FactoryConfig = { mode: "demo", repositories: [repository], root: runtime, cli: null, allow: new Set() };
  const base = await previewBinding(db, owner.id, projectId, repository.id, config);
  assert.ok(!Object.hasOwn(base, "path"));
  await assert.rejects(previewBinding(db, stranger.id, projectId, repository.id, config), { status: 404 });
  const payload = { requestKey: randomUUID(), repositoryId: repository.id, baseCommit: base.commit, planVersionId,
    title: "改进本地运行", instruction: "增加一份交付指南", authorized: true, withMemory: false };
  const created = await createCodeTask(db, owner.id, projectId, payload, config);
  assert.deepEqual(await createCodeTask(db, owner.id, projectId, payload, config), created);
  const taskId = created.id;
  await assert.rejects(readCodeTask(db, stranger.id, projectId, taskId), { status: 404 });
  await assert.rejects(changeCodeTask(db, stranger.id, projectId, taskId, { action: "pause", revision: 0 }, config), { status: 404 });

  let codeCalls = 0;
  let testCalls = 0;
  const checkExecutable = process.env.OPC_FACTORY_VERIFY_CLI_EXE;
  const checkVersion = process.env.OPC_FACTORY_VERIFY_CLI_VERSION;
  const checkHome = join(parent, "empty-codex-home");
  await mkdir(checkHome);
  const native = checkExecutable && checkVersion && process.platform === "win32" ? createCodexProvider({ ...config,
    cli: { executable: checkExecutable, version: checkVersion, home: checkHome } }) : null;
  const entered = Promise.withResolvers<void>();
  const provider: CodeExecutionProvider = {
    async execute(...args) { codeCalls++; return demoProvider.execute(...args); },
    async test(context, snapshot, tree) {
      testCalls++;
      if (testCalls === 1) {
        entered.resolve();
        if (!context.signal.aborted) await new Promise<void>((done) => context.signal.addEventListener("abort", () => done(), { once: true }));
        return { status: "interrupted" };
      }
      if (testCalls === 2) return { tree, status: "failed", durationMs: 5, executed: 1, passed: 0, failed: 1, exitCode: 1, profile: "fixture", output: "Assertion failed" };
      return (native ?? demoProvider).test(context, snapshot, tree);
    },
  };
  const tick = () => processCodeTask(db, "factory-one", config, provider, signal);
  const detail = () => readCodeTask(db, owner.id, projectId, taskId);
  const command = (revision: number, action: string, fields = {}) => changeCodeTask(db, owner.id, projectId, taskId, { revision, action, ...fields }, config);
  assert.equal(await tick(), true);
  const testing = tick();
  await Promise.race([entered.promise, testing.then(() => assert.fail("test did not start"))]);
  const live = await detail();
  assert.equal(live.task.status, "testing");
  assert.equal(await processCodeTask(db, "factory-two", config, provider, signal), false);
  await command(live.task.revision, "pause");
  await testing;
  const paused = await detail();
  assert.equal(paused.task.status, "paused");
  assert.equal(paused.task.phase, "tests");
  assert.ok(paused.candidate);
  await assert.rejects(approvedPatch(db, owner.id, projectId, taskId, paused.candidate.id), { code: "PATCH_UNAVAILABLE" });
  await command(paused.task.revision, "resume");
  await tick();
  assert.equal(codeCalls, 1, "resuming tests must not replay code generation");

  async function proof() {
    const { task, candidate, events } = await detail();
    assert.equal(task.status, "review_ready");
    assert.ok(candidate?.testHash);
    return { task, candidate, events, fields: { candidateId: candidate.id, patchHash: candidate.patchHash, testHash: candidate.testHash, tree: candidate.tree, feedback: "" } };
  }
  const failed = await proof();
  assert.equal(failed.candidate.id, paused.candidate.id);
  assert.ok(failed.events.some(({ message }) => message.includes("未通过")));
  await assert.rejects(command(failed.task.revision, "approve", failed.fields), { code: "TESTS_REQUIRED" });
  await command(failed.task.revision, "reject", { ...failed.fields, feedback: "修复项目测试" });
  const rejected = await detail();
  await command(rejected.task.revision, "revise", { feedback: "改正已知失败" });
  await tick(); await tick();
  const passed = await proof();
  assert.equal(passed.candidate.version, 2);
  if (native) {
    assert.match(JSON.stringify(passed.candidate.testReport), /node --test/);
    assert.ok(passed.candidate.testReport && typeof passed.candidate.testReport === "object" &&
      "status" in passed.candidate.testReport && passed.candidate.testReport.status === "passed", JSON.stringify(passed.candidate.testReport));
    context.diagnostic("The pinned installed Codex passed the real Node test inside its read-only Windows scope.");
  }
  assert.notEqual(passed.candidate.tree, failed.candidate.tree);
  await assert.rejects(command(passed.task.revision, "approve", failed.fields), { code: "CODE_STATE_CHANGED" });
  await assert.rejects(command(passed.task.revision, "approve", { ...passed.fields, testHash: "0".repeat(64) }), { code: "CODE_STATE_CHANGED" });
  await assert.rejects(db.codeCandidate.update({ where: { id: passed.candidate.id }, data: { patch: "tampered" } }));
  await command(passed.task.revision, "approve", passed.fields);
  const patch = await approvedPatch(db, owner.id, projectId, taskId, passed.candidate.id);
  assert.equal(patch.baseCommit, base.commit);
  assert.equal(patch.patch, passed.candidate.patch);
  await assert.rejects(approvedPatch(db, stranger.id, projectId, taskId, passed.candidate.id), { status: 404 });
  const approved = await detail();
  await command(approved.task.revision, "revise", { feedback: "补充错误示例" });
  await assert.rejects(approvedPatch(db, owner.id, projectId, taskId, passed.candidate.id), { code: "PATCH_UNAVAILABLE" });
  const old = await readCodeTask(db, owner.id, projectId, taskId, { version: 2 });
  assert.equal(old.candidate?.decision, "approved");
  assert.ok(old.candidate?.supersededAt);

  // An abandoned post-claim lease cannot submit another coding turn automatically.
  const current = await db.codeTask.findUniqueOrThrow({ where: { id: taskId } });
  await db.$transaction(async (tx) => {
    await tx.codeTask.update({ where: { id: taskId }, data: { status: "running", attempt: { increment: 1 } } });
    await tx.codeRun.create({ data: { taskId, projectId, attempt: current.attempt + 1, phase: "code",
      workerId: "lost-worker", leaseUntil: new Date(Date.now() - 5_000) } });
  });
  assert.equal(await tick(), false);
  const uncertain = await detail();
  assert.equal(uncertain.task.status, "recovery_required");
  await assert.rejects(command(uncertain.task.revision, "resume"), { code: "CODE_STATE_CHANGED" });
  assert.equal(codeCalls, 2);
});
