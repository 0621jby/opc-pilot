"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { memoryLabels, memoryTypes } from "@/modules/brain/types";
import { sendJson } from "@/lib/client-request";
import { Button } from "./ui/button";

type Editable = { id: string; version: number; content: string; type: string; confidence: number | null };
export function BrainForm({ projectId, record }: { projectId: string; record?: Editable }) {
  const router = useRouter();
  const key = record?.id ?? "new";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    const form = event.currentTarget;
    const fields = new FormData(form);
    const confidence = fields.get("confidence");
    const data = { type: fields.get("type"), content: fields.get("content"), confidence: confidence ? Number(confidence) : null };
    const path = "/api/projects/" + projectId + "/brain";
    try {
      if (record) await sendJson(path + "/" + record.id, "PATCH", { action: "edit", version: record.version, reason: fields.get("reason"), data });
      else { await sendJson(path, "POST", data); form.reset(); }
      router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "保存失败。"); }
    finally { setBusy(false); }
  }
  return <form method="post" onSubmit={submit} className="space-y-4">
    <div className="grid gap-4 sm:grid-cols-2">
      <div><label className="field-label" htmlFor={"memory-type-" + key}>类型</label><select className="field" id={"memory-type-" + key} name="type" defaultValue={record?.type ?? "project_fact"}>{memoryTypes.map((type) => <option value={type} key={type}>{memoryLabels[type]}</option>)}</select></div>
      <div><label className="field-label" htmlFor={"memory-confidence-" + key}>置信度 0–1（可选）</label><input className="field" id={"memory-confidence-" + key} type="number" name="confidence" min={0} max={1} step={0.01} defaultValue={record?.confidence ?? ""} /></div>
    </div>
    <div><label className="field-label" htmlFor={"memory-content-" + key}>记忆内容</label><textarea className="field" id={"memory-content-" + key} name="content" rows={3} maxLength={4000} defaultValue={record?.content} required /></div>
    {record && <div><label className="field-label" htmlFor={"memory-reason-" + key}>变更原因</label><input className="field" id={"memory-reason-" + key} name="reason" maxLength={500} required /></div>}
    {error && <p role="alert" className="error-box">{error}</p>}
    <Button disabled={busy}>{record ? "保存修订" : "添加记忆"}</Button>
  </form>;
}

export function BrainRemove({ projectId, record }: { projectId: string; record: { id: string; version: number } }) {
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function remove() {
    setBusy(true); setError("");
    try {
      await sendJson("/api/projects/" + projectId + "/brain/" + record.id, "PATCH", { action: "delete", version: record.version });
      router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "移除失败。"); }
    finally { setBusy(false); }
  }
  return <div className="mt-3 flex flex-wrap items-center gap-3">
    <button type="button" className="text-sm text-red-200" onClick={() => setConfirm(!confirm)}>{confirm ? "返回" : "移除记忆"}</button>
    {confirm && <Button type="button" variant="outline" disabled={busy} onClick={() => void remove()}>确认移除</Button>}
    {error && <p role="alert" className="error-box">{error}</p>}
  </div>;
}
