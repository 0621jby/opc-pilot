"use client";
import { Button } from "@/components/ui/button";
export default function WorkspaceError({ reset }: { reset: () => void }) {
  return <div className="panel py-16 text-center"><h1 className="text-xl font-semibold text-white">暂时无法加载工作区</h1><p className="my-4 text-sm text-slate-400">请检查服务连接后重试。</p><Button onClick={reset}>重新加载</Button></div>;
}
