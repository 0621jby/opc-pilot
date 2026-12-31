import type { AgentInput } from "../modules/agents/contracts";

export const inputBytesLimit = 28000;
export const maxOutputTokens = 5000;

export type Usage = { inputTokens: number | null; outputTokens: number | null };
export type ProviderResult = { text: string; requestId: string | null; usage: Usage };
export type ProviderRequest = {
  input: AgentInput;
  system: string;
  repair?: string;
  signal: AbortSignal;
  requestKey: string;
};
export type Provider = {
  name: "mock" | "openai";
  model: string;
  generate(request: ProviderRequest): Promise<ProviderResult>;
};

export class ProviderError extends Error {
  constructor(
    public readonly code: string,
    public readonly retryable = false,
    public readonly charged: "no" | "unknown" = "unknown",
    public readonly retryAfterMs = 0,
    public readonly providerResult?: Omit<ProviderResult, "text">,
  ) { super(code); }
}

export function messageInput(request: ProviderRequest) {
  return JSON.stringify({ ...request.input, ...(request.repair ? { correct_output_format: request.repair } : {}) });
}
