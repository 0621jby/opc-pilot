"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight, ArrowUp, BriefcaseBusiness, ChartNoAxesCombined, CheckCheck, ChevronDown, CircleStop, Compass,
  Database, FolderOpen, ListChecks, LoaderCircle, LockKeyhole, MessageSquarePlus, RefreshCw, Sparkles, X,
} from "lucide-react";
import {
  advisors, focusedQuestions, jobs, quickQuestions, type Advisor, type Answer, type Job, type ModelStatus, type Question,
} from "@/modules/assistant/contracts";
import { evidenceFor, evidenceWithLedger, matches } from "@/modules/assistant/insights";
import { isOpen, sampleEntries, type FinancePage } from "@/modules/operations/report";
import { portable } from "@/components/operations/platform";
import { DeskError, queryFor, request, useDesk } from "./context";
import { Empty, Header } from "./common";
import { Evidence, ResponseCard, type Turn } from "./assistant-response";

const roles = Object.keys(advisors) as Advisor[];
const icons = { chief: Compass, sales: BriefcaseBusiness, project: ListChecks, finance: ChartNoAxesCombined };
const headings = { chief: "今天先做什么？", sales: "哪些商机值得跟进？", project: "交付进展如何？", finance: "接下来有哪些款要收？" };
const defaults = { advice: "", lead: "", message: "帮我写一条简短、礼貌的客户跟进消息。",
  quote: "按本次需求拟定可计价的服务项目，价格由我填写。", steps: "梳理后续交付工作，拟定可验收的补充里程碑。" };
const placeholders = {
  advice: "输入经营问题…", message: "可补充希望确认的事项、语气和篇幅…", quote: "可补充交付范围和希望单独计价的内容…",
  steps: "可补充交付目标、验收条件或卡点…", lead: "写下客户名称和需求，或粘贴已去除敏感信息的对话…",
};

async function call<T>(signal: AbortSignal, query?: Question) {
  const res = await fetch("/api/assistant", { cache: "no-store", signal, ...(query ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(query),
  } : {}) });
  if (res.status === 401) {
    window.location.replace("/login");
    throw new DeskError("登录已过期。");
  }
  const data = await res.json();
  if (!res.ok) throw new DeskError(data.error?.message ?? "请求失败，请稍后重试。", data.error?.code);
  return data as T;
}

function useModel(sample: boolean) {
  const [status, set] = useState<ModelStatus | null>(sample ? { connected: false } : null);
  const [tick, bump] = useState(0);
  useEffect(() => {
    if (sample) return;
    const controller = new AbortController();
    void call<ModelStatus>(AbortSignal.any([controller.signal, AbortSignal.timeout(5500)]))
      .then((result) => { if (!controller.signal.aborted) set(result); })
      .catch(() => { if (!controller.signal.aborted) set({ connected: false }); });
    return () => controller.abort();
  }, [sample, tick]);
  return { status, reconnect: () => { set(null); bump((v) => v + 1); } };
}

export function Assistant() {
  const { sample, location, go, deals } = useDesk();
  const role = roles.find((r) => location.tab === r) ?? "chief";
  const scope = location.id || "";
  const { status, reconnect } = useModel(!!sample);
  const [local, setLocal] = useState(true);
  const model = local && status?.connected ? status.model : undefined;
  const change = (next: Advisor, id?: string) => go({ view: "assistant", tab: next, id }, true);
  const [revision, clear] = useState(0);
  return <>
    <Header title="AI 助手">
      {status?.connected ? <label className={"ai-mode" + (model ? " online" : "")}>
        {model ? <Sparkles size={15}/> : <Database size={15}/>}
        <select aria-label="回答方式" value={model ? "model" : "analysis"} onChange={(event) => setLocal(event.target.value === "model")}>
          <option value="model">{status.model} · 本机</option>
          <option value="analysis">仅数据分析</option>
        </select><ChevronDown size={14}/>
      </label> : <span className="ai-mode">
        <Database size={14}/>{status === null ? "正在连接本机模型" : sample ? "仅数据分析" : "模型未连接 · 仅数据分析"}
        {status && !sample && <button onClick={reconnect} aria-label="重新检测本机模型"><RefreshCw size={14}/></button>}
      </span>}
      <button className="op-btn" onClick={() => clear((n) => n + 1)}><MessageSquarePlus size={16}/>新对话</button>
    </Header>
    <div className="ai-roles" role="group" aria-label="选择岗位">
      {roles.map((key) => {
        const Icon = icons[key];
        return <button key={key} onClick={() => change(key, scope)} aria-pressed={role === key} aria-label={advisors[key].name}>
          <span><Icon size={21} strokeWidth={1.8}/></span><strong>{advisors[key].name}</strong><small>{advisors[key].task}</small>
        </button>;
      })}
    </div>
    {scope && !deals.has(scope) ? <Empty title="未找到这笔业务">
      <button className="op-btn" onClick={() => change(role)}>查看全部业务</button>
    </Empty> : <Conversation key={[scope, role, model, revision].join("/")} role={role} scope={scope} model={model}
      detecting={!status} choose={(id) => change(role, id)} useAnalysis={() => setLocal(false)}/>}
  </>;
}

