"use client";

// Navigation is the only browser integration that differs in the portable demo.
export { default as Link } from "next/link";
export { usePathname, useRouter, useSearchParams } from "next/navigation";
export { authClient } from "@/modules/auth/client";
export const portable = false;
export const sampleRoot = "/demo";

export function navigate(url: string, replace: boolean) {
  if (url === window.location.pathname + window.location.search) return;
  if (replace) window.history.replaceState(null, "", url);
  else window.history.pushState(null, "", url);
}

export function applyFilters(params: URLSearchParams) {
  navigate(window.location.pathname + (params.size ? "?" + params : ""), true);
}
