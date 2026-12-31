import type { Prisma, TaskStatus } from "../../generated/prisma/client";
import { AppError } from "../../lib/errors";

export const finishedWorkflow = ["completed", "cancelled"] as const;
export const taskInFlight = ["pending", "running", "waiting_approval", "approved", "rejected"] as const;

export async function lockProject(tx: Prisma.TransactionClient, projectId: string) {
  const rows = await tx.$queryRaw<{ id: string; status: string }[]>`SELECT "id", "status" FROM "projects" WHERE "id" = ${projectId} FOR UPDATE`;
  return rows[0];
}

export async function requireProjectWrite(tx: Prisma.TransactionClient, userId: string, projectId: string) {
  const project = await lockProject(tx, projectId);
  const member = project ? await tx.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } } }) : null;
  if (!project || project.status === "deleted" || !member) throw new AppError(404, "NOT_FOUND", "项目不存在或你没有访问权限。");
  if (project.status !== "active") throw new AppError(409, "PROJECT_ARCHIVED", "请先恢复已归档项目。");
  if (member.role === "viewer") throw new AppError(403, "FORBIDDEN", "你没有修改项目的权限。");
}

export async function audit(tx: Prisma.TransactionClient, projectId: string, actorId: string | null, action: string, entityId: string, metadata: Prisma.InputJsonValue = {}) {
  await tx.activityLog.create({ data: { projectId, actorId, action, entityId, requestId: crypto.randomUUID(), metadata } });
}

export function derivedWorkflowStatus(tasks: { status: TaskStatus; inputsValid: boolean }[]) {
  if (!tasks.length) return "pending";
  if (tasks.every(({ status }) => status === "completed")) return "completed";
  if (tasks.some(({ status }) => status === "running")) return "running";
  if (tasks.some(({ status }) => status === "waiting_approval" || status === "rejected")) return "waiting_approval";
  if (tasks.some(({ status, inputsValid }) => status === "failed" || !inputsValid)) return "failed";
  return tasks.some(({ status }) => status === "pending") ? "pending" : "cancelled";
}

export async function syncWorkflow(tx: Prisma.TransactionClient, workflowId: string) {
  const rows = await tx.task.findMany({ where: { workflowId }, select: { status: true, inputsValid: true } });
  await tx.workflowRun.updateMany({ where: { id: workflowId, status: { notIn: ["paused", "cancelled"] } }, data: { status: derivedWorkflowStatus(rows) } });
}

// Stop in-flight attempts and make their later results unable to advance work.
// Model-call records keep their own billing state even when a task is cancelled.
export async function fenceTasks(tx: Prisma.TransactionClient, ids: string[]) {
  if (!ids.length) return;
  await tx.agentRun.updateMany({ where: { taskId: { in: ids }, status: { in: ["pending", "running"] } }, data: { status: "cancelled", errorCode: "TASK_INVALIDATED", finishedAt: new Date() } });
  await tx.modelCall.updateMany({
    where: { status: "running", run: { taskId: { in: ids }, status: "cancelled" } },
    data: { status: "interrupted", errorCode: "TASK_INVALIDATED" },
  });
}

export async function invalidateOutputs(tx: Prisma.TransactionClient, roots: string[], exclude = new Set<string>()) {
  if (!roots.length) return;
  const visited = new Set(roots);
  for (let queue = [...roots]; queue.length;) {
    const edges = await tx.taskDependency.findMany({ where: { dependsOnId: { in: queue } }, select: { taskId: true } });
    queue = [];
    for (const { taskId } of edges) {
      if (visited.has(taskId)) continue;
      visited.add(taskId);
      queue.push(taskId);
    }
  }
  const affected = await tx.task.findMany({
    where: { id: { in: [...visited].filter((id) => !exclude.has(id)) }, status: { not: "cancelled" } },
    select: { id: true, key: true, status: true, revision: true, workflowId: true, inputsValid: true,
      runs: { select: { revision: true }, orderBy: { revision: "desc" }, take: 1 } },
  });
  const ids = affected.filter((task) =>
    task.inputsValid && !(task.key === "plan" && task.status === "completed") &&
    (task.status !== "pending" || task.runs[0]?.revision === task.revision)
  ).map(({ id }) => id);
  if (!ids.length) return;
  await fenceTasks(tx, ids);
  const state = { status: "pending", inputsValid: false, leaseOwner: null, leaseExpiresAt: null, errorCode: "INPUTS_STALE", fencingToken: { increment: 1 }, revision: { increment: 1 } } as const;
  await tx.task.updateMany({ where: { id: { in: ids } }, data: state });
  await tx.approval.updateMany({ where: { taskId: { in: ids }, status: "pending" }, data: { status: "superseded", lockVersion: { increment: 1 } } });
  const memories = await tx.projectMemory.findMany({ where: { status: "active", approval: { taskId: { in: ids } } }, select: { id: true } });
  if (memories.length) await retireDecisions(tx, memories.map(({ id }) => id), new Set([...visited, ...exclude]));
  for (const workflowId of new Set(affected.map(({ workflowId }) => workflowId))) await syncWorkflow(tx, workflowId);
}

export async function retireDecisions(tx: Prisma.TransactionClient, ids: string[], exclude = new Set<string>()) {
  if (!ids.length) return;
  await tx.projectMemory.updateMany({ where: { id: { in: ids }, status: "active" }, data: { status: "superseded" } });
  await invalidateMemoryReaders(tx, ids, exclude);
}

export async function invalidateMemoryReaders(tx: Prisma.TransactionClient, ids: string[], exclude = new Set<string>()) {
  if (!ids.length) return;
  const links = await tx.taskMemoryInput.findMany({ where: { memoryId: { in: ids } }, select: { taskId: true, revision: true, task: { select: { revision: true } } } });
  const readers = links.filter((link) => link.revision === link.task.revision && !exclude.has(link.taskId)).map(({ taskId }) => taskId);
  await invalidateOutputs(tx, [...new Set(readers)], exclude);
}
