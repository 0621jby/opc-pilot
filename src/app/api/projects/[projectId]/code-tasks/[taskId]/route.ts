import { z } from "zod";
import { apiContext } from "@/modules/auth/api-context.server";
import { handleApi, json, readJson } from "@/lib/http";
import { approvedPatch, changeCodeTask, readCodeTask } from "@/modules/software-factory/service";

type Context = { params: Promise<{ projectId: string; taskId: string }> };
const versionNumber = z.coerce.number().int().positive().max(1000);
const eventPosition = z.coerce.number().int().nonnegative().max(1_000_000);

export async function GET(request: Request, { params }: Context) {
  return handleApi(async () => {
    const { user, db } = await apiContext(request);
    const { projectId, taskId } = await params;
    const query = new URL(request.url).searchParams;
    const patchId = query.get("patch");
    if (patchId) {
      const file = await approvedPatch(db, user.id, projectId, taskId, patchId);
      return new Response(file.patch, { headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": "text/x-diff; charset=utf-8",
        "Content-Disposition": 'attachment; filename="' + file.name + '"',
        "X-Content-Type-Options": "nosniff",
        "X-OPC-Base-Commit": file.baseCommit,
      } });
    }
    const version = query.has("v") ? versionNumber.parse(query.get("v")) : undefined;
    const after = query.has("after") ? eventPosition.parse(query.get("after")) : undefined;
    return json(await readCodeTask(db, user.id, projectId, taskId, { version, after }));
  });
}

export async function PATCH(request: Request, { params }: Context) {
  return handleApi(async () => {
    const { user, db } = await apiContext(request, true);
    const { projectId, taskId } = await params;
    return json(await changeCodeTask(db, user.id, projectId, taskId, await readJson(request)));
  });
}
