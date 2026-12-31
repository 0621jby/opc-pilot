import "dotenv/config";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { createDatabase } from "../lib/database";
import { parseServerEnv } from "../lib/env";
import { heartbeat } from "./heartbeat";
import { registerAgents } from "../modules/agents/registry";
import { getExecutionProviders, processNext } from "../modules/workflows/execute";
import { runCodeQueue } from "../modules/software-factory/queue";
import { runDeliveryQueue } from "../modules/app-delivery/worker";

async function main() {
  const env = parseServerEnv(process.env);
  const db = createDatabase(env.DATABASE_URL);
  const id = `worker-${randomUUID()}`;
  const abort = new AbortController();
  const stop = () => abort.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const single = process.argv.includes("--once");
  const providers = getExecutionProviders(process.env);
  const provider = providers.live ? "openai" : "mock";
  let heartbeatTimer: NodeJS.Timeout | undefined;
  try {
    if (!single) await db.$transaction(registerAgents, { timeout: 15000 });
    await heartbeat(db, id, provider);
    console.info(JSON.stringify({ event: "worker.ready", id, provider, concurrency: env.WORKER_CONCURRENCY, checkOnly: single }));
    if (single) return;
    if (env.AI_PROVIDER === "openai" && !providers.live) console.error(JSON.stringify({ event: "provider.configuration_missing", provider: "openai" }));
    heartbeatTimer = setInterval(() => {
      void heartbeat(db, id, provider).catch(() => console.error(JSON.stringify({ event: "worker.heartbeat_failed", id })));
    }, 15000);
    const agentSlots = Array.from({ length: env.WORKER_CONCURRENCY }, async () => {
      while (!abort.signal.aborted) {
        try { if (await processNext(db, id, providers, abort.signal)) continue; }
        catch { console.error(JSON.stringify({ event: "worker.tick_failed", id })); }
        await setTimeout(env.WORKER_POLL_INTERVAL_MS, undefined, { signal: abort.signal }).catch(() => {});
      }
    });
    await Promise.all([...agentSlots, runCodeQueue(db, id, abort.signal), runDeliveryQueue(db, id, abort.signal)]);
  } finally {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    await db.workerHeartbeat.updateMany({ where: { id }, data: { status: "stopped" } }).catch(() => {});
    await db.$disconnect();
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}

main().catch(() => {
  console.error(JSON.stringify({ event: "worker.failed", message: "Check configuration, database and migrations." }));
  process.exitCode = 1;
});
