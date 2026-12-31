import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase } from "../../src/lib/database";
import { createProject, getProject, listProjects, mutateProject, getDashboard } from "../../src/modules/projects/service";
import { consumeQuota } from "../../src/modules/auth/rate-limit";
import { seedCatalog } from "../../prisma/seed-data";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/^\/opc_test_[a-f0-9]{32}$/.test(new URL(url).pathname)) throw new Error("Use the isolated integration runner.");
const db = createDatabase(url);
const fields = { name: "验证项目", goal: "帮助独立开发者", description: "中文数据", targetUsers: "开发者", techPreferences: "TypeScript", budgetConstraint: "500元", timeConstraint: "4周" };
async function user() { return db.user.create({ data: { name: "Test member", email: `${randomUUID()}@opc.invalid` } }); }
async function fixture() { const owner = await user(); return { owner, project: await createProject(db, owner.id, fields) }; }
async function grant(project: { id: string; workspaceId: string }, userId: string, role: "owner" | "editor" | "viewer") {
  await db.workspaceMember.create({ data: { workspaceId: project.workspaceId, userId, role: "viewer" } });
  await db.projectMember.create({ data: { projectId: project.id, workspaceId: project.workspaceId, userId, role } });
}
beforeAll(() => seedCatalog(db));
afterAll(() => db.$disconnect());

