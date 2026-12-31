import { notFound } from "next/navigation";
import { FileText, Search } from "lucide-react";
import { getDatabase } from "@/lib/db.server";
import { AppError } from "@/lib/errors";
import { requirePageUser } from "@/modules/auth/session.server";
import { getProject } from "@/modules/projects/service";
import { browseKnowledge } from "@/modules/knowledge/service";
import { ProjectNav } from "@/components/project-nav";
import { KnowledgeUpload, KnowledgeRemove } from "@/components/knowledge-controls";

export default async function KnowledgePage({ params, searchParams }: {
  params: Promise<{ projectId: string }>; searchParams: Promise<{ q?: string | string[] }>;
}) {
  const user = await requirePageUser();
  const { projectId } = await params;
  const value = (await searchParams).q;
  const query = (Array.isArray(value) ? value[0] : value ?? "").trim().slice(0, 160);
  const db = getDatabase();
  const [project, knowledge] = await Promise.all([getProject(db, user.id, projectId), browseKnowledge(db, user.id, projectId, query)]).catch((error) => {
    if (error instanceof AppError && error.status === 404) notFound(); throw error;
  });
  const editable = project.status === "active" && project.role !== "viewer";
  return <>
    <div className="page-heading"><p className="eyebrow">{project.name}</p><h1>项目知识库</h1><p>集中保存项目资料。岗位会检索相关片段，并在成果中标明引用。</p></div>
    <ProjectNav id={projectId} current="/knowledge" />
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
      {editable && <KnowledgeUpload projectId={projectId} />}
      <section className="panel min-w-0">
        <h2 className="mb-4 font-medium text-white">资料检索</h2>
        <form className="mb-4 flex gap-2" action={"/projects/" + projectId + "/knowledge"}><label className="sr-only" htmlFor="knowledge-q">搜索资料</label>
          <input className="field min-w-0" id="knowledge-q" name="q" defaultValue={query} maxLength={160} placeholder="输入目标用户、约束或关键词" />
          <button aria-label="搜索资料" className="rounded-lg border border-white/10 p-3"><Search size={17} /></button>
        </form>
        {query && (knowledge.matches.length ? <ul className="mb-6 space-y-3">{knowledge.matches.map((item) => <li key={item.id} className="rounded-lg border border-white/10 p-3">
          <p className="wrap-anywhere text-xs font-medium text-blue-200">{item.document.filename} · {item.location}</p>
          <p className="mt-2 whitespace-pre-wrap wrap-anywhere text-sm leading-6 text-slate-300">{item.content}</p>
        </li>)}</ul> : <p className="mb-5 text-sm text-slate-400">没有匹配的资料片段。</p>)}
        <h3 className="mb-3 text-sm font-medium text-white">已索引资料</h3>
        {knowledge.documents.length ? <ul className="divide-y divide-white/8">{knowledge.documents.map((document) => <li key={document.id} className="flex items-start justify-between gap-3 py-3">
          <div className="flex min-w-0 gap-2"><FileText className="mt-0.5 shrink-0 text-slate-400" size={16} /><div className="min-w-0"><p className="wrap-anywhere text-sm text-slate-200">{document.filename}</p><p className="mt-1 text-xs text-slate-400">{Math.ceil(document.byteSize / 1024)} KB · {document._count.chunks} 个片段</p></div></div>
          {editable && <KnowledgeRemove projectId={projectId} documentId={document.id} />}
        </li>)}</ul> : <p className="text-sm text-slate-400">暂无可检索资料。</p>}
      </section>
    </div>
  </>;
}
