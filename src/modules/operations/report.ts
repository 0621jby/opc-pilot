import type { Activity, Client, DealHeader, Entry, Flow, Installment, Milestone, ProjectSummary, Snapshot } from "./model";
import { monthAt, offset, csv } from "./values";

export type Term = Installment & { remaining: number };
export type DealSummary = DealHeader & {
  revision: number; validUntil: string | null; paid: number; cost: number; remaining: number;
  installments: Term[]; pending: Milestone[]; progress: { done: number; total: number };
};
export type Monthly = { month: string; receipt: number; cost: number };
export type Portfolio = {
  today: string; clients: Client[]; deals: DealSummary[]; months: Monthly[]; work: ProjectSummary;
};
export type LedgerRow = Entry & { dealId: string; deal: string; client: string; term: string; reversed: boolean };
export type Page<T> = { rows: T[]; total: number; page: number };
export type Filters = { page: number; dealId?: string; clientId?: string; month?: string; flow?: Flow };
export const PAGE_SIZE = 30;
export const EXPORT_LIMIT = 10000;
export type HistoryPage = Page<Activity>;
export type FinancePage = Page<LedgerRow> & { receipt: number; cost: number };
export type TaskKind = "follow" | "expiry" | "milestone" | "delivery" | "review" | "receipt";
export type ActionItem = {
  key: string; kind: TaskKind; id: string; title: string; date: string; deal: DealSummary; amount?: number;
};
export const isOpen = (d: DealHeader) => d.stage === "lead" || d.stage === "quoted";
export const isDelivering = (d: DealHeader) => d.stage === "active" || d.stage === "review";
export const isClosed = (d: DealSummary) => d.stage === "accepted" && d.remaining === 0;
export const taskNames: Record<TaskKind, string> = {
  follow: "跟进", expiry: "报价", milestone: "交付", delivery: "交付", review: "验收", receipt: "收款",
};

export function summarize(
  head: DealHeader, quote: { revision: number; validUntil: string } | undefined,
  steps: Milestone[], terms: Installment[], paidByTerm: Map<string, number>, cost: number,
): DealSummary {
  const installments = terms.map((t) => ({ ...t, remaining: t.amount - (paidByTerm.get(t.id) ?? 0) }));
  const remaining = installments.reduce((sum, t) => sum + t.remaining, 0);
  const pending = steps.filter((m) => !m.doneAt).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  return {
    ...head, revision: quote?.revision ?? 0, validUntil: quote?.validUntil ?? null, pending,
    paid: head.signedOn ? head.amount - remaining : 0, remaining, cost, installments,
    progress: { total: steps.length, done: steps.length - pending.length },
  };
}
export function monthsFor(today: string, rows: Monthly[]) {
  return Array.from({ length: 12 }, (_, i) => {
    const month = monthAt(today, i - 11);
    return rows.find((row) => row.month === month) ?? { month, receipt: 0, cost: 0 };
  });
}

export function actions(deals: DealSummary[]) {
  const result: ActionItem[] = [];
  for (const d of deals) {
    const add = (kind: TaskKind, date: string, title: string, id = d.id, amount?: number) =>
      result.push({ kind, key: kind + "-" + id, date, title, deal: d, id, amount });
    if (d.nextOn) {
      if (d.stage === "review") add("review", d.nextOn, "确认客户验收");
      else {
        // Saving a follow-up must never hide the quote's expiration or vice versa.
        if (d.stage === "quoted" && d.validUntil) add("expiry", d.validUntil, "确认报价有效期");
        if (d.stage !== "quoted" || d.nextOn !== d.validUntil) {
          add("follow", d.nextOn, d.stage === "quoted" ? "跟进报价反馈" : "沟通客户需求");
        }
      }
    }
    if (d.stage === "active") {
      for (const step of d.pending) add("milestone", step.dueOn, step.title, step.id);
      if (!d.pending.length && d.deliverOn) add("delivery", d.deliverOn, "提交客户验收");
    }
    for (const t of d.installments) if (t.remaining > 0) add("receipt", t.followUpOn ?? t.dueOn, t.title, t.id, t.remaining);
  }
  return result.sort((a, b) => a.date.localeCompare(b.date) || (b.amount ?? 0) - (a.amount ?? 0) || a.key.localeCompare(b.key));
}

export function metrics(data: Portfolio) {
  const thisMonth = data.months.at(-1)!;
  const last = data.months.at(-2)!;
  const open = data.deals.filter(isOpen);
  const active = data.deals.filter(isDelivering);
  const unpaid = data.deals.flatMap((d) => d.installments.filter((t) => t.remaining > 0));
  const sum = (rows: { remaining: number }[]) => rows.reduce((n, t) => n + t.remaining, 0);
  return {
    receipt: thisMonth.receipt, cost: thisMonth.cost, net: thisMonth.receipt - thisMonth.cost, lastReceipt: last.receipt,
    open: open.length, forecast: open.reduce((n, d) => n + d.amount, 0), active: active.length,
    reviews: active.filter((d) => d.stage === "review").length, remaining: sum(unpaid),
    overdue: sum(unpaid.filter((t) => t.dueOn < data.today)),
    week: sum(unpaid.filter((t) => t.dueOn >= data.today && t.dueOn < offset(data.today, 7))),
  };
}

export function ledgerCsv(rows: LedgerRow[]) {
  return csv([
    ["发生日期", "客户", "业务", "款项", "类别", "金额（元）", "状态", "备注", "流水编号", "原流水编号", "合并收款编号"],
    ...rows.map((r) => [r.bookedOn, r.client, r.deal, r.term, r.flow === "receipt" ? "收款" : "支出",
      r.amount / 100, r.reversalOf ? "冲正" : r.reversed ? "已冲正" : "正常", r.note, r.id, r.reversalOf ?? "", r.batchId ?? ""]),
  ]);
}

export function samplePortfolio(state: Snapshot, today: string, work: ProjectSummary): Portfolio {
  const months = monthsFor(today, []);
  const deals = state.deals.map(({ entries, quotes, installments, milestones, brief: _brief, ...head }) => {
    const byTerm = new Map<string, number>();
    let cost = 0;
    for (const e of entries) {
      if (e.installmentId) byTerm.set(e.installmentId, (byTerm.get(e.installmentId) ?? 0) + e.amount);
      else cost += e.amount;
      const month = months.find((m) => m.month === e.bookedOn.slice(0, 7));
      if (month) month[e.flow] += e.amount;
    }
    return summarize(head, quotes.at(-1), milestones, installments, byTerm, cost);
  });
  return { clients: state.clients, deals, today, months, work };
}
export function pageOf<T>(rows: T[], page: number) {
  return { rows: rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), total: rows.length, page };
}
export function sampleEntries(state: Snapshot, f: Filters): LedgerRow[] {
  const clients = new Map(state.clients.map((c) => [c.id, c.name]));
  return state.deals.flatMap((d) => d.entries.filter((e) =>
    (!f.flow || f.flow === e.flow) && (!f.month || e.bookedOn.startsWith(f.month)) &&
    (!f.dealId || d.id === f.dealId) && (!f.clientId || d.clientId === f.clientId),
  ).map((e) => ({
    ...e, dealId: d.id, deal: d.title, client: clients.get(d.clientId)!, term: d.installments.find((t) => t.id === e.installmentId)?.title ?? "",
    reversed: d.entries.some((r) => r.reversalOf === e.id),
  }))).sort((a, b) => b.bookedOn.localeCompare(a.bookedOn) || b.createdAt.localeCompare(a.createdAt));
}
