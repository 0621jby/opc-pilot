import { describe, expect, it } from "vitest";
import { parseAuthConfig, signUpSchema } from "../../src/modules/auth/config";
import { projectFields, projectMutation } from "../../src/modules/projects/schema";
import { handleApi, readJson, requireOrigin } from "../../src/lib/http";

describe("authentication configuration", () => {
  it.each([undefined, "short", "replace-with-generated-secret-at-least-32-characters"])("rejects missing, short or example secrets", (secret) => {
    expect(() => parseAuthConfig({ AUTH_SECRET: secret, APP_URL: "https://opc.example.com" })).toThrow();
  });
  it("requires HTTPS for nonlocal authentication", () => {
    expect(() => parseAuthConfig({ AUTH_SECRET: "x".repeat(48), APP_URL: "http://opc.example.com" })).toThrow();
    expect(parseAuthConfig({ AUTH_SECRET: "x".repeat(48), APP_URL: "http://localhost:3000" }).APP_URL).toBe("http://localhost:3000");
  });
  it("rejects weak signup passwords and normalizes email", () => {
    expect(() => signUpSchema.parse({ name: "User", email: "user@example.com", password: "short" })).toThrow();
    expect(signUpSchema.parse({ name: " User ", email: "USER@example.com", password: "long-test-password" })).toMatchObject({ name: "User", email: "user@example.com" });
  });
});

describe("HTTP security boundary", () => {
  const request = (origin?: string, site?: string) => new Request("https://opc.example.com/api/projects", { method: "POST", headers: { ...(origin ? { origin } : {}), ...(site ? { "sec-fetch-site": site } : {}) } });
  it.each([undefined, "null", "https://evil.example.com", "https://opc.example.com.evil.test"])("rejects untrusted Origin %s", (origin) => {
    expect(() => requireOrigin(request(origin), "https://opc.example.com")).toThrow();
  });
  it("accepts exact origins but rejects cross-site context", () => {
    expect(() => requireOrigin(request("https://opc.example.com"), "https://opc.example.com")).not.toThrow();
    expect(() => requireOrigin(request("https://opc.example.com", "cross-site"), "https://opc.example.com")).toThrow();
  });
  it("bounds streaming bodies without trusting content-length", async () => {
    const req = new Request("http://localhost", { method: "POST", headers: { "content-type": "application/json", "content-length": "1" }, body: JSON.stringify({ value: "x".repeat(100) }) });
    await expect(readJson(req, 20)).rejects.toMatchObject({ status: 413 });
  });
  it("rejects invalid JSON and form requests", async () => {
    await expect(readJson(new Request("http://localhost", { method: "POST", headers: { "content-type": "application/json" }, body: "{" }))).rejects.toMatchObject({ status: 400 });
    await expect(readJson(new Request("http://localhost", { method: "POST", body: "name=test" }))).rejects.toMatchObject({ status: 415 });
  });
  it("does not expose database exceptions", async () => {
    const response = await handleApi(async () => { throw new Error("postgresql://user:private-secret@host/db"); });
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("private-secret");
  });
});

describe("project input boundary", () => {
  it("rejects client-supplied ownership and status", () => {
    for (const injected of [{ userId: "other" }, { workspaceId: "other" }, { status: "deleted" }, { isDemo: true }]) {
      expect(() => projectFields.parse({ name: "Project", goal: "Goal", ...injected })).toThrow();
    }
  });
  it("requires explicit optimistic concurrency versions", () => {
    expect(() => projectMutation.parse({ action: "archive" })).toThrow();
    expect(() => projectMutation.parse({ action: "update", version: 0, data: { name: "Project", goal: "Goal" } })).toThrow();
  });
});
