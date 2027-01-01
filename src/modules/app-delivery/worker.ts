import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import type { Database } from "../../lib/database";
import { AppError } from "../../lib/errors";
import { factoryConfig } from "../software-factory/config";
import { openWorkspace } from "../software-factory/workspace";
import { changeCodeTask } from "../software-factory/service";
import { localProductPlanner } from "./planner";
import { deliverySnapshot, launchDelivery, owner } from "./service";
import { startStaticPreview } from "./static-site";

export async function processDelivery(db: Database, workerId: string, signal: AbortSignal) {
  const expired = new Date();
  await db.appDelivery.updateMany({ where: { state: { in: ["planning_running", "creating_running"] }, planningLease: { lt: expired } },
    data: { state: "failed", errorCode: "DELIVERY_INTERRUPTED", planningOwner: null, planningLease: null, revision: { increment: 1 } } });
  const pending = await db.appDelivery.findFirst({ where: { state: { in: ["planning", "creating"] }, project: { status: "active" } }, orderBy: { createdAt: "asc" } });
  if (!pending) return false;
  const claimed = await db.appDelivery.updateMany({ where: { projectId: pending.projectId, revision: pending.revision, state: pending.state },
    data: { state: pending.state + "_running", planningOwner: workerId, planningLease: new Date(Date.now() + 40000), revision: { increment: 1 } } });
  if (!claimed.count) return true;
  const heartbeat = setInterval(() => { void db.appDelivery.updateMany({ where: { projectId: pending.projectId, planningOwner: workerId, state: pending.state + "_running" },
    data: { planningLease: new Date(Date.now() + 40000) } }).catch(() => {}); }, 10000);
  try {
    if (pending.state === "planning") {
      const member = await db.projectMember.findFirst({ where: { projectId: pending.projectId, role: "owner" } });
      if (!member) throw new AppError(403, "OWNER_REQUIRED", "项目授权已失效。");
      await owner(db, member.userId, pending.projectId);
      const config = factoryConfig();
      if (config.mode !== "codex") throw new AppError(503, "LOCAL_CODEX_REQUIRED", "需要本机 Codex。");
      const workspace = await openWorkspace(config.root, "plan-" + randomUUID(), true);
      await mkdir(workspace.work);
      const planner = localProductPlanner(config);
      const result = await planner.plan(pending.idea, pending.answers, workspace, signal);
      await db.appDelivery.updateMany({ where: { projectId: pending.projectId, planningOwner: workerId, state: "planning_running" },
        data: { state: result.questions.length ? "clarify" : "ready", planner: planner.id, specification: { ...result.specification, questions: result.questions }, acceptance: result.acceptance,
          errorCode: null, planningOwner: null, planningLease: null, revision: { increment: 1 } } });
    } else await launchDelivery(db, pending.projectId);
  } catch (error) {
    await db.appDelivery.updateMany({ where: { projectId: pending.projectId, planningOwner: workerId }, data: {
      state: "failed", errorCode: error instanceof AppError ? error.code : "DELIVERY_FAILED", planningOwner: null, planningLease: null, revision: { increment: 1 },
    } });
  } finally { clearInterval(heartbeat); }
  return true;
}

export async function runDeliveryQueue(db: Database, workerId: string, signal: AbortSignal) {
  try { if (factoryConfig().mode !== "codex") return; }
  catch { return; }
  return monitorDeliveries(db, workerId, signal, processDelivery);
}

