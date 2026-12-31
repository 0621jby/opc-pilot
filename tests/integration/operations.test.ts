import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../../src/lib/database";
import { executeOperation } from "../../src/modules/operations/storage";
import { readDeal, readHistory, readLedger, readPortfolio } from "../../src/modules/operations/queries";
import type { Operation } from "../../src/modules/operations/model";
import { metrics } from "../../src/modules/operations/report";
import { businessDay, offset } from "../../src/modules/operations/values";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/^\/opc_test_[a-f0-9]{32}$/.test(new URL(url).pathname)) throw new Error("Use the isolated integration runner.");
const db = createDatabase(url);
afterAll(() => db.$disconnect());

async function user() {
  return (await db.user.create({ data: { name: "工作室", email: randomUUID() + "@opc.invalid" } })).id;
}
const today = businessDay(), future = offset(today, 15);
const client = { name: "品牌 A", contact: "客户姓名", channel: "contact@internal.invalid", notes: "私有资料" };
const lead = { kind: "newDeal", client, title: "产品设计", brief: "内部项目备注", amount: 90000, nextOn: today } as const;
const run = (ownerId: string, input: Operation, requestId = randomUUID()) => executeOperation(db, ownerId, { input, requestId });
async function fixture(sign = true) {
  const owner = await user();
  const result = await run(owner, lead);
  const dealId = result.dealId!;
  await run(owner, {
    kind: "quote", version: 1, dealId, seller: "一人设计", lines: [{ name: "网页设计", quantity: 2, unit: 10001 }],
    clientVersion: 1, validUntil: future, nextOn: today, terms: "私人条款",
  });
  const agreement: Operation = { kind: "sign", dealId, version: 2, revision: 1, signedOn: today, deliverOn: future,
    milestones: [{ title: "完成", dueOn: future }], note: "签单确认", installments: [
      { title: "预付", amount: 10000, dueOn: today }, { title: "尾款", amount: 10002, dueOn: future },
    ] };
  if (sign) await run(owner, agreement);
  const { deal } = await readDeal(db, owner, dealId);
  const receipt: Operation = { kind: "receipt", dealId, version: 3, installmentId: deal.installments[0]?.id, amount: 9000, note: "首笔", bookedOn: today };
  return { owner, dealId, agreement, deal, receipt, clientId: result.clientId };
}

