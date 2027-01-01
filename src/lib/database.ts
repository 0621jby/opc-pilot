import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";

// Prisma also fans out related reads inside a single transaction. pg requires
// those queries to run one at a time on its checked-out connection. Keep a
// separate queue per transaction, leaving pooled and cross-transaction reads free.
class TransactionPg extends PrismaPg {
  override async connect() {
    const adapter = await super.connect();
    const begin = adapter.startTransaction.bind(adapter);
    adapter.startTransaction = async (level) => {
      const tx = await begin(level);
      let tail = Promise.resolve();
      function serial<Args extends unknown[], Result>(fn: (...args: Args) => Promise<Result>) {
        return (...args: Args) => {
          const result = tail.then(() => fn(...args));
          // Preserve the original rejection for Prisma. A failed statement must
          // not prevent rollback from running after queued statements drain.
          tail = result.then(() => {}, () => {});
          return result;
        };
      }
      tx.queryRaw = serial(tx.queryRaw.bind(tx));
      tx.executeRaw = serial(tx.executeRaw.bind(tx));
      tx.commit = serial(tx.commit.bind(tx));
      tx.rollback = serial(tx.rollback.bind(tx));
      return tx;
    };
    return adapter;
  }
}

// This module is shared by server code, CLI tools and the Worker. Client-facing
// imports must use neither this module nor credentials. Web uses db.server.ts.
export function createDatabase(connectionString: string) {
  return new PrismaClient({
    adapter: new TransactionPg({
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
