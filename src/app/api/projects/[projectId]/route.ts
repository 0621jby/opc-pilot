import { handleApi, json, readJson } from "@/lib/http";
import { apiContext } from "@/modules/auth/api-context.server";
import { getProject, mutateProject } from "@/modules/projects/service";

type Context = { params: Promise<{ projectId: string }> };
export async function GET(request: Request, context: Context) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request);
    return json(await getProject(db, user.id, (await context.params).projectId));
  });
}
export async function PATCH(request: Request, context: Context) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request, true);
    return json(await mutateProject(db, user.id, (await context.params).projectId, await readJson(request, 65536)));
  });
}
export async function DELETE(request: Request, context: Context) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request, true);
    await mutateProject(db, user.id, (await context.params).projectId, await readJson(request), true);
    return json({ deleted: true });
  });
}
