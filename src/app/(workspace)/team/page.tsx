import Link from "next/link";
import { Bot, ArrowUpRight } from "lucide-react";
import { getDatabase } from "@/lib/db.server";
import { requirePageUser } from "@/modules/auth/session.server";
import { agentCatalog } from "@/modules/agents/catalog";
import { readableProjects } from "@/modules/projects/service";
import { taskStatusLabels } from "@/modules/workflows/labels";
import { formatDate } from "@/lib/format";

export default async function TeamPage() {
  const user = await requirePageUser();
  const db = getDatabase();
  const scope = { project: readableProjects(user.id) };
  const [registered, tasks, projects] = await Promise.all([
    db.agent.findMany({ select: { id: true, enabled: true, prompts: { orderBy: { version: "desc" }, select: { version: true } } } }),
    db.task.findMany({
      where: { workflow: scope }, orderBy: { updatedAt: "desc" }, take: 100,
      select: { id: true, workflowId: true, projectId: true, agentId: true, title: true, status: true, updatedAt: true,
        workflow: { select: { mode: true } },
      },
    }),
    db.project.findMany({ where: { ...readableProjects(user.id), status: "active" }, select: { id: true, name: true }, orderBy: { updatedAt: "desc" }, take: 6 }),
  ]);
  return <>
    <div className="page-heading"><h1>AI 员工中心</h1><p>查看岗位分工和项目内的执行记录。运行新任务时先选择项目。</p></div>
    {projects.length > 0 && <section className="panel mb-5">
      <h2 className="mb-3 text-sm font-medium text-white">选择项目执行</h2>
      <div className="flex flex-wrap gap-2">{projects.map(({ id, name }) => <Link key={id} href={"/projects/" + id + "/workflows"} className="secondary-link">{name}<ArrowUpRight size={14} /></Link>)}</div>
    </section>}
    <div className="grid items-start gap-4 lg:grid-cols-2 xl:grid-cols-3">{agentCatalog.map((agent) => {
      const registration = registered.find(({ id }) => id === agent.id);
      const own = tasks.filter(({ agentId }) => agentId === agent.id);
      const running = own.filter(({ status }) => status === "running").length;
      return <section key={agent.id} className="panel min-w-0">
        <div className="flex items-center justify-between"><Bot size={24} className="text-blue-300" /><span className={running ? "status-active" : "status-muted"}>{running ? running + " 个任务执行中" : registration?.enabled ? "可分配" : "待初始化"}</span></div>
        <h2 className="mt-4 font-semibold text-white">{agent.name}</h2><p className="mt-1 text-sm text-slate-400">{agent.role}</p><p className="mt-2 text-xs text-slate-400">{agent.id}{registration?.prompts.length ? " · 提示词 " + registration.prompts.map(({ version }) => "v" + version).join(" / ") : ""}</p>
        {own.length > 0 && <details className="mt-4 border-t border-white/8 pt-3"><summary className="cursor-pointer text-sm text-blue-200">最近任务</summary>
          <ul className="mt-3 space-y-2">{own.slice(0, 5).map((task) => <li key={task.id}><Link href={"/projects/" + task.projectId + "/workflows/" + task.workflowId + "#task-" + task.id} className="text-sm text-slate-200 hover:text-blue-200">{task.title}</Link><p className="text-xs text-slate-400">{taskStatusLabels[task.status]} · {formatDate(task.updatedAt)}{task.workflow.mode === "mock" ? " · 演示" : ""}</p></li>)}</ul>
        </details>}
      </section>;
    })}</div>
  </>;
}
