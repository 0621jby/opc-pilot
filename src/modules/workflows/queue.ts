import type { Database } from "../../lib/database";
import type { Prisma, Task, WorkflowRun, AgentRun } from "../../generated/prisma/client";
import type { AgentInput } from "../agents/contracts";
import { collectContext } from "./context";
import { audit, lockProject, syncWorkflow } from "./state";

export const leaseMs = 75000;
type Claim = { task: Task; run: AgentRun; workflow: WorkflowRun; input: AgentInput; system: string };
export type { Claim };

export async function ownsLease(tx: Prisma.TransactionClient, claim: Claim) {
  const row = await tx.task.findUnique({ where: { id: claim.task.id }, select: {
    status: true, fencingToken: true, revision: true, leaseOwner: true, leaseExpiresAt: true, inputsValid: true,
  } });
  return Boolean(row?.status === "running" && row.inputsValid && row.fencingToken === claim.task.fencingToken &&
    row.revision === claim.task.revision && row.leaseOwner === claim.task.leaseOwner && row.leaseExpiresAt &&
    row.leaseExpiresAt.getTime() > Date.now());
}

export async function claimNext(db: Database, workerId: string, allowLive: boolean): Promise<Claim | "recovered" | null> {
  return db.$transaction(async (tx) => {
    // All writes which can alter task eligibility acquire the project's row
    // lock first. Parallel workers never hold a lock while calling a provider.
    const candidates = await tx.$queryRaw<{ id: string }[]>`
      SELECT t."id" FROM "tasks" t
      JOIN "projects" p ON p."id" = t."projectId"
      JOIN "workflow_runs" w ON w."id" = t."workflowId" AND w."projectId" = t."projectId"
      WHERE p."status" = 'active' AND t."key" IS NOT NULL AND (
        (t."status" = 'running' AND t."leaseExpiresAt" <= timezone('UTC', CURRENT_TIMESTAMP))
        OR (t."status" = 'pending' AND t."inputsValid" AND t."availableAt" <= timezone('UTC', CURRENT_TIMESTAMP)
          AND w."status" NOT IN ('paused', 'completed', 'cancelled') AND (w."provider" = 'mock' OR ${allowLive})
          AND NOT EXISTS (
            SELECT 1 FROM "task_dependencies" d JOIN "tasks" prev ON prev."id" = d."dependsOnId"
            WHERE d."taskId" = t."id" AND (prev."status" <> 'completed' OR NOT prev."inputsValid")
          )
          AND (SELECT count(*) FROM "tasks" active WHERE active."workflowId" = w."id" AND active."status" = 'running') < w."maxConcurrency"
        )
      )
      ORDER BY (t."status" = 'running') DESC, t."priority" DESC, t."availableAt", t."createdAt", t."id"
      LIMIT 1 FOR UPDATE OF p SKIP LOCKED`;
    if (!candidates.length) return null;
    const task = await tx.task.findUniqueOrThrow({ where: { id: candidates[0].id } });
    const workflow = await tx.workflowRun.findUniqueOrThrow({ where: { id: task.workflowId }, include: { project: true } });
    if (workflow.project.status !== "active") return null;
    if (task.status === "running" && task.leaseExpiresAt && task.leaseExpiresAt.getTime() <= Date.now()) {
      await recoverExpired(tx, task);
      return "recovered";
    }
    if (task.status !== "pending" || !task.inputsValid || task.availableAt.getTime() > Date.now() ||
      ["paused", "completed", "cancelled"].includes(workflow.status) || (workflow.mode === "live" && !allowLive)) return null;
    const [blocked, inFlight, last] = await Promise.all([
      tx.taskDependency.count({ where: { taskId: task.id, dependsOn: { OR: [{ status: { not: "completed" } }, { inputsValid: false }] } } }),
      tx.task.count({ where: { workflowId: task.workflowId, status: "running" } }),
      tx.agentRun.findFirst({ where: { taskId: task.id, revision: task.revision }, orderBy: { attempt: "desc" }, select: { attempt: true } }),
    ]);
    if (blocked || inFlight >= workflow.maxConcurrency) return null;
    const attempt = (last?.attempt ?? 0) + 1;
    const prompt = task.promptVersionId ? await tx.agentPromptVersion.findUnique({ where: { id: task.promptVersionId } }) : null;
    if (attempt > task.maxAttempts || !prompt || prompt.agentId !== task.agentId) {
      await tx.task.update({ where: { id: task.id }, data: { status: "failed", errorCode: prompt ? "RETRY_LIMIT" : "PROMPT_UNAVAILABLE" } });
      await syncWorkflow(tx, workflow.id);
      return "recovered";
    }
    const input = await collectContext(tx, workflow.project, workflow, task);
    const active = await tx.task.update({ where: { id: task.id }, data: {
      status: "running", leaseOwner: workerId, leaseExpiresAt: new Date(Date.now() + leaseMs),
      fencingToken: { increment: 1 }, errorCode: null,
    } });
    const run = await tx.agentRun.create({ data: {
      taskId: task.id, projectId: task.projectId, revision: task.revision,
      attempt, fencingToken: active.fencingToken, promptVersionId: prompt.id,
      mode: workflow.mode, provider: workflow.provider, status: "running", startedAt: new Date(),
      inputSnapshot: { ...input, projectVersion: workflow.project.version },
    } });
    await syncWorkflow(tx, workflow.id);
    return { task: active, run, workflow, input, system: prompt.systemPrompt };
  }, { timeout: 15000 });
}

