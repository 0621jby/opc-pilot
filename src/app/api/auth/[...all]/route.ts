import { z } from "zod";
import { getDatabase } from "@/lib/db.server";
import { AppError } from "@/lib/errors";
import { handleApi, readJson, requireOrigin } from "@/lib/http";
import { getAuth } from "@/modules/auth/auth.server";
import { parseAuthConfig, signInSchema, signUpSchema } from "@/modules/auth/config";
import { consumeQuota } from "@/modules/auth/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// This application uses signed HttpOnly cookies only. The auth library also
// supports bearer clients and includes their token in successful JSON results.
async function cookieOnly(response: Response, path: string) {
  if (!response.ok) {
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
  const data = await response.json();
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  for (const cookie of response.headers.getSetCookie()) headers.append("Set-Cookie", cookie);
  const user = data?.user ? { id: data.user.id, name: data.user.name, email: data.user.email, emailVerified: data.user.emailVerified } : null;
  if (path === "/sign-out") return Response.json({ success: true }, { headers });
  if (path === "/get-session") return Response.json(user ? { user, session: { expiresAt: data.session.expiresAt } } : null, { headers });
  return Response.json({ user }, { status: response.status, headers });
}

export async function GET(request: Request) {
  return handleApi(async () => {
    if (new URL(request.url).pathname !== "/api/auth/get-session") throw new AppError(404, "NOT_FOUND", "接口不存在。");
    return cookieOnly(await getAuth().handler(request), "/get-session");
  });
}

export async function POST(request: Request) {
  return handleApi(async () => {
    const config = parseAuthConfig(process.env);
    requireOrigin(request, config.APP_URL);
    const path = new URL(request.url).pathname.slice("/api/auth".length);
    if (!["/sign-in/email", "/sign-up/email", "/sign-out"].includes(path)) throw new AppError(404, "NOT_FOUND", "接口不存在。");
    const db = getDatabase();
    // Logout must remain available even when unauthenticated callers exhaust
    // the public authentication quota. Better Auth revokes only this session.
    if (path !== "/sign-out") await consumeQuota(db, "auth-global", path, 120);
    const raw = path === "/sign-out" && !request.body ? {} : await readJson(request);
    const body = path === "/sign-in/email" ? signInSchema.parse(raw) : path === "/sign-up/email" ? signUpSchema.parse(raw) : z.object({}).strict().parse(raw);
    if ("email" in body) await consumeQuota(db, "auth-email", body.email, 12);
    const headers = new Headers(request.headers);
    headers.delete("content-length");
    const response = await getAuth().handler(new Request(request.url, { method: "POST", headers, body: JSON.stringify(body) }));
    return cookieOnly(response, path);
  });
}
