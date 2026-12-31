import Link from "next/link";
import { notFound } from "next/navigation";
import { FileText, ArrowUpRight } from "lucide-react";
import { getDatabase } from "@/lib/db.server";
import { formatDate } from "@/lib/format";
import { AppError } from "@/lib/errors";
import { requirePageUser } from "@/modules/auth/session.server";
import { getProject } from "@/modules/projects/service";
import { listArtifacts } from "@/modules/artifacts/service";
import { artifactLabels } from "@/modules/agents/contracts";
import { approvalStatusLabels } from "@/modules/workflows/labels";
import { ProjectNav } from "@/components/project-nav";
import { ArtifactEditor } from "@/components/artifact-editor";

export default async function Artifacts({ params }: { params: Promise<{ projectId: string }> }) {
  const user = await requirePageUser();
  const { projectId } = await params;
  const db = getDatabase();
  const [project, items] = await Promise.all([getProject(db, user.id, projectId), listArtifacts(db, user.id, projectId)]).catch((error) => {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  });
  return <>
    <div className="page-heading"><p className="eyebrow">{project.name}</p><h1>项目成果</h1><p>查看完整正文、历史版本与审批，并导出 Markdown。</p></div>
    <ProjectNav id={projectId} current="/artifacts" />
    {project.role !== "viewer" && project.status === "active" && <details className="panel mb-5">
      <summary className="cursor-pointer font-medium text-blue-200">手动创建成果</summary><div className="mt-5"><ArtifactEditor projectId={projectId} /></div>
    </details>}
    {items.length ? <div className="grid gap-4 lg:grid-cols-2">{items.map((item) => {
      const version = item.versions[0];
      if (!version) return null;
      const stale = version.outputs.length > 0 && !version.outputs.some((row) => row.task.inputsValid && row.revision === row.task.revision);
      const review = version.approvalItems.find(({ approval }) => approval.task.revision === approval.revision)?.approval;
      return <Link key={item.id} href={"/projects/" + projectId + "/artifacts/" + item.id} className="panel min-w-0 hover:border-blue-400/40">
        <div className="flex items-center justify-between gap-2"><span className="flex items-center gap-2 text-xs text-blue-200"><FileText size={16} />{artifactLabels[item.type]}</span><ArrowUpRight size={16} className="text-slate-400" /></div>
        <h2 className="mt-4 wrap-anywhere font-semibold text-white">{item.title}</h2><p className="mt-2 line-clamp-2 text-sm leading-6 text-slate-400">{version.summary}</p>
        <p className="mt-4 text-xs text-slate-400">v{version.version} · {stale ? "历史成果，输入已过时" : review ? approvalStatusLabels[review.status] : "已保存"}{version.mode === "mock" ? " · 演示" : ""} · {formatDate(item.updatedAt)}</p>
      </Link>;
    })}</div> : <div className="panel py-14 text-center text-sm text-slate-400">暂无成果。启动工作流生成第一份需求文档，或手动创建成果。</div>}
  </>;
}
