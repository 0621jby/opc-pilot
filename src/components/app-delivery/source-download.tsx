"use client";
import { useState } from "react";
import { Download, LoaderCircle } from "lucide-react";
import { Button } from "../ui/button";

export function SourceDownload({ href }: { href: string }) {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  async function download() {
    if (busy) return; setBusy(true); setMessage(""); setFailed(false);
    try {
      const response = await fetch(href, { cache: "no-store", signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw Error((await response.json()).error?.message || "源码暂时无法下载，请刷新后重试。");
      const filename = response.headers.get("Content-Disposition")?.match(/filename="([a-z0-9_-]+\.zip)"/i)?.[1];
      if (!filename) throw Error("没有收到有效的源码文件，请重试。");
      const objectUrl = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a"); anchor.href = objectUrl; anchor.download = filename;
      document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
      setMessage(filename + " 已交给浏览器下载。");
    } catch (e) { setFailed(true); setMessage(e instanceof Error ? e.message : "下载未完成，请重试。"); }
    finally { setBusy(false); }
  }
  return <div><Button disabled={busy} onClick={() => void download()}>{busy ? <LoaderCircle size={16} className="animate-spin" /> : <Download size={16} />}{busy ? "正在准备源码…" : "下载源码 ZIP"}</Button>{message && <p className={`mt-2 text-xs ${failed ? "text-red-200" : "text-emerald-200"}`} role={failed ? "alert" : "status"}>{message}</p>}</div>;
}
