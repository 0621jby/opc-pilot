import { z } from "zod";
import type { Database } from "../../lib/database";
import type { Prisma } from "../../generated/prisma/client";
import { AppError } from "../../lib/errors";
import { artifactContentSchema, artifactTypeSchema, sectionSchema } from "../agents/contracts";
import { requiredSections } from "../agents/registry";
import { getProject, readableProjects } from "../projects/service";
import { requestReview } from "../approvals/service";
import { audit, invalidateOutputs, requireProjectWrite, syncWorkflow } from "../workflows/state";
import { retireTaskReview } from "../workflows/service";

const text = z.object({ summary: z.string().trim().min(1).max(1200), sections: z.array(sectionSchema).min(1).max(8) }).strict()
  .refine(({ sections }) => sections.every(({ heading, body }) => heading.trim() && body.trim()) &&
    new Set(sections.map(({ heading }) => heading)).size === sections.length, { message: "章节标题须非空且唯一，正文不能为空。" });
const newDocument = z.object({ title: z.string().trim().min(1).max(160), type: artifactTypeSchema, document: text }).strict();
const editDocument = z.object({ baseVersionId: z.string().min(1).max(128), document: text }).strict();
const copyDocument = z.object({ versionId: z.string().min(1).max(128) }).strict();

const blankContent = { sources: [], facts: [], assumptions: [], open_questions: [], risks: [] };

export async function listArtifacts(db: Database, userId: string, projectId: string) {
  await getProject(db, userId, projectId);
  return db.artifact.findMany({
    where: { projectId, project: readableProjects(userId) }, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: 100,
    include: { versions: { orderBy: { version: "desc" }, take: 1, select: { id: true, version: true, mode: true, summary: true,
      approvalItems: { select: { approval: { select: { status: true, revision: true, task: { select: { revision: true, inputsValid: true } } } } } },
      outputs: { select: { revision: true, task: { select: { revision: true, inputsValid: true } } } },
    } } },
  });
}

export async function getArtifact(db: Database, userId: string, projectId: string, artifactId: string, versionNumber?: number) {
  const item = await db.artifact.findFirst({
    where: { id: artifactId, projectId, project: readableProjects(userId) },
    include: { versions: { orderBy: { version: "desc" }, take: 100, select: { id: true, version: true, mode: true, createdAt: true } } },
  });
  if (!item) throw new AppError(404, "NOT_FOUND", "找不到此成果。");
  const version = await db.artifactVersion.findFirst({
    where: { artifactId, projectId, ...(versionNumber ? { version: versionNumber } : {}), artifact: { project: readableProjects(userId) } },
    orderBy: { version: "desc" },
    include: {
      editor: { select: { name: true } },
      run: { select: { id: true, provider: true, attempt: true, prompt: { select: { version: true } }, task: { select: { title: true, agent: { select: { name: true } }, workflowId: true } } } },
      outputs: { orderBy: { revision: "desc" }, select: { revision: true, task: { select: { id: true, key: true, workflowId: true, revision: true, inputsValid: true, status: true } } } },
      approvalItems: { orderBy: { createdAt: "desc" }, select: { approval: { select: { id: true, status: true, revision: true, decidedAt: true, decidedBy: { select: { name: true } } } } } },
    },
  });
  if (!version) throw new AppError(404, "NOT_FOUND", "找不到此成果版本。");
  return { item, version };
}

export async function createArtifact(db: Database, userId: string, projectId: string, raw: unknown) {
  const input = newDocument.parse(raw);
  return db.$transaction(async (tx) => {
    await requireProjectWrite(tx, userId, projectId);
    const item = await tx.artifact.create({ data: {
      projectId, title: input.title, type: input.type,
      versions: { create: { version: 1, mode: "live", editedById: userId, summary: input.document.summary, content: { ...blankContent, sections: input.document.sections } } },
    } });
    await audit(tx, projectId, userId, "artifact.created", item.id);
    return item;
  });
}

