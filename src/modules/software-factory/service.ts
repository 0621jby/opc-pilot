import { z } from "zod";
import type { CodeTask, Prisma } from "../../generated/prisma/client";
import type { Database } from "../../lib/database";
import { AppError } from "../../lib/errors";
import { artifactContentSchema } from "../agents/contracts";
import { audit, requireProjectWrite } from "../workflows/state";
import { allowedRepository, bindingHash, canRun, entityId, factoryConfig, hash, objectId, type FactoryConfig } from "./config";
import { inspectBinding, inspectRepository } from "./workspace";

const keys = z.object({ projectId: entityId, userId: entityId });
const launchSchema = z.object({
  repositoryId: entityId, baseCommit: objectId, planVersionId: entityId,
  requestKey: z.uuid(), title: z.string().trim().min(1).max(120),
  instruction: z.string().trim().min(1).max(3500), withMemory: z.boolean(),
  authorized: z.literal(true),
}).strict();
const proofHash = z.string().regex(/^[a-f0-9]{64}$/);
const commandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.enum(["pause", "interrupt", "resume"]), revision: z.number().int().nonnegative() }).strict(),
  z.object({ action: z.literal("revise"), revision: z.number().int().nonnegative(), feedback: z.string().trim().min(1).max(2000) }).strict(),
  z.object({
    action: z.enum(["approve", "reject"]), revision: z.number().int().nonnegative(), candidateId: entityId, tree: objectId,
    patchHash: proofHash, testHash: proofHash, feedback: z.string().trim().max(2000),
  }).strict(),
]);

export const runContext = z.object({
  plan: z.string(),
  withMemory: z.boolean(),
  memories: z.array(z.object({ id: entityId, version: z.number().int(), content: z.string() })),
});

function missing() { return new AppError(404, "NOT_FOUND", "项目或代码任务不存在。"); }
function conflict() { return new AppError(409, "CODE_STATE_CHANGED", "任务已经变化，请刷新后再操作。"); }
function planChanged() { return new AppError(409, "SOURCE_CHANGED", "开发计划、上游审批或引用的项目约束已经变化。请从当前计划创建任务。"); }

async function projectAccess(db: Database, userId: string, projectId: string) {
  keys.parse({ userId, projectId });
  const project = await db.project.findFirst({
    where: { id: projectId, status: { not: "deleted" }, members: { some: { userId } } },
    select: { name: true, status: true, members: { where: { userId }, select: { role: true }, take: 1 } },
  });
  if (!project) throw missing();
  return { name: project.name, canWrite: project.status === "active" && project.members[0]?.role === "owner" };
}

async function requireOwner(tx: Prisma.TransactionClient, userId: string, projectId: string) {
  await requireProjectWrite(tx, userId, projectId);
  const member = await tx.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } }, select: { role: true } });
  if (member?.role !== "owner") throw new AppError(403, "OWNER_REQUIRED", "只有项目负责人可以授权执行、批准和导出代码。");
}

const outputFields = {
  revision: true,
  task: { select: { id: true, revision: true } },
  version: { select: {
    id: true, version: true, artifactId: true, mode: true, summary: true,
    artifact: { select: { title: true } },
  } },
} satisfies Prisma.TaskOutputSelect;

function planFilter(projectId: string): Prisma.TaskOutputWhereInput {
  return {
    projectId, type: "development_plan",
    task: {
      key: "development", status: "completed", inputsValid: true, workflow: { status: { not: "cancelled" } },
      dependencies: { some: { dependsOn: { key: "architecture", status: "completed", inputsValid: true, approvals: { some: { status: "approved" } } } } },
    },
  };
}

