import { requirePageUser } from "@/modules/auth/session.server";
import { ProjectForm } from "@/components/project-form";
import { NewApp } from "@/components/app-delivery/new-app";
import { getCodexSetup, workbenchConfig } from "@/modules/software-factory/setup";

export default async function NewProject() {
  await requirePageUser();
  const { config, unavailable } = workbenchConfig();
  const available = !unavailable && process.env.OPC_WORKBENCH_BINDINGS_FILE && await getCodexSetup(config) === "saved";
  return <>
    <div className="page-heading"><h1>创建一个新项目</h1></div>
    {available && <><NewApp /><h2 className="mb-4 text-lg font-semibold text-white">建立研发规划项目</h2></>}
    <ProjectForm />
  </>;
}
