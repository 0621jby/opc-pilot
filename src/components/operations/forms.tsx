"use client";

import { useRef, useState, type FormEvent } from "react";
import { LoaderCircle } from "lucide-react";
import { operationSchema, type Client, type Deal, type Operation } from "@/modules/operations/model";
import { CollectionFields, ReverseSummary, SplitFields } from "./collection-fields";
import { openTerms } from "@/modules/operations/collections";
import { installmentBalance } from "@/modules/operations/decide";
import { clientKey, money, offset, parseMoney, yuan } from "@/modules/operations/values";
import type { LeadDraft } from "@/modules/assistant/contracts";
import { DeskError, useDesk, type DialogState, type QuickPanel } from "./context";
import { Dialog } from "./common";
import { QuoteFields, SignFields } from "./quote-form";

type FormPanel = Exclude<DialogState, { kind: "search" | "reset" | "quoteSheet" | "handover" | "draft" | "statement" | "quick" | "compare" }>;
const titles = {
  newClient: ["新增客户", "保存客户"], editClient: ["编辑客户", "保存修改"],
  newDeal: ["新建商机", "保存商机"], editLead: ["编辑商机", "保存修改"],
  quote: ["制作报价", "保存报价"], sign: ["确认签单", "签单并创建交付"],
  follow: ["记录跟进", "保存跟进"], lose: ["关闭商机", "确认关闭"], reopen: ["重新跟进", "恢复商机"],
  addMilestone: ["添加里程碑", "添加里程碑"], reschedule: ["调整日期", "确认改期"],
  submit: ["提交验收", "登记已提交"], revise: ["登记返修", "退回交付"], accept: ["确认验收", "登记已验收"],
  collection: ["记录收款跟进", "保存收款跟进"], splitReceipt: ["合并收款", "确认到账分配"], finish: ["完成里程碑", "标记完成"],
  receipt: ["登记收款", "确认入账"], cost: ["登记支出", "确认支出"], reverse: ["冲正流水", "确认冲正"],
} as const;

