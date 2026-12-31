import { apiContext } from "@/modules/auth/api-context.server";
import { handleApi, json } from "@/lib/http";

export async function GET(request: Request) {
  return handleApi(async () => {
    const { db } = await apiContext(request);
    const workers = await db.workerHeartbeat.findMany({
      where: { provider: { in: ["mock", "openai"] }, status: "ready", lastSeen: { gte: new Date(Date.now() - 125000) } },
      select: { provider: true }, distinct: ["provider"],
    });
    return workers.length ? json({ status: "ready", live: workers.some(({ provider }) => provider === "openai") }) : json({ status: "unavailable" }, 503);
  });
}
