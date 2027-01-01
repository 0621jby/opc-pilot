import type { Deal, Entry } from "./model";
import type { DealSummary, Portfolio, Term } from "./report";
import { csv, daysUntil, money, offset } from "./values";

// A single incoming transfer may cover more than one installment. Every part
// stays individually auditable. A correction always belongs to the whole transfer.
export function correctionGroup(entries: Entry[], entry: Entry) {
  return entry.batchId ? entries.filter((e) => e.batchId === entry.batchId && !e.reversalOf) : [entry];
}

export function openTerms(deal: Pick<Deal, "installments" | "entries">) {
  const paid = new Map<string, number>();
  for (const entry of deal.entries) {
    if (entry.installmentId) paid.set(entry.installmentId, (paid.get(entry.installmentId) ?? 0) + entry.amount);
  }
  return deal.installments.map((term) => ({ ...term, remaining: term.amount - (paid.get(term.id) ?? 0) }))
    .filter((term) => term.remaining > 0)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.position - b.position);
}

// The user reviews these suggestions and may override each one before saving.
export function allocateByDate(terms: Term[], amount: number) {
  let left = amount;
  return terms.map((term) => {
    const part = Math.min(Math.max(0, left), term.remaining);
    left -= part;
    return part;
  });
}

export const windows = {
  all: "全部待收", late: "已逾期", week: "7 天内到期", monthAhead: "30 天内到期", later: "7 天后到期", future: "未到期及今天", contact: "今天需跟进",
  late1: "逾期 1–7 天", late8: "逾期 8–30 天", late31: "逾期超过 30 天",
} as const;
export type WindowKey = keyof typeof windows;
export type Outstanding = { deal: DealSummary; term: Term };
export const byDueDate = (a: Outstanding, b: Outstanding) =>
  a.term.dueOn.localeCompare(b.term.dueOn) || b.term.remaining - a.term.remaining || a.term.id.localeCompare(b.term.id);

export function outstanding(deals: DealSummary[]) {
  return deals.flatMap((deal) => deal.installments.filter((t) => t.remaining > 0).map((term) => ({ deal, term }))).sort(byDueDate);
}

export function inWindow(term: Term, filter: WindowKey, today: string) {
  switch (filter) {
    case "late": return term.dueOn < today;
    case "future": return term.dueOn >= today;
    case "week": return term.dueOn >= today && term.dueOn < offset(today, 7);
    case "monthAhead": return term.dueOn >= today && term.dueOn < offset(today, 30);
    case "later": return term.dueOn >= offset(today, 7);
    case "contact": return (term.followUpOn ?? term.dueOn) <= today;
    case "late1":
    case "late8":
    case "late31": return ageGroup(term.dueOn, today) === filter;
    case "all": return true;
  }
}

const ageKeys = ["future", "late1", "late8", "late31"] as const;
function ageGroup(dueOn: string, today: string) {
  const age = daysUntil(today, dueOn);
  return ageKeys[age <= 0 ? 0 : age <= 7 ? 1 : age <= 30 ? 2 : 3];
}
export function aging(rows: Outstanding[], today: string) {
  const buckets = ageKeys.map((key) => ({ key, title: windows[key], amount: 0, count: 0 }));
  for (const { term } of rows) {
    const bucket = buckets[ageKeys.indexOf(ageGroup(term.dueOn, today))];
    bucket.amount += term.remaining;
    bucket.count++;
  }
  return buckets;
}

// Explicit customer-facing fields only. Never serialize an internal deal, client,
// journal entry, expense or collection reminder into a statement.
export function statementFor(book: Portfolio, clientId: string, unpaidOnly: boolean) {
  const customer = book.clients.find((client) => client.id === clientId);
  if (!customer) return null;
  const rows = book.deals.filter((d) => d.clientId === clientId && d.signedOn)
    .flatMap((d) => d.installments.filter((t) => !unpaidOnly || t.remaining > 0).map((t) => ({
      title: d.title, signedOn: d.signedOn!, term: t.title, dueOn: t.dueOn, amount: t.amount,
      paid: t.amount - t.remaining, remaining: t.remaining,
    }))).sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.title.localeCompare(b.title, "zh-CN"));
  const totals = rows.reduce((s, row) => ({
    amount: s.amount + row.amount, paid: s.paid + row.paid, remaining: s.remaining + row.remaining,
    overdue: s.overdue + (row.dueOn < book.today ? row.remaining : 0),
  }), { amount: 0, paid: 0, remaining: 0, overdue: 0 });
  return { name: customer.name, today: book.today, rows, totals, scope: unpaidOnly ? "未结清分期" : "全部分期" };
}
export type Statement = NonNullable<ReturnType<typeof statementFor>>;

export function statementText(s: Statement, demo: boolean) {
  return [
    (demo ? "示例数据 · " : "") + s.name + " · 收款对账单",
    "截至 " + s.today + " · " + s.scope + " · 人民币",
    ...s.rows.map((r, index) => [
      (index + 1) + ". " + r.title + " · " + r.term + "（签单 " + r.signedOn + "，到期 " + r.dueOn + "）",
      "应收 " + money(r.amount, true) + "，已收 " + money(r.paid, true) + "，待收 " + money(r.remaining, true),
    ].join("\n")),
    "合计应收 " + money(s.totals.amount, true) + "，已收 " + money(s.totals.paid, true) + "，待收 " + money(s.totals.remaining, true) +
      "，其中逾期 " + money(s.totals.overdue, true) + "。",
    "请核对以上金额。如有出入，请告知付款日期及对应款项，方便核实。谢谢！",
  ].join("\n\n");
}

export function statementCsv(s: Statement, demo: boolean) {
  return csv([
    [demo ? "示例数据 · 客户" : "客户", "对账日期", "范围", "项目", "签单日", "款项", "到期日", "应收（元）", "已收（元）", "待收（元）", "逾期（元）"],
    ...s.rows.map((r) => [s.name, s.today, s.scope, r.title, r.signedOn, r.term, r.dueOn,
      r.amount / 100, r.paid / 100, r.remaining / 100, r.dueOn < s.today ? r.remaining / 100 : 0]),
  ]);
}
