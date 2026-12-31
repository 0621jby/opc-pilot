import { requirePageUser } from "@/modules/auth/session.server";
import { getDatabase } from "@/lib/db.server";
import { getProject } from "@/modules/projects/service";
import { AppWorkbench } from "@/components/app-delivery/workbench";
import { ProjectNav } from "@/components/project-nav";
import Link from "next/link";
export default async function AppPage({ params }: { params: Promise<{ projectId: string }> }) {
  const user = await requirePageUser(); const { projectId } = await params;
  const db = getDatabase();
  const project = await getProject(db, user.id, projectId);
  if (!await db.appDelivery.findUnique({ where: { projectId }, select: { projectId: true } })) return <>
    <div className="page-heading"><h1>{project.name}</h1><p>应用交付</p></div>
    <ProjectNav id={projectId} current="/app" />
    <section className="panel space-y-4"><h2 className="font-semibold text-white">选择下一步</h2>
      <p className="text-sm leading-6 text-slate-300">这个项目可以通过代码工作台继续开发已有仓库。从想法创建应用会建立一个独立的新项目，保留当前项目的全部资料。</p>
      <div className="flex flex-wrap gap-3"><Link className="primary-link" href={`/projects/${projectId}/code`}>继续开发当前项目</Link><Link className="secondary-link" href="/projects/new">从想法创建新应用</Link></div>
    </section>
  </>;
  return <AppWorkbench projectId={projectId} />;
}
