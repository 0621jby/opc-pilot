import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase } from "../../src/lib/database";
import { databaseReady } from "../../src/lib/health";
import { seedCatalog, seedDemo } from "../../prisma/seed-data";
import { heartbeat } from "../../src/worker/heartbeat";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/^\/opc_test_[a-f0-9]{32}$/.test(new URL(url).pathname)) throw new Error("Use pnpm test:integration to provision an isolated test database.");
const db = createDatabase(url);
const ids = { user: randomUUID(), workspace: randomUUID(), project: randomUUID(), otherProject: randomUUID(), workflow: randomUUID(), otherWorkflow: randomUUID(), task: randomUUID(), otherTask: randomUUID() };

beforeAll(async () => {
  await seedCatalog(db);
  await db.user.create({ data: { id: ids.user, name: "Test owner", email: `${ids.user}@opc.invalid` } });
  await db.workspace.create({ data: { id: ids.workspace, name: "Test workspace" } });
  await db.workspaceMember.create({ data: { workspaceId: ids.workspace, userId: ids.user, role: "owner" } });
  for (const projectId of [ids.project, ids.otherProject]) {
    await db.project.create({ data: { id: projectId, workspaceId: ids.workspace, name: "测试项目", goal: "持久化中文内容" } });
    await db.projectMember.create({ data: { projectId, workspaceId: ids.workspace, userId: ids.user, role: "owner" } });
  }
  for (const [id, projectId, taskId] of [[ids.workflow, ids.project, ids.task], [ids.otherWorkflow, ids.otherProject, ids.otherTask]]) {
    await db.workflowRun.create({ data: { id, projectId, title: "Test plan", plan: {} } });
    await db.task.create({ data: { id: taskId, projectId, workflowId: id, agentId: "product_manager", title: "PRD", instruction: "Test" } });
  }
});
afterAll(async () => { await db.$disconnect(); });

describe("PostgreSQL foundation", () => {
  it("reports migrated application readiness", async () => {
    await expect(databaseReady(db)).resolves.toBeUndefined();
  });
  it("persists project data across separate connections", async () => {
    const another = createDatabase(url!);
    try {
      const project = await another.project.findUniqueOrThrow({ where: { id: ids.project } });
      expect(project.goal).toBe("持久化中文内容");
    } finally { await another.$disconnect(); }
  });
  it("seeds idempotently and preserves later user edits", async () => {
    const enabledBefore = await db.agent.count({ where: { enabled: true } });
    await seedCatalog(db); await seedDemo(db); await seedDemo(db);
    await db.project.update({ where: { id: "demo-project" }, data: { name: "Edited demo" } });
    await seedDemo(db);
    expect(await db.agent.count()).toBe(6);
    expect(await db.agent.count({ where: { enabled: true } })).toBe(enabledBefore);
    expect(await db.project.count({ where: { id: "demo-project", isDemo: true, name: "Edited demo" } })).toBe(1);
    expect(await db.account.count({ where: { userId: "demo-owner" } })).toBe(0);
  });
  it("requires project members to belong to the same workspace", async () => {
    const stranger = await db.user.create({ data: { name: "Stranger", email: `${randomUUID()}@opc.invalid` } });
    await expect(db.projectMember.create({ data: { projectId: ids.project, workspaceId: ids.workspace, userId: stranger.id } })).rejects.toThrow();
  });
  it("rejects cross-project workflow assignment", async () => {
    await expect(db.task.create({ data: { projectId: ids.otherProject, workflowId: ids.workflow, agentId: "architect", title: "Invalid", instruction: "Invalid" } })).rejects.toThrow();
  });
  it("rejects cross-workflow dependencies and self-dependencies", async () => {
    await expect(db.taskDependency.create({ data: { taskId: ids.task, dependsOnId: ids.otherTask, workflowId: ids.workflow, projectId: ids.project } })).rejects.toThrow();
    await expect(db.taskDependency.create({ data: { taskId: ids.task, dependsOnId: ids.task, workflowId: ids.workflow, projectId: ids.project } })).rejects.toThrow();
  });
  it("keeps artifact versions immutable and rejects duplicate versions", async () => {
    const artifact = await db.artifact.create({ data: { projectId: ids.project, title: "PRD", type: "prd" } });
    const data = { artifactId: artifact.id, projectId: ids.project, version: 1, content: { body: "Original" }, summary: "Original", mode: "mock" as const, editedById: ids.user };
    const version = await db.artifactVersion.create({ data });
    await expect(db.artifactVersion.update({ where: { id: version.id }, data: { content: { body: "Overwrite" } } })).rejects.toThrow();
    await expect(db.artifactVersion.create({ data })).rejects.toThrow();
    expect((await db.artifactVersion.findUniqueOrThrow({ where: { id: version.id } })).content).toEqual({ body: "Original" });
  });
  it("rejects cross-project input and approval references", async () => {
    const artifact = await db.artifact.create({ data: { projectId: ids.otherProject, title: "Other PRD", type: "prd" } });
    const version = await db.artifactVersion.create({ data: { artifactId: artifact.id, projectId: ids.otherProject, version: 1, content: {}, summary: "Other", mode: "mock", editedById: ids.user } });
    await expect(db.taskInput.create({ data: { taskId: ids.task, projectId: ids.project, artifactVersionId: version.id, revision: 1 } })).rejects.toThrow();
    const approval = await db.approval.create({ data: { taskId: ids.task, projectId: ids.project, revision: 1 } });
    await expect(db.approvalItem.create({ data: { approvalId: approval.id, projectId: ids.project, artifactVersionId: version.id } })).rejects.toThrow();
  });
  it("requires actual human approval before creating an approved decision", async () => {
    const approval = await db.approval.create({ data: { taskId: ids.task, projectId: ids.project, revision: 2 } });
    const data = { projectId: ids.project, type: "approved_decision" as const, content: "Decision", source: {}, status: "active" as const };
    await expect(db.projectMemory.create({ data })).rejects.toThrow();
    await expect(db.projectMemory.create({ data: { ...data, approvalId: approval.id } })).rejects.toThrow();
    await db.approval.update({ where: { id: approval.id }, data: { status: "approved", decidedById: ids.user, decidedAt: new Date() } });
    await expect(db.projectMemory.create({ data: { ...data, approvalId: approval.id } })).resolves.toMatchObject({ type: "approved_decision" });
  });
  it("rejects invalid confidence values", async () => {
    await expect(db.projectMemory.create({ data: { projectId: ids.project, type: "assumption", content: "Hypothesis", source: {}, confidence: 1.5 } })).rejects.toThrow();
  });
  it("rolls back incomplete multi-entity operations", async () => {
    const id = randomUUID();
    await expect(db.$transaction(async (tx) => {
      await tx.project.create({ data: { id, workspaceId: ids.workspace, name: "Should roll back", goal: "Test" } });
      throw new Error("Simulated failure");
    })).rejects.toThrow("Simulated failure");
    expect(await db.project.findUnique({ where: { id } })).toBeNull();
  });
  it("writes heartbeat without creating tasks or fake executions", async () => {
    const id = randomUUID();
    const before = await db.task.count();
    const runsBefore = await db.agentRun.count();
    await heartbeat(db, id); await heartbeat(db, id);
    expect(await db.workerHeartbeat.count({ where: { id } })).toBe(1);
    expect(await db.task.count()).toBe(before);
    expect(await db.agentRun.count()).toBe(runsBefore);
  });
});
