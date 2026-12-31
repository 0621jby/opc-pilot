import { handleApi, json } from "@/lib/http";
import { apiContext } from "@/modules/auth/api-context.server";
import { getDashboard } from "@/modules/projects/service";

export async function GET(request: Request) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request);
    return json(await getDashboard(db, user.id));
  });
}
