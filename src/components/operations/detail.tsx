"use client";

import { Link } from "@/components/operations/platform";
import { useRef, useState } from "react";
import {
  ArrowUpRight, Banknote, CalendarClock, Check, ChevronRight, Circle, CircleCheck, Clock3, FileCheck2, FileText,
  FolderOpen, HandCoins, MessageSquareText, Minus, Pencil, Plus, ReceiptText, Send, Sparkles, Undo2,
} from "lucide-react";
import type { Deal, Operation } from "@/modules/operations/model";
import type { DealSummary } from "@/modules/operations/report";
import { installmentBalance } from "@/modules/operations/decide";
import { openTerms } from "@/modules/operations/collections";
import { businessDay, money } from "@/modules/operations/values";
import { DeskError, Nav, useDesk, useDetail, type Detail } from "./context";
import { Avatar, Due, Empty, Header, Progress, SectionHead, Segments, StagePill } from "./common";
import { ActivityLog } from "./lists";

function DealActions({ deal }: { deal: Deal }) {
  const { open, book, clients } = useDesk();
  const quote = deal.quotes.at(-1);
  const expired = !!quote && (quote.validUntil < book.today || quote.customer !== clients.get(deal.clientId)?.name);
  switch (deal.stage) {
    case "lost": return <button className="op-btn primary" onClick={() => open({ kind: "reopen", deal })}><Undo2 size={16}/>重新跟进</button>;
    case "lead":
    case "quoted":
      return <>
        <button className="op-btn" onClick={() => open({ kind: "follow", deal })}><MessageSquareText size={16}/>记录跟进</button>
        <button className={"op-btn" + (!quote || expired ? " primary" : "")} onClick={() => open({ kind: "quote", deal })}><FileText size={16}/>{quote ? "更新报价" : "制作报价"}</button>
        {quote && !expired && <button className="op-btn primary" onClick={() => open({ kind: "sign", deal })}><Check size={16}/>确认签单</button>}
      </>;
    case "active":
      return <button className="op-btn primary" disabled={deal.milestones.some((m) => !m.doneAt)}
        title={deal.milestones.some((m) => !m.doneAt) ? "请先完成所有里程碑" : undefined} onClick={() => open({ kind: "submit", deal })}><Send size={16}/>提交验收</button>;
    case "review": return <>
      <button className="op-btn" onClick={() => open({ kind: "follow", deal })}>记录跟进</button>
      <button className="op-btn" onClick={() => open({ kind: "revise", deal })}>登记返修</button>
      <button className="op-btn primary" onClick={() => open({ kind: "accept", deal })}><FileCheck2 size={16}/>确认验收</button>
    </>;
    case "accepted": return <button className="op-btn primary" onClick={() => open({ kind: "handover", deal })}><FileCheck2 size={16}/>查看交付单</button>;
  }
}

function Milestones({ deal, summary }: { deal: Deal; summary: DealSummary }) {
  const { book, save, open, reload } = useDesk();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  const last = useRef<{ key: string; id: string } | null>(null);
  const canEdit = deal.stage === "active";
  async function check(input: Operation) {
    if (pending) return;
    setPending(true); setProblem("");
    try {
      const key = JSON.stringify(input);
      if (last.current?.key !== key) last.current = { key, id: crypto.randomUUID() };
      await save(input, last.current.id);
    } catch (e) {
      setProblem(e instanceof DeskError ? e.message : "未能记录进度，请重试。");
    } finally { setPending(false); }
  }
  return <section className="op-card">
    <SectionHead title="交付里程碑">
      {canEdit ? <button className="op-link" onClick={() => open({ kind: "addMilestone", deal })}><Plus size={15}/>添加里程碑</button> :
        <button className="op-link" onClick={() => open({ kind: "handover", deal })}>查看交付单 <ChevronRight size={14}/></button>}
    </SectionHead>
    <div className="op-schedule">
      <Progress value={summary.progress}/>
      <span>{deal.acceptedOn ? deal.acceptedOn + " 已验收" : "计划交付 " + deal.deliverOn}</span>
      {canEdit && <button aria-label="交付改期" title="交付改期" className="op-icon" onClick={() => open({ kind: "reschedule", deal, target: "delivery", targetId: deal.id })}><CalendarClock size={16}/></button>}
    </div>
    <div className="op-checks">{deal.milestones.map((m) => <div key={m.id}>
      <button type="button" role="checkbox" aria-label={m.title} aria-checked={!!m.doneAt} disabled={!canEdit || pending}
        onClick={() => check({ kind: "check", version: deal.version, dealId: deal.id, milestoneId: m.id, done: !m.doneAt })}>
        {m.doneAt ? <CircleCheck size={20}/> : <Circle size={20}/>}<span>{m.title}</span>
      </button>
      {m.doneAt ? <small>{businessDay(m.doneAt)} 完成</small> : <>
        <Due today={book.today} date={m.dueOn}/>
        {canEdit && <button className="op-icon" title="调整里程碑日期" aria-label={"调整里程碑日期 " + m.title} onClick={() => open({ kind: "reschedule", deal, target: "milestone", targetId: m.id })}><CalendarClock size={15}/></button>}
      </>}
    </div>)}</div>
    {problem && <p role="alert" className="op-error">{problem} <button className="op-link" onClick={reload}>刷新</button></p>}
  </section>;
}

