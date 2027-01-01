"use client";

import { useRef, useState } from "react";
import { ArrowRight, CopyPlus, Files } from "lucide-react";
import type { Deal, Line, Quote } from "@/modules/operations/model";
import { compareQuotes } from "@/modules/operations/quotes";
import { businessDay, money } from "@/modules/operations/values";
import { Dialog, Empty } from "./common";
import { useDesk, useDetail } from "./context";

export const changeAmount = (delta: number) => delta > 0 ? "+" + money(delta, true) : delta < 0 ? money(delta, true) : "金额不变";
function LineSummary({ line }: { line?: Line }) {
  return line ? <div><b>{line.name}</b><span>{line.quantity} × {money(line.unit, true)}</span></div> : <span>—</span>;
}

export function CompareDialog({ deal }: { deal: Deal }) {
  const { open } = useDesk();
  const [a, setA] = useState(deal.quotes.length - 2);
  const [b, setB] = useState(deal.quotes.length - 1);
  const before = deal.quotes[a], after = deal.quotes[b];
  const { changed, fields, delta } = compareQuotes(before, after);
  const choices = (side: "old" | "new") => deal.quotes.map((q, i) =>
    <option key={q.id} value={i} disabled={side === "old" ? i >= b : i <= a}>V{q.revision} · {businessDay(q.createdAt)}</option>);
  const close = () => open(null);
  return <Dialog title="对比报价版本" close={close} wide>
    <div className="op-dialog-body op-compare">
      <h3>{deal.title}</h3>
      <div className="op-compare-grid">
        <select className="op-select" aria-label="较早的报价" value={a} onChange={(e) => setA(Number(e.target.value))}>{choices("old")}</select>
        <ArrowRight size={17}/>
        <select className="op-select" aria-label="较新的报价" value={b} onChange={(e) => setB(Number(e.target.value))}>{choices("new")}</select>
      </div>
      <div className="op-compare-total">
        <div className="op-compare-grid"><b>{money(before.amount, true)}</b><ArrowRight size={16}/><b>{money(after.amount, true)}</b></div>
        <p>总价变化　<strong>{changeAmount(delta)}</strong></p>
      </div>
      {changed.length ? <section>
        <h4>明细变化 · {changed.length} 项</h4>
        {changed.map((row, i) => <div key={i} className="op-compare-row">
          <div><span>{!row.before ? "新增" : !row.after ? "移除" : "调整"}</span><b>{changeAmount(row.difference)}</b></div>
          <div className="op-compare-grid"><LineSummary line={row.before}/><ArrowRight size={14}/><LineSummary line={row.after}/></div>
        </div>)}
      </section> : <p className="op-hint">两个版本的服务明细相同。</p>}
      {fields.map((row) => <section key={row.label}><h4>{row.label}</h4>
        <div className="op-compare-grid"><p>{row.before || "未填写"}</p><ArrowRight size={14}/><p>{row.after || "未填写"}</p></div></section>)}
    </div>
    <div className="op-dialog-foot"><button className="op-btn" onClick={close}>返回业务</button>
      <button className="op-btn primary" onClick={() => open({ kind: "quoteSheet", quote: after })}><Files size={15}/>查看 V{after.revision} 原件</button>
    </div>
  </Dialog>;
}

type Apply = (lines: Line[], append: boolean) => void;
function QuoteSource({ id, length, onChoose }: { id: string; length: number; onChoose: Apply }) {
  const { item, fallback } = useDetail(id);
  if (!item) return fallback;
  return <SourcePreview quotes={item.deal.quotes} length={length} onChoose={onChoose}/>;
}
function SourcePreview({ quotes, length, onChoose }: { quotes: Quote[]; length: number; onChoose: Apply }) {
  const [index, setIndex] = useState(quotes.length - 1);
  const q = quotes[index];
  if (!q) return <Empty title="这笔业务尚未报价"/>;
  return <>
    {quotes.length > 1 && <label>来源版本<select value={index} onChange={(e) => setIndex(Number(e.target.value))}>
      {quotes.map((v, i) => <option key={v.id} value={i}>V{v.revision} · {businessDay(v.createdAt)} · {money(v.amount)}</option>)}</select></label>}
    <div className="op-source-items">
      {q.lines.map((line, i) => <div key={i}><b>{line.name}</b><span>{line.quantity} × {money(line.unit, true)}</span></div>)}
      <div>合计 <b>{money(q.amount, true)}</b></div>
    </div>
    <p>只带入服务名称、数量和单价。请检查名称中是否有原客户信息。</p>
    <div className="op-actions">
      <button type="button" className="op-btn small" onClick={() => onChoose(q.lines, false)}>替换当前明细</button>
      <button type="button" className="op-btn small" disabled={length + q.lines.length > 24} onClick={() => onChoose(q.lines, true)}>追加到末尾</button>
      {length + q.lines.length > 24 && <small>最多 24 项</small>}
    </div>
  </>;
}
export function ReuseLines({ deal, length, apply }: { deal: Deal; length: number; apply: Apply }) {
  const { book, clients } = useDesk();
  const el = useRef<HTMLDetailsElement>(null);
  const [source, setSource] = useState("");
  const options = book.deals.filter((d) => d.revision && (d.id !== deal.id || d.revision > 1));
  if (!options.length) return null;
  return <details ref={el} className="op-reuse op-inline-draft">
    <summary><CopyPlus size={15}/>从历史报价带入明细</summary>
    <label>来源业务<select value={source} onChange={(e) => setSource(e.target.value)}>
      <option value="">选择一笔已有报价的业务</option>
      {options.map((d) => <option key={d.id} value={d.id}>{d.title} · {clients.get(d.clientId)?.name}</option>)}
    </select></label>
    {source && <QuoteSource key={source} id={source} length={length} onChoose={(lines, append) => {
      apply(lines, append);
      setSource("");
      if (el.current) el.current.open = false;
    }}/>}
  </details>;
}
