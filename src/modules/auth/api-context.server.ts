import "server-only";
import { getDatabase } from "../../lib/db.server";
import { requireOrigin } from "../../lib/http";
import { parseAuthConfig } from "./config";
import { requireApiUser } from "./session.server";
import { consumeQuota } from "./rate-limit";

export async function apiContext(request: Request, write = false) {
  if (write) requireOrigin(request, parseAuthConfig(process.env).APP_URL);
  const user = await requireApiUser(request.headers);
  const db = getDatabase();
  await consumeQuota(db, write ? "project-write" : "project-read", user.id, write ? 60 : 300);
  return { user, db };
}
