import Link from "next/link";
import { ArrowUpRight, ClipboardCheck, ListTodo } from "lucide-react";
import { getDatabase } from "@/lib/db.server";
import { requirePageUser } from "@/modules/auth/session.server";
import { listOpenTasks } from "@/modules/workflows/read";
import { taskStatusLabels } from "@/modules/workflows/labels";

export async function TaskInbox({ approvals = false }: { approvals?: boolean }) {
  const user = await requirePageUser();
  const items = await listOpenTasks(getDatabase(), user.id, approvals);
  const Icon = approvals ? ClipboardCheck : ListTodo;
  return <>
    <div className="page-heading"><h1>{approvals ? "审批中心" : "任务中心"}</h1>
      <p>{approvals ? "审核项目成果的当前版本。" : "查看各项目的任务状态、优先级和执行记录。"}</p>
    </div>
    <section className="panel">
      {items.length ? <ul className="divide-y divide-white/8">
        {items.map((item) => <li key={item.id}>
          <Link href={"/projects/" + item.projectId + "/workflows/" + item.workflowId + "#task-" + item.id} className="flex flex-wrap items-center justify-between gap-2 py-4 hover:text-blue-200">
            <div className="min-w-0"><p className="font-medium text-white">{item.title}</p><p className="mt-1 wrap-anywhere text-xs text-slate-400">{item.workflow.project.name} · {item.agent.name}{item.workflow.mode === "mock" ? " · 演示" : ""}</p></div>
            <p className="flex items-center gap-2 text-xs text-slate-300">{!approvals && "优先级 " + item.priority + " · "}{item.inputsValid ? taskStatusLabels[item.status] : "输入已过时"}<ArrowUpRight size={15} /></p>
          </Link>
        </li>)}
      </ul> : <div className="py-10 text-center"><Icon className="mx-auto mb-4 text-slate-500" size={30} /><p className="text-sm text-slate-300">{approvals ? "暂无待审批的成果。" : "暂无任务，先从项目启动工作流。"}</p></div>}
    </section>
  </>;
}
