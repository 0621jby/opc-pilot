import { apiContext } from "@/modules/auth/api-context.server";
import { handleApi } from "@/lib/http";
import { downloadDelivery } from "@/modules/app-delivery/service";
export async function GET(request: Request, context: { params: Promise<{ projectId: string }> }) {
  return handleApi(async () => { const { db, user } = await apiContext(request); const { projectId } = await context.params;
    const { archive, version } = await downloadDelivery(db, user.id, projectId);
    return new Response(new Uint8Array(archive), { headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="opc-app-v${version}.zip"`, "Cache-Control": "private, no-store" } }); });
}
