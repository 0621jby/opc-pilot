"use client";

import { useId, useState } from "react";
import { ChartSpline } from "lucide-react";
import type { Monthly } from "@/modules/operations/report";
import { money } from "@/modules/operations/values";
import { Empty, SectionHead, Segments } from "./common";
import { useDesk } from "./context";

function ceiling(value: number) {
  if (!value) return 4000000;
  const unit = 10 ** Math.floor(Math.log10(value / 4));
  return ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((step) => step * unit * 4 >= value) ?? 10) * 4 * unit;
}
function axis(cents: number) {
  if (!cents) return "0";
  return cents >= 1_000_000 ? +(cents / 1_000_000).toFixed(2) + "万" : String(+(cents / 100).toFixed(2));
}

function Chart({ months }: { months: Monthly[] }) {
  const id = useId().replace(/[^a-z0-9]/gi, "");
  const max = ceiling(Math.max(...months.flatMap(({ receipt, cost }) => [receipt, cost])));
  const [hovered, setHovered] = useState<number | null>(null);
  const current = hovered ?? months.length - 1;
  const at = months[current];
  const x = (i: number) => i * 600 / (months.length - 1);
  const y = (cents: number) => 200 * (1 - cents / max);
  const path = (key: "receipt" | "cost") => months.map((m, i) => {
    if (!i) return "M0 " + y(m[key]);
    const dx = (x(i) - x(i - 1)) * .4;
    return "C" + (x(i - 1) + dx) + " " + y(months[i - 1][key]) + " " + (x(i) - dx) + " " + y(m[key]) + " " + x(i) + " " + y(m[key]);
  }).join(" ");
  const left = (i: number) => (x(i) / 6) + "%";
  const top = (value: number) => (y(value) / 2) + "%";
  const { go } = useDesk();
  return <>
    <div className="op-legend"><span><i/>实收</span><span><i/>支出</span></div>
    <div className="op-plot" role="group" aria-label="月度实收与支出，单位元" onMouseLeave={() => setHovered(null)}>
      {[0, 1, 2, 3, 4].map((line) => <div className="op-gridline" style={{ bottom: line * 25 + "%" }} key={line}><span>{axis(line * max / 4)}</span></div>)}
      <svg viewBox="0 0 600 200" aria-hidden="true" preserveAspectRatio="none">
        <defs>
          <linearGradient id={"area" + id} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#ff743f" stopOpacity=".22"/><stop offset="1" stopColor="#ff8650" stopOpacity=".015"/>
          </linearGradient>
        </defs>
        <path d={path("receipt") + " L600 200 H0 Z"} fill={"url(#area" + id + ")"}/>
        <path d={path("cost")} stroke="#467e8e" strokeWidth="2" strokeDasharray="5 5" fill="none" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
        <path d={path("receipt")} stroke="#ef602b" strokeWidth="2.8" fill="none" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
      </svg>
      {months.map((m, i) => <div key={m.month} className={"op-plot-label " + (months.length === 12 && i % 2 === 0 ? "optional" : "")} style={{ left: left(i) }}>
        {Number(m.month.slice(-2))}月
      </div>)}
      <div className="op-indicator" style={{ left: left(current) }}>
        {hovered !== null && <b/>}
        <i style={{ top: top(at.receipt) }}/><i className="cost" style={{ top: top(at.cost) }}/>
      </div>
      {months.map((m, i) => <button key={m.month} type="button" className="op-chart-hit"
        style={{ left: left(Math.max(0, i - .5)), width: (i === 0 || i === months.length - 1 ? 50 : 100) / (months.length - 1) + "%" }}
        onMouseEnter={() => setHovered(i)} onFocus={() => setHovered(i)} onBlur={() => setHovered(null)}
        aria-label={m.month + " 实收 " + money(m.receipt) + " 支出 " + money(m.cost) + "，查看流水"}
        onClick={() => go({ view: "money", tab: "entries", id: m.month })}/>)}
      {hovered !== null && <div className={"op-tooltip" + (current > months.length / 2 - .5 ? " left" : "")} style={{ left: left(current) }}>
        <b>{at.month.replace("-", " 年 ")} 月</b>
        <span>实收<strong>{money(at.receipt)}</strong></span><span>支出<strong>{money(at.cost)}</strong></span>
        <span>净流入<strong>{money(at.receipt - at.cost)}</strong></span>
      </div>}
    </div>
  </>;
}

export function CashChart() {
  const { book } = useDesk();
  const [period, setPeriod] = useState("6");
  const months = book.months.slice(-Number(period));
  return <section className="op-card op-cash-chart">
    <SectionHead title="收支趋势">
      <Segments label="趋势周期" items={[[ "6", "近半年" ], [ "12", "近一年" ]]} selected={period} change={setPeriod}/>
    </SectionHead>
    {months.some((m) => m.receipt || m.cost) ? <Chart months={months} key={period}/> : <Empty title="这段时间还没有收支记录" icon={ChartSpline}/>}
  </section>;
}
