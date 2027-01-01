"use client";

import { createContext, useContext, useEffect, useState, type MouseEvent, type ReactNode } from "react";
import type { readDeal } from "@/modules/operations/queries";
import type { LeadDraft } from "@/modules/assistant/contracts";
import type { Client, Deal, Entry, Operation, Quote, Snapshot } from "@/modules/operations/model";
import { pageOf, sampleEntries, type ActionItem, type DealSummary, type Filters, type FinancePage, type HistoryPage, type Portfolio } from "@/modules/operations/report";
import { route, type Destination } from "./navigation";
import { sampleRoot } from "@/components/operations/platform";

export type Detail = Awaited<ReturnType<typeof readDeal>>;
export type QuickIntent = "follow" | "quote" | "finish" | "submit" | "collection" | "receipt" | "draft" | "accept" | "addMilestone";
export type QuickPanel = { kind: "quick"; intent: QuickIntent; dealId: string; version: number; targetId: string;
  clientVersion?: number; proposal?: string[]; milestoneTitle?: string;
  onMilestoneSaved?: (result: SaveResult, title: string) => void };
export type DialogState =
  | QuickPanel | { kind: "statement"; clientId: string }
  | { kind: "finish"; deal: Deal; milestoneId: string }
  | { kind: "collection"; deal: Deal; installmentId: string }
  | { kind: "splitReceipt"; deal: Deal }
  | { kind: "search" } | { kind: "reset" } | { kind: "newClient" }
  | { kind: "editClient"; client: Client }
  | { kind: "newDeal"; clientId?: string; lead?: LeadDraft }
  | { kind: "compare"; deal: Deal }
  | { kind: "quoteSheet"; quote: Quote }
  | { kind: "handover"; deal: Deal }
  | { kind: "editLead" | "quote" | "sign" | "lose" | "reopen" | "addMilestone" | "follow" |
      "submit" | "accept" | "revise" | "cost"; deal: Deal; proposal?: string[]; milestoneTitle?: string }
  | { kind: "reschedule"; deal: Deal; target: "delivery" | "milestone" | "installment"; targetId: string }
  | { kind: "receipt"; deal: Deal; installmentId: string }
  | { kind: "reverse"; deal: Deal; entry: Entry }
  | { kind: "draft"; deal: Deal; installmentId?: string };

export type SaveResult = { summary: string; clientId: string; dealId: string | null; version: number };
type Context = {
  name: string; book: Portfolio; sample?: Snapshot; location: Destination; token: number;
  clients: Map<string, Client>; deals: Map<string, DealSummary>; queue: ActionItem[];
  go: (destination: Destination, replace?: boolean) => void;
  open: (dialog: DialogState | null) => void;
  notice: (message: string) => void;
  reload: () => Promise<void>;
  save: (input: Operation, requestId: string) => Promise<SaveResult>;
};
export const DeskContext = createContext<Context | null>(null);
export function useDesk() {
  const ctx = useContext(DeskContext);
  if (!ctx) throw new Error("Missing workspace.");
  return ctx;
}
export function Nav({ to, children, className, label, title }: {
  to: Destination; children: ReactNode; className?: string; label?: string; title?: string;
}) {
  const { go, sample } = useDesk();
  function visit(event: MouseEvent<HTMLAnchorElement>) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault(); go(to);
  }
  return <a href={route(sample ? sampleRoot : "/dashboard", to)} className={className} onClick={visit} aria-label={label} title={title}>{children}</a>;
}

export class DeskError extends Error {
  constructor(message: string, public code = "") { super(message); }
}
export async function request<T>(query: string, options?: RequestInit): Promise<T> {
  const timeout = AbortSignal.timeout(20000);
  const signal = options?.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
  const r = await fetch("/api/operations" + query, { cache: "no-store", ...options, signal });
  if (r.status === 401) {
    window.location.replace("/login");
    throw new DeskError("登录已过期，请重新登录。");
  }
  // A server/proxy error does not prove the write failed before commit.
  if (options?.method === "POST" && r.status >= 500) throw new DeskError("未能确认保存结果。可以原样重试，系统会防止重复记账。", "RETRY");
  const data = await r.json();
  if (!r.ok) throw new DeskError(data.error?.message ?? "请求失败，请重试。", data.error?.code);
  return data as T;
}

export function queryFor(part: "deal" | "history" | "ledger" | "export", filters: Filters) {
  const params = new URLSearchParams({ part });
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, String(value));
  return "?" + params;
}

function useRecord<T>(query: string, preview: (state: Snapshot) => T | undefined) {
  const { token, sample } = useDesk();
  const [attempt, retry] = useState(0);
  const [last, setLast] = useState<{ key: string; item?: T; error?: string }>();
  const key = query + "-" + token + "-" + attempt;
  useEffect(() => {
    if (sample) return;
    const controller = new AbortController();
    request<T>(query, { signal: controller.signal }).then((item) => {
      if (!controller.signal.aborted) setLast({ key, item });
    }).catch((error) => {
      if (!controller.signal.aborted) setLast({ key, error: error instanceof DeskError ? error.message : "无法加载，请检查连接。" });
    });
    return () => controller.abort();
  }, [key, query, sample]);
  const item = sample ? preview(sample) : last?.key === key ? last.item : undefined;
  const error = sample ? !item && "未找到示例记录。" : last?.key === key && last.error;
  const fallback = error ? <div className="op-empty" role="alert"><p>{error}</p><button type="button" className="op-btn" onClick={() => retry((i) => i + 1)}>重试</button><Nav to={{ view: "home" }} className="op-link">返回工作台</Nav></div>
    : <div className="op-skeleton" role="status" aria-label="正在加载"><span/><span/><span/></div>;
  return { item, fallback };
}
export function useDetail(dealId: string) {
  return useRecord<Detail>(queryFor("deal", { dealId, page: 1 }), (state) => {
    const deal = state.deals.find((d) => d.id === dealId);
    const client = state.clients.find((c) => c.id === deal?.clientId);
    return deal && client && { deal, client, project: null };
  });
}
export function useHistory(filters: Filters) {
  return useRecord<HistoryPage>(queryFor("history", filters), (state) => pageOf(state.events.filter((e) =>
    (!filters.dealId || e.dealId === filters.dealId) && (!filters.clientId || e.clientId === filters.clientId),
  ), filters.page));
}
export function useLedger(filters: Filters) {
  return useRecord<FinancePage>(queryFor("ledger", filters), (state) => {
    const rows = sampleEntries(state, filters);
    const totals = { receipt: 0, cost: 0 };
    for (const e of rows) totals[e.flow] += e.amount;
    return { ...pageOf(rows, filters.page), ...totals };
  });
}
