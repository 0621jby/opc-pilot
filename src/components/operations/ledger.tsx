"use client";

import { useState } from "react";
import { ArrowUpRight, Banknote, Download, RotateCcw, Wallet } from "lucide-react";
import { ledgerCsv, sampleEntries, type Filters } from "@/modules/operations/report";
import type { Flow } from "@/modules/operations/model";
import { money } from "@/modules/operations/values";
import { Nav, queryFor, useDesk, useLedger } from "./context";
import { Avatar, Due, Empty, Header, Pagination, SectionHead, Segments } from "./common";

function downloadFile(blob: Blob, filename: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

function ExportButton({ filters }: { filters: Filters }) {
  const { sample } = useDesk();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function exportCsv() {
    setBusy(true); setError("");
    try {
      let file: Blob;
      if (sample) file = new Blob([ledgerCsv(sampleEntries(sample, filters))], { type: "text/csv;charset=utf-8" });
      else {
        const result = await fetch("/api/operations" + queryFor("export", filters), { cache: "no-store" });
        if (!result.ok) { setError((await result.json()).error.message); return; }
        file = await result.blob();
      }
      downloadFile(file, (sample ? "示例-" : "") + "收支流水-" + (filters.month ?? "全部月份") + ".csv");
    } catch { setError("导出失败，请检查网络后重试。"); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className="op-btn" disabled={busy} onClick={exportCsv}><Download size={16}/>{busy ? "导出中…" : "导出 CSV"}</button>
    {error && <p role="alert" className="op-error">{error}</p>}
  </>;
}

function Receivables() {
  const { book, clients } = useDesk();
  const [filter, set] = useState("all");
  const [page, setPage] = useState(1);
  const rows = book.deals.flatMap((d) => d.installments.filter((t) => t.remaining > 0).map((term) => ({ d, term })))
    .sort((a, b) => a.term.dueOn.localeCompare(b.term.dueOn))
    .filter(({ term }) => filter === "all" || (filter === "late" ? term.dueOn < book.today : term.dueOn >= book.today));
  return <section className="op-card">
    <SectionHead title="待收明细" count={rows.length}>
      <select className="op-select" aria-label="按到期状态筛选" value={filter} onChange={(e) => { set(e.target.value); setPage(1); }}>
        <option value="all">全部待收</option><option value="late">已逾期</option><option value="future">未逾期</option>
      </select>
    </SectionHead>
    {rows.length ? <div className="op-table op-terms-table">
      <div className="op-table-head"><span>业务 / 客户</span><span>款项</span><span>到期日</span><span className="op-right">已收</span><span className="op-right">待收款</span><span/></div>
      {rows.slice((page - 1) * 20, page * 20).map(({ d, term }) => {
        const c = clients.get(d.clientId)!;
        return <Nav key={term.id} to={{ view: "deal", id: d.id, tab: "finance" }} className="op-table-row">
          <div className="op-person"><Avatar name={c.name}/><div><strong>{d.title}</strong><small>{c.name}</small></div></div>
          <span>{term.title}</span><div className="op-cell"><Due date={term.dueOn} today={book.today}/><small>{term.dueOn}</small></div>
          <span className="op-right">{money(term.amount - term.remaining)}</span>
          <b className="op-right">{money(term.remaining)}</b><ArrowUpRight size={16}/>
        </Nav>;
      })}
    </div> : <Empty title="没有待收款项" icon={Banknote}/>}
    <Pagination total={rows.length} current={page} size={20} onChange={setPage}/>
  </section>;
}

function Entries() {
  const { location, book } = useDesk();
  const [filters, set] = useState<Filters>({ page: 1, month: location.id && /^\d{4}-(0[1-9]|1[012])$/.test(location.id) ? location.id : undefined });
  const change = (v: Partial<Filters>) => set({ ...filters, page: 1, ...v });
  const { item, fallback } = useLedger(filters);
  return <>
    <div className="op-controls">
      <div className="op-actions">
        <input className="op-select" type="month" aria-label="流水月份" value={filters.month ?? ""} onChange={(e) => change({ month: e.target.value || undefined })}/>
        <select className="op-select" aria-label="流水类型" value={filters.flow ?? ""} onChange={(e) => change({ flow: e.target.value as Flow || undefined })}>
          <option value="">全部收支</option><option value="receipt">收款</option><option value="cost">支出</option>
        </select>
        <select className="op-select" aria-label="流水客户" value={filters.clientId ?? ""} onChange={(e) => change({ clientId: e.target.value || undefined })}>
          <option value="">全部客户</option>{book.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {(filters.month || filters.flow || filters.clientId) && <button className="op-link" onClick={() => set({ page: 1 })}><RotateCcw size={14}/>重置</button>}
      </div>
      {!!item?.total && <ExportButton filters={filters}/>}
    </div>
    {item ? <section className="op-card">
      <div className="op-work-stats op-ledger-stats">
        <span>{item.total} 笔</span><span>实收 <b>{money(item.receipt)}</b></span>
        <span>支出 <b>{money(item.cost)}</b></span><span>净流入 <b>{money(item.receipt - item.cost)}</b></span>
      </div>
      {item.total ? <div className="op-table op-ledger-table">
        <div className="op-table-head"><span>发生日期</span><span>业务 / 客户</span><span>类别</span><span>备注</span><span className="op-right">金额</span><span/></div>
        {item.rows.map((row) => <Nav key={row.id} to={{ view: "deal", id: row.dealId, tab: "finance" }} className="op-table-row">
          <time>{row.bookedOn}</time><div className="op-cell"><strong>{row.deal}</strong><small>{row.client}</small></div>
          <span>{row.flow === "cost" ? "支出" : "收款"} {row.reversalOf ? "· 冲正" : row.reversed ? "· 已冲正" : ""}</span>
          <span title={row.note}>{row.note || row.term || "—"}</span>
          <b className={"op-right " + (row.flow === "receipt" ? "positive" : "")}>{money(row.amount, true)}</b><ArrowUpRight size={16}/>
        </Nav>)}
      </div> : <Empty title="没有匹配的收支记录" icon={Wallet}/>}
      <Pagination total={item.total} current={filters.page} onChange={(page) => change({ page })}/>
    </section> : fallback}
  </>;
}

export function Ledger() {
  const { book, location, go } = useDesk();
  const entries = location.tab === "entries";
  const paid = book.deals.reduce((n, d) => n + d.paid, 0);
  const cost = book.deals.reduce((n, d) => n + d.cost, 0);
  const due = book.deals.reduce((n, d) => n + d.remaining, 0);
  return <>
    <Header title="收支账本" subtitle="按实际收付日期统计 · 人民币">
      <Segments label="账本视图" items={[["due", "待收款"], ["entries", "收支流水"]]} selected={entries ? "entries" : "due"}
        change={(tab) => go({ view: "money", tab })}/>
    </Header>
    <section className="op-card op-summary">
      <div><small>累计实收</small><strong>{money(paid)}</strong></div>
      <div><small>累计支出</small><strong>{money(cost)}</strong></div>
      <div><small>净流入</small><strong>{money(paid - cost)}</strong></div>
      <div><small>待收款</small><strong>{money(due)}</strong></div>
    </section>
    {entries ? <Entries/> : <Receivables/>}
  </>;
}
