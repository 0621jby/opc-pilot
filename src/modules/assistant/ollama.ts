import { request } from "node:http";
import { z } from "zod";
import { AppError } from "../../lib/errors";

// Never accept a host, model, local filename, options or tool description from
// a browser. The launcher provides a dedicated loopback port and model digest.
export const localModels = ["qwen3.5:4b", "qwen3:4b", "qwen2.5:7b", "qwen3:8b"] as const;
export type Model = typeof localModels[number];
export type Engine = { port: number; model: Model; digest: string };
const digest = z.string().regex(/^(?:sha256:)?[a-f0-9]{64}$/);
const config = z.strictObject({
  port: z.coerce.number().int().min(1024).max(65535), model: z.enum(localModels), digest,
});
export function readEngine(env: NodeJS.ProcessEnv): Engine | null {
  if (env.OPC_LOCAL_AI === "off" || !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(env.APP_URL || "")) return null;
  const parsed = config.safeParse({
    port: env.OPC_ASSISTANT_PORT, model: env.OPC_ASSISTANT_MODEL, digest: env.OPC_ASSISTANT_DIGEST,
  });
  return parsed.success ? parsed.data : null;
}
const offline = () => new AppError(503, "AI_UNAVAILABLE", "本机模型未连接。可以使用数据分析，或重新启动工作台。");
const invalid = () => new AppError(502, "AI_INVALID", "模型输出未通过检查，请重试或使用数据分析。");

function readLocal(port: number, path: "/api/tags" | "/api/chat" | "/api/generate", signal: AbortSignal, payload?: string) {
  // node:http with agent:false deliberately bypasses system proxies and never
  // follows a redirect. No context or Ollama response is written to logs.
  return new Promise<unknown>((resolve, reject) => {
    const req = request({
      hostname: "127.0.0.1", port, path, method: payload ? "POST" : "GET", agent: false, signal,
      headers: payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {},
    }, (res) => {
      if (res.statusCode !== 200) { res.destroy(); reject(offline()); return; }
      const chunks: Buffer[] = [];
      let bytes = 0;
      res.on("error", () => reject(offline()));
      res.on("data", (data: Buffer) => {
        bytes += data.length;
        if (bytes > 256 * 1024) { reject(invalid()); res.destroy(); return; }
        chunks.push(data);
      });
      res.once("end", () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
        catch { reject(invalid()); }
      });
    });
    req.once("error", () => reject(signal.aborted ?
      new AppError(504, "AI_TIMEOUT", "本机推理中断或超时。请稍后重试，或使用数据分析。") : offline()));
    req.end(payload);
  });
}

const manifest = z.object({ models: z.array(z.object({
  name: z.string(), size: z.number(), digest: z.string(),
  remote_model: z.string().nullish(), remote_host: z.string().nullish(),
})) });
export async function localIdentity(port: number, model: Model, signal?: AbortSignal) {
  const limit = AbortSignal.timeout(1700);
  const response = await readLocal(port, "/api/tags", signal ? AbortSignal.any([signal, limit]) : limit);
  const item = manifest.safeParse(response).data?.models.find((it) => it.name === model);
  return item && !item.remote_model && !item.remote_host && item.size > 500_000_000 &&
    digest.safeParse(item.digest).success ? item.digest : null;
}
export async function ready(engine: Engine | null) {
  return !!engine && (await localIdentity(engine.port, engine.model).catch(() => null)) === engine.digest;
}

export async function unload(engine: Engine) {
  if (await ready(engine)) await readLocal(engine.port, "/api/generate", AbortSignal.timeout(5000),
    JSON.stringify({ model: engine.model, keep_alive: 0, stream: false }));
}

const envelope = z.object({
  model: z.string(), done: z.literal(true), done_reason: z.literal("stop").optional(),
  message: z.object({ role: z.literal("assistant"), content: z.string().max(16000), tool_calls: z.array(z.never()).optional() }),
});
export type LocalPrompt = { system: string; input: string; schema: object };
export async function infer(engine: Engine, prompt: LocalPrompt, signal: AbortSignal): Promise<unknown> {
  if (signal.aborted || !await ready(engine)) throw offline();
  const body = JSON.stringify({
    model: engine.model, stream: false, think: false, keep_alive: "3m", format: prompt.schema,
    messages: [{ role: "system", content: prompt.system }, { role: "user", content: prompt.input }],
    options: { temperature: 0.15, num_ctx: 4096, num_predict: 650, seed: 37 },
  });
  const limit = AbortSignal.timeout(120000);
  const response = await readLocal(engine.port, "/api/chat", AbortSignal.any([signal, limit]), body);
  const parsed = envelope.safeParse(response);
  if (!parsed.success || parsed.data.model !== engine.model) throw invalid();
  try { return JSON.parse(parsed.data.message.content); }
  catch { throw invalid(); }
}
