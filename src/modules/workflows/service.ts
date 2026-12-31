import { z } from "zod";
import type { Database } from "../../lib/database";
import type { Prisma } from "../../generated/prisma/client";
import { AppError } from "../../lib/errors";
import { getProject } from "../projects/service";
import { definitions, promptId, registerAgents } from "../agents/registry";
import { taskKeySchema, type TaskKey } from "../agents/contracts";
import { liveConfig, requireLiveConfig } from "../../providers/config";
import { mockProvider } from "../../providers/mock";
import { maxCallEstimate } from "./billing";
import { audit, fenceTasks, invalidateOutputs, requireProjectWrite, retireDecisions, syncWorkflow } from "./state";

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("pause") }).strict(),
  z.object({ action: z.literal("resume") }).strict(),
  z.object({ action: z.literal("cancel") }).strict(),
  z.object({ action: z.literal("rerun"), taskId: z.string().min(1).max(128), revision: z.number().int().positive(), feedback: z.string().trim().max(2000).default("") }).strict(),
]);
const startSchema = z.object({
  kind: z.enum(["venture", "single"]),
  task: taskKeySchema.exclude(["roadmap"]).optional(),
  mode: z.enum(["mock", "live"]),
  requestKey: z.uuid(),
  guidance: z.string().trim().max(800).default(""),
  budgetUsd: z.number().min(0.01).max(20).multipleOf(0.01).optional(),
  confirmExternal: z.literal(true).optional(),
}).strict().superRefine((data, ctx) => {
  if ((data.kind === "single") !== Boolean(data.task)) ctx.addIssue({ code: "custom", path: ["task"], message: "独立岗位必须指定一个任务。" });
  if (data.mode === "live" && (!data.budgetUsd || !data.confirmExternal)) ctx.addIssue({ code: "custom", path: ["budgetUsd"], message: "请确认外部调用并填写上限。" });
});

export async function workflowOptions(db: Database, projectId: string, userId: string) {
  const project = await getProject(db, userId, projectId);
  const live = liveConfig(process.env);
  const threshold = new Date(Date.now() - 125000);
  const workers = await db.workerHeartbeat.findMany({
    where: { status: "ready", lastSeen: { gte: threshold } },
    select: { provider: true }, distinct: ["provider"],
  });
  return {
    canWrite: project.role !== "viewer" && project.status === "active",
    live: live?.allowed.includes(userId) ? { model: live.model, pricing: live.pricing, reservation: maxCallEstimate(live.pricing).toString() } : null,
    workerOnline: workers.some((worker) => worker.provider === "mock" || worker.provider === "openai"),
    liveWorkerOnline: workers.some((worker) => worker.provider === "openai"),
  };
}

export async function startWorkflow(db: Database, userId: string, projectId: string, input: unknown) {
  const data = startSchema.parse(input);
  const provider = data.mode === "live" ? requireLiveConfig(process.env, userId) : null;
  if (provider && maxCallEstimate(provider.pricing).gt(data.budgetUsd!)) throw new AppError(400, "BUDGET_TOO_SMALL", "预算不足以预留第一次模型调用的额度。");
  const key = data.kind === "venture" ? "plan" : data.task!;
  return db.$transaction(async (tx) => {
    await requireProjectWrite(tx, userId, projectId);
    const existing = await tx.workflowRun.findUnique({ where: { projectId_requestKey: { projectId, requestKey: data.requestKey } }, select: { id: true } });
    if (existing) return existing;
    const counts = await tx.workflowRun.count({ where: { projectId, status: { in: ["pending", "running", "waiting_approval", "paused"] } } });
    if (counts >= 5) throw new AppError(409, "TOO_MANY_WORKFLOWS", "本项目同时最多保留 5 条进行中的工作流。");
    // Catalog is registered on Worker startup. Accept runs while a Worker is
    // offline too, so a later process can pick up already-persisted work.
    const prompt = await tx.agentPromptVersion.findUnique({ where: { id: promptId(key) }, select: { id: true } });
    if (!prompt) await registerAgents(tx);
    const guide = data.guidance ? "\n项目负责人补充：" + data.guidance : "";
    const role = definitions[key];
    const row = await tx.workflowRun.create({
      data: {
        projectId, requestKey: data.requestKey, mode: data.mode,
        title: data.kind === "venture" ? "创业交付工作流" : "独立任务 · " + role.title,
        plan: { kind: data.kind, nodes: [] }, provider: provider ? "openai" : "mock",
        model: provider?.model ?? mockProvider.model,
        config: provider ? { pricing: provider.pricing, requestedById: userId } : {}, budgetUsd: provider ? data.budgetUsd : null,
        maxConcurrency: data.kind === "venture" ? 2 : 1,
        tasks: { create: { key, agentId: role.agentId, promptVersionId: promptId(key), title: role.title,
          instruction: (data.kind === "venture" ? "根据项目资料规划从产品需求到路线图的交付任务。" : role.title + "，按岗位要求完成项目成果。") + guide,
          requiresApproval: role.approval } },
      },
      select: { id: true },
    });
    await audit(tx, projectId, userId, "workflow.created", row.id, { kind: data.kind, mode: data.mode });
    return row;
  }, { timeout: 15000 });
}

