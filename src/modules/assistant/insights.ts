import { AppError } from "../../lib/errors";
import { inWindow, outstanding } from "../operations/collections";
import { stages } from "../operations/model";
import { actions, isDelivering, isOpen, metrics, type DealSummary, type Portfolio } from "../operations/report";
import { clientKey, money, offset, relativeDay } from "../operations/values";
import type { Advisor, Fact, Grounding, Question, Source } from "./contracts";
import { monthlyCash, requestedMonth, upcomingBuckets } from "./cash-plan";

const week = (text: string) => /(?:^|\D)[7七]\s*天|一周|近期/.test(text);
const forecast = (text: string) => /(?:^|\D)(?:30|三十)\s*天|未来一个月|未来\s*1\s*个月|现金流预测|预测现金流/.test(text);
const booked = (query: string) => /上个?月|本月|这个月|下个?月|\d+\s*月|收[支入]|实收|支出|净流|成本|流水|现金流/.test(query) &&
  !forecast(query) && !week(query) && !/待收|逾期|应收|预计|到期|累计|历史总/.test(query);
const amount = (value: number) => money(value, true);
const dated = (day: string, today: string) => day + (day < today ? "（" + relativeDay(day, today) + "）" : "");
const waiting = (deal: DealSummary, today: string) => {
  const terms = outstanding([deal]);
  const term = terms[0]?.term;
  if (!term) return deal.signedOn ? "已结清" : "尚未签单";
  const total = terms.length > 1 ? "合计待收 " + amount(deal.remaining) + "，共 " + terms.length + " 期。最早一笔为" : "";
  return total + term.title + "待收 " + amount(term.remaining) + "，到期日 " + dated(term.dueOn, today)
    + (term.followUpOn ? "，跟进日 " + term.followUpOn : "");
};

function lens(role: Advisor, text: string): Advisor {
  if (role !== "chief") return role;
  if (/收[入支款到]|[尾回欠付]款|待收|应收|实收|没收|进账|支出|现金|净流|流水|成本|逾期款|能收/.test(text)) return "finance";
  if (/商机|报价|销售|在谈|客户跟进|线索/.test(text)) return "sales";
  if (/交[付稿]|验收|里程碑|延期|项目进度/.test(text)) return "project";
  return role;
}

export function matches(book: Portfolio, text: string) {
  const q = clientKey(text);
  const names = book.clients.filter((c) => c.name.length > 1 && q.includes(clientKey(c.name)));
  const titles = book.deals.filter((d) => d.title.length > 1 && q.includes(clientKey(d.title)));
  const clients = new Set(names.map((c) => c.id));
  if (titles.length) {
    const both = titles.filter((d) => clients.has(d.clientId));
    return both.length ? both : titles;
  }
  return book.deals.filter((d) => clients.has(d.clientId));
}

