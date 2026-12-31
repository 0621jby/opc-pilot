import type { Database } from "../lib/database";

export async function heartbeat(db: Database, id: string, provider?: "mock" | "openai") {
  await db.workerHeartbeat.upsert({
    where: { id },
    create: { id, status: "ready", provider },
    update: { lastSeen: new Date(), status: "ready", provider },
  });
}
