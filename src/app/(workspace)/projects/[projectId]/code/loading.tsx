import { LoaderCircle } from "lucide-react";

export default function Loading() {
  return <div role="status" className="panel flex items-center gap-3 py-12 text-sm text-slate-300">
    <LoaderCircle size={19} className="animate-spin text-blue-300" />正在打开代码工作台…
  </div>;
}
