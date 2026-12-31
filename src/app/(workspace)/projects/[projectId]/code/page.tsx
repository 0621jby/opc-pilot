import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowUpRight, GitBranch, MonitorCheck, Terminal } from "lucide-react";
import { requirePageUser } from "@/modules/auth/session.server";
import { codeWorkspacePage } from "@/modules/software-factory/service";
import { codeStatus } from "@/modules/software-factory/labels";
import { getDatabase } from "@/lib/db.server";
import { AppError } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { ProjectNav } from "@/components/project-nav";
import { CodeLaunch } from "@/components/factory/code-launch";
import { CommandCopy } from "@/components/factory/command-copy";
import { SetupHelp } from "@/components/factory/setup-help";
import { codexSetupLabel, getCodexSetup, workbenchConfig } from "@/modules/software-factory/setup";

export default async function CodePage({ params, searchParams }: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ plan?: string }>;
}) {
  const user = await requirePageUser();
  const [{ projectId }, { plan }] = await Promise.all([params, searchParams]);
  const { config, unavailable } = workbenchConfig();
  const [data, setup] = await Promise.all([
    codeWorkspacePage(getDatabase(), user.id, projectId, config).catch((error) => {
      if (error instanceof AppError && error.status === 404) notFound();
      throw error;
    }),
    unavailable ? "config_error" as const : getCodexSetup(config),
  ]);
  const root = "/projects/" + projectId;
  const initialPlan = data.plans.find(({ id }) => id === plan)?.id;
  const engineReady = setup === "saved" || setup === "demo";
  const canCreate = data.ready && engineReady && data.repositories.length > 0 && data.plans.length > 0;
  return <>
    <Link href="/factory" className="mb-5 inline-flex items-center gap-2 text-sm text-slate-400 hover:text-white"><ArrowLeft size={15} />返回软件工厂</Link>
    <header className="page-heading flex flex-wrap items-start justify-between gap-3">
      <div><p className="eyebrow">{data.project.name}</p><h1>代码工作台</h1>
        <p>选择开发计划和仓库，说明要改什么。审查代码和测试通过后下载补丁。</p></div>
      <Link href="/system" className="secondary-link"><MonitorCheck size={15} />{codexSetupLabel[setup]}</Link>
    </header>
    <ProjectNav id={projectId} current="/code" />
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
      <section className="panel min-w-0">
        <h2 className="mb-4 flex items-center gap-2 font-semibold text-white"><Terminal size={17} className="text-blue-300" />新建代码任务</h2>
        {!data.project.canWrite ? <p className="text-sm text-slate-400">由进行中项目的负责人授权仓库并开始任务。</p> : <div className="space-y-5">
          {!engineReady && <SetupHelp status={setup} />}
          {!data.plans.length && <div className="space-y-2 rounded-xl border border-white/10 p-4 text-sm leading-6 text-slate-300">
            <p>还没有可以用的开发计划。请在创业工作流批准技术方案，再等开发计划生成。</p>
            <Link href={root + "/workflows"} className="inline-flex items-center gap-1 text-blue-200">打开工作流 <ArrowUpRight size={14} /></Link>
          </div>}
          {!canCreate && data.plans.length > 0 && <p className="text-sm text-slate-400">当前计划 <Link className="text-blue-200 hover:underline" href={`${root}/artifacts/${data.plans[0].artifactId}?v=${data.plans[0].version}`}>{data.plans[0].artifact.title} v{data.plans[0].version}</Link> · 架构审批修订 {data.plans[0].approvalRevision}</p>}
          {canCreate && <>
            {plan && !initialPlan && <p role="status" className="mb-4 rounded-lg bg-amber-400/10 p-3 text-sm text-amber-200">所选开发计划版本已不可用，请选择当前版本。</p>}
            <CodeLaunch projectPath={root} repositories={data.repositories} plans={data.plans} memories={data.memories} mode={data.mode} initialPlan={initialPlan} />
          </>}
          {setup !== "off" && setup !== "config_error" && <details open={!data.repositories.length || undefined} className="rounded-xl border border-white/10 px-4 py-3 text-sm">
            <summary className="cursor-pointer font-medium text-blue-200">{data.repositories.length ? "授权另一个本地仓库" : "授权本地仓库"}</summary>
            <div className="mt-3 space-y-2 leading-6 text-slate-300">
              <p>在 OPC Pilot 的 PowerShell 运行授权命令，依次输入 Git 仓库目录和其中的测试文件。成功后刷新此页。</p>
              {process.env.OPC_WORKBENCH_BINDINGS_FILE ? <CommandCopy command={`pnpm workbench:bind ${projectId} ${user.id}`} label="复制仓库授权命令" /> :
                <p className="text-xs text-slate-400">用 <code>pnpm workbench:start</code> 启动后，即可在这里复制本机授权命令。</p>}
              <p className="text-xs text-slate-400">任务使用已经提交的版本。未提交的文件会留在原仓库里。</p>
            </div>
          </details>}
        </div>}
      </section>
      <section className="panel min-w-0">
        <h2 className="mb-4 flex items-center gap-2 font-semibold text-white"><GitBranch size={17} className="text-blue-300" />代码任务</h2>
        {!data.tasks.length ? <p className="rounded-xl border border-dashed border-white/12 p-5 text-sm leading-6 text-slate-400">还没有代码任务。创建后可在这里查看进度和历史候选。</p> :
          <ul className="space-y-2">{data.tasks.map((task) => <li key={task.id}>
            <Link href={root + "/code/" + task.id} className="flex min-w-0 items-start justify-between gap-3 rounded-xl border border-white/8 p-3 hover:border-blue-300/35">
              <div className="min-w-0"><p className="wrap-anywhere font-medium text-white">{task.title}</p>
                <p className="mt-1 text-xs leading-5 text-slate-400">{task.repositoryName} · <code>{task.baseCommit.slice(0, 8)}</code>{task.mode === "demo" ? " · 演示" : ""}</p>
                <p className="text-xs text-slate-500">{formatDate(task.updatedAt)}</p></div>
              <span className={task.status === "approved" ? "status-active shrink-0" : "status-muted shrink-0"}>{codeStatus[task.status]}</span>
            </Link>
          </li>)}</ul>}
      </section>
    </div>
  </>;
}
