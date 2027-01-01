import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../../src/lib/database";
import { executeOperation } from "../../src/modules/operations/storage";
import { readDeal, readHistory, readPortfolio, readLedger } from "../../src/modules/operations/queries";
import { actions, ledgerCsv } from "../../src/modules/operations/report";
import { statementFor } from "../../src/modules/operations/collections";
import { businessDay, offset } from "../../src/modules/operations/values";
import type { Operation } from "../../src/modules/operations/model";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/^\/opc_test_[a-f0-9]{32}$/.test(new URL(url).pathname)) throw new Error("Run in the isolated integration database.");
const db = createDatabase(url);
afterAll(() => db.$disconnect());
const today = businessDay(), due = offset(today, -2), nextOn = offset(today, 3);
const run = (owner: string, input: Operation, requestId = randomUUID()) => executeOperation(db, owner, { requestId, input });

async function agreement() {
  const owner = (await db.user.create({ data: { name: "测试工作室", email: randomUUID() + "@opc.invalid" } })).id;
  const client = { name: "模拟客户", notes: "客户隐私", contact: "测试姓名", channel: "" };
  const created = await run(owner, { kind: "newDeal", title: "进度款", brief: "", amount: 123401, client, nextOn: today });
  const dealId = created.dealId!;
  await run(owner, { kind: "quote", dealId, version: 1, clientVersion: 1, seller: "测试工作室",
    lines: [{ name: "服务", unit: 123401, quantity: 1 }], validUntil: today, nextOn: today, terms: "" });
  await run(owner, { kind: "sign", dealId, version: 2, signedOn: due, deliverOn: nextOn, note: "", revision: 1,
    milestones: [{ title: "交付", dueOn: nextOn }], installments: [
      { title: "首款", amount: 50000, dueOn: due }, { title: "尾款", amount: 73401, dueOn: nextOn },
    ] });
  const { deal } = await readDeal(db, owner, dealId);
  const [a, b] = deal.installments;
  const split: Extract<Operation, { kind: "splitReceipt" }> = {
    kind: "splitReceipt", dealId, version: deal.version, bookedOn: today, amount: 60001, note: "存根",
    allocations: [{ installmentId: a.id, amount: 50000 }, { installmentId: b.id, amount: 10001 }],
  };
  const contact: Operation = { kind: "collection", dealId, version: deal.version, installmentId: a.id, nextOn, note: "已沟通，约定回电" };
  return { owner, dealId, clientId: created.clientId, a, b, split, contact };
}

