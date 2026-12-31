import { createHash, randomUUID } from "node:crypto";
import type { Database } from "../../lib/database";
import { AppError } from "../../lib/errors";
import { getProject, readableProjects } from "../projects/service";
import { audit, requireProjectWrite } from "../workflows/state";
import { parseKnowledge } from "./parse";
import { searchKnowledge, knowledgeLocation } from "./search";

export async function browseKnowledge(db: Database, userId: string, projectId: string, query = "") {
  await getProject(db, userId, projectId);
  return db.$transaction(async (tx) => {
    const scoped = await tx.project.findFirst({ where: { id: projectId, ...readableProjects(userId) }, select: { id: true } });
    if (!scoped) throw new AppError(404, "NOT_FOUND", "找不到此项目。");
    const documents = await tx.knowledgeDocument.findMany({
      where: { projectId, status: "ready" }, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: 40,
      select: { id: true, filename: true, byteSize: true, contentType: true, createdAt: true, _count: { select: { chunks: true } } },
    });
    const matches = query ? (await searchKnowledge(tx, projectId, query, 12)).map((row) => ({ ...row, location: knowledgeLocation(row.ordinal, row.source) })) : [];
    return { documents, matches };
  }, { isolationLevel: "RepeatableRead" });
}

export async function addKnowledge(db: Database, userId: string, projectId: string, filename: string, bytes: Uint8Array) {
  const project = await getProject(db, userId, projectId);
  if (project.status !== "active" || project.role === "viewer") throw new AppError(403, "FORBIDDEN", "当前没有添加资料的权限。");
  const digest = createHash("sha256").update(bytes).digest("hex");
  const parsed = await parseKnowledge(filename, bytes);
  return db.$transaction(async (tx) => {
    await requireProjectWrite(tx, userId, projectId);
    const existing = await tx.knowledgeDocument.findUnique({ where: { projectId_digest: { projectId, digest } }, select: { id: true, status: true } });
    if (existing?.status === "ready") return { id: existing.id, duplicate: true };
    const count = await tx.knowledgeDocument.count({ where: { projectId, status: "ready" } });
    if (count >= 40) throw new AppError(409, "DOCUMENT_LIMIT", "项目最多保留 40 份资料，请先移除不再使用的文件。");
    if (existing) {
      await tx.knowledgeDocument.update({ where: { id: existing.id }, data: { status: "ready" } });
      await audit(tx, projectId, userId, "knowledge.restored", existing.id);
      return { id: existing.id, duplicate: false };
    }
    const document = await tx.knowledgeDocument.create({ data: {
      projectId, filename, contentType: parsed.contentType, storageKey: randomUUID(),
      byteSize: bytes.length, digest, status: "ready",
      chunks: { createMany: { data: parsed.chunks.map((chunk, index) => ({ ...chunk, ordinal: index + 1 })) } },
    }, select: { id: true } });
    await audit(tx, projectId, userId, "knowledge.uploaded", document.id, { chunks: parsed.chunks.length });
    return { id: document.id, duplicate: false };
  }, { timeout: 15000 });
}

export async function removeKnowledge(db: Database, userId: string, projectId: string, id: string) {
  return db.$transaction(async (tx) => {
    await requireProjectWrite(tx, userId, projectId);
    const result = await tx.knowledgeDocument.updateMany({ where: { id, projectId, status: "ready" }, data: { status: "deleted" } });
    if (!result.count) throw new AppError(404, "NOT_FOUND", "找不到此资料。");
    await audit(tx, projectId, userId, "knowledge.removed", id);
    return { removed: true };
  });
}
