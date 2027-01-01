"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, ChevronLeft, ChevronRight, CircleDashed, Copy, Search, X, type LucideIcon } from "lucide-react";
import { stages, type Client, type Stage } from "@/modules/operations/model";
import { PAGE_SIZE, isClosed, type DealSummary } from "@/modules/operations/report";
import { clientKey, relativeDay } from "@/modules/operations/values";
import { Nav, useDesk } from "./context";
import type { Destination } from "./navigation";

export function Header({ title, subtitle, children, back }: { title: string; subtitle?: ReactNode; children?: ReactNode; back?: { to: Destination; label: string } }) {
  return <>
    {back && <Nav to={back.to} className="op-back"><ArrowLeft size={15}/>{back.label}</Nav>}
    <div className="op-header"><div><h1>{title}</h1>{subtitle && <div className="op-subtitle">{subtitle}</div>}</div>
      {children && <div className="op-actions">{children}</div>}
    </div>
  </>;
}
export function SectionHead({ title, children, count }: { title: string; children?: ReactNode; count?: number }) {
  return <div className="op-section-head"><h2>{title}{typeof count === "number" && <span>{count}</span>}</h2>{children}</div>;
}
export function Empty({ title, children, icon: Icon = CircleDashed }: { title: string; children?: ReactNode; icon?: LucideIcon }) {
  return <div className="op-empty"><Icon size={26} strokeWidth={1.6}/><p>{title}</p>{children}</div>;
}
export function Segments<T extends string>({ selected, items, change, label }: {
  selected: string; items: readonly (readonly [T, string, number?])[]; change: (value: T) => void; label: string;
}) {
  return <div className="op-segments" role="group" aria-label={label}>
    {items.map(([value, title, n]) => <button key={value} aria-pressed={value === selected} onClick={() => change(value)}>{title}{typeof n === "number" && <span>{n}</span>}</button>)}
  </div>;
}
export function SearchField({ query, onChange, label }: { query: string; onChange: (v: string) => void; label: string }) {
  return <div className="op-search"><Search size={16}/><input type="search" aria-label={label} placeholder={label} maxLength={100} value={query} onChange={(e) => onChange(e.currentTarget.value)}/></div>;
}

export function Pagination({ total, current, onChange, size = PAGE_SIZE }: { total: number; current: number; onChange: (v: number) => void; size?: number }) {
  if (total <= size) return null;
  const last = Math.ceil(total / size);
  return <nav aria-label="分页" className="op-pagination"><span>共 {total} 条</span>
    <button className="op-icon" disabled={current === 1} onClick={() => onChange(current - 1)} aria-label="上一页"><ChevronLeft size={16}/></button>
    {current} / {last}<button className="op-icon" disabled={current === last} onClick={() => onChange(current + 1)} aria-label="下一页"><ChevronRight size={16}/></button>
  </nav>;
}

export function Avatar({ name, large }: { name: string; large?: boolean }) {
  const index = Array.from(name).reduce((n, c) => n + c.charCodeAt(0), 0) % 6;
  return <span aria-hidden="true" className={"op-avatar tone-" + index + (large ? " large" : "")}>{Array.from(name)[0]}</span>;
}
export function Customer({ client, sub }: { client: Client; sub?: ReactNode }) {
  return <div className="op-person"><Avatar name={client.name}/><div><strong>{client.name}</strong>{sub && <small>{sub}</small>}</div></div>;
}
const tones: Record<Stage, string> = { lead: "sky", quoted: "gold", active: "sky", review: "gold", accepted: "green", lost: "gray" };
export function StagePill({ deal }: { deal: DealSummary }) {
  const { book } = useDesk();
  const expired = deal.stage === "quoted" && deal.validUntil && deal.validUntil < book.today;
  return <span className={"op-stage " + (expired ? "red" : tones[deal.stage])}>{expired ? "报价过期" : isClosed(deal) ? "已结清" : stages[deal.stage]}</span>;
}
export function Due({ date, today }: { date: string; today: string }) {
  return <time className={"op-due " + (date < today ? "late" : date === today ? "today" : "")} dateTime={date} title={date}>{relativeDay(date, today)}</time>;
}
export function Progress({ value }: { value: { done: number; total: number } }) {
  return <div className="op-progress"><progress value={value.done} max={value.total || 1} aria-label="已完成里程碑"/><span>{value.done}/{value.total}</span></div>;
}
export function More({ to, children = "查看全部" }: { to: Destination; children?: ReactNode }) {
  return <Nav to={to} className="op-more">{children}<ArrowRight size={14}/></Nav>;
}

