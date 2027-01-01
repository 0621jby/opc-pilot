import { z } from "zod";

export const stages = {
  lead: "跟进中", quoted: "已报价", active: "交付中", review: "待验收", accepted: "已验收", lost: "已关闭",
} as const;
export type Stage = keyof typeof stages;
export type Flow = "receipt" | "cost";
export const MAX_MONEY = 2_000_000_000;
const date = z.iso.date().refine((v) => v >= "1900-01-01" && v <= "2200-12-31");
const text = (limit: number, required = false) => z.string().trim().min(required ? 1 : 0).max(limit)
  .refine((value) => !value.includes("\0"));
const title = text(100, true);
const id = z.uuid();
const version = z.int().positive();
const amount = z.int().min(1).max(MAX_MONEY);
const clientFields = z.strictObject({
  name: title, contact: text(80), channel: text(150), notes: text(1500),
});
const leadFields = { title, brief: text(2000), amount: amount.or(z.literal(0)), nextOn: date };
const subject = { dealId: id, version };
const line = z.strictObject({ name: title, quantity: z.int().min(1).max(10000), unit: amount });
export const quoteLines = z.array(line).min(1).max(24);
const schedule = z.strictObject({ title, dueOn: date });
const booking = { amount, bookedOn: date, note: text(500) };

export const operationSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("newClient"), client: clientFields }),
  z.strictObject({ kind: z.literal("editClient"), clientId: id, version, client: clientFields }),
  z.strictObject({ kind: z.literal("newDeal"), ...leadFields, client: z.union([id, clientFields]) }),
  z.strictObject({ kind: z.literal("editLead"), ...subject, ...leadFields }),
  z.strictObject({ kind: z.literal("follow"), ...subject, note: text(1500, true), nextOn: date }),
  z.strictObject({ kind: z.literal("lose"), ...subject, note: text(500, true) }),
  z.strictObject({ kind: z.literal("reopen"), ...subject, nextOn: date }),
  z.strictObject({ kind: z.literal("quote"), ...subject, lines: quoteLines, validUntil: date,
    seller: title, terms: text(2000), nextOn: date, clientVersion: version }),
  z.strictObject({ kind: z.literal("sign"), ...subject, signedOn: date, deliverOn: date, revision: version,
    installments: z.array(schedule.extend({ amount })).min(1).max(12),
    milestones: z.array(schedule).min(1).max(30), note: text(500) }),
  z.strictObject({ kind: z.literal("addMilestone"), ...subject, milestone: schedule }),
  z.strictObject({ kind: z.literal("check"), ...subject, milestoneId: id, done: z.boolean() }),
  z.strictObject({ kind: z.literal("reschedule"), ...subject, target: z.enum(["delivery", "installment", "milestone"]),
    targetId: id, dueOn: date, note: text(500, true) }),
  z.strictObject({ kind: z.literal("submit"), ...subject, note: text(1500, true), nextOn: date }),
  z.strictObject({ kind: z.literal("revise"), ...subject, note: text(100, true), dueOn: date }),
  z.strictObject({ kind: z.literal("accept"), ...subject, note: text(1500, true), acceptedOn: date }),
  z.strictObject({ kind: z.literal("collection"), ...subject, installmentId: id, note: text(1000, true), nextOn: date.nullable() }),
  z.strictObject({ kind: z.literal("receipt"), ...subject, ...booking, installmentId: id }),
  z.strictObject({ kind: z.literal("splitReceipt"), ...subject, ...booking,
    allocations: z.array(z.strictObject({ installmentId: id, amount })).min(2).max(12) }),
  z.strictObject({ kind: z.literal("cost"), ...subject, ...booking, note: text(500, true) }),
  z.strictObject({ kind: z.literal("reverse"), ...subject, entryId: id, note: text(500, true) }),
]);
export const requestSchema = z.strictObject({ requestId: id, input: operationSchema });
export type Operation = z.infer<typeof operationSchema>;
export type ClientFields = z.infer<typeof clientFields>;
export type Line = z.infer<typeof line>;

type Header = { id: string; createdAt: string; updatedAt: string; version: number };
export type Client = Header & ClientFields;
export type Quote = {
  id: string; revision: number; seller: string; customer: string; title: string;
  lines: Line[]; terms: string; amount: number; validUntil: string; createdAt: string;
};
export type Milestone = { id: string; title: string; dueOn: string; doneAt: string | null; position: number };
export type Installment = {
  id: string; title: string; dueOn: string; amount: number; position: number;
  followUpOn: string | null; contactedAt: string | null;
};
export type Entry = {
  id: string; amount: number; installmentId: string | null; note: string; flow: Flow;
  bookedOn: string; reversalOf: string | null; batchId: string | null; createdAt: string;
};
export type DealHeader = Header & {
  title: string; stage: Stage; clientId: string; projectId: string | null; amount: number;
  nextOn: string | null; deliverOn: string | null; acceptedOn: string | null; signedOn: string | null;
};
export type Deal = DealHeader & {
  brief: string; quotes: Quote[]; installments: Installment[]; milestones: Milestone[]; entries: Entry[];
};
export type Activity = {
  id: string; kind: Operation["kind"]; summary: string; note: string; createdAt: string;
  version: number; clientId: string; dealId: string | null;
};
export type Snapshot = { clients: Client[]; deals: Deal[]; events: Activity[] };
export type Context = { client?: Client; deal?: Deal };
export type Change = { client: Client; deal?: Deal; event: Activity };
export type ProjectInfo = {
  id: string; name: string; status: "active" | "archived"; approvals: number;
  tasks: number; completed: number; artifact: string | null; demo: boolean;
};
export type ProjectSummary = {
  active: number; total: number; pending: number; running: number; artifacts: number;
  projects: ProjectInfo[];
};
export const emptyProjects: ProjectSummary = { active: 0, total: 0, pending: 0, running: 0, artifacts: 0, projects: [] };
