import { randomUUID } from "node:crypto";
import type { Database } from "../../lib/database";
import { AppError } from "../../lib/errors";
import type { Prisma } from "../../generated/prisma/client";
import { projectFields, projectMutation, projectDeletion, projectQuery } from "./schema";

export function readableProjects(userId: string): Prisma.ProjectWhereInput {
  return { status: { not: "deleted" }, members: { some: { userId } } };
}

function projectSelection(userId: string) {
  return { members: { where: { userId }, select: { role: true } } } as const;
}

export async function listProjects(db: Database, userId: string, input: unknown = {}) {
  const query = projectQuery.parse(input);
  const where: Prisma.ProjectWhereInput = {
    ...readableProjects(userId),
    ...(query.status !== "all" ? { status: query.status } : {}),
    ...(query.q ? { OR: [{ name: { contains: query.q, mode: "insensitive" } }, { goal: { contains: query.q, mode: "insensitive" } }] } : {}),
  };
  const [projects, total] = await db.$transaction([
    db.project.findMany({ where, include: projectSelection(userId), orderBy: [{ updatedAt: "desc" }, { id: "desc" }], skip: (query.page - 1) * 12, take: 12 }),
    db.project.count({ where }),
  ], { isolationLevel: "RepeatableRead" });
  return { projects: projects.map(({ members, ...project }) => ({ ...project, role: members[0].role })), total, page: query.page, pageSize: 12 };
}

export async function getProject(db: Database, userId: string, projectId: string) {
  const project = await db.project.findFirst({ where: { ...readableProjects(userId), id: projectId }, include: projectSelection(userId) });
  if (!project) throw new AppError(404, "NOT_FOUND", "项目不存在或你没有访问权限。");
  const { members, ...data } = project;
  return { ...data, role: members[0].role };
}

export async function createProject(db: Database, userId: string, input: unknown) {
  const data = projectFields.parse(input);
  return db.$transaction((tx) => createProjectWithin(tx, userId, data));
}

// A signed engagement must create its delivery workspace in the same transaction.
export async function createProjectWithin(tx: Prisma.TransactionClient, userId: string, data: ReturnType<typeof projectFields.parse>) {
    // Identity comes from a validated session, never from request JSON.
    const workspaceId = `personal-${userId}`;
    await tx.workspace.upsert({ where: { id: workspaceId }, create: { id: workspaceId, name: "我的工作区" }, update: {} });
    await tx.workspaceMember.upsert({
      where: { workspaceId_userId: { workspaceId, userId } },
      create: { workspaceId, userId, role: "owner" }, update: {},
    });
    const project = await tx.project.create({ data: { ...data, workspaceId } });
    await tx.projectMember.create({ data: { projectId: project.id, workspaceId, userId, role: "owner" } });
    await tx.activityLog.create({ data: { projectId: project.id, actorId: userId, action: "project.created", entityId: project.id, requestId: randomUUID(), metadata: {} } });
    return { ...project, role: "owner" as const };
}

