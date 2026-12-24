// The whole router: the path as an external store, navigate(), <Link>, and a pattern match. History API only.
import type * as React from "react";
import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
// Each page's last query string, so the top bar goes back to a page as it was left: the Queue's filters, the
// customer you were, the brand that was open. Per tab, like the history it follows.
const remember = () => {
  try {
    sessionStorage.setItem(`page:${location.pathname}`, location.search);
  } catch {
    /* storage off: the links go to the bare page */
  }
};
const notify = () => {
  remember();
  for (const l of listeners) l();
};
if (typeof window !== "undefined") {
  window.addEventListener("popstate", notify);
  remember();
}
// The path this page load started on: Home offers the walkthrough only to a visit that starts there.
export const entryPath = typeof window === "undefined" ? "" : location.pathname;
export const lastUrl = (path: string) => {
  try {
    return path + (sessionStorage.getItem(`page:${path}`) ?? "");
  } catch {
    return path;
  }
};

export function navigate(to: string, o: { replace?: boolean } = {}) {
  if (to === location.pathname + location.search) return;
  history[o.replace ? "replaceState" : "pushState"](null, "", to);
  window.scrollTo(0, 0);
  notify();
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};
export const usePath = () => useSyncExternalStore(subscribe, () => location.pathname);
export const useSearch = () => new URLSearchParams(useSyncExternalStore(subscribe, () => location.search));

// "/c/:id/report" against "/c/42/report" gives { id: "42" }; no match gives null.
export function match(pattern: string, path: string): Record<string, string> | null {
  const p = pattern.split("/");
  const s = path.replace(/\/+$/u, "").split("/");
  if (p.length !== s.length) return null;
  const out: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    const a = p[i] as string;
    const b = s[i] as string;
    if (a.startsWith(":")) out[a.slice(1)] = decodeURIComponent(b);
    else if (a !== b) return null;
  }
  return out;
}

export function Link({ to, onClick, ...props }: React.ComponentProps<"a"> & { to: string }) {
  return (
    <a
      href={to}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(to);
      }}
      {...props}
    />
  );
}
