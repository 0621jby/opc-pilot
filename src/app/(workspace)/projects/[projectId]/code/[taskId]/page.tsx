import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Check, ClipboardCheck, FileCode, FlaskConical, History, Play } from "lucide-react";
import { z } from "zod";
import { ProjectNav } from "@/components/project-nav";
import { CodeActions } from "@/components/factory/code-actions";
import { PatchDownload } from "@/components/factory/patch-download";
import { RunRefresh } from "@/components/workflows/run-controls";
import { getDatabase } from "@/lib/db.server";
import { AppError } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { requirePageUser } from "@/modules/auth/session.server";
import { codeProblem, codeStatus } from "@/modules/software-factory/labels";
import { readCodeTask } from "@/modules/software-factory/service";

const reportSchema = z.object({
  status: z.enum(["passed", "failed"]), executed: z.number(), passed: z.number(), failed: z.number(),
  profile: z.string(), durationMs: z.number(), exitCode: z.number().nullable(), output: z.string(),
});
const fileList = z.array(z.object({ status: z.string(), path: z.string() }));
const reviewNames = { pending: "待审", approved: "已批准", rejected: "已驳回", superseded: "已失效" };
const runNames = { active: "进行中", completed: "已结束", failed: "失败", interrupted: "已中断", uncertain: "待核实" };

