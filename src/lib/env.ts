import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().url().refine((value) => {
    const protocol = new URL(value).protocol;
    return protocol === "postgres:" || protocol === "postgresql:";
  }, "A PostgreSQL connection is required"),
  AI_PROVIDER: z.enum(["mock", "openai"]).default("mock"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(1000).max(60000).default(5000),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(2),
});

export function parseServerEnv(input: Record<string, string | undefined>) {
  const result = schema.safeParse(input);
  if (!result.success) {
    // Never include submitted values, which may contain connection credentials.
    const fields = [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
    throw new Error(`Invalid server configuration: ${fields.join(", ")}`);
  }
  return result.data;
}
