import { describe, expect, it } from "vitest";
import { parseServerEnv } from "../../src/lib/env";

describe("server configuration", () => {
  it("defaults to mock without requiring a model key", () => {
    expect(parseServerEnv({ DATABASE_URL: "postgresql://opc:secret@localhost/opc" }).AI_PROVIDER).toBe("mock");
  });
  it("refuses non-PostgreSQL databases", () => {
    expect(() => parseServerEnv({ DATABASE_URL: "https://example.com" })).toThrow("DATABASE_URL");
  });
  it("does not reveal invalid connection secrets", () => {
    try { parseServerEnv({ DATABASE_URL: "invalid://secret-value" }); }
    catch (error) { expect(String(error)).not.toContain("secret-value"); return; }
    throw new Error("Expected configuration rejection");
  });
  it("rejects unavailable providers instead of silently falling back to mock", () => {
    expect(() => parseServerEnv({ DATABASE_URL: "postgres://localhost/opc", AI_PROVIDER: "live" })).toThrow("AI_PROVIDER");
  });
  it.each(["0", "-1", "100000", "abc"])("rejects unsafe polling interval %s", (value) => {
    expect(() => parseServerEnv({ DATABASE_URL: "postgres://localhost/opc", WORKER_POLL_INTERVAL_MS: value })).toThrow("WORKER_POLL_INTERVAL_MS");
  });
});
