import { z } from "zod";

export const advisors = {
  chief: { name: "总经理", task: "经营与待办" },
  sales: { name: "销售顾问", task: "商机与报价" },
  project: { name: "项目经理", task: "交付与验收" },
  finance: { name: "财务助理", task: "回款与收支" },
} as const;
export type Advisor = keyof typeof advisors;
export const jobs = {
  advice: "分析", message: "拟消息", quote: "拆报价", steps: "拆里程碑", lead: "整理商机",
} as const;
export type Job = keyof typeof jobs;
const text = (max: number) => z.string().trim().min(1).max(max).refine((v) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v));
export const questionSchema = z.strictObject({
  role: z.enum(["chief", "sales", "project", "finance"]),
  job: z.enum(["advice", "message", "quote", "steps", "lead"]),
  question: text(600), dealId: z.uuid().optional(),
  includeBrief: z.boolean().optional(),
  previous: z.strictObject({ question: text(600), answer: text(750) }).optional(),
}).refine((v) => !v.includeBrief || (!!v.dealId && v.job !== "lead"))
  .refine((v) => v.job === "advice" || (v.job === "lead" ? !v.dealId && v.role === "sales" : !!v.dealId))
  .refine((v) => (v.job !== "steps" || v.role === "project") && (v.job !== "quote" || v.role === "sales"))
  .refine((v) => !v.previous || v.job === "advice");
export type Question = z.infer<typeof questionSchema>;
export type LeadDraft = { title: string; customer: string; brief: string };
export type Suggestion = {
  answer: string;
  items: string[];
  message?: string;
  lead?: LeadDraft;
};
export type Fact = { label: string; value: string; view?: "agenda" | "money" | "sales" | "delivery" | "report";
  range?: string; stage?: string; month?: string; project?: string; flow?: "cost" | "receipt"; tab?: "entries" };
export type Source = {
  dealId: string; version: number; clientVersion: number; clientId: string;
  title: string; client: string; note: string; finance?: boolean; installmentId?: string;
};
export type CashPeriod = { from: string; through: string; count: number; cents: number };
export type Grounding = {
  scope: string; day: string; facts: Fact[]; sources: Source[]; focus?: Source;
  summary: string; recommendations: string[]; filter?: string; needsSelection?: boolean;
  periods?: CashPeriod[];
};
export type Answer = {
  evidence: Grounding;
  result: Suggestion;
  engine: "model" | "analysis";
  model?: string;
};
export type ModelStatus = { connected: boolean; model?: string };

export const quickQuestions: Record<Advisor, string[]> = {
  chief: ["今天先处理哪三件事？", "未来 7 天有哪些交付风险？", "本月收入和支出怎么样？"],
  sales: ["哪些客户需要跟进？", "哪些报价即将过期？", "在谈商机预计有多少钱？"],
  project: ["哪些项目可能延期？", "哪些项目在等客户验收？", "未来 7 天要交付哪些工作？"],
  finance: ["哪些款项已经逾期？", "预计 7 天内能收多少？", "未来 30 天的回款怎么安排？", "上个月的净流入是多少？"],
};
export const focusedQuestions: Record<Advisor, string[]> = {
  chief: ["这笔业务接下来怎么做？", "目前有哪些风险？"],
  sales: ["客户最需要明确什么？", "帮我拟一段跟进消息"],
  project: ["按优先级梳理下一步", "帮我写一条项目进展消息"],
  finance: ["这笔业务还有多少没收？", "我该怎么跟进这笔款项？"],
};
