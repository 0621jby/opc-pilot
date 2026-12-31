import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Download } from "lucide-react";
import { getDatabase } from "@/lib/db.server";
import { formatDate } from "@/lib/format";
import { AppError } from "@/lib/errors";
import { requirePageUser } from "@/modules/auth/session.server";
import { getProject } from "@/modules/projects/service";
import { getArtifact } from "@/modules/artifacts/service";
import { artifactContentSchema, artifactLabels } from "@/modules/agents/contracts";
import { approvalStatusLabels } from "@/modules/workflows/labels";
import { ArtifactCopy, ArtifactEditor } from "@/components/artifact-editor";
import { ProjectNav } from "@/components/project-nav";

export default async function ArtifactPage({ params, searchParams }: {
  params: Promise<{ projectId: string; artifactId: string }>; searchParams: Promise<{ v?: string | string[] }>;
}) {
  const user = await requirePageUser();
  const { projectId, artifactId } = await params;
  const raw = (await searchParams).v;
  const v = typeof raw === "string" && /^\d{1,8}$/.test(raw) ? Number(raw) : undefined;
  const db = getDatabase();
  const [project, { item, version }] = await Promise.all([getProject(db, user.id, projectId), getArtifact(db, user.id, projectId, artifactId, v)]).catch((error) => {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  });
  const root = "/projects/" + projectId;
  const access = project.role !== "viewer" && project.status === "active";
  const link = version.outputs.find((row) => row.revision === row.task.revision && row.task.inputsValid);
  const canEdit = access && version.id === item.versions[0]?.id &&
    (!version.outputs.length || Boolean(link && link.task.key !== "plan" && ["waiting_approval", "rejected", "completed"].includes(link.task.status)));
  const parsed = artifactContentSchema.safeParse(version.content);
  const content = parsed.success ? parsed.data : null;
  return <>
    <Link href={root + "/artifacts"} className="mb-5 flex items-center gap-2 text-sm text-slate-400"><ArrowLeft size={15} />返回成果</Link>
    <div className="page-heading flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0"><p className="eyebrow">{artifactLabels[item.type]}</p><h1 className="wrap-anywhere">{item.title}</h1>
        <p>版本 {version.version} · {version.editor?.name ?? version.run?.task.agent.name ?? "历史记录"} · {formatDate(version.createdAt)}{version.mode === "mock" ? " · 演示" : version.editor ? " · 人工编写" : " · 真实模型"}</p>
      </div>
      <div className="flex flex-wrap items-start gap-2">
        <a href={"/api" + root + "/artifacts/" + artifactId + "?format=md&v=" + version.version} className="secondary-link"><Download size={15} />导出 Markdown</a>
        {project.status === "active" && project.role === "owner" && item.type === "development_plan" && link?.task.status === "completed" &&
          <Link href={root + "/code?plan=" + version.id} className="secondary-link">用此版本创建代码任务</Link>}
        {access && <ArtifactCopy projectId={projectId} artifactId={artifactId} versionId={version.id} />}
      </div>
    </div>
    <ProjectNav id={projectId} current="/artifacts" />
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(230px,300px)]">
      <article className="panel min-w-0 space-y-6">
        <p className="whitespace-pre-wrap wrap-anywhere rounded-xl bg-blue-400/5 p-4 text-sm leading-7 text-slate-200">{version.summary}</p>
        {version.outputs.length > 0 && !link && <p className="text-sm text-amber-200">这是历史版本。最近的任务修订可能需要重新审批。</p>}
        {content ? <>
          {content.sections.map(({ heading, body }) => <section key={heading}><h2 className="mb-3 font-semibold text-white">{heading}</h2><p className="whitespace-pre-wrap wrap-anywhere text-sm leading-7 text-slate-300">{body}</p></section>)}
          {content.facts.length > 0 && <section><h2 className="font-semibold text-white">引用事实</h2><ul className="mt-2 list-inside list-disc space-y-2 text-sm leading-6 text-slate-300">{content.facts.map(({ claim, source_id }, index) => <li key={index}>{claim} <span className="text-xs text-blue-200">[{content.sources.find(({ id }) => id === source_id)?.label ?? source_id}]</span></li>)}</ul></section>}
          {([["假设", content.assumptions], ["待澄清", content.open_questions], ["风险", content.risks]] as const).filter(([, rows]) => rows.length).map(([label, rows]) => <section key={label}><h2 className="font-semibold text-white">{label}</h2><ul className="mt-2 list-inside list-disc space-y-1 text-sm leading-6 text-slate-300">{rows.map((entry, index) => <li key={index}>{entry}</li>)}</ul></section>)}
          {content.sources.length > 0 && <section><h2 className="mb-3 font-semibold text-white">引用来源</h2><ul className="space-y-2 text-sm text-slate-300">{content.sources.map(({ id, label }) => <li key={id} className="wrap-anywhere rounded-lg bg-white/5 px-3 py-2">{label}<span className="ml-2 text-xs text-slate-500">{id}</span></li>)}</ul></section>}
        </> : <pre className="whitespace-pre-wrap wrap-anywhere text-sm text-slate-300">{JSON.stringify(version.content, null, 2)}</pre>}
        {canEdit && <details className="border-t border-white/10 pt-5"><summary className="cursor-pointer font-medium text-blue-200">编辑成果</summary>
          <p className="my-4 text-sm text-slate-400">保存会创建新版本。受审批约束的任务会重新提交审批，并让已使用旧输入的后续任务过时。</p>
          <ArtifactEditor key={version.id} projectId={projectId} artifactId={artifactId} draft={{ versionId: version.id, version: version.version, summary: version.summary, sections: content?.sections ?? [{ heading: "历史正文", body: JSON.stringify(version.content).slice(0, 4000) }] }} />
        </details>}
      </article>
      <div className="space-y-4">
        <section className="panel"><h2 className="mb-3 font-semibold text-white">版本记录</h2>
          <ul className="space-y-2">{item.versions.map((row) => <li key={row.id}><Link href={root + "/artifacts/" + artifactId + "?v=" + row.version} aria-current={row.id === version.id ? "page" : undefined} className={row.id === version.id ? "flex justify-between rounded-lg bg-blue-400/10 px-3 py-2 text-sm text-blue-200" : "flex justify-between rounded-lg bg-white/5 px-3 py-2 text-sm text-slate-300"}><span>v{row.version}</span><span>{formatDate(row.createdAt)}</span></Link></li>)}</ul>
        </section>
        <section className="panel"><h2 className="mb-3 font-semibold text-white">审批记录</h2>
          {version.approvalItems.length ? <ul className="space-y-2 text-sm text-slate-400">{version.approvalItems.map(({ approval }) => <li key={approval.id}>{approvalStatusLabels[approval.status]} · 修订 {approval.revision}{approval.decidedBy ? " · " + approval.decidedBy.name : ""}</li>)}</ul> : <p className="text-sm text-slate-400">此版本没有审批请求。</p>}
          {link && <Link className="mt-4 block text-sm text-blue-200" href={root + "/workflows/" + link.task.workflowId + "#task-" + link.task.id}>查看对应任务</Link>}
        </section>
      </div>
    </div>
  </>;
}
