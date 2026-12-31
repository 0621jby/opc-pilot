import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowUpRight, Workflow } from "lucide-react";
import { getDatabase } from "@/lib/db.server";
import { formatDate } from "@/lib/format";
import { AppError } from "@/lib/errors";
import { requirePageUser } from "@/modules/auth/session.server";
import { getProject } from "@/modules/projects/service";
import { listWorkflows } from "@/modules/workflows/read";
import { workflowOptions } from "@/modules/workflows/service";
import { workflowStatusLabels } from "@/modules/workflows/labels";
import { ProjectNav } from "@/components/project-nav";
import { WorkflowLaunch } from "@/components/workflows/workflow-launch";

export default async function Workflows({ params }: { params: Promise<{ projectId: string }> }) {
  const user = await requirePageUser();
  const { projectId } = await params;
  const db = getDatabase();
  const project = await getProject(db, user.id, projectId).catch((error) => {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  });
  const [workflows, options] = await Promise.all([listWorkflows(db, user.id, projectId), workflowOptions(db, projectId, user.id)]);
  return <>
    <div className="page-heading"><p className="eyebrow">{project.name}</p><h1>项目工作流</h1><p>启动创业交付流程，或把一项工作交给指定岗位。</p></div>
    <ProjectNav id={projectId} current="/workflows" />
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      {options.canWrite && <WorkflowLaunch projectId={projectId} live={options.live} workerOnline={options.workerOnline} liveWorkerOnline={options.liveWorkerOnline} />}
      <section className="panel min-w-0"><h2 className="mb-5 flex items-center gap-2 font-semibold text-white"><Workflow size={18} className="text-blue-300" />运行记录</h2>
        {workflows.length ? <ul className="divide-y divide-white/8">{workflows.map((run) => <li key={run.id}>
          <Link href={"/projects/" + projectId + "/workflows/" + run.id} className="flex items-start justify-between gap-4 py-4 hover:text-blue-200">
            <span className="min-w-0"><span className="block wrap-anywhere font-medium text-slate-100">{run.title}</span><span className="mt-1 block text-xs leading-5 text-slate-400">{run.mode === "mock" ? "演示模式" : "真实模型"} · {run.tasks.filter((task) => task.status === "completed").length}/{run.tasks.length} 已完成 · {formatDate(run.createdAt)}</span></span>
            <span className="flex shrink-0 items-center gap-2 text-xs text-slate-400">{workflowStatusLabels[run.status]} <ArrowUpRight size={15} /></span>
          </Link>
        </li>)}</ul> : <p className="text-sm leading-6 text-slate-400">暂无运行记录。</p>}
      </section>
    </div>
  </>;
}
