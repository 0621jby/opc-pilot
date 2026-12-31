import type { Database } from "../../lib/database";
import type { Prisma } from "../../generated/prisma/client";
import { type AgentOutput, type PlanNode } from "../agents/contracts";
import { validateOutput } from "../agents/registry";
import { ProviderError, inputBytesLimit, messageInput, type Provider } from "../../providers/types";
import { liveConfig, priceSchema, type Pricing } from "../../providers/config";
import { mockProvider } from "../../providers/mock";
import { openaiProvider } from "../../providers/openai";
import { beginCall, settleCall } from "./billing";
import { claimNext, failClaim, ownsLease, type Claim } from "./queue";
import { apiWorkflowNode } from "./service";
import { audit, lockProject, syncWorkflow } from "./state";
import { validatePlan } from "./plan";
import { requestReview } from "../approvals/service";

type LiveConfig = NonNullable<ReturnType<typeof liveConfig>>;
export type ExecutionProviders = { mock: Provider; live?: { provider: Provider; configuration: LiveConfig } };
export function getExecutionProviders(env: NodeJS.ProcessEnv): ExecutionProviders {
  const configuration = liveConfig(env);
  return { mock: mockProvider, live: configuration ? { configuration, provider: openaiProvider(configuration) } : undefined };
}

function selectProvider(claim: Claim, providers: ExecutionProviders) {
  if (claim.workflow.mode === "mock") return { provider: providers.mock, pricing: null };
  const config = claim.workflow.config as { pricing?: unknown; requestedById?: string };
  const pricing = priceSchema.safeParse(config.pricing);
  const live = providers.live;
  if (!live || !pricing.success || live.provider.model !== claim.workflow.model ||
      pricing.data.input !== live.configuration.pricing.input || pricing.data.output !== live.configuration.pricing.output ||
      pricing.data.version !== live.configuration.pricing.version) {
    throw new ProviderError("PROVIDER_CONFIG_CHANGED", false, "no");
  }
  if (!config.requestedById || !live.configuration.allowed.includes(config.requestedById)) {
    throw new ProviderError("LIVE_PERMISSION_REVOKED", false, "no");
  }
  return { provider: live.provider, pricing: pricing.data };
}

export async function processNext(db: Database, workerId: string, providers: ExecutionProviders, signal: AbortSignal) {
  if (signal.aborted) return false;
  const claim = await claimNext(db, workerId, Boolean(providers.live));
  if (!claim) return false;
  if (claim !== "recovered") await executeClaim(db, claim, providers, signal);
  return true;
}

export async function executeClaim(db: Database, claim: Claim, providers: ExecutionProviders, signal: AbortSignal) {
  try {
    const { provider, pricing } = selectProvider(claim, providers);
    let repair: string | undefined;
    for (let step = 1; step <= 2; step++) {
      const request = { input: claim.input, system: claim.system, repair, signal, requestKey: claim.run.id + "-" + step };
      if (signal.aborted) throw new ProviderError("INTERRUPTED", true, "no");
      if (Buffer.byteLength(messageInput(request)) > inputBytesLimit) throw new ProviderError("INPUT_TOO_LARGE", false, "no");
      const call = await beginCall(db, claim, step, pricing);
      let result;
      try {
        result = await provider.generate(request);
      } catch (error) {
        const failure = error instanceof ProviderError ? error : new ProviderError("PROVIDER_RESPONSE", true);
        await settleCall(db, claim, call.id, pricing, { ...failure.providerResult, code: failure.code, notCharged: failure.charged === "no" });
        throw failure;
      }
      let output: AgentOutput;
      let plan: PlanNode[] = [];
      try {
        if (result.text.length > 180000) throw new Error("输出超过处理上限。");
        let candidate: unknown;
        try { candidate = JSON.parse(result.text); }
        catch { throw new Error("必须返回可解析的 JSON 对象。"); }
        output = validateOutput(claim.input, candidate);
        if (claim.task.key === "plan") plan = validatePlan(output.plan);
      } catch (error) {
        repair = error instanceof Error ? error.message : "请按输出协议重试。";
        await settleCall(db, claim, call.id, pricing, { ...result, code: "OUTPUT_INVALID" });
        if (step === 2) throw new ProviderError("OUTPUT_INVALID", false);
        continue;
      }
      await settleCall(db, claim, call.id, pricing, result);
      await saveOutput(db, claim, output, plan);
      return;
    }
  } catch (error) {
    if (error instanceof ProviderError) {
      await failClaim(db, claim, error.code, error.retryable, error.retryAfterMs);
    } else {
      await failClaim(db, claim, "EXECUTION_ERROR", true);
      console.error(JSON.stringify({ event: "task.execution_error", taskId: claim.task.id, runId: claim.run.id }));
    }
  }
}