function Financials({ deal }: { deal: Deal }) {
  const { open, book } = useDesk();
  const reversals = new Set(deal.entries.map((e) => e.reversalOf));
  const firstInBatch = new Map<string, string>();
  for (const e of deal.entries) if (e.batchId && !e.reversalOf) firstInBatch.set(e.batchId, e.id);
  const unpaid = openTerms(deal);
  return <>
    <section className="op-card">
      <SectionHead title="收款计划">
        <div className="op-actions">
          <button className="op-btn small" onClick={() => open({ kind: "statement", clientId: deal.clientId })}><FileText size={15}/>客户对账单</button>
          <button className="op-btn small" onClick={() => open({ kind: "cost", deal })}><Minus size={15}/>登记支出</button>
          {unpaid.length > 1 && <button className="op-btn small primary" onClick={() => open({ kind: "splitReceipt", deal })}><HandCoins size={16}/>合并收款</button>}
        </div>
      </SectionHead>
      {deal.installments.map((term) => {
        const remaining = installmentBalance(deal, term.id, term.amount);
        return <div key={term.id} className="op-term">
          <div className="op-cell"><strong>{term.title} · {money(term.amount)}</strong><small>{term.dueOn} 到期</small>
            {remaining > 0 && term.followUpOn && <small className="op-follow-date">下次催收 {term.followUpOn}</small>}
          </div>
          {remaining ? <>
            <div className="op-cell"><strong>待收 {money(remaining)}</strong><Due today={book.today} date={term.dueOn}/></div>
            <div className="op-actions">
              <button className="op-icon" title="收款改期" aria-label={"收款改期 " + term.title} onClick={() => open({ kind: "reschedule", deal, target: "installment", targetId: term.id })}><CalendarClock size={16}/></button>
              <button className="op-btn small" onClick={() => open({ kind: "draft", deal, installmentId: term.id })}>拟提醒</button>
              <button className="op-btn small" onClick={() => open({ kind: "collection", deal, installmentId: term.id })}>记录跟进</button>
              <button className="op-btn small primary" onClick={() => open({ kind: "receipt", deal, installmentId: term.id })}><Banknote size={15}/>登记收款</button>
            </div>
          </> : <span className="op-stage green">已收清</span>}
        </div>;
      })}
    </section>
    <section className="op-card"><SectionHead title="业务流水" count={deal.entries.length}/>
      {deal.entries.length ? [...deal.entries].reverse().map((e) => <div key={e.id} className="op-term op-entry">
        <i className={"op-symbol " + (e.flow === "cost" ? "orange" : "green")}>{e.flow === "cost" ? <ReceiptText size={17}/> : <HandCoins size={17}/>}</i>
        <div className="op-cell">
          <strong>{e.flow === "receipt" ? "收款 · " + deal.installments.find((t) => t.id === e.installmentId)?.title : "支出"}
            {e.batchId && " · 合并 #" + e.batchId.slice(-8).toUpperCase()}
            {e.reversalOf ? " · 冲正" : reversals.has(e.id) ? " · 已冲正" : ""}</strong>
          <small>{e.bookedOn} {e.note && " · " + e.note}</small>
        </div>
        <b>{money(e.amount, true)}</b>
        {!e.reversalOf && !reversals.has(e.id) && (!e.batchId || firstInBatch.get(e.batchId) === e.id) &&
          <button className="op-link" onClick={() => open({ kind: "reverse", deal, entry: e })}>{e.batchId ? "整笔冲正" : "冲正"}</button>}
      </div>) : <Empty title="尚未登记收支" icon={ReceiptText}/>}
    </section>
  </>;
}

