"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { sendJson } from "@/lib/client-request";

const singleTasks = [
  ["plan", "总协调官 · 制定任务计划"],
  ["prd", "产品经理 · 编写 PRD"], ["market", "市场研究员 · 研究市场"],
  ["architecture", "技术架构师 · 设计技术方案"], ["development", "开发工程师 · 拆分任务"],
  ["test", "测试工程师 · 制定测试计划"],
];
export function WorkflowLaunch({ projectId, live, workerOnline, liveWorkerOnline }: {
  projectId: string; live: { model: string; reservation: string } | null;
  workerOnline: boolean; liveWorkerOnline: boolean;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"mock" | "live">("mock");
  const [kind, setKind] = useState("venture");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lastRequest = useRef<{ fingerprint: string; key: string } | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError(""); setBusy(true);
    const form = new FormData(event.currentTarget);
    const input = {
      mode, kind, guidance: form.get("guidance"),
      ...(kind === "single" ? { task: form.get("task") } : {}),
      ...(mode === "live" ? { budgetUsd: Number(form.get("budgetUsd")), confirmExternal: form.get("confirm") === "on" } : {}),
    };
    const fingerprint = JSON.stringify(input);
    if (lastRequest.current?.fingerprint !== fingerprint) lastRequest.current = { fingerprint, key: crypto.randomUUID() };
    try {
      const item = await sendJson<{ id: string }>("/api/projects/" + projectId + "/workflows", "POST", { ...input, requestKey: lastRequest.current.key });
      router.push("/projects/" + projectId + "/workflows/" + item.id);
    } catch (error) {
      setError(error instanceof Error ? error.message : "创建失败，请重试。");
    } finally { setBusy(false); }
  }
  return <form method="post" className="panel space-y-4" onSubmit={submit}>
    <h2 className="text-base font-semibold text-white">新建工作流</h2>
    {!workerOnline && <p className="rounded-lg bg-amber-300/8 p-3 text-sm leading-6 text-amber-200">后台 Worker 当前离线。任务可以排队，Worker 启动后会继续。</p>}
    <div className="grid gap-4 sm:grid-cols-2">
      <div><label className="field-label" htmlFor="workflow-kind">执行范围</label><select className="field" id="workflow-kind" value={kind} onChange={(event) => setKind(event.target.value)}><option value="venture">完整创业工作流</option><option value="single">独立岗位任务</option></select></div>
      <div><label className="field-label" htmlFor="workflow-mode">执行模式</label><select className="field" id="workflow-mode" value={mode} onChange={(event) => setMode(event.target.value === "live" ? "live" : "mock")}><option value="mock">演示模式 · 无模型费用</option>{live && <option value="live">真实模型 · {live.model}</option>}</select></div>
    </div>
    {kind === "single" && <div><label className="field-label" htmlFor="workflow-task">岗位任务</label><select className="field" id="workflow-task" name="task">{singleTasks.map(([key, title]) => <option key={key} value={key}>{title}</option>)}</select></div>}
    <div><label className="field-label" htmlFor="workflow-guidance">补充要求（可选）</label><textarea className="field" id="workflow-guidance" name="guidance" rows={2} maxLength={800} placeholder="为这次交付补充约束、优先级或需要验证的问题" /></div>
    {mode === "live" && live && <fieldset className="rounded-xl border border-amber-400/25 bg-amber-400/5 p-4">
      <legend className="px-2 text-sm font-medium text-amber-200">真实模型调用</legend>
      <p className="mb-3 text-sm leading-6 text-slate-300">匹配任务的项目简报、参考资料、记忆和前序成果会发送给 OpenAI。应用按配置估算费用和预留额度，实际账单由供应商计算。{!liveWorkerOnline && " 当前没有配置真实模型的 Worker 在线。"}</p>
      <p className="mb-3 text-sm text-slate-300">每次最多预留 {live.reservation} USD。整条工作流最多调用 42 次，包括重试和格式修复。</p>
      <label className="field-label" htmlFor="workflow-budget">本次工作流预算上限（USD）</label><input className="field max-w-48" type="number" min="0.01" max="20" step="0.01" id="workflow-budget" name="budgetUsd" required />
      <label className="mt-4 flex items-center gap-2 text-sm"><input type="checkbox" name="confirm" required />同意发送上述项目数据并使用模型额度</label>
    </fieldset>}
    {error && <p role="alert" className="error-box">{error}</p>}
    <Button disabled={busy}><Play size={16} />{busy ? "正在排队…" : "启动工作流"}</Button>
  </form>;
}
