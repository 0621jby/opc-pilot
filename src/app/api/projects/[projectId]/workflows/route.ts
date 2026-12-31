import { apiContext } from "@/modules/auth/api-context.server";
import { handleApi, json, readJson } from "@/lib/http";
import { listWorkflows } from "@/modules/workflows/read";
import { startWorkflow, workflowOptions } from "@/modules/workflows/service";

type Context = { params: Promise<{ projectId: string }> };
export async function GET(request: Request, { params }: Context) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request);
    const { projectId } = await params;
    const [workflows, options] = await Promise.all([listWorkflows(db, user.id, projectId), workflowOptions(db, projectId, user.id)]);
    return json({ workflows, options });
  });
}
export async function POST(request: Request, { params }: Context) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request, true);
    return json(await startWorkflow(db, user.id, (await params).projectId, await readJson(request)), 202);
  });
}
