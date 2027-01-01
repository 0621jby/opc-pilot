"use client";

import { useMemo, useState } from "react";
import { useListState, validPage } from "./list-state";
import { CalendarDownload } from "./calendar-download";
import { ArrowUpRight, BriefcaseBusiness, CalendarCheck, CheckCircle2, ChevronLeft, ChevronRight, CircleDollarSign, Clock3, FileText, Flag, History, ListChecks, MessageSquareText, Pencil, Plus, UsersRound, type LucideIcon } from "lucide-react";
import { businessDay, money, monthAt, offset, stamp } from "@/modules/operations/values";
import type { Client } from "@/modules/operations/model";
import { isClosed, isDelivering, isOpen, taskNames, type ActionItem, type DealSummary, type TaskKind } from "@/modules/operations/report";
import { Avatar, Customer, Due, Empty, Header, Pagination, Progress, SearchField, SectionHead, Segments, StagePill } from "./common";
import { Nav, useDesk, useHistory, type QuickIntent } from "./context";

const actionIcons: Record<TaskKind, LucideIcon> = {
  follow: MessageSquareText, expiry: FileText, milestone: Flag, delivery: ListChecks, review: CalendarCheck, receipt: CircleDollarSign,
};
const actionTones: Record<TaskKind, string> = { follow: "violet", expiry: "gold", milestone: "sky", delivery: "sky", review: "gold", receipt: "green" };
const match = (q: string, ...fields: (string | undefined)[]) => fields.join(" ").toLowerCase().includes(q.trim().toLowerCase());
const size = 15;

