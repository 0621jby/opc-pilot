import { apiContext } from "@/modules/auth/api-context.server";
import { handleApi, json, readJson } from "@/lib/http";
import { createArtifact, listArtifacts } from "@/modules/artifacts/service";

type Context = { params: Promise<{ projectId: string }> };
export async function GET(request: Request, { params }: Context) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request);
    return json(await listArtifacts(db, user.id, (await params).projectId));
  });
}
export async function POST(request: Request, { params }: Context) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request, true);
    return json(await createArtifact(db, user.id, (await params).projectId, await readJson(request, 205000)), 201);
  });
}
