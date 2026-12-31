import { apiContext } from "@/modules/auth/api-context.server";
import { handleApi, json, readJson } from "@/lib/http";
import { changeMemory } from "@/modules/brain/service";

type Context = { params: Promise<{ projectId: string; memoryId: string }> };
export async function PATCH(request: Request, { params }: Context) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request, true);
    const { projectId, memoryId } = await params;
    return json(await changeMemory(db, user.id, projectId, memoryId, await readJson(request, 28000)));
  });
}
