import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createDatabase } from "../../src/lib/database";
import { createProject } from "../../src/modules/projects/service";
import { changeWorkflow, startWorkflow } from "../../src/modules/workflows/service";
import { claimNext } from "../../src/modules/workflows/queue";
import { executeClaim, processNext } from "../../src/modules/workflows/execute";
import { mockProvider } from "../../src/providers/mock";
import { ProviderError } from "../../src/providers/types";
import { decideReview } from "../../src/modules/approvals/service";
import { copyArtifact, createArtifact, editArtifact, getArtifact } from "../../src/modules/artifacts/service";
import { markdownExport } from "../../src/modules/artifacts/export";
import { changeMemory, createMemory } from "../../src/modules/brain/service";
import { addKnowledge, browseKnowledge } from "../../src/modules/knowledge/service";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/^\/opc_test_[a-f0-9]{32}$/.test(new URL(url).pathname)) throw new Error("Use the isolated integration runner.");
const db = createDatabase(url);
const providers = { mock: mockProvider };
const signal = new AbortController().signal;
const createdProjects = new Set<string>();
async function fixture() {
  const user = await db.user.create({ data: { email: randomUUID() + "@opc.invalid", name: "验收账户" } });
  const project = await createProject(db, user.id, { name: "客户反馈检索", goal: "汇总开发者的客户反馈" });
  createdProjects.add(project.id);
  return { userId: user.id, projectId: project.id };
}
async function start(f: Awaited<ReturnType<typeof fixture>>, kind: "single" | "venture" = "single") {
  return startWorkflow(db, f.userId, f.projectId, { mode: "mock", kind, ...(kind === "single" ? { task: "prd" } : {}), requestKey: randomUUID() });
}
async function task(workflowId: string, key: string) {
  return db.task.findFirstOrThrow({ where: { workflowId, key } });
}
async function review(workflowId: string, key: string) {
  const node = await task(workflowId, key);
  const approval = await db.approval.findFirstOrThrow({ where: { taskId: node.id, revision: node.revision }, include: { items: true } });
  return { approval, node, body: { lockVersion: approval.lockVersion, artifactVersionIds: approval.items.map(({ artifactVersionId }) => artifactVersionId) } };
}
const tick = () => processNext(db, "test-worker", providers, signal);
afterAll(() => db.$disconnect());
afterEach(async () => {
  await db.project.updateMany({ where: { id: { in: [...createdProjects] } }, data: { status: "archived" } });
  createdProjects.clear();
});

