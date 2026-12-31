import type { Prisma } from "../../generated/prisma/client";

function termsFor(query: string) {
  const segmenter = new Intl.Segmenter("zh-CN", { granularity: "word" });
  const matches = [...segmenter.segment(query.slice(0, 1000))]
    .filter(({ isWordLike, segment }) => isWordLike && segment.length > 1)
    .map(({ segment }) => segment.toLocaleLowerCase());
  return [...new Set(matches)].sort((a, b) => b.length - a.length).slice(0, 10);
}

export async function searchKnowledge(tx: Prisma.TransactionClient, projectId: string, query: string, limit = 6) {
  const terms = termsFor(query);
  if (!terms.length) return [];
  const rows = await tx.knowledgeChunk.findMany({
    where: {
      projectId, document: { status: "ready" },
      OR: terms.map((term) => ({ content: { contains: term.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" } })),
    },
    select: { id: true, ordinal: true, source: true, content: true, document: { select: { id: true, filename: true } } },
    orderBy: [{ documentId: "asc" }, { ordinal: "asc" }],
    take: 100,
  });
  return rows.map((row) => {
    const text = row.content.toLocaleLowerCase();
    const score = terms.reduce((sum, term) => sum + (text.includes(term) ? term.length : 0), 0);
    return { ...row, score };
  }).sort((a, b) => b.score - a.score).slice(0, limit);
}

export function knowledgeLocation(ordinal: number, source: Prisma.JsonValue) {
  if (source && typeof source === "object" && !Array.isArray(source) && typeof source.page === "number") {
    return "第 " + source.page + " 页 · 片段 " + ordinal;
  }
  return "片段 " + ordinal;
}
