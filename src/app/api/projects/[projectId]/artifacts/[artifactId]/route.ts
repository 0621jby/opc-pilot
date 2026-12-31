import { z } from "zod";
import { apiContext } from "@/modules/auth/api-context.server";
import { handleApi, json, readJson } from "@/lib/http";
import { copyArtifact, editArtifact, getArtifact } from "@/modules/artifacts/service";
import { markdownExport } from "@/modules/artifacts/export";

type Context = { params: Promise<{ projectId: string; artifactId: string }> };
export async function GET(request: Request, { params }: Context) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request);
    const { projectId, artifactId } = await params;
    const url = new URL(request.url);
    const v = z.coerce.number().int().positive().optional().parse(url.searchParams.get("v") ?? undefined);
    const document = await getArtifact(db, user.id, projectId, artifactId, v);
    if (url.searchParams.get("format") === "md") {
      return new Response(markdownExport(document), {
        headers: {
          "Content-Type": "text/markdown; charset=UTF-8", "Cache-Control": "private, no-store",
          "Content-Disposition": 'attachment; filename="opc-' + document.item.type + '-v' + document.version.version + '.md"',
        },
      });
    }
    return json(document);
  });
}
export async function PATCH(request: Request, { params }: Context) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request, true);
    const { projectId, artifactId } = await params;
    return json(await editArtifact(db, user.id, projectId, artifactId, await readJson(request, 205000)));
  });
}
export async function POST(request: Request, { params }: Context) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request, true);
    const { projectId, artifactId } = await params;
    return json(await copyArtifact(db, user.id, projectId, artifactId, await readJson(request)), 201);
  });
}
