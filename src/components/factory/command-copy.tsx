"use client";

import { useState } from "react";
import { Copy } from "lucide-react";

export function CommandCopy({ command, label = "复制命令" }: { command: string; label?: string }) {
  const [result, setResult] = useState("");
  return <div className="rounded-lg border border-white/10 bg-slate-950/35 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <code className="min-w-0 break-all text-xs leading-6 text-slate-200">{command}</code>
      <button type="button" onClick={async () => {
        try {
          await navigator.clipboard.writeText(command);
          setResult("已复制，可以粘贴到 PowerShell。");
        } catch { setResult("请选中上方命令并复制。"); }
      }} className="secondary-link gap-1.5 px-2 py-1.5 text-xs"><Copy size={13} />{label}</button>
    </div>
    {result && <p role="status" className="mt-1 text-xs text-blue-200">{result}</p>}
  </div>;
}
