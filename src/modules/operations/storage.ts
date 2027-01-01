import { randomUUID, createHash } from "node:crypto";
import type { Prisma, OpsClient, OpsDeal, OpsEntry } from "../../generated/prisma/client";
import type { Database } from "../../lib/database";
import { AppError } from "../../lib/errors";
import { projectFields } from "../projects/schema";
import { createProjectWithin } from "../projects/service";
import { requestSchema, quoteLines, type Change, type Client, type Context, type Deal, type DealHeader, type Entry, type Operation } from "./model";
import { decide } from "./decide";
import { clientKey } from "./values";

type Tx = Prisma.TransactionClient;
export const isoDate = (day: Date) => day.toISOString().slice(0, 10);
const dayOrNull = (day: Date | null) => day ? isoDate(day) : null;
const date = (day: string | null) => day ? new Date(day) : null;
export function clientDTO(row: OpsClient): Client {
  return {
    id: row.id, name: row.name, contact: row.contact, channel: row.channel, notes: row.notes,
    version: row.version, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  };
}
export function entryDTO(row: OpsEntry): Entry {
  return {
    id: row.id, installmentId: row.installmentId, flow: row.flow, amount: row.amount, note: row.note,
    reversalOf: row.reversalOf, batchId: row.batchId, bookedOn: isoDate(row.bookedOn), createdAt: row.createdAt.toISOString(),
  };
}
export function dealHead(row: Omit<OpsDeal, "brief" | "ownerId">): DealHeader {
  return {
    id: row.id, title: row.title, clientId: row.clientId, projectId: row.projectId, stage: row.stage,
    amount: row.amount, version: row.version, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
    nextOn: dayOrNull(row.nextOn), deliverOn: dayOrNull(row.deliverOn), signedOn: dayOrNull(row.signedOn),
    acceptedOn: dayOrNull(row.acceptedOn),
  };
}

export async function loadDeal(tx: Tx, ownerId: string, id: string): Promise<{ deal: Deal; client: Client }> {
  const row = await tx.opsDeal.findFirst({
    where: { id, ownerId },
    include: {
      client: true,
      quotes: { orderBy: { revision: "asc" } },
      milestones: { orderBy: { position: "asc" } },
      installments: { orderBy: { position: "asc" } },
      entries: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
    },
  });
  if (!row) throw new AppError(404, "NOT_FOUND", "该业务不存在或你没有访问权限。");
  const deal: Deal = {
    ...dealHead(row), brief: row.brief,
    quotes: row.quotes.map((q) => ({
      id: q.id, customer: q.customer, seller: q.seller, revision: q.revision, title: q.title,
      lines: quoteLines.parse(q.lines), terms: q.terms, amount: q.amount,
      validUntil: isoDate(q.validUntil), createdAt: q.createdAt.toISOString(),
    })),
    milestones: row.milestones.map((m) => ({
      id: m.id, title: m.title, position: m.position, dueOn: isoDate(m.dueOn), doneAt: m.doneAt?.toISOString() ?? null,
    })),
    installments: row.installments.map((t) => ({
      id: t.id, title: t.title, position: t.position, amount: t.amount, dueOn: isoDate(t.dueOn),
      followUpOn: dayOrNull(t.followUpOn), contactedAt: t.contactedAt?.toISOString() ?? null,
    })),
    entries: row.entries.map(entryDTO),
  };
  return { deal, client: clientDTO(row.client) };
}

async function readForCommand(tx: Tx, ownerId: string, input: Operation): Promise<Context> {
  if ("dealId" in input) return loadDeal(tx, ownerId, input.dealId);
  const id = input.kind === "editClient" ? input.clientId :
    input.kind === "newDeal" && typeof input.client === "string" ? input.client : null;
  if (!id) return {};
  const row = await tx.opsClient.findFirst({ where: { id, ownerId } });
  if (!row) throw new AppError(404, "NOT_FOUND", "客户不存在或你没有访问权限。");
  return { client: clientDTO(row) };
}

async function writeClient(tx: Tx, ownerId: string, client: Client, before?: Client) {
  if (client === before) return;
  const nameKey = clientKey(client.name);
  const sameName = await tx.opsClient.findUnique({ where: { ownerId_nameKey: { ownerId, nameKey } }, select: { id: true } });
  if (sameName && sameName.id !== client.id) throw new AppError(409, "DUPLICATE_CLIENT", "已有同名客户，请直接选择或修改名称。");
  const { id, ...fields } = client;
  const data = { ...fields, nameKey };
  if (!before) await tx.opsClient.create({ data: { id, ownerId, ...data } });
  else await tx.opsClient.update({ where: { id, ownerId, version: before.version }, data });
}

