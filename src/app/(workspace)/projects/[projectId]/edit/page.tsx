import { notFound, redirect } from "next/navigation";
import { requirePageUser } from "@/modules/auth/session.server";
import { getDatabase } from "@/lib/db.server";
import { getProject } from "@/modules/projects/service";
import { AppError } from "@/lib/errors";
import { ProjectForm } from "@/components/project-form";

export default async function EditProject({ params }: { params: Promise<{ projectId: string }> }) {
  const user = await requirePageUser();
  const project = await getProject(getDatabase(), user.id, (await params).projectId).catch((error) => {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  });
  if (project.role === "viewer" || project.status !== "active") redirect("/projects/" + project.id);
  const { id, version, name, goal, description, targetUsers, techPreferences, budgetConstraint, timeConstraint } = project;
  return <><div className="page-heading"><p className="eyebrow">PROJECT DETAILS</p><h1>编辑项目</h1><p>更新项目目标和约束，让后续工作保持一致。</p></div><ProjectForm project={{ id, version, name, goal, description, targetUsers, techPreferences, budgetConstraint, timeConstraint }} /></>;
}