async function recoverExpired(tx: Prisma.TransactionClient, task: Task) {
  const run = await tx.agentRun.findFirst({ where: { taskId: task.id, revision: task.revision, fencingToken: task.fencingToken } });
  if (run) {
    await tx.agentRun.updateMany({ where: { id: run.id, status: "running" }, data: { status: "interrupted", errorCode: "LEASE_EXPIRED", finishedAt: new Date() } });
    await tx.modelCall.updateMany({ where: { agentRunId: run.id, status: "running" }, data: { status: "interrupted", errorCode: "LEASE_EXPIRED" } });
  }
  const retry = (run?.attempt ?? 0) < task.maxAttempts;
  await tx.task.update({ where: { id: task.id }, data: {
    status: retry ? "pending" : "failed", fencingToken: { increment: 1 },
    leaseOwner: null, leaseExpiresAt: null, availableAt: new Date(Date.now() + 1000), errorCode: "LEASE_EXPIRED",
  } });
  await syncWorkflow(tx, task.workflowId);
  await audit(tx, task.projectId, null, "task.interrupted", task.id, { retry });
}

export async function failClaim(db: Database, claim: Claim, code: string, retryable = false, retryAfterMs = 0) {
  await db.$transaction(async (tx) => {
    await lockProject(tx, claim.task.projectId);
    if (!(await ownsLease(tx, claim))) return;
    const retry = retryable && claim.run.attempt < claim.task.maxAttempts;
    const delay = Math.max(retryAfterMs, Math.min(60000, 1500 * 2 ** (claim.run.attempt - 1)) + Math.floor(Math.random() * 500));
    await tx.agentRun.update({ where: { id: claim.run.id }, data: {
      errorCode: code, finishedAt: new Date(), status: code === "INTERRUPTED" ? "interrupted" : "failed",
    } });
    await tx.task.update({ where: { id: claim.task.id }, data: {
      status: retry ? "pending" : "failed", errorCode: code, leaseOwner: null, leaseExpiresAt: null,
      availableAt: new Date(Date.now() + (retry ? delay : 0)), fencingToken: { increment: 1 },
    } });
    await syncWorkflow(tx, claim.task.workflowId);
    await audit(tx, claim.task.projectId, null, retry ? "task.retry_scheduled" : "task.failed", claim.task.id, { code, retry });
  });
}
