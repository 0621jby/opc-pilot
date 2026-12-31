import Link from "next/link";
import { FolderSearch } from "lucide-react";

export default function ProjectNotFound() {
  return <div className="panel py-16 text-center"><FolderSearch size={32} className="mx-auto mb-4 text-slate-400" /><h1 className="text-xl font-semibold text-white">找不到此项目</h1><p className="my-4 text-sm text-slate-400">项目可能已删除，或你没有访问权限。</p><Link className="secondary-link" href="/projects">返回项目列表</Link></div>;
}
