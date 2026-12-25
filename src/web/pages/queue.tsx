// The Queue: live list, filters kept in the URL, AWB search, the 30-minute and 2-hour marks,
// needs-a-person first. Virtualised for 2,000 rows. Arrow keys move, Enter opens, T takes over.
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Globe, Phone, Search, Send, X } from "lucide-react";
import * as React from "react";
import { DISPLAY_LABEL, LANG_LABEL, type QueueRow, REASON_LABEL, SOURCE_LABEL } from "../../core/view";
import { Empty, ErrorState, Loading } from "../components/states";
import { AlertTag, LangTag, PhaseTag } from "../components/tags";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import { api, errorText } from "../lib/api";
import { justChanged } from "../lib/live";
import { navigate, useSearch } from "../lib/router";
import { age, rupees } from "../lib/time";
import { cn } from "../lib/utils";

interface QueueRes {
  rows: QueueRow[];
  total: number;
  needsPerson: number;
  brands: string[];
}
const FILTERS = ["phase", "reason", "brand", "lang", "source", "channel"] as const;
type Filter = (typeof FILTERS)[number];
const LABEL: Record<Filter, string> = { phase: "Phase", reason: "Reason", brand: "Brand", lang: "Language", source: "Source", channel: "Channel" };
const CHANNELS: Record<string, string> = { web: "Web", telegram: "Telegram", phone: "Phone" };
// A cell too narrow for its text fades out at the edge: one line, never "…".
const FADE = "overflow-hidden whitespace-nowrap [mask-image:linear-gradient(to_right,black_85%,transparent)]";
const PHASES = Object.fromEntries(Object.entries(DISPLAY_LABEL).filter(([k]) => k !== "closed"));
const COLS = [
  ["Customer", "w-[132px]"],
  ["Brand", "w-[160px]"],
  ["Reason", "w-[136px]"],
  ["Language", "w-[100px]"],
  ["Phase", "w-[146px]"],
  ["Last message", ""],
  ["Age", "w-[236px]"],
  ["Attempt", "w-[76px] text-right"],
  ["COD", "w-[84px] text-right"],
  ["Channel", "w-[80px] text-center"],
] as const;

const SOURCES = Object.fromEntries(Object.entries(SOURCE_LABEL).filter(([k]) => k !== "eval")); // the desk never sees eval

