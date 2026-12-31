import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { createLocalPostgres } from "./postgres-runtime";
import { ensureAuthSecret } from "./auth-env";

// Development helper only. No system users/services, no remote connections.
if (process.env.NODE_ENV === "production") throw new Error("Local database helper is development-only.");
const localDir = resolve(".local");
const databaseDir = resolve(localDir, "postgres");
const configPath = resolve(localDir, "postgres-config.json");
await mkdir(localDir, { recursive: true });
const config = existsSync(configPath)
  ? JSON.parse(await readFile(configPath, "utf8")) as { password: string }
  : { password: randomBytes(32).toString("hex") };
if (!existsSync(configPath)) await writeFile(configPath, JSON.stringify(config), { mode: 0o600, flag: "wx" });
const postgres = await createLocalPostgres(localDir, config.password);
let started = false;
try {
  if (!existsSync(resolve(databaseDir, "PG_VERSION"))) await postgres.initialise();
  await postgres.start();
  started = true;
  const client = postgres.getPgClient();
  await client.connect();
  try {
    const result = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", ["opc_pilot"]);
    if (result.rowCount === 0) await client.query('CREATE DATABASE "opc_pilot"');
  } finally { await client.end(); }
  const envPath = resolve(".env");
  if (!existsSync(envPath)) {
    await writeFile(envPath, `DATABASE_URL=postgresql://opc:${config.password}@127.0.0.1:55432/opc_pilot\nAI_PROVIDER=mock\nAPP_URL=http://localhost:3000\nWORKER_POLL_INTERVAL_MS=5000\n`, { mode: 0o600, flag: "wx" });
    console.info("Created ignored .env with generated local credentials.");
  } else {
    console.info("Existing .env preserved. Ensure it points to your intended database.");
  }
  await ensureAuthSecret();
  console.info("PostgreSQL ready on 127.0.0.1:55432. Data persists in .local/postgres. Ctrl+C stops it.");
  await new Promise<void>((done) => {
    const keepAlive = setInterval(() => {}, 30000);
    const stop = () => { clearInterval(keepAlive); done(); };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
} finally {
  if (started) await postgres.stop();
  await postgres.dispose();
}
