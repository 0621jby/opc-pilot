import { z } from "zod";
import { outputSchema } from "../modules/agents/contracts";
import { ProviderError, maxOutputTokens, messageInput, type Provider, type Usage } from "./types";

// Keep the provider schema in the supported strict subset. The complete Zod
// schema still validates lengths, allowed sources and required sections locally.
const omit = new Set(["$schema", "minLength", "maxLength", "minItems", "maxItems", "pattern"]);
function strictSubset(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strictSubset);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !omit.has(key)).map(([key, item]) =>
    key === "const" ? ["enum", [item]] : [key, strictSubset(item)]
  ));
}
const schema = strictSubset(z.toJSONSchema(outputSchema));
const count = z.number().int().nonnegative().max(10000000).nullable().catch(null);
const envelope = z.object({
  status: z.string(),
  output: z.array(z.object({
    type: z.string(),
    content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
  })).default([]),
  usage: z.object({ input_tokens: count, output_tokens: count }).nullish().catch(null),
});
const parseRetry = (header: string | null) => {
  if (!header) return 0;
  const seconds = Number(header);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) ? Math.min(300000, Math.max(0, ms)) : 0;
};

export function openaiProvider(config: { model: string; key: string }, fetcher = fetch, timeoutMs = 45000): Provider {
  return {
    name: "openai",
    model: config.model,
    async generate(request) {
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = AbortSignal.any([request.signal, timeout]);
      let response: Response;
      try {
        response = await fetcher("https://api.openai.com/v1/responses", {
          method: "POST", redirect: "error", signal,
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + config.key, "X-Client-Request-Id": request.requestKey },
          body: JSON.stringify({
            model: config.model, store: false, max_output_tokens: maxOutputTokens,
            input: [{ role: "developer", content: request.system }, { role: "user", content: messageInput(request) }],
            text: { format: { type: "json_schema", name: "opc_agent_result", strict: true, schema } },
          }),
        });
      } catch {
        if (request.signal.aborted) throw new ProviderError("INTERRUPTED", true);
        throw new ProviderError(timeout.aborted ? "PROVIDER_TIMEOUT" : "PROVIDER_NETWORK", true);
      }
      const requestId = response.headers.get("x-request-id")?.slice(0, 200) ?? null;
      const unknown = { requestId, usage: { inputTokens: null, outputTokens: null } };
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        if (response.status === 429) throw new ProviderError("PROVIDER_RATE_LIMIT", true, "no", parseRetry(response.headers.get("retry-after")), unknown);
        if (response.status >= 500 || response.status === 408) throw new ProviderError("PROVIDER_UNAVAILABLE", true, "unknown", 0, unknown);
        throw new ProviderError(response.status === 401 || response.status === 403 ? "PROVIDER_AUTH" : "PROVIDER_REQUEST", false, "no", 0, unknown);
      }
      let raw: unknown;
      try { raw = await response.json(); }
      catch {
        if (signal.aborted) throw new ProviderError(request.signal.aborted ? "INTERRUPTED" : "PROVIDER_TIMEOUT", true, "unknown", 0, unknown);
        throw new ProviderError("PROVIDER_RESPONSE", false, "unknown", 0, unknown);
      }
      const parsed = envelope.safeParse(raw);
      if (!parsed.success) throw new ProviderError("PROVIDER_RESPONSE", false, "unknown", 0, unknown);
      const usage: Usage = { inputTokens: parsed.data.usage?.input_tokens ?? null, outputTokens: parsed.data.usage?.output_tokens ?? null };
      const metadata = { requestId, usage };
      const items = parsed.data.output.filter((item) => item.type === "message").flatMap((item) => item.content ?? []);
      if (items.some((item) => item.type === "refusal")) throw new ProviderError("PROVIDER_REFUSAL", false, "unknown", 0, metadata);
      if (parsed.data.status !== "completed") throw new ProviderError("PROVIDER_INCOMPLETE", false, "unknown", 0, metadata);
      const text = items.filter((item) => item.type === "output_text").map((item) => item.text ?? "").join("");
      return { text, requestId, usage };
    },
  };
}
