import { setTimeout as wait } from "node:timers/promises";
import type { CodeRun, CodeTask, Prisma } from "../../generated/prisma/client";
import type { Database } from "../../lib/database";
import { AppError } from "../../lib/errors";
import { audit, lockProject } from "../workflows/state";
import { createCodexProvider } from "./cli";
import { allowedRepository, factoryConfig, hash, type FactoryConfig } from "./config";
import { safeLog } from "./process";
import { demoProvider, type CodeContext, type CodeExecutionProvider, type ExecutionEvent, type Outcome } from "./provider";
import { stableReport, taskAuthorized } from "./service";
import { assertTestSnapshot, freezeCandidate, makeTestSnapshot, openWorkspace, prepareWorkspace } from "./workspace";
import { verifyWebCandidate } from "../app-delivery/qa";

const leaseMs = 35_000;
const maxEvents = 240;
type Claim = { task: CodeTask; run: CodeRun; sessionId?: string };

const lease = () => new Date(Date.now() + leaseMs);

async function claimNext(db: Database, workerId: string, config: FactoryConfig): Promise<Claim | null> {
  if (config.mode === "off") return null;
  const mode = config.mode;
  return db.$transaction(async (tx) => {
    // This transaction holds the single factory slot only while claiming work.
    const [lock] = await tx.$queryRaw<{ acquired: boolean }[]>`SELECT pg_try_advisory_xact_lock(4608311) AS acquired`;
    if (!lock?.acquired) return null;
    const active = await tx.codeRun.findFirst({ where: { status: "active" } });
    if (active) {
      if (active.leaseUntil > new Date()) return null;
      await lockProject(tx, active.projectId);
      const ended = await tx.codeRun.updateMany({
        where: { id: active.id, status: "active", leaseUntil: { lte: new Date() } },
        data: { status: "uncertain", errorCode: "PROCESS_UNVERIFIED", endedAt: new Date() },
      });
      if (!ended.count) return null;
      await tx.codeTask.update({ where: { id: active.taskId }, data: {
        status: "recovery_required", stopAs: null, errorCode: "PROCESS_UNVERIFIED", revision: { increment: 1 },
      } });
      await audit(tx, active.projectId, null, "code.process_unverified", active.taskId, { runId: active.id });
      return null;
    }
    const next = await tx.codeTask.findFirst({ where: { status: "queued", mode }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    if (!next) return null;
    await lockProject(tx, next.projectId);
    const current = await tx.codeTask.findUnique({ where: { id: next.id } });
    if (!current || current.status !== "queued") return null;
    let prior: { sessionId: string | null; engine: string | null } | null = null;
    try {
      await taskAuthorized(tx, current, config);
      if (current.phase === "code") {
        prior = await tx.codeRun.findFirst({
          where: { taskId: current.id, phase: "code", sessionId: { not: null } }, orderBy: { attempt: "desc" },
          select: { sessionId: true, engine: true },
        });
        if (prior && mode === "codex" && prior.engine !== config.cli?.version) {
          throw new AppError(409, "CLI_VERSION_MISMATCH", "此会话必须使用原 Codex 版本继续。");
        }
      }
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      await tx.codeTask.update({ where: { id: current.id }, data: { status: "failed", errorCode: error.code, revision: { increment: 1 } } });
      return null;
    }
    const task = await tx.codeTask.update({ where: { id: current.id }, data: {
      status: current.phase === "code" ? "running" : "testing", attempt: { increment: 1 }, errorCode: null, revision: { increment: 1 },
    } });
    const run = await tx.codeRun.create({ data: {
      projectId: task.projectId, taskId: task.id, attempt: task.attempt, phase: task.phase,
      workerId, leaseUntil: lease(), sessionId: prior?.sessionId,
      engine: mode === "codex" ? config.cli?.version : "demo",
    } });
    return { task, run, sessionId: prior?.sessionId ?? undefined };
  });
}

async function currentClaim(tx: Prisma.TransactionClient, claim: Claim) {
  await lockProject(tx, claim.task.projectId);
  const active = await tx.codeRun.findFirst({
    where: { id: claim.run.id, status: "active", workerId: claim.run.workerId, leaseUntil: { gt: new Date() } },
    include: { task: true },
  });
  return active?.task.attempt === claim.run.attempt ? active.task : null;
}

async function endRun(tx: Prisma.TransactionClient, run: CodeRun, outcome: Outcome) {
  await tx.codeRun.update({ where: { id: run.id }, data: {
    status: outcome.status, errorCode: outcome.error ?? null, ...(outcome.engine ? { engine: outcome.engine } : {}), endedAt: new Date(),
  } });
}

async function settle(db: Database, claim: Claim, outcome: Outcome) {
  await db.$transaction(async (tx) => {
    const task = await currentClaim(tx, claim);
    if (!task) return;
    const status = outcome.status === "uncertain" ? "recovery_required" :
      outcome.status === "interrupted" ? task.stopAs ?? "interrupted" : "failed";
    await endRun(tx, claim.run, outcome);
    await tx.codeTask.update({ where: { id: task.id }, data: { status, stopAs: null, errorCode: outcome.error, revision: { increment: 1 } } });
    await audit(tx, task.projectId, null, "code." + status, task.id, { runId: claim.run.id, errorCode: outcome.error ?? null });
  });
}

function eventWriter(db: Database, claim: Claim) {
  let sequence = claim.run.attempt * 1000;
  let remaining = maxEvents;
  return async ({ kind, message, sessionId }: ExecutionEvent) => {
    if (remaining <= 0 && !sessionId) return;
    const text = safeLog(message);
    if (!text && !sessionId) return;
    const position = ++sequence;
    remaining--;
    await db.$transaction(async (tx) => {
      const active = await tx.codeRun.updateMany({
        where: { id: claim.run.id, status: "active", workerId: claim.run.workerId, leaseUntil: { gt: new Date() } },
        data: sessionId ? { sessionId } : { leaseUntil: lease() },
      });
      if (active.count && text) await tx.codeRunEvent.create({
        data: { runId: claim.run.id, taskId: claim.task.id, projectId: claim.task.projectId, sequence: position, kind, message: text },
      });
    });
  };
}

async function watchClaim(db: Database, config: FactoryConfig, claim: Claim, done: AbortSignal, stop: AbortController) {
  let authorizedAt = Date.now();
  let revocation: string | undefined;
  while (!done.aborted) {
    await wait(850, undefined, { signal: done }).catch(() => {});
    if (done.aborted) break;
    try {
      // Keep ownership while the supervisor drains the process tree.
      const active = await db.codeRun.updateMany({
        where: { id: claim.run.id, status: "active", workerId: claim.run.workerId, leaseUntil: { gt: new Date() } },
        data: { leaseUntil: lease() },
      });
      if (!active.count) { stop.abort(); break; }
      const task = await db.codeTask.findUnique({ where: { id: claim.task.id } });
      if (!task || task.status === "stopping") stop.abort();
      if (task && !revocation && Date.now() - authorizedAt >= 4000) {
        authorizedAt = Date.now();
        try { await taskAuthorized(db, task, config); }
        catch (error) {
          if (!(error instanceof AppError)) throw error;
          revocation = error.code;
          stop.abort();
        }
      }
    } catch {
      // If the database cannot confirm ownership, ask the supervisor to stop.
      stop.abort();
    }
  }
  return revocation;
}

async function priorToLaunch(db: Database, config: FactoryConfig, claim: Claim) {
  return db.$transaction(async (tx) => {
    const task = await currentClaim(tx, claim);
    if (!task || task.status === "stopping") return false;
    await taskAuthorized(tx, task, config);
    return true;
  });
}

async function runClaim(db: Database, claim: Claim, config: FactoryConfig, provider: CodeExecutionProvider, shutdown: AbortSignal) {
  const { task, run } = claim;
  const stopped = new AbortController();
  const done = new AbortController();
  const signal = AbortSignal.any([shutdown, stopped.signal]);
  const monitor = watchClaim(db, config, claim, done.signal, stopped);
  const emit = eventWriter(db, claim);
  let codeEnded = false;
  let evidenceStored = false;
  try {
    if (signal.aborted || !(await priorToLaunch(db, config, claim))) return;
    const repository = allowedRepository(config, task.projectId, task.repositoryId);
    const workspace = await openWorkspace(config.root, task.id, run.phase === "code");
    const context: CodeContext = { task, repository, workspace, sessionId: claim.sessionId, signal, emit };
    if (run.phase === "code") {
      await emit({ kind: "stage", message: "正在从授权提交准备独立工作区。" });
      await prepareWorkspace(workspace, repository, config.root, task.baseCommit, task.baseTree);
      if (signal.aborted || !(await priorToLaunch(db, config, claim))) return;
      const execution = await provider.execute(context);
      if (execution.status !== "completed") { await settle(db, claim, execution); evidenceStored = true; return; }
      codeEnded = true;
      await emit({ kind: "stage", message: "正在保存候选版本与 Git 改动。" });
      const candidate = await freezeCandidate(workspace, task.baseTree);
      await db.$transaction(async (tx) => {
        const fresh = await currentClaim(tx, claim);
        if (!fresh) return;
        await taskAuthorized(tx, fresh, config);
        const version = fresh.candidateVersion + 1;
        await tx.codeCandidate.create({ data: { ...candidate, taskId: task.id, projectId: task.projectId, runId: run.id, version } });
        await endRun(tx, run, execution);
        await tx.codeTask.update({ where: { id: task.id }, data: {
          candidateVersion: version, phase: "tests", status: fresh.stopAs ?? (signal.aborted ? "interrupted" : "queued"),
          stopAs: null, revision: { increment: 1 },
        } });
        await audit(tx, task.projectId, null, "code.candidate_created", task.id, { version, tree: candidate.tree, patchHash: candidate.patchHash });
        evidenceStored = true;
      });
    } else {
      const candidate = await db.codeCandidate.findFirst({ where: { taskId: task.id, projectId: task.projectId, version: task.candidateVersion, supersededAt: null } });
      if (!candidate || candidate.testHash || candidate.testReport !== null) throw new AppError(409, "CANDIDATE_CHANGED", "候选版本或测试状态已经变化。");
      const snapshot = await makeTestSnapshot(workspace, candidate.tree, run.id, repository.testEntry);
      if (signal.aborted || !(await priorToLaunch(db, config, claim))) return;
      await emit({ kind: "stage", message: "正在对冻结的候选版本运行测试。" });
      let report = await provider.test(context, snapshot, candidate.tree);
      if (!("tree" in report)) { await settle(db, claim, report); evidenceStored = true; return; }
      report = await verifyWebCandidate(db, config, context, snapshot, report);
      if (signal.aborted) { await settle(db, claim, { status: "interrupted" }); evidenceStored = true; return; }
      if (report.tree !== candidate.tree) throw new AppError(409, "CANDIDATE_CHANGED", "测试结果的候选标识不匹配。");
      await assertTestSnapshot(workspace, snapshot, candidate.tree);
      await emit({ kind: report.status === "passed" ? "stage" : "warning", message: report.status === "passed" ? "测试已通过，候选正在等待人工审查。" : "测试未通过，已保存结果。" });
      await db.$transaction(async (tx) => {
        const fresh = await currentClaim(tx, claim);
        if (!fresh || fresh.candidateVersion !== candidate.version) return;
        await taskAuthorized(tx, fresh, config);
        const testHash = hash(stableReport(report));
        await tx.codeCandidate.update({ where: { id: candidate.id }, data: { testHash, testReport: report } });
        await endRun(tx, run, { status: "completed" });
        await tx.codeTask.update({ where: { id: task.id }, data: { status: "review_ready", stopAs: null, revision: { increment: 1 } } });
        await audit(tx, task.projectId, null, "code.tests_recorded", candidate.id, { tree: candidate.tree, testHash, status: report.status });
        evidenceStored = true;
      });
    }
  } catch (error) {
    const problem = error instanceof AppError ? error.code : "FACTORY_RUN_FAILED";
    const uncertain = codeEnded && problem !== "NO_CHANGES";
    await settle(db, claim, { status: uncertain ? "uncertain" : "failed", error: problem });
    evidenceStored = true;
  } finally {
    done.abort();
    const revocation = await monitor;
    if (!evidenceStored) await settle(db, claim, {
      status: revocation ? "failed" : codeEnded ? "uncertain" : "interrupted",
      error: revocation ?? (codeEnded ? "PROCESS_UNVERIFIED" : undefined),
    });
  }
}

export async function processCodeTask(db: Database, workerId: string, config: FactoryConfig, provider: CodeExecutionProvider, signal: AbortSignal) {
  if (signal.aborted) return false;
  const claim = await claimNext(db, workerId, config);
  if (!claim) return false;
  await runClaim(db, claim, config, provider, signal);
  return true;
}

export async function runCodeQueue(db: Database, workerId: string, signal: AbortSignal) {
  let config: FactoryConfig;
  try { config = factoryConfig(); }
  catch { console.error(JSON.stringify({ event: "code.factory_configuration_error" })); return; }
  if (config.mode === "off") return;
  const provider = config.mode === "demo" ? demoProvider : createCodexProvider(config);
  while (!signal.aborted) {
    try {
      const current = process.env.OPC_WORKBENCH_BINDINGS_FILE ? factoryConfig() : config;
      if (await processCodeTask(db, workerId, current, provider, signal)) continue;
    }
    catch { console.error(JSON.stringify({ event: "code.factory_run_error" })); }
    await wait(1200, undefined, { signal }).catch(() => {});
  }
}
