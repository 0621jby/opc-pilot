"use client";

import { applyFilters, useSearchParams } from "@/components/operations/platform";

// Persist only structured filters and opaque IDs in navigation history. Client
// names, contact details and typed search text stay out of the address bar.
export function useListState() {
  const params = useSearchParams();
  const current = Number(params.get("page") || "1");
  const page = Number.isInteger(current) && current > 0 && current <= 100000 ? current : 1;
  function update(changes: Record<string, string | number | undefined>) {
    const next = new URLSearchParams(params.toString());
    next.delete("page");
    for (const [key, value] of Object.entries(changes)) {
      if (!value || (key === "page" && value === 1)) next.delete(key);
      else next.set(key, String(value));
    }
    applyFilters(next);
  }
  return { params, page, update, setPage: (page: number) => update({ page }) };
}
export function validPage(page: number, count: number, size: number) {
  return Math.max(1, Math.min(page, Math.ceil(count / size)));
}
