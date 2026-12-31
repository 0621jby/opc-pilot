import type { FactoryConfig } from "../software-factory/config";
import type { Workspace } from "../software-factory/workspace";
import { planWithLocalCodex } from "../software-factory/cli";
import { planningPrompt, planningReply } from "./contracts";
import type { z } from "zod";

// Product planning has its own contract. It is independent of CodeExecutionProvider
// and can later use DeepSeek without changing candidate, test or approval behavior.
export interface ProductPlanner {
  readonly id: string;
  plan(idea: string, answers: string, workspace: Workspace, signal: AbortSignal): Promise<z.infer<typeof planningReply>>;
}
export function localProductPlanner(config: FactoryConfig): ProductPlanner {
  return { id: "codex-cli", async plan(idea, answers, workspace, signal) {
    const raw = await planWithLocalCodex(config, workspace, planningPrompt(idea, answers), signal);
    return planningReply.parse(JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, "").trim()));
  } };
}