export async function copyArtifact(db: Database, userId: string, projectId: string, artifactId: string, raw: unknown) {
  const { versionId } = copyDocument.parse(raw);
  return db.$transaction(async (tx) => {
    await requireProjectWrite(tx, userId, projectId);
    const original = await tx.artifactVersion.findFirst({ where: { id: versionId, artifactId, projectId }, include: { artifact: true } });
    if (!original) throw new AppError(404, "NOT_FOUND", "找不到此成果版本。");
    const parsed = artifactContentSchema.safeParse(original.content);
    const content = parsed.success ? parsed.data : { ...blankContent, sections: [{ heading: "早期版本", body: JSON.stringify(original.content).slice(0, 4000) }] };
    const copied = await tx.artifact.create({ data: {
      projectId, type: original.artifact.type, title: ("副本 · " + original.artifact.title).slice(0, 160),
      versions: { create: {
        version: 1, mode: original.mode, editedById: userId,
        summary: original.summary, content: { ...content, sources: [{ id: original.id, label: "复制自 " + original.artifact.title + " · v" + original.version }, ...content.sources.slice(0, 23)] },
      } },
    } });
    await audit(tx, projectId, userId, "artifact.copied", copied.id, { sourceVersionId: original.id });
    return copied;
  });
}

export async function editArtifact(db: Database, userId: string, projectId: string, artifactId: string, raw: unknown) {
  const { baseVersionId, document } = editDocument.parse(raw);
  return db.$transaction(async (tx) => {
    await requireProjectWrite(tx, userId, projectId);
    const latest = await tx.artifactVersion.findFirst({
      where: { artifactId, projectId }, orderBy: { version: "desc" },
      include: { artifact: true, outputs: { orderBy: { revision: "desc" },
        include: { task: { include: { workflow: true } } }, take: 1,
      } },
    });
    if (!latest) throw new AppError(404, "NOT_FOUND", "找不到此成果。");
    if (latest.id !== baseVersionId) throw new AppError(409, "VERSION_CONFLICT", "成果已更新，请打开最新版本。");
    const linked = latest.outputs[0];
    if (linked) {
      const { task } = linked;
      if (task.key === "plan") throw new AppError(409, "PLAN_IMMUTABLE", "已执行的任务计划可以复制供编辑。");
      if (linked.revision !== task.revision || !task.inputsValid || task.workflow.status === "cancelled" ||
          !["waiting_approval", "rejected", "completed"].includes(task.status)) {
        throw new AppError(409, "TASK_IN_PROGRESS", "此版本已过时或任务正在执行，请完成当前任务后编辑。");
      }
      if (!requiredSections[latest.artifact.type].every((heading) => document.sections.some((section) => section.heading === heading))) {
        throw new AppError(400, "REQUIRED_SECTIONS", "请保留岗位规定的章节标题。");
      }
    }
    const parsed = artifactContentSchema.safeParse(latest.content);
    const content = parsed.success ? parsed.data : blankContent;
    const version = await tx.artifactVersion.create({ data: {
      projectId, artifactId, version: latest.version + 1, mode: latest.mode, editedById: userId,
      summary: document.summary, content: { ...content, sections: document.sections },
    } });
    await tx.artifact.update({ where: { id: artifactId }, data: { updatedAt: new Date() } });
    if (linked) await reviseTaskOutputs(tx, linked.task, latest.id, version.id);
    await audit(tx, projectId, userId, "artifact.edited", artifactId, { from: latest.id, to: version.id });
    return version;
  }, { timeout: 15000 });
}

async function reviseTaskOutputs(tx: Prisma.TransactionClient, task: {
  id: string; projectId: string; revision: number; workflowId: string; requiresApproval: boolean;
}, oldVersionId: string, newVersionId: string) {
  const where = { taskId: task.id, revision: task.revision };
  const [outputs, inputs, memories] = await Promise.all([
    tx.taskOutput.findMany({ where }), tx.taskInput.findMany({ where }), tx.taskMemoryInput.findMany({ where }),
  ]);
  const revision = task.revision + 1;
  await retireTaskReview(tx, task.id);
  await invalidateOutputs(tx, [task.id], new Set([task.id]));
  await tx.task.update({ where: { id: task.id }, data: { revision, status: task.requiresApproval ? "waiting_approval" : "completed", errorCode: null } });
  const replacement = outputs.map((row) => ({ ...row, revision, artifactVersionId: row.artifactVersionId === oldVersionId ? newVersionId : row.artifactVersionId }));
  await tx.taskOutput.createMany({ data: replacement });
  if (inputs.length) await tx.taskInput.createMany({ data: inputs.map((row) => ({ ...row, revision, createdAt: new Date() })) });
  if (memories.length) await tx.taskMemoryInput.createMany({ data: memories.map((row) => ({ ...row, revision })) });
  if (task.requiresApproval) await requestReview(tx, task.id, task.projectId, revision, replacement.map(({ artifactVersionId }) => artifactVersionId));
  await syncWorkflow(tx, task.workflowId);
}