describe("owner-scoped operations with real PostgreSQL", () => {
  it("normalizes duplicates within each owner only and rejects forged identity", async () => {
    const a = await user(), b = await user();
    await run(a, lead);
    await expect(run(a, { kind: "newClient", client: { ...client, name: " 品牌   ａ " } })).rejects.toMatchObject({ code: "DUPLICATE_CLIENT" });
    await expect(run(b, lead)).resolves.toMatchObject({ version: 1 });
    await expect(executeOperation(db, a, { requestId: randomUUID(), input: { ...lead, ownerId: b } })).rejects.toMatchObject({ status: 400 });
    expect((await readPortfolio(db, a)).clients).toHaveLength(1);
  });
  it("serializes identical requests, rejects reuse with changed data and survives response loss", async () => {
    const owner = await user(), token = randomUUID();
    const results = await Promise.all([run(owner, lead, token), run(owner, lead, token)]);
    expect(results[0].dealId).toBe(results[1].dealId);
    expect(results.map((r) => r.replayed).sort()).toEqual([false, true]);
    await expect(run(owner, { ...lead, title: "另一个项目" }, token)).rejects.toMatchObject({ code: "REQUEST_REUSED" });
    expect(await db.opsDeal.count({ where: { ownerId: owner } })).toBe(1);
    expect(await db.opsEvent.count({ where: { ownerId: owner } })).toBe(1);
  });
  it("rejects an unbalanced plan and creates exactly one scoped project on signing", async () => {
    const { owner, dealId, agreement } = await fixture(false);
    const bad = { ...agreement, installments: [{ title: "全款", amount: 1, dueOn: today }] };
    await expect(run(owner, bad)).rejects.toMatchObject({ status: 409 });
    expect((await readPortfolio(db, owner)).work.total).toBe(0);
    const token = randomUUID();
    await Promise.all([run(owner, agreement, token), run(owner, agreement, token)]);
    const report = await readPortfolio(db, owner);
    expect(report.work.total).toBe(1);
    const project = await db.project.findUniqueOrThrow({ where: { id: (await readDeal(db, owner, dealId)).deal.projectId! } });
    expect(project.goal).toBe("网页设计 × 2");
    for (const term of [client.name, client.contact, client.channel, client.notes, "10001", "私人条款", lead.brief]) {
      expect(JSON.stringify(project)).not.toContain(term);
    }
    expect((await readHistory(db, owner, { dealId, page: 1 })).total).toBe(3);
  });
  it("protects financial data even from an editor of the linked project", async () => {
    const { deal, dealId, receipt, clientId } = await fixture();
    const stranger = await user();
    const p = await db.project.findUniqueOrThrow({ where: { id: deal.projectId! } });
    await db.workspaceMember.create({ data: { workspaceId: p.workspaceId, role: "editor", userId: stranger } });
    await db.projectMember.create({ data: { workspaceId: p.workspaceId, projectId: p.id, role: "editor", userId: stranger } });
    expect((await readPortfolio(db, stranger))).toMatchObject({ clients: [], deals: [], work: { total: 1 } });
    await expect(readDeal(db, stranger, dealId)).rejects.toMatchObject({ status: 404 });
    await expect(run(stranger, receipt)).rejects.toMatchObject({ status: 404 });
    await expect(run(stranger, { ...lead, client: clientId })).rejects.toMatchObject({ status: 404 });
    expect((await readHistory(db, stranger, { page: 1, clientId })).total).toBe(0);
    expect((await readLedger(db, stranger, { page: 1, dealId }, true)).total).toBe(0);
  });
  it("prevents simultaneous receipt posting, overpayment and duplicate correction", async () => {
    const { owner, receipt, dealId } = await fixture();
    const posts = await Promise.allSettled([run(owner, receipt), run(owner, receipt)]);
    expect(posts.filter((p) => p.status === "fulfilled")).toHaveLength(1);
    expect(posts.find((p) => p.status === "rejected")?.reason).toMatchObject({ code: "VERSION_CONFLICT" });
    await expect(run(owner, { ...receipt, version: 4, amount: 1001 })).rejects.toMatchObject({ code: "OVERPAYMENT" });
    await run(owner, { kind: "cost", dealId, version: 4, amount: 1010, bookedOn: today, note: "差旅" });
    expect(metrics(await readPortfolio(db, owner))).toMatchObject({ receipt: 9000, cost: 1010, remaining: 11002, net: 7990 });
    const rows = await readLedger(db, owner, { page: 1, month: today.slice(0, 7), flow: "receipt" });
    expect(rows).toMatchObject({ total: 1, cost: 0, receipt: 9000 });
    const reverse: Operation = { kind: "reverse", dealId, version: 5, entryId: rows.rows[0].id, note: "误录" };
    await run(owner, reverse);
    await expect(run(owner, { ...reverse, version: 6 })).rejects.toMatchObject({ status: 409 });
    expect(metrics(await readPortfolio(db, owner))).toMatchObject({ receipt: 0, cost: 1010, remaining: 20002, net: -1010 });
    const all = await readLedger(db, owner, { page: 1 });
    expect(all.total).toBe(3);
    expect(all.rows.find((r) => r.id === reverse.entryId)?.reversed).toBe(true);
  });
  it("preserves append-only records and guards plan and receipt amounts at the database boundary", async () => {
    const { owner, dealId, deal, receipt } = await fixture();
    await run(owner, receipt);
    const entry = await db.opsEntry.findFirstOrThrow({ where: { dealId } });
    await expect(db.opsEntry.update({ where: { id: entry.id }, data: { amount: 1 } })).rejects.toThrow();
    await expect(db.opsEvent.updateMany({ where: { dealId }, data: { note: "覆盖" } })).rejects.toThrow();
    await expect(db.opsQuote.deleteMany({ where: { dealId } })).rejects.toThrow();
    await expect(db.opsEntry.create({ data: { ...entry, id: randomUUID(), amount: 1001 } })).rejects.toThrow();
    await expect(db.opsEntry.create({ data: { ...entry, id: randomUUID(), amount: -1, reversalOf: entry.id } })).rejects.toThrow();
    await expect(db.$transaction(async (tx) => {
      await tx.opsInstallment.update({ where: { id: deal.installments[0].id }, data: { amount: 16000 } });
    })).rejects.toThrow();
    expect((await readDeal(db, owner, dealId)).deal.installments[0].amount).toBe(10000);
  });
  it("refuses cross-deal term assignment and keeps a client rename out of a historical quote", async () => {
    const a = await fixture(), b = await fixture();
    await expect(run(a.owner, { ...a.receipt, installmentId: b.deal.installments[0].id })).rejects.toMatchObject({ status: 404 });
    await run(a.owner, { kind: "editClient", version: 1, clientId: a.clientId, client: { ...client, name: "品牌 B" } });
    const next = await readDeal(db, a.owner, a.dealId);
    expect(next.client.name).toBe("品牌 B");
    expect(next.deal.quotes[0].customer).toBe("品牌 A");
  });
});
