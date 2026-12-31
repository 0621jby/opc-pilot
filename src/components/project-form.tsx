"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { Button } from "./ui/button";
import type { ProjectFields } from "@/modules/projects/schema";

const fields = [
  { key: "name", label: "项目名称", placeholder: "例如：独立开发者反馈助手", max: 100, required: true },
  { key: "goal", label: "项目目标", placeholder: "你希望帮助谁解决什么问题？", max: 3000, rows: 4, required: true },
  { key: "description", label: "项目描述", placeholder: "补充背景、使用场景或当前进展", max: 3000, rows: 3 },
  { key: "targetUsers", label: "目标用户", placeholder: "例如：独立开发者", max: 1000 },
  { key: "techPreferences", label: "技术偏好", placeholder: "例如：TypeScript、PostgreSQL", max: 1000 },
  { key: "budgetConstraint", label: "预算约束", placeholder: "例如：每月 500 元以内", max: 500 },
  { key: "timeConstraint", label: "时间约束", placeholder: "例如：4 周内完成 MVP", max: 500 },
] as const satisfies readonly { key: keyof ProjectFields; label: string; placeholder: string; max: number; rows?: number; required?: boolean }[];

export function ProjectForm({ project }: { project?: ProjectFields & { id: string; version: number } }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const detail = project ? "/projects/" + project.id : "/projects";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError(""); setConflict(false); setBusy(true);
    const data = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const response = await fetch(project ? "/api/projects/" + project.id : "/api/projects", {
        method: project ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(project ? { action: "update", version: project.version, data } : data),
      });
      const result = await response.json();
      if (!response.ok) {
        setConflict(response.status === 409);
        setError(result.error?.message ?? "保存失败，请重试。");
        return;
      }
      router.replace("/projects/" + result.id);
      router.refresh();
    } catch { setError("暂时无法连接服务。你填写的内容仍在，可以重试。"); }
    finally { setBusy(false); }
  }

  return <form method="post" onSubmit={submit} className="panel max-w-3xl">
    <div className="grid gap-6 sm:grid-cols-2">
      {fields.map((field, index) => {
        const props = { id: field.key, name: field.key, className: "field", maxLength: field.max, required: "required" in field, defaultValue: project?.[field.key], placeholder: field.placeholder };
        return <div key={field.key} className={index < 3 ? "sm:col-span-2" : undefined}>
          <label className="field-label" htmlFor={field.key}>{field.label}{props.required && <span aria-hidden="true" className="ml-1 text-blue-300">*</span>}</label>
          {"rows" in field ? <textarea {...props} rows={field.rows} /> : <input {...props} />}
        </div>;
      })}
    </div>
    {error && <p role="alert" className="error-box mt-6">{error} {conflict && <a className="underline" href={detail}>查看当前版本</a>}</p>}
    <div className="mt-7 flex items-center gap-5 border-t border-white/8 pt-6">
      <Button disabled={busy || conflict}>{busy ? <LoaderCircle size={16} className="animate-spin" /> : <ArrowRight size={16} />}{busy ? "正在保存…" : project ? "保存修改" : "创建项目"}</Button>
      <Link className="text-sm text-slate-400 hover:text-white" href={detail}>取消</Link>
    </div>
  </form>;
}
