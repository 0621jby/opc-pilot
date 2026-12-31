import { apiContext } from "@/modules/auth/api-context.server";
import { handleApi, json, readJson } from "@/lib/http";
import { createDelivery } from "@/modules/app-delivery/service";

export async function POST(request: Request) {
  return handleApi(async () => { const { db, user } = await apiContext(request, true);
    return json(await createDelivery(db, user.id, await readJson(request)), 201); });
}
