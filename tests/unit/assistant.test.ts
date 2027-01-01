import { describe, it, expect } from "vitest";
import { emptyProjects } from "../../src/modules/operations/model";
import { createSample } from "../../src/modules/operations/sample";
import { actions, metrics, monthsFor, samplePortfolio, type Portfolio } from "../../src/modules/operations/report";
import { money, offset } from "../../src/modules/operations/values";
import { questionSchema, type Question } from "../../src/modules/assistant/contracts";
import { promptFor, validateSuggestion } from "../../src/modules/assistant/advisor";
import { evidenceFor, evidenceWithLedger } from "../../src/modules/assistant/insights";
import { readEngine } from "../../src/modules/assistant/ollama";

const today = "2027-01-01";
const book = samplePortfolio(createSample(today), today, emptyProjects);
const deal = book.deals.find((d) => d.stage === "active")!;
const lead = book.deals.find((d) => d.stage === "lead")!;
const input: Question = { role: "chief", job: "advice", question: "今天先做什么" };
const calc = (q: Partial<Question>, data = book) => evidenceFor(data, { ...input, ...q });
const empty: Portfolio = { today, deals: [], clients: [], months: monthsFor(today, []), work: emptyProjects };

describe("assistant business facts", () => {
  it("uses outstanding agenda items and their operational priority", () => {
    const queue = actions(book.deals).filter((a) => a.date <= today);
    const result = calc({});
    expect(result.sources.map((s) => s.dealId)).toEqual(queue.slice(0, 3).map((a) => a.deal.id));
    expect(result.facts[0].value).toBe(queue.filter((a) => a.date < today).length + " 项");
    expect(result.facts[1].value).toBe(queue.filter((a) => a.date === today).length + " 项");
    expect(calc({}, empty).sources).toHaveLength(0);
  });
  it("distinguishes open quotes, signed work and actual cash", () => {
    const pipeline = calc({ role: "sales", question: "在谈商机预计有多少钱" });
    expect(pipeline.facts[1].value).toBe(money(metrics(book).forecast, true));
    expect(pipeline.sources.every((r) => !book.deals.find((d) => d.id === r.dealId)?.signedOn)).toBe(true);
    expect(calc({ role: "finance", dealId: lead.id }).recommendations.join()).toContain("未签单");
    expect(calc({ question: "本月收支" }).facts[0].value).toBe(money(metrics(book).receipt, true));
  });
  it("includes today through day six, excludes overdue debt, day seven and settled terms", () => {
    const terms = [-1, 0, 6, 7, 3].map((n, i) => ({ ...deal.installments[0],
      id: String(i), dueOn: offset(today, n), remaining: i === 4 ? 0 : 1000 + i, followUpOn: offset(today, 10) }));
    const data = { ...book, deals: [{ ...deal, installments: terms, remaining: 4006 }] };
    const week = calc({ role: "finance", question: "7 天内回款" }, data);
    expect(week.sources).toHaveLength(2);
    expect(week.facts.map((f) => f.value)).toEqual(["¥40.06", "¥10.00", "¥20.03"]);
    const late = calc({ role: "finance", question: "逾期" }, data);
    expect(late.sources).toHaveLength(1);
    expect(late.sources[0].note).toContain("2026-12-31");
    expect(late.sources[0].note).toContain("2027-01-11");
    expect(week.recommendations[0]).toContain("实际到账");
  });
  it("rolls into the previous year without treating a negative net as income", () => {
    const data = { ...empty, months: monthsFor(today, [{ month: "2026-12", receipt: 111, cost: 250 }]) };
    const result = calc({ question: "上个月的净流入" }, data);
    expect(result.facts[2]).toMatchObject({ month: "2026-12", value: "−¥1.39", view: "money" });
    expect(result.sources).toEqual([]);
  });
  it("matches a named month against available ledger history without silently substituting the current month", () => {
    for (const query of ["2026年12月收支", "2026-12 实收", "12月的流水"]) {
      const answer = calc({ role: "finance", question: query });
      expect(answer.facts[0]).toMatchObject({ month: "2026-12", value: "¥36,100.00" });
    }
    const outside = calc({ role: "finance", question: "2020年5月的实收" });
    expect(outside.facts).toEqual([]);
    expect(outside.summary).toContain("可查询的收支月份");
  });
  it("queries only the specified month's scoped ledger and keeps notes and unrelated totals out of the prompt", async () => {
    const question: Question = { ...input, role: "finance", dealId: deal.id, question: "这笔业务上个月的收支" };
    const calls: string[][] = [];
    const read = async (id: string, month: string) => {
      calls.push([id, month]);
      return { receipt: 20199, cost: 32901, rows: [{ note: "不得进入提示词" }] };
    };
    const monthly = await evidenceWithLedger(book, question, read);
    expect(monthly.facts[0]).toMatchObject({ month: "2026-12", project: deal.id, value: "¥201.99", flow: "receipt" });
    expect(monthly.summary).toContain("−¥127.02");
    expect(promptFor(question, monthly).input).not.toMatch(/不得进入提示词|36,100/);
    const total = await evidenceWithLedger(book, { ...question, question: "累计实收" }, read);
    expect(total.facts[0].value).toBe(money(deal.paid, true));
    await expect(evidenceWithLedger(empty, question, read)).rejects.toThrow("未找到");
    expect(calls).toEqual([[deal.id, "2026-12"]]);
  });
  it("restricts an upcoming or overdue question to the chosen business and exact matching terms", () => {
    const terms = [0, 7, -1].map((n, i) => ({ ...deal.installments[0], id: String(i),
      dueOn: offset(today, n), remaining: 1300 + i }));
    const data = { ...book, deals: [{ ...deal, installments: terms, remaining: 3903 }, lead] };
    const ask = (question: string) => calc({ role: "finance", dealId: deal.id, question }, data);
    expect(ask("7天内到期").facts[0].value).toBe("¥13.00");
    expect(ask("30天内到期").facts[0].value).toBe("¥26.01");
    expect(ask("逾期金额").sources[0].installmentId).toBe("2");
  });
  it("keeps the three forecast periods disjoint across a year boundary and preserves cents", () => {
    const day = "2026-12-22";
    const terms = [-1, 0, 6, 7, 13, 14, 29, 30, 5].map((n, i) => ({ ...deal.installments[0], id: String(i),
      dueOn: offset(day, n), remaining: i === 8 ? 0 : 1000 + i, followUpOn: offset(day, 4) }));
    const rows = { ...book, today: day, deals: [{ ...deal, installments: terms }] };
    const result = calc({ role: "finance", question: "未来 30 天的回款怎么安排？" }, rows);
    expect(result.periods).toEqual([
      { from: "2026-12-22", through: "2026-12-28", count: 2, cents: 2003 },
      { from: "2026-12-29", through: "2027-01-04", count: 2, cents: 2007 },
      { from: "2027-01-05", through: "2027-01-20", count: 2, cents: 2011 },
    ]);
    expect(result.facts.map((f) => f.value)).toEqual(["¥60.21", "¥20.03", "¥10.00"]);
    expect(result.sources.map((r) => r.installmentId)).toEqual(["1", "2", "3"]);
    expect(result.summary).toContain("实际到账待确认");
    const p = promptFor({ ...input, role: "finance" }, result);
    expect(p.input).not.toContain("installmentId");
    expect(p.input).toContain("¥20.11");
  });
  it("shows full outstanding balance before an installment amount and honors a postponed reminder", () => {
    const terms = [-1, 2].map((n, i) => ({ ...deal.installments[0], title: i ? "尾款" : "首款",
      id: String(i), dueOn: offset(today, n), remaining: i ? 4009 : 8100, followUpOn: offset(today, 1) }));
    const data = { ...book, deals: [{ ...deal, installments: terms, remaining: 12109 }] };
    const detail = calc({ question: "还有多少没收", dealId: deal.id }, data);
    expect(detail.summary).toMatch(/^合计待收 ¥121\.09，共 2 期。最早一笔为首款待收 ¥81\.00/);
    const reminders = calc({ question: "今天要跟进哪些回款？" }, data);
    expect(reminders.sources).toHaveLength(0);
    expect(reminders.facts[1].value).toBe("¥81.00");
  });
  it("distinguishes upcoming delivery risk from actual overdue work", () => {
    const row = { ...deal, pending: [{ ...deal.pending[0], dueOn: today }], deliverOn: offset(today, 4) };
    const result = calc({ role: "project", question: "哪些项目可能延期" }, { ...book, deals: [row] });
    expect(result.facts[1].value).toBe("0 项");
    expect(result.sources[0].note).toContain(row.deliverOn);
    expect(result.summary).toContain("另有 1 项");
  });
  it("separates overdue milestones, unsigned work and customer review", () => {
    const data = { ...book, deals: [{ ...deal, pending: [{ ...deal.pending[0], dueOn: offset(today, -1) }] }, lead] };
    const result = calc({ question: "哪些项目延期？" }, data);
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0].note).toContain("待完成");
    expect(result.sources[0].note).toContain("逾期 1 天");
    const review = calc({ role: "project", question: "等待验收" });
    expect(review.sources.length).toBe(metrics(book).reviews);
    expect(review.sources[0].note).toContain("待验收");
  });
  it("scopes facts to one selected deal even if other names appear in the question", () => {
    const result = calc({ dealId: deal.id, question: lead.title + "回款多少" });
    expect(result.sources.map((s) => s.dealId)).toEqual([deal.id]);
    expect(JSON.stringify(result)).not.toContain(lead.title);
    expect(result.facts[2].value).toBe(money(deal.remaining, true));
    expect(() => calc({ dealId: deal.id }, empty)).toThrow("未找到");
  });
  it("resolves unambiguous names and requests a selection for matches across deals", () => {
    expect(calc({ question: lead.title + "如何跟进" }).focus?.dealId).toBe(lead.id);
    const many = { ...book, deals: [deal, { ...lead, clientId: deal.clientId }] };
    const name = book.clients.find((c) => c.id === deal.clientId)!.name;
    const result = calc({ question: name + "进度" }, many);
    expect(result.needsSelection).toBe(true);
    expect(result.focus).toBeUndefined();
    expect(result.sources.map((r) => r.dealId)).toEqual([deal.id, lead.id]);
  });
  it("rejects a quote or milestone draft for an incompatible stage", () => {
    expect(() => calc({ job: "quote", role: "sales", dealId: deal.id })).toThrow("阶段已变化");
    expect(() => calc({ job: "steps", role: "project", dealId: lead.id })).toThrow("阶段已变化");
  });
});