// Use the same signed amounts, reversals, calendar and reminder rules as the
// ledger and agenda. Only the selected rows can become model input.
export function evidenceFor(book: Portfolio, q: Question): Grounding {
  const { today: day, deals } = book;
  if (q.job === "lead") return { day, scope: "新商机", facts: [], sources: [],
    summary: "仅根据本次输入整理商机。", recommendations: [] };
  const query = q.question;
  const role = lens(q.role, query);
  const clients = new Map(book.clients.map((c) => [c.id, c]));
  function source(d: DealSummary, note: string, finance = false, installmentId?: string): Source {
    const c = clients.get(d.clientId);
    if (!c) throw new AppError(404, "BUSINESS_MISSING", "未找到这笔业务，请刷新后重试。");
    return { dealId: d.id, clientId: c.id, version: d.version, clientVersion: c.version,
      title: d.title, client: c.name, note, finance, installmentId };
  }
  const match = q.dealId ? deals.filter((d) => d.id === q.dealId) : matches(book, query);
  if (q.dealId && !match.length) throw new AppError(404, "BUSINESS_MISSING", "未找到这笔业务，请刷新后重试。");
  if (match.length > 1) return { day, scope: "多笔业务", facts: [], needsSelection: true,
    summary: "匹配到 " + match.length + " 笔业务，请先选择要分析的那一笔。",
    recommendations: [], sources: match.slice(0, 3).map((d) => source(d, stages[d.stage])) };
  if (match.length) {
    const deal = match[0];
    if ((q.job === "quote" && !isOpen(deal)) || (q.job === "steps" && deal.stage !== "active")) {
      throw new AppError(409, "STAGE_CHANGED", "业务阶段已变化，请刷新并重新选择操作。");
    }
    const signed = !!deal.signedOn;
    const finance = signed && role === "finance";
    if (finance && q.job === "advice" && (week(query) || forecast(query) || /逾期/.test(query))) {
      const filter = forecast(query) ? "monthAhead" : week(query) ? "week" : "late";
      const terms = outstanding([deal]).filter(({ term }) => inWindow(term, filter, day));
      const label = filter === "late" ? "已逾期" : filter === "week" ? "7 天内到期" : "30 天内到期";
      const sum = amount(terms.reduce((n, r) => n + r.term.remaining, 0));
      const summary = label + " " + terms.length + " 笔，合计 " + sum + "。" + (filter === "late" ? "" : "实际到账待确认。");
      const focus = source(deal, summary, true, terms[0]?.term.id);
      const sources = terms.slice(0, 3).map(({ term }) => source(deal,
        term.title + " · " + amount(term.remaining) + " · 到期 " + dated(term.dueOn, day), true, term.id));
      return { day, scope: deal.title, filter, focus, sources: sources.length ? sources : [focus],
        periods: filter === "monthAhead" ? upcomingBuckets(terms, day) : undefined,
        facts: [{ label, value: sum }, { label: "合计待收", value: amount(deal.remaining) },
          { label: "累计实收", value: amount(deal.paid) }], summary,
        recommendations: terms.length ? ["先核对「" + terms[0].term.title + "」的付款安排，确认到账后再入账。"] : [] };
    }
    const next = actions([deal])[0];
    const pending = deal.pending.slice(0, 3).map((s) => "待完成 " + s.title + " · " + dated(s.dueOn, day));
    const showCash = finance && q.job === "advice" && /实收|收[入支]|支出|成本|净流/.test(query);
    const note = showCash ? "累计实收 " + amount(deal.paid) + "，支出 " + amount(deal.cost)
      + "，净流入 " + amount(deal.paid - deal.cost) + "。" : finance ? waiting(deal, day) : [
      stages[deal.stage],
      deal.stage === "quoted" && deal.validUntil ? "报价有效至 " + deal.validUntil : "",
      deal.stage === "active" ? pending.join("，") || "里程碑已完成，可准备提交验收" : "",
      deal.stage === "accepted" ? "验收日 " + deal.acceptedOn : "",
      deal.nextOn ? "跟进日 " + dated(deal.nextOn, day) : "",
      role === "chief" && deal.remaining ? waiting(deal, day) : "",
    ].filter(Boolean).join(" · ");
    const focus = source(deal, note, finance, finance && !showCash ? outstanding([deal])[0]?.term.id : undefined);
    let facts: Fact[];
    if (!signed) {
      facts = [{ label: "阶段", value: stages[deal.stage] },
        { label: deal.stage === "quoted" ? "报价金额" : "预计金额", value: deal.amount ? amount(deal.amount) : "未定" },
        { label: "下次跟进", value: deal.nextOn ?? "未安排" }];
    } else if (finance) {
      facts = [{ label: "累计实收", value: amount(deal.paid) }, { label: "累计支出", value: amount(deal.cost) },
        { label: "剩余待收", value: amount(deal.remaining) }];
    } else {
      facts = [{ label: "阶段", value: stages[deal.stage] }, { label: "里程碑", value: deal.progress.done + " / " + deal.progress.total },
        { label: "交付日", value: deal.deliverOn ?? "未定" }];
    }
    const advice: string[] = [];
    if (finance) {
      if (deal.remaining) advice.push("先核实到账记录，再按跟进日联系客户。跟进日不改变原到期日。");
      else advice.push("待收已清零，可打开账本复核每笔收支。");
    } else if (!signed && role === "finance") {
      advice.push("这笔业务未签单，预计金额不计入待收款。");
    } else if (deal.stage === "lead") advice.push("确认需求范围、预算和验收标准，再准备分项报价。");
    else if (deal.stage === "quoted") advice.push(deal.validUntil && deal.validUntil < day
      ? "报价已过期，先核对需求和价格，再出新版报价。" : "确认客户对报价范围和付款计划还有哪些疑问。");
    else if (deal.stage === "review") advice.push("请客户确认验收意见，收到明确回复后再登记验收。");
    else if (deal.stage === "active") advice.push(pending.length ? "先核实「" + deal.pending[0].title + "」的进度和阻塞原因。" : "核对交付物，准备提交验收。");
    else if (deal.stage === "accepted" && deal.remaining) advice.push("交付已验收，下一步核对未结款项。");
    if (signed && !finance && next && next.kind === "receipt" && role === "chief") advice.push("按计划核对 " + next.title + " 的到账情况。");
    return { day, scope: deal.title, focus, sources: [focus], facts, summary: note, recommendations: advice };
  }

  const scope = "全部业务";
  const m = metrics(book);
  const cutoff = offset(day, 7);
  const inWeek = (d: string | null) => !!d && d >= day && d < cutoff;
  if (role === "finance") {
    if (/累计|历史总/.test(query) && /实收|收[入支]|支出|成本|净流/.test(query)) {
      const receipt = deals.reduce((n, d) => n + d.paid, 0);
      const cost = deals.reduce((n, d) => n + d.cost, 0);
      return { day, scope, sources: [], facts: [
        { label: "累计实收", value: amount(receipt), view: "money", flow: "receipt" },
        { label: "累计支出", value: amount(cost), view: "money", flow: "cost" },
        { label: "累计净流入", value: amount(receipt - cost), view: "money", tab: "entries" },
      ], summary: "累计实收 " + amount(receipt) + "，累计支出 " + amount(cost) + "，净流入 " + amount(receipt - cost) + "。",
      recommendations: ["按记账日统计全部收支，未收的合同款不计入实收。"] };
    }
    if (booked(query)) {
      const requested = requestedMonth(query, book);
      return monthlyCash(book, book.months.find((row) => row.month === requested));
    }
    const filter = forecast(query) ? "monthAhead" : week(query) ? "week" : /逾期|过期|欠款/.test(query) ? "late" : /今天.*跟进/.test(query) ? "contact" : "all";
    const rows = outstanding(deals).filter((r) => inWindow(r.term, filter, day));
    const facts: Fact[] = [{ label: "累计待收", value: amount(m.remaining), view: "money" },
      { label: "已逾期", value: amount(m.overdue), view: "money", range: "late" },
      { label: "7 天内到期", value: amount(m.week), view: "money", range: "week" }];
    const sources = rows.slice(0, 3).map(({ deal, term }) => source(deal,
      term.title + " · " + amount(term.remaining) + " · 到期 " + dated(term.dueOn, day)
      + (term.followUpOn ? " · 跟进 " + term.followUpOn : ""), true, term.id));
    if (filter === "monthAhead") {
      const periods = upcomingBuckets(rows, day);
      const value = amount(periods.reduce((sum, period) => sum + period.cents, 0));
      const total: Fact = { label: "30 天内到期", value, view: "money", range: "monthAhead" };
      return { day, scope, filter, periods, facts: [total, facts[2], facts[1]], sources,
        summary: day + " 至 " + offset(day, 29) + " 共有 " + rows.length + " 笔合同款到期，合计 " + value +
          "。不含逾期款和未来支出，实际到账待确认。",
        recommendations: [m.overdue ? "已逾期款项请单独核对，避免与即将到期的款项重复计算。" :
          "按到期日安排核对，本期数据不足以预测账户余额。"] };
    }
    const summary = filter === "week" ? day + " 至 " + offset(day, 6) + " 共 " + rows.length + " 笔到期，合计 " + amount(m.week) + "。实际到账时间待确认。"
      : filter === "late" ? "逾期 " + rows.length + " 笔，合计 " + amount(m.overdue) + "。"
      : filter === "contact" ? "截至今天有 " + rows.length + " 笔款项需要跟进，合计 " + amount(rows.reduce((n, r) => n + r.term.remaining, 0)) + "。"
      : "累计待收 " + amount(m.remaining) + "，其中已逾期 " + amount(m.overdue) + "。";
    return { day, scope, filter, facts, sources, summary, recommendations: [
      filter === "week" ? "按合同到期日统计，不含已逾期款项。实际到账以收款记录为准。"
        : rows.length ? "按到期日从早到晚核对到账情况，已约定跟进日的款项按约联系。" : "当前范围没有未结清的款项。"] };
  }
  if (role === "sales") {
    const open = deals.filter(isOpen);
    const quotes = open.filter((d) => d.stage === "quoted");
    const ending = quotes.filter((d) => inWeek(d.validUntil));
    const follow = open.filter((d) => d.nextOn && d.nextOn <= day);
    const expiry = /过期|到期|失效|有效期/.test(query);
    const pipeline = /在谈|多少|预计|总[额价]/.test(query);
    const pool = expiry ? ending : pipeline ? open : follow;
    const rows = [...pool].sort((a, b) => pipeline && !expiry ? b.amount - a.amount :
      (expiry ? a.validUntil! : a.nextOn ?? "").localeCompare(expiry ? b.validUntil! : b.nextOn ?? ""));
    const facts: Fact[] = [{ label: "在跟商机", value: m.open + " 笔", view: "sales" },
      { label: "预计金额", value: amount(m.forecast), view: "sales" },
      { label: "已报价", value: quotes.length + " 笔", view: "sales", stage: "quoted" }];
    const sources = rows.slice(0, 3).map((d) => source(d, (d.amount ? amount(d.amount) : "金额未定") + " · "
      + (expiry ? "有效至 " + d.validUntil : "跟进 " + (d.nextOn ? dated(d.nextOn, day) : "未安排"))));
    const summary = expiry ? "未来 7 天内有 " + ending.length + " 份报价到期。"
      : pipeline ? "在跟 " + m.open + " 笔，预计金额合计 " + amount(m.forecast) + "。"
      : "截至今天有 " + follow.length + " 笔商机需跟进，另有 " + ending.length + " 份报价在未来 7 天内到期。";
    return { day, scope, facts, sources, summary, recommendations: [
      pipeline && !expiry ? "预计金额未计入已签合同和实际收款。"
        : expiry ? "已过期 " + quotes.filter((d) => d.validUntil && d.validUntil < day).length + " 份，续报前需重新核对条款。"
        : rows.length ? "先确认客户的决策时间，再记录下一次跟进日期。" : "可以检查在跟商机，或整理新的客户需求。",
    ] };
  }
  if (role === "project") {
    const ongoing = deals.filter(isDelivering);
    const date = (d: DealSummary) => (d.stage === "review" ? d.nextOn : d.pending[0]?.dueOn ?? d.deliverOn) ?? "";
    const reviews = /验收/.test(query);
    const soon = week(query);
    const atRisk = ongoing.filter((d) => d.stage === "active" && (date(d) < day || (d.deliverOn && d.deliverOn < day)));
    const near = ongoing.filter((d) => d.stage === "active" && date(d) >= day && inWeek(d.deliverOn));
    const risk = /延期|风险/.test(query);
    const rows = (reviews ? ongoing.filter((d) => d.stage === "review") :
      soon ? ongoing.filter((d) => d.stage === "active" && (inWeek(d.deliverOn) || d.pending.some((s) => inWeek(s.dueOn)))) :
      risk ? [...atRisk, ...near] : /超期|逾期/.test(query) ? atRisk : ongoing).sort((a, b) => date(a).localeCompare(date(b)));
    const facts: Fact[] = [{ label: "进行中", value: m.active + " 项", view: "delivery" },
      { label: "交付超期", value: atRisk.length + " 项" }, { label: "待验收", value: m.reviews + " 项", view: "delivery", stage: "review" }];
    const sources = rows.slice(0, 3).map((d) => {
      const step = soon ? d.pending.find((s) => inWeek(s.dueOn)) : d.pending[0];
      const note = d.stage === "review" ? "待验收 · 跟进 " + d.nextOn : step ? "待完成 " + step.title + " · " + dated(step.dueOn, day)
        : "交付 " + dated(d.deliverOn!, day);
      return source(d, note + " · 整体进度 " + d.progress.done + "/" + d.progress.total +
        (step && d.deliverOn && d.deliverOn !== step.dueOn ? " · 交付 " + d.deliverOn : ""));
    });
    return { day, scope, facts, sources,
      summary: reviews ? "有 " + m.reviews + " 个项目在等客户验收。" :
        soon ? "未来 7 天有 " + rows.length + " 个项目需要交付或完成里程碑。" :
        "进行中 " + ongoing.length + " 项，交付日或里程碑已超期 " + atRisk.length + " 项。" +
          (risk ? "另有 " + near.length + " 项将在 7 天内交付，需核对进度。" : ""),
      recommendations: [reviews ? "按跟进日确认客户反馈，有修改意见时再登记返工。" :
        atRisk.length ? "先核实超期项的阻塞原因，再确认是否需要与客户协商延期。" : "检查临近节点需要的资料和客户确认。"] };
  }

  const queue = actions(deals);
  const late = queue.filter((a) => a.date < day);
  const today = queue.filter((a) => a.date === day);
  const due = queue.filter((a) => a.date <= day);
  const rows = week(query) ? queue.filter((a) => inWeek(a.date)) : due;
  const facts: Fact[] = [{ label: "逾期待办", value: late.length + " 项", view: "agenda", range: "late" },
    { label: "今天到期", value: today.length + " 项", view: "agenda", range: "today" },
    { label: "本月净流入", value: amount(m.net), view: "money", month: day.slice(0, 7) }];
  const sources = rows.slice(0, 3).map((a) => source(a.deal, a.title +
    (a.amount ? " · 待收 " + amount(a.amount) : "") + " · " + dated(a.date, day), a.kind === "receipt",
    a.kind === "receipt" ? a.id : undefined));
  return { day, scope, facts, sources, summary: week(query) ? "未来 7 天共 " + rows.length + " 项待办。" :
    "今天到期 " + today.length + " 项，另有 " + late.length + " 项待办已逾期。",
    recommendations: [rows.length ? "按日期先后处理，同一天优先核对金额较大的应收款。" :
      deals.length ? "当前范围没有待办，可查看后续日程。" : "可以先到销售顾问整理客户需求，建立第一笔商机。"] };
}

// Only a monthly question about one signed deal needs a ledger read. Resolve
// ownership and scope first, then use only the grouped monthly totals.
export async function evidenceWithLedger(book: Portfolio, q: Question,
  totals: (dealId: string, month: string) => Promise<{ receipt: number; cost: number }>): Promise<Grounding> {
  const result = evidenceFor(book, q);
  const focus = result.focus;
  if (!focus?.finance || q.job !== "advice" || !booked(q.question) ||
    !/(?:上|下|这)个?月|本月|\d+\s*月|\d{4}[-\/]\d{1,2}/.test(q.question)) return result;
  const month = requestedMonth(q.question, book);
  if (!book.months.some((row) => row.month === month)) return monthlyCash(book, undefined, focus);
  const { receipt, cost } = await totals(focus.dealId, month);
  return monthlyCash(book, { month, receipt, cost }, focus);
}
