"use client";

import { useState } from "react";
import { Download, FileCheck2, Printer } from "lucide-react";
import { statementCsv, statementFor, statementText } from "@/modules/operations/collections";
import { money } from "@/modules/operations/values";
import { useDesk, useDetail, type QuickPanel } from "./context";
import { Dialog, CopyButton, Empty, Segments } from "./common";
import { OperationsForm } from "./forms";
import { Draft } from "./documents";
import { downloadFile } from "./downloads";

// Always re-read the selected deal before offering a shortcut. The agenda may
// have been rendered before another tab recorded a payment or changed a date.
export function QuickAction({ panel }: { panel: QuickPanel }) {
  const { open, reload, clients } = useDesk();
  const { item, fallback } = useDetail(panel.dealId);
  const close = () => open(null);
  if (!item) return <Dialog title="读取业务" close={close}>{fallback}</Dialog>;
  const { deal, client } = item;
  if (deal.version !== panel.version || clients.get(client.id)?.version !== client.version ||
      (panel.clientVersion !== undefined && panel.clientVersion !== client.version)) {
    return <Dialog title="业务已经更新" close={close}>
      <div className="op-dialog-body">请先核对最新进度和金额，本次没有写入任何记录。</div>
      <div className="op-dialog-foot"><button className="op-btn primary" onClick={() => { close(); void reload(); }}>刷新工作台</button></div>
    </Dialog>;
  }
  const id = panel.targetId;
  switch (panel.intent) {
    case "quote": return <OperationsForm panel={{ kind: "quote", deal, proposal: panel.proposal }}/>;
    case "addMilestone": return <OperationsForm panel={{ kind: "addMilestone", deal, milestoneTitle: panel.milestoneTitle }}
      onMilestoneSaved={panel.onMilestoneSaved}/>;
    case "draft": return <Draft deal={deal} installmentId={id}/>;
    case "collection":
    case "receipt": return <OperationsForm panel={{ kind: panel.intent, deal, installmentId: id }}/>;
    case "finish": return <OperationsForm panel={{ kind: "finish", deal, milestoneId: id }}/>;
    default: return <OperationsForm panel={{ kind: panel.intent, deal }}/>;
  }
}

export function StatementDialog({ clientId }: { clientId: string }) {
  const { book, sample, open } = useDesk();
  const [scope, setScope] = useState(() => book.deals.some((d) => d.clientId === clientId && d.remaining) ? "unpaid" : "all");
  const statement = statementFor(book, clientId, scope === "unpaid");
  const close = () => open(null);
  if (!statement) return <Dialog title="客户对账单" close={close}><Empty title="未找到该客户"/></Dialog>;
  const { rows, totals, today, name } = statement;
  const demo = !!sample;
  const save = () => downloadFile(new Blob([statementCsv(statement, demo)], { type: "text/csv;charset=utf-8" }),
    (demo ? "示例-" : "") + "客户对账单-" + today + ".csv");
  return <Dialog title="客户对账单" close={close} wide sheet>
    <div className="op-statement-controls">
      <Segments label="对账范围" selected={scope} change={setScope} items={[["unpaid", "未结清分期"], ["all", "全部分期"]]}/>
      <span><FileCheck2 size={15}/>仅列应收和实收，已排除成本、联系方式和内部备注</span>
    </div>
    <div className="op-dialog-body">
      {rows.length ? <article className="op-document op-statement">
        <header><b>{demo && "示例数据 · "}收款对账单</b><span>截至 {today} · 人民币</span></header>
        <h2>{name}</h2><h3>{statement.scope} · 共 {rows.length} 期</h3>
        <div className="op-statement-amounts">
          <div>应收合计<b>{money(totals.amount, true)}</b></div>
          <div>实收合计<b>{money(totals.paid, true)}</b></div>
          <div>待收合计<b>{money(totals.remaining, true)}</b></div>
        </div>
        <table>
          <thead><tr><th>项目 / 款项</th><th>到期日</th><th>应收</th><th>已收</th><th>待收</th></tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}>
            <td><b>{r.title}</b><small>{r.term} · {r.signedOn} 签单</small></td>
            <td>{r.dueOn}</td><td>{money(r.amount, true)}</td><td>{money(r.paid, true)}</td>
            <td className={r.remaining && r.dueOn < today ? "negative" : ""}>{money(r.remaining, true)}</td>
          </tr>)}</tbody>
        </table>
        <div className="op-doc-total">其中逾期 <strong>{money(totals.overdue, true)}</strong></div>
        <footer>请核对以上金额。如有出入，请告知付款日期及对应款项，方便核实。谢谢！</footer>
      </article> : <Empty title="全部款项已结清，切换至全部分期可核对历史收款。"/>}
    </div>
    <div className="op-dialog-foot">
      {rows.length ? <>
        <CopyButton text={statementText(statement, demo)} label="复制对账单"/>
        <button className="op-btn" onClick={save}><Download size={15}/>导出 CSV</button>
        <button className="op-btn primary" onClick={() => window.print()}><Printer size={15}/>打印 / 存为 PDF</button>
      </> : <button className="op-btn" onClick={close}>关闭</button>}
    </div>
  </Dialog>;
}
