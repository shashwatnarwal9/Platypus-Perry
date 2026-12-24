// The three ways in (the user's ask, 24 Dec): picked on Home and kept per tab. Each mode sees only its own
// pages, and a page of another mode offers the switch. ponytail: a view, not access control. Nobody signs in, so anyone
// can pick any mode and the server doesn't check it.
import { useSyncExternalStore } from "react";
import { lastUrl } from "./router";

export type Mode = "customer" | "desk" | "ops";
export interface Tab {
  to: string;
  label: string;
  also?: string[]; // other paths under this tab
}
export const MODES: Record<Mode, { label: string; nav: Tab[] }> = {
  customer: { label: "Customer", nav: [{ to: "/customers", label: "Customers" }] },
  desk: {
    label: "Desk team",
    nav: [
      { to: "/queue", label: "Queue", also: ["/c/"] },
      { to: "/calls", label: "Ring Rescue" },
      { to: "/live", label: "Live tracking" },
    ],
  },
  ops: {
    label: "Ops head",
    nav: [
      { to: "/metrics", label: "Metrics" },
      { to: "/live", label: "Live tracking" },
      { to: "/brands", label: "Brands" },
    ],
  },
};

// The modes a console page is for. A visitor with no mode yet takes the first.
export const modesFor = (path: string): Mode[] =>
  path === "/customers" ? ["customer"] : path === "/metrics" || path === "/brands" ? ["ops"] : path === "/live" || path === "/ui" || /^\/c\/[^/]+\/report$/u.test(path) ? ["ops", "desk"] : ["desk"];

// Each tab keeps its own mode, so a customer's tab and the desk's can sit side by side; a new tab starts in the mode
// picked last. Storage off: each page takes its own mode.
const listeners = new Set<() => void>();
const get = (s: () => Storage) => {
  try {
    return s().getItem("mode");
  } catch {
    return null;
  }
};
const read = (): Mode | null => {
  const m = get(() => sessionStorage) ?? get(() => localStorage);
  return m === "customer" || m === "desk" || m === "ops" ? m : null;
};
export function setMode(m: Mode) {
  for (const s of [() => sessionStorage, () => localStorage]) {
    try {
      s().setItem("mode", m);
    } catch {
      /* storage off */
    }
  }
  for (const l of listeners) l();
}
export const useMode = () =>
  useSyncExternalStore((cb) => {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  }, read);

// Where a mode starts, as it was left: the customer you were on the Customers page, the Queue's filters, the metrics.
const START: Record<Mode, string> = { customer: "/customers", desk: "/queue", ops: "/metrics" };
export const startOf = (m: Mode) => lastUrl(START[m]);
