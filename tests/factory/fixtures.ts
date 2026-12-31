import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { Database } from "../../src/lib/database";
import { decideReview } from "../../src/modules/approvals/service";
import { createProject } from "../../src/modules/projects/service";
import { startWorkflow } from "../../src/modules/workflows/service";
import { processNext } from "../../src/modules/workflows/execute";
import { mockProvider } from "../../src/providers/mock";
import { git } from "../../src/modules/software-factory/workspace";

export async function sourceFixture(projectId = "fixture") {
  const runtime = resolve(".local", "software-factory");
  await mkdir(resolve(".local"), { recursive: true });
  const parent = await mkdtemp(resolve(".local", "factory-test-"));
  const path = join(parent, "source");
  await mkdir(path);
  await git(["-C", path, "init", "--quiet", "--template=", "--object-format=sha1"]);
  await writeFile(join(path, "value.mjs"), "export const value = 1;\n");
  await writeFile(join(path, "test.mjs"), "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport {value} from './value.mjs';\ntest('positive value', () => assert.ok(value > 0));\n");
  await git(["-C", path, "add", "--", "value.mjs", "test.mjs"]);
  await git(["-C", path, "-c", "user.name=Test", "-c", "user.email=test@opc.invalid", "commit", "--quiet", "-m", "fixture"]);
  return { parent, runtime, repository: { id: "sample", projectId, name: "验证用代码库", path, testEntry: "test.mjs" } };
}

export async function approvedPlan(db: Database, userId: string) {
  const project = await createProject(db, userId, { name: "软件工厂验收", goal: "交付经过审查的开发补丁" });
  const workflow = await startWorkflow(db, userId, project.id, { mode: "mock", kind: "venture", requestKey: randomUUID() });
  const tick = () => processNext(db, "factory-test-agent", { mock: mockProvider }, new AbortController().signal);
  if (!await tick()) throw new Error("Missing CEO task");
  for (const key of ["prd", "market", "architecture"]) {
    if (!await tick()) throw new Error("Missing prerequisite: " + key);
    const approval = await db.approval.findFirstOrThrow({ where: { task: { workflowId: workflow.id, key }, status: "pending" }, include: { items: true } });
    await decideReview(db, userId, project.id, approval.id, { action: "approve", lockVersion: approval.lockVersion,
      artifactVersionIds: approval.items.map(({ artifactVersionId }) => artifactVersionId) });
  }
  for (let n = 0; n < 4 && await tick(); n++);
  const plan = await db.taskOutput.findFirstOrThrow({ where: { projectId: project.id, task: { workflowId: workflow.id }, type: "development_plan" } });
  return { projectId: project.id, planVersionId: plan.artifactVersionId };
}
