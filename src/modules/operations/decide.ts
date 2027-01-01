import { AppError } from "../../lib/errors";
import { MAX_MONEY, type Operation, type Context, type Change, type Client, type Deal, type Stage } from "./model";
import { businessDay, lineTotal, money } from "./values";
import { correctionGroup } from "./collections";

function ensure(test: unknown, message: string, code = "INVALID_STATE"): asserts test {
  if (!test) throw new AppError(409, code, message);
}
function found<T>(value: T | undefined): T {
  if (!value) throw new AppError(404, "NOT_FOUND", "该记录不存在或你没有访问权限。");
  return value;
}
function checkVersion(actual: number, expected: number) {
  ensure(actual === expected, "记录已在其他窗口更新，请刷新后核对。", "VERSION_CONFLICT");
}

export function installmentBalance(deal: Pick<Deal, "entries">, id: string, amount: number) {
  return amount - deal.entries.reduce((total, e) => e.installmentId === id ? total + e.amount : total, 0);
}

// The server loads an owner-scoped aggregate and supplies the clock and identifiers.
// The same transition function runs against disposable data in the sample workspace.
export function decide(input: Operation, current: Context, now: string, makeId: () => string): Change {
  const today = businessDay(now);
  const header = () => ({ id: makeId(), createdAt: now, updatedAt: now, version: 1 });
  let client: Client;
  let deal: Deal | undefined;
  let summary = "";
  const note = "note" in input ? input.note : "";

  if (input.kind === "newClient") {
    client = { ...header(), ...input.client };
    summary = "新增客户";
  } else if (input.kind === "editClient") {
    const original = found(current.client);
    checkVersion(original.version, input.version);
    client = { ...original, ...input.client, version: original.version + 1, updatedAt: now };
    summary = original.name === client.name ? "更新客户资料" : "客户更名 · 原名 " + original.name;
  } else if (input.kind === "newDeal") {
    client = typeof input.client === "string" ? found(current.client) : { ...header(), ...input.client };
    deal = {
      ...header(), title: input.title, brief: input.brief, stage: "lead", clientId: client.id,
      projectId: null, amount: input.amount, nextOn: input.nextOn, signedOn: null, deliverOn: null,
      acceptedOn: null, quotes: [], milestones: [], installments: [], entries: [],
    };
    summary = "新建商机" + (input.amount ? " · 预计 " + money(input.amount) : "");
  } else {
    client = found(current.client);
    const previous = found(current.deal);
    checkVersion(previous.version, input.version);
    const requireStage = (...allowed: Stage[]) => ensure(allowed.includes(previous.stage), "当前阶段无法进行此操作，请核对最新进度。");
    const d: Deal = { ...previous, version: previous.version + 1, updatedAt: now };
    deal = d;
    switch (input.kind) {
      case "editLead":
        requireStage("lead");
        Object.assign(d, { title: input.title, brief: input.brief, amount: input.amount, nextOn: input.nextOn });
        summary = "修改商机 · 预计 " + money(d.amount);
        break;
      case "follow":
        requireStage("lead", "quoted", "review");
        d.nextOn = input.nextOn;
        summary = "记录跟进 · 下次 " + input.nextOn;
        break;
      case "lose":
        requireStage("lead", "quoted");
        d.stage = "lost";
        d.nextOn = null;
        summary = "关闭商机";
        break;
      case "reopen":
        requireStage("lost");
        d.stage = d.quotes.length ? "quoted" : "lead";
        d.nextOn = input.nextOn;
        summary = "重新跟进 · " + input.nextOn;
        break;
      case "quote": {
        requireStage("lead", "quoted");
        checkVersion(client.version, input.clientVersion);
        const total = lineTotal(input.lines);
        ensure(total <= MAX_MONEY, "一份报价的合计不能超过 2,000 万元。");
        ensure(input.validUntil >= today, "报价有效期不能早于今天。");
        const revision = (d.quotes.at(-1)?.revision ?? 0) + 1;
        d.quotes = [...d.quotes, {
          id: makeId(), revision, title: d.title, seller: input.seller, customer: client.name,
          amount: total, lines: input.lines, terms: input.terms, createdAt: now, validUntil: input.validUntil,
        }];
        d.nextOn = input.nextOn;
        d.amount = total;
        d.stage = "quoted";
        summary = "保存报价 V" + revision + " · " + money(total);
        break;
      }
      case "sign": {
        requireStage("quoted");
        const latest = found(d.quotes.at(-1));
        checkVersion(latest.revision, input.revision);
        ensure(latest.validUntil >= today, "报价已过期，请更新报价后再签单。");
        ensure(latest.customer === client.name, "客户名称已变更，请先更新报价。");
        ensure(input.signedOn <= today && input.deliverOn >= input.signedOn, "请核对签单日和交付日，签单日不能晚于今天。");
        ensure(input.installments.reduce((n, term) => n + term.amount, 0) === latest.amount, "各期收款合计必须与报价总额一致。");
        ensure(input.installments.every((term) => term.dueOn >= input.signedOn), "计划收款日不能早于签单日。");
        ensure(input.milestones.every((m) => m.dueOn >= input.signedOn && m.dueOn <= input.deliverOn), "里程碑日期应在签单日与交付日之间。");
        d.milestones = input.milestones.map((m, position) => ({ ...m, position, id: makeId(), doneAt: null }));
        d.installments = input.installments.map((term, position) => ({ ...term, position, id: makeId(), followUpOn: null, contactedAt: null }));
        d.stage = "active";
        d.signedOn = input.signedOn;
        d.deliverOn = input.deliverOn;
        d.nextOn = null;
        summary = "确认签单 · 报价 V" + latest.revision + " · " + money(d.amount) + " · " + d.deliverOn + " 交付";
        break;
      }
      case "addMilestone": {
        requireStage("active");
        ensure(d.milestones.length < 100, "本单最多 100 个里程碑。");
        ensure(input.milestone.dueOn >= d.signedOn! && input.milestone.dueOn <= d.deliverOn!, "里程碑日期应在签单日与交付日之间。");
        d.milestones = [...d.milestones, { ...input.milestone, position: d.milestones.length, id: makeId(), doneAt: null }];
        summary = "添加里程碑 · " + input.milestone.title + " · " + input.milestone.dueOn;
        break;
      }
      case "check": {
        requireStage("active");
        const item = found(d.milestones.find((m) => m.id === input.milestoneId));
        ensure(!!item.doneAt !== input.done, "里程碑已是目标状态。");
        d.milestones = d.milestones.map((m) => m === item ? { ...m, doneAt: input.done ? now : null } : m);
        summary = (input.done ? "完成" : "重新打开") + "里程碑 · " + item.title;
        break;
      }
      case "reschedule": {
        requireStage("active", "review", "accepted");
        ensure(input.dueOn >= d.signedOn!, "日期不能早于签单日。");
        let old: string;
        if (input.target === "installment") {
          const term = found(d.installments.find((t) => t.id === input.targetId));
          ensure(installmentBalance(d, term.id, term.amount) > 0, "已收清的款项无法改期。");
          old = term.dueOn;
          summary = "收款改期 · " + term.title;
          d.installments = d.installments.map((t) => t === term ? { ...t, dueOn: input.dueOn } : t);
        } else if (input.target === "milestone") {
          requireStage("active");
          const item = found(d.milestones.find((m) => m.id === input.targetId));
          ensure(!item.doneAt && input.dueOn <= d.deliverOn!, "仅未完成的里程碑可以改期，日期不能晚于交付日。");
          old = item.dueOn;
          summary = "里程碑改期 · " + item.title;
          d.milestones = d.milestones.map((m) => m === item ? { ...m, dueOn: input.dueOn } : m);
        } else {
          requireStage("active");
          ensure(input.targetId === d.id && d.milestones.every((m) => m.doneAt || m.dueOn <= input.dueOn), "请先调整交付日之后未完成的里程碑。");
          old = d.deliverOn!;
          summary = "交付改期";
          d.deliverOn = input.dueOn;
        }
        ensure(old !== input.dueOn, "请选择新的日期。");
        summary += " · " + old + " → " + input.dueOn;
        break;
      }
      case "submit":
        requireStage("active");
        ensure(d.milestones.length && d.milestones.every((m) => m.doneAt), "请先完成所有里程碑。");
        d.stage = "review";
        d.nextOn = input.nextOn;
        summary = "提交验收 · " + input.nextOn + " 跟进";
        break;
      case "revise":
        requireStage("review");
        ensure(input.dueOn >= d.signedOn!, "修订日期不能早于签单日。");
        ensure(d.milestones.length < 200, "本单修订数量已达上限。");
        d.stage = "active";
        d.nextOn = null;
        d.deliverOn = input.dueOn;
        d.milestones = [...d.milestones, { id: makeId(), title: input.note, dueOn: input.dueOn, position: d.milestones.length, doneAt: null }];
        summary = "客户要求修订 · " + input.dueOn + " 重新交付";
        break;
      case "accept":
        requireStage("review");
        ensure(input.acceptedOn >= d.signedOn! && input.acceptedOn <= today, "验收日应在签单日与今天之间。");
        d.stage = "accepted";
        d.acceptedOn = input.acceptedOn;
        d.nextOn = null;
        summary = "确认客户验收 · " + input.acceptedOn;
        break;
      case "collection": {
        requireStage("active", "review", "accepted");
        const term = found(d.installments.find((t) => t.id === input.installmentId));
        ensure(installmentBalance(d, term.id, term.amount) > 0, "这期已经收清，请核对最新流水。");
        ensure(!input.nextOn || input.nextOn >= today, "下次催收日期不能早于今天。");
        d.installments = d.installments.map((t) => t === term ?
          { ...t, followUpOn: input.nextOn, contactedAt: now } : t);
        summary = "收款跟进 · " + term.title + (input.nextOn ? " · 下次 " + input.nextOn : " · 按原到期日提醒");
        break;
      }
      case "receipt":
      case "splitReceipt":
      case "cost": {
        requireStage("active", "review", "accepted");
        ensure(input.bookedOn >= d.signedOn! && input.bookedOn <= today, "发生日期应在签单日与今天之间。");
        const common = { bookedOn: input.bookedOn, note: input.note, createdAt: now, reversalOf: null };
        if (input.kind === "cost") {
          d.entries = [...d.entries, {
            ...common, id: makeId(), flow: "cost", amount: input.amount, installmentId: null, batchId: null,
          }];
          summary = "登记支出";
        } else {
          const parts = input.kind === "receipt" ? [{ installmentId: input.installmentId, amount: input.amount }] : input.allocations;
          ensure(new Set(parts.map((p) => p.installmentId)).size === parts.length, "同一期款项不能重复分配。");
          ensure(parts.reduce((sum, p) => sum + p.amount, 0) === input.amount, "分配合计必须等于本次实际到账金额。");
          const batchId = input.kind === "splitReceipt" ? makeId() : null;
          const receipts = parts.map(({ installmentId, amount }) => {
            const term = found(d.installments.find((t) => t.id === installmentId));
            const balance = installmentBalance(d, installmentId, term.amount);
            ensure(amount <= balance, "收款超过该期未收金额，请核对流水。", "OVERPAYMENT");
            if (amount === balance && term.followUpOn) {
              d.installments = d.installments.map((t) => t === term ? { ...t, followUpOn: null } : t);
            }
            return { ...common, id: makeId(), flow: "receipt" as const, installmentId, amount, batchId };
          });
          d.entries = [...d.entries, ...receipts];
          summary = batchId ? "合并收款 · " + parts.length + " 期" : "收到" + d.installments.find((t) => t.id === parts[0].installmentId)!.title;
        }
        summary += " · " + money(input.amount) + " · " + input.bookedOn;
        break;
      }
      case "reverse": {
        requireStage("active", "review", "accepted");
        const entry = found(d.entries.find((e) => e.id === input.entryId));
        const originals = correctionGroup(d.entries, entry);
        const reversed = new Set(d.entries.map((e) => e.reversalOf));
        ensure(!entry.reversalOf && originals.every((e) => !reversed.has(e.id)), "该笔流水无法重复冲正。");
        d.entries = [...d.entries, ...originals.map((e) => ({
          ...e, id: makeId(), amount: -e.amount, reversalOf: e.id, note: input.note, createdAt: now,
        }))];
        const total = originals.reduce((sum, e) => sum + e.amount, 0);
        summary = "冲正" + (entry.batchId ? "合并收款 · " + originals.length + " 期" : entry.flow === "receipt" ? "收款" : "支出") +
          " · " + money(total) + " · " + entry.bookedOn;
        break;
      }
      default: {
        const never: never = input;
        throw new AppError(400, "UNKNOWN_COMMAND", String(never));
      }
    }
  }
  return {
    client, deal, event: {
      id: makeId(), clientId: client.id, dealId: deal?.id ?? null, createdAt: now, kind: input.kind,
      summary, note, version: deal?.version ?? client.version,
    },
  };
}