async function getPlan(tx: Prisma.TransactionClient, projectId: string, versionId: string) {
  const delivery = await tx.appDelivery.findUnique({ where: { projectId } });
  if (delivery?.confirmedAt && delivery.confirmedById && delivery.planVersionId === versionId &&
      delivery.specificationHash === hash(stableReport({ spec: delivery.specification, acceptance: delivery.acceptance, template: "static-web-v1" }))) {
    const checkpoint = await tx.taskOutput.findFirst({ where: { projectId, artifactVersionId: versionId,
      task: { key: "app_confirmation", status: "completed", inputsValid: true } },
      select: { revision: true, task: { select: { revision: true, approvals: { where: { status: "approved", items: { some: { artifactVersionId: versionId } } }, select: { revision: true } } } } } });
    if (!checkpoint || checkpoint.revision !== checkpoint.task.revision || !checkpoint.task.approvals.some(a => a.revision === checkpoint.task.revision)) throw planChanged();
    const confirmed = await tx.artifactVersion.findFirst({ where: { id: versionId, projectId, artifact: { type: "development_plan" } },
      select: { ...outputFields.version.select, content: true } });
    if (confirmed) return confirmed;
  }
  const output = await tx.taskOutput.findFirst({ where: { ...planFilter(projectId), artifactVersionId: versionId }, select: {
    ...outputFields, version: { select: { ...outputFields.version.select, content: true } },
  } });
  if (!output || output.revision !== output.task.revision) throw planChanged();
  const prerequisite = await tx.taskDependency.findFirst({
    where: {
      taskId: output.task.id, projectId, dependsOn: {
        key: "architecture", status: "completed", inputsValid: true, approvals: { some: { status: "approved" } },
      },
    },
    select: { dependsOn: { select: {
      revision: true, approvals: { where: { status: "approved" }, select: { revision: true } },
    } } },
  });
  if (!prerequisite?.dependsOn.approvals.some(({ revision }) => revision === prerequisite.dependsOn.revision)) throw planChanged();
  return output.version;
}

export async function taskAuthorized(tx: Prisma.TransactionClient, task: CodeTask, config?: FactoryConfig) {
  const member = await tx.projectMember.findUnique({
    where: { projectId_userId: { projectId: task.projectId, userId: task.actorId } },
    select: { role: true, project: { select: { status: true } } },
  });
  if (member?.role !== "owner" || member.project.status !== "active") throw new AppError(403, "AUTHORIZATION_REVOKED", "项目执行授权已经失效。");
  if (config) {
    if (!canRun(config, task.actorId, task.mode, task.projectId, task.repositoryId)) throw new AppError(503, "FACTORY_DISABLED", "当前账号或运行环境未启用该执行模式。");
    if (bindingHash(allowedRepository(config, task.projectId, task.repositoryId)) !== task.bindingHash) {
      throw new AppError(409, "AUTHORIZATION_REVOKED", "仓库绑定已变化，请重新授权代码任务。");
    }
  }
  await getPlan(tx, task.projectId, task.planVersionId);
  const { memories } = runContext.parse(task.context);
  if (memories.length) {
    const count = await tx.projectMemory.count({
      where: { projectId: task.projectId, status: "active", OR: memories.map(({ id, version }) => ({ id, version })) },
    });
    if (count !== memories.length) throw planChanged();
  }
}

export async function codeWorkspacePage(db: Database, userId: string, projectId: string, config = factoryConfig()) {
  const project = await projectAccess(db, userId, projectId);
  const [outputs, tasks, memories] = await Promise.all([
    db.taskOutput.findMany({ where: planFilter(projectId), select: {
      ...outputFields, task: { select: { ...outputFields.task.select, dependencies: {
        where: { dependsOn: { key: "architecture", status: "completed", inputsValid: true } },
        select: { dependsOn: { select: { revision: true, approvals: {
          where: { status: "approved" }, select: { revision: true, items: {
            where: { version: { artifact: { type: "architecture" } } },
            select: { version: { select: { artifactId: true, version: true } } }, take: 1,
          } },
        } } } },
      } } },
    }, orderBy: { version: { createdAt: "desc" } }, take: 30 }),
    db.codeTask.findMany({ where: { projectId }, orderBy: { createdAt: "desc" }, take: 80, select: {
      id: true, title: true, baseCommit: true, mode: true, status: true, repositoryName: true, updatedAt: true,
    } }),
    project.canWrite ? db.projectMemory.findMany({ where: { projectId, type: "constraint", status: "active" },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }], take: 5, select: { id: true, version: true, content: true } }) : [],
  ]);
  return {
    project, mode: config.mode, ready: project.canWrite && config.mode !== "off" && canRun(config, userId, config.mode, projectId),
    repositories: project.canWrite ? config.repositories.filter((repo) => repo.projectId === projectId)
      .filter((repo) => config.mode !== "off" && canRun(config, userId, config.mode, projectId, repo.id))
      .map(({ id, name, testEntry }) => ({ id, name, testEntry })) : [],
    plans: outputs.flatMap(({ revision, task, version }) => {
      if (revision !== task.revision) return [];
      const approvals = task.dependencies.flatMap(({ dependsOn }) => dependsOn.approvals.filter((approval) => approval.revision === dependsOn.revision));
      return approvals.map((approval) => ({ ...version, approvalRevision: approval.revision, architecture: approval.items[0]?.version ?? null })).slice(0, 1);
    }),
    tasks, memories: memories.map((memory) => ({ ...memory, content: memory.content.slice(0, 600) })),
  };
}

