import Link from "next/link";

const sections = [
  ["", "概览"], ["/workflows", "工作流"], ["/artifacts", "成果"], ["/app", "应用交付"], ["/code", "代码工作台"], ["/brain", "项目大脑"], ["/knowledge", "知识库"],
] as const;

export function ProjectNav({ id, current }: { id: string; current: typeof sections[number][0] }) {
  return <nav aria-label="项目导航" className="mb-7 flex flex-wrap gap-1 border-b border-white/10">
    {sections.map(([path, name]) => <Link key={name} href={"/projects/" + id + path} aria-current={path === current ? "page" : undefined}
      className={path === current ? "border-b-2 border-blue-400 px-3 py-3 text-sm font-medium text-blue-200" : "px-3 py-3 text-sm text-slate-400 hover:text-white"}>{name}</Link>)}
  </nav>;
}