export default async function CodeTaskPage({ params, searchParams }: {
  params: Promise<{ projectId: string; taskId: string }>;
  searchParams: Promise<{ v?: string }>;
}) {
  const user = await requirePageUser();
  const [{ projectId, taskId }, search] = await Promise.all([params, searchParams]);
  const version = typeof search.v === "string" && /^[1-9]\d{0,3}$/.test(search.v) ? Number(search.v) : undefined;
  const { project, task, candidate, events } = await readCodeTask(getDatabase(), user.id, projectId, taskId, { version }).catch((error) => {
    if (error instanceof AppError && error.status === 404 || error instanceof z.ZodError) notFound();
    throw error;
  });
  const root = "/projects/" + projectId;
  const taskPath = root + "/code/" + taskId;
  const endpoint = "/api" + root + "/code-tasks/" + taskId;
  const active = ["queued", "running", "testing", "stopping"].includes(task.status);
  const current = !!candidate && candidate.version === task.candidateVersion && !candidate.supersededAt;
  const report = reportSchema.safeParse(candidate?.testReport).data;
  const files = fileList.safeParse(candidate?.files).data ?? [];
  const proof = task.status === "review_ready" && current && candidate?.testHash && report ? {
    candidateId: candidate.id, tree: candidate.tree, patchHash: candidate.patchHash, testHash: candidate.testHash, passed: report.status === "passed",
  } : undefined;
  const canRevise = current && ["review_ready", "approved", "rejected"].includes(task.status);
  const stage = task.phase === "code" ? 0 : report && current ? 2 : 1;
  return <>
    <Link href={root + "/code"} className="mb-5 inline-flex items-center gap-2 text-sm text-slate-400 hover:text-white"><ArrowLeft size={15} />返回代码工作台</Link>
    <header className="page-heading flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0"><p className="eyebrow">{project.name} · {task.mode === "demo" ? "演示" : "Codex CLI"}</p><h1 className="wrap-anywhere">{task.title}</h1>
        <p>{task.repositoryName} · {formatDate(task.createdAt)}</p></div>
      <RunRefresh active={active} />
    </header>
    <ProjectNav id={projectId} current="/code" />
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,0.7fr)]">
      <div className="min-w-0 space-y-5">
        <section className="panel min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-white">执行进度</h2>
            <span aria-live="polite" data-testid="code-status" className={task.status === "approved" ? "status-active" : "status-muted"}>{codeStatus[task.status]}</span>
          </div>
          <ol aria-label="交付阶段" className="grid grid-cols-3 gap-2 text-xs sm:text-sm">
            {["代码执行", "候选测试", "人工审查"].map((label, index) => <li key={label} aria-current={index === stage ? "step" : undefined}
              className={index === stage ? "flex items-center gap-2 rounded-lg border border-blue-400/45 bg-blue-400/10 p-2.5 text-blue-100" :
                "flex items-center gap-2 rounded-lg border border-white/8 p-2.5 text-slate-400"}>
              {index < stage || task.status === "approved" ? <Check size={14} className="shrink-0 text-emerald-300" /> : index === stage ? <Play size={13} className="shrink-0" /> : null}{label}
            </li>)}
          </ol>
          {task.errorCode && <div role="status" className="rounded-lg bg-amber-300/10 p-3 text-sm leading-6 text-amber-100">
            <p>{codeProblem(task.errorCode)}</p>
            {["CLI_AUTH_REQUIRED", "CLI_VERSION_MISMATCH", "RUNNER_UNAVAILABLE", "SCOPE_CHECK_FAILED", "FACTORY_DISABLED"].includes(task.errorCode) &&
              <Link href="/system" className="text-blue-200 underline">检查本机环境</Link>}
          </div>}
          {task.status === "queued" && <p className="text-sm text-slate-400">任务已保存，正在等后台执行。等待时间较长时可<Link href="/system" className="mx-1 text-blue-200 hover:underline">检查后台服务</Link>。</p>}
          {task.status === "stopping" && <p className="text-sm text-slate-400">正在安全停止。完成后可以恢复任务。</p>}
          {(task.status === "paused" || task.status === "interrupted") && <p className="text-sm text-slate-300">{task.phase === "tests" ? "改动已经保存。恢复后会接着运行测试。" : "恢复后会继续在这个副本里工作。"}</p>}
          {task.feedback && <p className="whitespace-pre-wrap wrap-anywhere text-sm text-slate-300">最近意见 · {task.feedback}</p>}
          {project.canWrite && !proof && !canRevise && <CodeActions key={task.revision} endpoint={endpoint} revision={task.revision} status={task.status} canRevise={false} />}
        </section>

        <section className="panel min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 font-semibold text-white"><FileCode size={17} className="text-blue-300" />候选与 Git Diff</h2>
            {project.canWrite && current && task.status === "approved" && candidate?.decision === "approved" &&
              <PatchDownload key={candidate.id} href={endpoint + "?patch=" + candidate.id} />}
          </div>
          {!candidate ? <p className="text-sm text-slate-400">{version ? "找不到此候选版本。" : "本次执行保存改动后会生成候选。"}</p> : <>
            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-300">
              <span>候选 v{candidate.version}</span><code title={candidate.tree}>{candidate.tree.slice(0, 12)}</code>
              <span className="status-muted">{candidate.supersededAt ? "已失效" : reviewNames[candidate.decision]}</span>
              {typeof version === "number" && <Link href={taskPath} className="text-blue-200">查看当前版本</Link>}
            </div>
            {!!files.length && <ul className="space-y-1 text-xs text-slate-300">{files.map((file) => <li className="wrap-anywhere" key={file.path}><code className="mr-2 text-blue-300">{file.status}</code>{file.path}</li>)}</ul>}
            <pre aria-label="Git Diff" data-testid="code-diff" className="max-h-[32rem] overflow-auto rounded-lg border border-white/10 bg-slate-950/60 px-3 py-3 text-xs leading-5 text-slate-200">{candidate.patch}</pre>
            {candidate.feedback && <p className="whitespace-pre-wrap wrap-anywhere text-sm text-slate-300">审查记录 · {candidate.feedback}</p>}
          </>}
        </section>
        <section className="panel min-w-0 space-y-3">
          <h2 className="flex items-center gap-2 font-semibold text-white"><FlaskConical size={17} className="text-blue-300" />测试报告</h2>
          {report ? <>
            <div className="flex flex-wrap items-center gap-3 text-sm text-slate-300">
              <span className={report.status === "passed" ? "status-active" : "status-muted"}>{report.status === "passed" ? "测试通过" : "测试失败"}</span>
              <p>{report.passed}/{report.executed} 通过 · {report.failed} 失败 · {(report.durationMs / 1000).toFixed(1)} 秒</p>
            </div>
            {report.status === "failed" && <p className="rounded-lg bg-amber-300/10 p-3 text-sm leading-6 text-amber-100">通过测试后才能批准。展开输出查看失败原因，可以在「生成下一版」填写修改要求并重新验证。</p>}
            <details open={report.status === "failed" || undefined}><summary className="cursor-pointer text-sm text-blue-200">查看测试输出</summary>
              <p className="mt-2 wrap-anywhere text-xs text-slate-400">{report.profile}{report.exitCode !== null && " · 退出码 " + report.exitCode}</p>
              <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap wrap-anywhere rounded-lg bg-slate-950/60 p-3 text-xs leading-5 text-slate-300">{report.output}</pre>
            </details>
          </> : <p className="text-sm text-slate-400">等待此候选的测试结果。</p>}
        </section>
        {project.canWrite && (proof || canRevise) && <section className="panel min-w-0 space-y-3">
          <h2 className="flex items-center gap-2 font-semibold text-white"><ClipboardCheck size={17} className="text-blue-300" />人工审批</h2>
          <p className="text-sm leading-6 text-slate-400">审批绑定上方候选的代码和测试结果。</p>
          <CodeActions key={task.revision} endpoint={endpoint} revision={task.revision} status={task.status} proof={proof} canRevise={canRevise} />
        </section>}
      </div>
      <aside className="min-w-0 space-y-5">
        <section className="panel min-w-0 space-y-3">
          <h2 className="flex items-center gap-2 font-semibold text-white"><History size={17} className="text-blue-300" />执行日志</h2>
          {events.length ? <ol aria-label="运行事件" className="max-h-[26rem] space-y-2.5 overflow-y-auto pr-1 text-xs leading-5 text-slate-300">
            {[...events].reverse().map((event) => <li className="border-b border-white/7 pb-2" key={event.sequence}>
              <time className="text-slate-500" dateTime={event.createdAt.toISOString()}>{formatDate(event.createdAt)}</time>
              <p className={event.kind === "warning" ? "whitespace-pre-wrap wrap-anywhere text-amber-200" : "whitespace-pre-wrap wrap-anywhere"}>{event.message}</p>
            </li>)}
          </ol> : <p className="text-sm text-slate-400">任务开始后，这里会显示进度。</p>}
          {!!task.runs.length && <details className="border-t border-white/10 pt-3 text-sm">
            <summary className="cursor-pointer text-blue-200">运行历史</summary>
            <ul className="mt-2 space-y-2 text-xs text-slate-400">{task.runs.map((run) => <li key={run.attempt}>第 {run.attempt} 次 · {run.phase === "code" ? "代码执行" : "候选测试"} · {runNames[run.status]}{run.engine ? " · " + run.engine : ""}</li>)}</ul>
          </details>}
        </section>
        <section className="panel min-w-0 space-y-2.5 text-sm text-slate-300">
          <h2 className="font-semibold text-white">任务来源</h2>
          <p>基础提交 <code className="break-all text-xs text-slate-300">{task.baseCommit}</code></p>
          <Link href={root + "/artifacts/" + task.plan.artifactId + "?v=" + task.plan.version} className="wrap-anywhere text-blue-200">{task.plan.artifact.title} v{task.plan.version}</Link>
          <p className="whitespace-pre-wrap wrap-anywhere leading-6 text-slate-400">{task.instruction}</p>
          {task.candidates.length > 1 && <ul aria-label="候选历史" className="border-t border-white/10 pt-2.5">{task.candidates.map((item) => <li key={item.version}>
            <Link href={taskPath + "?v=" + item.version} className="block py-1 text-blue-200">候选 v{item.version} · {item.supersededAt ? "已失效" : reviewNames[item.decision]}</Link>
          </li>)}</ul>}
        </section>
      </aside>
    </div>
  </>;
}