export async function previewBinding(db: Database, userId: string, projectId: string, id: string, config = factoryConfig()) {
  if (!(await projectAccess(db, userId, projectId)).canWrite) throw new AppError(403, "OWNER_REQUIRED", "需要项目负责人权限。");
  const repository = allowedRepository(config, projectId, entityId.parse(id));
  if (config.mode === "off" || !canRun(config, userId, config.mode, projectId, id)) throw missing();
  const snapshot = await inspectBinding(repository, config.root);
  return { id: repository.id, name: repository.name, commit: snapshot.commit, testEntry: repository.testEntry };
}

export async function createCodeTask(db: Database, userId: string, projectId: string, raw: unknown, config = factoryConfig()) {
  const input = launchSchema.parse(raw);
  if (!(await projectAccess(db, userId, projectId)).canWrite) throw new AppError(403, "OWNER_REQUIRED", "需要项目负责人权限。");
  if (config.mode === "off" || !canRun(config, userId, config.mode, projectId, input.repositoryId)) {
    throw new AppError(503, "FACTORY_DISABLED", "此账号的代码执行尚未配置。");
  }
  const mode = config.mode;
  const repository = allowedRepository(config, projectId, input.repositoryId);
  return db.$transaction(async (tx) => {
    await requireOwner(tx, userId, projectId);
    const previous = await tx.codeTask.findUnique({ where: { projectId_requestKey: { projectId, requestKey: input.requestKey } } });
    if (previous) {
      if (previous.actorId !== userId || previous.repositoryId !== repository.id || previous.planVersionId !== input.planVersionId ||
          previous.baseCommit !== input.baseCommit || previous.title !== input.title || previous.instruction !== input.instruction ||
          previous.mode !== mode || runContext.parse(previous.context).withMemory !== input.withMemory) throw conflict();
      return { id: previous.id };
    }
    const plan = await getPlan(tx, projectId, input.planVersionId);
    const snapshot = await inspectRepository(repository, config.root);
    if (snapshot.commit !== input.baseCommit) throw new AppError(409, "BASE_MOVED", "仓库当前提交已变化，请刷新仓库版本后重试。");
    const parsed = artifactContentSchema.parse(plan.content);
    const memories = input.withMemory ? await tx.projectMemory.findMany({
      where: { projectId, type: "constraint", status: "active" }, orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      select: { id: true, version: true, content: true }, take: 5,
    }) : [];
    const context = {
      plan: parsed.sections.map(({ heading, body }) => heading + "\n" + body.slice(0, 1300)).join("\n\n").slice(0, 8000),
      withMemory: input.withMemory,
      memories: memories.map((entry) => ({ ...entry, content: entry.content.slice(0, 600) })),
    };
    const delivery = await tx.appDelivery.findUnique({ where: { projectId } });
    if (delivery?.confirmedAt && delivery.planVersionId === plan.id) {
      context.plan = JSON.stringify({ product: delivery.specification, independentAcceptance: delivery.acceptance });
    }
    const created = await tx.codeTask.create({ data: {
      projectId, actorId: userId, planVersionId: plan.id, requestKey: input.requestKey, repositoryId: repository.id,
      repositoryName: repository.name, bindingHash: bindingHash(repository), baseCommit: snapshot.commit, baseTree: snapshot.tree,
      title: input.title, instruction: input.instruction, context, mode,
    }, select: { id: true } });
    await audit(tx, projectId, userId, "code.task_authorized", created.id, { mode, baseCommit: snapshot.commit, planVersionId: plan.id, memoryVersions: context.memories.map(({ id, version }) => ({ id, version })) });
    return created;
  }, { timeout: 25000 });
}