function RelatedProject({ item }: { item: Detail }) {
  const { sample } = useDesk();
  if (sample) return null;
  const project = item.project;
  if (!project) return <section className="op-card op-pad"><p>关联项目已删除或无法访问，业务和收支记录仍保留。</p></section>;
  const url = "/projects/" + project.id;
  return <section className="op-card">
    <SectionHead title="研发项目"><Link className="op-link" href={url}><FolderOpen size={15}/>打开项目</Link></SectionHead>
    <div className="op-pad">
      <div className="op-actions">
        {project.status === "active" && <Link className="op-btn" href={url + "/workflows"}><Sparkles size={16}/>安排 AI 任务</Link>}
        <Link className="op-btn" href={url + "/knowledge"}>知识库</Link>
        <Link className="op-btn" href={url + "/artifacts"}>项目成果</Link>
      </div>
      {project.artifacts.map((file) => <Link key={file.id} href={url + "/artifacts/" + file.id} className="op-file-link"><FileText size={16}/>{file.title}<ArrowUpRight size={14}/></Link>)}
    </div>
  </section>;
}

function QuoteList({ deal }: { deal: Deal }) {
  const { open, book, clients } = useDesk();
  const latest = deal.quotes.at(-1);
  return <section className="op-card">
    <SectionHead title="报价记录" count={deal.quotes.length}>
      {deal.quotes.length > 1 && <button className="op-link" onClick={() => open({ kind: "compare", deal })}>对比版本 <ChevronRight size={14}/></button>}
    </SectionHead>
    {latest && deal.stage === "quoted" && (latest.validUntil < book.today || clients.get(deal.clientId)?.name !== latest.customer) &&
      <p role="alert" className="op-warning">{latest.validUntil < book.today ? "报价已过期" : "客户名称已变更"}，更新报价后才能签单。</p>}
    {latest ? [...deal.quotes].reverse().map((q) => <button key={q.id} className="op-quote-link" onClick={() => open({ kind: "quoteSheet", quote: q })}>
      <i className="op-symbol orange"><FileText size={17}/></i>
      <div className="op-cell"><strong>报价 V{q.revision} {latest === q && deal.signedOn && " · 已签单"}</strong><small>有效至 {q.validUntil}</small></div>
      <b>{money(q.amount)}</b><ChevronRight size={16}/>
    </button>) : <div className="op-pad op-muted">尚未报价</div>}
  </section>;
}

