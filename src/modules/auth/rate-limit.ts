import { createHash } from "node:crypto";
import type { Database } from "../../lib/database";
import { AppError } from "../../lib/errors";

export async function consumeQuota(db: Database, scope: string, identity: string, max: number, seconds = 60) {
  const key = `${scope}:${createHash("sha256").update(identity).digest("hex")}`;
  const result = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO "rate_limit_buckets" ("key", "count", "resetAt")
    VALUES (${key}, 1, NOW() + (${seconds} * INTERVAL '1 second'))
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "rate_limit_buckets"."resetAt" <= NOW() THEN 1 ELSE LEAST("rate_limit_buckets"."count" + 1, 1000000) END,
      "resetAt" = CASE WHEN "rate_limit_buckets"."resetAt" <= NOW() THEN NOW() + (${seconds} * INTERVAL '1 second') ELSE "rate_limit_buckets"."resetAt" END
    RETURNING "count"`;
  if (result[0].count > max) throw new AppError(429, "RATE_LIMITED", "操作过于频繁，请稍后再试。");
}
