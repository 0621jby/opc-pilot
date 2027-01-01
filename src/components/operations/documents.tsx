"use client";

import { useState } from "react";
import { Download, Printer, MessagesSquare } from "lucide-react";
import type { Client, Deal, Quote } from "@/modules/operations/model";
import { installmentBalance } from "@/modules/operations/decide";
import { businessDay, money } from "@/modules/operations/values";
import { useDesk } from "./context";
import { CopyButton, Dialog } from "./common";

function textFile(name: string, content: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["\ufeff", content], { type: "text/plain;charset=utf-8" }));
  link.download = name + ".txt";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

export function DocumentPreview({ quote, deal }: { quote?: Quote; deal?: Deal }) {
  const { open, sample } = useDesk();
  const q = quote ?? deal!.quotes.at(-1)!;
  const title = deal ? "交付单" : "项目报价单";
  const docNo = (deal ? "D-" : "Q-") + q.id.slice(-8).toUpperCase() + "-V" + q.revision;
  const summary = [
    sample ? "示例数据" : "", q.title + " · " + title, "编号 " + docNo,
    "客户 " + q.customer, "服务方 " + q.seller, "报价日 " + businessDay(q.createdAt),
    ...(deal ? [
      "签单日 " + deal.signedOn, "计划交付 " + deal.deliverOn,
      deal.acceptedOn ? "验收日 " + deal.acceptedOn : "等待客户验收",
      ...deal.milestones.map((m, i) => (i + 1) + ". " + m.title + "  " + (m.doneAt ? businessDay(m.doneAt) + " 完成" : "未完成")),
    ] : [
      "有效至 " + q.validUntil, "",
      ...q.lines.map((l, i) => (i + 1) + ". " + l.name + "  " + l.quantity + " × " + money(l.unit, true) + " = " + money(l.quantity * l.unit, true)),
      "", "合计 " + money(q.amount, true) + "（人民币）", q.terms,
    ]),
  ].filter(Boolean).join("\n");
  const close = () => open(null);
  return <Dialog title={title} close={close} wide sheet>
    <div className="op-dialog-body">
      <article className="op-document">
        <header><b>{q.seller}</b><span>{sample && "示例数据 · "}{docNo}</span></header>
        <h2>{title}</h2><h3>{q.title}</h3>
        <div className="op-doc-parties"><span>客户 <strong>{q.customer}</strong></span>
          {deal ? <span>签单日 {deal.signedOn}<br/>计划交付 {deal.deliverOn}</span> :
            <span>报价日 {businessDay(q.createdAt)}<br/>有效至 {q.validUntil}</span>}</div>
        {deal ? <>
          <table><thead><tr><th>交付里程碑</th><th>完成日期</th></tr></thead>
            <tbody>{deal.milestones.map((m) => <tr key={m.id}><td>{m.title}</td><td>{m.doneAt ? businessDay(m.doneAt) : "未完成"}</td></tr>)}</tbody>
          </table>
          <div className="op-doc-total">{deal.acceptedOn ? "已登记验收 · " + deal.acceptedOn : "待客户验收"}</div>
          <footer>客户确认 __________________　　　日期 __________________</footer>
        </> : <>
          <table><thead><tr><th>服务项目</th><th>数量</th><th>单价</th><th>金额</th></tr></thead>
            <tbody>{q.lines.map((line, i) => <tr key={i}><td>{line.name}</td><td>{line.quantity}</td><td>{money(line.unit, true)}</td><td>{money(line.quantity * line.unit, true)}</td></tr>)}</tbody>
          </table>
          <div className="op-doc-total">合计（人民币）<strong>{money(q.amount, true)}</strong></div>
          {q.terms && <footer>{q.terms}</footer>}
        </>}
      </article>
    </div>
    <div className="op-dialog-foot">
      <CopyButton text={summary}/><button className="op-btn" onClick={() => textFile(docNo, summary)}><Download size={15}/>下载文本</button>
      <button className="op-btn primary" onClick={() => window.print()}><Printer size={16}/>打印 / 存为 PDF</button>
    </div>
  </Dialog>;
}

export function draftFor(deal: Deal, client: Client, today: string, installmentId?: string) {
  const intro = (client.contact ? client.contact + "，您好！" : "您好！") + "\n";
  const project = "「" + deal.title + "」";
  const q = deal.quotes.at(-1);
  const term = installmentId ? deal.installments.find((t) => t.id === installmentId) : undefined;
  if (term) {
    const remaining = installmentBalance(deal, term.id, term.amount);
    const when = term.dueOn < today ? "原定于 " + term.dueOn : "约定于 " + term.dueOn;
    return intro + project + "的" + term.title + when + " 支付。目前这期还有 " + money(remaining, true) +
      " 待确认，方便帮忙核对一下付款进度吗？如已支付，烦请告知转账日期，方便我核对到账记录。谢谢！";
  }
  if (deal.stage === "lead") return intro + "关于" + project + "，想和您确认一下最重要的交付内容、预期完成时间和验收方式。您方便时我们可以约个时间把范围定下来，我再整理正式报价。";
  if (deal.stage === "quoted" && q) return intro + project + "的第 " + q.revision + " 版报价包含" + q.lines.map((l) => l.name).join("、") + "，合计 " +
    money(q.amount, true) + "。" + (q.validUntil < today ? "这版报价已过有效期，我可以根据最新需求更新。" : "报价有效至 " + q.validUntil + "。") + "请问交付范围或时间安排有需要调整的地方吗？";
  if (deal.stage === "review") return intro + project + "的交付内容已提交，包括" + deal.milestones.map((m) => m.title).join("、") +
    "。方便确认一下是否符合约定的验收要求吗？如有修改意见，请反馈具体位置和预期效果，谢谢！";
  if (deal.stage === "accepted") return intro + "感谢您于 " + deal.acceptedOn + " 确认" + project + "的交付。后续如有使用问题或新的需求，欢迎随时联系。";
  const completed = deal.milestones.filter((m) => m.doneAt);
  const next = deal.milestones.filter((m) => !m.doneAt).sort((a, b) => a.dueOn.localeCompare(b.dueOn))[0];
  return intro + "同步一下" + project + "的进展。" + (completed.length ? "已完成" + completed.map((m) => m.title).join("、") + "。" : "") +
    (next ? "接下来是" + next.title + "，计划 " + next.dueOn + " 完成。" : "各项工作已完成，准备提交验收。") + "整体计划交付日为 " + deal.deliverOn + "。";
}

export function Draft({ deal, installmentId }: { deal: Deal; installmentId?: string }) {
  const { clients, book, open } = useDesk();
  const [text, setText] = useState(() => draftFor(deal, clients.get(deal.clientId)!, book.today, installmentId));
  return <Dialog title={installmentId ? "收款提醒草稿" : "客户沟通草稿"} close={() => open(null)}>
    <div className="op-dialog-body op-form">
      <label>消息内容<textarea data-autofocus rows={8} maxLength={8000} value={text} onChange={(e) => setText(e.target.value)}/></label>
      <p className="op-hint">由本地模板填写。请核对后复制，系统不会发送给客户。</p>
    </div>
    <div className="op-dialog-foot">
      {installmentId && <button className="op-btn" onClick={() => open({ kind: "collection", deal, installmentId })}>
        <MessagesSquare size={15}/>记录跟进
      </button>}
      <CopyButton text={text} label="复制草稿"/>
    </div>
  </Dialog>;
}
