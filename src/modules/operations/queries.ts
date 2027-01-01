import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client";
import type { Database } from "../../lib/database";
import { AppError } from "../../lib/errors";
import { readableProjects } from "../projects/service";
import { clientDTO, dealHead, entryDTO, isoDate, loadDeal } from "./storage";
import { businessDay, monthAt } from "./values";
import type { Operation, ProjectSummary } from "./model";
import { EXPORT_LIMIT, PAGE_SIZE, monthsFor, summarize, type Filters, type FinancePage, type HistoryPage, type Portfolio } from "./report";

const repeatable = { isolationLevel: "RepeatableRead" } as const;
type Tx = Prisma.TransactionClient;
export const querySchema = z.strictObject({
  part: z.enum(["overview", "deal", "history", "ledger", "export"]).default("overview"),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  flow: z.enum(["cost", "receipt"]).optional(), dealId: z.uuid().optional(), clientId: z.uuid().optional(),
  month: z.string().regex(/^(?:19|20|21|22)\d\d-(?:0[1-9]|1[012])$/).optional(),
});

async function workSummary(tx: Tx, userId: string): Promise<ProjectSummary> {
  const scope = readableProjects(userId);
  const [total, active, pending, running, artifacts, rows] = await Promise.all([
    tx.project.count({ where: scope }),
    tx.project.count({ where: { ...scope, status: "active" } }),
    tx.approval.count({ where: { status: "pending", task: { workflow: { project: scope } } } }),
    tx.task.count({ where: { status: "running", workflow: { project: scope } } }),
    tx.artifact.count({ where: { project: scope } }),
    tx.project.findMany({
      where: scope, orderBy: [{ updatedAt: "desc" }, { id: "asc" }], take: 5,
      select: { id: true, name: true, status: true, isDemo: true, artifacts: {
        take: 1, orderBy: { updatedAt: "desc" }, select: { title: true },
      } },
    }),
  ]);
  const projectId = { in: rows.map((r) => r.id) };
  const tasks = await tx.task.groupBy({ by: ["projectId", "status"], where: { projectId, status: { not: "cancelled" } }, _count: true });
  const approvals = await tx.approval.groupBy({ by: ["projectId"], where: { projectId, status: "pending" }, _count: true });
  return { total, active, pending, running, artifacts, projects: rows.map((r) => ({
    id: r.id, name: r.name, status: r.status === "active" ? "active" : "archived", demo: r.isDemo,
    artifact: r.artifacts[0]?.title ?? null,
    approvals: approvals.find((a) => a.projectId === r.id)?._count ?? 0,
    completed: tasks.find((t) => t.projectId === r.id && t.status === "completed")?._count ?? 0,
    tasks: tasks.reduce((sum, t) => sum + (t.projectId === r.id ? t._count : 0), 0),
  })) };
}

// One snapshot for the chart, outstanding balances and agenda. Do not load notes,
// statement rows or quote bodies for every deal just to show the overview.
export async function readPortfolio(db: Database, ownerId: string): Promise<Portfolio> {
  const today = businessDay();
  const start = monthAt(today, -11) + "-01";
  return db.$transaction(async (tx) => {
    const clients = await tx.opsClient.findMany({ where: { ownerId }, orderBy: [{ updatedAt: "desc" }, { id: "asc" }] });
    const rows = await tx.opsDeal.findMany({
      where: { ownerId }, orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      select: {
        id: true, clientId: true, projectId: true, title: true, amount: true, stage: true, version: true,
        nextOn: true, deliverOn: true, acceptedOn: true, signedOn: true, createdAt: true, updatedAt: true,
        quotes: { orderBy: { revision: "desc" }, take: 1, select: { revision: true, validUntil: true } },
        milestones: { select: { id: true, title: true, dueOn: true, doneAt: true, position: true }, orderBy: { position: "asc" } },
        installments: { select: { id: true, title: true, amount: true, dueOn: true, position: true, followUpOn: true, contactedAt: true }, orderBy: { position: "asc" } },
      },
    });
    const amounts = await tx.opsEntry.groupBy({
      by: ["dealId", "installmentId"], where: { ownerId }, _sum: { amount: true },
    });
    const received = new Map<string, number>();
    const costs = new Map<string, number>();
    for (const row of amounts) {
      if (row.installmentId) received.set(row.installmentId, row._sum.amount ?? 0);
      else costs.set(row.dealId, row._sum.amount ?? 0);
    }
    const deals = rows.map((r) => summarize(
      dealHead(r), r.quotes[0] && { revision: r.quotes[0].revision, validUntil: isoDate(r.quotes[0].validUntil) },
      r.milestones.map((m) => ({ ...m, doneAt: m.doneAt?.toISOString() ?? null, dueOn: isoDate(m.dueOn) })),
      r.installments.map((t) => ({ ...t, dueOn: isoDate(t.dueOn),
        followUpOn: t.followUpOn && isoDate(t.followUpOn), contactedAt: t.contactedAt?.toISOString() ?? null })), received, costs.get(r.id) ?? 0,
    ));
    const months = await tx.$queryRaw<{ month: string; receipt: bigint; cost: bigint }[]>`
      SELECT to_char("bookedOn", 'YYYY-MM') AS month,
        SUM(CASE WHEN flow = 'receipt' THEN amount ELSE 0 END) AS receipt,
        SUM(CASE WHEN flow = 'cost' THEN amount ELSE 0 END) AS cost
      FROM ops_entries WHERE "ownerId" = ${ownerId} AND "bookedOn" >= ${start}::date
      GROUP BY 1 ORDER BY 1`;
    return {
      today, clients: clients.map(clientDTO), deals, work: await workSummary(tx, ownerId),
      months: monthsFor(today, months.map((r) => ({ month: r.month, receipt: Number(r.receipt), cost: Number(r.cost) }))),
    };
  }, repeatable);
}

