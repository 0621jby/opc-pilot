import { z } from "zod";

export const taskKeys = ["plan", "prd", "market", "architecture", "development", "test", "roadmap"] as const;
export const taskKeySchema = z.enum(taskKeys);
export type TaskKey = z.infer<typeof taskKeySchema>;
export const artifactTypes = ["workflow_plan", "prd", "market_report", "architecture", "database_design", "api_specification", "development_plan", "task_breakdown", "test_plan", "roadmap", "marketing_plan"] as const;
export const artifactTypeSchema = z.enum(artifactTypes);
export type DeliverableType = z.infer<typeof artifactTypeSchema>;

const required = (limit: number) => z.string().min(1).max(limit);
export const sectionSchema = z.object({ heading: required(100), body: required(4000) }).strict();
export const outputSchema = z.object({
  agent_id: required(64),
  task_id: required(128),
  status: z.literal("completed"),
  summary: required(1200),
  deliverables: z.array(z.object({
    type: artifactTypeSchema,
    title: required(160),
    sections: z.array(sectionSchema).min(1).max(8),
    source_ids: z.array(required(180)).max(16),
  }).strict()).min(1).max(3),
  facts: z.array(z.object({ claim: required(500), source_id: required(180) }).strict()).max(8),
  assumptions: z.array(required(500)).max(10),
  open_questions: z.array(required(500)).max(10),
  risks: z.array(required(500)).max(10),
  requires_approval: z.boolean(),
  plan: z.array(z.object({
    key: taskKeySchema,
    instruction: required(800),
    depends_on: z.array(taskKeySchema).max(7),
  }).strict()).max(6),
}).strict();
export type AgentOutput = z.infer<typeof outputSchema>;
export type PlanNode = AgentOutput["plan"][number];

export const contextSourceSchema = z.object({ id: required(180), label: required(420), excerpt: z.string().max(6500) }).strict();
export type ContextSource = z.infer<typeof contextSourceSchema>;
export const artifactContentSchema = z.object({
  sections: z.array(sectionSchema).min(1).max(8),
  sources: z.array(contextSourceSchema.omit({ excerpt: true })).max(24),
  facts: outputSchema.shape.facts,
  assumptions: outputSchema.shape.assumptions,
  open_questions: outputSchema.shape.open_questions,
  risks: outputSchema.shape.risks,
}).strict();
export type ArtifactContent = z.infer<typeof artifactContentSchema>;

export const agentInputSchema = z.object({
  taskId: required(128),
  key: taskKeySchema,
  agentId: required(64),
  projectName: required(100),
  goal: required(3000),
  instruction: required(1200),
  feedback: z.string().max(2000),
  sources: z.array(contextSourceSchema).max(30),
}).strict();
export type AgentInput = z.infer<typeof agentInputSchema>;

export const artifactLabels: Record<DeliverableType, string> = {
  workflow_plan: "任务计划", prd: "产品需求文档", market_report: "市场分析",
  architecture: "技术架构", database_design: "数据库设计", api_specification: "API 规范",
  development_plan: "开发计划", task_breakdown: "任务分解", test_plan: "测试计划",
  roadmap: "执行路线图", marketing_plan: "营销计划",
};