describe("assistant request and output boundaries", () => {
  it("accepts only typed jobs with a valid scope and explicit data options", () => {
    for (const change of [{ url: "http://localhost" }, { model: "external" }, { userId: "other" },
      { dealId: "unknown" }, { job: "message" }, { job: "quote", dealId: deal.id },
      { question: " " }, { includeBrief: true }, { question: "x".repeat(601) },
      { job: "lead", role: "sales", dealId: lead.id },
      { job: "message", dealId: lead.id, previous: { question: "q", answer: "a" } }]) {
      expect(questionSchema.safeParse({ ...input, ...change }).success).toBe(false);
    }
    expect(questionSchema.parse({ ...input, role: "sales", job: "lead" }).job).toBe("lead");
  });
  it("requires a dedicated model with a valid local application, port and digest", () => {
    const env: NodeJS.ProcessEnv = { NODE_ENV: "test", APP_URL: "http://127.0.0.1:3370",
      OPC_ASSISTANT_PORT: "50001", OPC_ASSISTANT_DIGEST: "a".repeat(64), OPC_ASSISTANT_MODEL: "qwen3.5:4b" };
    expect(readEngine(env)).toMatchObject({ port: 50001, model: "qwen3.5:4b" });
    for (const change of [{ OPC_LOCAL_AI: "off" }, { APP_URL: "http://127.0.0.1.invalid" }, { APP_URL: "https://external.invalid" },
      { OPC_ASSISTANT_PORT: "0" }, { OPC_ASSISTANT_PORT: "70000" }, { OPC_ASSISTANT_MODEL: "qwen3:cloud" },
      { OPC_ASSISTANT_DIGEST: "" }]) expect(readEngine({ ...env, ...change })).toBeNull();
  });
  it("projects selected facts without identifiers, contacts, notes, channels or project details", () => {
    const data = { ...book, clients: book.clients.map((c) => ({ ...c, channel: "私密渠道", contact: "私人称呼", notes: "备注内容" })) };
    const q = { ...input, dealId: lead.id };
    const evidence = calc(q, data);
    const prompt = promptFor(q, evidence, "客户原始需求");
    expect(prompt.input).toContain(lead.title);
    for (const field of [lead.id, deal.title, lead.clientId, "私密渠道", "私人称呼", "备注内容", "客户原始需求"]) {
      expect(prompt.input).not.toContain(field);
    }
    const included = promptFor({ ...q, includeBrief: true }, evidence, "客户原始需求" + "A".repeat(3000));
    expect(included.input).toContain("客户原始需求");
    expect(JSON.parse(included.input).需求摘要.length).toBe(1000);
  });
  it("never includes existing customers in new lead extraction", () => {
    const q: Question = { ...input, role: "sales", job: "lead", question: "只提供新需求" };
    const p = promptFor(q, calc(q));
    expect(JSON.parse(p.input)).toEqual({ 用户输入: q.question });
    const out = validateSuggestion({ customer: "猜测的公司", title: "需求梳理", brief: "待确认" }, q, p);
    expect(out.lead?.customer).toBe("");
  });
  it("omits costs and previous suggestions from customer-facing prompts", () => {
    const q: Question = { ...input, dealId: deal.id, job: "message", role: "finance",
      previous: { question: "内部问题", answer: "内部意见" } };
    const prompt = promptFor(q, calc(q));
    expect(prompt.input).not.toMatch(/累计支出|净流入|内部问题|内部意见/);
    expect(prompt.input).toContain("剩余待收");
  });
  it("checks localized dates, amounts and unit changes without accepting invented values", () => {
    const q = { ...input, question: "上月净流入" };
    const p = promptFor(q, calc(q));
    const parse = (answer: string) => validateSuggestion({ answer, items: [] }, q, p);
    expect(parse("2026 年 12 月净流入 27,400 元").answer).toContain("27,400");
    for (const bad of ["2026 年 11 月", "2025-12", "270,400 元", "27,400 万元", "¥2,740", "未核实的电话 13900139999"]) {
      expect(() => parse(bad)).toThrow("无法核实");
    }
  });
  it("blocks extra commands, unsafe links, false execution claims and model-created price lines", () => {
    const p = promptFor(input, calc(input));
    for (const raw of [{ answer: "建议", items: [], tool_calls: [] }, { answer: "我已为您发送", items: [] },
      { answer: "<script>bad</script>", items: [] }, { answer: "https://untrusted.invalid", items: [] },
      { answer: "无", items: ["1", "2", "3", "4"] }]) {
      expect(() => validateSuggestion(raw, input, p)).toThrow("无法核实");
    }
    const q: Question = { role: "sales", job: "quote", dealId: lead.id, question: "分项报价" };
    const quotePrompt = promptFor(q, calc(q));
    for (const items of [["同项", "同项"], ["仅一项"], ["设计 500 元", "验收"], ["核对\n内容", "验收"]]) {
      expect(() => validateSuggestion({ answer: "请确认", items }, q, quotePrompt)).toThrow("无法核实");
    }
    expect(validateSuggestion({ answer: "先确认范围", items: ["1. 设计", "2. 验收"] }, q, quotePrompt).items).toEqual(["设计", "验收"]);
  });
});
