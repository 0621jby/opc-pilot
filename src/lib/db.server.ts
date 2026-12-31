import "server-only";
import { createDatabase, type Database } from "./database";
import { parseServerEnv } from "./env";

const globalDatabase = globalThis as typeof globalThis & { opcDatabase?: Database };

export function getDatabase() {
  if (!globalDatabase.opcDatabase) {
    globalDatabase.opcDatabase = createDatabase(parseServerEnv(process.env).DATABASE_URL);
  }
  return globalDatabase.opcDatabase;
}