export async function readCodeTask(db: Database, userId: string, projectId: string, taskId: string, options: { version?: number; after?: number } = {}) {
  const project = await projectAccess(db, userId, projectId);
  const task = await db.codeTask.findFirst({ where: { id: entityId.parse(taskId), projectId }, select: {
    id: true, status: true, phase: true, mode: true, repositoryName: true, baseCommit: true, revision: true, feedback: true,
    errorCode: true, title: true, instruction: true, createdAt: true, candidateVersion: true,
    plan: { select: { version: true, artifactId: true, artifact: { select: { title: true } } } },
    runs: { orderBy: { attempt: "desc" }, take: 20, select: { attempt: true, phase: true, status: true, engine: true, startedAt: true, endedAt: true, errorCode: true } },
    candidates: { orderBy: { version: "desc" }, take: 20, select: { version: true, decision: true, supersededAt: true } },
  } });
  if (!task) throw missing();
  const [candidate, events] = await Promise.all([
    db.codeCandidate.findFirst({
      where: { taskId, projectId, version: options.version ?? task.candidateVersion },
      select: { id: true, version: true, tree: true, patch: true, patchHash: true, files: true, testReport: true,
        testHash: true, decision: true, feedback: true, decidedAt: true, supersededAt: true },
    }),
    db.codeRunEvent.findMany({
      where: { taskId, projectId, ...(options.after === undefined ? {} : { sequence: { gt: options.after } }) },
      orderBy: { sequence: options.after === undefined ? "desc" : "asc" }, take: 160,
      select: { sequence: true, kind: true, message: true, createdAt: true },
    }),
  ]);
  return { project, task, candidate, events: options.after === undefined ? events.reverse() : events };
}

export async function changeCodeTask(db: Database, userId: string, projectId: string, taskId: string, raw: unknown, config = factoryConfig()) {
  const command = commandSchema.parse(raw);
  return db.$transaction(async (tx) => {
    await requireOwner(tx, userId, projectId);
    const task = await tx.codeTask.findFirst({ where: { id: entityId.parse(taskId), projectId } });
    if (!task) throw missing();
    if (task.revision !== command.revision) throw conflict();
    let data: Prisma.CodeTaskUpdateInput = {};
    if (command.action === "pause" || command.action === "interrupt") {
      const stopped = command.action === "pause" ? "paused" : "interrupted";
      if (task.status === "queued") data = { status: stopped, stopAs: null };
      else if (task.status === "running" || task.status === "testing") data = { status: "stopping", stopAs: stopped };
      else throw conflict();
    } else if (command.action === "resume" || command.action === "revise") {
      await taskAuthorized(tx, task, config);
      if (task.attempt >= 20) throw new AppError(409, "ATTEMPT_LIMIT", "本任务已达到尝试上限。请从开发计划创建新任务。");
      if (command.action === "resume") {
        if (!["paused", "interrupted", "failed"].includes(task.status)) throw conflict();
        data = { status: "queued", stopAs: null, errorCode: null };
      } else if (command.action === "revise") {
        if (!["review_ready", "approved", "rejected"].includes(task.status)) throw conflict();
        await tx.codeCandidate.updateMany({ where: { taskId, projectId, version: task.candidateVersion, supersededAt: null }, data: { supersededAt: new Date() } });
        data = { status: "queued", phase: "code", feedback: command.feedback, stopAs: null, errorCode: null };
      }
    } else if (command.action === "approve" || command.action === "reject") {
      if (task.status !== "review_ready") throw conflict();
      await taskAuthorized(tx, task);
      const candidate = await tx.codeCandidate.findFirst({ where: {
        id: command.candidateId, version: task.candidateVersion, projectId, taskId, supersededAt: null,
        decision: "pending", tree: command.tree, patchHash: command.patchHash, testHash: command.testHash,
      } });
      if (!candidate?.testReport || candidate.patchHash !== hash(candidate.patch)) throw conflict();
      if (command.action === "approve" && !passedReport(candidate.testReport, candidate.tree, candidate.testHash)) {
        throw new AppError(409, "TESTS_REQUIRED", "只有通过测试的当前候选才能批准。");
      }
      if (command.action === "approve") await requireAppAcceptance(tx, task, candidate.testReport);
      if (command.action === "reject" && !command.feedback) throw new AppError(400, "FEEDBACK_REQUIRED", "请填写需要修改的地方。");
      const decision = command.action === "approve" ? "approved" : "rejected";
      await tx.codeCandidate.update({ where: { id: candidate.id }, data: {
        decision, decidedById: userId, decidedAt: new Date(), feedback: command.feedback || null,
      } });
      data = { status: decision, feedback: command.feedback || null };
      await audit(tx, projectId, userId, "code.candidate_" + decision, candidate.id, {
        baseCommit: task.baseCommit, tree: candidate.tree, patchHash: candidate.patchHash, testHash: command.testHash,
      });
    }
    const saved = await tx.codeTask.update({ where: { id: taskId }, data: { ...data, revision: { increment: 1 } }, select: { id: true, status: true } });
    if (!["approve", "reject"].includes(command.action)) await audit(tx, projectId, userId, "code." + command.action, task.id);
    return saved;
  });
}