// Preview leases and repair scheduling can be tested independently of the
// Windows planner. Only the guarded queue above supplies a provisioning worker.
export async function monitorDeliveries(db: Database, workerId: string, signal: AbortSignal, provision?: typeof processDelivery) {
  const previews = new Map<string, { tree: string; close: () => Promise<void> }>();
  let processing: Promise<boolean> | undefined;
  try {
    while (!signal.aborted) {
      try {
        if (provision && !processing) processing = provision(db, workerId, signal).catch(() => false).finally(() => { processing = undefined; });
        // Refresh independent preview leases even during a long planning operation.
        const requested = await db.appDelivery.findMany({ where: { codeTaskId: { not: null } }, take: 64 });
        for (const app of requested) {
          const local = previews.get(app.projectId);
          const project = await db.project.findUnique({ where: { id: app.projectId }, select: { status: true } });
          const task = app.codeTaskId ? await db.codeTask.findUnique({ where: { id: app.codeTaskId } }) : null;
          const candidate = task && await db.codeCandidate.findUnique({ where: { taskId_version: { taskId: task.id, version: task.candidateVersion } } });
          const desired = app.previewDesired && project?.status === "active" && candidate && !candidate.supersededAt &&
            ["review_ready", "approved", "rejected"].includes(task!.status);
          if (local && (!desired || candidate.tree !== local.tree)) {
            await local.close(); previews.delete(app.projectId);
            await db.appDelivery.updateMany({ where: { projectId: app.projectId, previewOwner: workerId }, data: { previewState: "stopped", previewUrl: null, previewLease: null } });
          }
          if (desired) {
            if (!previews.has(app.projectId) && (!app.previewLease || app.previewLease < new Date() || app.previewOwner === workerId)) {
              // Claim before starting a listener, so multiple Workers cannot race.
              const claim = await db.appDelivery.updateMany({ where: { projectId: app.projectId, previewDesired: true, OR: [
                { previewLease: null }, { previewLease: { lt: new Date() } }, { previewOwner: workerId },
              ] }, data: { previewOwner: workerId, previewLease: new Date(Date.now() + 30000), previewState: "starting" } });
              if (claim.count) {
                try {
                  const frozen = await deliverySnapshot(db, app.projectId);
                  const preview = await startStaticPreview(frozen.files);
                  previews.set(app.projectId, { tree: frozen.candidate.tree, close: preview.close });
                  await db.appDelivery.updateMany({ where: { projectId: app.projectId, previewOwner: workerId, previewDesired: true }, data: {
                    previewState: "running", previewUrl: preview.url, previewTree: frozen.candidate.tree, previewLease: new Date(Date.now() + 30000),
                  } });
                } catch {
                  await db.appDelivery.updateMany({ where: { projectId: app.projectId, previewOwner: workerId }, data: { previewDesired: false, previewState: "failed", previewUrl: null, previewLease: null, errorCode: "PREVIEW_FAILED" } });
                }
              }
            } else if (previews.has(app.projectId)) await db.appDelivery.updateMany({ where: { projectId: app.projectId, previewOwner: workerId }, data: { previewLease: new Date(Date.now() + 30000) } });
          } else if (!app.previewDesired && app.previewOwner === workerId) await db.appDelivery.updateMany({ where: { projectId: app.projectId, previewOwner: workerId }, data: { previewState: "stopped", previewUrl: null, previewLease: null } });
          // One automatic correction, using the SAME immutable business criteria and candidate review lifecycle.
          if (project?.status === "active" && task?.status === "review_ready" && candidate?.testReport && app.repairCount < 1 && app.confirmedById &&
              (candidate.testReport as { status?: string }).status === "failed") {
            const reserved = await db.appDelivery.updateMany({ where: { projectId: app.projectId, repairCount: 0 }, data: { repairCount: 1 } });
            if (reserved.count) await changeCodeTask(db, app.confirmedById, app.projectId, task.id, { action: "revise", revision: task.revision,
              feedback: "自动修复（本轮最多一次）。保持全部原有功能和业务验收标准。请修复以下候选测试失败，不要修改受保护的测试或运行器。\n" + String((candidate.testReport as { output?: string }).output).slice(-1700) });
          }
        }
      } catch { console.error(JSON.stringify({ event: "app.delivery_tick_failed" })); }
      await wait(1500, undefined, { signal }).catch(() => {});
    }
  } finally {
    await processing;
    await Promise.all([...previews.values()].map(p => p.close()));
    await db.appDelivery.updateMany({ where: { previewOwner: workerId }, data: { previewState: "stopped", previewUrl: null, previewLease: null } }).catch(() => {});
  }
}
