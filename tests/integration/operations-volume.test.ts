import { randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { createDatabase } from "../../src/lib/database";
import { statementFor } from "../../src/modules/operations/collections";
import { readLedger, readPortfolio } from "../../src/modules/operations/queries";
import { actions, EXPORT_LIMIT, ledgerCsv, metrics, PAGE_SIZE } from "../../src/modules/operations/report";
import { monthlyReview } from "../../src/modules/operations/review";
import { businessDay, offset } from "../../src/modules/operations/values";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/^\/opc_test_[a-f0-9]{32}$/.test(new URL(url).pathname)) throw new Error("Requires the disposable integration database.");
const db = createDatabase(url);
afterAll(() => db.$disconnect());

// A repeatable size and accounting check. Elapsed times are diagnostic only and
// never used for a machine-dependent pass/fail threshold. All SQL guards stay on.
it("reconciles 1,000 deals above the int32 sum boundary and both sides of the 10,000-row CSV limit", async () => {
  const ownerId = (await db.user.create({ data: { name: "容量演练", email: randomUUID() + "@opc.invalid" } })).id;
  const today = businessDay(), signedOn = new Date(offset(today, -10)), deliverOn = new Date(offset(today, 10));
  const createdAt = new Date(), bookedOn = new Date(today);
  const base = { ownerId, version: 1, createdAt, updatedAt: createdAt };
  const clients = Array.from({ length: 500 }, (_, i) => ({
    ...base, id: randomUUID(), name: "模拟客户" + i, nameKey: "模拟客户" + i, contact: "", channel: "", notes: "不对外",
  }));
  await db.opsClient.createMany({ data: clients });
  const deals = Array.from({ length: 1000 }, (_, i) => ({
    ...base, clientId: clients[i % clients.length].id, id: randomUUID(), title: "容量样本" + i, stage: "active" as const,
    amount: 5000101, signedOn, deliverOn, brief: "内部需求",
  }));
  for (let start = 0; start < deals.length; start += 100) {
    const subset = deals.slice(start, start + 100);
    const terms = subset.flatMap((d) => [0, 1].map((position) => ({
      id: randomUUID(), ownerId, dealId: d.id, position, dueOn: position ? deliverOn : signedOn,
      title: position ? "尾款" : "首款", amount: position ? 2500101 : 2500000,
    })));
    await db.$transaction(async (tx) => {
      await tx.opsDeal.createMany({ data: subset });
      await tx.opsInstallment.createMany({ data: terms });
      await tx.opsMilestone.createMany({ data: subset.map((d) => ({
        id: randomUUID(), ownerId, dealId: d.id, title: "交付成果", position: 0, dueOn: deliverOn,
      })) });
      await tx.opsQuote.createMany({ data: subset.map((d, index) => ({
        id: randomUUID(), ownerId, dealId: d.id, title: d.title, seller: "演练工作室", revision: 1, createdAt,
        customer: clients[(start + index) % clients.length].name, validUntil: deliverOn, terms: "内部条款",
        lines: [{ quantity: 1, unit: d.amount, name: "交付成果" }], amount: d.amount,
      })) });
      await tx.opsEntry.createMany({ data: subset.flatMap((d, index) => Array.from({ length: 10 }, (_, n) => ({
        ownerId, id: randomUUID(), dealId: d.id, bookedOn, note: "样本流水", createdAt,
        installmentId: n < 5 ? terms[index * 2].id : null, flow: n < 5 ? "receipt" as const : "cost" as const,
        amount: n < 5 ? 500000 : 10000,
      }))) });
    }, { timeout: 30000 });
  }
  const t0 = performance.now();
  const book = await readPortfolio(db, ownerId);
  const t1 = performance.now();
  const queue = actions(book.deals);
  const review = monthlyReview(book, queue);
  const bytes = Buffer.byteLength(JSON.stringify(book));
  expect(book.clients).toHaveLength(500);
  expect(book.deals).toHaveLength(1000);
  expect(queue).toHaveLength(2000);
  expect(review.accounts).toHaveLength(500);
  expect(review.accounts[0].due).toBe(5000202);
  expect(review.periods[0].amount).toBe(2500101000);
  expect(metrics(book)).toMatchObject({ remaining: 2500101000, overdue: 0 });
  expect(statementFor(book, clients[1].id, false)?.totals).toMatchObject({ amount: 10000202, paid: 5000000, remaining: 5000202 });
  expect(JSON.stringify(book)).not.toMatch(/样本流水|内部条款|内部需求/);
  const t2 = performance.now();
  const page = await readLedger(db, ownerId, { page: 2 });
  const t3 = performance.now();
  expect(page).toMatchObject({ total: EXPORT_LIMIT, receipt: 2500000000, cost: 50000000 });
  expect(page.rows).toHaveLength(PAGE_SIZE);
  const scoped = await readLedger(db, ownerId, { page: 1, flow: "receipt", clientId: clients[0].id });
  expect(scoped).toMatchObject({ total: 10, receipt: 5000000, cost: 0 });
  const t4 = performance.now();
  const full = await readLedger(db, ownerId, { page: 1 }, true);
  const csv = ledgerCsv(full.rows);
  const t5 = performance.now();
  expect(csv.trimEnd().split("\r\n")).toHaveLength(EXPORT_LIMIT + 1);
  expect(new Set(full.rows.map((r) => r.id)).size).toBe(EXPORT_LIMIT);
  expect(csv).not.toMatch(/不对外|内部需求|内部条款/);
  process.stdout.write("OPC capacity sample " + JSON.stringify({ customers: clients.length, deals: deals.length, entries: full.total,
    overviewBytes: bytes, overviewMs: Math.round(t1 - t0), reviewAndChecksMs: Math.round(t2 - t1),
    ledgerPageMs: Math.round(t3 - t2), csvMs: Math.round(t5 - t4) }) + "\n");
  await db.opsEntry.create({ data: {
    id: randomUUID(), ownerId, dealId: deals[0].id, bookedOn, createdAt, note: "额外样本", flow: "cost", amount: 1,
  } });
  await expect(readLedger(db, ownerId, { page: 1 }, true)).rejects.toMatchObject({ status: 413, code: "EXPORT_LIMIT" });
  const filtered = await readLedger(db, ownerId, { page: 1, dealId: deals[0].id }, true);
  expect(filtered).toMatchObject({ total: 11, receipt: 2500000, cost: 50001 });
}, 150000);
