import { betterAuth } from "better-auth";
import { prismaAdapter } from "@better-auth/prisma-adapter";
import type { Database } from "../../lib/database";
import { allowedOrigins } from "../../lib/http";
import type { parseAuthConfig } from "./config";

export function createAuth(db: Database, config: ReturnType<typeof parseAuthConfig>) {
  const secure = new URL(config.APP_URL).protocol === "https:";
  return betterAuth({
    appName: "OPC Pilot", baseURL: config.APP_URL, secret: config.AUTH_SECRET,
    database: prismaAdapter(db, { provider: "postgresql", transaction: true }),
    trustedOrigins: allowedOrigins(config.APP_URL),
    emailAndPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 128, requireEmailVerification: false },
    session: { expiresIn: 60 * 60 * 24 * 7, disableSessionRefresh: true, cookieCache: { enabled: false } },
    account: { accountLinking: { enabled: false } },
    advanced: {
      useSecureCookies: secure,
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax", secure },
      ipAddress: { ipAddressHeaders: [] },
    },
    // Atomic PostgreSQL quotas are enforced at the route boundary, including
    // per-email login quotas. Never trust a client-provided X-Forwarded-For.
    rateLimit: { enabled: false },
    logger: { disabled: true },
    telemetry: { enabled: false },
  });
}
