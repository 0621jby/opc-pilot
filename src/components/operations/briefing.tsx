"use client";

import { ArrowRight, ArrowUpRight, ChevronLeft, ChevronRight, FileText, Printer } from "lucide-react";
import { monthlyReview } from "@/modules/operations/review";
import { money } from "@/modules/operations/values";
import { Avatar, CopyButton, Empty, Header, More, SectionHead } from "./common";
import { Nav, useDesk } from "./context";
import { ActionList } from "./lists";

function comparison(current: number, previous?: number) {
  if (previous === undefined) return "无上月数据";
  const delta = current - previous;
  if (!delta) return "与上月持平";
  return "较上月" + (delta > 0 ? "增加 " : "减少 ") + money(Math.abs(delta));
}
function caption(month: string) {
  return month.slice(0, 4) + " 年 " + Number(month.slice(-2)) + " 月";
}

export function Briefing() {
  const { book, queue, location, go, open, sample, clients } = useDesk();
  const review = monthlyReview(book, queue, location.id);
  const { month, current, previous, net, contracts, signed, accepted, accounts, m, actions, periods, pending, pendingAmount } = review;
  const report = (sample ? "示例数据 · " : "") + review.text;
  const months = book.months;
  const next = months[months.indexOf(current) + 1];
  const changeMonth = (id: string) => go({ view: "report", id });
  const cash = [
    { label: "实收", value: current.receipt, old: previous?.receipt, flow: "receipt" },
    { label: "支出", value: current.cost, old: previous?.cost, flow: "cost" },
    { label: "净流入", value: net, old: previous && previous.receipt - previous.cost, flow: undefined },
  ] as const;
  return <>
    <Header back={{ to: { view: "home" }, label: "工作台" }} title="经营简报" subtitle={(sample ? "示例数据 · " : "") + "人民币 · 收支按实际发生日统计"}>
      <CopyButton label="复制简报" text={report}/>
      <button className="op-btn primary" onClick={() => window.print()}><Printer size={16}/>打印简报</button>
    </Header>
    <section className="op-card op-monthly">
      <SectionHead title={caption(month)}>
        <div className="op-actions op-month-picker">
          <button className="op-icon" aria-label="上月简报" disabled={!previous} onClick={() => previous && changeMonth(previous.month)}><ChevronLeft size={17}/></button>
          <select className="op-select" aria-label="简报月份" value={month} onChange={(e) => changeMonth(e.target.value)}>
            {months.slice().reverse().map((m, i) => <option key={m.month} value={m.month}>{i === 0 ? "本月" : m.month}</option>)}
          </select>
          <button className="op-icon" aria-label="下月简报" disabled={!next} onClick={() => next && changeMonth(next.month)}><ChevronRight size={17}/></button>
        </div>
      </SectionHead>
      <div className="op-monthly-grid">
        {cash.map(({ label, value, old, flow }) =>
          <Nav key={label} to={{ view: "money", tab: "entries", id: month, flow }} label={"查看" + month + label + "流水"}>
            <span>{label}<ArrowUpRight size={15}/></span>
            <b className={value < 0 ? "negative" : ""}>{money(value)}</b>
            <small>{comparison(value, old)}</small>
          </Nav>)}
        <div><span>新签合同</span><b>{money(contracts)}</b><small>签单 {signed.length} 项 · 验收 {accepted.length} 项</small></div>
      </div>
    </section>
    <div className="op-asof"><h2>当前经营情况</h2><span>截至 {book.today} · 以下余额和进度不随月份切换</span></div>
    <div className="op-review-grid">
      <section className="op-card op-aging">
        <SectionHead title="待收账龄"><More to={{ view: "money" }}>待收明细</More></SectionHead>
        <div className="op-aging-total">
          <b>{money(m.remaining)}</b><span>其中逾期 <strong className={m.overdue ? "negative" : ""}>{money(m.overdue)}</strong></span>
        </div>
        <div className="op-aging-bar" aria-hidden="true">{periods.map((b) =>
          <i key={b.key} className={b.key} style={{ flexGrow: b.amount }}/>)}</div>
        <div className="op-aging-breakdown">
          {periods.map((b) => <Nav key={b.key} to={{ view: "money", range: b.key }}>
            <span><i className={b.key}/>{b.title}</span><small>{b.count} 期</small><b>{money(b.amount)}</b><ArrowUpRight size={14}/>
          </Nav>)}
        </div>
      </section>
      <section className="op-card op-accounts">
        <SectionHead title="待收客户" count={accounts.length}><span>逾期金额优先 · 前 5 位</span></SectionHead>
        {accounts.length ? accounts.slice(0, 5).map((a) => <div className="op-account-row" key={a.id}>
          <Nav to={{ view: "money", customer: a.id }} className="op-person">
            <Avatar name={a.name}/><div><strong>{a.name}</strong><small>{a.count} 期{a.late > 0 && " · 逾期 " + money(a.late)}</small></div>
          </Nav>
          <b>{money(a.due)}</b>
          <button type="button" className="op-do" aria-label={"对账 · " + a.name} onClick={() => open({ kind: "statement", clientId: a.id })}>
            <FileText size={13}/>对账
          </button>
        </div>) : <Empty title="暂无未结清的客户款项"/>}
      </section>
    </div>
    <div className="op-live-stats">
      <Nav className="op-card" to={{ view: "sales" }}><b>在跟商机 {m.open} 个<ArrowRight size={15}/></b>预计金额 {money(m.forecast)}</Nav>
      <Nav className="op-card" to={{ view: "delivery" }}><b>交付中 {m.active} 项<ArrowRight size={15}/></b>其中 {m.reviews} 项待验收</Nav>
      <Nav className="op-card" to={{ view: "delivery", stage: "due" }}><b>验收未结 {pending.length} 项<ArrowRight size={15}/></b>待收 {money(pendingAmount)}</Nav>
      <Nav className="op-card" to={{ view: "money", range: "week" }}><b>7 天内到期<ArrowRight size={15}/></b>待收 {money(m.week)}</Nav>
    </div>
    <section className="op-card op-review-actions">
      <SectionHead title="逾期及未来 7 天" count={actions.length}><More to={{ view: "agenda", range: "upcoming" }}>安排待办</More></SectionHead>
      <ActionList items={actions.slice(0, 6)}/>
      {actions.length > 6 && <Nav to={{ view: "agenda", range: "upcoming" }} className="op-more">另有 {actions.length - 6} 项 <ArrowRight size={14}/></Nav>}
    </section>
    <div className="op-print-actions">
      <h2>逾期及未来 7 天 · {actions.length} 项</h2>
      {actions.map((a) => <p key={a.key}>{a.date}　{clients.get(a.deal.clientId)?.name} · {a.deal.title} · {a.title} {a.amount && money(a.amount)}</p>)}
    </div>
  </>;
}