function DealDetails({ item }: { item: Detail }) {
  const { location, go, book, deals, open, reload } = useDesk();
  const { deal, client } = item;
  const summary = deals.get(deal.id);
  if (!summary || summary.version !== deal.version || book.clients.find((c) => c.id === client.id)?.version !== client.version) {
    return <Empty title="业务数据已变化"><button className="op-btn" onClick={reload}>刷新数据</button></Empty>;
  }
  const signed = !!deal.signedOn;
  const currentTab = signed && location.tab === "finance" ? "finance" : location.tab === "history" ? "history" : "overview";
  const entries = [["overview", "业务概览"], ...(signed ? [["finance", "收支明细"] as const] : []), ["history", "往来记录"]] as const;
  return <>
    <Header title={deal.title} back={signed ? { to: { view: "delivery" }, label: "项目交付" } : { to: { view: "sales" }, label: "商机报价" }}
      subtitle={<><StagePill deal={summary}/><Nav className="op-link" to={{ view: "client", id: client.id }}>{client.name}<ArrowUpRight size={13}/></Nav></>}>
      <DealActions deal={deal}/>
    </Header>
    <section className="op-card op-summary">
      <div><small>{signed ? "签单金额" : deal.quotes.length ? "最新报价" : "预计金额"}</small><strong>{deal.amount ? money(deal.amount) : "待定"}</strong></div>
      {signed ? <>
        <div><small>已实收</small><strong>{money(summary.paid)}</strong></div>
        <div><small>待收款</small><strong>{money(summary.remaining)}</strong></div>
        <div><small>项目支出</small><strong>{money(summary.cost)}</strong></div>
      </> : <>
        <div><small>下次跟进</small><strong>{deal.nextOn ?? "—"}</strong></div>
        <div><small>报价有效期</small><strong>{summary.validUntil ?? "—"}</strong></div>
        <div><small>创建日期</small><strong>{businessDay(deal.createdAt)}</strong></div>
      </>}
    </section>
    <div className="op-controls">
      <Segments label="业务内容" selected={currentTab} items={entries} change={(tab) => go({ view: "deal", id: deal.id, tab })}/>
      <div className="op-actions">
        <Nav className="op-link" to={{ view: "assistant", id: deal.id,
          tab: !signed ? "sales" : currentTab === "finance" || deal.stage === "accepted" ? "finance" : "project" }}>
          <Sparkles size={15}/>问 AI
        </Nav>
        {deal.stage !== "lost" && <button className="op-link" onClick={() => open({ kind: "draft", deal })}><MessageSquareText size={15}/>拟沟通稿</button>}
      </div>
    </div>
    {currentTab === "finance" ? <Financials deal={deal}/> : currentTab === "history" ?
      <section className="op-card"><ActivityLog dealId={deal.id}/></section> :
      <div className="op-detail-grid">
        <div className="op-stack">
          {signed && <Milestones deal={deal} summary={summary}/>}
          {signed && summary.remaining > 0 && <button className="op-card op-due-banner" onClick={() => go({ view: "deal", id: deal.id, tab: "finance" })}>
            <HandCoins size={19}/>登记收支 · 待收 {money(summary.remaining)}<ChevronRight size={17}/>
          </button>}
          {!signed && <QuoteList deal={deal}/>}
          <section className="op-card">
            <SectionHead title="业务需求">{deal.stage === "lead" && <button className="op-link" onClick={() => open({ kind: "editLead", deal })}><Pencil size={14}/>编辑商机</button>}</SectionHead>
            <div className="op-pad op-text">{deal.brief || "尚未补充需求。"}</div>
          </section>
          {signed && <RelatedProject item={item}/>}
          {!signed && deal.stage !== "lost" && <button className="op-link negative" onClick={() => open({ kind: "lose", deal })}>关闭商机</button>}
        </div>
        <div className="op-stack">
          <section className="op-card">
            <SectionHead title="客户信息"><Nav className="op-link" to={{ view: "client", id: client.id }}>详情 <ArrowUpRight size={14}/></Nav></SectionHead>
            <div className="op-pad">
              <div className="op-person"><Avatar name={client.name} large/><div><strong>{client.name}</strong><small>{client.contact || "未填联系人"}</small></div></div>
              {client.channel && <p className="op-contact">{client.channel}</p>}
              {deal.nextOn && <div className="op-next"><Clock3 size={14}/>下次跟进 <Due date={deal.nextOn} today={book.today}/></div>}
            </div>
          </section>
          {signed && <QuoteList deal={deal}/>}
          {signed && deal.stage === "active" && <div className="op-hint">{summary.pending.length ?
            "还有 " + summary.pending.length + " 个里程碑，全部完成后可以提交验收。" : "里程碑已全部完成，可以提交验收。"}</div>}
        </div>
      </div>}
  </>;
}

export function DealPage() {
  const { location } = useDesk();
  const { item, fallback } = useDetail(location.id ?? "");
  return item ? <DealDetails item={item}/> : fallback;
}
