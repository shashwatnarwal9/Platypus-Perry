// Live tracking: the stage counts, one list-version tracker per open shipment with a "Next" note, and the
// live feed. The Queue's server-sent events refresh it (lib/live.ts). A shipment opens its conversation for the Desk
// team and its report for the Ops head.
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { type LiveRow, type LiveView, SOURCE_LABEL, type StageKey } from "../../core/view";
import { Empty, ErrorState, Loading } from "../components/states";
import { LangTag, ReplayedChip } from "../components/tags";
import { feedText } from "../components/timeline";
import { TrackerHead, TrackerRow } from "../components/tracker";
import { ToggleGroup, ToggleGroupItem } from "../components/ui/toggle-group";
import { api } from "../lib/api";
import { justChanged, useLiveState } from "../lib/live";
import { useMode } from "../lib/mode";
import { Link } from "../lib/router";
import { age, day, when } from "../lib/time";
import { cn, useSessionState } from "../lib/utils";

type Tone = "problem" | "wait" | "done" | "muted";
export interface NextNote {
  text: string;
  tone: Tone;
  at?: string | null; // something due then: shown as a time
  since?: string | null; // waiting since then: shown as an age
}
export function nextNote(r: LiveRow): NextNote {
  const step = (k: string) => r.steps.find((s) => s.key === k);
  const end = step("end");
  if (r.display === "needs_person") return { text: "Needs a person", tone: "problem" };
  if (r.display === "returned" || (end?.state === "done" && end.label === "Returned")) return { text: "Returned to the brand", tone: "done" };
  if (end?.state === "done") return { text: "Delivered", tone: "done" };
  if (r.display === "stopped") return { text: "Opted out · no more messages", tone: "muted" };
  if (step("tms")?.state === "current") return { text: "Writing to the TMS", tone: "wait" };
  if (r.booked) return { text: `Re-attempt ${day(`${r.booked.date}T06:30:00Z`)}, ${r.booked.slot}`, tone: "done" };
  if (r.display === "booked") return { text: "Fixed in the TMS · the courier's next attempt", tone: "done" };
  if (r.waitingYesSince) return { text: "Waiting for yes", tone: "wait", since: r.waitingYesSince };
  if (step("contacted")?.state !== "done") return { text: "Opener next", tone: "wait" };
  if (step("reminder")?.state === "current") return { text: "Reminder", tone: "wait", at: r.nextActionAt };
  return { text: "Waiting for reply", tone: "wait", since: r.lastBotAt };
}

const FILTERS = [
  ["all", "All"],
  ["needs_person", "Needs a person"],
  ["booked", "Booked"],
  ["returned", "Returned"],
] as const;
const FUNNEL: [StageKey, string][] = [
  ["failed", "Failed attempt"],
  ["contacted", "Contacted"],
  ["replied", "Replied"],
  ["confirmed", "Confirmed"],
  ["tms", "Updated in TMS"],
  ["out", "Out for delivery"],
  ["delivered", "Delivered"],
];
const COURIER = new Set<StageKey>(["out", "delivered"]); // only the courier's own events, through the TMS, fill these
const NEXT_BG: Record<Tone, string> = { problem: "bg-note-red text-red", wait: "bg-note-butter", done: "bg-note-mint", muted: "bg-surface-sunken text-muted" };
// Shipment | tracker | Next, from lg up; stacked below.
const GRID = "grid items-center gap-x-5 gap-y-3 lg:grid-cols-[minmax(140px,160px)_minmax(0,1fr)_minmax(150px,170px)]";

