import type { Outstanding } from "../operations/collections";
import type { Monthly, Portfolio } from "../operations/report";
import { money, monthAt, offset } from "../operations/values";
import type { CashPeriod, Fact, Grounding, Source } from "./contracts";

// Show collections by contractual due date. No estimate of cash balances,
// payment probability or profitability is derived from the schedule.
export function upcomingBuckets(rows: Outstanding[], day: string): CashPeriod[] {
  return [[0, 7], [7, 14], [14, 30]].map(([start, stop]) => {
    const from = offset(day, start), through = offset(day, stop - 1);
    const items = rows.filter(({ term }) => term.dueOn >= from && term.dueOn <= through);
    return { from, through, cents: items.reduce((n, { term }) => n + term.remaining, 0), count: items.length };
  });
}

export function requestedMonth(query: string, book: Portfolio) {
  const explicit = query.match(/(?:^|\D)(\d{4})\s*(?:年|-|\/)\s*(\d{1,2})(?:月|\b)/);
  if (explicit) return explicit[1] + "-" + explicit[2].padStart(2, "0");
  const monthOnly = query.match(/(?:^|[^\d])(\d{1,2})\s*月/);
  if (monthOnly) {
    const mm = monthOnly[1].padStart(2, "0");
    return book.months.find((row) => row.month.endsWith("-" + mm))?.month ?? "";
  }
  const delta = /上上个?月/.test(query) ? -2 : /上个?月/.test(query) ? -1 : /下个?月/.test(query) ? 1 : 0;
  return monthAt(book.today, delta);
}

export function monthlyCash(book: Portfolio, period?: Monthly, selection?: Source): Grounding {
  const day = book.today, scope = selection?.title ?? "全部业务";
  if (!period) return { day, scope, facts: [], sources: [],
    summary: "可查询的收支月份为 " + book.months[0].month + " 至 " + day.slice(0, 7) + "。",
    recommendations: ["请换一个月份，或在收支流水中按日期核对。"] };
  const { month, receipt, cost } = period;
  const label = month === day.slice(0, 7) ? "本月" : month === book.months.at(-2)?.month ? "上月" : month + " ";
  const entry = { view: "money" as const, month, project: selection?.dealId };
  const facts: Fact[] = [
    { ...entry, label: label + "实收", value: money(receipt, true), flow: "receipt" },
    { ...entry, label: label + "支出", value: money(cost, true), flow: "cost" },
    { ...entry, label: label + "净流入", value: money(receipt - cost, true) },
  ];
  const summary = month + " 实收 " + money(receipt, true) + "，支出 " + money(cost, true)
    + "，净流入 " + money(receipt - cost, true) + "。";
  const focus = selection && { ...selection, note: summary, installmentId: undefined };
  return { day, scope, facts, focus, sources: focus ? [focus] : [], summary, recommendations: [
    !receipt && !cost ? "当月没有净收支，可查看流水确认是否存在冲正。" :
    receipt < cost ? "当月支出超过实收，先核对支出流水，再确认下一批待收款。" : "收支按记账日统计，未到账款项单独列在待收款中。",
  ] };
}
