"use client";

import { useState } from "react";
import { ArrowUpRight, BookOpenText, Check, ChevronRight, FilePenLine, Plus, Sparkles } from "lucide-react";
import { advisors, type Advisor, type Answer, type CashPeriod, type Fact, type Grounding, type Question, type Source } from "@/modules/assistant/contracts";
import { money, shortDay } from "@/modules/operations/values";
import { isOpen } from "@/modules/operations/report";
import { Nav, useDesk } from "./context";
import { CopyButton } from "./common";
import type { Destination } from "./navigation";

export type Turn = { id: number; query: Question; reply: Answer };
function recordLink(row: Source): Destination {
  return { view: "deal", id: row.dealId, tab: row.finance ? "finance" : undefined };
}
function factLink(row: Fact): Destination | null {
  if (!row.view) return null;
  return { view: row.view, id: row.month, tab: row.month || row.flow ? "entries" : row.tab,
    flow: row.flow, range: row.range, stage: row.stage, project: row.project };
}

function Schedule({ rows }: { rows: CashPeriod[] }) {
  const peak = Math.max(1, ...rows.map((r) => r.cents));
  return <figure className="ai-schedule" aria-label="按合同到期日分段">
    {rows.map((row) => <div key={row.from}>
      <span>{shortDay(row.from)}至{shortDay(row.through)} · {row.count} 笔</span><b>{money(row.cents, true)}</b>
      <i aria-hidden="true"><i style={{ width: row.cents / peak * 100 + "%" }}/></i>
    </div>)}
  </figure>;
}

export function Evidence({ data, choose, showSummary }: { data: Grounding; choose: (dealId: string) => void; showSummary: boolean }) {
  const { book, deals, open } = useDesk();
  return <aside className="op-card ai-evidence" aria-label="数据依据">
    <header><h2><BookOpenText size={17}/>数据依据</h2><time>{data.day}</time></header>
    <div className="ai-metrics">
      {data.facts.map((fact) => {
        const to = factLink(fact) ?? (data.focus ? recordLink(data.focus) : null);
        const label = <><span>{fact.label}</span><b>{fact.value}</b></>;
        return to ? <Nav key={fact.label} to={to}>{label}<ChevronRight size={14}/></Nav>
          : <div key={fact.label}>{label}</div>;
      })}
    </div>
    {showSummary && (!data.focus || deals.get(data.focus.dealId)?.stage !== "lead") &&
      <p className="ai-summary">{data.summary}</p>}
    {data.periods && <Schedule rows={data.periods}/>}
    {data.sources.length > 0 && <div className="ai-sources">
      <h3>{data.focus ? "当前业务" : "相关业务"}</h3>
      {(data.focus ? [data.focus] : data.sources).map((row, i) => <div key={row.dealId + i}>
        <Nav to={recordLink(row)}>
          <span><b>{row.title}</b><ArrowUpRight size={14}/></span>
          <small>{row.client}</small>
        </Nav>
        {!data.focus && <p>{row.note}</p>}
        {!data.focus && <button type="button" className="op-link" onClick={() => choose(row.dealId)}>单独分析<ChevronRight size={13}/></button>}
      </div>)}
    </div>}
    {!book.deals.length && <button type="button" className="op-btn" onClick={() => open({ kind: "newDeal" })}>
      <Plus size={15}/>新建商机</button>}
  </aside>;
}

function DraftMessage({ text }: { text: string }) {
  const [message, edit] = useState(text);
  return <div className="ai-draft">
    <textarea rows={4} aria-label="沟通草稿" value={message} maxLength={2000} onChange={(e) => edit(e.target.value)}/>
    <CopyButton text={message} label="复制草稿"/>
  </div>;
}

export function ResponseCard({ turn, role, choose }: { turn: Turn; role: Advisor; choose: (id: string) => void }) {
  const { open, deals, clients, book } = useDesk();
  const { query, reply: { evidence: data, engine, result, model } } = turn;
  const { focus } = data;
  // Advance only on receipt of the exact write confirmed from this response.
  // An unrelated refresh, a different turn or a second tab cannot rebase it.
  const [saved, setSaved] = useState<Record<number, string>>({});
  const updates = Object.keys(saved).length;
  const stale = data.day !== book.today || data.sources.some((row) => deals.get(row.dealId)?.version !== row.version + updates ||
    clients.get(row.clientId)?.version !== row.clientVersion);
  const plan = query.job === "steps" || query.job === "quote";
  const review = (step?: number) => {
    if (!focus || stale) return;
    const version = focus.version + updates;
    const base = { kind: "quick" as const, dealId: focus.dealId, version, clientVersion: focus.clientVersion, targetId: "" };
    if (step === undefined) {
      open({ ...base, intent: "quote", proposal: result.items });
    } else if (saved[step] === undefined) {
      open({ ...base, intent: "addMilestone", milestoneTitle: result.items[step],
        onMilestoneSaved: (receipt, title) => {
          if (receipt.dealId !== focus.dealId || receipt.version !== version + 1) return;
          setSaved((current) => ({ ...current, [step]: title }));
        } });
    }
  };
  return <article className="ai-turn">
    <p className="ai-user">{query.question}</p>
    <div className="ai-response">
      <header><Sparkles size={16}/><b>{advisors[role].name}</b><span>{engine === "model" ? model + " · 本机" : "数据分析"}</span></header>
      {engine === "model" && query.job === "advice" && <p className="ai-finding">{data.summary}</p>}
      <p>{result.answer}</p>
      {result.items.length > 0 && <ol className={plan ? "ai-proposal" : ""}>
        {result.items.map((item, i) => <li key={i}><span>{saved[i] ?? item}</span>
          {saved[i] && <span className="ai-saved"><Check size={14}/>已添加</span>}
          {query.job === "steps" && !saved[i] && !stale && <button type="button" className="op-link" onClick={() => review(i)}>
            <Plus size={13}/>带入里程碑</button>}
        </li>)}
      </ol>}
      {query.job === "quote" && !stale && <button type="button" className="op-btn small" onClick={() => review()}>
        <FilePenLine size={15}/>带入报价单</button>}
      {result.message && <DraftMessage text={result.message}/>}
      {result.lead && <div className="ai-lead">
        <b>{result.lead.title}</b><small>{result.lead.customer || "客户名称待填写"}</small>
        <p>{result.lead.brief}</p>
        <button type="button" className="op-btn small" onClick={() => open({ kind: "newDeal", lead: result.lead })}>
          <FilePenLine size={15}/>带入新建商机</button>
      </div>}
      {stale && <p className="ai-warning">关联记录已变化，请重新分析后再使用这份建议。</p>}
      {!!data.sources.length && <div className="ai-references">{data.sources.map((row, index) => {
        if (data.needsSelection) return <button key={row.dealId} className="op-link" onClick={() => choose(row.dealId)}>{row.title} · {row.client}</button>;
        const deal = deals.get(row.dealId);
        const term = deal?.installments.find((t) => t.id === row.installmentId && t.remaining > 0);
        const intent = term ? "collection" : deal && isOpen(deal) ? "follow" : null;
        return <div key={index}>
          <Nav to={recordLink(row)} title={row.note}>{row.title}{term && " · " + term.title}<ArrowUpRight size={13}/></Nav>
          {query.job === "advice" && !stale && intent && <button type="button" className="op-link"
            onClick={() => open({ kind: "quick", intent, dealId: row.dealId, version: row.version,
              clientVersion: row.clientVersion, targetId: term?.id ?? "" })}>
            {term ? "记录收款跟进" : "记录跟进"}
          </button>}
        </div>;
      })}</div>}
    </div>
  </article>;
}
