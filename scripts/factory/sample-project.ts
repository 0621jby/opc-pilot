import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { Database } from "../../src/lib/database";
import { AppError } from "../../src/lib/errors";
import { artifactContentSchema } from "../../src/modules/agents/contracts";
import { definitions, promptId, registerAgents } from "../../src/modules/agents/registry";
import { hash, type Repository } from "../../src/modules/software-factory/config";
import { sampleProjectName, sampleRepositoryId, sampleTask } from "../../src/modules/software-factory/sample";
import { git } from "../../src/modules/software-factory/workspace";

export async function createSampleProject(db: Database, userId: string) {
  const projectId = "sample-" + hash(userId).slice(0, 24);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${projectId}, 0))::text`;
    const existing = await tx.project.findUnique({ where: { id: projectId }, include: { members: { where: { userId, role: "owner" } } } });
    if (existing) {
      if (existing.status !== "active" || !existing.isDemo || !existing.members.length) {
        throw new AppError(409, "SAMPLE_UNAVAILABLE", "样例项目已归档或不可用。请从项目列表确认它的状态。");
      }
      return projectId;
    }

    if (!await tx.user.findUnique({ where: { id: userId }, select: { id: true } })) {
      throw new AppError(404, "SAMPLE_ACCOUNT", "找不到此账号。请登录本地工作台并复制页面给出的命令。");
    }
    const workspaceId = "personal-" + userId;
    await tx.workspace.upsert({ where: { id: workspaceId }, create: { id: workspaceId, name: "我的工作区" }, update: {} });
    await tx.workspaceMember.upsert({
      where: { workspaceId_userId: { workspaceId, userId } }, create: { workspaceId, userId, role: "owner" }, update: {},
    });
    await tx.project.create({ data: {
      id: projectId, workspaceId, name: sampleProjectName, isDemo: true,
      goal: "为本地订单计算器增加优惠功能，体验开发、测试、审查和补丁交付。",
      description: "这是一个只使用 Node 自带测试工具的小项目。样例开发计划和架构审批已经准备好。",
    } });
    await tx.projectMember.create({ data: { projectId, workspaceId, userId, role: "owner" } });
    if (await tx.agentPromptVersion.count({ where: { id: { in: [promptId("architecture"), promptId("development")] } } }) !== 2) {
      await registerAgents(tx);
    }

    const workflow = await tx.workflowRun.create({ data: { projectId, title: "预置样例开发计划", status: "completed", mode: "mock",
      plan: { kind: "venture", nodes: [] } } });
    const architecture = await tx.task.create({ data: { projectId, workflowId: workflow.id, key: "architecture",
      agentId: definitions.architecture.agentId, promptVersionId: promptId("architecture"), status: "completed", requiresApproval: true,
      title: "确认样例架构", instruction: "使用无依赖的 Node 模块与本地测试。" } });
    const development = await tx.task.create({ data: { projectId, workflowId: workflow.id, key: "development",
      agentId: definitions.development.agentId, promptVersionId: promptId("development"), status: "completed", requiresApproval: false,
      title: "准备样例开发计划", instruction: sampleTask.instruction } });
    await tx.taskDependency.create({ data: { projectId, workflowId: workflow.id, taskId: development.id, dependsOnId: architecture.id } });

    const artifacts = [
      { type: "architecture" as const, taskId: architecture.id, title: "订单金额计算 · 架构", body: "订单金额用整数分计算。模块保持无外部依赖，测试使用 Node 自带的测试工具。" },
      { type: "development_plan" as const, taskId: development.id, title: "订单优惠 · 开发计划", body: sampleTask.instruction },
    ];
    const versions = [];
    for (const { type, taskId, title, body } of artifacts) {
      const artifact = await tx.artifact.create({ data: { projectId, type, title } });
      const content = artifactContentSchema.parse({ sections: [{ heading: "预置样例", body }], sources: [], facts: [], assumptions: [], open_questions: [], risks: [] });
      const version = await tx.artifactVersion.create({ data: { projectId, artifactId: artifact.id, version: 1, mode: "mock", content,
        summary: body, editedById: userId } });
      await tx.taskOutput.create({ data: { projectId, taskId, revision: 1, type, artifactVersionId: version.id } });
      versions.push(version.id);
    }
    const approval = await tx.approval.create({ data: { projectId, taskId: architecture.id, revision: 1, status: "approved",
      decidedById: userId, decidedAt: new Date(), feedback: "选择本机样例时随项目导入的架构审批" } });
    await tx.approvalItem.create({ data: { projectId, approvalId: approval.id, artifactVersionId: versions[0]! } });
    await tx.taskInput.create({ data: { projectId, taskId: development.id, revision: 1, artifactVersionId: versions[0]! } });
    await tx.activityLog.create({ data: { projectId, actorId: userId, action: "project.created", entityId: projectId,
      requestId: randomUUID(), metadata: { sample: true } } });
    return projectId;
  }, { timeout: 15000 });
}

export async function copySampleRepository(projectId: string, destination: string): Promise<Repository> {
  await mkdir(destination, { recursive: true });
  const path = await mkdtemp(join(destination, "order-"));
  const files = ["README.md", "package.json", "src/order-total.mjs", "test/order-total.test.mjs"];
  for (const file of files) {
    const target = join(path, file);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(resolve("examples", "order-discounts", file), target);
  }
  await git(["-C", path, "init", "--quiet", "--template=", "--object-format=sha1"]);
  await git(["-C", path, "add", "--", ...files]);
  await git(["-C", path, "-c", "user.name=OPC Sample", "-c", "user.email=sample@opc.invalid", "commit", "--quiet", "-m", "Start order discounts example"]);
  return { id: sampleRepositoryId, projectId, path, name: "订单优惠助手 · 本地样例", testEntry: "test/order-total.test.mjs" };
}
