import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, BriefcaseBusiness, Pencil, Target, Terminal, Workflow } from "lucide-react";
import { requirePageUser } from "@/modules/auth/session.server";
import { getDatabase } from "@/lib/db.server";
import { getProject } from "@/modules/projects/service";
import { AppError } from "@/lib/errors";
import { ProjectActions } from "@/components/project-actions";
import { formatDate } from "@/lib/format";
import { ProjectNav } from "@/components/project-nav";
import { route } from "@/components/operations/navigation";

export default async function ProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  const user = await requirePageUser();
  const project = await getProject(getDatabase(), user.id, (await params).projectId).catch((error) => {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  });
  const active = project.status === "active";
  // A shared project never grants access to its owner's customer or finances.
  const [app, linkedDeal] = await Promise.all([
    getDatabase().appDelivery.findUnique({ where: { projectId: project.id }, select: { projectId: true } }),
    getDatabase().opsDeal.findUnique({ where: { projectId: project.id, ownerId: user.id }, select: { id: true } }),
  ]);
  const constraints = [["目标用户", project.targetUsers], ["技术偏好", project.techPreferences], ["预算约束", project.budgetConstraint], ["时间约束", project.timeConstraint]];
  return <>
    <Link href="/projects" className="mb-7 inline-flex items-center gap-2 text-sm text-slate-400 hover:text-white"><ArrowLeft size={15} />返回项目列表</Link>
    <div className="page-heading flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0"><p className="eyebrow">PROJECT WORKSPACE</p><h1 className="wrap-anywhere">{project.name}</h1><p>{formatDate(project.createdAt)} 创建 · {formatDate(project.updatedAt)} 更新{project.isDemo ? " · 演示项目" : ""}</p></div>
      <div className="flex flex-wrap items-center gap-3">{linkedDeal && <Link className="secondary-link" href={route("/dashboard", { view: "deal", id: linkedDeal.id })}><BriefcaseBusiness size={15}/>返回关联业务</Link>}<span className={active ? "status-active" : "status-muted"}>{active ? "进行中" : "已归档"}</span>{active && project.role !== "viewer" && <Link className="secondary-link" href={"/projects/" + project.id + "/edit"}><Pencil size={15} />编辑项目</Link>}</div>
    </div>
    <ProjectNav id={project.id} current="" />
    {app && <section className="panel mb-6 flex flex-wrap items-center justify-between gap-4 border-blue-400/20"><div><h2 className="font-semibold text-white">继续创建你的应用</h2><p className="mt-2 text-sm text-slate-400">查看需求确认、开发进度、运行预览和交付版本。</p></div><Link className="primary-link" href={"/projects/" + project.id + "/app"}>打开应用交付工作台</Link></section>}
    <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
      <section className="panel min-w-0"><h2 className="mb-4 flex items-center gap-2 font-semibold text-white"><Target size={18} className="text-blue-300" />项目目标</h2><p className="whitespace-pre-wrap wrap-anywhere text-sm leading-8 text-slate-300">{project.goal}</p><h2 className="mb-3 mt-8 font-semibold text-white">项目描述</h2><p className="whitespace-pre-wrap wrap-anywhere text-sm leading-7 text-slate-400">{project.description || "尚未填写项目描述。"}</p></section>
      <section className="panel min-w-0"><h2 className="mb-6 font-semibold text-white">范围与约束</h2><dl className="space-y-5">{constraints.map(([label, value]) => <div key={label}><dt className="mb-1 text-xs text-slate-400">{label}</dt><dd className="whitespace-pre-wrap wrap-anywhere text-sm leading-6 text-slate-300">{value || "未设置"}</dd></div>)}</dl></section>
    </div>
    {active && project.role !== "viewer" && <div className="mt-6 flex flex-wrap gap-3">
      <Link className="primary-link" href={"/projects/" + project.id + "/workflows"}><Workflow size={17} />进入工作流</Link>
      <Link className="secondary-link" href={"/projects/" + project.id + "/code"}><Terminal size={17} />在软件工厂开发</Link>
    </div>}
    <ProjectActions project={{ id: project.id, name: project.name, status: project.status, version: project.version, role: project.role }} />
  </>;
}