export function Live() {
  const q = useQuery({ queryKey: ["live"], queryFn: () => api<LiveView>("/api/console/live") });
  const [filter, setFilter] = useSessionState<string>("live:filter", "all");
  const report = useMode() === "ops";
  useEffect(() => {
    document.title = "Live tracking · Dellivery NDR Rescue";
  }, []);
  if (q.isPending) return <Loading rows={6} label="Loading live shipments" />;
  if (q.isError) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const v = q.data;
  const rows = filter === "all" ? v.rows : v.rows.filter((r) => r.display === filter);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <h1 className="font-display text-display-lg">Live tracking</h1>
        <UpdatedAgo at={q.dataUpdatedAt} />
        <ToggleGroup type="single" value={filter} onValueChange={(f) => f && setFilter(f)} aria-label="Show" className="flex-wrap sm:ml-auto">
          {FILTERS.map(([k, label]) => (
            <ToggleGroupItem key={k} value={k} className="whitespace-nowrap max-sm:px-2.5">
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <Stages v={v} />
      <div className="grid items-start gap-6 min-[1440px]:grid-cols-[minmax(0,1fr)_340px]">
        <Feed v={v} className="min-[1440px]:order-last" />
        <List rows={rows} filtered={filter !== "all"} report={report} />
      </div>
    </div>
  );
}

function UpdatedAgo({ at }: { at: number }) {
  const live = useLiveState();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <span className="flex items-center gap-2 whitespace-nowrap text-body-sm text-muted">
      <span aria-hidden className={cn("size-2 rounded-full", live ? "bg-green" : "bg-amber")} />
      Updated {Math.max(0, Math.round((now - at) / 1000))} s ago{live ? "" : " · checks every 15 s"}
    </span>
  );
}

function Stages({ v }: { v: LiveView }) {
  const s = v.stages;
  const none = (k: StageKey) => COURIER.has(k) && s[k] === 0;
  return (
    <section aria-labelledby="stages-h" className="rounded-sm border-2 border-ink bg-surface-card p-5 shadow-hard">
      <h2 id="stages-h" className="mb-3 flex items-center gap-2 font-label text-label-caps text-muted uppercase">
        <span aria-hidden className="size-2.5 rounded-full border-2 border-red" />
        Live · right now{v.total > v.rows.length ? ` · the newest ${v.rows.length} of ${v.total}` : ""}
      </h2>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-4">
        <ol className="flex flex-wrap items-start gap-x-4 gap-y-4">
          {FUNNEL.map(([k, label], i) => (
            <li key={k} className="flex items-start gap-4">
              {i > 0 && (
                <span aria-hidden className="pt-2 text-muted max-md:hidden">
                  →
                </span>
              )}
              <div>
                <div className="font-number text-number-md tabular-nums">
                  {none(k) ? (
                    <>
                      <span aria-hidden>—</span>
                      <span className="sr-only">none yet</span>
                    </>
                  ) : (
                    s[k]
                  )}
                </div>
                <div className="whitespace-nowrap text-body-sm">{label}</div>
                {none(k) && <div className="whitespace-nowrap text-body-sm text-muted">Waiting for courier data</div>}
              </div>
            </li>
          ))}
        </ol>
        <ul className="flex gap-6 border-hairline md:ml-auto md:border-l md:pl-6">
          <li className="text-purple">
            <div className="font-number text-number-md tabular-nums">{s.returned}</div>
            <div className="whitespace-nowrap text-body-sm font-semibold">Returned</div>
          </li>
          <li>
            <div className="font-number text-number-md tabular-nums">{s.reminder}</div>
            <div className="whitespace-nowrap text-body-sm">Reminder sent</div>
          </li>
          <li>
            <div className="font-number text-number-md tabular-nums">{s.called}</div>
            <div className="whitespace-nowrap text-body-sm">Called</div>
          </li>
        </ul>
      </div>
    </section>
  );
}

function List({ rows, filtered, report }: { rows: LiveRow[]; filtered: boolean; report: boolean }) {
  if (rows.length === 0)
    return (
      <Empty title={filtered ? "No shipments match this filter" : "No open shipments"}>
        {filtered ? (
          "Choose All to see every open shipment."
        ) : (
          <>
            A shipment shows up here once the bot contacts the customer.
          </>
        )}
      </Empty>
    );
  return (
    // Scrolls in its own box with the column heads held at its top, like the feed, so it is focusable for keyboard scrolling.
    // Positioned, so the rows' screen-reader labels (absolute) scroll and clip with it instead of stretching the page.
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region needs keyboard access (axe)
    <section tabIndex={0} aria-label="Open shipments" className="relative max-h-[70dvh] overflow-y-auto rounded-sm border-2 border-ink bg-surface-card shadow-hard">
      <div className={cn(GRID, "sticky top-0 z-10 border-b border-hairline bg-surface-card px-5 py-3 max-lg:hidden")}>
        <span className="font-label text-label-caps text-muted uppercase">Shipment</span>
        <TrackerHead />
        <span className="font-label text-label-caps text-muted uppercase">Next</span>
      </div>
      <ul>
        {rows.map((r) => (
          <Row key={r.id} r={r} report={report} />
        ))}
      </ul>
    </section>
  );
}

function Row({ r, report }: { r: LiveRow; report: boolean }) {
  const n = nextNote(r);
  return (
    <li className={cn(GRID, "border-b border-hairline px-3 py-4 last:border-b-0 lg:px-5", r.display === "needs_person" && "border-l-4 border-l-red", justChanged(r.id) && "animate-flash")}>
      <div className="min-w-0">
        <Link to={report ? `/c/${r.id}/report` : `/c/${r.id}`} className="font-mono text-mono-sm underline-offset-2 hover:underline">
          {r.awb}
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <span className="whitespace-nowrap font-semibold">{r.brand}</span>
          <LangTag lang={r.lang} />
          {r.source !== "live" && <span className="text-body-sm text-muted">{SOURCE_LABEL[r.source]}</span>}
        </div>
        {r.steps.some((s) => s.replayed) && (
          <div className="mt-1">
            <ReplayedChip />
          </div>
        )}
      </div>
      <TrackerRow steps={r.steps} />
      <div className={cn("rounded-sm px-3 py-2 text-body-sm", NEXT_BG[n.tone])}>
        <span className="sr-only">Next: </span>
        <div className="font-semibold">{n.text}</div>
        {n.at && (
          <div className="font-mono">
            at <time dateTime={n.at}>{when(n.at)}</time>
          </div>
        )}
        {n.since && <div className="font-mono">for {age(n.since)}</div>}
        {n.tone === "problem" && r.needsHumanReason && <div className="text-ink">{r.needsHumanReason.replaceAll("_", " ")}</div>}
      </div>
    </li>
  );
}

function Feed({ v, className }: { v: LiveView; className?: string }) {
  const items = v.feed.flatMap((e) => {
    const text = feedText(e);
    return text ? [{ ...e, text }] : [];
  });
  return (
    <section aria-labelledby="feed-h" className={cn("rounded-sm border-2 border-ink bg-surface-card shadow-hard", className)}>
      <h2 id="feed-h" className="flex items-center gap-2 border-b border-hairline px-5 py-4 font-headline text-headline-sm">
        <span aria-hidden className="size-2.5 rounded-full border-2 border-red" />
        Live feed
      </h2>
      {items.length === 0 ? (
        <p className="px-5 py-4 text-muted">Nothing yet. Events show up here as they happen.</p>
      ) : (
        // Scrolls in its own box at every width, as the side column from 1440 px too, so it is focusable for keyboard scrolling.
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region needs keyboard access (axe)
        <ol tabIndex={0} aria-label="Latest events" className="max-h-64 overflow-y-auto min-[1440px]:max-h-[70dvh]">
          {items.map((e) => (
            <li key={e.id} className={cn("border-b border-hairline px-5 py-3 last:border-b-0", justChanged(e.conversationId) && "animate-flash")}>
              <div className="font-mono text-mono-sm text-muted">
                <time dateTime={e.at}>{when(e.at)}</time> · {e.awb}
              </div>
              <div>{e.text}</div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
