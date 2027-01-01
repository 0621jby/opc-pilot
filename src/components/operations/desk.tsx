"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { navigate, sampleRoot, useSearchParams } from "@/components/operations/platform";
import { Check, X } from "lucide-react";
import { Frame } from "../app-shell";
import { actions, samplePortfolio, type Portfolio } from "@/modules/operations/report";
import { emptyProjects, type Operation, type Snapshot } from "@/modules/operations/model";
import { applySample, createSample } from "@/modules/operations/sample";
import { DeskContext, DeskError, request, type DialogState, type SaveResult } from "./context";
import { Finder, Dialog } from "./common";
import { route, views, type Destination, type View } from "./navigation";
import { Dashboard } from "./overview";
import { Assistant } from "./assistant";
import { Briefing } from "./briefing";
import { CompareDialog } from "./quote-history";
import { Agenda, Clients, ClientPage, Pipeline, Delivery, Journal } from "./lists";
import { DealPage } from "./detail";
import { Ledger } from "./ledger";
import { OperationsForm } from "./forms";
import { DocumentPreview, Draft } from "./documents";
import { QuickAction, StatementDialog } from "./collection-dialogs";

const sampleKey = "opc.sample.v1.";
type Props = { name: string; initial: Portfolio; day?: never } | { name: string; initial?: never; day: string };