export async function changeWorkflow(db: Database, userId: string, projectId: string, workflowId: string, raw: unknown) {
  const command = actionSchema.parse(raw);
  return db.$transaction(async (tx) => {
    await requireProjectWrite(tx, userId, projectId);
    const workflow = await tx.workflowRun.findFirst({ where: { id: workflowId, projectId } });
    if (!workflow) throw new AppError(404, "NOT_FOUND", "找不到此工作流。");
    if (command.action === "rerun") {
      if (workflow.status === "cancelled") throw new AppError(409, "CANCELLED", "已取消的工作流不能重跑。");
      const task = await tx.task.findFirst({ where: { id: command.taskId, workflowId, projectId }, include: { dependencies: { select: { dependsOn: { select: { status: true, inputsValid: true } } } } } });
      if (!task) throw new AppError(404, "NOT_FOUND", "找不到此任务。");
      if (task.revision !== command.revision) throw new AppError(409, "STALE_REVISION", "任务版本已经变化，请重新查看。");
      if (task.key === "plan" && (await tx.task.count({ where: { workflowId } })) > 1) throw new AppError(409, "PLAN_ALREADY_USED", "计划已展开。如需重新制定计划，请创建新工作流。");
      if (task.status === "running" || (task.status === "pending" && task.inputsValid)) throw new AppError(409, "TASK_IN_PROGRESS", "任务正在排队或执行。");
      if (task.dependencies.some(({ dependsOn }) => dependsOn.status !== "completed" || !dependsOn.inputsValid)) throw new AppError(409, "DEPENDENCY_PENDING", "请先完成此任务依赖的上游工作。");
      await retireTaskReview(tx, task.id);
      await invalidateOutputs(tx, [task.id], new Set([task.id]));
      await tx.task.update({ where: { id: task.id }, data: {
        status: "pending", inputsValid: true, revision: { increment: 1 }, feedback: command.feedback || task.feedback,
        fencingToken: { increment: 1 }, leaseExpiresAt: null, leaseOwner: null, errorCode: null, availableAt: new Date(),
      } });
      await audit(tx, projectId, userId, "task.rerun", task.id, { revision: task.revision + 1 });
      await syncWorkflow(tx, workflowId);
    } else if (command.action === "cancel") {
      if (workflow.status === "completed") throw new AppError(409, "COMPLETED", "已完成的工作流无需取消。");
      if (workflow.status === "cancelled") return { status: "cancelled" as const };
      const targets = await tx.task.findMany({ where: { workflowId, status: { notIn: ["completed", "cancelled"] } }, select: { id: true } });
      const ids = targets.map(({ id }) => id);
      await fenceTasks(tx, ids);
      await tx.task.updateMany({ where: { id: { in: ids } }, data: { status: "cancelled", leaseOwner: null, leaseExpiresAt: null, fencingToken: { increment: 1 } } });
      await tx.approval.updateMany({ where: { taskId: { in: ids }, status: "pending" }, data: { status: "superseded", lockVersion: { increment: 1 } } });
      await tx.workflowRun.update({ where: { id: workflowId }, data: { status: "cancelled" } });
      await audit(tx, projectId, userId, "workflow.cancelled", workflowId);
    } else if (command.action === "pause") {
      if (workflow.status === "paused") return { status: "paused" as const };
      if (workflow.status === "completed" || workflow.status === "cancelled") throw new AppError(409, "FINISHED", "此工作流已经结束。");
      await tx.workflowRun.update({ where: { id: workflowId }, data: { status: "paused" } });
      await audit(tx, projectId, userId, "workflow.paused", workflowId);
    } else {
      if (workflow.status !== "paused") throw new AppError(409, "NOT_PAUSED", "此工作流没有暂停。");
      await tx.workflowRun.update({ where: { id: workflowId }, data: { status: "pending" } });
      await syncWorkflow(tx, workflowId);
      await audit(tx, projectId, userId, "workflow.resumed", workflowId);
    }
    return tx.workflowRun.findUniqueOrThrow({ where: { id: workflowId }, select: { status: true } });
  }, { timeout: 12000 });
}

export async function retireTaskReview(tx: Prisma.TransactionClient, taskId: string) {
  await tx.approval.updateMany({ where: { taskId, status: "pending" }, data: { status: "superseded", lockVersion: { increment: 1 } } });
  const memories = await tx.projectMemory.findMany({ where: { status: "active", approval: { taskId } }, select: { id: true } });
  await retireDecisions(tx, memories.map(({ id }) => id), new Set([taskId]));
}

export function apiWorkflowNode(key: TaskKey) {
  const role = definitions[key];
  return { key, title: role.title, agentId: role.agentId, promptVersionId: promptId(key), requiresApproval: role.approval };
}
