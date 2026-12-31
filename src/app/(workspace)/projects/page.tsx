import Link from "next/link";
import { ArrowUpRight, FolderKanban, Plus, Search } from "lucide-react";
import { getDatabase } from "@/lib/db.server";
import { formatDate } from "@/lib/format";
import { requirePageUser } from "@/modules/auth/session.server";
import { listProjects } from "@/modules/projects/service";

const filters = [["all", "全部"], ["active", "进行中"], ["archived", "已归档"]] as const;
const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value;

export default async function Projects({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePageUser();
  const params = await searchParams;
  const requested = first(params.status);
  const status = requested === "active" || requested === "archived" ? requested : "all";
  const q = (first(params.q) ?? "").trim().slice(0, 100);
  const page = Math.min(10000, Math.max(1, Math.floor(Number(first(params.page)) || 1)));
  const data = await listProjects(getDatabase(), user.id, { status, q, page });
  const url = (filter: string, index = 1) => "/projects?" + new URLSearchParams({ status: filter, q, page: String(index) });
  return <>
    <div className="page-heading flex flex-wrap items-end justify-between gap-4"><div><p className="eyebrow">PROJECTS</p><h1>你的项目</h1><p>管理项目目标、约束和当前状态。</p></div><Link href="/projects/new" className="primary-link"><Plus size={17} />新建项目</Link></div>
    <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
      <nav aria-label="项目状态筛选" className="flex gap-1 rounded-lg border border-white/10 bg-white/[0.03] p-1">{filters.map(([value, label]) => <Link key={value} href={url(value)} aria-current={status === value ? "page" : undefined} className={status === value ? "rounded-md bg-white/10 px-3 py-2 text-sm text-white" : "rounded-md px-3 py-2 text-sm text-slate-400 hover:text-white"}>{label}</Link>)}</nav>
      <form action="/projects" className="flex w-full gap-2 sm:w-auto"><input type="hidden" name="status" value={status} /><label htmlFor="project-search" className="sr-only">搜索项目</label><input id="project-search" className="field" name="q" defaultValue={q} maxLength={100} placeholder="搜索名称或目标" /><button aria-label="搜索" className="shrink-0 rounded-lg border border-white/12 px-3 text-slate-300 hover:bg-white/5"><Search size={17} /></button></form>
    </div>
    {data.projects.length ? <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">{data.projects.map((project) => <Link href={"/projects/" + project.id} key={project.id} className="panel group flex min-h-48 min-w-0 flex-col hover:border-blue-400/35">
      <div className="mb-4 flex items-center justify-between gap-2"><span className="rounded-lg bg-blue-400/10 p-2.5 text-blue-300"><FolderKanban size={19} /></span><span className={project.status === "active" ? "status-active" : "status-muted"}>{project.status === "active" ? "进行中" : "已归档"}</span></div>
      <h2 className="flex items-center justify-between gap-2 font-semibold text-white"><span className="truncate">{project.name}</span><ArrowUpRight size={16} className="shrink-0 text-slate-400 group-hover:text-blue-300" /></h2><p className="mt-2 line-clamp-2 text-sm leading-6 text-slate-400">{project.goal}</p>
      <div className="mt-auto flex justify-between gap-2 pt-5 text-xs text-slate-400"><span>{project.isDemo ? "演示项目" : { owner: "所有者", editor: "可编辑", viewer: "只读" }[project.role]}</span><time dateTime={project.updatedAt.toISOString()}>{formatDate(project.updatedAt)} 更新</time></div>
    </Link>)}</div> : <div className="panel py-16 text-center"><FolderKanban className="mx-auto mb-4 text-slate-500" size={30} /><h2 className="font-semibold text-white">{q ? "没有匹配的项目" : status === "archived" ? "暂无归档项目" : "暂无项目"}</h2><p className="mt-3 text-sm text-slate-400">{q ? "换个关键词或切换状态试试。" : "新建项目后，就能在这里查看和管理。"}</p></div>}
    <div className="mt-6 flex items-center justify-between gap-3 text-sm text-slate-400"><p>共 {data.total} 个项目</p><nav aria-label="项目分页" className="flex gap-4">{page > 1 && <Link href={url(status, page - 1)}>上一页</Link>}{page * data.pageSize < data.total && <Link href={url(status, page + 1)}>下一页</Link>}</nav></div>
  </>;
}
