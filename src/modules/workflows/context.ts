import type { Prisma, Project, Task, WorkflowRun } from "../../generated/prisma/client";
import { artifactContentSchema, agentInputSchema, taskKeySchema, type ContextSource } from "../agents/contracts";
import { knowledgeLocation, searchKnowledge } from "../knowledge/search";
import { inputBytesLimit } from "../../providers/types";

function excerpt(content: Prisma.JsonValue, limit: number) {
  const parsed = artifactContentSchema.safeParse(content);
  if (!parsed.success) return JSON.stringify(content).slice(0, limit);
  const sections = parsed.data.sections;
  const perSection = Math.floor(limit / sections.length) - 30;
  return sections.map(({ heading, body }) => heading + "：" + body.slice(0, Math.max(perSection, 160))).join("\n").slice(0, limit);
}

export async function collectContext(tx: Prisma.TransactionClient, project: Project, workflow: WorkflowRun, task: Task) {
  const input = {
    taskId: task.id,
    key: taskKeySchema.parse(task.key),
    agentId: task.agentId,
    projectName: project.name,
    goal: project.goal,
    instruction: task.instruction,
    feedback: task.feedback ?? "",
    sources: [] as ContextSource[],
  };
  // Cap bytes for multilingual input as well as output tokens at the provider.
  // Retain the full project goal and the most relevant sources that fit.
  let used = Buffer.byteLength(JSON.stringify(input));
  function push(source: ContextSource) {
    const bytes = Buffer.byteLength(JSON.stringify(source)) + 1;
    if (input.sources.length === 30 || used + bytes > inputBytesLimit - 2048) return false;
    input.sources.push(source);
    used += bytes;
    return true;
  }
  push({ id: "brief", label: "项目简报 · v" + project.version, excerpt: [
    ["项目名称", project.name], ["项目目标", project.goal], ["描述", project.description],
    ["目标用户", project.targetUsers], ["技术偏好", project.techPreferences],
    ["预算", project.budgetConstraint], ["期限", project.timeConstraint],
  ].map(([name, value]) => name + "：" + (value || "未填写").slice(0, 700)).join("\n") });

  const parents = new Set<string>();
  const edges = await tx.taskDependency.findMany({ where: { workflowId: workflow.id }, select: { taskId: true, dependsOnId: true } });
  function addParents(id: string) {
    for (const edge of edges) {
      if (edge.taskId !== id || parents.has(edge.dependsOnId)) continue;
      parents.add(edge.dependsOnId);
      addParents(edge.dependsOnId);
    }
  }
  addParents(task.id);
  const outputs = await tx.taskOutput.findMany({
    where: { projectId: project.id, taskId: { in: [...parents] }, task: { status: "completed", inputsValid: true } },
    select: { revision: true, task: { select: { revision: true } }, version: { select: { id: true, version: true, content: true, summary: true, artifact: { select: { title: true } } } } },
    orderBy: [{ taskId: "asc" }, { type: "asc" }],
  });
  const currentOutputs = outputs.filter((output) => output.revision === output.task.revision);
  const outputLimit = Math.min(1600, Math.floor(Math.max(6000, (inputBytesLimit - used - 4500) / 3) / Math.max(1, currentOutputs.length)) - 100);
  for (const { version } of currentOutputs) {
    const item = { id: version.id, label: version.artifact.title + " · v" + version.version, excerpt: excerpt(version.content, outputLimit) };
    if (push(item)) {
      await tx.taskInput.upsert({
        where: { taskId_revision_artifactVersionId: { taskId: task.id, revision: task.revision, artifactVersionId: version.id } },
        create: { taskId: task.id, revision: task.revision, projectId: project.id, artifactVersionId: version.id }, update: {},
      });
    }
  }

  const memories = await tx.projectMemory.findMany({
    where: { projectId: project.id, status: "active",
      ...(workflow.mode === "live" ? { OR: [{ type: { not: "approved_decision" } }, { mode: "live" }] } : {}) },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }], take: 12,
    select: { id: true, type: true, content: true, version: true, mode: true },
  });
  for (const memory of memories) {
    const label = (memory.mode === "mock" ? "演示 · " : "") + "项目记忆 " + memory.type + " · v" + memory.version;
    if (!push({ id: memory.id, label, excerpt: memory.content.slice(0, 550) })) break;
    await tx.taskMemoryInput.upsert({
      where: { taskId_revision_memoryId: { taskId: task.id, revision: task.revision, memoryId: memory.id } },
      create: { taskId: task.id, projectId: project.id, revision: task.revision, memoryId: memory.id, memoryVersion: memory.version }, update: {},
    });
  }

  const documents = await searchKnowledge(tx, project.id, project.name + " " + task.instruction + " " + project.goal);
  for (const item of documents) {
    if (!push({ id: item.id, label: item.document.filename + " · " + knowledgeLocation(item.ordinal, item.source), excerpt: item.content.slice(0, 700) })) break;
  }
  return agentInputSchema.parse(input);
}
