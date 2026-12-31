import { apiContext } from "@/modules/auth/api-context.server";
import { handleApi, json, readJson } from "@/lib/http";
import { decideReview } from "@/modules/approvals/service";

type Context = { params: Promise<{ projectId: string; approvalId: string }> };
export async function POST(request: Request, { params }: Context) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request, true);
    const { projectId, approvalId } = await params;
    return json(await decideReview(db, user.id, projectId, approvalId, await readJson(request)));
  });
}
