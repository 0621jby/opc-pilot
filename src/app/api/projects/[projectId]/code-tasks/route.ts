import { apiContext } from "@/modules/auth/api-context.server";
import { handleApi, json, readJson } from "@/lib/http";
import { codeWorkspacePage, createCodeTask, previewBinding } from "@/modules/software-factory/service";

type Context = { params: Promise<{ projectId: string }> };

export async function GET(request: Request, { params }: Context) {
  return handleApi(async () => {
    const { user, db } = await apiContext(request);
    const { projectId } = await params;
    const repository = new URL(request.url).searchParams.get("repo");
    return json(await (repository ? previewBinding(db, user.id, projectId, repository) : codeWorkspacePage(db, user.id, projectId)));
  });
}

export async function POST(request: Request, { params }: Context) {
  return handleApi(async () => {
    const { user, db } = await apiContext(request, true);
    const { projectId } = await params;
    return json(await createCodeTask(db, user.id, projectId, await readJson(request)), 201);
  });
}
