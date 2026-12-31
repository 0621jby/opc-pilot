"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, LoaderCircle, Play, Square, Check, ArrowRight } from "lucide-react";
import { Button } from "../ui/button";
import { ProjectNav } from "../project-nav";
import { SourceDownload } from "./source-download";
import { PatchDownload } from "../factory/patch-download";
import { CodeActions } from "../factory/code-actions";
import type { deliveryPage } from "@/modules/app-delivery/service";
import { codeStatus, codeProblem } from "@/modules/software-factory/labels";
import { appPreviewSandbox } from "@/modules/app-delivery/preview-policy";
type Data = Awaited<ReturnType<typeof deliveryPage>>;
const states: Record<string, string> = { planning: "等待整理需求", planning_running: "正在理解你的想法", clarify: "需要你补充一点信息", ready: "产品规格等待确认", creating: "准备独立项目", creating_running: "创建独立项目", developing: "开发进行中", failed: "当前步骤未完成" };
const problems: Record<string, string> = { PLANNING_FAILED: "本机 Codex 没有完成需求规划。你的输入已经保存，可以重试。", CLI_AUTH_REQUIRED: "工作台专用 Codex 登录尚不可用，请在环境检查中确认。", DELIVERY_INTERRUPTED: "后台服务曾中断。确认当前内容后可以继续。", PREVIEW_FAILED: "预览未能启动，请检查候选版本的测试报告后重试。", DELIVERY_FAILED: "当前步骤没有完成，输入和已确认内容都已保留，可以重试。" };
const userFeature = (text: string) => text.replace(/data-testid\s*=\s*["'`][a-z0-9-]+["'`]/gi, "").replace(/\s{2,}/g, " ");

export function AppWorkbench({ projectId }: { projectId: string }) {
  const endpoint = "/api/projects/" + projectId + "/app";
  const [data, setData] = useState<Data>(), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [editor, setEditor] = useState(""), [checks, setChecks] = useState("");
  const reload = useCallback(async () => {
    try {
      const response = await fetch(endpoint, { cache: "no-store" }); const next = await response.json();
      if (!response.ok) throw Error(next.error?.message || "无法读取项目。");
      setData(next);
    } catch (e) { setError(e instanceof Error ? e.message : "连接中断，请检查本地工作台。"); }
  }, [endpoint]);
  useEffect(() => { void reload(); const timer = setInterval(() => void reload(), 2500); return () => clearInterval(timer); }, [reload]);
  useEffect(() => {
    if (data?.app.state === "ready") {
      const { questions: _questions, ...spec } = data.app.specification as Record<string, unknown>;
      setEditor(JSON.stringify(spec, null, 2)); setChecks(JSON.stringify(data.app.acceptance, null, 2));
    }
  }, [data?.app.state]);
  async function mutate(payload: Record<string, unknown>) {
    if (!data || busy) return; setBusy(true); setError("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ revision: data.app.revision, ...payload }) });
      const result = await response.json(); if (!response.ok) throw Error(result.error?.message || "操作未完成。");
      await reload();
    } catch (e) { setError(e instanceof Error ? e.message : "连接失败，请重试。"); }
    finally { setBusy(false); }
  }
  function updateSpecification(field: string, value: string | string[]) {
    try { setEditor(JSON.stringify({ ...JSON.parse(editor), [field]: value }, null, 2)); }
    catch { setError("请先修正规格 JSON 的格式，再编辑这些内容。"); }
  }
  if (!data) return <section className="panel" aria-live="polite">{error ? <p className="error-box">{error}</p> : <p className="flex gap-2 text-slate-300"><LoaderCircle size={18} className="animate-spin" />正在打开应用项目…</p>}</section>;
  const { app, code, project } = data;
  const spec = app.specification as { name?: string; summary?: string; features?: string[]; constraints?: string[]; questions?: string[] };
  let editable = spec;
  try { if (editor) editable = JSON.parse(editor); } catch { /* Keep the last saved summary visible during JSON edits. */ }
  let acceptance = app.acceptance as { id: string; title: string; steps: unknown[] }[];
  try {
    if (app.state === "ready" && checks) {
      const edited: unknown = JSON.parse(checks);
      if (Array.isArray(edited) && edited.every(check => check && typeof check.id === "string" && typeof check.title === "string")) acceptance = edited;
    }
  } catch { /* Preserve the saved checklist while an advanced edit is incomplete. */ }
  const report = code?.candidate?.testReport as { status?: string; passed?: number; executed?: number; output?: string } | null;
  const task = code?.task, candidate = code?.candidate;
  const running = task && ["queued", "running", "testing", "stopping"].includes(task.status);
  const current = !!candidate && !candidate.supersededAt && candidate.version === task?.candidateVersion;
  const proof = task?.status === "review_ready" && current && candidate?.testHash ? { candidateId: candidate.id, tree: candidate.tree, patchHash: candidate.patchHash, testHash: candidate.testHash, passed: report?.status === "passed" } : undefined;
  const stage = app.confirmedAt ? task?.status === "approved" ? 4 : task?.phase === "tests" || (current && ["review_ready", "rejected"].includes(task?.status || "")) ? 3 : 2 : app.state === "ready" ? 1 : 0;
  return <>
    <header className="page-heading"><p className="eyebrow">LOCAL APP DELIVERY</p><h1>{spec.name || project.name}</h1><p>从想法到可运行的本地应用。代码、预览、验收和交付都在同一个地方。</p></header>
    <ProjectNav id={projectId} current="/app" />
    <ol aria-label="应用交付阶段" className="mb-6 grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">{["理解需求", "确认规格", "开发应用", "预览与验收", "交付源码"].map((label, i) => <li key={label} aria-current={i === stage ? "step" : undefined} className={`flex items-center gap-2 rounded-lg border p-3 ${i === stage ? "border-blue-400/40 bg-blue-400/10 text-blue-200" : "border-white/8 text-slate-400"}`}>{i < stage ? <Check size={14} /> : <span>{i + 1}</span>}{label}</li>)}</ol>
    {!data.workerReady && <p className="error-box mb-5" role="status">后台执行服务尚未就绪。请运行 pnpm workbench:start，页面会自动恢复进度。</p>}
    {error && <p className="error-box mb-5" role="alert">{error}<button className="ml-3 underline" onClick={() => { setError(""); void reload(); }}>刷新</button></p>}
    {app.errorCode && <p className="error-box mb-5">{problems[app.errorCode] || "环境或文件检查未通过，请检查本地环境后重试。"}</p>}
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-5">
        {!task && <section className="panel space-y-4"><h2 className="flex items-center gap-2 font-semibold text-white">{["planning", "planning_running", "creating", "creating_running"].includes(app.state) && <LoaderCircle size={17} className="animate-spin text-blue-300" />}{states[app.state]}</h2>
          <p className="whitespace-pre-wrap text-sm leading-6 text-slate-300">{app.idea}</p>
          <p className="text-xs leading-5 text-slate-400">需求规划使用本机已登录的 Codex，没有新增付费 API 调用。</p>
          {app.state === "clarify" && <form onSubmit={e => { e.preventDefault(); void mutate({ action: "answer", answers: new FormData(e.currentTarget).get("answers") }); }} className="space-y-4">
            <ol className="list-decimal space-y-2 pl-5 text-sm text-blue-100">{spec.questions?.map(q => <li key={q}>{q}</li>)}</ol>
            <label className="field-label" htmlFor="answers">补充说明</label><textarea className="field" id="answers" name="answers" rows={4} required maxLength={3000} placeholder="按顺序回答即可，也可以让系统采用合理的默认值。" />
            <Button disabled={busy}>继续整理需求<ArrowRight size={15} /></Button>
          </form>}
          {app.state === "failed" && <Button disabled={busy} onClick={() => void mutate({ action: app.confirmedAt ? "retry" : "replan" })}>重试当前步骤</Button>}
          {app.state === "ready" && <form className="space-y-4" onSubmit={e => { e.preventDefault(); try { void mutate({ action: "confirm", specification: JSON.parse(editor), acceptance: JSON.parse(checks), authorized: true }); } catch { setError("规格内容格式有误，请检查展开的 JSON 内容。"); } }}>
            <label className="field-label">应用名称<input className="field mt-2" maxLength={80} required value={editable.name || ""} onChange={e => updateSpecification("name", e.target.value)} /></label>
            <label className="field-label">产品目标<textarea className="field mt-2" rows={3} maxLength={1500} required value={editable.summary || ""} onChange={e => updateSpecification("summary", e.target.value)} /></label>
            <label className="field-label">核心功能（每行一项）<textarea className="field mt-2" rows={5} required value={editable.features?.map(userFeature).join("\n") || ""} onChange={e => updateSpecification("features", e.target.value.split("\n"))} /></label>
            <details><summary className="cursor-pointer text-sm text-blue-200">调整产品规格</summary><label className="field-label mt-3" htmlFor="spec-editor">规格 JSON</label><textarea id="spec-editor" className="field font-mono text-xs" rows={12} value={editor} onChange={e => setEditor(e.target.value)} /></details>
            <details><summary className="cursor-pointer text-sm text-blue-200">调整独立验收清单</summary><label className="field-label mt-3" htmlFor="qa-editor">业务验收 JSON</label><textarea id="qa-editor" className="field font-mono text-xs" rows={12} value={checks} onChange={e => setChecks(e.target.value)} /></details>
            <label className="flex items-start gap-3 text-sm leading-6 text-slate-300"><input type="checkbox" required className="mt-1.5" />我已确认产品规格和右侧验收清单，授权在全新隔离目录中开发和测试。</label>
            <Button disabled={busy}>{busy ? "正在确认…" : "确认规格并开始开发"}</Button>
          </form>}
        </section>}
        {task && <section className="panel space-y-4"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold text-white">{running && <LoaderCircle size={16} className="mr-2 inline animate-spin text-blue-300" />}{codeStatus[task.status]}</h2>{candidate && <span className="status-muted">候选 v{candidate.version}</span>}</div>
          <p className="text-sm text-slate-300">{code?.events.at(-1)?.message || "等待本机 Codex 开始开发。"}</p>
          {task.errorCode && <p className="error-box">{codeProblem(task.errorCode)}</p>}
          {report && <p className={report.status === "passed" ? "text-sm text-emerald-300" : "error-box"}>{report.status === "passed" ? "构建、自动测试和独立业务验收通过" : app.repairCount ? "当前版本仍有未通过的检查。自动修复最多一次，你可以查看报告并提出修改要求。" : "存在未通过的检查，正在准备一次自动修复。"} · {report.passed}/{report.executed}</p>}
          {project.canWrite && <CodeActions key={task.revision} endpoint={`/api/projects/${projectId}/code-tasks/${task.id}`} revision={task.revision} status={task.status} proof={proof} canRevise={current && ["review_ready", "approved", "rejected"].includes(task.status)} />}
          <details><summary className="cursor-pointer text-sm text-blue-200">查看日志、测试结果和代码改动</summary><div className="mt-3 space-y-3"><pre className="max-h-60 overflow-auto whitespace-pre-wrap wrap-anywhere text-xs text-slate-400">{code?.events.map(e => e.message).join("\n")}</pre>{report && <pre className="max-h-80 overflow-auto whitespace-pre-wrap text-xs text-slate-300">{report.output}</pre>}{candidate && <pre className="max-h-80 overflow-auto whitespace-pre text-xs text-slate-300">{candidate.patch}</pre>}<Link className="text-sm text-blue-200" href={`/projects/${projectId}/code/${task.id}`}>打开完整版本和审批历史</Link></div></details>
        </section>}
        {current && <section className="panel space-y-4"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold text-white">应用预览 · v{candidate?.version}</h2><div className="flex gap-2"><Button variant="outline" disabled={busy || app.previewState === "stopping"} onClick={() => void mutate({ action: "preview", start: !app.previewDesired })}>{app.previewDesired || app.previewState === "stopping" ? <Square size={14} /> : <Play size={14} />}{app.previewState === "stopping" ? "正在停止…" : app.previewDesired ? "停止预览" : "启动预览"}</Button>{app.previewUrl && <a className="secondary-link" href={app.previewUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} />新窗口</a>}</div></div>
          {app.previewUrl ? <iframe title="应用运行预览" className="h-[620px] w-full rounded-xl border border-white/10 bg-white" sandbox={appPreviewSandbox} src={app.previewUrl} /> : <div className="rounded-xl border border-dashed border-white/15 p-10 text-center text-sm text-slate-400">{app.previewState === "stopping" ? "正在关闭本机预览服务…" : app.previewDesired ? "正在启动本机 Web 服务…" : "启动预览后，即可在这里操作刚刚开发的应用。"}</div>}
          <p className="text-xs leading-5 text-slate-400">预览使用独立本地地址，不执行项目的服务器脚本。预览数据与 OPC 数据隔离，停止后重新启动可能使用新地址。</p>
        </section>}
        {task?.status === "approved" && <section className="panel space-y-4 border-emerald-300/20"><h2 className="font-semibold text-emerald-200">交付版本已批准</h2><p className="text-sm leading-6 text-slate-300">源码包含运行说明和本次验收记录。解压后运行 node server.mjs，打开 http://127.0.0.1:4173。无需安装依赖。</p><div className="flex flex-wrap gap-3"><SourceDownload href={endpoint + "/download"} /><PatchDownload href={`/api/projects/${projectId}/code-tasks/${task.id}?patch=${candidate?.id}`} /></div></section>}
      </div>
      <aside className="min-w-0 space-y-5"><section className="panel space-y-4"><h2 className="font-semibold text-white">独立业务验收</h2><p className="text-xs leading-5 text-slate-400">{app.confirmedAt ? "这份清单已随规格冻结，开发过程无法删改。每个候选版本均重新验证。" : "确认前可以调整。每项检查都会在真实浏览器中操作应用。"}</p>{acceptance.length ? <ol className="space-y-3">{acceptance.map((c,i) => <li key={c.id} className="rounded-lg border border-white/8 p-3 text-sm leading-6 text-slate-300"><span className="mr-2 text-blue-300">{i + 1}</span>{c.title}</li>)}</ol> : <p className="text-sm text-slate-500">整理需求后显示验收清单。</p>}</section>
        <section className="panel space-y-3"><h2 className="font-semibold text-white">当前边界</h2><ul className="space-y-2 text-xs leading-5 text-slate-400"><li>本地单用户 Web 应用，无需付费 API 或依赖安装。</li><li>编码使用独立副本，原始项目和主分支保持独立。</li><li>一次有限自动修复后等待你的反馈。</li><li>源码下载需要当前候选测试通过且由你批准。</li></ul>{spec.constraints?.filter(c => !/data-testid|testid|验收目标/i.test(c)).map(c => <p key={c} className="text-xs leading-5 text-slate-400">{c}</p>)}</section></aside>
    </div>
  </>;
}