function ClientFields({ client, minimal, customer }: { client?: Client; minimal?: boolean; customer?: string }) {
  return <>
    <label>客户名称<input name="name" data-autofocus maxLength={100} defaultValue={client?.name ?? customer} required placeholder="公司、品牌或个人名称"/></label>
    <div className="op-fields">
      <label>联系人<input name="contact" maxLength={80} defaultValue={client?.contact} placeholder="姓名"/></label>
      <label>联系方式<input name="channel" maxLength={150} defaultValue={client?.channel} placeholder="电话、微信或邮箱"/></label>
    </div>
    {!minimal && <label>内部备注<textarea name="notes" maxLength={1500} rows={3} defaultValue={client?.notes} placeholder="沟通偏好、合作背景等"/></label>}
  </>;
}
function Opportunity({ deal, clientId, lead }: { deal?: Deal; clientId?: string; lead?: LeadDraft }) {
  const { book } = useDesk();
  const [existing, setExisting] = useState(() => clientId ?? (lead?.customer
    ? book.clients.find((c) => clientKey(c.name) === clientKey(lead.customer))?.id : undefined) ?? "");
  return <>
    {!deal && <>
      {!!book.clients.length && <label>关联客户<select name="clientId" value={existing} onChange={(e) => setExisting(e.target.value)}>
        <option value="">＋ 新增客户</option>{book.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select></label>}
      {!existing && <ClientFields minimal customer={lead?.customer}/>}
    </>}
    <label>商机名称<input data-autofocus name="title" maxLength={100} defaultValue={deal?.title ?? lead?.title} required placeholder="例如，品牌官网改版"/></label>
    <div className="op-fields">
      <label>预计金额（元）<input name="amount" inputMode="decimal" defaultValue={deal?.amount ? yuan(deal.amount) : ""} placeholder="待定可留空"/></label>
      <label>下次跟进<input name="nextOn" type="date" required defaultValue={deal?.nextOn ?? book.today}/></label>
    </div>
    <label>客户需求<textarea name="brief" rows={3} maxLength={2000} defaultValue={deal?.brief ?? lead?.brief} placeholder="客户的目标、交付范围和时间要求"/></label>
  </>;
}
function Fields({ panel }: { panel: FormPanel }) {
  const { book } = useDesk();
  const today = book.today;
  const next = <label>下次跟进<input name="nextOn" type="date" required defaultValue={offset(today, 2)}/></label>;
  const note = (title: string, hint: string, max = 500, required = true) =>
    <label>{title}<textarea name="note" data-autofocus rows={3} maxLength={max} placeholder={hint} required={required}/></label>;
  switch (panel.kind) {
    case "newClient": return <ClientFields/>;
    case "editClient": return <ClientFields client={panel.client}/>;
    case "newDeal": return <Opportunity clientId={panel.clientId} lead={panel.lead}/>;
    case "editLead": return <Opportunity deal={panel.deal}/>;
    case "quote": return <QuoteFields deal={panel.deal} proposal={panel.proposal}/>;
    case "sign": return <SignFields deal={panel.deal}/>;
    case "follow": return <>{note("沟通记录", "进展、反馈和下一步", 1500)}{next}</>;
    case "lose": return <>{note("关闭原因", "例如，客户取消预算")}<p className="op-hint">从在跟商机和待办中移除，保留报价及往来记录，之后可恢复。</p></>;
    case "reopen": return next;
    case "addMilestone": return <>
      <label>里程碑名称<input name="title" data-autofocus required maxLength={100} defaultValue={panel.milestoneTitle} placeholder="需要完成的工作"/></label>
      <label>截止日<input name="dueOn" type="date" min={panel.deal.signedOn!} max={panel.deal.deliverOn!} required defaultValue={panel.deal.deliverOn!}/></label>
    </>;
    case "reschedule": {
      const { deal, target, targetId } = panel;
      const item = target === "delivery" ? { title: "交付", dueOn: deal.deliverOn } :
        (target === "milestone" ? deal.milestones : deal.installments).find((m) => m.id === targetId)!;
      return <>
        <p>{item.title} · 原定 {item.dueOn}</p>
        <label>新日期<input name="dueOn" type="date" min={deal.signedOn!} max={target === "milestone" ? deal.deliverOn! : undefined} required defaultValue={item.dueOn!}/></label>
        {note("改期原因", "客户确认的调整原因")}</>;
    }
    case "submit": return <>{note("交付凭据", "已提交的版本、文件位置或交付记录", 1500)}{next}
      <p className="op-hint">这里只登记已完成的交付，不向客户发送消息。</p></>;
    case "revise": return <>{note("返修要求", "将新增一个待办里程碑", 100)}
      <label>重新交付日<input name="dueOn" type="date" min={panel.deal.signedOn!} required defaultValue={offset(today, 5)}/></label></>;
    case "accept": return <>
      <label>验收日<input name="acceptedOn" type="date" required min={panel.deal.signedOn!} max={today} defaultValue={today}/></label>
      {note("验收依据", "客户确认的渠道、版本和结果", 1500)}
      <p className="op-hint">确认后锁定交付记录，未收金额继续列在账本。</p>
    </>;
    case "finish": {
      const step = panel.deal.milestones.find((s) => s.id === panel.milestoneId)!;
      return <><div className="op-signature"><span>{step.title}</span><b>{step.dueOn}</b></div>
        <p className="op-hint">勾选后从待办中移除。提交验收前，可在交付里程碑中重新打开。</p></>;
    }
    case "collection": return <CollectionFields {...panel}/>;
    case "splitReceipt": return <SplitFields deal={panel.deal}/>;
    case "receipt":
    case "cost": {
      const receipt = panel.kind === "receipt";
      const term = panel.kind === "receipt" && panel.deal.installments.find((t) => t.id === panel.installmentId);
      const remaining = term ? installmentBalance(panel.deal, term.id, term.amount) : 0;
      return <>
        {term && <div className="op-signature"><span>{term.title} · 未收</span><b>{money(remaining, true)}</b></div>}
        <div className="op-fields">
          <label>{receipt ? "收款金额（元）" : "支出金额（元）"}<input name="amount" inputMode="decimal" data-autofocus required defaultValue={remaining ? yuan(remaining) : ""} placeholder="0.00"/></label>
          <label>发生日期<input type="date" name="bookedOn" min={panel.deal.signedOn!} max={today} defaultValue={today} required/></label>
        </div>
        {note(receipt ? "收款备注（可选）" : "支出用途", receipt ? "转账方式或凭据编号" : "例如，项目外包设计费", 500, !receipt)}
        <p className="op-hint">只登记实际发生的款项，不会发起转账。</p>
      </>;
    }
    case "reverse": return <>
      <ReverseSummary {...panel}/>
      <p className="op-warning">在原发生日追加等额负数。原流水保留，{panel.entry.flow === "receipt" ? "相应分期的待收金额会恢复" : "该笔支出将从统计中扣除"}。</p>
      {note("冲正原因", "例如，重复登记或录入金额错误")}
      <label className="op-confirm"><input type="checkbox" required name="confirm"/>确认这笔流水录入有误</label>
    </>;
  }
}

function command(panel: FormPanel, data: FormData, clientVersion: number): Operation {
  const field = (key: string) => String(data.get(key) ?? "").trim();
  const amount = (key = "amount", optional = false) => {
    if (optional && !field(key)) return 0;
    const value = parseMoney(field(key));
    if (value === null || (!optional && !value)) throw new DeskError("请输入有效金额，最多两位小数，单笔上限 2,000 万元。");
    return value;
  };
  const client = { name: field("name"), contact: field("contact"), channel: field("channel"), notes: field("notes") };
  const note = field("note"), nextOn = field("nextOn"), dueOn = field("dueOn"), bookedOn = field("bookedOn");
  const kind = panel.kind;
  if (panel.kind === "newClient") return { kind: panel.kind, client };
  if (panel.kind === "editClient") return { kind: panel.kind, clientId: panel.client.id, version: panel.client.version, client };
  const opportunity = () => ({ title: field("title"), brief: field("brief"), amount: amount("amount", true), nextOn });
  if (panel.kind === "newDeal") return { kind: panel.kind, client: field("clientId") || client, ...opportunity() };
  const { deal } = panel;
  const base = { dealId: deal.id, version: deal.version };
  switch (panel.kind) {
    case "editLead": return { ...base, kind: panel.kind, ...opportunity() };
    case "quote": return {
      ...base, kind: panel.kind, seller: field("seller"), validUntil: field("validUntil"), terms: field("terms"), nextOn, clientVersion,
      lines: Array.from({ length: Number(field("count")) }, (_, i) => ({
        name: field("item" + i), unit: amount("unit" + i), quantity: Number(field("qty" + i)),
      })),
    };
    case "sign": return {
      ...base, kind: panel.kind, revision: deal.quotes.at(-1)!.revision, signedOn: field("signedOn"), deliverOn: field("deliverOn"), note,
      installments: Array.from({ length: Number(field("termsCount")) }, (_, i) => ({
        title: field("term" + i), amount: amount("amount" + i), dueOn: field("termDate" + i),
      })),
      milestones: Array.from({ length: Number(field("stepCount")) }, (_, i) => ({ title: field("step" + i), dueOn: field("stepDate" + i) })),
    };
    case "lose": return { ...base, kind: panel.kind, note };
    case "reopen": return { ...base, kind: panel.kind, nextOn };
    case "follow":
    case "submit": return { ...base, kind: panel.kind, note, nextOn };
    case "revise": return { ...base, kind: panel.kind, dueOn, note };
    case "accept": return { ...base, kind: panel.kind, acceptedOn: field("acceptedOn"), note };
    case "reschedule": return { ...base, kind: panel.kind, target: panel.target, targetId: panel.targetId, dueOn, note };
    case "addMilestone": return { ...base, kind: panel.kind, milestone: { title: field("title"), dueOn } };
    case "cost": return { ...base, kind: panel.kind, note, amount: amount(), bookedOn };
    case "finish": return { ...base, kind: "check", milestoneId: panel.milestoneId, done: true };
    case "collection": return { ...base, kind: panel.kind, installmentId: panel.installmentId, note, nextOn: nextOn || null };
    case "receipt": return { ...base, kind: panel.kind, installmentId: panel.installmentId, note, amount: amount(), bookedOn };
    case "splitReceipt": {
      const received = amount();
      const allocations = openTerms(deal).map((term) => {
        const part = amount("part-" + term.id, true);
        if (part > term.remaining) throw new DeskError(term.title + " 超过未收金额 " + money(term.remaining, true) + "。");
        return { installmentId: term.id, amount: part };
      }).filter((a) => a.amount > 0);
      if (allocations.reduce((sum, a) => sum + a.amount, 0) !== received) throw new DeskError("分配合计必须等于本次实际到账金额。");
      if (allocations.length === 1) return { ...base, kind: "receipt", ...allocations[0], note, bookedOn };
      return { ...base, kind: panel.kind, allocations, amount: received, note, bookedOn };
    }
    case "reverse": return { ...base, kind: panel.kind, entryId: panel.entry.id, note };
    default: throw new DeskError("无法处理 " + kind);
  }
}

export function OperationsForm({ panel, onMilestoneSaved }: { panel: FormPanel; onMilestoneSaved?: QuickPanel["onMilestoneSaved"] }) {
  const { open, clients, save, go, reload } = useDesk();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const key = useRef<{ input: Operation; requestId: string } | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [clientVersion] = useState(() => "deal" in panel ? clients.get(panel.deal.clientId)?.version ?? 0 : 0);
  const [title, action] = titles[panel.kind];
  const close = () => { open(null); if (uncertain) void reload(); };
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || conflict) return;
    setBusy(true); setError("");
    try {
      // After a lost acknowledgement, retry the exact command and request ID.
      // This also covers commands such as newDeal that have no existing version.
      if (!uncertain || !key.current) {
        const parsed = operationSchema.safeParse(command(panel, new FormData(e.currentTarget), clientVersion));
        if (!parsed.success) throw new DeskError("请检查必填内容和日期，名称不能全为空格，金额和数量必须在范围内。");
        key.current = { input: parsed.data, requestId: crypto.randomUUID() };
      }
      const op = key.current.input;
      const saved = await save(op, key.current.requestId);
      if (op.kind === "addMilestone") onMilestoneSaved?.(saved, op.milestone.title);
      if (op.kind === "newDeal") go({ view: "deal", id: saved.dealId! });
      else if (op.kind === "newClient") go({ view: "client", id: saved.clientId });
      else open(null);
    } catch (err) {
      setUncertain(err instanceof DeskError && err.code === "RETRY");
      setConflict(err instanceof DeskError && err.code === "VERSION_CONFLICT");
      setError(err instanceof Error ? err.message : "保存失败，请稍后重试。");
    } finally { setBusy(false); }
  }
  return <Dialog title={panel.kind === "quote" && panel.deal.quotes.length ? "更新报价" : title}
    close={close} busy={busy} wide={panel.kind === "sign" || panel.kind === "quote" || panel.kind === "splitReceipt"}>
    <form onSubmit={submit} className="op-form" method="post">
      <div className="op-dialog-body" inert={busy || uncertain || conflict}>
        {"deal" in panel && <div className="op-form-target">{clients.get(panel.deal.clientId)?.name} · {panel.deal.title}</div>}
        <Fields panel={panel}/>
      </div>
      {error && <div role="alert" className="op-error">{error} {conflict && <button type="button" className="op-link" onClick={() => { close(); void reload(); }}>查看最新记录</button>}</div>}
      <div className="op-dialog-foot"><button type="button" disabled={busy} className="op-btn" onClick={close}>{uncertain ? "关闭并刷新" : "取消"}</button>
        <button disabled={busy || conflict} type="submit" className={"op-btn primary" + (panel.kind === "reverse" || panel.kind === "lose" ? " danger" : "")}>
          {busy && <LoaderCircle size={15} className="animate-spin"/>}{busy ? "保存中…" : uncertain ? "原样重试" : action}
        </button>
      </div>
    </form>
  </Dialog>;
}