export function Dialog({ title, children, close, wide, busy = false, sheet = false }: {
  title: string; children: ReactNode; close: () => void; wide?: boolean; busy?: boolean; sheet?: boolean;
}) {
  const el = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = el.current!;
    const before = document.activeElement;
    dialog.showModal();
    const focus = dialog.querySelector<HTMLElement>("[data-autofocus]");
    focus?.focus({ preventScroll: true });
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      dialog.close();
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  return <dialog className={"op-dialog" + (wide ? " wide" : "") + (sheet ? " sheet" : "")} ref={el}
    aria-label={title} onCancel={(e) => { e.preventDefault(); if (!busy) close(); }}
    onClick={(e) => {
      if (busy || e.target !== el.current) return;
      const box = el.current!.getBoundingClientRect();
      if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) close();
    }}>
    <div className="op-dialog-title"><h2>{title}</h2><button type="button" className="op-icon" disabled={busy} onClick={close} aria-label="关闭"><X size={19}/></button></div>
    {children}
  </dialog>;
}
export function CopyButton({ text, label = "复制" }: { text: string; label?: string }) {
  const [status, setStatus] = useState("");
  useEffect(() => { if (!status) return; const timer = setTimeout(() => setStatus(""), 2500); return () => clearTimeout(timer); }, [status]);
  return <button className="op-btn" type="button" aria-label={status || label} onClick={async () => {
    try { await navigator.clipboard.writeText(text); setStatus("已复制"); }
    catch { setStatus("请手动选中复制"); }
  }}>{status === "已复制" ? <Check size={16}/> : <Copy size={16}/>}<span role="status">{status || label}</span></button>;
}

export function Finder({ close }: { close: () => void }) {
  const { book, clients, go } = useDesk();
  const id = useId();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const q = clientKey(query);
  const hits = [
    ...book.deals.filter((d) => clientKey(d.title + " " + clients.get(d.clientId)?.name).includes(q)).map((d) =>
      ({ id: d.id, to: { view: "deal", id: d.id } as const, title: d.title, detail: clients.get(d.clientId)?.name, type: stages[d.stage] })),
    ...book.clients.filter((c) => clientKey([c.name, c.contact, c.channel].join(" ")).includes(q)).map((c) =>
      ({ id: c.id, to: { view: "client", id: c.id } as const, title: c.name, detail: c.contact, type: "客户" })),
  ];
  const rank = (title: string) => {
    const value = clientKey(title);
    return value === q ? 0 : value.startsWith(q) ? 1 : value.includes(q) ? 2 : 3;
  };
  if (q) hits.sort((a, b) => rank(a.title) - rank(b.title));
  const visible = q ? hits.slice(0, 20) :
    [...hits.filter((h) => h.to.view === "deal").slice(0, 7), ...hits.filter((h) => h.to.view === "client").slice(0, 5)];
  const selected = visible[index];
  return <Dialog title="搜索客户与业务" close={close}>
    <div className="op-dialog-body op-finder">
      <div className="op-search"><Search size={17}/><input data-autofocus type="search" placeholder="客户、联系人、业务名称" aria-label="搜索关键词" maxLength={100} value={query}
        aria-activedescendant={selected && id + "-" + index} aria-controls={id} aria-autocomplete="list"
        onChange={(e) => { setQuery(e.target.value); setIndex(0); document.getElementById(id)?.scrollTo(0, 0); }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Escape") { e.preventDefault(); close(); return; }
          if (!visible.length) return;
          if (e.key === "Enter" && selected) { e.preventDefault(); go(selected.to); return; }
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          const next = (index + (e.key === "ArrowDown" ? 1 : -1) + visible.length) % visible.length;
          setIndex(next);
          document.getElementById(id + "-" + next)?.scrollIntoView({ block: "nearest" });
        }}/></div>
      <div className="op-find-label" aria-live="polite"><span>{q ? "找到 " + hits.length + " 条" + (hits.length > visible.length ? "，显示前 " + visible.length + " 条" : "") : "最近的业务和客户"}</span>
        <span>↑ ↓ 选择　Enter 打开</span>
      </div>
      <div className="op-find-options" id={id} role="listbox" aria-label="搜索结果">
        {visible.map((hit, i) => <button type="button" role="option" aria-selected={index === i} id={id + "-" + i} tabIndex={-1}
          className="op-find-result" key={hit.to.view + hit.id} onClick={() => go(hit.to)}>
          <Avatar name={hit.title}/><div><strong>{hit.title}</strong><small>{hit.detail}</small></div><span>{hit.type}</span><ArrowUpRight size={15}/>
        </button>)}
      </div>
      {!visible.length && <Empty title="没有匹配的客户或业务"/>}
    </div>
  </Dialog>;
}
