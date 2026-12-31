import type { Database } from "./database";

export async function databaseReady(db: Database) {
  // Check an application table, not just the server connection: an unmigrated
  // database must not be reported as ready.
  await db.workerHeartbeat.findFirst({ select: { provider: true } });
  await db.opsDeal.findFirst({ select: { id: true } });
}
