// Live updates (section 12): the server sends the ids that changed and the pages refetch. If the stream drops, or the
// server has no LISTEN, every query refetches every 15 s instead. `changedAt` feeds the Queue's fading highlight.
import type { QueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";

let live = false;
const changedAt = new Map<string, number>();
const listeners = new Set<() => void>();
const set = (v: boolean) => {
  live = v;
  for (const l of listeners) l();
};
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};
export const useLiveState = () => useSyncExternalStore(subscribe, () => live);
export const justChanged = (id: string | null, now = Date.now()) => (id ? now - (changedAt.get(id) ?? 0) < 2_000 : false);

export function useLiveUpdates(qc: QueryClient, on: boolean) {
  useEffect(() => {
    if (!on) return;
    let poll: ReturnType<typeof setInterval> | undefined;
    const startPoll = () => {
      set(false);
      poll ??= setInterval(() => {
        if (!document.hidden) void qc.invalidateQueries();
      }, 15_000);
    };
    const stopPoll = () => {
      clearInterval(poll);
      poll = undefined;
    };
    const es = new EventSource("/api/console/events");
    es.addEventListener("hello", (e) => {
      if ((JSON.parse((e as MessageEvent).data) as { live: boolean }).live) {
        stopPoll();
        set(true);
        void qc.invalidateQueries(); // anything missed while the stream was down
      } else startPoll();
    });
    es.addEventListener("changed", (e) => {
      const { ids } = JSON.parse((e as MessageEvent).data) as { ids: string[] };
      const now = Date.now();
      for (const id of ids) changedAt.set(id, now);
      void qc.invalidateQueries({ queryKey: ["queue"] });
      void qc.invalidateQueries({ queryKey: ["live"] });
      void qc.invalidateQueries({ queryKey: ["metrics"] });
      void qc.invalidateQueries({ queryKey: ["calls"] }); // Ring Rescue: the calls table notifies too (migration 0007)
      for (const id of ids) void qc.invalidateQueries({ queryKey: ["conv", id] });
      // A customer's chat and tracking open in the console (the Customers page) go by token, not id: refetch whichever is open.
      void qc.invalidateQueries({ queryKey: ["chat"] });
      void qc.invalidateQueries({ queryKey: ["track"] });
    });
    es.onerror = startPoll; // EventSource reconnects on its own; its next hello stops the poll
    return () => {
      es.close();
      stopPoll();
      set(false);
    };
  }, [qc, on]);
}