export async function mutateProject(db: Database, userId: string, id: string, input: unknown, deleting = false) {
  const mutation = deleting ? { ...projectDeletion.parse(input), action: "delete" as const } : projectMutation.parse(input);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "projects" WHERE "id" = ${id} FOR UPDATE`;
    const current = await tx.project.findFirst({ where: { ...readableProjects(userId), id }, include: projectSelection(userId) });
    if (!current) throw new AppError(404, "NOT_FOUND", "项目不存在或你没有访问权限。");
    const role = current.members[0].role;
    if (role === "viewer" || (deleting && role !== "owner")) throw new AppError(403, "FORBIDDEN", "你没有执行此操作的权限。");
    if (current.version !== mutation.version) throw new AppError(409, "VERSION_CONFLICT", "项目已被更新，请刷新后再操作。");
    if (mutation.action === "delete" && mutation.confirmation !== current.name) throw new AppError(400, "CONFIRMATION_REQUIRED", "请输入完整项目名称以确认删除。");
    if ((mutation.action === "update" || mutation.action === "archive") && current.status !== "active") throw new AppError(409, "PROJECT_ARCHIVED", "请先恢复已归档项目。");
    if (mutation.action === "restore" && current.status !== "archived") throw new AppError(409, "INVALID_STATE", "只有已归档项目可以恢复。");
    const data: Prisma.ProjectUpdateManyMutationInput = {
      version: { increment: 1 },
      ...(mutation.action === "update" ? mutation.data : {}),
      ...(mutation.action === "archive" ? { status: "archived" } : {}),
      ...(mutation.action === "restore" ? { status: "active" } : {}),
      ...(mutation.action === "delete" ? { status: "deleted", deletedAt: new Date() } : {}),
    };
    const updated = await tx.project.updateMany({
      where: { id, version: mutation.version, status: current.status, members: { some: { userId, role: deleting ? "owner" : { in: ["owner", "editor"] } } } }, data,
    });
    if (updated.count !== 1) throw new AppError(409, "VERSION_CONFLICT", "项目或访问权限已变化，请刷新后再操作。");
    if (mutation.action === "delete") {
      await tx.workflowRun.updateMany({ where: { projectId: id, status: { notIn: ["completed", "failed", "cancelled"] } }, data: { status: "cancelled" } });
      await tx.task.updateMany({ where: { projectId: id, status: { notIn: ["completed", "failed", "cancelled"] } }, data: { status: "cancelled", fencingToken: { increment: 1 }, leaseOwner: null, leaseExpiresAt: null } });
      await tx.agentRun.updateMany({ where: { projectId: id, status: { in: ["pending", "running"] } }, data: { status: "cancelled", finishedAt: new Date() } });
      await tx.modelCall.updateMany({ where: { projectId: id, status: "running" }, data: { status: "interrupted", errorCode: "TASK_INVALIDATED" } });
      await tx.approval.updateMany({ where: { projectId: id, status: "pending" }, data: { status: "superseded", lockVersion: { increment: 1 } } });
    }
    if (mutation.action === "archive") {
      // Archiving an active workflow would need runtime coordination in stage 5.
      // Refuse instead of hiding an operation that could keep consuming tokens.
      const activeRuns = await tx.workflowRun.count({ where: { projectId: id, status: { notIn: ["completed", "failed", "cancelled"] } } });
      if (activeRuns) throw new AppError(409, "WORKFLOW_ACTIVE", "项目仍有未结束的工作流，结束后再归档。");
    }
    await tx.activityLog.create({ data: { projectId: id, actorId: userId, action: `project.${mutation.action}`, entityId: id, requestId: randomUUID(), metadata: { fromVersion: current.version, toVersion: current.version + 1 } } });
    return { ...await tx.project.findUniqueOrThrow({ where: { id } }), role };
  });
}

export async function getDashboard(db: Database, userId: string) {
  const scope = readableProjects(userId);
  return db.$transaction(async (tx) => {
    const [total, active, archived, runningTasks, pendingApprovals, artifacts, projects, activities, recentArtifacts, agents] = await Promise.all([
      tx.project.count({ where: scope }),
      tx.project.count({ where: { ...scope, status: "active" } }),
      tx.project.count({ where: { ...scope, status: "archived" } }),
      tx.task.count({ where: { status: "running", workflow: { project: scope } } }),
      tx.approval.count({ where: { status: "pending", task: { workflow: { project: scope } } } }),
      tx.artifact.count({ where: { project: scope } }),
      tx.project.findMany({ where: scope, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: 5 }),
      tx.activityLog.findMany({ where: { project: scope }, orderBy: { createdAt: "desc" }, take: 8, select: { id: true, action: true, createdAt: true, project: { select: { id: true, name: true } } } }),
      tx.artifact.findMany({ where: { project: scope }, orderBy: { updatedAt: "desc" }, take: 5, select: { id: true, title: true, type: true, updatedAt: true, project: { select: { name: true } } } }),
      tx.agent.findMany({ orderBy: { id: "asc" }, select: { id: true, name: true, enabled: true } }),
    ]);
    const [taskGroups, runningByAgent] = await Promise.all([
      tx.task.groupBy({ by: ["projectId", "status"], where: { status: { not: "cancelled" }, projectId: { in: projects.map(({ id }) => id) } }, _count: { _all: true } }),
      tx.task.groupBy({ by: ["agentId"], where: { status: "running", workflow: { project: scope } }, _count: { _all: true } }),
    ]);
    return {
      stats: { total, active, archived, runningTasks, pendingApprovals, artifacts },
      projects: projects.map((project) => {
        const groups = taskGroups.filter((g) => g.projectId === project.id);
        const total = groups.reduce((sum, group) => sum + group._count._all, 0);
        const completed = groups.find((g) => g.status === "completed")?._count._all ?? 0;
        return { ...project, progress: total ? Math.floor(completed / total * 100) : null, tasks: { completed, total } };
      }),
      activities, recentArtifacts,
      agents: agents.map((agent) => ({ ...agent, runningTasks: runningByAgent.find((g) => g.agentId === agent.id)?._count._all ?? 0 })),
    };
  }, { isolationLevel: "RepeatableRead" });
}
