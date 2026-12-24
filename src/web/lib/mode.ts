// The three ways in (the user's ask, 24 Dec): picked on Home and kept in this browser. Each mode sees only its own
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
  customer: { label: "Customer", nav: [] },
  desk: {
    label: "Desk team",
    nav: [
      { to: "/queue", label: "Queue", also: ["/c/"] },
      { to: "/live", label: "Live tracking" },
      { to: "/try", label: "Try it" },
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
  path === "/metrics" || path === "/brands" ? ["ops"] : path === "/live" || path === "/ui" || /^\/c\/[^/]+\/report$/u.test(path) ? ["ops", "desk"] : ["desk"];

const listeners = new Set<() => void>();
const stored = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // storage off: each page takes its own mode
  }
};
const store = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage off: memory only, so the next page takes its own mode */
  }
};
const read = (): Mode | null => {
  const m = stored("mode");
  return m === "customer" || m === "desk" || m === "ops" ? m : null;
};
export function setMode(m: Mode) {
  store("mode", m);
  for (const l of listeners) l();
}
export const useMode = () =>
  useSyncExternalStore((cb) => {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  }, read);

// The customer's own test parcel, so coming back as the customer opens the same chat.
export const setCustomerChat = (token: string) => store("customer:chat", token);
// Where a mode starts: the Desk team's queue and the Ops head's metrics as they were left, the customer's chat.
export function startOf(m: Mode): string | null {
  if (m === "desk") return lastUrl("/queue");
  if (m === "ops") return lastUrl("/metrics");
  const token = stored("customer:chat");
  return token ? `/chat/${token}` : null;
}
