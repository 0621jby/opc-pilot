"use client";

import { useState, type MouseEvent } from "react";
import { Download } from "lucide-react";

export function PatchDownload({ href }: { href: string }) {
  const [state, setState] = useState<"idle" | "busy" | "sent" | "error">("idle");
  const [message, setMessage] = useState("");

  async function download(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    if (state === "busy") return;
    setState("busy");
    setMessage("");
    try {
      const response = await fetch(href, { cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        throw new Error(error?.error?.message ?? "补丁暂时无法下载，请刷新后重试。");
      }
      const filename = response.headers.get("Content-Disposition")?.match(/filename="([a-zA-Z0-9_-]+\.patch)"/)?.[1];
      if (!filename) throw new Error("没有收到有效的补丁文件，请刷新后重试。");
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
      setState("sent");
      setMessage(`${filename} 已交给浏览器下载。`);
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error && error.name !== "TimeoutError" ? error.message : "下载超时，请重试。");
    }
  }

  return <div className="min-w-0">
    <a href={href} download onClick={download} aria-disabled={state === "busy"} className="inline-flex items-center gap-2 rounded-lg bg-blue-500/20 px-3 py-2 text-sm font-medium text-blue-100 hover:bg-blue-500/30">
      <Download size={15} />{state === "busy" ? "正在准备补丁…" : "下载已批准补丁"}
    </a>
    {message && <p role={state === "error" ? "alert" : "status"} className={`mt-2 wrap-anywhere text-xs ${state === "error" ? "text-rose-200" : "text-emerald-300"}`}>{message}</p>}
  </div>;
}
