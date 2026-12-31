import { notFound } from "next/navigation";
import { getDatabase } from "@/lib/db.server";
import { AppError } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { requirePageUser } from "@/modules/auth/session.server";
import { getProject } from "@/modules/projects/service";
import { listMemories } from "@/modules/brain/service";
import { memoryLabels } from "@/modules/brain/types";
import { BrainForm, BrainRemove } from "@/components/brain-form";
import { ProjectNav } from "@/components/project-nav";

const statuses = { active: "生效中", proposed: "提案", superseded: "已替代", deleted: "已移除" };
export default async function BrainPage({ params }: { params: Promise<{ projectId: string }> }) {
  const user = await requirePageUser(); const { projectId } = await params; const db = getDatabase();
  const [project, memories] = await Promise.all([getProject(db, user.id, projectId), listMemories(db, user.id, projectId)]).catch((error) => {
    if (error instanceof AppError && error.status === 404) notFound(); throw error;
  });
  const canWrite = project.role !== "viewer" && project.status === "active";
  return <>
    <div className="page-heading"><p className="eyebrow">{project.name}</p><h1>项目大脑</h1><p>保存岗位共享的事实、约束与批准决策。历史修订保留可追溯。</p></div>
    <ProjectNav id={projectId} current="/brain" />
    {canWrite && <details className="panel mb-5"><summary className="cursor-pointer font-medium text-blue-200">添加项目记忆</summary><div className="mt-5"><BrainForm projectId={projectId} /></div></details>}
    <div className="grid items-start gap-4 lg:grid-cols-2">
      {memories.map((record) => <article key={record.id} className="panel min-w-0" data-testid={"memory-" + record.type}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium text-white">{memoryLabels[record.type]}</h2>
          <span className={record.status === "active" ? "status-active" : "status-muted"}>{statuses[record.status]}</span>
        </div>
        <p className="my-4 whitespace-pre-wrap wrap-anywhere text-sm leading-7 text-slate-300">{record.content}</p>
        <p className="text-xs leading-6 text-slate-400">v{record.version} · {formatDate(record.updatedAt)} · {record.mode === "mock" ? "演示审批" : record.approvalId ? "人工审批" : "用户记录"}{record.confidence !== null ? " · 置信度 " + record.confidence : ""}</p>
        {record.approvalId && <p className="wrap-anywhere text-xs text-slate-500">审批记录 {record.approvalId}</p>}
        <details className="mt-4 border-t border-white/10 pt-3"><summary className="cursor-pointer text-sm text-slate-300">修订历史</summary>
          <ul className="mt-3 space-y-4">{record.revisions.map((revision) => <li key={revision.id}><p className="text-xs text-blue-200">v{revision.version} · {revision.reason} · {formatDate(revision.createdAt)}</p><p className="mt-1 whitespace-pre-wrap wrap-anywhere text-sm text-slate-400">{revision.content}</p></li>)}</ul>
        </details>
        {canWrite && record.status === "active" && <div>
          {record.type !== "approved_decision" && <details className="mt-3"><summary className="cursor-pointer text-sm text-blue-200">编辑记忆</summary><div className="mt-4"><BrainForm key={record.version} projectId={projectId} record={{ id: record.id, type: record.type, version: record.version, content: record.content, confidence: record.confidence }} /></div></details>}
          <BrainRemove projectId={projectId} record={{ id: record.id, version: record.version }} />
        </div>}
      </article>)}
    </div>
    {!memories.length && <p className="panel py-12 text-center text-sm text-slate-400">暂无记忆。可手动添加项目约束，批准成果后也会自动记录决策。</p>}
  </>;
}
