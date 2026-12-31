"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { artifactLabels, type DeliverableType } from "@/modules/agents/contracts";
import { sendJson } from "@/lib/client-request";

type Draft = { versionId: string; version: number; summary: string; sections: { heading: string; body: string }[] };
export function ArtifactEditor({ projectId, artifactId, draft }: { projectId: string; artifactId?: string; draft?: Draft }) {
  const router = useRouter();
  const base = "/projects/" + projectId + "/artifacts";
  const [sections, setSections] = useState(() => (draft?.sections ?? [{ heading: "正文", body: "" }]).map((row, index) => ({ ...row, key: "initial-" + index })));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    const data = new FormData(event.currentTarget);
    const document = { summary: data.get("summary"), sections: sections.map(({ heading, body }) => ({ heading, body })) };
    try {
      if (draft && artifactId) {
        const saved = await sendJson<{ version: number }>("/api" + base + "/" + artifactId, "PATCH", { baseVersionId: draft.versionId, document });
        router.push(base + "/" + artifactId + "?v=" + saved.version);
      } else {
        const saved = await sendJson<{ id: string }>("/api" + base, "POST", { title: data.get("title"), type: data.get("type"), document });
        router.push(base + "/" + saved.id);
      }
      router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "保存失败，请稍后重试。"); }
    finally { setBusy(false); }
  }

  return <form method="post" onSubmit={submit} className="space-y-4">
    {!draft && <div className="grid gap-3 sm:grid-cols-2">
      <div><label className="field-label" htmlFor="artifact-title">成果名称</label><input className="field" id="artifact-title" name="title" maxLength={160} required /></div>
      <div><label className="field-label" htmlFor="artifact-type">类型</label><select className="field" id="artifact-type" name="type" defaultValue={"prd" satisfies DeliverableType}>
        {Object.entries(artifactLabels).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
      </select></div>
    </div>}
    <div><label className="field-label" htmlFor="artifact-summary">摘要</label><textarea className="field" id="artifact-summary" name="summary" rows={2} maxLength={1200} defaultValue={draft?.summary} required /></div>
    {sections.map((section, index) => <fieldset key={section.key} className="rounded-xl border border-white/10 p-4">
      <legend className="px-2 text-sm text-slate-300">章节 {index + 1}</legend>
      <label className="field-label" htmlFor={"heading-" + section.key}>章节名称</label>
      <input className="field" id={"heading-" + section.key} value={section.heading} maxLength={100} required
        onChange={(event) => setSections((rows) => rows.map((row) => row.key === section.key ? { ...row, heading: event.target.value } : row))} />
      <label className="field-label mt-3" htmlFor={"body-" + section.key}>正文</label>
      <textarea className="field" id={"body-" + section.key} rows={4} value={section.body} maxLength={4000} required
        onChange={(event) => setSections((rows) => rows.map((row) => row.key === section.key ? { ...row, body: event.target.value } : row))} />
      {sections.length > 1 && <button type="button" className="mt-2 text-sm text-red-200" onClick={() => setSections((rows) => rows.filter((row) => row.key !== section.key))}>移除此章节</button>}
    </fieldset>)}
    {error && <p role="alert" className="error-box">{error}</p>}
    <div className="flex flex-wrap gap-3">
      <Button disabled={busy}>{busy ? "正在保存…" : draft ? "保存为新版本" : "保存成果"}</Button>
      {sections.length < 8 && <Button type="button" variant="outline" onClick={() => setSections((rows) => [...rows, { heading: "", body: "", key: crypto.randomUUID() }])}>添加章节</Button>}
    </div>
  </form>;
}

export function ArtifactCopy({ projectId, artifactId, versionId }: { projectId: string; artifactId: string; versionId: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function copy() {
    setError(""); setBusy(true);
    try {
      const base = "/projects/" + projectId + "/artifacts";
      const result = await sendJson<{ id: string }>("/api" + base + "/" + artifactId, "POST", { versionId });
      router.push(base + "/" + result.id);
      router.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "复制失败。"); }
    finally { setBusy(false); }
  }
  return <div><Button type="button" variant="outline" disabled={busy} onClick={() => void copy()}>复制版本</Button>{error && <p role="alert" className="error-box mt-2">{error}</p>}</div>;
}
