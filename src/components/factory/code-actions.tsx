"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { sendJson } from "@/lib/client-request";
import type { CodeTaskStatus } from "@/generated/prisma/client";

type Proof = { candidateId: string; tree: string; patchHash: string; testHash: string; passed: boolean };

export function CodeActions({ endpoint, revision, status, proof, canRevise }: {
  endpoint: string; revision: number; status: CodeTaskStatus; proof?: Proof; canRevise: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [interruptOpen, setInterruptOpen] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  async function command(action: string, fields: Record<string, unknown> = {}) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      await sendJson(endpoint, "PATCH", { action, revision, ...fields });
      setInterruptOpen(false); setFeedback(""); router.refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "操作未完成。");
    } finally { setBusy(false); }
  }
  async function decide(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!proof) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const action = submitter?.value;
    if (action !== "approve" && action !== "reject") return;
    const { candidateId, tree, patchHash, testHash } = proof;
    await command(action, { candidateId, tree, patchHash, testHash, feedback });
  }
  const active = status === "running" || status === "testing";
  return <div className="space-y-4">
    {(active || status === "queued") && <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" disabled={busy} onClick={() => command("pause")}>暂停任务</Button>
      <Button type="button" variant="outline" disabled={busy} onClick={() => setInterruptOpen((value) => !value)}>中断任务</Button>
    </div>}
    {interruptOpen && (active || status === "queued") && <div className="rounded-lg bg-amber-300/10 p-3 text-sm text-amber-100">
      <p className="mb-2">中断会请求结束当前进程。结束确认后可继续任务。</p>
      <Button type="button" variant="outline" disabled={busy} onClick={() => command("interrupt")}>确认中断</Button>
    </div>}
    {["paused", "interrupted", "failed"].includes(status) && <Button type="button" onClick={() => command("resume")} disabled={busy}>{status === "failed" ? "重新尝试" : "恢复任务"}</Button>}
    {proof && <form onSubmit={decide} className="space-y-3">
      <label className="block text-sm text-slate-200">审查意见
        <textarea className="mt-2 w-full rounded-lg border border-white/12 bg-slate-950/45 px-3 py-2 text-sm text-white outline-none focus:border-blue-400"
          rows={2} maxLength={2000} value={feedback} onChange={(event) => setFeedback(event.target.value)} placeholder="驳回时写明需要修改的内容" />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" value="approve" disabled={busy || !proof.passed}>批准当前候选</Button>
        <Button type="submit" value="reject" variant="outline" disabled={busy || !feedback.trim()}>驳回当前候选</Button>
      </div>
    </form>}
    {canRevise && <details className="rounded-lg border border-white/10 px-3 py-2.5 text-sm">
      <summary className="cursor-pointer font-medium text-blue-200">生成下一版</summary>
      <form className="mt-3 space-y-2" onSubmit={(event) => {
        event.preventDefault();
        void command("revise", { feedback: new FormData(event.currentTarget).get("revisionNotes") });
      }}>
        <label className="block text-sm text-slate-300">修改要求
          <textarea name="revisionNotes" className="mt-1 w-full rounded-lg border border-white/12 bg-slate-950/40 px-3 py-2 text-white"
            maxLength={2000} rows={2} required defaultValue={status === "rejected" ? undefined : ""} />
        </label>
        <p className="text-xs text-slate-400">启动下一版会使当前候选的审批和导出权限失效。</p>
        <Button type="submit" variant="outline" disabled={busy}>确认生成下一版</Button>
      </form>
    </details>}
    {error && <p role="alert" className="rounded-lg bg-rose-300/10 p-3 text-sm text-rose-200">{error}</p>}
  </div>;
}