describe("collection follow-up and split payments in PostgreSQL", () => {
  it("keeps the overdue balance, remembers a contact and clears the reminder on settlement", async () => {
    const { owner, dealId, a, split, contact, clientId } = await agreement();
    await run(owner, contact);
    const before = await readPortfolio(db, owner);
    const scheduled = before.deals[0].installments[0];
    expect(scheduled).toMatchObject({ dueOn: due, remaining: 50000, followUpOn: nextOn });
    expect(scheduled.contactedAt).toBeTruthy();
    expect(actions(before.deals).find((i) => i.id === a.id)?.date).toBe(nextOn);
    expect(statementFor(before, clientId, false)?.totals.overdue).toBe(50000);
    const journal = await readHistory(db, owner, { page: 1, dealId });
    expect(journal.rows[0]).toMatchObject({ kind: "collection", note: contact.note });
    await run(owner, { ...split, version: 4 });
    expect((await readDeal(db, owner, dealId)).deal.installments[0]).toMatchObject({ followUpOn: null, dueOn: due });
    expect(statementFor(await readPortfolio(db, owner), clientId, false)?.totals).toEqual({ paid: 60001, remaining: 63400, overdue: 0, amount: 123401 });
  });
  it("commits exactly once on a retry, exports both allocations and reverses them together exactly once", async () => {
    const { owner, dealId, split } = await agreement(), key = randomUUID();
    const results = await Promise.all([run(owner, split, key), run(owner, split, key)]);
    expect(results.map((r) => r.replayed).sort()).toEqual([false, true]);
    const posted = await readLedger(db, owner, { page: 1 }, true);
    expect(posted).toMatchObject({ total: 2, receipt: 60001 });
    const batch = posted.rows[0].batchId!;
    expect(batch).toBeTruthy();
    expect(ledgerCsv(posted.rows).split(batch)).toHaveLength(3);
    const pair = posted.rows.map((row) => run(owner, { kind: "reverse", entryId: row.id, version: 4, note: "误录", dealId }));
    const attempts = await Promise.allSettled(pair);
    expect(attempts.filter((p) => p.status === "fulfilled")).toHaveLength(1);
    const corrected = await readLedger(db, owner, { page: 1 });
    expect(corrected).toMatchObject({ total: 4, receipt: 0, cost: 0 });
    expect(corrected.rows.filter((row) => row.reversed)).toHaveLength(2);
    expect(corrected.rows.every((e) => e.batchId === batch)).toBe(true);
    expect((await readDeal(db, owner, dealId)).deal.version).toBe(5);
    expect((await readHistory(db, owner, { page: 1 })).total).toBe(5);
    await expect(run(owner, { kind: "reverse", entryId: posted.rows[1].id, version: 5, note: "重复操作", dealId })).rejects.toMatchObject({ status: 409 });
  });
  it("rejects foreign terms, identity injection and an invalid last allocation without creating activity or cash", async () => {
    const a = await agreement(), b = await agreement();
    await expect(run(b.owner, a.contact)).rejects.toMatchObject({ status: 404 });
    await expect(run(a.owner, { ...a.contact, installmentId: b.a.id })).rejects.toMatchObject({ status: 404 });
    const [first, second] = a.split.allocations;
    await expect(run(a.owner, { ...a.split, allocations: [first, { ...second, installmentId: b.b.id }] })).rejects.toMatchObject({ status: 404 });
    await expect(run(a.owner, { ...a.split, amount: 123402, allocations: [first, { ...second, amount: 73402 }] })).rejects.toMatchObject({ code: "OVERPAYMENT" });
    await expect(executeOperation(db, b.owner, { requestId: randomUUID(), input: { ...a.split, ownerId: a.owner } })).rejects.toMatchObject({ status: 400 });
    expect((await readLedger(db, a.owner, { page: 1 })).total).toBe(0);
    expect((await readHistory(db, a.owner, { page: 1 })).total).toBe(3);
    expect((await readDeal(db, a.owner, a.dealId)).deal.version).toBe(3);
  });
  it("rejects incomplete transfers and partial reversals at commit, then reuses the connection after rollback", async () => {
    const { owner, dealId, split, a } = await agreement();
    const partial = {
      id: randomUUID(), ownerId: owner, dealId, installmentId: a.id, amount: 1, flow: "receipt" as const,
      bookedOn: new Date(today), createdAt: new Date(), batchId: randomUUID(), note: "不完整转账",
    };
    await expect(db.opsEntry.create({ data: partial })).rejects.toThrow();
    expect((await readLedger(db, owner, { page: 1 })).total).toBe(0);
    await run(owner, split);
    const posted = await db.opsEntry.findFirstOrThrow({ where: { ownerId: owner } });
    const correction = { ...posted, id: randomUUID(), amount: -posted.amount, reversalOf: posted.id };
    await expect(db.opsEntry.create({ data: { ...correction, batchId: null } })).rejects.toThrow();
    let readyToCommit = false;
    await expect(db.$transaction(async (tx) => {
      const [row, count] = await Promise.all([
        tx.opsEntry.create({ data: correction }),
        tx.opsEntry.count({ where: { ownerId: owner } }),
      ]);
      expect(row.reversalOf).toBe(posted.id);
      expect(count).toBeGreaterThanOrEqual(2);
      readyToCommit = true;
    })).rejects.toThrow();
    expect(readyToCommit).toBe(true);
    expect(await readLedger(db, owner, { page: 1 })).toMatchObject({ total: 2, receipt: split.amount });
    await run(owner, { kind: "reverse", dealId, version: 4, entryId: posted.id, note: "整笔撤销" });
    expect(await readLedger(db, owner, { page: 1 })).toMatchObject({ total: 4, receipt: 0 });
  });
});