describe("project service authorization and lifecycle", () => {
  it("creates personal workspace, explicit ownership, persisted fields and audit together", async () => {
    const { owner, project } = await fixture();
    expect(project).toMatchObject({ ...fields, version: 1, role: "owner", isDemo: false });
    expect(await db.projectMember.findUnique({ where: { projectId_userId: { projectId: project.id, userId: owner.id } } })).toMatchObject({ role: "owner" });
    expect(await db.activityLog.count({ where: { projectId: project.id, action: "project.created", actorId: owner.id } })).toBe(1);
    const again = await createProject(db, owner.id, { ...fields, name: "Second" });
    expect(again.workspaceId).toBe(project.workspaceId);
  });

  it("rejects forged ownership fields and rolls back invalid identity creation", async () => {
    const owner = await user();
    await expect(createProject(db, owner.id, { ...fields, workspaceId: "foreign", userId: "foreign" })).rejects.toThrow();
    const absent = randomUUID();
    await expect(createProject(db, absent, fields)).rejects.toThrow();
    expect(await db.workspace.findUnique({ where: { id: `personal-${absent}` } })).toBeNull();
  });

  it("hides projects from strangers even within the same workspace", async () => {
    const { owner, project } = await fixture(); const stranger = await user();
    await db.workspaceMember.create({ data: { workspaceId: project.workspaceId, userId: stranger.id, role: "owner" } });
    expect((await listProjects(db, stranger.id)).total).toBe(0);
    await expect(getProject(db, stranger.id, project.id)).rejects.toMatchObject({ status: 404 });
    await expect(mutateProject(db, stranger.id, project.id, { action: "archive", version: 1 })).rejects.toMatchObject({ status: 404 });
    await expect(mutateProject(db, stranger.id, project.id, { confirmation: project.name, version: 1 }, true)).rejects.toMatchObject({ status: 404 });
    expect((await getProject(db, owner.id, project.id)).version).toBe(1);
  });

  it("allows viewer reads but refuses every write and editor deletion", async () => {
    const { project } = await fixture(); const viewer = await user(); const editor = await user();
    await grant(project, viewer.id, "viewer"); await grant(project, editor.id, "editor");
    expect((await getProject(db, viewer.id, project.id)).role).toBe("viewer");
    for (const action of ["archive", "restore"]) await expect(mutateProject(db, viewer.id, project.id, { action, version: 1 })).rejects.toMatchObject({ status: 403 });
    await expect(mutateProject(db, viewer.id, project.id, { action: "update", version: 1, data: fields })).rejects.toMatchObject({ status: 403 });
    await expect(mutateProject(db, editor.id, project.id, { confirmation: project.name, version: 1 }, true)).rejects.toMatchObject({ status: 403 });
    expect((await mutateProject(db, editor.id, project.id, { action: "update", version: 1, data: { ...fields, goal: "编辑者更新" } })).goal).toBe("编辑者更新");
  });

  it("requires a new version for edits and prevents concurrent lost updates", async () => {
    const { owner, project } = await fixture();
    const attempts = await Promise.allSettled(["Change A", "Change B"].map((name) => mutateProject(db, owner.id, project.id, { action: "update", version: 1, data: { ...fields, name } })));
    expect(attempts.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const failure = attempts.find((result) => result.status === "rejected");
    expect(failure?.status === "rejected" && failure.reason.status).toBe(409);
    expect((await getProject(db, owner.id, project.id)).version).toBe(2);
  });

  it("archives, filters and restores while preventing edits to archived projects", async () => {
    const { owner, project } = await fixture();
    expect((await mutateProject(db, owner.id, project.id, { action: "archive", version: 1 })).status).toBe("archived");
    expect((await listProjects(db, owner.id, { status: "active" })).total).toBe(0);
    expect((await listProjects(db, owner.id, { status: "archived", q: "验证" })).total).toBe(1);
    await expect(mutateProject(db, owner.id, project.id, { action: "update", version: 2, data: fields })).rejects.toMatchObject({ status: 409 });
    expect((await mutateProject(db, owner.id, project.id, { action: "restore", version: 2 })).status).toBe("active");
  });

  it("rolls back archive/version/audit if unfinished workflows exist", async () => {
    const { owner, project } = await fixture();
    await db.workflowRun.create({ data: { projectId: project.id, title: "Running plan", plan: {}, status: "running" } });
    await expect(mutateProject(db, owner.id, project.id, { action: "archive", version: 1 })).rejects.toMatchObject({ code: "WORKFLOW_ACTIVE" });
    expect(await getProject(db, owner.id, project.id)).toMatchObject({ status: "active", version: 1 });
    expect(await db.activityLog.count({ where: { projectId: project.id, action: "project.archive" } })).toBe(0);
  });

  it("requires exact confirmation and cancels active work without destroying history", async () => {
    const { owner, project } = await fixture();
    const run = await db.workflowRun.create({ data: { projectId: project.id, title: "Live", plan: {}, status: "running" } });
    const task = await db.task.create({ data: { projectId: project.id, workflowId: run.id, agentId: "architect", title: "Plan", instruction: "Test", status: "running", leaseOwner: "worker", fencingToken: 9, leaseExpiresAt: new Date(Date.now() + 60000) } });
    const completed = await db.task.create({ data: { projectId: project.id, workflowId: run.id, agentId: "developer", title: "Done", instruction: "Test", status: "completed" } });
    const approval = await db.approval.create({ data: { projectId: project.id, taskId: task.id, revision: 1 } });
    await expect(mutateProject(db, owner.id, project.id, { confirmation: "错误名称", version: 1 }, true)).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    const removed = await mutateProject(db, owner.id, project.id, { confirmation: project.name, version: 1 }, true);
    expect(removed).toMatchObject({ status: "deleted", version: 2 }); expect(removed.deletedAt).not.toBeNull();
    expect(await db.task.findUnique({ where: { id: task.id } })).toMatchObject({ status: "cancelled", leaseOwner: null, leaseExpiresAt: null, fencingToken: 10 });
    expect(await db.task.findUnique({ where: { id: completed.id } })).toMatchObject({ status: "completed" });
    expect(await db.workflowRun.findUnique({ where: { id: run.id } })).toMatchObject({ status: "cancelled" });
    expect(await db.approval.findUnique({ where: { id: approval.id } })).toMatchObject({ status: "superseded" });
    await expect(getProject(db, owner.id, project.id)).rejects.toMatchObject({ status: 404 });
    expect((await listProjects(db, owner.id)).total).toBe(0);
    expect(await db.activityLog.count({ where: { projectId: project.id } })).toBe(2);
  });

  it("calculates dashboard only from explicit project membership and non-cancelled tasks", async () => {
    const { owner, project } = await fixture(); const other = await fixture();
    const archive = await createProject(db, owner.id, { ...fields, name: "Archived" });
    await mutateProject(db, owner.id, archive.id, { action: "archive", version: 1 });
    const workflow = await db.workflowRun.create({ data: { projectId: project.id, title: "Plan", plan: {} } });
    const tasks = await Promise.all((["running", "completed", "cancelled"] as const).map((status) => db.task.create({ data: { projectId: project.id, workflowId: workflow.id, agentId: "product_manager", title: status, instruction: "Test", status } })));
    await db.approval.create({ data: { projectId: project.id, taskId: tasks[0].id, revision: 1 } });
    await db.artifact.create({ data: { projectId: project.id, title: "Visible artifact", type: "prd" } });
    await db.artifact.create({ data: { projectId: other.project.id, title: "Never visible", type: "prd" } });
    const dashboard = await getDashboard(db, owner.id);
    expect(dashboard.stats).toEqual({ total: 2, active: 1, archived: 1, runningTasks: 1, pendingApprovals: 1, artifacts: 1 });
    expect(dashboard.projects.find((item) => item.id === project.id)).toMatchObject({ progress: 50, tasks: { completed: 1, total: 2 } });
    expect(dashboard.projects.find((item) => item.id === archive.id)?.progress).toBeNull();
    expect(dashboard.activities.every((item) => item.project.id !== other.project.id)).toBe(true);
    expect(dashboard.recentArtifacts.map((item) => item.title)).toEqual(["Visible artifact"]);
    expect(dashboard.agents.find((item) => item.id === "product_manager")?.runningTasks).toBe(1);
  });

  it("enforces quotas atomically across concurrent requests", async () => {
    const result = await Promise.allSettled(Array.from({ length: 8 }, () => consumeQuota(db, "test", "quota-case", 3)));
    expect(result.filter((value) => value.status === "fulfilled")).toHaveLength(3);
    expect(result.filter((value) => value.status === "rejected" && value.reason.status === 429)).toHaveLength(5);
  });
});
