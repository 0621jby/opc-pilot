import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, FileText, GitBranch, Layers3 } from "lucide-react";
import { getDatabase } from "@/lib/db.server";
import { AppError } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { requirePageUser } from "@/modules/auth/session.server";
import { getProject } from "@/modules/projects/service";
import { getWorkflow } from "@/modules/workflows/read";
import { workflowOptions } from "@/modules/workflows/service";
import { approvalStatusLabels, taskErrorMessage, taskStatusLabels, workflowStatusLabels } from "@/modules/workflows/labels";
import { ProjectNav } from "@/components/project-nav";
import { WorkflowControls, ReviewControls, RerunTask, RunRefresh } from "@/components/workflows/run-controls";

type Work = Awaited<ReturnType<typeof getWorkflow>>;
type Task = Work["tasks"][number];
const out = (projectId: string, artifactId: string, v: number) => "/projects/" + projectId + "/artifacts/" + artifactId + "?v=" + v;

export default async function WorkflowDetail({ params }: { params: Promise<{ projectId: string; workflowId: string }> }) {
  const user = await requirePageUser();
  const { projectId, workflowId } = await params;
  const db = getDatabase();
  const [project, run, options] = await Promise.all([
    getProject(db, user.id, projectId), getWorkflow(db, user.id, projectId, workflowId), workflowOptions(db, projectId, user.id),
  ]).catch((error) => { if (error instanceof AppError && error.status === 404) notFound(); throw error; });
  const root = "/projects/" + projectId;
  const endpoint = "/api" + root + "/workflows/" + workflowId;
  const canWrite = options.canWrite && run.status !== "cancelled";
  const paused = run.status === "paused";
  const live = run.mode === "live";
  const online = live ? options.liveWorkerOnline : options.workerOnline;
  const running = run.tasks.some((task) => task.status === "running");
  const runnable = run.tasks.some((task) => task.status === "pending" && task.inputsValid && task.dependencies.every(({ dependsOn }) => dependsOn.status === "completed" && dependsOn.inputsValid));
  const finished = run.tasks.filter(({ status }) => status === "completed").length;
  return <>
    <Link href={root + "/workflows"} className="mb-5 inline-flex items-center gap-2 text-sm text-slate-400 hover:text-white"><ArrowLeft size={15} />返回工作流</Link>
    <div className="page-heading flex flex-wrap items-start justify-between gap-4">
      <div><p className="eyebrow">{project.name}</p><h1>{run.title}</h1><p>{live ? run.model : "演示模式 · 无模型费用"} · {formatDate(run.createdAt)} 发起</p></div>
      <RunRefresh active={running || (!paused && runnable)} />
    </div>
    <ProjectNav id={projectId} current="/workflows" />
    <section className="panel mb-6">
      <div className="flex flex-wrap items-center justify-between gap-5">
        <div><p className="text-sm text-slate-400">工作流状态</p><p className="mt-1 text-lg font-semibold text-white" data-testid="workflow-status">{workflowStatusLabels[run.status]}</p></div>
        <p className="text-sm text-slate-300"><strong className="text-white">{finished}/{run.tasks.length}</strong> 节点完成</p>
        {canWrite && run.status !== "completed" && <WorkflowControls endpoint={endpoint} paused={paused} />}
      </div>
      {!online && (running || runnable) && <p className="mt-4 rounded-lg bg-amber-400/8 p-3 text-sm text-amber-200">所需 Worker 未在线。任务已保存在数据库。</p>}
      {paused && <p className="mt-4 text-sm text-slate-400">已暂停领取新任务。正在进行的调用可以完成并保存结果。</p>}
      {live && <p className="mt-4 text-sm leading-6 text-slate-400">预算 ${run.budgetUsd?.toString()} USD · 已估算 ${run.spentUsd.toString()} USD · 预留或用量未知 ${run.reservedUsd.toString()} USD</p>}
    </section>
    <div className="space-y-4">{run.tasks.map((task) => <TaskCard key={task.id} task={task} run={run} endpoint={endpoint} canWrite={canWrite} />)}</div>
  </>;
}

