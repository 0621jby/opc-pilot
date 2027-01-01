import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { allocateByDate, openTerms, aging, inWindow, outstanding, statementCsv, statementFor, statementText } from "../../src/modules/operations/collections";
import { applySample, createSample } from "../../src/modules/operations/sample";
import { actions, ledgerCsv, metrics, sampleEntries, samplePortfolio } from "../../src/modules/operations/report";
import { emptyProjects, operationSchema, type Operation, type Snapshot } from "../../src/modules/operations/model";
import { offset } from "../../src/modules/operations/values";

const today = "2027-01-02", now = today + "T04:00:00Z";
const book = (s: Snapshot) => samplePortfolio(s, today, emptyProjects);
const save = (s: Snapshot, input: Operation) => applySample(s, input, now, randomUUID).next;
function setup() {
  const s = createSample(today);
  const target = s.deals.find((d) => d.title === "装备租赁平台")!;
  const signed = save(s, {
    kind: "sign", dealId: target.id, version: target.version, signedOn: offset(today, -3), deliverOn: offset(today, 5),
    revision: 1, note: "内部合同编号", milestones: [{ title: "原型", dueOn: today }], installments: [
      { title: "第一笔", amount: 900001, dueOn: offset(today, 3) },
      { title: "第二笔", amount: 800002, dueOn: offset(today, -2) },
      { title: "尾款", amount: 1099997, dueOn: offset(today, 8) },
    ],
  });
  const deal = signed.deals[0];
  const terms = openTerms(deal);
  const base = { dealId: deal.id, version: deal.version };
  const receipt = {
    kind: "splitReceipt", ...base, bookedOn: today, amount: 1100000, note: "银行附言不对外",
    allocations: [{ installmentId: terms[0].id, amount: 800002 }, { installmentId: terms[1].id, amount: 299998 }],
  } as const;
  return { signed, deal, terms, base, receipt: operationSchema.parse(receipt) as Extract<Operation, {kind: "splitReceipt"}> };
}

describe("collection calendar and receivables", () => {
  it("keeps contractual arrears while moving only the reminder, and records no fictional money", () => {
    const { signed, terms, base } = setup();
    const nextOn = offset(today, 3);
    const logged = save(signed, { kind: "collection", ...base, installmentId: terms[0].id, nextOn, note: "客户约定下周确认" });
    expect(metrics(book(logged))).toEqual(metrics(book(signed)));
    const row = outstanding(book(logged).deals).find((r) => r.term.id === terms[0].id)!;
    expect(row.term).toMatchObject({ dueOn: terms[0].dueOn, followUpOn: nextOn, contactedAt: now });
    expect(inWindow(row.term, "late", today)).toBe(true);
    expect(inWindow(row.term, "contact", today)).toBe(false);
    expect(actions(book(logged).deals).find((a) => a.id === terms[0].id)?.date).toBe(nextOn);
    expect(logged.events[0].note).toBe("客户约定下周确认");
    const reset = save(logged, { kind: "collection", ...base, version: base.version + 1, installmentId: terms[0].id, nextOn: null, note: "按合同日期处理" });
    expect(actions(book(reset).deals).find((a) => a.id === terms[0].id)?.date).toBe(terms[0].dueOn);
  });
  it("refuses invalid, unknown or settled reminders and drops a completed term from the agenda", () => {
    const { signed, terms, base, receipt } = setup();
    const op = { kind: "collection", ...base, installmentId: terms[0].id, nextOn: offset(today, 1), note: "下次再核对" } as const;
    expect(() => save(signed, { ...op, nextOn: offset(today, -1) })).toThrow(/早于今天/);
    expect(() => save(signed, { ...op, installmentId: randomUUID() })).toThrow(/不存在/);
    const paid = save(save(signed, op), { ...receipt, version: base.version + 1 });
    expect(paid.deals[0].installments[1].followUpOn).toBeNull();
    expect(actions(book(paid).deals).some((a) => a.id === terms[0].id)).toBe(false);
    expect(() => save(paid, { ...op, version: base.version + 2 })).toThrow(/收清/);
  });
  it("separates expiry from feedback even when the feedback date is later", () => {
    const state = createSample(today);
    const deal = book(state).deals.find((d) => d.stage === "quoted")!;
    expect(actions([deal]).map((a) => a.kind)).toEqual(["follow", "expiry"]);
    expect(actions([{ ...deal, nextOn: offset(deal.validUntil!, 2) }]).map((a) => a.kind)).toEqual(["expiry", "follow"]);
    expect(actions([{ ...deal, nextOn: deal.validUntil }])).toHaveLength(1);
  });
  it("uses inclusive arrears boundaries and seven calendar days across year end", () => {
    const { signed } = setup();
    const row = outstanding(book(signed).deals)[0];
    const fake = (days: number) => ({ ...row, term: { ...row.term, remaining: 10, dueOn: offset(today, days) } });
    expect(aging([1, 0, -1, -7, -8, -30, -31].map(fake), today).map((b) => b.amount)).toEqual([20, 20, 20, 10]);
    expect([-1, 0, 6, 7].map((n) => inWindow(fake(n).term, "week", today))).toEqual([false, true, true, false]);
  });
});