describe("durable Agent execution", () => {
  it("delivers an entire approved workflow and preserves exact input versions across rejection and retry", async () => {
    const f = await fixture();
    const run = await start(f, "venture");
    await tick(); await tick();
    const prd = await review(run.id, "prd");
    expect(prd.node.status).toBe("waiting_approval");
    expect(await tick()).toBe(false);
    const [approved, repeat] = await Promise.all([1, 2].map(() =>
      decideReview(db, f.userId, f.projectId, prd.approval.id, { ...prd.body, action: "approve" })));
    expect(approved).toEqual(repeat);
    expect(await db.projectMemory.count({ where: { approvalId: approved.id, status: "active" } })).toBe(1);
    await tick();
    const market = await review(run.id, "market");
    expect(await db.taskInput.findMany({ where: { taskId: market.node.id }, select: { artifactVersionId: true } })).toContainEqual({ artifactVersionId: prd.body.artifactVersionIds[0] });
    await decideReview(db, f.userId, f.projectId, market.approval.id, { ...market.body, action: "approve" });
    await tick();
    const first = await review(run.id, "architecture");
    expect(first.approval.items).toHaveLength(3);
    await decideReview(db, f.userId, f.projectId, first.approval.id, { ...first.body, action: "reject", feedback: "增加备份恢复设计" });
    expect(await tick()).toBe(false);
    await changeWorkflow(db, f.userId, f.projectId, run.id, { action: "rerun", taskId: first.node.id, revision: first.node.revision });
    await tick();
    const second = await review(run.id, "architecture");
    expect(second.node.revision).toBe(2);
    await expect(decideReview(db, f.userId, f.projectId, first.approval.id, { ...first.body, action: "approve" })).rejects.toMatchObject({ code: "STALE_REVIEW" });
    const latest = await db.agentRun.findFirstOrThrow({ where: { taskId: second.node.id, revision: 2 } });
    expect(latest.inputSnapshot).toMatchObject({ feedback: "增加备份恢复设计" });
    expect(await db.agentRun.count({ where: { taskId: { in: [prd.node.id, market.node.id] } } })).toBe(2);
    await decideReview(db, f.userId, f.projectId, second.approval.id, { ...second.body, action: "approve" });
    const parallel1 = await claimNext(db, "one", false);
    const parallel2 = await claimNext(db, "two", false);
    if (!parallel1 || !parallel2 || parallel1 === "recovered" || parallel2 === "recovered") {
      const stages = await db.task.findMany({ where: { workflowId: run.id }, select: { key: true, status: true, errorCode: true, inputsValid: true, availableAt: true, dependencies: { select: { dependsOn: { select: { key: true, status: true, inputsValid: true } } } } } });
      const work = await db.workflowRun.findUnique({ where: { id: run.id }, select: { status: true, maxConcurrency: true } });
      throw new Error("Independent tasks were not claimable: " + JSON.stringify({ now: new Date(), work, stages }));
    }
    expect(new Set([parallel1.task.key, parallel2.task.key])).toEqual(new Set(["test", "development"]));
    expect(await claimNext(db, "three", false)).toBeNull();
    await Promise.all([parallel1, parallel2].map((claim) => executeClaim(db, claim, providers, signal)));
    await tick();
    expect(await db.workflowRun.findUnique({ where: { id: run.id } })).toMatchObject({ status: "completed", mode: "mock" });
    expect(await db.task.count({ where: { workflowId: run.id, status: "completed" } })).toBe(7);
    const roadmap = await db.taskOutput.findFirstOrThrow({ where: { task: { workflowId: run.id }, type: "roadmap" }, include: { version: true } });
    const exported = markdownExport(await getArtifact(db, f.userId, f.projectId, roadmap.version.artifactId));
    expect(exported).toContain("演示生成");
    expect(exported).toContain("里程碑与下一步");
    expect(exported).toContain("来源");
  }, 25000);

  it("claims once across concurrent workers and recovers an expired lease without accepting a late response", async () => {
    const f = await fixture(); const run = await start(f);
    const claims = (await Promise.all([claimNext(db, "crash", false), claimNext(db, "race", false)])).filter(Boolean);
    expect(claims).toHaveLength(1);
    const old = claims[0]; if (!old || old === "recovered") throw new Error("Missing original claim");
    await db.task.update({ where: { id: old.task.id }, data: { leaseExpiresAt: new Date(0) } });
    expect(await claimNext(db, "restart", false)).toBe("recovered");
    await db.task.update({ where: { id: old.task.id }, data: { availableAt: new Date(0) } });
    await executeClaim(db, old, providers, signal);
    expect(await db.agentRun.findUnique({ where: { id: old.run.id } })).toMatchObject({ status: "interrupted" });
    await tick();
    const found = await review(run.id, "prd");
    expect(found.approval.items).toHaveLength(1);
    expect(await db.agentRun.count({ where: { taskId: old.task.id } })).toBe(2);
    await changeWorkflow(db, f.userId, f.projectId, run.id, { action: "cancel" });
    expect(await db.approval.findUnique({ where: { id: found.approval.id } })).toMatchObject({ status: "superseded" });
  });

  it("pauses across polling attempts, handles malformed output without artifacts, and reschedules 429", async () => {
    const f = await fixture(); const run = await start(f);
    await changeWorkflow(db, f.userId, f.projectId, run.id, { action: "pause" });
    expect(await tick()).toBe(false);
    await changeWorkflow(db, f.userId, f.projectId, run.id, { action: "resume" });
    await processNext(db, "limited", { mock: { ...mockProvider, generate: async () => { throw new ProviderError("PROVIDER_RATE_LIMIT", true, "no", 4000); } } }, signal);
    expect(await task(run.id, "prd")).toMatchObject({ status: "pending", errorCode: "PROVIDER_RATE_LIMIT" });
    const node = await task(run.id, "prd");
    expect(node.availableAt.getTime() - Date.now()).toBeGreaterThan(3000);
    await db.task.update({ where: { id: node.id }, data: { availableAt: new Date(0) } });
    let repairs = 0;
    await processNext(db, "repair", { mock: { ...mockProvider, generate: async (request) => {
      if (request.repair) repairs++;
      return { text: "invalid", requestId: null, usage: { inputTokens: null, outputTokens: null } };
    } } }, signal);
    expect(repairs).toBe(1);
    expect(await task(run.id, "prd")).toMatchObject({ status: "failed", errorCode: "OUTPUT_INVALID" });
    expect(await db.artifact.count({ where: { projectId: f.projectId } })).toBe(0);
  });

  it("cancels a dispatched call without accepting its later output", async () => {
    const f = await fixture(); const run = await start(f);
    const claim = await claimNext(db, "late-response", false);
    if (!claim || claim === "recovered") throw new Error("Expected a new lease");
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const pending = executeClaim(db, claim, { mock: { ...mockProvider, generate: async (request) => {
      entered.resolve();
      await release.promise;
      return mockProvider.generate(request);
    } } }, signal);
    try {
      await entered.promise;
      await changeWorkflow(db, f.userId, f.projectId, run.id, { action: "cancel" });
      expect(await db.modelCall.findFirst({ where: { agentRunId: claim.run.id } })).toMatchObject({ status: "interrupted" });
    } finally { release.resolve(); await pending; }
    expect(await task(run.id, "prd")).toMatchObject({ status: "cancelled" });
    expect(await db.modelCall.findFirst({ where: { agentRunId: claim.run.id } })).toMatchObject({ status: "cancelled" });
    expect(await db.artifact.count({ where: { projectId: f.projectId } })).toBe(0);
  });
});