function TaskCard({ task, run, endpoint, canWrite }: { task: Task; run: Work; endpoint: string; canWrite: boolean }) {
  const projectId = run.projectId;
  const review = task.approvals.find(({ status, revision }) => status === "pending" && revision === task.revision);
  const canRetry = canWrite && (!task.inputsValid || ["failed", "rejected", "completed", "waiting_approval"].includes(task.status)) &&
    task.dependencies.every(({ dependsOn }) => dependsOn.status === "completed" && dependsOn.inputsValid) &&
    (task.key !== "plan" || run.tasks.length === 1);
  const current = task.outputs.filter(({ revision }) => revision === task.revision && task.inputsValid);
  const completedPrior = task.outputs.filter(({ revision }) => revision !== task.revision || !task.inputsValid);
  return <article id={"task-" + task.id} className="panel scroll-mt-6" data-testid={"task-" + (task.key ?? task.id)}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0"><p className="text-xs text-blue-300">{task.agent.name} · 修订 {task.revision}</p><h2 className="mt-1 text-base font-semibold text-white">{task.title}</h2></div>
      <span className={task.status === "completed" ? "status-active" : "status-muted"}>{task.inputsValid ? taskStatusLabels[task.status] : "输入已过时"}</span>
    </div>
    <p className="mt-3 whitespace-pre-wrap wrap-anywhere text-sm leading-6 text-slate-400">{task.instruction}</p>
    {task.dependencies.length > 0 && <p className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-400"><GitBranch size={14} />前置任务 {task.dependencies.map(({ dependsOn, dependsOnId }) => <a key={dependsOnId} href={"#task-" + dependsOnId} className="rounded bg-white/5 px-2 py-1 hover:text-blue-200">{dependsOn.title} · {taskStatusLabels[dependsOn.status]}</a>)}</p>}
    {task.errorCode && <p className="mt-3 rounded bg-amber-400/8 p-3 text-sm text-amber-200">{taskErrorMessage(task.errorCode)}{task.status === "pending" && task.inputsValid && " 等待下一次尝试。"}</p>}
    {current.length > 0 && <ul aria-label="当前成果" className="mt-4 grid gap-2 sm:grid-cols-2">
      {current.map(({ artifactVersionId, version }) => <li key={artifactVersionId}><Link href={out(projectId, version.artifactId, version.version)} className="flex items-start gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm text-blue-200 hover:border-blue-400/40"><FileText size={16} className="mt-0.5 shrink-0" /><span>{version.artifact.title} · v{version.version}</span></Link></li>)}
    </ul>}
    {review && <section className="mt-4 rounded-xl border border-amber-300/20 bg-amber-300/[0.035] p-4">
      <h3 className="text-sm font-medium text-amber-100">审核修订 {review.revision}</h3>
      <p className="mt-2 text-sm text-slate-300">本次审批绑定 {review.items.map(({ version }) => version.artifact.title + " v" + version.version).join("、")}。</p>
      {canWrite && <ReviewControls endpoint={"/api/projects/" + projectId + "/approvals/" + review.id} reviewId={review.id} lockVersion={review.lockVersion} versions={review.items.map(({ artifactVersionId }) => artifactVersionId)} />}
    </section>}
    {canRetry && <RerunTask endpoint={endpoint} id={task.id} revision={task.revision} feedback={task.feedback} />}
    {(task.runs.length > 0 || completedPrior.length > 0) && <details className="mt-4 border-t border-white/8 pt-3">
      <summary className="cursor-pointer text-sm font-medium text-slate-300">输入与运行历史</summary>
      <div className="mt-3 space-y-4 text-sm">
        {task.inputs.length > 0 && <div><h3 className="flex items-center gap-2 text-xs text-slate-400"><Layers3 size={14} />消费的成果版本</h3><ul className="mt-2 space-y-1">{task.inputs.map((input) => <li key={input.revision + input.artifactVersionId}><Link className="text-blue-200" href={out(projectId, input.version.artifactId, input.version.version)}>{input.version.artifact.title} v{input.version.version}</Link><span className="ml-2 text-xs text-slate-400">任务修订 {input.revision}</span></li>)}</ul></div>}
        {task.runs.map((attempt) => <div key={attempt.id} className="rounded-lg bg-white/[0.03] p-3">
          <p className="font-medium text-slate-200">修订 {attempt.revision} · 第 {attempt.attempt} 次 · {taskStatusLabels[attempt.status]}</p>
          <p className="mt-1 text-xs leading-6 text-slate-400">{attempt.mode === "mock" ? "演示" : attempt.provider} · 提示词 v{attempt.prompt.version}{attempt.startedAt ? " · " + formatDate(attempt.startedAt) : ""}{attempt.finishedAt ? " 至 " + formatDate(attempt.finishedAt) : ""}</p>
          {attempt.errorCode && <p className="my-1 text-xs text-amber-200">{taskErrorMessage(attempt.errorCode)}</p>}
          <ul className="space-y-1 text-xs text-slate-400">{attempt.calls.map((call) => <li key={call.id}>{call.model} · {taskStatusLabels[call.status]} · {attempt.mode === "mock" ? "演示调用" : "Token " + (call.inputTokens ?? "未知") + " / " + (call.outputTokens ?? "未知") + " · 估算 " + (call.estimatedCostUsd ? call.estimatedCostUsd.toString() + " USD" : "未知")}{call.errorCode ? " · " + taskErrorMessage(call.errorCode) : ""}</li>)}</ul>
        </div>)}
        {task.approvals.filter(({ status }) => status !== "pending").map((row) => <p key={row.id} className="text-xs text-slate-300">审批修订 {row.revision} · {approvalStatusLabels[row.status]}{row.decidedBy ? " · " + row.decidedBy.name : ""}{row.feedback ? " · " + row.feedback : ""}</p>)}
        {completedPrior.map(({ revision, artifactVersionId, version }) => <Link key={revision + artifactVersionId} href={out(projectId, version.artifactId, version.version)} className="block text-xs text-slate-400 hover:text-blue-200">历史成果 · {version.artifact.title} v{version.version} · 修订 {revision}</Link>)}
      </div>
    </details>}
  </article>;
}
