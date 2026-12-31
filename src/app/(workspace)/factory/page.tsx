import Link from "next/link";
import { ArrowUpRight, FolderKanban, MonitorCheck, Search, Terminal } from "lucide-react";
import { CommandCopy } from "@/components/factory/command-copy";
import { SetupHelp } from "@/components/factory/setup-help";
import { getDatabase } from "@/lib/db.server";
import { requirePageUser } from "@/modules/auth/session.server";
import { listProjects } from "@/modules/projects/service";
import { sampleRepositoryId } from "@/modules/software-factory/sample";
import { codexSetupLabel, getCodexSetup, workbenchConfig } from "@/modules/software-factory/setup";

export default async function Factory({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const user = await requirePageUser();
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 100) : "";
  const page = Math.min(10000, Math.max(1, Math.floor(Number(params.page) || 1)));
  const { config, unavailable } = workbenchConfig();
  const [projects, setup] = await Promise.all([
    listProjects(getDatabase(), user.id, { status: "active", q, page }),
    unavailable ? "config_error" as const : getCodexSetup(config),
  ]);
  const sample = config.localBindings?.find(({ ownerId, repository }) => ownerId === user.id && repository.id === sampleRepositoryId)?.repository;
  const appProjects = new Set((await getDatabase().appDelivery.findMany({
    where: { projectId: { in: projects.projects.map(project => project.id) } }, select: { projectId: true },
  })).map(app => app.projectId));
  const pageLink = (index: number) => "/factory?" + new URLSearchParams({ q, page: String(index) });
  const canCreateApp = setup === "saved" && !!process.env.OPC_WORKBENCH_BINDINGS_FILE;

  return <>
    <div className="page-heading flex flex-wrap items-start justify-between gap-4">
      <div><h1>AI 软件工厂</h1></div>
      <div className="flex flex-wrap gap-3"><Link href="/projects/new" className="primary-link">{canCreateApp ? "从想法创建应用" : "新建研发项目"} <ArrowUpRight size={16} /></Link><Link href="/system" className="secondary-link"><MonitorCheck size={16} />检查环境</Link></div>
    </div>
    <div className="grid items-start gap-5 xl:grid-cols-[1.4fr_1fr]">
      <section className="panel min-w-0">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 font-semibold text-white"><FolderKanban size={18} className="text-blue-300" />选择项目</h2>
          <form action="/factory" role="search" className="flex w-full gap-2 sm:w-auto">
            <label htmlFor="factory-search" className="sr-only">搜索项目</label>
            <input id="factory-search" name="q" defaultValue={q} maxLength={100} className="field" placeholder="搜索项目" />
            <button aria-label="搜索" className="shrink-0 rounded-lg border border-white/10 px-3 text-slate-300 hover:bg-white/5"><Search size={16} /></button>
          </form>
        </div>
        {projects.projects.length ? <ul className="space-y-2">{projects.projects.map((project) => <li key={project.id}>
          <Link href={`/projects/${project.id}/${appProjects.has(project.id) ? "app" : "code"}`} className="group flex items-center justify-between gap-3 rounded-xl border border-white/10 p-3.5 hover:border-blue-400/45 hover:bg-blue-400/5">
            <div className="min-w-0"><p className="font-medium text-white wrap-anywhere">{project.name}</p><p className="mt-1 line-clamp-2 text-sm text-slate-400">{project.goal}</p></div>
            <span className="flex shrink-0 items-center gap-1.5 text-xs text-blue-200">打开工作台 <ArrowUpRight size={14} /></span>
          </Link>
        </li>)}</ul> : <div className="space-y-3 rounded-xl border border-dashed border-white/12 px-4 py-6">
          <p className="text-sm text-slate-300">{q ? "没有找到匹配的项目。" : "这里会列出你有权访问的进行中项目。"}</p>
          <Link href={q ? "/factory" : "/projects/new"} className="text-sm text-blue-200 hover:underline">{q ? "查看全部项目" : "新建项目"}</Link>
        </div>}
        {(page > 1 || page * projects.pageSize < projects.total) && <nav aria-label="软件工厂项目分页" className="mt-4 flex gap-4 text-sm text-blue-200">
          {page > 1 && <Link href={pageLink(page - 1)}>上一页</Link>}
          {page * projects.pageSize < projects.total && <Link href={pageLink(page + 1)}>下一页</Link>}
        </nav>}
      </section>
      <div className="space-y-5">
        <section className="panel space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="flex items-center gap-2 font-semibold text-white"><Terminal size={17} className="text-blue-300" />本机 Codex</h2>
            <span className={setup === "saved" ? "status-active" : "status-muted"}>{codexSetupLabel[setup]}</span></div>
          <SetupHelp status={setup} />
          {setup === "saved" && <p className="text-sm leading-6 text-slate-400">复用已登录的本机 Codex。从想法创建应用时会自动准备独立项目；已有项目可以继续使用获批开发计划和本地仓库。</p>}
          {setup === "demo" && <p className="text-sm leading-6 text-slate-400">演示模式可以练习审查和导出。用 <code>pnpm workbench:start</code> 启动真实执行。</p>}
        </section>
        <section className="panel space-y-3">
          <h2 className="font-semibold text-white">用样例体验</h2>
          <p className="text-sm leading-6 text-slate-400">给一个订单金额计算器加上折扣。样例备好了开发计划、架构审批和测试，进入后可直接填入示范任务。</p>
          {sample ? <Link href={`/projects/${sample.projectId}/code`} className="primary-link">打开订单优惠助手 <ArrowUpRight size={15} /></Link> : <>
            <p className="text-sm text-slate-300">在 OPC Pilot 的 PowerShell 运行下方命令。完成后打开终端给出的样例链接。</p>
            <CommandCopy command={`pnpm workbench:sample ${user.id}`} label="复制样例命令" />
          </>}
        </section>
      </div>
    </div>
  </>;
}
