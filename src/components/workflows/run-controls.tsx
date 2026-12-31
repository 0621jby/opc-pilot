"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { sendJson } from "@/lib/client-request";

export function RunRefresh({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, 2500);
    return () => clearInterval(timer);
  }, [active, router]);
  return <Button type="button" variant="outline" onClick={() => router.refresh()}>刷新状态</Button>;
}

export function WorkflowControls({ endpoint, paused }: { endpoint: string; paused: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  async function submit(action: string) {
    setBusy(true); setError("");
    try { await sendJson(endpoint, "PATCH", { action }); setConfirm(false); router.refresh(); }
    catch (error) { setError(error instanceof Error ? error.message : "操作未完成。"); }
    finally { setBusy(false); }
  }
  return <div>
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" disabled={busy} onClick={() => void submit(paused ? "resume" : "pause")}>{paused ? "恢复工作流" : "暂停工作流"}</Button>
      <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirm(!confirm)}>{confirm ? "返回" : "取消工作流"}</Button>
      {confirm && <Button type="button" className="bg-red-700 hover:bg-red-600" disabled={busy} onClick={() => void submit("cancel")}>确认取消</Button>}
    </div>
    {error && <p role="alert" className="error-box mt-3">{error}</p>}
  </div>;
}

export function RerunTask({ endpoint, id, revision, feedback }: { endpoint: string; id: string; revision: number; feedback?: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    const data = new FormData(event.currentTarget);
    try {
      await sendJson(endpoint, "PATCH", { action: "rerun", taskId: id, revision, feedback: data.get("feedback") });
      router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "无法重新排队。"); }
    finally { setBusy(false); }
  }
  return <details className="mt-4 rounded-lg border border-white/10 p-3">
    <summary className="cursor-pointer text-sm font-medium text-blue-200">重新生成此任务</summary>
    <form method="post" onSubmit={submit} className="mt-3 space-y-3">
      <label className="field-label" htmlFor={"rerun-" + id}>重跑要求</label>
      <textarea id={"rerun-" + id} className="field" name="feedback" maxLength={2000} defaultValue={feedback ?? ""} rows={2} />
      {error && <p role="alert" className="error-box">{error}</p>}
      <Button disabled={busy}>确认重新生成</Button>
    </form>
  </details>;
}

export function ReviewControls({ endpoint, reviewId, lockVersion, versions }: { endpoint: string; reviewId: string; lockVersion: number; versions: string[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    const button = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement;
    const feedback = String(new FormData(event.currentTarget).get("feedback") ?? "").trim();
    if (button.value === "reject" && !feedback) {
      setError("请说明需要修改的问题后再驳回。"); setBusy(false); return;
    }
    try {
      await sendJson(endpoint, "POST", { action: button.value, lockVersion, artifactVersionIds: versions, feedback });
      router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "审批未完成，请刷新后重试。"); }
    finally { setBusy(false); }
  }
  return <form method="post" onSubmit={submit} className="mt-4 space-y-3">
    <label className="field-label" htmlFor={"review-" + reviewId}>审批意见</label>
    <textarea id={"review-" + reviewId} className="field" name="feedback" maxLength={2000} rows={2} placeholder="批准可留空，驳回时填写需要调整的内容" />
    {error && <p role="alert" className="error-box">{error}</p>}
    <div className="flex flex-wrap gap-3"><Button value="approve" disabled={busy}>批准当前版本</Button><Button value="reject" variant="outline" disabled={busy}>驳回并填写意见</Button></div>
  </form>;
}
