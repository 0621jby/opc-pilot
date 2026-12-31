import { test, expect, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createDatabase } from "../../src/lib/database";

const base = process.env.E2E_BASE_URL!;
const origin = { Origin: base };
const password = "Local-QA-" + randomUUID();
const fields = { name: "私有验证项目", goal: "持久化与访问隔离" };
async function signup(client: APIRequestContext, name: string) {
  const email = randomUUID() + "@opc.invalid";
  const response = await client.post("/api/auth/sign-up/email", { headers: origin, data: { name, email, password } });
  expect(response.status()).toBe(200);
  expect(response.headers()["set-cookie"]).toMatch(/httponly/i);
  expect(response.headers()["set-cookie"]).toMatch(/samesite=lax/i);
  const body = await response.json();
  expect(body).not.toHaveProperty("token");
  return { email, userId: body.user.id as string };
}

test("authentication rejects CSRF and revokes logged out or expired sessions", async ({ request }) => {
  expect((await request.get("/api/projects")).status()).toBe(401);
  expect((await request.get("/api/dashboard")).status()).toBe(401);
  expect((await request.post("/api/auth/sign-up/email", { headers: { Origin: "https://foreign.invalid" }, data: { name: "QA", email: "qa@opc.invalid", password } })).status()).toBe(403);
  expect((await request.post("/api/auth/reset-password", { headers: origin, data: {} })).status()).toBe(404);
  const { email, userId } = await signup(request, "QA account");
  const session = await (await request.get("/api/auth/get-session")).json();
  expect(session.user.id).toBe(userId);
  expect(session.session).not.toHaveProperty("token");
  const { cookies } = await request.storageState();
  const credentials = cookies.map((cookie) => cookie.name + "=" + cookie.value).join("; ");
  expect((await request.post("/api/auth/sign-out", { headers: origin, data: {} })).status()).toBe(200);
  expect((await request.get("/api/projects", { headers: { Cookie: credentials } })).status()).toBe(401);
  expect((await request.post("/api/auth/sign-in/email", { headers: origin, data: { email, password: "incorrect-password" } })).status()).toBe(401);
  expect((await request.post("/api/auth/sign-in/email", { headers: origin, data: { email, password } })).status()).toBe(200);
  expect((await request.get("/api/projects")).status()).toBe(200);
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !/^\/opc_test_[a-f0-9]{32}$/.test(new URL(url).pathname)) throw new Error("Run with the isolated E2E runner");
  const db = createDatabase(url);
  try { await db.session.updateMany({ where: { userId }, data: { expiresAt: new Date(0) } }); }
  finally { await db.$disconnect(); }
  expect((await request.get("/api/projects")).status()).toBe(401);
});

test("two accounts cannot see, edit or delete each other's projects", async ({ playwright }) => {
  const a = await playwright.request.newContext({ baseURL: base });
  const b = await playwright.request.newContext({ baseURL: base });
  try {
    const owner = await signup(a, "项目所有者");
    await signup(b, "另一位用户");
    expect((await a.post("/api/projects", { headers: origin, data: { ...fields, userId: owner.userId } })).status()).toBe(400);
    expect((await a.post("/api/projects", { headers: { Origin: "https://foreign.invalid" }, data: fields })).status()).toBe(403);
    const created = await a.post("/api/projects", { headers: origin, data: fields });
    expect(created.status()).toBe(201);
    const project = await created.json();
    const path = "/api/projects/" + project.id;
    expect((await b.get(path)).status()).toBe(404);
    expect((await b.patch(path, { headers: origin, data: { action: "archive", version: 1 } })).status()).toBe(404);
    expect((await b.delete(path, { headers: origin, data: { confirmation: project.name, version: 1 } })).status()).toBe(404);
    expect(await (await b.get("/api/projects")).json()).toMatchObject({ total: 0, projects: [] });
    expect(await (await b.get("/api/dashboard")).json()).toMatchObject({ stats: { total: 0 }, activities: [] });
    const foreignPage = await b.get("/projects/" + project.id);
    const html = await foreignPage.text();
    expect(html).toContain("找不到此项目");
    expect(html).not.toContain(project.name);
    expect(await (await a.get(path)).json()).toMatchObject({ ...fields, version: 1 });
    const dashboard = await a.get("/api/dashboard");
    expect(dashboard.headers()["cache-control"]).toContain("no-store");
    expect(await dashboard.json()).toMatchObject({ stats: { total: 1, active: 1 } });
  } finally { await a.dispose(); await b.dispose(); }
});
