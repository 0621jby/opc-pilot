"use client";

import { useState } from "react";
import { CalendarClock, MessagesSquare, Split } from "lucide-react";
import type { Deal } from "@/modules/operations/model";
import { allocateByDate, correctionGroup, openTerms } from "@/modules/operations/collections";
import { businessDay, money, offset, parseMoney, yuan } from "@/modules/operations/values";
import { CopyButton, Due } from "./common";
import { draftFor } from "./documents";
import { useDesk, type DialogState } from "./context";

export function CollectionFields({ deal, installmentId }: Extract<DialogState, { kind: "collection" }>) {
  const { book, clients } = useDesk();
  const draft = draftFor(deal, clients.get(deal.clientId)!, book.today, installmentId);
  const term = openTerms(deal).find((t) => t.id === installmentId)!;
  const [next, setNext] = useState(term.followUpOn && term.followUpOn > book.today ? term.followUpOn : offset(book.today, 2));
  return <>
    <div className="op-contact-summary">
      <div><span>{term.title} · 待收</span><strong>{money(term.remaining, true)}</strong></div>
      <div><span>约定 {term.dueOn} 到期</span><Due date={term.dueOn} today={book.today}/></div>
      {term.contactedAt && <small>上次跟进 {businessDay(term.contactedAt)}</small>}
    </div>
    <details className="op-inline-draft">
      <summary><MessagesSquare size={15}/>查看收款提醒草稿</summary>
      <p>{draft}</p><CopyButton text={draft} label="复制草稿"/>
      <small>仅供复制，请自行确认后发送。</small>
    </details>
    <label>跟进结果<textarea name="note" data-autofocus rows={3} required maxLength={1000}
      placeholder="例如，客户已收到对账单，周五确认付款进度"/></label>
    <label>下次催收日期<input name="nextOn" type="date" min={book.today} value={next} onChange={(e) => setNext(e.target.value)}/></label>
    <div className="op-quick-dates">
      {[1, 3, 7].map((n) => <button type="button" className="op-btn small" key={n}
        aria-pressed={next === offset(book.today, n)} onClick={() => setNext(offset(book.today, n))}>{n === 1 ? "明天" : n + " 天后"}</button>)}
      <button type="button" className="op-link" onClick={() => setNext("")}>按到期日提醒</button>
    </div>
    <p className="op-hint"><CalendarClock size={15}/> {next ? next + " 再提醒" : "按原到期日提醒"}。只更新待办和往来记录，合同到期日、逾期金额和流水保持不变。</p>
  </>;
}

export function SplitFields({ deal }: { deal: Deal }) {
  const { book } = useDesk();
  const terms = openTerms(deal);
  const total = terms.reduce((n, t) => n + t.remaining, 0);
  const [value, setValue] = useState("");
  const [custom, setCustom] = useState<string[] | null>(null);
  const received = parseMoney(value) ?? 0;
  const parts = custom ?? allocateByDate(terms, received).map((n) => n ? yuan(n) : "");
  const assigned = parts.reduce((sum, s) => sum + (parseMoney(s) ?? 0), 0);
  const extra = received - assigned;
  const valid = received > 0 && received <= total && extra === 0 && parts.every((s, i) =>
    !s || ((parseMoney(s) ?? Infinity) <= terms[i].remaining));
  return <>
    <div className="op-signature"><span>共 {terms.length} 期未结清</span><b>{money(total, true)}</b></div>
    <div className="op-fields">
      <label>实际到账（元）<input name="amount" inputMode="decimal" data-autofocus required value={value}
        placeholder="0.00" onChange={(e) => setValue(e.target.value)}/></label>
      <label>发生日期<input type="date" name="bookedOn" min={deal.signedOn!} max={book.today} defaultValue={book.today} required/></label>
    </div>
    <div className="op-quick-dates">
      <button className="op-btn small" type="button" onClick={() => { setValue(yuan(total)); setCustom(null); }}>全部收清</button>
      <button className="op-btn small" type="button" onClick={() => setCustom(null)}><Split size={14}/>按到期日分配</button>
    </div>
    <fieldset className="op-line-group op-allocation">
      <legend>核对分配</legend>
      <p>{custom ? "正在手动分配，留空的款项不入账。" : "优先抵扣最早到期的分期，可手动调整。"}</p>
      {terms.map((term, i) => <label key={term.id}>
        <span><b>{term.title}</b><small>{term.dueOn} 到期 · 待收 {money(term.remaining, true)}</small></span>
        <input aria-label={"分配给" + term.title} inputMode="decimal" name={"part-" + term.id} value={parts[i]} placeholder="0.00"
          onChange={(e) => setCustom(parts.map((p, index) => i === index ? e.target.value : p))}/>
      </label>)}
      <div aria-live="polite" className={valid ? "positive" : "negative"}>{!value ? "请输入实际到账金额" : valid ?
        "已分配 " + money(assigned, true) : received > total ? "到账金额超过本单待收" :
        extra ? (extra > 0 ? "待分配 " : "超额分配 ") + money(Math.abs(extra), true) : "请检查金额和各期上限"}</div>
    </fieldset>
    <label>收款备注（可选）<input name="note" maxLength={500} placeholder="转账方式或凭据编号"/></label>
    <p className="op-hint">请核对实际到账凭据。跨期收款按分期记明细，冲正时整笔撤回。此操作不会发起转账。</p>
  </>;
}

export function ReverseSummary({ deal, entry }: Extract<DialogState, { kind: "reverse" }>) {
  const group = correctionGroup(deal.entries, entry);
  return <>
    <div className="op-signature"><span>{entry.bookedOn} · {entry.batchId ? "合并收款" : entry.flow === "cost" ? "支出" : "收款"}</span>
      <b>{money(group.reduce((n, r) => n + r.amount, 0), true)}</b></div>
    {entry.batchId && <div className="op-batch-review">
      <strong>整笔冲正以下 {group.length} 期</strong>
      {group.map((r) => <div key={r.id}><span>{deal.installments.find((t) => t.id === r.installmentId)?.title}</span>
        <b>{money(r.amount, true)}</b></div>)}
    </div>}
  </>;
}