const intentFor: Record<TaskKind, [QuickIntent, string]> = {
  receipt: ["collection", "跟进"], milestone: ["finish", "完成"], delivery: ["submit", "提交"],
  review: ["accept", "验收"], follow: ["follow", "跟进"], expiry: ["quote", "更新"],
};
export function ActionList({ items, compact }: { items: ActionItem[]; compact?: boolean }) {
  const { clients, book, open } = useDesk();
  if (!items.length) return <Empty title="没有待处理的事项" icon={CheckCircle2}/>;
  return <div className={"op-action-list" + (compact ? " compact" : "")}>
    {items.map((a) => {
      const Icon = actionIcons[a.kind];
      const customer = clients.get(a.deal.clientId)!;
      const [intent, label] = intentFor[a.kind];
      const term = a.kind === "receipt" ? a.deal.installments.find((t) => t.id === a.id) : null;
      const quick = (action: QuickIntent) => open({ kind: "quick", intent: action, dealId: a.deal.id, version: a.deal.version, targetId: a.id });
      return <div key={a.key} className="op-action-row">
        <Nav to={{ view: "deal", id: a.deal.id, tab: a.kind === "receipt" ? "finance" : undefined }} className="op-action-item">
        <i className={"op-symbol " + actionTones[a.kind]}><Icon size={17}/></i>
        <div className="op-cell"><strong>{term ? term.followUpOn ? "跟进" : "收取" : ""}{a.title} {a.amount && <span className="op-action-amount">{money(a.amount)}</span>}</strong>
          <small>{customer.name} · {a.deal.title}</small></div>
        {!compact && <span className="op-hide-small">{taskNames[a.kind]}</span>}
        <Due date={a.date} today={book.today}/>
        </Nav>
        <div className="op-agenda-actions">
          {!compact && term && <button className="op-btn small" onClick={() => quick("receipt")} aria-label={"登记收款 · " + customer.name + " · " + a.title}>入账</button>}
          <button className="op-do" aria-label={label + " · " + customer.name + " · " + a.title} onClick={() => quick(intent)}>{label}</button>
        </div>
      </div>;
    })}
  </div>;
}
function Calendar({ selected, onSelect, queue }: { selected: string; onSelect: (s: string) => void; queue: ActionItem[] }) {
  const { book } = useDesk();
  const [month, setMonth] = useState((selected || book.today).slice(0, 7));
  const first = month + "-01";
  const start = offset(first, -((new Date(first).getUTCDay() + 6) % 7));
  const counts = new Map<string, number>();
  for (const a of queue) counts.set(a.date, (counts.get(a.date) ?? 0) + 1);
  return <section className="op-card op-calendar">
    <div className="op-calendar-head">
      <button className="op-icon" aria-label="上个月" onClick={() => setMonth(monthAt(first, -1))}><ChevronLeft size={17}/></button>
      <strong>{month.slice(0, 4)} 年 {Number(month.slice(-2))} 月</strong>
      <button className="op-icon" aria-label="下个月" onClick={() => setMonth(monthAt(first, 1))}><ChevronRight size={17}/></button>
    </div>
    <div className="op-month">
      {Array.from("一二三四五六日").map((d) => <span key={d}>{d}</span>)}
      {Array.from({ length: 42 }, (_, i) => {
        const day = offset(start, i), n = counts.get(day);
        return <button type="button" key={day} className={(day.startsWith(month) ? "" : "faded ") + (day === book.today ? "now" : "")}
          aria-pressed={day === selected} aria-label={day + "，" + (n ?? 0) + " 项待办"} onClick={() => onSelect(day)}>
          {Number(day.slice(-2))}{!!n && <i className={day < book.today ? "late" : ""}/>}
        </button>;
      })}
    </div>
    <button className="op-link" onClick={() => { setMonth(book.today.slice(0, 7)); onSelect(book.today); }}>回到今天</button>
  </section>;
}
const groupsOfTasks = {
  all: "全部类型", leads: "商机与报价", delivery: "交付与验收", receipt: "收款",
};
const agendaRanges = [["all", "全部"], ["late", "已逾期"], ["today", "今天"], ["week", "近 7 天"]] as const;
export function Agenda() {
  const { book, queue, clients } = useDesk();
  const { params, update, page: requested, setPage } = useListState();
  const range = params.get("range") ?? "";
  const filter = range === "upcoming" || agendaRanges.some(([key]) => key === range) ? range : "all";
  const input = params.get("day") ?? "";
  const day = /^(?:19|20|21|22)\d\d-(0[1-9]|1[012])-(0[1-9]|[12]\d|3[01])$/.test(input) && offset(input, 0) === input ? input : "";
  const kind = params.get("kind") ?? "";
  const group = Object.hasOwn(groupsOfTasks, kind) ? kind : "all";
  const account = params.get("customer") ?? "";
  const customer = clients.has(account) ? account : "";
  const filtered = queue.filter((a) => (!customer || a.deal.clientId === customer) && (group === "all" ||
    (group === "leads" && ["follow", "expiry"].includes(a.kind)) ||
    (group === "delivery" && ["milestone", "delivery", "review"].includes(a.kind)) ||
    (group === "receipt" && a.kind === "receipt")));
  const today = filtered.filter((a) => a.date === book.today);
  const late = filtered.filter((a) => a.date < book.today);
  const end = offset(book.today, 7);
  const rows = day ? filtered.filter((a) => a.date === day) : filter === "late" ? late :
    filter === "today" ? today : filter === "week" ? filtered.filter((a) => a.date >= book.today && a.date < end) :
    filter === "upcoming" ? filtered.filter((a) => a.date < end) : filtered;
  const page = validPage(requested, rows.length, size);
  const list = rows.slice((page - 1) * size, page * size);
  const groups = Map.groupBy(list, (a) => a.date);
  return <>
    <Header title="待办日程" subtitle={today.length + " 项今天到期，" + late.length + " 项已逾期"}>
      <CalendarDownload items={rows}/>
    </Header>
    <div className="op-controls">
      <Segments label="日期筛选" items={agendaRanges}
        selected={day ? "" : filter} change={(v) => update({ range: v === "all" ? "" : v, day: "" })}/>
      <div className="op-actions">
        <select className="op-select" aria-label="待办类型" value={group} onChange={(e) => update({ kind: e.target.value === "all" ? "" : e.target.value })}>
          {Object.entries(groupsOfTasks).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select>
        <select className="op-select" aria-label="待办客户" value={customer} onChange={(e) => update({ customer: e.target.value })}>
          <option value="">全部客户</option>{book.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
    </div>
    <div className="op-agenda-grid">
      <section className="op-card">
        <SectionHead title={day || (filter === "upcoming" ? "逾期及未来 7 天" : "待处理")} count={rows.length}>
          {(day || customer || group !== "all" || filter !== "all") &&
            <button className="op-link" onClick={() => update({ day: "", range: "", customer: "", kind: "" })}>清除筛选</button>}
        </SectionHead>
        {list.length ? Array.from(groups, ([date, items]) => <div key={date}>
          {!day && <div className="op-group-label">{date === book.today ? "今天" : date} · {items.length}</div>}
          <ActionList items={items}/>
        </div>) : <Empty title="这段时间没有待办" icon={CalendarCheck}/>}
        <Pagination total={rows.length} current={page} size={size} onChange={setPage}/>
      </section>
      <Calendar key={day} queue={filtered} selected={day} onSelect={(day) => update({ day, range: "" })}/>
    </div>
  </>;
}

function NewDeal({ clientId }: { clientId?: string }) {
  const { open } = useDesk();
  return <button className="op-btn primary" onClick={() => open({ kind: "newDeal", clientId })}><Plus size={17}/>新建商机</button>;
}
export function DeliveryRows({ deals }: { deals: DealSummary[] }) {
  const { clients, book } = useDesk();
  return <div className="op-table op-delivery-table">
    <div className="op-table-head"><span>项目 / 客户</span><span>阶段</span><span>里程碑</span><span>计划交付</span><span className="op-right">待收金额</span><span/></div>
    {deals.map((deal) => {
      const client = clients.get(deal.clientId)!;
      return <Nav className="op-table-row" to={{ view: "deal", id: deal.id }} key={deal.id}>
        <div className="op-person"><Avatar name={client.name}/><div><strong>{deal.title}</strong><small>{client.name}</small></div></div>
        <StagePill deal={deal}/><Progress value={deal.progress}/>
        <time title={deal.deliverOn!} className={deal.stage === "active" && deal.deliverOn! < book.today ? "negative" : ""}>{deal.deliverOn}</time>
        <b className="op-right">{money(deal.remaining)}</b><ArrowUpRight size={15}/>
      </Nav>;
    })}
  </div>;
}

function LeadRows({ deals }: { deals: DealSummary[] }) {
  const { clients, book } = useDesk();
  return <div className="op-table op-lead-table">
    <div className="op-table-head"><span>商机 / 客户</span><span>阶段</span><span>下次跟进</span><span>报价有效期</span><span className="op-right">预计金额</span><span/></div>
    {deals.map((d) => {
      const client = clients.get(d.clientId)!;
      return <Nav to={{ view: "deal", id: d.id }} className="op-table-row" key={d.id}>
        <div className="op-person"><Avatar name={client.name}/><div><strong>{d.title}</strong><small>{client.name}</small></div></div>
        <StagePill deal={d}/>
        {d.nextOn ? <Due date={d.nextOn} today={book.today}/> : <span>—</span>}
        <span>{d.validUntil ?? "—"}</span>
        <b className="op-right">{d.amount ? money(d.amount) : "待定"}</b><ArrowUpRight size={15}/>
      </Nav>;
    })}
  </div>;
}

function BusinessList({ signed }: { signed: boolean }) {
  const { book, clients } = useDesk();
  const { params, page: requested, update, setPage } = useListState();
  const [search, setSearch] = useState("");
  const all = book.deals.filter((d) => !!d.signedOn === signed && match(search, d.title, clients.get(d.clientId)?.name));
  const selected = (d: DealSummary, v: string) => v === "open" ? signed ? isDelivering(d) : isOpen(d) :
    v === "settled" ? isClosed(d) : v === "due" ? d.stage === "accepted" && d.remaining > 0 : d.stage === v;
  const filters = signed ? [["open", "进行中"], ["review", "待验收"], ["due", "验收未结"], ["settled", "已结清"]] :
    [["open", "在跟"], ["lead", "未报价"], ["quoted", "已报价"], ["lost", "已关闭"]];
  const stage = params.get("stage") ?? "";
  const filter = filters.some(([v]) => v === stage) ? stage : "open";
  const rows = all.filter((d) => selected(d, filter));
  const page = validPage(requested, rows.length, size);
  const visible = rows.slice((page - 1) * size, page * size);
  const sum = rows.reduce((n, d) => n + d.amount, 0);
  return <>
    <Header title={signed ? "项目交付" : "商机报价"} subtitle={rows.length + (signed ? " 个项目 · 签单总额 " : " 个商机 · 预计金额 ") + money(sum)}><NewDeal/></Header>
    <div className="op-controls">
      <Segments label="业务阶段" items={filters.map(([v, label]) => [v, label, all.filter((d) => selected(d, v)).length] as const)}
        selected={filter} change={(v) => update({ stage: v === "open" ? "" : v })}/>
      <SearchField label="搜索业务或客户" query={search} onChange={(v) => { setSearch(v); setPage(1); }}/>
    </div>
    <section className="op-card">
      {visible.length ? signed ? <DeliveryRows deals={visible}/> : <LeadRows deals={visible}/> :
        <Empty icon={BriefcaseBusiness} title={search ? "没有匹配的业务" : signed && !all.length ? "商机签单后，交付项目将出现在这里" : "此阶段暂无记录"}>
          {signed && !all.length && <Nav to={{ view: "sales" }} className="op-link">查看商机 <ArrowUpRight size={14}/></Nav>}
        </Empty>}
      <Pagination total={rows.length} current={page} onChange={setPage} size={size}/>
    </section>
  </>;
}
export function Delivery() { return <BusinessList signed/>; }
export function Pipeline() { return <BusinessList signed={false}/>; }

function totals(rows: DealSummary[]) {
  return {
    open: rows.filter(isOpen).length, active: rows.filter(isDelivering).length, paid: rows.reduce((n, r) => n + r.paid, 0),
    due: rows.reduce((n, r) => n + r.remaining, 0),
  };
}
export function Clients() {
  const { book, open } = useDesk();
  const [query, setQuery] = useState("");
  const { page: requested, setPage } = useListState();
  const customers = book.clients.filter((c) => match(query, c.name, c.contact, c.channel));
  const page = validPage(requested, customers.length, size);
  const groups = useMemo(() => Map.groupBy(book.deals, (d) => d.clientId), [book.deals]);
  return <>
    <Header title="客户管理" subtitle={"共 " + customers.length + " 位客户"}>
      <button className="op-btn primary" onClick={() => open({ kind: "newClient" })}><Plus size={17}/>新增客户</button>
    </Header>
    <div className="op-controls"><SearchField label="客户、联系人或联系方式" query={query} onChange={(s) => { setQuery(s); setPage(1); }}/></div>
    <section className="op-card">
      {customers.length ? <div className="op-table op-client-table">
        <div className="op-table-head"><span>客户 / 联系人</span><span>联系方式</span><span>在跟商机</span><span>交付中</span><span className="op-right">累计实收</span><span className="op-right">待收款</span><span/></div>
        {customers.slice((page - 1) * size, page * size).map((client) => {
          const m = totals(groups.get(client.id) ?? []);
          return <Nav className="op-table-row" to={{ view: "client", id: client.id }} key={client.id}>
            <Customer client={client} sub={client.contact || "未填联系人"}/><span>{client.channel || "—"}</span>
            <span>{m.open}</span><span>{m.active}</span><b className="op-right">{money(m.paid)}</b>
            <b className="op-right">{money(m.due)}</b><ArrowUpRight size={15}/>
          </Nav>;
        })}
      </div> : <Empty icon={UsersRound} title={query ? "没有匹配的客户" : "暂无客户"}/>}
      <Pagination total={customers.length} current={page} onChange={setPage} size={size}/>
    </section>
  </>;
}
function ClientDetails({ client }: { client: Client }) {
  const { open, book } = useDesk();
  const related = book.deals.filter((d) => d.clientId === client.id);
  const signed = related.filter((d) => d.signedOn), unsold = related.filter((d) => !d.signedOn);
  const info = totals(related);
  return <>
    <Header back={{ to: { view: "clients" }, label: "客户管理" }} title={client.name} subtitle={[client.contact, client.channel].filter(Boolean).join(" · ")}>
      {!!signed.length && <button className="op-btn" onClick={() => open({ kind: "statement", clientId: client.id })}><FileText size={15}/>客户对账单</button>}
      <button className="op-btn" onClick={() => open({ kind: "editClient", client })}><Pencil size={15}/>编辑资料</button><NewDeal clientId={client.id}/>
    </Header>
    <section className="op-card op-summary">
      <div><small>在跟商机</small><strong>{info.open}</strong></div>
      <div><small>交付中</small><strong>{info.active}</strong></div>
      <div><small>累计实收</small><strong>{money(info.paid)}</strong></div>
      <div><small>待收款</small><strong>{money(info.due)}</strong></div>
      {client.notes && <p>{client.notes}</p>}
    </section>
    {!!unsold.length && <section className="op-card"><SectionHead title="商机报价"/><LeadRows deals={unsold}/></section>}
    {!!signed.length && <section className="op-card"><SectionHead title="交付项目"/><DeliveryRows deals={signed}/></section>}
    <section className="op-card"><SectionHead title="往来记录"/><ActivityLog clientId={client.id}/></section>
  </>;
}
export function ClientPage() {
  const { clients, location } = useDesk();
  const c = clients.get(location.id ?? "");
  return c ? <ClientDetails client={c}/> : <Empty title="未找到该客户"><Nav to={{ view: "clients" }} className="op-link">返回客户管理</Nav></Empty>;
}

export function ActivityLog({ dealId, clientId }: { dealId?: string; clientId?: string }) {
  const { clients, deals } = useDesk();
  const [page, setPage] = useState(1);
  const { item, fallback } = useHistory({ dealId, clientId, page });
  if (!item) return fallback;
  return item.rows.length ? <>
    <ol className="op-history">{item.rows.map((e) => {
      const client = clients.get(e.clientId);
      const deal = e.dealId && deals.get(e.dealId);
      return <li key={e.id}>
        <div className="op-history-when"><Clock3 size={13}/><time dateTime={e.createdAt} title={e.createdAt}>{businessDay(e.createdAt).slice(0, 4)}年{stamp(e.createdAt)}</time></div>
        <div>
          {!dealId && <Nav className="op-link" to={e.dealId ? { view: "deal", id: e.dealId } : { view: "client", id: e.clientId }}>
            {deal ? deal.title : client?.name}{deal && !clientId ? " · " + client?.name : ""}<ArrowUpRight size={13}/>
          </Nav>}
          <strong>{e.summary}</strong>{e.note && <p>{e.note}</p>}
        </div>
      </li>;
    })}</ol>
    <Pagination total={item.total} current={page} onChange={setPage}/>
  </> : <Empty title="暂无记录" icon={History}/>;
}

export function Journal() {
  const { book } = useDesk();
  const [customer, setCustomer] = useState("");
  return <>
    <Header title="操作记录">
      <select className="op-select" aria-label="按客户筛选" value={customer} onChange={(e) => setCustomer(e.target.value)}>
        <option value="">全部客户</option>{book.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
    </Header>
    <section className="op-card"><ActivityLog key={customer} clientId={customer || undefined}/></section>
  </>;
}