describe("split posting, reconciliation and correction", () => {
  it("uses due date and exact cents, then returns an entire transfer to its original balances", () => {
    const { signed, deal, terms, base, receipt } = setup();
    expect(terms.map((t) => t.title)).toEqual(["第二笔", "第一笔", "尾款"]);
    expect(allocateByDate(terms, receipt.amount)).toEqual([800002, 299998, 0]);
    const saved = save(signed, receipt);
    const entries = saved.deals[0].entries;
    expect(deal.entries).toHaveLength(0);
    expect(entries).toHaveLength(2);
    expect(entries[0].batchId).toBeTruthy();
    expect(entries[0].batchId).toEqual(entries[1].batchId);
    expect(ledgerCsv(sampleEntries(saved, { page: 1, dealId: deal.id }))).toContain(entries[0].batchId);
    expect(metrics(book(saved)).remaining).toBe(metrics(book(signed)).remaining - receipt.amount);
    const reverse = { kind: "reverse", ...base, version: base.version + 1, entryId: entries[1].id, note: "退回误录" } as const;
    const undone = save(saved, reverse);
    expect(metrics(book(undone))).toEqual(metrics(book(signed)));
    expect(undone.deals[0].entries.slice(2).map((e) => e.reversalOf)).toEqual(entries.map((e) => e.id));
    for (const e of undone.deals[0].entries) {
      expect(() => save(undone, { ...reverse, version: base.version + 2, entryId: e.id })).toThrow(/冲正/);
    }
  });
  it("rejects duplicate, overpaid, mismatched and foreign allocations without partial effects", () => {
    const { signed, receipt } = setup();
    const [a, b] = receipt.allocations;
    for (const allocations of [
      [a, { ...b, installmentId: a.installmentId }], [a, { ...b, amount: 1 }],
      [{ ...a, amount: a.amount + 1 }, { ...b, amount: b.amount - 1 }], [a, { ...b, installmentId: randomUUID() }],
    ]) expect(() => save(signed, { ...receipt, allocations })).toThrow();
    expect(signed.deals[0].entries).toEqual([]);
    expect(operationSchema.safeParse({ ...receipt, allocations: [a] }).success).toBe(false);
    expect(operationSchema.safeParse({ ...receipt, batchId: randomUUID() }).success).toBe(false);
  });
  it("exports only the selected customer's signed rows and excludes internal information", () => {
    const { signed, receipt, deal } = setup();
    const state = save(signed, receipt);
    const data = book(state);
    const client = data.clients.find((c) => c.id === deal.clientId)!;
    client.name = "=SUM(A1)";
    client.notes = "私人联系方式";
    const all = statementFor(data, client.id, false)!;
    const unpaid = statementFor(data, client.id, true)!;
    expect(unpaid.totals.remaining).toBe(deal.amount - receipt.amount);
    expect(unpaid.rows).toHaveLength(2);
    expect(all.rows.length).toBeGreaterThan(unpaid.rows.length);
    expect(all.totals.remaining).toBe(unpaid.totals.remaining);
    expect(statementCsv(unpaid, false)).toContain("'=SUM(A1)");
    expect(statementText(unpaid, true)).toContain("示例数据");
    for (const field of ["私人联系方式", "银行附言不对外", "内部合同编号", "签单依据", "客户确认范围", "咖啡订阅商城", "微信", "设计协作与素材", "支出"]) {
      expect(JSON.stringify(all) + statementCsv(all, false) + statementText(all, false)).not.toContain(field);
    }
    expect(statementFor(data, randomUUID(), true)).toBeNull();
  });
});