export async function readDeal(db: Database, ownerId: string, dealId: string) {
  return db.$transaction(async (tx) => {
    const { deal, client } = await loadDeal(tx, ownerId, dealId);
    const project = deal.projectId && await tx.project.findFirst({
      where: { ...readableProjects(ownerId), id: deal.projectId },
      select: { id: true, name: true, status: true, artifacts: {
        orderBy: { updatedAt: "desc" }, take: 4, select: { id: true, title: true },
      } },
    });
    return { deal, client, project: project || null };
  }, repeatable);
}

export async function readHistory(db: Database, ownerId: string, { page, dealId, clientId }: Filters): Promise<HistoryPage> {
  const where = { ownerId, dealId, clientId };
  const [events, total] = await db.$transaction([
    db.opsEvent.findMany({
      where, orderBy: [{ createdAt: "desc" }, { id: "asc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      select: { id: true, clientId: true, dealId: true, createdAt: true, version: true, kind: true, summary: true, note: true },
    }), db.opsEvent.count({ where }),
  ], repeatable);
  return { total, page, rows: events.map((e) => ({ ...e, kind: e.kind as Operation["kind"], createdAt: e.createdAt.toISOString() })) };
}

export async function readLedger(db: Database, ownerId: string, filters: Filters, file = false): Promise<FinancePage> {
  const { flow, dealId, clientId, month } = filters;
  const page = file ? 1 : filters.page;
  const where: Prisma.OpsEntryWhereInput = {
    ownerId, flow, dealId, deal: clientId ? { clientId } : undefined,
    bookedOn: month ? { gte: new Date(month + "-01"), lt: new Date(monthAt(month + "-01", 1) + "-01") } : undefined,
  };
  return db.$transaction(async (tx) => {
    const totals = await tx.opsEntry.groupBy({ where, by: ["flow"], _sum: { amount: true }, _count: true });
    const total = totals.reduce((sum, group) => sum + group._count, 0);
    if (file && total > EXPORT_LIMIT) throw new AppError(413, "EXPORT_LIMIT", "导出超过 10,000 行，请按月份或业务筛选。");
    const rows = await tx.opsEntry.findMany({
      where, orderBy: [{ bookedOn: "desc" }, { createdAt: "desc" }, { id: "asc" }],
      skip: (page - 1) * PAGE_SIZE, take: file ? EXPORT_LIMIT : PAGE_SIZE,
      include: {
        deal: { select: { title: true, client: { select: { name: true } } } },
        installment: { select: { title: true } }, reversal: { select: { id: true } },
      },
    });
    return {
      total, page, receipt: totals.find((g) => g.flow === "receipt")?._sum.amount ?? 0,
      cost: totals.find((g) => g.flow === "cost")?._sum.amount ?? 0,
      rows: rows.map((row) => ({
        ...entryDTO(row), dealId: row.dealId, deal: row.deal.title, client: row.deal.client.name,
        term: row.installment?.title ?? "", reversed: !!row.reversal,
      })),
    };
  }, repeatable);
}
