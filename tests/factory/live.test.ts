import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createDatabase } from "../../src/lib/database";
import { registerAgents } from "../../src/modules/agents/registry";
import { factoryConfig } from "../../src/modules/software-factory/config";
import { createCodexProvider } from "../../src/modules/software-factory/cli";
import { processCodeTask } from "../../src/modules/software-factory/queue";
import { approvedPatch, changeCodeTask, createCodeTask, previewBinding, readCodeTask } from "../../src/modules/software-factory/service";
import { git } from "../../src/modules/software-factory/workspace";
import { approvedPlan, sourceFixture } from "./fixtures";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/^\/opc_factory_test_[a-f0-9]{32}$/.test(new URL(url).pathname)) throw new Error("Use the dedicated live test runner.");
const db = createDatabase(url);
after(() => db.$disconnect());

test("real Codex edits a fixture, runs frozen tests and delivers an approved patch without changing the source", { timeout: 15 * 60_000 }, async (context) => {
  await db.$transaction(registerAgents);
  const owner = await db.user.create({ data: { name: "真实运行验收", email: randomUUID() + "@opc.invalid" } });
  const { projectId, planVersionId } = await approvedPlan(db, owner.id);
  const { repository, runtime } = await sourceFixture(projectId);
  await writeFile(join(repository.path, "value.mjs"), "// 未提交的用户内容\n");
  const config = factoryConfig({ ...process.env, OPC_FACTORY_MODE: "codex",
    OPC_FACTORY_DATA_ROOT: runtime, OPC_FACTORY_CODEX_USER_IDS: owner.id, OPC_FACTORY_REPOSITORIES: JSON.stringify([repository]) });
  const { commit } = await previewBinding(db, owner.id, projectId, repository.id, config);
  const { id } = await createCodeTask(db, owner.id, projectId, {
    requestKey: randomUUID(), authorized: true, repositoryId: repository.id, withMemory: false,
    baseCommit: commit, planVersionId, title: "Set the exported value to two",
    instruction: "This is a bounded fixture acceptance task. Change only value.mjs: replace `export const value = 1;` with `export const value = 2;`. Do not modify the test or create other files.",
  }, config);
  const provider = createCodexProvider(config, (message) => context.diagnostic(message));
  const read = () => readCodeTask(db, owner.id, projectId, id);
  assert.equal(await processCodeTask(db, "live-fixture", config, provider, context.signal), true);
  const coded = await read();
  assert.equal(coded.task.phase, "tests", coded.task.errorCode ?? coded.task.status);
  assert.equal(await processCodeTask(db, "live-fixture", config, provider, context.signal), true);
  const { task, candidate } = await read();
  assert.equal(task.status, "review_ready", task.errorCode ?? task.status);
  assert.ok(candidate?.testHash && candidate.testReport);
  assert.deepEqual(candidate.files, [{ status: "M", path: "value.mjs" }]);
  assert.match(candidate.patch, /\+export const value = 2;/);
  assert.equal(task.runs[0]?.phase, "tests");
  assert.equal(task.runs[1]?.engine, config.cli?.version);
  await assert.rejects(approvedPatch(db, owner.id, projectId, id, candidate.id), { code: "PATCH_UNAVAILABLE" });
  await changeCodeTask(db, owner.id, projectId, id, {
    action: "approve", revision: task.revision, candidateId: candidate.id, tree: candidate.tree,
    patchHash: candidate.patchHash, testHash: candidate.testHash, feedback: "隔离测试样例验收",
  }, config);
  const exported = await approvedPatch(db, owner.id, projectId, id, candidate.id);
  assert.equal(exported.patch, candidate.patch);
  assert.equal(exported.baseCommit, commit);
  assert.equal(await readFile(join(repository.path, "value.mjs"), "utf8"), "// 未提交的用户内容\n");
  assert.equal((await git(["-C", repository.path, "rev-parse", "HEAD"])).toString("utf8").trim(), commit);
  context.diagnostic("Verified CLI " + config.cli?.version + ": 1 frozen test passed; approved candidate " + candidate.tree.slice(0, 12));
});
