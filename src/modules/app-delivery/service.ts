import { randomUUID } from "node:crypto";
import { mkdir, lstat, realpath, writeFile, readFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { z } from "zod";
import type { Database } from "../../lib/database";
import type { Prisma } from "../../generated/prisma/client";
import { AppError } from "../../lib/errors";
import { getProject } from "../projects/service";
import { audit, requireProjectWrite } from "../workflows/state";
import { registerAgents } from "../agents/registry";
import { artifactContentSchema } from "../agents/contracts";
import { factoryConfig, hash, type FactoryConfig, type Repository } from "../software-factory/config";
import { approvedPatch, createCodeTask, readCodeTask } from "../software-factory/service";
import { git, inspectBinding, openWorkspace, makeTestSnapshot, assertTestSnapshot } from "../software-factory/workspace";
import { saveLocalBinding } from "../../../scripts/factory/local-binding";
import { acceptanceSchema, newIdea, specificationHash, specificationSchema } from "./contracts";
import { developmentRules, starterFiles } from "./template";
import { sourceZip, staticBundle } from "./static-site";

export const appSourcesRoot = () => resolve(".local/app-projects");
export async function owner(db: Database, userId: string, projectId: string) {
  const project = await getProject(db, userId, projectId);
  if (project.role !== "owner" || project.status !== "active") throw new AppError(403, "OWNER_REQUIRED", "需要当前项目负责人的权限。");
  return project;
}
export async function createDelivery(db: Database, userId: string, raw: unknown, config = factoryConfig()) {
  const input = newIdea.parse(raw);
  if (config.mode !== "codex" || !config.cli || !process.env.OPC_WORKBENCH_BINDINGS_FILE) {
    throw new AppError(503, "LOCAL_CODEX_REQUIRED", "请使用 pnpm workbench:start 启动本机工作台，复用专用 Codex 登录。");
  }
  // The deterministic project id makes repeat clicks/retries safe.
  const id = "app-" + hash(userId + "/" + input.requestKey).slice(0, 32);
  const existing = await db.appDelivery.findUnique({ where: { projectId: id } });
  if (existing) { await owner(db, userId, id); if (existing.idea !== input.idea) throw new AppError(409, "REQUEST_CHANGED", "请刷新新建页面后重新提交。"); return { id }; }
  // Reuse project creation's membership and account isolation. Creation and the delivery record are atomic.
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))::text`;
    const previous = await tx.appDelivery.findUnique({ where: { projectId: id } });
    if (previous) {
      if (previous.idea !== input.idea) throw new AppError(409, "REQUEST_CHANGED", "同一次请求的想法已经变化，请刷新新建页面后提交。");
      return { id };
    }
    const workspaceId = "personal-" + userId;
    await tx.workspace.upsert({ where: { id: workspaceId }, create: { id: workspaceId, name: "我的工作区" }, update: {} });
    await tx.workspaceMember.upsert({ where: { workspaceId_userId: { workspaceId, userId } }, create: { workspaceId, userId, role: "owner" }, update: {} });
    await tx.project.create({ data: { id, workspaceId, name: "新应用 · 需求整理中", goal: input.idea, techPreferences: "本地 HTML / CSS / JavaScript · Node.js 24", budgetConstraint: "不新增付费 API；无会员、支付和公网部署" } });
    await tx.projectMember.create({ data: { projectId: id, workspaceId, userId, role: "owner" } });
    await tx.appDelivery.create({ data: { projectId: id, idea: input.idea } });
    await audit(tx, id, userId, "app.idea_created", id, { planner: "local-codex-cli" });
    return { id };
  });
}

export async function deliveryPage(db: Database, userId: string, projectId: string) {
  const project = await getProject(db, userId, projectId);
  const app = await db.appDelivery.findUnique({ where: { projectId } });
  if (!app) throw new AppError(404, "NOT_FOUND", "这个项目还不是从零创建的 Web 应用。");
  const code = app.codeTaskId ? await readCodeTask(db, userId, projectId, app.codeTaskId) : null;
  const worker = await db.workerHeartbeat.count({ where: { status: "ready", lastSeen: { gt: new Date(Date.now() - 45000) } } });
  const previewAlive = app.previewState === "running" && app.previewLease && app.previewLease.getTime() > Date.now() &&
    code?.candidate?.tree === app.previewTree && !code.candidate.supersededAt;
  const previewStopping = app.previewState === "stopping" && app.previewLease && app.previewLease.getTime() > Date.now();
  // Never publish an expired preview URL after restart or candidate change.
  return { project: { id: project.id, name: project.name, canWrite: project.role === "owner" && project.status === "active" },
    app: { ...app, previewUrl: previewAlive ? app.previewUrl : null, previewState: previewAlive ? "running" : app.previewDesired ? "starting" : previewStopping ? "stopping" : app.previewState === "failed" ? "failed" : "stopped" }, code, workerReady: worker > 0 };
}

const mutation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("answer"), revision: z.number().int(), answers: z.string().trim().min(1).max(3000) }).strict(),
  z.object({ action: z.literal("replan"), revision: z.number().int() }).strict(),
  z.object({ action: z.literal("retry"), revision: z.number().int() }).strict(),
  z.object({ action: z.literal("confirm"), revision: z.number().int(), specification: specificationSchema, acceptance: acceptanceSchema, authorized: z.literal(true) }).strict(),
  z.object({ action: z.literal("preview"), revision: z.number().int(), start: z.boolean() }).strict(),
]);
export async function mutateDelivery(db: Database, userId: string, projectId: string, raw: unknown) {
  const input = mutation.parse(raw);
  await owner(db, userId, projectId);
  return db.$transaction(async tx => {
    await requireProjectWrite(tx, userId, projectId);
    await tx.$queryRaw`SELECT "projectId" FROM "app_deliveries" WHERE "projectId"=${projectId} FOR UPDATE`;
    const app = await tx.appDelivery.findUnique({ where: { projectId } });
    if (!app || app.revision !== input.revision) throw new AppError(409, "VERSION_CONFLICT", "项目进度已变化，请刷新后再操作。");
    const data: Prisma.AppDeliveryUpdateInput = { revision: { increment: 1 }, errorCode: null };
    if (input.action === "answer" || input.action === "replan") {
      if (!["clarify", "ready", "failed"].includes(app.state) || app.confirmedAt) throw new AppError(409, "SPEC_FROZEN", "已确认的规格不会被重新规划覆盖。");
      Object.assign(data, { state: "planning", planningOwner: null, planningLease: null,
        ...(input.action === "answer" ? { answers: (app.answers + "\n" + input.answers).slice(-6000) } : {}) });
    } else if (input.action === "retry") {
      if (app.state !== "failed" || !app.confirmedAt) throw new AppError(409, "NOT_READY", "当前步骤无需重新准备。");
      Object.assign(data, { state: "creating", planningOwner: null, planningLease: null });
    } else if (input.action === "confirm") {
      if (app.state !== "ready" || app.confirmedAt) throw new AppError(409, "NOT_READY", "先完成必要的需求澄清，再确认开发。");
      const digest = specificationHash(input.specification, input.acceptance);
      const artifact = await tx.artifact.create({ data: { projectId, type: "development_plan", title: input.specification.name + " · 已确认的产品规格与验收" } });
      const document = "用户确认的产品规格\n" + JSON.stringify(input.specification, null, 2) + "\n\n独立业务验收（编码进程无权修改）\n" + JSON.stringify(input.acceptance, null, 2);
      const sections = Array.from({ length: Math.ceil(document.length / 3700) }, (_, i) => ({ heading: "已确认的规格和验收 · " + (i + 1), body: document.slice(i * 3700, (i + 1) * 3700) }));
      const content = artifactContentSchema.parse({ sections, sources: [], facts: [], assumptions: [], open_questions: [], risks: [] });
      // mode=live records a real local Codex planning call; editedById records user confirmation/edits.
      const version = await tx.artifactVersion.create({ data: { projectId, artifactId: artifact.id, version: 1, mode: "live", content, summary: "用户确认 · 本机 Codex 规划 · 不使用付费规划 API", editedById: userId } });
      // A real human checkpoint, not invented executions of the six planning agents.
      if (!await tx.agent.findUnique({ where: { id: "product_manager" } })) await registerAgents(tx);
      const checkpoint = await tx.workflowRun.create({ data: { projectId, title: "用户确认应用规格", status: "completed", mode: "live", provider: "codex-cli", model: "local-cli-planner", plan: { kind: "manual_specification_confirmation", nodes: [] } } });
      const confirmationTask = await tx.task.create({ data: { projectId, workflowId: checkpoint.id, agentId: "product_manager", key: "app_confirmation", title: "用户确认产品规格和独立验收", instruction: "此节点记录用户确认，不代表 Agent 执行或编码完成。", status: "completed", requiresApproval: true } });
      await tx.taskOutput.create({ data: { projectId, taskId: confirmationTask.id, revision: 1, type: "development_plan", artifactVersionId: version.id } });
      const approval = await tx.approval.create({ data: { projectId, taskId: confirmationTask.id, revision: 1, status: "approved", decidedById: userId, decidedAt: new Date(), feedback: "用户在应用交付页面确认规格与独立业务验收标准" } });
      await tx.approvalItem.create({ data: { projectId, approvalId: approval.id, artifactVersionId: version.id } });
      await tx.projectMemory.create({ data: { projectId, type: "approved_decision", status: "active", content: "已确认产品规格 " + digest + "\n" + input.specification.summary,
        source: { kind: "user_confirmation", artifactVersionId: version.id, userId, specificationHash: digest }, approvalId: approval.id, mode: "live" } });
      await tx.project.update({ where: { id: projectId }, data: { name: input.specification.name } });
      Object.assign(data, { state: "creating", specification: input.specification, acceptance: input.acceptance,
        specificationHash: digest, planVersionId: version.id, confirmedById: userId, confirmedAt: new Date() });
      await audit(tx, projectId, userId, "app.specification_confirmed", version.id, { specificationHash: digest });
    } else {
      if (!app.codeTaskId) throw new AppError(409, "NO_CANDIDATE", "完成第一次开发后才能启动预览。");
      if (input.start && app.previewState === "stopping" && app.previewLease && app.previewLease > new Date()) {
        throw new AppError(409, "PREVIEW_STOPPING", "预览正在停止，请稍候再启动。");
      }
      Object.assign(data, { previewDesired: input.start, previewState: input.start ? "starting" : "stopping", previewUrl: null });
    }
    return tx.appDelivery.update({ where: { projectId }, data });
  });
}

export async function ensureNewRepository(projectId: string): Promise<Repository> {
  const root = appSourcesRoot();
  await mkdir(root, { recursive: true });
  if (relative(root, await realpath(root))) throw new AppError(422, "APP_DIRECTORY_LINK", "应用保存目录不能是链接。");
  const directory = join(root, projectId);
  await mkdir(directory, { recursive: true });
  if (relative(directory, await realpath(directory))) throw new AppError(422, "APP_DIRECTORY_LINK", "应用项目目录不能是链接。");
  // File writes never overwrite an existing source. A partially-created repository can be retried.
  for (const [name, content] of Object.entries(starterFiles)) {
    const file = join(directory, name);
    await mkdir(dirname(file), { recursive: true });
    if (relative(dirname(file), await realpath(dirname(file)))) throw new AppError(422, "APP_DIRECTORY_LINK", "应用的子目录不能是链接。");
    const stat = await lstat(file).catch(() => null);
    if (stat) {
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || await readFile(file, "utf8") !== content) throw new AppError(409, "APP_SOURCE_CHANGED", "初始应用目录已经被修改，请保留文件并检查后重试。");
    } else await writeFile(file, content, { flag: "wx" });
  }
  const gitDirectory = await lstat(join(directory, ".git")).catch(() => null);
  if (gitDirectory && (!gitDirectory.isDirectory() || gitDirectory.isSymbolicLink())) throw new AppError(409, "APP_SOURCE_CHANGED", "初始仓库的 Git 目录不安全。");
  if (gitDirectory) await inspectBinding({ id: "web-app", projectId, path: directory, name: "本地 Web 应用", testEntry: "test/smoke.test.mjs" }, factoryConfig().root);
  else await git(["-C", directory, "init", "--quiet", "--template=", "--object-format=sha1"]);
  const head = await git(["-C", directory, "rev-parse", "--verify", "HEAD"]).then(b => b.toString().trim(), () => null);
  if (!head) {
    await git(["-C", directory, "add", "--", ...Object.keys(starterFiles)]);
    await git(["-C", directory, "-c", "user.name=OPC Pilot", "-c", "user.email=local@opc.invalid", "commit", "--quiet", "-m", "Create authorized local Web app"]);
  }
  return { id: "web-app", projectId, path: directory, name: "本地 Web 应用", testEntry: "test/smoke.test.mjs" };
}

export async function launchDelivery(db: Database, projectId: string) {
  const app = await db.appDelivery.findUniqueOrThrow({ where: { projectId } });
  if (!app.confirmedById || !app.planVersionId || !app.specificationHash || !["creating", "creating_running"].includes(app.state)) return;
  await owner(db, app.confirmedById, projectId);
  const repo = await ensureNewRepository(projectId);
  const bindings = process.env.OPC_WORKBENCH_BINDINGS_FILE;
  if (!bindings) throw new AppError(503, "LOCAL_CODEX_REQUIRED", "请通过本机工作台启动开发。");
  await saveLocalBinding(bindings, { ownerId: app.confirmedById, repository: repo });
  const config = factoryConfig();
  const snapshot = await inspectBinding(repo, config.root);
  const task = await createCodeTask(db, app.confirmedById, projectId, { repositoryId: repo.id, baseCommit: snapshot.commit,
    planVersionId: app.planVersionId, requestKey: appRequestKey(projectId), title: "开发 " + specificationSchema.parse(app.specification).name,
    instruction: developmentRules, withMemory: false, authorized: true }, config);
  await db.appDelivery.update({ where: { projectId }, data: { state: "developing", repositoryId: repo.id, codeTaskId: task.id, planningOwner: null, planningLease: null, revision: { increment: 1 } } });
}
function appRequestKey(projectId: string) {
  const h = hash("app-code/" + projectId); return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;
}

export async function deliverySnapshot(db: Database, projectId: string, config = factoryConfig()) {
  const app = await db.appDelivery.findUniqueOrThrow({ where: { projectId } });
  const task = app.codeTaskId && await db.codeTask.findFirst({ where: { id: app.codeTaskId, projectId } });
  const candidate = task && await db.codeCandidate.findFirst({ where: { taskId: task.id, projectId, version: task.candidateVersion, supersededAt: null } });
  if (!task || !candidate || !candidate.testReport) throw new AppError(409, "NO_CANDIDATE", "应用还没有完成测试的候选版本。");
  const workspace = await openWorkspace(config.root, task.id, false);
  const snapshot = await makeTestSnapshot(workspace, candidate.tree, "preview-" + randomUUID(), "test/smoke.test.mjs");
  const files = await staticBundle(snapshot);
  await assertTestSnapshot(workspace, snapshot, candidate.tree);
  return { app, task, candidate, snapshot, files };
}

export async function downloadDelivery(db: Database, userId: string, projectId: string) {
  await owner(db, userId, projectId);
  const { app, task, candidate, files } = await deliverySnapshot(db, projectId);
  await approvedPatch(db, userId, projectId, task.id, candidate.id);
  files.set("OPC-DELIVERY.json", Buffer.from(JSON.stringify({ candidateVersion: candidate.version, tree: candidate.tree, baseCommit: task.baseCommit,
    specificationHash: app.specificationHash, testHash: candidate.testHash, specification: app.specification, acceptance: app.acceptance,
    instruction: "node server.mjs，然后打开 http://127.0.0.1:4173；Ctrl+C 停止。无需安装依赖。" }, null, 2)));
  const archive = sourceZip(files);
  // Recheck after reading files so concurrent revision cannot export a revoked approval.
  await approvedPatch(db, userId, projectId, task.id, candidate.id);
  return { archive, version: candidate.version };
}
