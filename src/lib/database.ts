import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";

// This module is shared by server code, CLI tools and the Worker. Client-facing
// imports must use neither this module nor credentials. Web uses db.server.ts.
export function createDatabase(connectionString: string) {
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString,
      max: 5,
      connectionTimeoutMillis: 3000,
      idleTimeoutMillis: 10000,
      statement_timeout: 5000,
    }),
    log: [],
  });
}

export type Database = ReturnType<typeof createDatabase>;
