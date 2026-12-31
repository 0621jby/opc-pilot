import "dotenv/config";
import { createDatabase } from "../src/lib/database";
import { parseServerEnv } from "../src/lib/env";
import { seedCatalog, seedDemo } from "./seed-data";

const demo = process.argv.includes("--demo");
if (demo && process.env.NODE_ENV === "production") {
  throw new Error("Demo seeding is disabled in production.");
}
const db = createDatabase(parseServerEnv(process.env).DATABASE_URL);
try {
  await seedCatalog(db);
  if (demo) await seedDemo(db);
  console.info(demo ? "Catalog and clearly marked demo data seeded. No AI tasks executed." : "Disabled Agent catalog seeded. No demo business data created.");
} finally {
  await db.$disconnect();
}
