"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";
import { sendJson } from "@/lib/client-request";
import { Button } from "./ui/button";

export function KnowledgeUpload({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setStatus("");
    const form = event.currentTarget;
    const file = new FormData(form).get("file");
    if (!(file instanceof File) || !file.size || file.size > 2 * 1024 * 1024) { setError("请选择 2 MB 以内的非空文件。"); return; }
    setBusy(true);
    try {
      const response = await fetch("/api/projects/" + projectId + "/knowledge", {
        method: "POST", body: file, headers: { "X-File-Name": encodeURIComponent(file.name), "Content-Type": "application/octet-stream" },
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error?.message ?? "上传失败。");
      setStatus(result.duplicate ? "此资料已在项目知识库中。" : "资料已提取并加入知识库。");
      form.reset(); router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "上传失败。"); }
    finally { setBusy(false); }
  }
  return <form method="post" encType="multipart/form-data" className="panel space-y-4" onSubmit={upload}>
    <h2 className="font-medium text-white">上传资料</h2>
    <label htmlFor="knowledge-file" className="field-label">选择文件</label>
    <input id="knowledge-file" className="field" name="file" type="file" accept=".txt,.md,.pdf" required />
    <p className="text-xs leading-6 text-slate-400">支持 UTF-8 文本、Markdown 和可选中文本的 PDF。单文件最多 2 MB，PDF 最多 60 页。知识库保存提取的文本及出处。</p>
    {status && <p role="status" className="text-sm text-emerald-300">{status}</p>}
    {error && <p role="alert" className="error-box">{error}</p>}
    <Button disabled={busy}><Upload size={16} />{busy ? "正在提取文本…" : "上传并索引"}</Button>
  </form>;
}

export function KnowledgeRemove({ projectId, documentId }: { projectId: string; documentId: string }) {
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function remove() {
    setBusy(true); setError("");
    try {
      await sendJson("/api/projects/" + projectId + "/knowledge/" + documentId, "DELETE");
      router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "移除失败。"); }
    finally { setBusy(false); }
  }
  return <div>
    <div className="flex flex-wrap gap-2"><button type="button" onClick={() => setConfirm(!confirm)} className="text-sm text-slate-400 hover:text-red-200">{confirm ? "返回" : "移除"}</button>
      {confirm && <button type="button" disabled={busy} onClick={() => void remove()} className="text-sm text-red-200">确认移除</button>}
    </div>
    {error && <p role="alert" className="error-box mt-2">{error}</p>}
  </div>;
}
