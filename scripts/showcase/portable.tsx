import { useSyncExternalStore, type ComponentProps } from "react";

export const portable = true;
export const sampleRoot = "#";
const updated = "opc:location";
function listen(update: () => void) {
  const names = ["hashchange", "popstate", updated];
  names.forEach((name) => window.addEventListener(name, update));
  return () => names.forEach((name) => window.removeEventListener(name, update));
}
export function useSearchParams() {
  const fragment = useSyncExternalStore(listen, () => window.location.hash);
  return new URLSearchParams(fragment.slice(1));
}

export function navigate(url: string, replace: boolean) {
  if (!url.startsWith("#") || url === window.location.hash) return;
  if (replace) history.replaceState(null, "", url);
  else history.pushState(null, "", url);
  window.dispatchEvent(new Event(updated));
}
export function applyFilters(params: URLSearchParams) {
  navigate(sampleRoot + (params.size ? "?" + params : ""), true);
}

// Account-only components never render for a sample. Do not package their
// router, session client or server endpoints into a local file.
export const usePathname = () => sampleRoot;
export const useRouter = () => ({ push: (url: string) => navigate(url, false) });
export const authClient = { signOut: async () => ({ error: true }) };
export function Link({ href, ...props }: ComponentProps<"a">) {
  return href?.startsWith("#") ? <a {...props} href={href}/> : null;
}
