import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppError } from "../../lib/errors";
import { getAuth } from "./auth.server";

export async function requireApiUser(requestHeaders: Headers) {
  const session = await getAuth().api.getSession({ headers: requestHeaders, query: { disableCookieCache: true } });
  if (!session) throw new AppError(401, "UNAUTHENTICATED", "请先登录。");
  return session.user;
}

export const getPageUser = cache(async () => {
  const requestHeaders = await headers();
  if (!requestHeaders.has("cookie")) return null;
  const session = await getAuth().api.getSession({ headers: requestHeaders, query: { disableCookieCache: true } });
  return session?.user ?? null;
});

export async function requirePageUser() {
  const user = await getPageUser();
  if (!user) redirect("/login");
  return user;
}
