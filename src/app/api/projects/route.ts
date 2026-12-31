import { handleApi, json, readJson } from "@/lib/http";
import { apiContext } from "@/modules/auth/api-context.server";
import { createProject, listProjects } from "@/modules/projects/service";

export async function GET(request: Request) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request);
    return json(await listProjects(db, user.id, Object.fromEntries(new URL(request.url).searchParams)));
  });
}
export async function POST(request: Request) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request, true);
    return json(await createProject(db, user.id, await readJson(request, 65536)), 201);
  });
}
