import { apiContext } from "@/modules/auth/api-context.server";
import { handleApi, json } from "@/lib/http";
import { removeKnowledge } from "@/modules/knowledge/service";

type Context = { params: Promise<{ projectId: string; documentId: string }> };
export async function DELETE(request: Request, { params }: Context) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request, true);
    const { projectId, documentId } = await params;
    return json(await removeKnowledge(db, user.id, projectId, documentId));
  });
}