describe("versions, project memory and source isolation", () => {
  it("edits a proposed artifact into a new approval, copies it and invalidates work after memory changes", async () => {
    const f = await fixture(); const stranger = await fixture();
    const memory = await createMemory(db, f.userId, f.projectId, { type: "constraint", content: "部署限制：服务端保留 7 日" });
    const run = await start(f);
    await tick();
    const first = await review(run.id, "prd");
    const original = await db.artifactVersion.findUniqueOrThrow({ where: { id: first.body.artifactVersionIds[0] } });
    const sections = (original.content as { sections: { heading: string; body: string }[] }).sections.map((row) => ({ ...row, body: row.body + "\n补充验收" }));
    await expect(getArtifact(db, stranger.userId, f.projectId, original.artifactId)).rejects.toMatchObject({ status: 404 });
    const edited = await editArtifact(db, f.userId, f.projectId, original.artifactId, { baseVersionId: original.id, document: { summary: "用户修订", sections } });
    expect(edited.version).toBe(2);
    await expect(decideReview(db, f.userId, f.projectId, first.approval.id, { ...first.body, action: "approve" })).rejects.toMatchObject({ status: 409 });
    const second = await review(run.id, "prd");
    expect(second.body.artifactVersionIds).toEqual([edited.id]);
    await decideReview(db, f.userId, f.projectId, second.approval.id, { ...second.body, action: "approve" });
    const copied = await copyArtifact(db, f.userId, f.projectId, original.artifactId, { versionId: original.id });
    expect(copied.id).not.toBe(original.artifactId);
    expect((await getArtifact(db, f.userId, f.projectId, copied.id)).version.mode).toBe("mock");
    await createArtifact(db, f.userId, f.projectId, { title: "访谈记录", type: "market_report", document: { summary: "手动记录", sections: [{ heading: "记录", body: "<script>不执行</script>" }] } });
    await changeMemory(db, f.userId, f.projectId, memory.id, { action: "edit", version: 1, reason: "调整留存期", data: { type: "constraint", content: "部署限制：服务端保留 30 日" } });
    expect(await task(run.id, "prd")).toMatchObject({ inputsValid: false, status: "pending" });
    expect(await db.projectMemory.findFirst({ where: { approvalId: second.approval.id } })).toMatchObject({ status: "superseded" });
  });

  it("indexes UTF-8 knowledge and never returns matches to another account", async () => {
    const f = await fixture(); const stranger = await fixture();
    const txt = Buffer.from("客户反馈必须支持检索和归档。\n", "utf8");
    const saved = await addKnowledge(db, f.userId, f.projectId, "客户访谈.md", txt);
    expect(await addKnowledge(db, f.userId, f.projectId, "重复.md", txt)).toMatchObject({ id: saved.id, duplicate: true });
    const own = await browseKnowledge(db, f.userId, f.projectId, "客户反馈");
    expect(own.matches[0]).toMatchObject({ document: { filename: "客户访谈.md" }, location: "片段 1" });
    await expect(browseKnowledge(db, stranger.userId, f.projectId, "客户反馈")).rejects.toMatchObject({ status: 404 });
    await expect(addKnowledge(db, f.userId, f.projectId, "欺骗.pdf", txt)).rejects.toMatchObject({ status: 422 });
  });

  it("reserves costs before dispatch and retains reservations when usage is unknown", async () => {
    const f = await fixture();
    const live = { model: "contract-model", key: "contract-key", pricing: { input: 1, output: 2, version: "contract-price" }, allowed: [f.userId] };
    vi.stubEnv("AI_PROVIDER", "openai");
    vi.stubEnv("OPENAI_MODEL", live.model);
    vi.stubEnv("OPENAI_API_KEY", live.key);
    vi.stubEnv("OPENAI_INPUT_USD_PER_MTOK", "1");
    vi.stubEnv("OPENAI_OUTPUT_USD_PER_MTOK", "2");
    vi.stubEnv("OPENAI_PRICE_VERSION", live.pricing.version);
    vi.stubEnv("AI_LIVE_ALLOWED_USER_IDS", f.userId);
    try {
      const run = await startWorkflow(db, f.userId, f.projectId, { mode: "live", kind: "single", task: "prd", requestKey: randomUUID(), confirmExternal: true, budgetUsd: 0.06 });
      const stranger = await fixture();
      await expect(startWorkflow(db, stranger.userId, stranger.projectId, { mode: "live", kind: "single", task: "prd", requestKey: randomUUID(), confirmExternal: true, budgetUsd: 1 })).rejects.toMatchObject({ status: 403 });
      const fake = { ...mockProvider, name: "openai" as const, model: live.model };
      await processNext(db, "isolated-billing", { mock: mockProvider, live: { configuration: live, provider: fake } }, signal);
      const node = await task(run.id, "prd");
      const record = await db.workflowRun.findUniqueOrThrow({ where: { id: run.id } });
      expect(Number(record.reservedUsd)).toBeGreaterThan(0);
      expect(Number(record.spentUsd)).toBe(0);
      const call = await db.modelCall.findFirstOrThrow({ where: { run: { taskId: node.id } } });
      expect(call.estimatedCostUsd).toBeNull();
      await changeWorkflow(db, f.userId, f.projectId, run.id, { action: "rerun", taskId: node.id, revision: node.revision });
      await processNext(db, "isolated-billing", { mock: mockProvider, live: { configuration: live, provider: fake } }, signal);
      expect(await task(run.id, "prd")).toMatchObject({ status: "failed", errorCode: "BUDGET_EXCEEDED" });
      expect(await db.modelCall.count({ where: { run: { taskId: node.id } } })).toBe(1);
    } finally { vi.unstubAllEnvs(); }
  });
});
