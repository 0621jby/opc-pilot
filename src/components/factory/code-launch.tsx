"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClipboardList, Play, RotateCw } from "lucide-react";
import { sendJson } from "@/lib/client-request";
import { Button } from "@/components/ui/button";
import { sampleRepositoryId, sampleTask } from "@/modules/software-factory/sample";

type Repo = { id: string; name: string; testEntry: string };
type Plan = { id: string; version: number; artifactId: string; mode: string; summary: string; artifact: { title: string };
  approvalRevision: number; architecture: { artifactId: string; version: number } | null };
type Memory = { id: string; version: number; content: string };
type Preview = Repo & { commit: string };
const control = "mt-2 w-full rounded-lg border border-white/12 bg-slate-950/45 px-3 py-2.5 text-sm text-white outline-none focus:border-blue-400";

export function CodeLaunch({ projectPath, repositories, plans, memories, mode, initialPlan }: {
  projectPath: string; repositories: Repo[]; plans: Plan[]; memories: Memory[]; mode: string; initialPlan?: string;
}) {
  const router = useRouter();
  const [repositoryId, setRepository] = useState(repositories[0]?.id ?? "");
  const [planVersionId, setPlanVersion] = useState(initialPlan ?? plans[0]?.id ?? "");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [instruction, setInstruction] = useState("");
  const request = useRef<{ fingerprint: string; id: string } | null>(null);
  const endpoint = "/api" + projectPath + "/code-tasks";
  const plan = plans.find(({ id }) => id === planVersionId);

  useEffect(() => {
    if (!repositoryId) return;
    const abort = new AbortController();
    fetch(endpoint + "?repo=" + encodeURIComponent(repositoryId), { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]), cache: "no-store" })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result?.error?.message ?? "无法读取最新提交。");
        if (!abort.signal.aborted) setPreview(result);
      }).catch((problem: unknown) => {
        if (!abort.signal.aborted) setPreviewError(problem instanceof Error && problem.name !== "TimeoutError" ? problem.message : "读取仓库超时，请重新读取。");
      });
    return () => abort.abort();
  }, [endpoint, repositoryId, refresh]);

  function refreshCommit() {
    setPreview(null);
    setPreviewError("");
    setRefresh((value) => value + 1);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview || busy || preview.id !== repositoryId) return;
    const fields = new FormData(event.currentTarget);
    const payload = {
      repositoryId, planVersionId, baseCommit: preview.commit, title: String(fields.get("title") ?? ""),
      instruction: String(fields.get("instruction") ?? ""), withMemory: fields.has("memory"), authorized: fields.has("authorize"),
    };
    const fingerprint = JSON.stringify(payload);
    if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint, id: crypto.randomUUID() };
    setBusy(true);
    setError("");
    try {
      const task = await sendJson<{ id: string }>(endpoint, "POST", { ...payload, requestKey: request.current.id });
      router.push(projectPath + "/code/" + task.id);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "任务未保存，请稍后重试。");
    } finally { setBusy(false); }
  }

  return <form onSubmit={submit} className="space-y-4">
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="block text-sm font-medium text-slate-200">开发计划版本
        <select className={control} value={planVersionId} onChange={(event) => setPlanVersion(event.target.value)}>
          {plans.map(({ id, version, artifact, mode: planMode }) => <option key={id} value={id}>{artifact.title} v{version}{planMode === "mock" ? " · 演示来源" : ""}</option>)}
        </select>
      </label>
      <label className="block text-sm font-medium text-slate-200">授权仓库
        <select className={control} value={repositoryId} onChange={(event) => {
          setPreview(null); setPreviewError(""); setRepository(event.target.value);
        }}>{repositories.map((repo) => <option key={repo.id} value={repo.id}>{repo.name}</option>)}</select>
      </label>
    </div>
    {plan && <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      <Link href={projectPath + "/artifacts/" + plan.artifactId + "?v=" + plan.version} target="_blank" className="text-blue-200 hover:underline">查看这版开发计划</Link>
      {plan.architecture ? <Link href={projectPath + "/artifacts/" + plan.architecture.artifactId + "?v=" + plan.architecture.version} target="_blank" className="text-emerald-300 hover:underline">架构 v{plan.architecture.version} 已批准</Link> : <span className="text-emerald-300">架构审批修订 {plan.approvalRevision} 已批准</span>}
    </div>}
    <div className="rounded-xl border border-white/10 bg-slate-950/30 p-3 text-xs text-slate-300">
      <div className="flex flex-wrap items-center justify-between gap-2"><p aria-live="polite">
        {preview ? <>基础提交 <code title={preview.commit}>{preview.commit.slice(0, 12)}</code></> : previewError || "正在读取授权仓库的提交…"}
      </p><button type="button" className="inline-flex items-center gap-1.5 py-1 text-blue-200" onClick={refreshCommit}><RotateCw size={13} />刷新提交</button></div>
      {preview && <div className="mt-2 space-y-1 wrap-anywhere text-slate-400">
        <p>测试文件 <code>{preview.testEntry}</code></p>
        <p>任务只使用这次提交。原仓库的未提交内容会原样保留。</p>
      </div>}
    </div>
    {repositoryId === sampleRepositoryId && <button type="button" className="secondary-link text-sm" onClick={() => {
      setTitle(sampleTask.title);
      setInstruction(sampleTask.instruction);
    }}><ClipboardList size={15} />填入示范任务</button>}
    <label className="block text-sm font-medium text-slate-200">任务名称<input name="title" className={control} maxLength={120} required value={title} onChange={(event) => setTitle(event.target.value)} placeholder="例如，补上反馈输入校验" /></label>
    <label className="block text-sm font-medium text-slate-200">要完成什么<textarea name="instruction" className={control} rows={5} maxLength={3500} required value={instruction} onChange={(event) => setInstruction(event.target.value)} placeholder="写明要修改的行为和完成条件" /></label>
    {!!memories.length && <details className="rounded-lg border border-white/10 p-3 text-sm text-slate-300">
      <summary className="cursor-pointer">随任务附带项目约束</summary>
      <ul className="mb-3 mt-2 space-y-2 text-xs text-slate-400">{memories.map((item) => <li key={item.id} className="whitespace-pre-wrap wrap-anywhere">{item.content} · v{item.version}</li>)}</ul>
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-1 accent-blue-400" name="memory" />包含上面列出的约束</label>
    </details>}
    <label className="flex items-start gap-2 text-sm leading-6 text-slate-300">
      <input type="checkbox" name="authorize" required className="mt-1.5 accent-blue-400" />
      {mode === "demo" ? "同意使用此提交创建演示候选。" : "授权本机 Codex 使用此提交和开发计划。模型需要任务描述及相关代码上下文，运行可能计入我的 Codex 用量。"}
    </label>
    {error && <p role="alert" className="rounded-lg bg-rose-400/10 p-3 text-sm text-rose-200">{error}</p>}
    <Button type="submit" disabled={!preview || !plan || busy}><Play size={15} />{busy ? "正在保存任务…" : "开始代码任务"}</Button>
  </form>;
}