async function writeDeal(tx: Tx, ownerId: string, deal: Deal, before?: Deal) {
  const { id, milestones, installments, entries, quotes, ...rest } = deal;
  const body = {
    ...rest, nextOn: date(rest.nextOn), deliverOn: date(rest.deliverOn),
    signedOn: date(rest.signedOn), acceptedOn: date(rest.acceptedOn),
  };
  if (before) await tx.opsDeal.update({ where: { id, ownerId, version: before.version }, data: body });
  else await tx.opsDeal.create({ data: { ...body, ownerId, id } });
  const keys = { ownerId, dealId: id };
  for (const q of quotes.slice(before?.quotes.length ?? 0)) {
    await tx.opsQuote.create({ data: { ...q, ...keys, validUntil: new Date(q.validUntil) } });
  }
  for (const e of entries.slice(before?.entries.length ?? 0)) {
    await tx.opsEntry.create({ data: { ...e, ...keys, bookedOn: new Date(e.bookedOn) } });
  }
  // decide() preserves object identity for unchanged rows. Do not replace historical rows.
  const newSteps = milestones.slice(before?.milestones.length ?? 0);
  if (newSteps.length) await tx.opsMilestone.createMany({
    data: newSteps.map((m) => ({ ...keys, ...m, dueOn: new Date(m.dueOn) })),
  });
  for (const old of before?.milestones ?? []) {
    const item = milestones[old.position];
    if (item !== old) await tx.opsMilestone.update({
      where: { id: old.id, ...keys }, data: { doneAt: date(item.doneAt), dueOn: new Date(item.dueOn) },
    });
  }
  const newTerms = installments.slice(before?.installments.length ?? 0);
  if (newTerms.length) await tx.opsInstallment.createMany({
    data: newTerms.map((t) => ({ ...keys, ...t, dueOn: new Date(t.dueOn), followUpOn: date(t.followUpOn) })),
  });
  for (const old of before?.installments ?? []) {
    const term = installments[old.position];
    if (term !== old) await tx.opsInstallment.update({
      where: { id: old.id, ...keys }, data: { dueOn: new Date(term.dueOn),
        contactedAt: date(term.contactedAt), followUpOn: date(term.followUpOn) },
    });
  }
}

function result(event: Pick<Change["event"], "id" | "version" | "clientId" | "dealId" | "summary">, replayed: boolean) {
  return { eventId: event.id, dealId: event.dealId, clientId: event.clientId, version: event.version, summary: event.summary, replayed };
}

export async function executeOperation(db: Database, ownerId: string, raw: unknown) {
  const parsed = requestSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError(400, "INVALID_INPUT", "请核对必填项、日期和金额。金额最多保留两位小数，单笔上限 2,000 万元。");
  }
  const { requestId, input } = parsed.data;
  const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  return db.$transaction(async (tx) => {
    // Serialize only this owner's operations. The lock is released on commit or rollback.
    // A timed-out retry must see the first event before testing the stale entity version.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${ownerId} FOR NO KEY UPDATE`;
    const prior = await tx.opsEvent.findUnique({ where: { ownerId_requestId: { ownerId, requestId } } });
    if (prior) {
      if (prior.fingerprint !== fingerprint) throw new AppError(409, "REQUEST_REUSED", "此请求编号已用于其他操作，请刷新后再试。");
      return result(prior, true);
    }
    const current = await readForCommand(tx, ownerId, input);
    const { client, deal, event } = decide(input, current, new Date().toISOString(), randomUUID);
    await writeClient(tx, ownerId, client, current.client);
    if (deal) {
      if (input.kind === "sign") {
        // Only scope and deadline go to the project. No customer contacts, private notes or prices.
        const project = await createProjectWithin(tx, ownerId, projectFields.parse({
          name: deal.title, goal: deal.quotes.at(-1)!.lines.map((l) => l.name + " × " + l.quantity).join("\n"),
          timeConstraint: "计划交付日 " + deal.deliverOn,
        }));
        deal.projectId = project.id;
      }
      await writeDeal(tx, ownerId, deal, current.deal);
    }
    await tx.opsEvent.create({ data: { ...event, ownerId, requestId, fingerprint } });
    return result(event, false);
  }, { isolationLevel: "ReadCommitted", timeout: 10000 });
}
