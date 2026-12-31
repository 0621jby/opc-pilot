import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decide } from "../../src/modules/operations/decide";
import { operationSchema, type Context, type Operation } from "../../src/modules/operations/model";
import { businessDay, clientKey, csv, daysUntil, lineTotal, money, monthAt, offset, parseMoney } from "../../src/modules/operations/values";
import { actions, metrics, samplePortfolio } from "../../src/modules/operations/report";
import { emptyProjects } from "../../src/modules/operations/model";

const now = "2026-12-29T08:11:11Z", today = "2026-12-29";
const client = { name: "原野工作室", contact: "张工", channel: "", notes: "" };
const call = (input: Operation, state: Context = {}) => decide(operationSchema.parse(input), state, now, randomUUID);
const lead = () => call({ kind: "newDeal", title: "数据分析", client, brief: "", amount: 0, nextOn: today });
function quote() {
  const state = lead();
  return call({ kind: "quote", dealId: state.deal!.id, version: 1, clientVersion: 1,
    lines: [{ name: "图表", unit: 1088, quantity: 3 }], seller: "一人工作室", terms: "",
    nextOn: today, validUntil: "2027-01-01" }, state);
}
function sign() {
  const state = quote();
  return call({ kind: "sign", dealId: state.deal!.id, version: 2, revision: 1, signedOn: "2026-12-10",
    deliverOn: today, note: "", milestones: [{ title: "定稿", dueOn: today }],
    installments: [{ title: "首款", amount: 1200, dueOn: "2026-12-10" }, { title: "尾款", amount: 2064, dueOn: today }] }, state);
}
describe("business dates and monetary integrity", () => {
  it("parses decimal strings without floating point rounding", () => {
    expect(parseMoney("0.29")).toBe(29);
    expect(parseMoney("105.5")).toBe(10550);
    expect(parseMoney("20000000.00")).toBe(2_000_000_000);
    for (const invalid of ["12.001", "NaN", "1e2", "-1", "", "20000000.01", ".2", " 3 0", "1,000"]) {
      expect(parseMoney(invalid)).toBeNull();
    }
    expect(money(-200030)).toBe("−¥2,000.30");
    expect(lineTotal([{ unit: 29, quantity: 3, name: "项" }])).toBe(87);
  });
  it("rejects non-day strings, impossible leap dates, injected fields and fractional cents", () => {
    const fields = { kind: "newDeal", client, title: "任务", brief: "", amount: 0, nextOn: today };
    for (const input of [{ amount: 1.5 }, { nextOn: "2026-02-29" }, { nextOn: "2026-06-01T00:00:00Z" }, { ownerId: "foreign" }, { title: "\0" }]) {
      expect(operationSchema.safeParse({ ...fields, ...input }).success).toBe(false);
    }
  });
  it("computes Chinese calendar days independently of machine locale and rolls the year", () => {
    expect(businessDay("2026-12-31T15:59:59.999Z")).toBe("2026-12-31");
    expect(businessDay("2026-12-31T16:00:00Z")).toBe("2027-01-01");
    expect(monthAt("2026-01-31", -1)).toBe("2025-12");
    expect(daysUntil("2024-03-01", "2024-02-28")).toBe(2);
    expect(offset("2024-03-01", -1)).toBe("2024-02-29");
  });
  it("normalizes duplicate client names and neutralizes spreadsheet expressions", () => {
    expect(clientKey(" ＡＣME  设计 ")).toBe("acme 设计");
    const output = csv([["=SUM(A1)", "  +1", "\t@公式", '中文,"引号"\n第二行', -1.1]]);
    expect(output).toContain(`"'=SUM(A1)","'  +1","'\t@公式"`);
    expect(output).toContain('"中文,""引号""\n第二行",-1.10');
  });
});
describe("engagement state transitions", () => {
  it("keeps immutable versions and rejects stale or expired quotes", () => {
    const state = quote(), dealId = state.deal!.id;
    const next = call({ kind: "quote", dealId, version: 2, clientVersion: 1, seller: "甲", terms: "",
      lines: [{ name: "进阶包", unit: 300, quantity: 1 }], validUntil: today, nextOn: today }, state);
    expect(state.deal?.quotes).toHaveLength(1);
    expect(next.deal?.quotes.map((q) => q.amount)).toEqual([3264, 300]);
    const input = { kind: "sign", dealId, version: 3, revision: 1, note: "", signedOn: today, deliverOn: today,
      milestones: [{ title: "初稿", dueOn: today }], installments: [{ title: "全款", amount: 300, dueOn: today }] } as const;
    expect(() => call(operationSchema.parse(input), next)).toThrow(/刷新/);
    expect(() => decide(operationSchema.parse({ ...input, revision: 2 }), next, "2026-12-30", randomUUID)).toThrow(/过期/);
  });
  it("requires completed milestones, preserves revisions, separates acceptance and settlement", () => {
    let state = sign();
    const { id: dealId, milestones } = state.deal!;
    expect(() => call({ kind: "submit", dealId, version: 3, nextOn: today, note: "资料包" }, state)).toThrow(/里程碑/);
    state = call({ kind: "check", dealId, version: 3, milestoneId: milestones[0].id, done: true }, state);
    state = call({ kind: "submit", dealId, version: 4, nextOn: today, note: "资料包" }, state);
    state = call({ kind: "revise", dealId, version: 5, dueOn: today, note: "增加图例" }, state);
    expect(state.deal?.milestones).toHaveLength(2);
    expect(state.deal?.stage).toBe("active");
    state = call({ kind: "check", dealId, version: 6, milestoneId: state.deal!.milestones[1].id, done: true }, state);
    state = call({ kind: "submit", dealId, version: 7, nextOn: today, note: "第二版" }, state);
    state = call({ kind: "accept", dealId, version: 8, acceptedOn: today, note: "邮件确认" }, state);
    const book = samplePortfolio({ deals: [state.deal!], clients: [state.client], events: [] }, today, emptyProjects);
    expect(metrics(book)).toMatchObject({ remaining: 3264, overdue: 1200, active: 0, week: 2064 });
    expect(actions(book.deals).map((a) => a.kind)).toEqual(["receipt", "receipt"]);
  });
  it("keeps lost leads out of the forecast and restores their quote when reopened", () => {
    const before = quote(), dealId = before.deal!.id;
    const closed = call({ kind: "lose", dealId, version: 2, note: "延期" }, before);
    const report = samplePortfolio({ deals: [closed.deal!], clients: [closed.client], events: [] }, today, emptyProjects);
    expect(metrics(report).forecast).toBe(0);
    expect(actions(report.deals)).toHaveLength(0);
    expect(call({ kind: "reopen", dealId, version: 3, nextOn: today }, closed).deal?.stage).toBe("quoted");
  });
  it("rejects backdated receipts before signing and invalid milestone rescheduling", () => {
    const state = sign(), dealId = state.deal!.id;
    expect(() => call({ kind: "receipt", dealId, version: 3, amount: 700, installmentId: state.deal!.installments[0].id, bookedOn: "2026-10-10", note: "" }, state)).toThrow(/发生日期/);
    expect(() => call({ kind: "reschedule", dealId, version: 3, target: "milestone", targetId: state.deal!.milestones[0].id, dueOn: "2027-01-01", note: "延期" }, state)).toThrow(/交付日/);
  });
});
