import { apiContext } from "@/modules/auth/api-context.server";
import { handleApi, json, readJson } from "@/lib/http";
import { deliveryPage, mutateDelivery } from "@/modules/app-delivery/service";
type Context = { params: Promise<{ projectId: string }> };
export async function GET(request: Request, context: Context) {
  return handleApi(async () => { const { db, user } = await apiContext(request); const { projectId } = await context.params;
    return json(await deliveryPage(db, user.id, projectId)); });
}
export async function POST(request: Request, context: Context) {
  return handleApi(async () => { const { db, user } = await apiContext(request, true); const { projectId } = await context.params;
    return json(await mutateDelivery(db, user.id, projectId, await readJson(request, 30000))); });
}
