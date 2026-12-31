import type { Database } from "../../lib/database";
import { Prisma } from "../../generated/prisma/client";
import { inputBytesLimit, maxOutputTokens, ProviderError, type Usage } from "../../providers/types";
import type { Pricing } from "../../providers/config";
import { type Claim, leaseMs, ownsLease } from "./queue";
import { lockProject } from "./state";

function microsUsd(input: number, output: number, pricing: Pricing) {
  return new Prisma.Decimal(input).mul(pricing.input).add(new Prisma.Decimal(output).mul(pricing.output)).ceil().div(1000000);
}

export const maxCallEstimate = (pricing: Pricing) => microsUsd(inputBytesLimit + 16000, maxOutputTokens, pricing);

export async function beginCall(db: Database, claim: Claim, number: number, pricing: Pricing | null) {
  return db.$transaction(async (tx) => {
    await lockProject(tx, claim.task.projectId);
    if (!(await ownsLease(tx, claim))) throw new ProviderError("TASK_INVALIDATED", false, "no");
    const workflow = await tx.workflowRun.findUniqueOrThrow({ where: { id: claim.workflow.id } });
    const reservation = pricing ? maxCallEstimate(pricing) : null;
    if (reservation) {
      const count = await tx.modelCall.count({ where: { run: { task: { workflowId: workflow.id } } } });
      if (count >= 42) throw new ProviderError("CALL_LIMIT", false, "no");
      if (!workflow.budgetUsd || workflow.reservedUsd.add(workflow.spentUsd).add(reservation).gt(workflow.budgetUsd)) {
        throw new ProviderError("BUDGET_EXCEEDED", false, "no");
      }
      await tx.workflowRun.update({ where: { id: workflow.id }, data: { reservedUsd: { increment: reservation } } });
    }
    await tx.task.update({ where: { id: claim.task.id }, data: { leaseExpiresAt: new Date(Date.now() + leaseMs) } });
    return tx.modelCall.create({ data: {
      projectId: claim.task.projectId, agentRunId: claim.run.id,
      idempotencyKey: claim.run.id + "-" + number, model: workflow.model,
      status: "running", reservedUsd: reservation, priceVersion: pricing?.version,
    } });
  });
}

export async function settleCall(db: Database, claim: Claim, callId: string, pricing: Pricing | null, result: {
  requestId?: string | null;
  usage?: Usage;
  code?: string;
  notCharged?: boolean;
}) {
  await db.$transaction(async (tx) => {
    await lockProject(tx, claim.task.projectId);
    const call = await tx.modelCall.findUnique({ where: { id: callId } });
    const invalidated = call?.status === "interrupted" && call.errorCode === "TASK_INVALIDATED";
    if (!call || (call.status !== "running" && !invalidated)) return;
    const { inputTokens, outputTokens } = result.usage ?? { inputTokens: null, outputTokens: null };
    const estimate = pricing && inputTokens !== null && outputTokens !== null ? microsUsd(inputTokens, outputTokens, pricing) : null;
    await tx.modelCall.update({ where: { id: callId }, data: {
      status: invalidated ? "cancelled" : !result.code ? "succeeded" : result.code === "INTERRUPTED" ? "interrupted" : "failed",
      inputTokens, outputTokens, estimatedCostUsd: estimate, errorCode: invalidated ? "TASK_INVALIDATED" : result.code,
      providerRequestId: result.requestId, reservedUsd: estimate || result.notCharged ? null : call.reservedUsd,
    } });
    if (call.reservedUsd && (estimate || result.notCharged)) {
      await tx.workflowRun.update({ where: { id: claim.workflow.id }, data: {
        reservedUsd: { decrement: call.reservedUsd }, ...(estimate ? { spentUsd: { increment: estimate } } : {}),
      } });
    }
  });
}
