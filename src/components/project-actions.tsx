"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Archive, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "./ui/button";

export function ProjectActions({ project }: { project: { id: string; name: string; version: number; status: string; role: string } }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function mutate(action: "archive" | "restore" | "delete") {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/projects/" + project.id, {
        method: action === "delete" ? "DELETE" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "delete" ? { version: project.version, confirmation } : { action, version: project.version }),
      });
      const result = await response.json();
      if (!response.ok) { setError(result.error?.message ?? "操作失败，请重试。"); return; }
      if (action === "delete") { dialog.current?.close(); router.replace("/projects"); }
      router.refresh();
    } catch { setError("暂时无法连接服务，请重试。"); }
    finally { setBusy(false); }
  }

  if (project.role === "viewer") return <p className="mt-6 text-sm text-slate-400">你拥有此项目的只读权限。</p>;
  const archived = project.status === "archived";
  return <section aria-label="项目管理操作" className="mt-7 border-t border-white/8 pt-5">
    <div className="flex flex-wrap gap-3">
      <Button variant="outline" disabled={busy} onClick={() => void mutate(archived ? "restore" : "archive")}>
        {archived ? <RotateCcw size={16} /> : <Archive size={16} />}{archived ? "恢复项目" : "归档项目"}
      </Button>
      {project.role === "owner" && <Button variant="outline" disabled={busy} className="text-red-300" onClick={() => { setError(""); setConfirmation(""); dialog.current?.showModal(); }}><Trash2 size={16} />删除项目</Button>}
    </div>
    {error && !dialog.current?.open && <p role="alert" className="error-box mt-4">{error}</p>}
    <dialog ref={dialog} aria-labelledby="delete-title" className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl border border-white/15 bg-[#121a2b] p-6 text-slate-200 backdrop:bg-black/70" onCancel={(event) => { if (busy) event.preventDefault(); else setError(""); }}>
      <form method="dialog" onSubmit={(event) => { event.preventDefault(); if (confirmation === project.name) void mutate("delete"); }}>
        <h2 id="delete-title" className="text-lg font-semibold text-white">确认删除项目</h2>
        <p className="my-4 text-sm leading-6 text-slate-400">删除后项目将从工作区隐藏，未结束的任务会取消。历史记录会保留，当前不提供自助恢复。</p>
        <label className="field-label break-all" htmlFor="delete-confirmation">输入项目名称「{project.name}」确认</label>
        <input className="field" id="delete-confirmation" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" maxLength={100} required />
        {error && <p role="alert" className="error-box mt-4">{error}</p>}
        <div className="mt-5 flex gap-3"><Button disabled={busy || confirmation !== project.name} className="bg-red-700 hover:bg-red-600">确认删除</Button><Button type="button" variant="outline" disabled={busy} onClick={() => { dialog.current?.close(); setError(""); }}>取消删除</Button></div>
      </form>
    </dialog>
  </section>;
}
