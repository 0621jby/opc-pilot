"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Database, RefreshCw, AlertCircle, Server, FlaskConical, Terminal } from "lucide-react";
import { Button } from "./ui/button";
import { CommandCopy } from "./factory/command-copy";
import { SetupHelp } from "./factory/setup-help";
import type { CodexSetup } from "@/modules/software-factory/setup";

type Status = "checking" | "ready" | "unavailable";

export function EnvironmentStatus() {
  const [status, setStatus] = useState<Status>("checking");
  const [web, setWeb] = useState<Status>("checking");
  const [worker, setWorker] = useState<Status>("checking");
  const [codex, setCodex] = useState<CodexSetup | "checking" | "unavailable">("checking");
  const check = useCallback(async (signal?: AbortSignal) => {
    setStatus("checking"); setWeb("checking"); setWorker("checking"); setCodex("checking");
    const deadline = AbortSignal.timeout(8000);
    const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const probe = async (url: string): Promise<Status> => {
      try {
        const response = await fetch(url, { cache: "no-store", signal: requestSignal });
        return response.ok ? "ready" : "unavailable";
      } catch { return "unavailable"; }
    };
    const [webStatus, dbStatus, workerStatus, codexStatus] = await Promise.all([
      probe("/api/health"), probe("/api/health/ready"), probe("/api/health/worker"),
      fetch("/api/health/factory", { cache: "no-store", signal: requestSignal }).then(async (response) => {
        if (!response.ok) return "unavailable" as const;
        const data = await response.json() as { status: CodexSetup };
        return data.status;
      }).catch(() => "unavailable" as const),
    ]);
    if (!signal?.aborted) { setWeb(webStatus); setStatus(dbStatus); setWorker(workerStatus); setCodex(codexStatus); }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void check(controller.signal);
    return () => controller.abort();
  }, [check]);
  const label = (state: Status) => state === "checking" ? "正在检查" : state === "ready" ? "连接正常" : "暂不可用";
  const icon = (state: Status) => state === "ready" ? <CheckCircle2 size={15} /> : state === "checking" ? <RefreshCw size={15} className="animate-spin" /> : <AlertCircle size={15} />;
  return <section aria-labelledby="environment-title" className="rounded-2xl border border-white/10 bg-slate-900/70 p-6 md:p-8">
    <div className="mb-7 flex flex-wrap items-center justify-between gap-4">
      <div><h2 id="environment-title" className="text-lg font-semibold text-white">开发环境</h2><p className="mt-1 text-sm text-slate-400">检查当前服务与数据库的实际连接状态。</p></div>
      <Button variant="outline" disabled={status === "checking"} onClick={() => void check()}><RefreshCw size={15} />重新检查</Button>
    </div>
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-live="polite">
      {([{ title: "Web 工作台", state: web, Icon: Server, detail: "本机页面服务" }, { title: "数据库", state: status, Icon: Database, detail: "存放项目和任务" }, { title: "后台执行服务", state: worker, Icon: FlaskConical, detail: "接收任务与运行测试" }, { title: "本机 Codex", state: codex === "checking" ? "checking" : codex === "saved" || codex === "demo" ? "ready" : "unavailable", Icon: Terminal, detail: codex === "saved" ? "专用登录已保存" : codex === "demo" ? "演示模式" : "安装与专用登录" }] as const).map(({ title, state, Icon, detail }) => <div key={title} className="rounded-xl border border-white/8 bg-slate-950/60 p-5">
        <Icon size={21} className="mb-5 text-blue-300" /><h3 className="font-medium text-slate-100">{title}</h3><p className="mt-1 text-xs text-slate-500">{detail}</p>
        <p className={`mt-5 flex items-center gap-2 text-sm ${state === "ready" ? "text-emerald-300" : state === "unavailable" ? "text-amber-300" : "text-slate-400"}`}>{icon(state)}{label(state)}</p>
      </div>)}
    </div>
    {status === "unavailable" && <p role="alert" className="mt-5 rounded-lg bg-amber-400/10 p-4 text-sm leading-6 text-amber-200">数据库尚未就绪。请按 README 启动开发数据库并运行迁移，然后重新检查。</p>}
    {worker === "unavailable" && <p role="status" className="mt-4 text-sm text-amber-200">后台执行服务还未就绪。用 <code>pnpm workbench:start</code> 启动后重新检查。</p>}
    {codex !== "checking" && codex !== "unavailable" && <div className="mt-4"><SetupHelp status={codex} /></div>}
    <details className="mt-5 text-sm text-slate-400">
      <summary className="cursor-pointer text-blue-200">在终端检查版本和登录状态</summary>
      <div className="mt-2"><CommandCopy command="pnpm workbench:check" /></div>
    </details>
  </section>;
}
