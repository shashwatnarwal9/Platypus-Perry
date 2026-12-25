import { type ClassValue, clsx } from "clsx";
import * as React from "react";
import { extendTailwindMerge } from "tailwind-merge";

// tailwind-merge must know our theme's names, or it reads `text-body-sm` as a colour and drops it beside `text-muted`.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ["display-xl", "display-lg", "headline-md", "headline-sm", "number-xl", "number-lg", "number-md", "body-lg", "body-md", "body-sm", "table", "label-caps", "button", "mono-sm", "hand-lg", "hand-md", "hand-sm", "hindi-md", "tamil-md"],
      font: ["display", "headline", "number", "body", "table", "label", "button", "mono", "hand", "hindi", "tamil"],
      shadow: ["hard", "hard-lg", "paper"],
      radius: ["phone"],
      animate: ["live", "flash"],
    },
  },
});

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

export const REPO = "https://github.com/shashwatnarwal9/platypus-perry";

const load = <T>(key: string, initial: T): T => {
  if (!key) return initial;
  try {
    const s = sessionStorage.getItem(key);
    return s === null ? initial : (JSON.parse(s) as T);
  } catch {
    return initial;
  }
};

// useState that outlives the page: kept per tab in sessionStorage, so switching pages keeps what was typed or picked.
// A new key reads that key's value; the key "" keeps the value in memory only.
export function useSessionState<T>(key: string, initial: T) {
  const [s, setS] = React.useState(() => ({ key, value: load(key, initial) }));
  const cur = s.key === key ? s : { key, value: load(key, initial) };
  if (cur !== s) setS(cur);
  React.useEffect(() => {
    if (!cur.key) return;
    try {
      sessionStorage.setItem(cur.key, JSON.stringify(cur.value));
    } catch {
      /* storage full or off: memory only */
    }
  }, [cur.key, cur.value]);
  const set = React.useCallback((v: T | ((prev: T) => T)) => setS((p) => ({ key: p.key, value: typeof v === "function" ? (v as (prev: T) => T)(p.value) : v })), []);
  return [cur.value, set] as const;
}
