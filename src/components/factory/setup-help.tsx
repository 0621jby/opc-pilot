import Link from "next/link";
import { CommandCopy } from "./command-copy";
import type { CodexSetup } from "@/modules/software-factory/setup";

export function SetupHelp({ status }: { status: CodexSetup }) {
  if (status === "saved" || status === "demo") return null;
  if (status === "login_required") return <div className="space-y-2 text-sm leading-6 text-slate-300">
    <p>在 PowerShell 运行下面的命令，用 ChatGPT 账号授权本机 Codex。授权完成后刷新工作台。</p>
    <CommandCopy command="pnpm workbench:login" />
    <p className="text-xs text-slate-400">如果浏览器授权没有回到终端，可以运行 <code>pnpm workbench:login --device</code>。</p>
  </div>;
  if (status === "off") return <div className="space-y-2 text-sm leading-6 text-slate-300">
    <p>先运行 <code>pnpm db:local</code>，再开一个 PowerShell 启动工作台。</p>
    <CommandCopy command="pnpm workbench:start" />
  </div>;
  if (status === "cli_missing") return <p className="text-sm leading-6 text-slate-300">安装 Windows 版 Codex 后重启工作台。已经安装时，运行 <code>pnpm workbench:check</code> 核对本机配置。</p>;
  if (status === "windows_required") return <p className="text-sm leading-6 text-slate-300">真实代码执行需要支持隔离运行的 Windows 环境。可以用 <code>pnpm workbench:start --demo</code> 体验工作台。</p>;
  if (status === "version_mismatch") return <p className="text-sm leading-6 text-slate-300">当前 Codex 版本与工作台配置不同。运行 <code>pnpm workbench:check</code> 查看已安装版本和工作台需要的版本。</p>;
  return <p className="text-sm leading-6 text-slate-300">本机仓库授权配置有误。运行 <code>pnpm workbench:check</code> 检查配置。<Link href="/system" className="text-blue-200 underline">查看环境状态</Link></p>;
}
