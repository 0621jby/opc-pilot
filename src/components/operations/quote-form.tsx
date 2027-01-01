"use client";

import { useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { MAX_MONEY, type Deal } from "@/modules/operations/model";
import { remainingForLast } from "@/modules/operations/quotes";
import { changeAmount, ReuseLines } from "./quote-history";
import { daysUntil, money, offset, parseMoney, yuan } from "@/modules/operations/values";
import { useDesk } from "./context";

const initialPrice = (amount: number) => amount ? yuan(amount) : "";

export function QuoteFields({ deal, proposal }: { deal: Deal; proposal?: string[] }) {
  const { name, book, sample } = useDesk();
  const latest = deal.quotes.at(-1);
  const next = useRef(100);
  const [rows, setRows] = useState(() => proposal?.length
    ? proposal.map((name, key) => ({ key, name, quantity: "1", unit: "" }))
    : latest ? latest.lines.map((line, key) =>
    ({ key, name: line.name, quantity: String(line.quantity), unit: yuan(line.unit) })) :
    [{ key: 0, name: deal.title, quantity: "1", unit: initialPrice(deal.amount) }]);
  const [prior, setPrior] = useState<typeof rows | null>(null);
  const edit = (lines: typeof rows) => { setPrior(null); setRows(lines); };
  const update = (key: number, field: "name" | "quantity" | "unit", val: string) =>
    edit(rows.map((row) => row.key === key ? { ...row, [field]: val } : row));
  const amounts = rows.map(({ unit, quantity }) => {
    const n = Number(quantity), price = parseMoney(unit);
    return price && Number.isInteger(n) && n > 0 && n <= 10000 ? n * price : 0;
  });
  const total = amounts.reduce((sum, subtotal) => sum + subtotal, 0);
  const complete = amounts.every((n) => n > 0);
  return <>
    <label>报价方<input name="seller" maxLength={100} data-autofocus required defaultValue={latest?.seller ?? (sample ? "一隅工作室" : name)}/></label>
    <ReuseLines deal={deal} length={rows.length} apply={(lines, append) => {
      setPrior(rows);
      const imported = lines.map(({ name, unit, quantity }) => ({ key: next.current++, name, unit: yuan(unit), quantity: String(quantity) }));
      setRows(append ? [...rows, ...imported] : imported);
    }}/>
    {prior && <div className="op-undo" role="status">已带入报价明细<button type="button" className="op-link" onClick={() => edit(prior)}>撤销带入</button></div>}
    <fieldset className="op-line-group">
      <legend>报价明细</legend>
      {proposal && !complete && <div className="op-undo">
        <span>请核对服务项目并填写单价。</span>
        {deal.amount >= rows.length && rows.every((row) => !row.unit && row.quantity === "1") &&
          <button type="button" className="op-link" onClick={() => {
            const base = Math.floor(deal.amount / rows.length);
            edit(rows.map((row, i) => ({ ...row, unit: yuan(base + (i < deal.amount % rows.length ? 1 : 0)) })));
          }}>均分{latest ? "原报价" : "预计金额"} {money(deal.amount, true)}</button>}
      </div>}
      <input type="hidden" name="count" value={rows.length}/>
      {rows.map(({ key, name, quantity, unit }, index) => <div key={key} className="op-lines quote">
        <label>服务项目<input name={"item" + index} aria-label={"服务项目 " + (index + 1)} maxLength={100} required placeholder="交付内容" value={name} onChange={(e) => update(key, "name", e.target.value)}/></label>
        <label>数量<input type="number" name={"qty" + index} aria-label={"数量 " + (index + 1)} min={1} max={10000} step={1} required value={quantity} onChange={(e) => update(key, "quantity", e.target.value)}/></label>
        <label>单价（元）<input inputMode="decimal" name={"unit" + index} aria-label={"单价（元） " + (index + 1)} required placeholder="0.00" value={unit} onChange={(e) => update(key, "unit", e.target.value)}/></label>
        <button type="button" className="op-icon" disabled={rows.length === 1} aria-label={"移除项目 " + (index + 1)} onClick={() => edit(rows.filter((line) => line.key !== key))}><X size={15}/></button>
      </div>)}
      <div className="op-line-total">
        <button type="button" disabled={rows.length >= 24} className="op-link" onClick={() => edit([...rows, { key: next.current++, name: "", quantity: "1", unit: "" }])}><Plus size={14}/>添加项目</button>
        <span aria-live="polite">{complete ? "合计" : "已填写小计"} <b>{money(total, true)}</b></span>
      </div>
      {total > MAX_MONEY && <p className="op-error" role="alert">一份报价合计不能超过 2,000 万元，请调整数量或单价。</p>}
      {latest && complete && <div className="op-delta">与 V{latest.revision} 相比　<strong>{changeAmount(total - latest.amount)}</strong></div>}
    </fieldset>
    <div className="op-fields">
      <label>有效至<input type="date" name="validUntil" min={book.today} required defaultValue={offset(book.today, 15)}/></label>
      <label>下次跟进<input type="date" name="nextOn" required defaultValue={offset(book.today, 2)}/></label>
    </div>
    <label>报价条款<textarea name="terms" rows={3} maxLength={2000} defaultValue={latest?.terms} placeholder="交付时间、付款方式、修改范围等"/></label>
    {latest && <p className="op-hint">本次将保存为 V{latest.revision + 1}，保留之前的报价。</p>}
  </>;
}

function plan(amount: number, first: number, start: string, end: string) {
  if (first === 100 || amount === 1) return [{ key: 0, title: "全款", amount: yuan(amount), dueOn: end }];
  const deposit = Math.min(amount - 1, Math.max(1, Math.round(amount * first / 100)));
  return [
    { key: 0, title: "首款", amount: yuan(deposit), dueOn: start },
    { key: 1, title: "尾款", amount: yuan(amount - deposit), dueOn: end },
  ];
}

export function SignFields({ deal }: { deal: Deal }) {
  const { book, sample } = useDesk();
  const quote = deal.quotes.at(-1)!;
  const next = useRef(200);
  const [signedOn, setSigned] = useState(book.today);
  const [due, setDue] = useState(offset(book.today, 14));
  const [terms, setTerms] = useState(() => plan(deal.amount, 50, signedOn, due));
  const [steps, setSteps] = useState(() => quote.lines.map(({ name }, i) => ({
    key: i, title: name, dueOn: offset(signedOn, Math.ceil(14 * (i + 1) / quote.lines.length)),
  })));
  const updateTerm = (key: number, patch: Partial<typeof terms[number]>) => setTerms(terms.map((row) => row.key === key ? { ...row, ...patch } : row));
  const updateStep = (key: number, patch: Partial<typeof steps[number]>) => setSteps(steps.map((row) => row.key === key ? { ...row, ...patch } : row));
  const missing = deal.amount - terms.reduce((n, term) => n + (parseMoney(term.amount) ?? 0), 0);
  const last = terms.at(-1)!;
  const remainder = remainingForLast(deal.amount, terms.map((t) => parseMoney(t.amount)));
  const dates = (start: string, end: string) => {
    setTerms(terms.map((t) => ({ ...t, dueOn: t.dueOn === due ? end : t.dueOn === signedOn ? start : t.dueOn })));
    if (start && end && start <= end) setSteps(steps.map((m, i) => {
      const date = offset(start, Math.ceil(daysUntil(end, start) * (i + 1) / steps.length));
      return { ...m, dueOn: m.dueOn === due || m.dueOn > end || m.dueOn < start ? date : m.dueOn };
    }));
    setSigned(start); setDue(end);
  };
  return <>
    <div className="op-signature"><span>{quote.customer} · 报价 V{quote.revision}</span><b>{money(deal.amount, true)}</b></div>
    <div className="op-fields">
      <label>签单日<input name="signedOn" type="date" required max={book.today} value={signedOn} onChange={(e) => dates(e.target.value, due)}/></label>
      <label>计划交付日<input name="deliverOn" type="date" required min={signedOn} value={due} onChange={(e) => dates(signedOn, e.target.value)}/></label>
    </div>
    <fieldset className="op-line-group">
      <legend>收款计划</legend>
      <div className="op-plan-presets">{[30, 50, 100].map((ratio) =>
        <button key={ratio} type="button" className="op-btn small" onClick={() => setTerms(plan(deal.amount, ratio, signedOn, due))}>{ratio === 100 ? "一次收清" : "首款 " + ratio + "%"}</button>)}</div>
      <input type="hidden" name="termsCount" value={terms.length}/>
      {terms.map(({ key, title, amount, dueOn }, index) => <div className="op-lines term" key={key}>
        <label>款项名称<input name={"term" + index} aria-label={"款项名称 " + (index + 1)} required maxLength={100} value={title} onChange={(e) => updateTerm(key, { title: e.target.value })}/></label>
        <label>金额（元）<input inputMode="decimal" name={"amount" + index} aria-label={"分期金额 " + (index + 1)} required value={amount} onChange={(e) => updateTerm(key, { amount: e.target.value })}/></label>
        <label>收款日<input name={"termDate" + index} aria-label={"收款日 " + (index + 1)} type="date" min={signedOn} required value={dueOn} onChange={(e) => updateTerm(key, { dueOn: e.target.value })}/></label>
        <button type="button" className="op-icon" disabled={terms.length === 1} onClick={() => setTerms(terms.filter((r) => r.key !== key))} aria-label={"移除款项 " + (index + 1)}><X size={15}/></button>
      </div>)}
      <div className="op-line-total">
        <button className="op-link" type="button" disabled={terms.length >= 12} onClick={() => setTerms([...terms, { key: next.current++, title: "", dueOn: due, amount: missing > 0 ? yuan(missing) : "" }])}><Plus size={14}/>添加分期</button>
        {!!missing && remainder && <button type="button" className="op-link" onClick={() => updateTerm(last.key, { amount: yuan(remainder) })}>尾期补齐为 {money(remainder, true)}</button>}
        <span className={missing ? "negative" : "positive"} aria-live="polite">{missing === 0 ? "已分配全部金额" : (missing > 0 ? "待分配 " : "超出 ") + money(Math.abs(missing))}</span>
      </div>
    </fieldset>
    <fieldset className="op-line-group">
      <legend>交付里程碑</legend>
      <input type="hidden" name="stepCount" value={steps.length}/>
      {steps.map(({ key, title, dueOn }, index) => <div key={key} className="op-lines milestone">
        <label>里程碑<input name={"step" + index} aria-label={"里程碑 " + (index + 1)} required maxLength={100} value={title} onChange={(e) => updateStep(key, { title: e.target.value })}/></label>
        <label>截止日<input type="date" name={"stepDate" + index} aria-label={"截止日 " + (index + 1)} required min={signedOn} max={due} value={dueOn} onChange={(e) => updateStep(key, { dueOn: e.target.value })}/></label>
        <button type="button" className="op-icon" disabled={steps.length === 1} onClick={() => setSteps(steps.filter((r) => r.key !== key))} aria-label={"移除里程碑 " + (index + 1)}><X size={15}/></button>
      </div>)}
      <button type="button" className="op-link" disabled={steps.length >= 30} onClick={() => setSteps([...steps, { key: next.current++, title: "", dueOn: due }])}><Plus size={14}/>添加里程碑</button>
    </fieldset>
    <label>签单依据（可选）<input name="note" maxLength={500} placeholder="合同编号或确认方式"/></label>
    <p className="op-hint">签单后锁定报价和各期金额。{!sample && "同步创建研发项目，只带入名称、服务清单和交付日。"}</p>
    <label className="op-confirm"><input type="checkbox" name="confirm" required/>客户已确认这份报价和收款计划</label>
  </>;
}