async function saveOutput(db: Database, claim: Claim, output: AgentOutput, plan: PlanNode[]) {
  const { task, run, workflow, input } = claim;
  await db.$transaction(async (tx) => {
    const project = await lockProject(tx, task.projectId);
    if (project?.status !== "active" || !(await ownsLease(tx, claim))) return;
    const versions: string[] = [];
    for (const file of output.deliverables) {
      const artifact = await tx.artifact.upsert({
        where: { id: task.id + "-" + file.type },
        create: { id: task.id + "-" + file.type, projectId: task.projectId, title: file.title, type: file.type },
        update: { updatedAt: new Date() },
      });
      const latest = await tx.artifactVersion.findFirst({ where: { artifactId: artifact.id }, orderBy: { version: "desc" }, select: { version: true } });
      const ids = new Set([...file.source_ids, ...output.facts.map(({ source_id }) => source_id)]);
      const version = await tx.artifactVersion.create({ data: {
        artifactId: artifact.id, projectId: task.projectId, mode: workflow.mode,
        version: (latest?.version ?? 0) + 1, summary: output.summary, agentRunId: run.id,
        content: { sections: file.sections, sources: input.sources.filter(({ id }) => ids.has(id)).map(({ id, label }) => ({ id, label })),
          facts: output.facts, assumptions: output.assumptions, open_questions: output.open_questions, risks: output.risks },
      } });
      versions.push(version.id);
      await tx.taskOutput.create({ data: { taskId: task.id, projectId: task.projectId, revision: task.revision, type: file.type, artifactVersionId: version.id } });
    }
    if (plan.length && (workflow.plan as { kind?: string }).kind === "venture") await expandPlan(tx, claim, plan);
    else if (plan.length) await tx.workflowRun.update({ where: { id: workflow.id }, data: { plan: { kind: "single", nodes: plan } } });
    if (task.requiresApproval) {
      await requestReview(tx, task.id, task.projectId, task.revision, versions);
    }
    await tx.agentRun.update({ where: { id: run.id }, data: { status: "succeeded", finishedAt: new Date() } });
    await tx.task.update({ where: { id: task.id }, data: {
      status: task.requiresApproval ? "waiting_approval" : "completed", leaseOwner: null, leaseExpiresAt: null, errorCode: null,
    } });
    await syncWorkflow(tx, workflow.id);
    await audit(tx, task.projectId, null, task.requiresApproval ? "task.review_requested" : "task.completed", task.id, { revision: task.revision, mode: workflow.mode, artifactVersionIds: versions });
  }, { timeout: 15000 });
}

async function expandPlan(tx: Prisma.TransactionClient, { task, workflow }: Claim, plan: PlanNode[]) {
  const keys = new Map(plan.map(({ key }) => [key, workflow.id + "-" + key]));
  await tx.task.createMany({ data: plan.map(({ key, instruction }, index) => ({
    ...apiWorkflowNode(key), id: keys.get(key)!, workflowId: workflow.id, projectId: task.projectId,
    instruction, priority: plan.length - index,
  })) });
  await tx.taskDependency.createMany({ data: plan.flatMap(({ key, depends_on }) =>
    (depends_on.length ? depends_on.map((prior) => keys.get(prior)!) : [task.id]).map((dependsOnId) => ({
      taskId: keys.get(key)!, dependsOnId, workflowId: workflow.id, projectId: task.projectId,
    }))
  ) });
  await tx.workflowRun.update({ where: { id: workflow.id }, data: { plan: { kind: "venture", nodes: plan } } });
}
