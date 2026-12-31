import { artifactContentSchema, artifactLabels } from "../agents/contracts";
import type { getArtifact } from "./service";

export function markdownExport({ item, version }: Awaited<ReturnType<typeof getArtifact>>) {
  // Escape raw HTML, including model/user supplied text in a Markdown previewer.
  const plain = (text: string) => text.replace(/[&<>]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[character]!);
  const single = (text: string) => plain(text.replace(/[\r\n]+/g, " "));
  const content = artifactContentSchema.safeParse(version.content);
  const lines = [
    "# " + single(item.title), "",
    "- 类型：" + artifactLabels[item.type],
    "- 版本：v" + version.version + "（" + version.id + "）",
    "- 模式：" + (version.mode === "mock" ? "演示生成 / 演示来源" : version.editor ? "人工编写" : "真实模型"),
    "- 作者：" + single(version.editor?.name ?? version.run?.task.agent.name ?? "历史记录"),
    "- 创建时间：" + version.createdAt.toISOString(),
    ...version.approvalItems.map(({ approval }) => "- 审批：" + approval.status + " · 修订 " + approval.revision + (approval.decidedAt ? " · " + approval.decidedAt.toISOString() : "")),
    "", plain(version.summary), "",
  ];
  if (!content.success) return [...lines, "## 历史正文", "", plain(JSON.stringify(version.content, null, 2))].join("\n");
  for (const { heading, body } of content.data.sections) lines.push("## " + single(heading), "", plain(body), "");
  if (content.data.sources.length) lines.push("## 来源", "", ...content.data.sources.map(({ label, id }) => "- " + single(label) + "（" + id + "）"), "");
  if (content.data.facts.length) lines.push("## 引用事实", "", ...content.data.facts.map(({ claim, source_id }) => "- " + single(claim) + "（" + source_id + "）"), "");
  for (const [label, entries] of [["假设", content.data.assumptions], ["待澄清", content.data.open_questions], ["风险", content.data.risks]] as const) {
    if (entries.length) lines.push("## " + label, "", ...entries.map((entry) => "- " + single(entry)), "");
  }
  return lines.join("\n");
}
