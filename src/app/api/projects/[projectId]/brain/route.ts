import { apiContext } from "@/modules/auth/api-context.server";
import { handleApi, json, readJson } from "@/lib/http";
import { createMemory, listMemories } from "@/modules/brain/service";

type Context = { params: Promise<{ projectId: string }> };
export async function GET(request: Request, { params }: Context) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request);
    return json(await listMemories(db, user.id, (await params).projectId));
  });
}
export async function POST(request: Request, { params }: Context) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request, true);
    return json(await createMemory(db, user.id, (await params).projectId, await readJson(request, 24000)), 201);
  });
}