export function Queue() {
  const params = useSearch();
  const qs = params.toString();
  const q = useQuery({ queryKey: ["queue", qs], queryFn: () => api<QueueRes>(`/api/console/queue?${qs}`), placeholderData: keepPreviousData });
  const [notice, setNotice] = React.useState<string | null>(null);
  React.useEffect(() => {
    document.title = "Queue · Dellivery NDR Rescue";
  }, []);
  const set = (k: string, v: string) => {
    const p = new URLSearchParams(location.search);
    if (v) p.set(k, v);
    else p.delete(k);
    navigate(`/queue${p.size ? `?${p}` : ""}`, { replace: true });
  };
  const options: Record<Filter, Record<string, string>> = {
    phase: PHASES,
    reason: REASON_LABEL,
    brand: Object.fromEntries((q.data?.brands ?? []).map((b) => [b, b])),
    lang: LANG_LABEL,
    source: SOURCES,
    channel: CHANNELS,
  };
  const active = FILTERS.filter((f) => params.get(f));
  const typed = q.data?.rows.filter((r) => r.source === "simulated").length ?? 0;
  const takeOver = async (row: QueueRow) => {
    if (!row.id) return;
    try {
      await api(`/api/console/conversations/${row.id}/takeover`, {});
      navigate(`/c/${row.id}`);
    } catch (e) {
      setNotice(errorText(e));
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="font-display text-display-lg">Queue</h1>
        <p className="text-muted">
          {q.data ? `${q.data.total} in the queue · ${q.data.needsPerson} ${q.data.needsPerson === 1 ? "needs" : "need"} a person${typed > 0 ? ` · on ${typed} we typed the customer's replies` : ""}` : " "}
        </p>
      </div>
      <search className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <NativeSelect key={f} aria-label={LABEL[f]} value={params.get(f) ?? ""} onChange={(e) => set(f, e.target.value)} className="h-10 [field-sizing:content]">
            <NativeSelectOption value="">{LABEL[f]}: All</NativeSelectOption>
            {Object.entries(options[f]).map(([v, l]) => (
              <NativeSelectOption key={v} value={v}>
                {LABEL[f]}: {l}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        ))}
        <AwbSearch value={params.get("q") ?? ""} onChange={(v) => set("q", v)} />
        {(active.length > 0 || params.get("q")) && (
          <button type="button" className="cursor-pointer font-label font-semibold text-blue hover:underline" onClick={() => navigate("/queue", { replace: true })}>
            Clear
          </button>
        )}
      </search>
      {active.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {active.map((f) => (
            <button key={f} type="button" onClick={() => set(f, "")} className="flex cursor-pointer items-center gap-1 rounded-full bg-ink px-3 py-1 font-label text-body-sm font-semibold text-on-ink" aria-label={`Remove the ${LABEL[f]} filter`}>
              {LABEL[f]}: {options[f][params.get(f) ?? ""] ?? params.get(f)}
              <X className="size-3.5" aria-hidden />
            </button>
          ))}
        </div>
      )}
      {notice && (
        <p role="status" className="rounded-md bg-note-butter px-4 py-2 text-body-sm">
          {notice}
        </p>
      )}
      <div className="rounded-md border-2 border-ink bg-surface-card shadow-hard">
        {q.isPending ? <Loading rows={8} label="Loading the queue" /> : q.isError ? <ErrorState error={q.error} retry={() => q.refetch()} /> : <Rows rows={q.data.rows} filtered={active.length > 0 || Boolean(params.get("q"))} onTakeOver={takeOver} />}
      </div>
      <p className="font-hand text-hand-sm text-mustard">↑ ↓ move · Enter opens · T takes over</p>
    </div>
  );
}

function AwbSearch({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [v, setV] = React.useState(value);
  React.useEffect(() => {
    setV(value);
  }, [value]);
  React.useEffect(() => {
    const t = setTimeout(() => v !== value && onChange(v.trim()), 250);
    return () => clearTimeout(t);
  }, [v, value, onChange]);
  return (
    <label className="flex h-10 min-w-[200px] flex-1 items-center gap-2 rounded-md border-2 border-ink bg-surface-card px-3">
      <Search className="size-4 text-muted" strokeWidth={1.75} aria-hidden />
      <input value={v} onChange={(e) => setV(e.target.value)} placeholder="Search AWB" aria-label="Search AWB" className="h-full min-w-0 flex-1 bg-transparent font-mono text-mono-sm outline-none placeholder:font-body placeholder:text-muted" />
    </label>
  );
}

function Rows({ rows, filtered, onTakeOver }: { rows: QueueRow[]; filtered: boolean; onTakeOver: (r: QueueRow) => void }) {
  const box = React.useRef<HTMLDivElement>(null);
  const [sel, setSel] = React.useState(0);
  const v = useVirtualizer({ count: rows.length, getScrollElement: () => box.current, estimateSize: () => 40, overscan: 12 });
  const items = v.getVirtualItems();
  const top = items[0]?.start ?? 0;
  const bottom = v.getTotalSize() - (items.at(-1)?.end ?? 0);
  const now = Date.now();
  const focusRow = (i: number) => {
    const n = Math.max(0, Math.min(rows.length - 1, i));
    setSel(n);
    v.scrollToIndex(n, { align: "auto" });
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(`[data-row="${n}"]`)?.focus());
  };
  const open = (r: QueueRow | undefined) => r?.id && navigate(`/c/${r.id}`);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLElement && e.target.tagName !== "TR") return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      focusRow(sel + (e.key === "ArrowDown" ? 1 : -1));
    } else if (e.key === "Enter") open(rows[sel]);
    else if (e.key === "t" || e.key === "T") {
      const r = rows[sel];
      if (r) onTakeOver(r);
    }
  };
  if (rows.length === 0) return <Empty title={filtered ? "No rows match these filters" : "Nothing in the queue"}>{filtered ? "Clear a filter to see more." : "New failed deliveries show up here as the TMS reports them."}</Empty>;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the Queue keys, delegated from the focused row (each <tr> takes focus)
    <div ref={box} className="max-h-[calc(100vh-330px)] min-h-[240px] overflow-auto" onKeyDown={onKey}>
      <table className="w-full table-fixed border-collapse text-table">
        <colgroup>
          {COLS.map(([h, w]) => (
            <col key={h} className={w.split(" ")[0]} />
          ))}
        </colgroup>
        <thead className="sticky top-0 z-10 bg-surface-sunken">
          <tr className="h-10 border-b-2 border-ink">
            {COLS.map(([h, w]) => (
              <th key={h} scope="col" className={cn("whitespace-nowrap px-3 text-left font-label text-label-caps text-muted uppercase", w.split(" ").slice(1).join(" "), !w && FADE)}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {top > 0 && <tr aria-hidden style={{ height: top }} />}
          {items.map((it) => {
            const r = rows[it.index] as QueueRow;
            const person = r.phase === "needs_person";
            return (
              <tr
                key={r.ndrId}
                data-row={it.index}
                tabIndex={it.index === sel ? 0 : -1}
                aria-selected={it.index === sel}
                onClick={() => {
                  setSel(it.index);
                  open(r);
                }}
                onFocus={() => setSel(it.index)}
                className={cn("h-10 border-b border-hairline outline-none hover:bg-surface-sunken focus-visible:bg-note-sky", r.id ? "cursor-pointer" : "cursor-default", person && "bg-red/5", justChanged(r.id, now) && "animate-flash")}
              >
                <td className={cn("px-3 py-0.5", person && "border-l-4 border-red")}>
                  <div className="whitespace-nowrap font-semibold leading-tight">{r.customer}</div>
                  <div className="whitespace-nowrap font-mono text-[11px] leading-tight text-muted">{r.awb}</div>
                </td>
                <td className="overflow-hidden px-3" title={r.brand}>
                  <div className={FADE}>{r.brand}</div>
                </td>
                <td className="overflow-hidden px-3">
                  <div className={FADE}>{REASON_LABEL[r.reason] ?? r.reason}</div>
                </td>
                <td className="px-3">
                  <LangTag lang={r.lang} />
                </td>
                <td className="px-3">
                  <PhaseTag phase={r.phase} />
                </td>
                <td className="overflow-hidden px-3" title={r.last?.text}>
                  <div className={FADE}>
                    {person && r.needsHumanReason && <span className="font-semibold text-red">{r.needsHumanReason.replaceAll("_", " ")} · </span>}
                    {r.last?.text ?? "—"}
                  </div>
                </td>
                <td className="px-3">
                  <span className="flex items-center gap-2 whitespace-nowrap">
                    <span className="text-muted">{age(r.failedAt, now)}</span>
                    {r.flags.late30 && <AlertTag kind="late30" />}
                    {r.flags.open2h && <AlertTag kind="open2h" />}
                  </span>
                </td>
                <td className="px-3 text-right tabular-nums">{r.attempt}</td>
                <td className="whitespace-nowrap px-3 text-right tabular-nums">{r.cod > 0 ? rupees(r.cod) : "Prepaid"}</td>
                <td className="px-3 text-center">
                  {r.channel === "phone" ? (
                    <Phone className="inline size-4 text-blue" strokeWidth={1.75} aria-label="Phone call" />
                  ) : r.channel === "telegram" ? (
                    <Send className="inline size-4 text-blue" strokeWidth={1.75} aria-label="Telegram" />
                  ) : (
                    <Globe className="inline size-4" strokeWidth={1.75} aria-label="Web chat" />
                  )}
                </td>
              </tr>
            );
          })}
          {bottom > 0 && <tr aria-hidden style={{ height: bottom }} />}
        </tbody>
      </table>
    </div>
  );
}
