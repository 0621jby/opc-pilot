"use client";

import { useState } from "react";
import { ArrowUpRight, Banknote, Download, FileText, RotateCcw, Wallet } from "lucide-react";
import { ledgerCsv, sampleEntries, type Filters } from "@/modules/operations/report";
import { inWindow, outstanding, windows, type WindowKey } from "@/modules/operations/collections";
import { useListState, validPage } from "./list-state";
import { businessDay, money } from "@/modules/operations/values";
import { Nav, queryFor, useDesk, useLedger } from "./context";
import { Avatar, Due, Empty, Header, Pagination, SectionHead, Segments } from "./common";
import { downloadFile } from "./downloads";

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
  const { book, clients, open } = useDesk();
  const { params, update, page: requested, setPage } = useListState();
  const value = params.get("range") ?? "";
  const filter = Object.hasOwn(windows, value) ? value as WindowKey : "all";
  const customer = params.get("customer") ?? "";
  const clientId = clients.has(customer) ? customer : "";
  const all = outstanding(book.deals.filter((d) => !clientId || d.clientId === clientId));
  const intervals: WindowKey[] = ["late", "week", "later"];
  const rows = all.filter(({ term }) => inWindow(term, filter, book.today));
  const page = validPage(requested, rows.length, 20);
  const balance = rows.reduce((sum, { term }) => sum + term.remaining, 0);
  const choose = (v: string) => update({ range: v === "all" ? "" : v });
  return <>
    <div className="op-due-ranges" role="group" aria-label="按合同到期日查看">
      {intervals.map((key) => {
        const group = all.filter(({ term }) => inWindow(term, key, book.today));
        const total = group.reduce((sum, { term }) => sum + term.remaining, 0);
        return <button key={key} className={"op-range op-card " + key} aria-pressed={filter === key}
          onClick={() => choose(filter === key ? "all" : key)}>
          <span><i/>{windows[key]}</span><strong>{money(total)}</strong><small>{group.length} 期</small>
        </button>;
      })}
    </div>
    <section className="op-card op-receivables">
      <SectionHead title="待收明细" count={rows.length}>
        <div className="op-actions">
          <select className="op-select" aria-label="按到期状态筛选" value={filter} onChange={(e) => choose(e.target.value)}>
            {Object.entries(windows).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
          <select className="op-select" aria-label="待收客户" value={clientId} onChange={(e) => update({ customer: e.target.value })}>
            <option value="">全部客户</option>{book.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {(clientId || filter !== "all") && <button className="op-link" onClick={() => update({ range: "", customer: "" })}><RotateCcw size={14}/>重置</button>}
        </div>
      </SectionHead>
      <div className="op-scope-amount">
        <span>筛选合计 <strong>{money(balance, true)}</strong></span>
        {clientId && <button className="op-link" onClick={() => open({ kind: "statement", clientId })}><FileText size={15}/>客户对账单</button>}
      </div>
      {rows.length ? <div className="op-table op-due-breakdown">
        <div className="op-table-head"><span>项目 / 客户</span><span>款项 / 到期日</span><span>下次跟进</span><span className="op-right">待收 / 已收</span><span className="op-right">操作</span></div>
        {rows.slice((page - 1) * 20, page * 20).map(({ deal, term }) => {
          const c = clients.get(deal.clientId)!;
          const quick = (intent: "collection" | "receipt") => open({ kind: "quick", intent, targetId: term.id, dealId: deal.id, version: deal.version });
          return <div key={term.id} className="op-table-row">
            <Nav to={{ view: "deal", id: deal.id, tab: "finance" }} className="op-person" title={deal.title + " · " + c.name}>
              <Avatar name={c.name}/><div><strong>{deal.title}</strong><small>{c.name} <ArrowUpRight size={12}/></small></div>
            </Nav>
            <div className="op-cell"><strong>{term.title}</strong><small className={term.dueOn < book.today ? "negative" : ""}>{term.dueOn} 到期</small></div>
            <div className="op-cell"><Due date={term.followUpOn ?? term.dueOn} today={book.today}/>
              <small>{term.followUpOn ? term.followUpOn + " 提醒" : term.contactedAt ? businessDay(term.contactedAt) + " 已跟进" : "按到期日提醒"}</small></div>
            <div className="op-cell op-right"><strong>{money(term.remaining)}</strong><small>已收 {money(term.amount - term.remaining)}</small></div>
            <div className="op-agenda-actions">
              <button className="op-btn small" onClick={() => quick("collection")} aria-label={"跟进 · " + c.name + " · " + term.title}>跟进</button>
              <button className="op-do" onClick={() => quick("receipt")} aria-label={"登记收款 · " + c.name + " · " + term.title}>入账</button>
            </div>
          </div>;
        })}
      </div> : <Empty title={filter === "all" ? "没有待收款项" : "当前筛选下没有待收款项"} icon={Banknote}>
        {filter !== "all" && <button className="op-link" onClick={() => choose("all")}>查看全部待收</button>}
      </Empty>}
      <Pagination total={rows.length} current={page} size={20} onChange={setPage}/>
    </section>
  </>;
}

function Entries() {
  const { location, book, clients } = useDesk();
  const { params, update, page, setPage } = useListState();
  const month = location.id && /^(?:19|20|21|22)\d\d-(0[1-9]|1[012])$/.test(location.id) ? location.id : undefined;
  const flow = params.get("flow");
  const customer = params.get("customer");
  const clientId = customer && clients.has(customer) ? customer : undefined;
  const project = params.get("project");
  const options = book.deals.filter((d) => d.signedOn && (!clientId || d.clientId === clientId));
  const dealId = project && options.some((d) => d.id === project) ? project : undefined;
  const filters: Filters = { page, month, clientId, dealId, flow: flow === "cost" || flow === "receipt" ? flow : undefined };
  const { item, fallback } = useLedger(filters);
  return <>
    <div className="op-controls">
      <div className="op-actions">
        <input className="op-select" type="month" aria-label="流水月份" value={filters.month ?? ""} onChange={(e) => update({ id: e.target.value })}/>
        <select className="op-select" aria-label="流水类型" value={filters.flow ?? ""} onChange={(e) => update({ flow: e.target.value })}>
          <option value="">全部收支</option><option value="receipt">收款</option><option value="cost">支出</option>
        </select>
        <select className="op-select" aria-label="流水客户" value={filters.clientId ?? ""} onChange={(e) => update({ customer: e.target.value, project: "" })}>
          <option value="">全部客户</option>{book.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select className="op-select" aria-label="流水业务" value={dealId ?? ""} onChange={(e) => update({ project: e.target.value })}>
          <option value="">全部业务</option>{options.map((d) => <option key={d.id} value={d.id}>{d.title} · {clients.get(d.clientId)?.name}</option>)}
        </select>
        {(filters.month || filters.flow || filters.clientId || dealId) && <button className="op-link" onClick={() => update({ id: "", flow: "", customer: "", project: "" })}><RotateCcw size={14}/>重置</button>}
      </div>
      {!!item?.total && <ExportButton filters={filters}/>}
    </div>
    {item ? <section className="op-card">
      <div className="op-work-stats op-ledger-stats">
        <span>{item.total} 条明细</span><span>实收 <b>{money(item.receipt)}</b></span>
        <span>支出 <b>{money(item.cost)}</b></span><span>净流入 <b>{money(item.receipt - item.cost)}</b></span>
      </div>
      {item.total ? <div className="op-table op-ledger-table">
        <div className="op-table-head"><span>发生日期</span><span>业务 / 客户</span><span>类别</span><span>备注</span><span className="op-right">金额</span><span/></div>
        {item.rows.map((row) => <Nav key={row.id} to={{ view: "deal", id: row.dealId, tab: "finance" }} className="op-table-row">
          <time>{row.bookedOn}</time><div className="op-cell"><strong>{row.deal}</strong><small>{row.client}</small></div>
          <span>{row.flow === "cost" ? "支出" : row.batchId ? "合并收款" : "收款"} {row.reversalOf ? "· 冲正" : row.reversed ? "· 已冲正" : ""}</span>
          <span title={row.note}>{row.batchId && "#" + row.batchId.slice(-8).toUpperCase() + " · "}{row.note || row.term || "—"}</span>
          <b className={"op-right " + (row.flow === "receipt" ? "positive" : "")}>{money(row.amount, true)}</b><ArrowUpRight size={16}/>
        </Nav>)}
      </div> : <Empty title="没有匹配的收支记录" icon={Wallet}/>}
      <Pagination total={item.total} current={filters.page} onChange={setPage}/>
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
