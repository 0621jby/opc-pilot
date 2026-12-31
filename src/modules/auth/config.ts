import { z } from "zod";
import { AppError } from "../../lib/errors";

const authConfigSchema = z.object({
  AUTH_SECRET: z.string().min(32).refine((value) => !value.startsWith("replace-") && !value.includes("change-me")),
  APP_URL: z.url().refine((value) => {
    const url = new URL(value);
    return url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  }),
});

export function parseAuthConfig(input: Record<string, string | undefined>) {
  const result = authConfigSchema.safeParse(input);
  if (!result.success) throw new AppError(503, "AUTH_NOT_CONFIGURED", "认证配置尚未完成，请检查服务端配置。");
  return result.data;
}

export const signInSchema = z.object({ email: z.email().max(254).transform((v) => v.toLowerCase()), password: z.string().min(1).max(128), rememberMe: z.boolean().optional() }).strict();
export const signUpSchema = signInSchema.omit({ rememberMe: true }).extend({ name: z.string().trim().min(1).max(80), password: z.string().min(12).max(128) });
