"use client";

import { Link } from "@/components/operations/platform";
import { ArrowRight, ArrowUpRight, CalendarDays, CircleDollarSign, ClipboardCheck, FileText, Folders, PackageCheck, Plus, Sparkles, UserRoundCheck, Wallet, type LucideIcon } from "lucide-react";
import { metrics, isDelivering } from "@/modules/operations/report";
import { money, shortDay } from "@/modules/operations/values";
import { Nav, useDesk } from "./context";
import { Header, More, Progress, SectionHead } from "./common";
import { CashChart } from "./cash-chart";
import { ActionList, DeliveryRows } from "./lists";
import type { Destination } from "./navigation";
import { Harbor } from "../identity";

function Metric({ to, label, value, detail, icon: Icon, tone, history }: {
  to: Destination; label: string; value: string; detail: React.ReactNode; icon: LucideIcon; tone: string; history?: number[];
}) {
  const peak = Math.max(0, ...(history ?? []));
  return <Nav to={to} className={"op-card op-metric" + (history ? " op-feature" : "")}>
    <div><span>{label}</span><i className={"op-symbol " + tone}><Icon size={18}/></i></div>
    <strong className={value.length > 11 ? "op-long-amount" : ""}>{value}</strong><div>{detail}{history && peak > 0 && <span className="op-tiny-history" aria-hidden="true">
      {history.map((v, i) => <i key={i} style={{ height: 100 * v / peak + "%" }}/>)}
    </span>}</div>
  </Nav>;
}
function WorkSummary() {
  const { book } = useDesk();
  const { work } = book;
  return <section className="op-card op-work">
    <SectionHead title="研发项目"><Link className="op-more" href="/projects/new"><Plus size={15}/>新建项目</Link></SectionHead>
    <div className="op-work-stats">
      <Link data-testid="stat-projects" href="/projects"><Folders size={16}/>{work.active} 进行中</Link>
      <Link href="/tasks">{work.running} 项执行中</Link>
      <Link href="/approvals">{work.pending} 项待审批</Link>
      <span>{work.artifacts ? work.artifacts + " 份成果" : "暂无成果"}</span>
    </div>
    {work.projects.length > 0 && <div className="op-work-links">{work.projects.map((p) =>
      <div key={p.id} className="op-work-project">
        <Link href={"/projects/" + p.id}>{p.name}</Link>
        <span>{p.status === "archived" ? "已归档" : p.demo ? "演示项目" : p.artifact ?? "尚未生成成果"}</span>
        {p.tasks > 0 && <Progress value={{ total: p.tasks, done: p.completed }}/>}
        <Link href={"/projects/" + p.id + "/workflows"} className="op-link">{p.approvals ? p.approvals + " 项待审批" : "工作流"}<ArrowUpRight size={14}/></Link>
      </div>)}</div>}
  </section>;
}
function FirstRun() {
  const { open } = useDesk();
  return <section className="op-card op-welcome">
    <div>
      <h2>记录第一笔业务</h2>
      <p>从客户需求开始，保存报价、安排交付和收款日期。</p>
      <div className="op-actions">
        <button className="op-btn primary" onClick={() => open({ kind: "newDeal" })}><Plus size={16}/>新建商机</button>
        <Nav className="op-btn" to={{ view: "assistant", tab: "sales" }}><Sparkles size={15}/>问销售顾问</Nav>
        <Link className="op-link" href="/demo">体验示例 <ArrowUpRight size={15}/></Link>
      </div>
    </div>
    <div aria-hidden="true"><Harbor/></div>
  </section>;
}
export function Dashboard() {
  const { book, queue, sample, open } = useDesk();
  const sums = metrics(book);
  const first = !book.deals.length && !book.clients.length;
  const today = book.today;
  const day = new Intl.DateTimeFormat("zh-CN", { weekday: "long", timeZone: "UTC" }).format(new Date(today));
  const attention = queue.filter((item) => item.date <= today);
  const projects = book.deals.filter(isDelivering).sort((a, b) => (a.deliverOn ?? "").localeCompare(b.deliverOn ?? ""));
  return <>
    <Header title="工作台" subtitle={<><CalendarDays size={14}/>{today.slice(0, 4)}年{shortDay(today)}<span>{day}</span></>}>
      {!first && <><Nav className="op-btn" to={{ view: "report" }}><FileText size={16}/>查看简报</Nav>
        <button className="op-btn primary" onClick={() => open({ kind: "newDeal" })}><Plus size={17}/>新建商机</button></>}
    </Header>
    {first && <FirstRun/>}
    <div className="op-metrics">
      <Metric history={book.months.slice(-6).map((m) => m.receipt)} label="本月实收" icon={Wallet} tone="green" to={{ view: "money", tab: "entries", id: today.slice(0, 7) }}
        value={money(sums.receipt)} detail={<>净流入 <b className={sums.net < 0 ? "negative" : ""}>{money(sums.net)}</b></>}/>
      <Metric label="待收款" icon={CircleDollarSign} tone="orange" to={{ view: "money" }} value={money(sums.remaining)}
        detail={sums.overdue > 0 ? <><span className="negative">已逾期</span><b className="negative">{money(sums.overdue)}</b></> : <>7 天内到期<b>{money(sums.week)}</b></>}/>
      <Metric label="交付中" icon={PackageCheck} tone="sky" to={{ view: "delivery" }} value={String(sums.active)}
        detail={<>等待验收<b>{sums.reviews} 项</b></>}/>
      <Metric label="在跟商机" icon={UserRoundCheck} tone="violet" to={{ view: "sales" }} value={String(sums.open)}
        detail={<>预计金额<b>{money(sums.forecast)}</b></>}/>
    </div>
    {!!book.work.pending && <Link className="op-approval" href="/approvals"><ClipboardCheck size={17}/>{book.work.pending} 项 AI 成果等待审批 <ArrowRight size={16}/></Link>}
    {!first && <div className="op-overview-grid">
      <CashChart/>
      <section className="op-card op-due-list">
        <SectionHead title={attention.length ? "今日待办" : "接下来"} count={attention.length || queue.length}><More to={{ view: "agenda" }}/></SectionHead>
        <ActionList items={(attention.length ? attention : queue).slice(0, 4)} compact/>
      </section>
    </div>}
    {projects.length > 0 && <section className="op-card">
      <SectionHead title="交付进度"><More to={{ view: "delivery" }}/></SectionHead>
      <DeliveryRows deals={projects.slice(0, 5)}/>
    </section>}
    {!sample && <WorkSummary/>}
  </>;
}
