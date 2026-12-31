import { z } from "zod";
import type { Database } from "../../lib/database";
import type { Approval, Prisma } from "../../generated/prisma/client";
import { AppError } from "../../lib/errors";
import { audit, requireProjectWrite, syncWorkflow } from "../workflows/state";

const reviewSchema = z.object({
  action: z.enum(["approve", "reject"]),
  lockVersion: z.number().int().nonnegative(),
  artifactVersionIds: z.array(z.string().min(1).max(128)).min(1).max(3),
  feedback: z.string().trim().max(2000).default(""),
}).strict().refine(({ action, feedback }) => action === "approve" || feedback.length > 0, { path: ["feedback"], message: "请填写驳回意见。" });

export async function requestReview(tx: Prisma.TransactionClient, taskId: string, projectId: string, revision: number, artifactVersionIds: string[]) {
  return tx.approval.create({ data: { taskId, projectId, revision,
    items: { createMany: { data: artifactVersionIds.map((artifactVersionId) => ({ artifactVersionId })) } },
  } });
}

export async function decideReview(db: Database, userId: string, projectId: string, approvalId: string, input: unknown) {
  const decision = reviewSchema.parse(input);
  return db.$transaction(async (tx) => {
    await requireProjectWrite(tx, userId, projectId);
    const review = await tx.approval.findFirst({
      where: { id: approvalId, projectId },
      include: { task: { include: { workflow: true } }, items: { include: { version: { include: { artifact: { select: { title: true } } } } } } },
    });
    if (!review) throw new AppError(404, "NOT_FOUND", "找不到审批请求。");
    const ids = review.items.map(({ artifactVersionId }) => artifactVersionId);
    if (review.revision !== review.task.revision || review.status === "superseded" || review.task.workflow.status === "cancelled" ||
        ids.length !== decision.artifactVersionIds.length || new Set(decision.artifactVersionIds).size !== ids.length ||
        ids.some((id) => !decision.artifactVersionIds.includes(id))) {
      throw new AppError(409, "STALE_REVIEW", "审批已失效或成果版本已变化，请打开最新版本。");
    }
    const status = decision.action === "approve" ? "approved" : "rejected";
    // An exact replay after a lost response is safe. A changed decision is a conflict.
    if (review.status === status && review.lockVersion === decision.lockVersion + 1 && (review.feedback ?? "") === decision.feedback) {
      return { id: review.id, status };
    }
    if (review.status !== "pending" || review.task.status !== "waiting_approval" || review.lockVersion !== decision.lockVersion ||
        !review.task.inputsValid) throw new AppError(409, "REVIEW_CONFLICT", "审批状态已变化，请刷新。");
    const saved = await tx.approval.update({
      where: { id: review.id },
      data: { status, lockVersion: { increment: 1 }, feedback: decision.feedback || null, decidedById: userId, decidedAt: new Date() },
    });
    if (status === "approved") {
      await saveDecision(tx, saved, review.task.workflow.mode, review.items.map(({ version }) => ({
        id: version.id, title: version.artifact.title, version: version.version, summary: version.summary,
      })));
    }
    await tx.task.update({ where: { id: review.taskId }, data: {
      status: status === "approved" ? "completed" : "rejected",
      ...(status === "rejected" ? { feedback: decision.feedback } : {}),
    } });
    await syncWorkflow(tx, review.task.workflowId);
    await audit(tx, projectId, userId, "approval." + status, review.id, { taskId: review.taskId, revision: review.revision, artifactVersionIds: ids });
    return { id: review.id, status };
  });
}

async function saveDecision(tx: Prisma.TransactionClient, review: Approval, mode: "mock" | "live", versions: {
  id: string; title: string; version: number; summary: string;
}[]) {
  const content = [
    ...versions.map((file) => file.title + " · v" + file.version + "：" + file.summary),
    ...(review.feedback ? ["审批备注：" + review.feedback] : []),
  ].join("\n").slice(0, 4000);
  const id = "decision-" + review.id;
  await tx.projectMemory.create({ data: {
    id, projectId: review.projectId, type: "approved_decision", status: "active", mode, content,
    approvalId: review.id, source: { kind: "approval", approvalId: review.id, actorId: review.decidedById, artifactVersionIds: versions.map(({ id }) => id) },
    revisions: { create: { version: 1, content, reason: "人工批准" } },
  } });
}