export function passedReport(report: Prisma.JsonValue, tree: string, digest: string | null) {
  if (!digest || digest !== hash(stableReport(report))) return false;
  const counts = z.object({ status: z.literal("passed"), tree: z.literal(tree), exitCode: z.literal(0),
    executed: z.number().int().positive(), passed: z.number().int().positive(), failed: z.literal(0) }).safeParse(report);
  return counts.success && counts.data.executed === counts.data.passed;
}

async function requireAppAcceptance(tx: Prisma.TransactionClient, task: CodeTask, report: Prisma.JsonValue) {
  const app = await tx.appDelivery.findUnique({ where: { projectId: task.projectId } });
  if (!app || app.planVersionId !== task.planVersionId) return;
  const checks = z.array(z.object({ id: z.string() })).safeParse(app.acceptance);
  if (!checks.success || !hasBusinessAcceptance(report, app.specificationHash, checks.data.map(c => c.id))) {
    throw new AppError(409, "BUSINESS_ACCEPTANCE_REQUIRED", "当前应用版本还缺少与确认规格一致的完整独立业务验收。");
  }
}

export function hasBusinessAcceptance(report: unknown, specificationHash: string | null, ids: string[]) {
  if (!specificationHash || ids.length < 2) return false;
  const proof = z.object({ specificationHash: z.literal(specificationHash), businessAcceptance: z.array(z.object({ id: z.string().optional(), status: z.literal("passed") })).min(3) }).safeParse(report);
  return proof.success && ids.every(id => proof.data.businessAcceptance.filter(result => result.id === id).length === 1);
}

// PostgreSQL JSONB can reorder object keys. Test fingerprints use canonical key order.
export function stableReport(report: unknown): string {
  if (report === null || typeof report !== "object") return JSON.stringify(report);
  if (Array.isArray(report)) return "[" + report.map(stableReport).join(",") + "]";
  return "{" + Object.entries(report).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, value]) => JSON.stringify(key) + ":" + stableReport(value)).join(",") + "}";
}

export async function approvedPatch(db: Database, userId: string, projectId: string, taskId: string, id: string) {
  entityId.parse(taskId);
  entityId.parse(id);
  return db.$transaction(async (tx) => {
    await requireOwner(tx, userId, projectId);
    const task = await tx.codeTask.findFirst({ where: { id: taskId, projectId, status: "approved" } });
    if (!task) throw new AppError(409, "PATCH_UNAVAILABLE", "只有当前获批候选可以导出补丁。");
    await taskAuthorized(tx, task);
    const candidate = await tx.codeCandidate.findFirst({
      where: { id, taskId, projectId, version: task.candidateVersion, decision: "approved", supersededAt: null },
    });
    if (!candidate?.testReport || !passedReport(candidate.testReport, candidate.tree, candidate.testHash) || candidate.patchHash !== hash(candidate.patch)) {
      throw new AppError(409, "PATCH_UNAVAILABLE", "只有当前获批候选可以导出补丁。");
    }
    await requireAppAcceptance(tx, task, candidate.testReport);
    return { patch: candidate.patch, baseCommit: task.baseCommit, name: (task.mode === "demo" ? "opc-demo-" : "opc-") + task.id + "-v" + candidate.version + ".patch" };
  });
}
