import { aging, outstanding } from "./collections";
import { metrics, type ActionItem, type Portfolio } from "./report";
import { money, offset } from "./values";

// Cash is attributed to the booked month, contracts to the signing month.
// Open balances and stages are live. Never reconstruct them from today's state
// and present the result as a historical month-end balance.
export function monthlyReview(book: Portfolio, queue: ActionItem[], requested?: string) {
  const i = book.months.findIndex((m) => m.month === requested);
  const index = i < 0 ? book.months.length - 1 : i;
  const current = book.months[index];
  const previous = book.months[index - 1];
  const { month, receipt, cost } = current;
  const signed = book.deals.filter((d) => d.signedOn?.startsWith(month));
  const contracts = signed.reduce((sum, d) => sum + d.amount, 0);
  const accepted = book.deals.filter((d) => d.acceptedOn?.startsWith(month));
  const net = receipt - cost;
  const today = book.today;
  const clients = new Map(book.clients.map((c) => [c.id, c.name]));
  const balances = outstanding(book.deals);
  const periods = aging(balances, today);
  const customers = new Map<string, { id: string; name: string; due: number; late: number; count: number }>();
  for (const { term, deal: { clientId } } of balances) {
    const customer = customers.get(clientId) ?? { id: clientId, name: clients.get(clientId)!, due: 0, late: 0, count: 0 };
    customer.due += term.remaining;
    if (term.dueOn < today) customer.late += term.remaining;
    customer.count += 1;
    customers.set(clientId, customer);
  }
  const accounts = [...customers.values()].sort((a, b) => b.late - a.late || b.due - a.due || a.id.localeCompare(b.id));
  const m = metrics(book);
  const pending = book.deals.filter((d) => d.stage === "accepted" && d.remaining);
  const pendingAmount = pending.reduce((n, d) => n + d.remaining, 0);
  const nextWeek = offset(today, 7);
  const actions = queue.filter((a) => a.date < nextWeek);
  const text = [
    "经营简报 · " + month,
    "实收 " + money(receipt) + "，支出 " + money(cost) + "，净流入 " + money(net) + "。",
    "签单 " + signed.length + " 项，共 " + money(contracts) + "。验收 " + accepted.length + " 项。",
    "", "当前经营情况 · " + today,
    "待收 " + money(m.remaining) + "，其中逾期 " + money(m.overdue) + "，未来 7 天到期 " + money(m.week) + "。",
    ...periods.map((b) => b.title + " · " + b.count + " 期 · " + money(b.amount)),
    m.open + " 个在跟商机，预计金额 " + money(m.forecast) + "。未签单金额不计入应收。",
    m.active + " 个项目正在交付，其中 " + m.reviews + " 个等待客户验收。",
    pending.length + " 个已验收项目仍有未收款，共 " + money(pendingAmount) + "。",
    "", "逾期及未来 7 天 · " + actions.length + " 项",
    ...actions.map((a) => a.date + "  " + clients.get(a.deal.clientId) + " · " + a.deal.title + " · " + a.title + (a.amount ? " " + money(a.amount) : "")),
  ].join("\n");
  return { month, current, previous, net, contracts, signed, accepted, periods, accounts, m, actions, text, pending, pendingAmount };
}
