import { z } from "zod";
import type { Database } from "../../lib/database";
import { AppError } from "../../lib/errors";
import { getProject, readableProjects } from "../projects/service";
import { audit, invalidateMemoryReaders, requireProjectWrite } from "../workflows/state";
import { memoryTypes } from "./types";

const attributes = z.object({ type: z.enum(memoryTypes), content: z.string().trim().min(1).max(4000), confidence: z.number().min(0).max(1).nullable().default(null) }).strict();
const changeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("edit"), version: z.number().int().positive(), data: attributes, reason: z.string().trim().min(1).max(500) }).strict(),
  z.object({ action: z.literal("delete"), version: z.number().int().positive() }).strict(),
]);

export async function listMemories(db: Database, userId: string, projectId: string) {
  await getProject(db, userId, projectId);
  return db.projectMemory.findMany({
    where: { projectId, project: readableProjects(userId) }, orderBy: [{ status: "asc" }, { updatedAt: "desc" }], take: 150,
    include: { revisions: { orderBy: { version: "desc" }, take: 15 } },
  });
}

export async function createMemory(db: Database, userId: string, projectId: string, input: unknown) {
  const entry = attributes.parse(input);
  return db.$transaction(async (tx) => {
    await requireProjectWrite(tx, userId, projectId);
    if ((await tx.projectMemory.count({ where: { projectId, status: "active", approvalId: null } })) >= 100) {
      throw new AppError(409, "MEMORY_LIMIT", "请移除不再使用的项目记忆后再添加。");
    }
    const memory = await tx.projectMemory.create({ data: { ...entry, projectId, status: "active",
      source: { kind: "manual", actorId: userId },
      revisions: { create: { version: 1, content: entry.content, reason: "手动创建" } },
    } });
    await audit(tx, projectId, userId, "memory.created", memory.id, { type: memory.type });
    return memory;
  });
}

export async function changeMemory(db: Database, userId: string, projectId: string, memoryId: string, input: unknown) {
  const change = changeSchema.parse(input);
  return db.$transaction(async (tx) => {
    await requireProjectWrite(tx, userId, projectId);
    const memory = await tx.projectMemory.findFirst({ where: { id: memoryId, projectId, status: { in: ["active", "proposed"] } } });
    if (!memory) throw new AppError(404, "NOT_FOUND", "找不到可操作的记忆。");
    if (memory.version !== change.version) throw new AppError(409, "VERSION_CONFLICT", "记忆已变化，请刷新后再操作。");
    if (change.action === "edit" && memory.type === "approved_decision") {
      throw new AppError(409, "DECISION_IMMUTABLE", "请通过成果的新版本和审批更新正式决策。");
    }
    const version = memory.version + 1;
    const saved = await tx.projectMemory.update({
      where: { id: memory.id },
      data: { version, ...(change.action === "edit" ? change.data : { status: "deleted" }),
        revisions: { create: { version, content: change.action === "edit" ? change.data.content : memory.content, reason: change.action === "edit" ? change.reason : "从项目记忆移除" } },
      },
    });
    await invalidateMemoryReaders(tx, [memory.id]);
    await audit(tx, projectId, userId, "memory." + change.action, memory.id, { version });
    return saved;
  }, { timeout: 15000 });
}