type ConversationProps = { role: Advisor; scope: string; model?: string; detecting: boolean; choose: (id: string) => void; useAnalysis: () => void };

function Conversation({ role, scope, model, detecting, choose, useAnalysis }: ConversationProps) {
  const { book, deals, clients, sample, open } = useDesk();
  const deal = deals.get(scope);
  const [job, selectJob] = useState<Job>(model && role === "sales" && !book.deals.length ? "lead" : "advice");
  const [question, setQuestion] = useState("");
  const [includeBrief, include] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [waiting, setWaiting] = useState("");
  const [failure, setFailure] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const active = useRef<AbortController | null>(null);
  const next = useRef(1);
  const end = useRef<HTMLDivElement>(null);
  const initial = useMemo(() => evidenceFor(book, { role, question: "", job: "advice", dealId: scope || undefined }), [book, role, scope]);
  const last = turns.at(-1);
  const evidence = last?.reply.evidence;
  const outOfDate = evidence?.sources.some((row) => deals.get(row.dealId)?.version !== row.version ||
    clients.get(row.clientId)?.version !== row.clientVersion);
  const data = evidence && last.query.job !== "lead" && !outOfDate && evidence.day === book.today ? evidence : initial;
  const options: Job[] = [];
  if (role === "sales" && !deal) options.push("lead");
  if (deal && isOpen(deal) && role === "sales") options.push("quote");
  if (deal?.stage === "active" && role === "project") options.push("steps");
  if (deal && deal.stage !== "lost") options.push("message");
  const questions = deal ? focusedQuestions[role].filter((s) => model || !s.includes("消息")) : quickQuestions[role];
  const disabled = !!waiting || detecting;
  const prepared = question.trim() || defaults[job];

  useEffect(() => () => { active.current?.abort(); }, []);
  useEffect(() => {
    if (waiting || turns.length || failure) end.current?.scrollIntoView({ block: "nearest" });
  }, [waiting, turns, failure]);

  function cancel() {
    active.current?.abort();
    active.current = null;
    setWaiting("");
    input.current?.focus();
  }
  async function submit(text: string, action: Job) {
    if (!text.trim() || active.current || detecting) return;
    const query: Question = { role, question: text.trim(), job: action, dealId: scope || undefined };
    if (includeBrief && deal && model) query.includeBrief = true;
    if (model && action === "advice" && !outOfDate && last?.query.job === "advice" && !last.reply.evidence.needsSelection &&
        last.reply.evidence.day === book.today &&
        (last.reply.evidence.focus?.dealId ?? "") === scope && (scope || !matches(book, text).length) &&
        (!last.query.includeBrief || includeBrief)) {
      query.previous = { question: last.query.question, answer: last.reply.result.answer.slice(0, 750) };
    }
    const controller = new AbortController();
    active.current = controller;
    setWaiting(query.question);
    setFailure("");
    setQuestion(query.question);
    selectJob(action);
    try {
      let reply: Answer;
      if (model && !sample) {
        reply = await call<Answer>(AbortSignal.any([controller.signal, AbortSignal.timeout(150000)]), query);
      } else {
        const evidence = await evidenceWithLedger(book, query, async (dealId, month) => {
          const filters = { page: 1, dealId, month };
          if (!sample) return request<FinancePage>(queryFor("ledger", filters), { signal: controller.signal });
          const totals = { receipt: 0, cost: 0 };
          for (const row of sampleEntries(sample, filters)) totals[row.flow] += row.amount;
          return totals;
        });
        reply = { evidence, engine: "analysis", result: { answer: evidence.summary, items: evidence.recommendations } };
      }
      if (controller.signal.aborted) return;
      const turn = { id: next.current++, query, reply };
      setTurns((rows) => [...rows.slice(-9), turn]);
      setQuestion("");
      selectJob("advice");
    } catch (err) {
      if (!controller.signal.aborted) setFailure(err instanceof DeskError ? err.message : "本机连接中断或超时，请检查服务后重试。");
    } finally {
      if (active.current === controller) {
        active.current = null;
        setWaiting("");
      }
    }
  }
  function select(action: Job) {
    selectJob(action === job ? "advice" : action);
    setFailure("");
    input.current?.focus();
  }
  const starter = job === "lead" ? "整理新的客户需求" : deal?.title ?? headings[role];
  return <div className="ai-layout">
    <section className="op-card ai-dialogue" aria-label="经营对话">
      <div className="ai-context">
        <label><FolderOpen size={16}/>
          <select aria-label="分析范围" value={scope} onChange={(event) => choose(event.target.value)}>
            <option value="">全部业务</option>
            {book.deals.map((d) => <option key={d.id} value={d.id}>{d.title} · {clients.get(d.clientId)?.name}</option>)}
          </select><ChevronDown size={14}/>
        </label>
        {model && deal && <label className="ai-include"><input type="checkbox" disabled={disabled} checked={includeBrief}
          onChange={(event) => include(event.target.checked)}/>附上客户需求</label>}
      </div>

      <div className={"ai-feed" + (!turns.length && !waiting ? " empty" : "")} role="log" aria-label="对话记录">
        {!turns.length && !waiting && <div className="ai-start">
          <div className="ai-mark" aria-hidden="true"><Sparkles size={25} strokeWidth={1.7}/></div>
          <h2>{starter}</h2>
          {job === "advice" ? <div className="ai-prompts">
            {questions.map((s) => <button key={s} disabled={disabled}
              onClick={() => void submit(s, s.includes("消息") && options.includes("message") ? "message" : "advice")}>
              {s}<ArrowRight size={15}/>
            </button>)}
          </div> : <p>{job === "lead" ? "仅使用本次输入。内容可在保存前修改。" : defaults[job]}</p>}
        </div>}
        {turns.map((turn) => <ResponseCard key={turn.id} turn={turn} role={role} choose={choose}/>)}
        {waiting && <div className="ai-turn">
          <p className="ai-user">{waiting}</p>
          <span className="ai-wait" role="status"><LoaderCircle size={16}/>{model ? "正在本机分析，首次加载可能需要一分钟" : "正在读取账本"}</span>
        </div>}
        {failure && <div role="alert" className="ai-error">{failure}
          <button className="op-link" onClick={() => void submit(prepared, job)}>重试</button>
          {model && <button className="op-link" onClick={useAnalysis}>使用数据分析</button>}
        </div>}
        <div ref={end}/>
      </div>

      <div className="ai-footer">
        <div className="ai-input">
          {model && options.length > 0 && <div className="ai-tools" role="group" aria-label="生成草稿">
            {options.map((type) => <button key={type} aria-pressed={type === job} disabled={disabled} onClick={() => select(type)}>
              {jobs[type]}{type === job && <X size={13}/>}</button>)}
          </div>}
          <textarea aria-label="经营问题" ref={input} disabled={disabled} placeholder={model ? placeholders[job] : "输入关键词查询待办、报价、交付或收支…"}
            rows={2} value={waiting ? "" : question} maxLength={600} onChange={(e) => {setQuestion(e.target.value); setFailure("");}}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                e.preventDefault(); void submit(prepared, job);
              }
            }}/>
          <div className="ai-submit">
            <span>{question.length > 480 ? question.length + " / 600" : model ? "仅本机处理" : "按业务规则计算"}</span>
            {waiting ? <button className="op-btn small" onClick={cancel}><CircleStop size={15}/>停止</button> :
              <button className="op-btn primary small" disabled={disabled || !prepared} onClick={() => void submit(prepared, job)}>
                {job === "advice" ? model ? "提问" : "查询" : "生成草稿"}<ArrowUp size={15}/>
              </button>}
          </div>
        </div>
        <div className="ai-footnote">
          {model ? <><LockKeyhole size={13}/>仅保留本页最近 10 轮，回答可能有误，保存前请核对。</> :
            sample ? <><CheckCheck size={14}/>{portable ? "离线版" : "示例工作台"}未连接模型。启动 OPC Pilot 并登录后可使用本机 AI。</> :
              <><Database size={13}/>当前使用业务数据查询。{deal && deal.stage !== "lost" &&
                <button className="op-link" onClick={() => open({ kind: "quick", intent: "draft", dealId: deal.id, version: deal.version, targetId: "" })}>拟沟通稿</button>}</>}
        </div>
      </div>
    </section>
    <Evidence data={data} choose={choose} showSummary={!last || data !== evidence || last.query.job !== "advice"}/>
  </div>;
}
