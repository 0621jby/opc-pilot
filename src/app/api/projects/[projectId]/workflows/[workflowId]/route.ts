import { apiContext } from "@/modules/auth/api-context.server";
import { handleApi, json, readJson } from "@/lib/http";
import { getWorkflow } from "@/modules/workflows/read";
import { changeWorkflow } from "@/modules/workflows/service";

type Context = { params: Promise<{ projectId: string; workflowId: string }> };
export async function GET(request: Request, { params }: Context) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request);
    const { projectId, workflowId } = await params;
    return json(await getWorkflow(db, user.id, projectId, workflowId));
  });
}
export async function PATCH(request: Request, { params }: Context) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request, true);
    const { projectId, workflowId } = await params;
    return json(await changeWorkflow(db, user.id, projectId, workflowId, await readJson(request)));
  });
}
