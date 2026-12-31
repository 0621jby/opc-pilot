import { z } from "zod";

export const projectFields = z.object({
  name: z.string().trim().min(1, "请填写项目名称").max(100),
  description: z.string().trim().max(3000).default(""),
  goal: z.string().trim().min(1, "请填写项目目标").max(3000),
  targetUsers: z.string().trim().max(1000).default(""),
  techPreferences: z.string().trim().max(1000).default(""),
  budgetConstraint: z.string().trim().max(500).default(""),
  timeConstraint: z.string().trim().max(500).default(""),
}).strict();
export type ProjectFields = z.infer<typeof projectFields>;
export const projectMutation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("update"), version: z.number().int().positive(), data: projectFields }).strict(),
  z.object({ action: z.literal("archive"), version: z.number().int().positive() }).strict(),
  z.object({ action: z.literal("restore"), version: z.number().int().positive() }).strict(),
]);
export const projectDeletion = z.object({ confirmation: z.string().min(1).max(100), version: z.number().int().positive() }).strict();
export const projectQuery = z.object({
  status: z.enum(["all", "active", "archived"]).default("all"),
  q: z.string().trim().max(100).default(""),
  page: z.coerce.number().int().min(1).max(10000).default(1),
});
