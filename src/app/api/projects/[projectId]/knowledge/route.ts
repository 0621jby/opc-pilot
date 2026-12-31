import { apiContext } from "@/modules/auth/api-context.server";
import { handleApi, json, readBytes } from "@/lib/http";
import { addKnowledge, browseKnowledge } from "@/modules/knowledge/service";
import { documentName, maxUploadBytes } from "@/modules/knowledge/parse";
import { consumeQuota } from "@/modules/auth/rate-limit";

export const runtime = "nodejs";
type Context = { params: Promise<{ projectId: string }> };
export async function GET(request: Request, { params }: Context) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request);
    const query = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 160);
    return json(await browseKnowledge(db, user.id, (await params).projectId, query));
  });
}
export async function POST(request: Request, { params }: Context) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request, true);
    await consumeQuota(db, "knowledge-upload", user.id, 8);
    const filename = documentName(request.headers.get("x-file-name"));
    const bytes = await readBytes(request, maxUploadBytes);
    return json(await addKnowledge(db, user.id, (await params).projectId, filename, bytes), 201);
  });
}