export function Desk({ name, initial, day }: Props) {
  const params = useSearchParams();
  const view = params.get("view") ?? "home";
  const location: Destination = { view: Object.hasOwn(views, view) ? view as View : "home",
    id: params.get("id") ?? undefined, tab: params.get("tab") ?? undefined };
  const [preview, setPreview] = useState<Snapshot | undefined>(() => day ? createSample(day) : undefined);
  const [data, setData] = useState(initial);
  const book = useMemo(() => data ?? samplePortfolio(preview!, day!, emptyProjects), [data, preview, day]);
  const clients = useMemo(() => new Map(book.clients.map((c) => [c.id, c])), [book]);
  const deals = useMemo(() => new Map(book.deals.map((d) => [d.id, d])), [book]);
  const queue = useMemo(() => actions(book.deals), [book]);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [toast, setToast] = useState("");
  const [problem, setProblem] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [token, setToken] = useState(0);
  const seq = useRef(0);
  const base = day ? sampleRoot : "/dashboard";
  useEffect(() => {
    if (!day) return;
    try {
      const raw = sessionStorage.getItem(sampleKey + day);
      if (raw) {
        const state = JSON.parse(raw) as Snapshot;
        if (Array.isArray(state.clients) && Array.isArray(state.events) && Array.isArray(state.deals)) setPreview(state);
      }
    } catch { setProblem("浏览器无法读取示例记录。本次操作仅在当前页面有效。"); }
  }, [day]);
  function store(next: Snapshot) {
    setPreview(next);
    try { sessionStorage.setItem(sampleKey + day, JSON.stringify(next)); }
    catch { setProblem("浏览器未能保存示例。刷新页面会丢失本次修改。"); }
  }

  const go = useCallback((next: Destination, replace = false) => {
    setDialog(null);
    const url = route(base, next);
    navigate(url, replace);
    window.scrollTo(0, 0);
    document.getElementById("content")?.focus({ preventScroll: true });
  }, [base]);
  const reload = useCallback(async () => {
    if (day) { setToken((n) => n + 1); return; }
    const key = ++seq.current;
    setRefreshing(true);
    try {
      const report = await request<Portfolio>("");
      if (key === seq.current) {
        setData(report);
        setToken((n) => n + 1);
        setProblem("");
      }
    } catch {
      if (key === seq.current) setProblem("未能同步最新数据，请检查连接后刷新。");
    } finally { if (key === seq.current) setRefreshing(false); }
  }, [day]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!document.querySelector("dialog[open]")) setDialog({ kind: "search" });
      }
    }
    function back() { setDialog(null); }
    window.addEventListener("keydown", key);
    window.addEventListener("popstate", back);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("popstate", back); };
  }, []);
  useEffect(() => {
    if (location.tab === "search") {
      navigate(base, true);
      setDialog({ kind: "search" });
    }
  }, [base, location.tab]);
  useEffect(() => {
    if (day) return;
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("opc-portfolio") : undefined;
    function update() {
      if (document.visibilityState === "visible" && !document.querySelector("dialog[open]")) void reload();
    }
    if (channel) channel.onmessage = update;
    const timer = setInterval(update, 120000);
    document.addEventListener("visibilitychange", update);
    return () => {
      document.removeEventListener("visibilitychange", update);
      clearInterval(timer);
      channel?.close();
    };
  }, [day, reload]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  async function save(input: Operation, requestId: string) {
    let result: SaveResult;
    if (preview) {
      const { next, change } = applySample(preview, input, new Date().toISOString());
      store(next);
      result = change.event;
    } else {
      try {
        result = await request<SaveResult>("", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId, input }),
        });
      } catch (e) {
        if (e instanceof DeskError) throw e;
        throw new DeskError("未能确认保存结果。可以原样重试，系统会防止重复记账。", "RETRY");
      }
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel("opc-portfolio");
        channel.postMessage("refresh"); channel.close();
      }
      await reload();
    }
    setToast(result.summary);
    return result;
  }
  const close = () => setDialog(null);
  const active = location.view === "deal" && location.id ?
    deals.get(location.id)?.signedOn ? "delivery" : "sales" : location.view;
  function renderPage() {
    switch (location.view) {
      case "home": return <Dashboard/>;
      case "assistant": return <Assistant/>;
      case "sales": return <Pipeline/>;
      case "clients": return <Clients/>;
      case "client": return <ClientPage/>;
      case "delivery": return <Delivery/>;
      case "agenda": return <Agenda/>;
      case "deal": return <DealPage/>;
      case "money": return <Ledger/>;
      case "journal": return <Journal/>;
      case "report": return <Briefing/>;
    }
  }
  function renderDialog() {
    if (!dialog) return null;
    switch (dialog.kind) {
      case "search": return <Finder close={close}/>;
      case "quick": return <QuickAction panel={dialog}/>;
      case "statement": return <StatementDialog clientId={dialog.clientId}/>;
      case "reset": return <Dialog title="重置示例工作台" close={close}>
        <div className="op-dialog-body">本标签页中的示例修改将丢失。正式账号数据不受影响。</div>
        <div className="op-dialog-foot"><button className="op-btn" onClick={close}>取消</button>
          <button className="op-btn primary" onClick={() => { store(createSample(day!)); go({ view: "home" }, true); setToast("已恢复示例数据"); }}>确认重置</button>
        </div>
      </Dialog>;
      case "compare": return <CompareDialog deal={dialog.deal}/>;
      case "quoteSheet": return <DocumentPreview quote={dialog.quote}/>;
      case "handover": return <DocumentPreview deal={dialog.deal}/>;
      case "draft": return <Draft deal={dialog.deal} installmentId={dialog.installmentId}/>;
      default: return <OperationsForm key={dialog.kind} panel={dialog}/>;
    }
  }
  return <DeskContext.Provider value={{ name, book, clients, deals, queue, location, sample: preview, token, go, open: setDialog, notice: setToast, reload, save }}>
    <Frame name={name} demo={!!day} active={active} go={go} count={queue.filter((q) => q.date <= book.today).length}
      approvals={book.work.pending} search={() => setDialog({ kind: "search" })} refresh={day ? undefined : reload} refreshing={refreshing} reset={() => setDialog({ kind: "reset" })}>
      {problem && <div role="alert" className="op-error">{problem} <button className="op-link" onClick={() => day ? setProblem("") : reload()}>{day ? "知道了" : "重新加载"}</button></div>}
      <div className="op-view" key={location.view + (location.view === "deal" || location.view === "client" ? location.id ?? "" : "")}>{renderPage()}</div>
      {toast && <div role="status" className="op-toast"><Check size={17}/><span>{toast}</span><button aria-label="关闭提示" onClick={() => setToast("")}><X size={15}/></button></div>}
    </Frame>
    {renderDialog()}
  </DeskContext.Provider>;
}
