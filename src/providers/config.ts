import { z } from "zod";
import { AppError } from "../lib/errors";

const positiveRate = z.string().regex(/^\d+(\.\d{1,6})?$/).transform(Number).refine((n) => n > 0 && n <= 1000);
export const priceSchema = z.object({
  input: z.number().positive().max(1000),
  output: z.number().positive().max(1000),
  version: z.string().min(1).max(60),
}).strict();
export type Pricing = z.infer<typeof priceSchema>;

export function liveConfig(env: NodeJS.ProcessEnv) {
  const input = positiveRate.safeParse(env.OPENAI_INPUT_USD_PER_MTOK);
  const output = positiveRate.safeParse(env.OPENAI_OUTPUT_USD_PER_MTOK);
  const model = env.OPENAI_MODEL?.trim() ?? "";
  const key = env.OPENAI_API_KEY?.trim() ?? "";
  const version = env.OPENAI_PRICE_VERSION?.trim() ?? "";
  const allowed = (env.AI_LIVE_ALLOWED_USER_IDS ?? "").split(",").map((id) => id.trim()).filter(Boolean);
  const pricing = priceSchema.safeParse({ input: input.data, output: output.data, version });
  if (env.AI_PROVIDER !== "openai" || !model || model.length > 100 || !key || key === "replace-me" || !pricing.success || !allowed.length) return null;
  return { model, key, pricing: pricing.data, allowed };
}

export function requireLiveConfig(env: NodeJS.ProcessEnv, userId: string) {
  const config = liveConfig(env);
  if (!config) throw new AppError(503, "PROVIDER_NOT_CONFIGURED", "请在服务端配置模型、密钥、计价参数与授权账号。");
  if (!config.allowed.includes(userId)) throw new AppError(403, "LIVE_NOT_ALLOWED", "当前账号没有真实模型调用权限。");
  return config;
}
