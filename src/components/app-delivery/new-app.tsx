"use client";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, LoaderCircle, Sparkles } from "lucide-react";
import { Button } from "../ui/button";

export function NewApp() {
  const router = useRouter();
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [key] = useState(() => crypto.randomUUID());
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return; setBusy(true); setError("");
    const idea = new FormData(event.currentTarget).get("idea");
    try {
      const response = await fetch("/api/apps", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idea, requestKey: key }) });
      const data = await response.json(); if (!response.ok) throw Error(data.error?.message || "暂时无法创建应用。");
      router.push("/projects/" + data.id + "/app");
    } catch (e) { setError(e instanceof Error ? e.message : "连接失败，你的输入仍然保留。"); setBusy(false); }
  }
  return <form className="panel mb-8 max-w-3xl border-blue-400/20" onSubmit={submit}>
    <div className="mb-5 flex items-center gap-3"><Sparkles className="text-blue-300" size={20} /><div><h2 className="font-semibold text-white">从想法开始，交付一个应用</h2><p className="mt-1 text-sm text-slate-400">描述要解决的问题，我们会先确认需求，再在本机开发。</p></div></div>
    <label className="field-label" htmlFor="idea">你想做什么软件？</label>
    <textarea id="idea" name="idea" className="field" required minLength={10} maxLength={3000} rows={5}
      placeholder="例如，为学生做一个专注任务清单。可以添加、完成和删除任务，刷新后数据仍然保留。界面简洁，手机也能使用。" />
    <p className="mt-3 text-xs leading-5 text-slate-400">本轮支持无依赖的本地 Web 应用。使用本机已登录的 Codex，可能消耗订阅用量。预览和数据留在本机，模型服务仍会接收任务上下文。</p>
    {error && <p className="error-box mt-4" role="alert">{error}</p>}
    <Button disabled={busy} className="mt-5">{busy ? <LoaderCircle size={16} className="animate-spin" /> : <ArrowRight size={16} />}{busy ? "正在保存想法…" : "开始创建应用"}</Button>
  </form>;
}
