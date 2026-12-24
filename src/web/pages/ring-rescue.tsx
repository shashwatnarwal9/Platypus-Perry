// Ring Rescue (the calls brief, section 2): calls for customers who haven't replied. The day's figures and calling
// hours, the test person, the call queue, and the selected call live: its mm:ss, the keys pressed and each step with
// its time. Twilio's callbacks land in the calls table, whose trigger feeds the console's live stream (lib/live.ts);
// the timers tick here from the server's clock, with no polling. Desk mode only; loaded on demand.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PhoneCall, UserPlus } from "lucide-react";
import * as React from "react";
import { callingHours } from "../../core/slots";
import { type CallRow, type CallsView, type EventView, LANG_LABEL, REASON_LABEL } from "../../core/view";
import { Empty, ErrorState, Loading } from "../components/states";
import { LangTag } from "../components/tags";
import { CALL_CANCELLED, callStep } from "../components/timeline";
import { Dot } from "../components/tracker";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Kbd } from "../components/ui/kbd";
import { Label } from "../components/ui/label";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import { Switch } from "../components/ui/switch";
import { api, errorText } from "../lib/api";
import { justChanged } from "../lib/live";
import { Link, navigate } from "../lib/router";
import { clock, day, hm, hms, when } from "../lib/time";
import { cn, useSessionState } from "../lib/utils";

type Tone = "sky" | "mint" | "butter" | "red" | "purple" | "blue" | "sunken";
const LIVE = new Set<string>(["dialling", "ringing", "answered"]);
const OPEN = new Set<string>(["waiting", "queued"]);

// A countdown or a silence: "0:30", "12:05", "3:00:05".
export function span(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  return s < 3600 ? clock(s, false) : `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

// Connected time: it ticks from the answer while the call is on, then stops at Twilio's duration (or answer to end).
export function talkSeconds(r: CallRow, now: number) {
  if (!r.answeredAt) return 0;
  if (r.durationS !== null) return r.durationS;
  return Math.max(0, Math.floor(((r.endedAt ? Date.parse(r.endedAt) : now) - Date.parse(r.answeredAt)) / 1000));
}

// The customer's last sign of life: a message, the call answered, or a key pressed.
export const lastHeard = (r: CallRow) =>
  [r.silentSince, r.answeredAt, ...r.events.filter((e) => e.kind === "call_key" && e.detail.key).map((e) => e.at)].filter((t): t is string => Boolean(t)).sort().at(-1) as string;

// The due column: a countdown to the call (or, for a test person still waiting, to its reminder), then why it hasn't
// gone. open: calling hours, which only real customers wait for.
export function dueText(r: CallRow, now: number, open = true): { text: string; at: string | null } {
  if (LIVE.has(r.status)) return { text: "Calling now", at: r.dialledAt };
  if (!OPEN.has(r.status)) return { text: r.status === "ended" ? "Ended" : "Not called", at: r.endedAt ?? r.events.at(-1)?.at ?? null };
  if (!r.dueAt) {
    if (!r.reminderAt) return { text: "After the reminder", at: null };
    const left = Date.parse(r.reminderAt) - now;
    return { text: left > 0 ? `Reminder in ${span(left)}` : "Reminder now", at: r.reminderAt };
  }
  const left = Date.parse(r.dueAt) - now;
  if (left > 0) return { text: `in ${span(left)}`, at: r.dueAt };
  return { text: r.blocked ? "Not dialled" : open || r.testPerson ? "Due now" : "Waits for 10:00", at: r.dueAt };
}

const STATUS: Record<CallRow["status"], [string, Tone]> = {
  waiting: ["Waiting", "sunken"],
  queued: ["Queued", "sky"],
  dialling: ["Dialling", "blue"],
  ringing: ["Ringing", "blue"],
  answered: ["On the call", "blue"],
  ended: ["Ended", "sunken"],
  cancelled: ["Not called", "sunken"],
};
const ENDED: Record<string, [string, Tone]> = {
  booked: ["Booked by phone", "mint"],
  saving: ["Saving", "butter"],
  desk: ["Needs a person", "red"],
  opted_out: ["Opted out", "sunken"],
  no_answer: ["No answer", "butter"],
  busy: ["Busy", "butter"],
  hung_up: ["Hung up", "butter"],
  failed: ["Failed", "red"],
  no_key: ["No key pressed", "butter"],
  book_failed: ["Booking failed", "red"],
};
export function statusOf(r: Pick<CallRow, "status" | "outcome">) {
  const [label, tone] = (r.status === "ended" && ENDED[r.outcome ?? ""]) || STATUS[r.status];
  return { label, tone };
}

// What happened next, under the timer.
const NEXT: Record<string, string> = {
  saving: "Saving to the TMS: the chat confirms it when the TMS answers",
  desk: "Needs a person: asked for the desk by phone",
  opted_out: "Opted out by phone",
  no_answer: "No answer: with the desk",
  busy: "Busy: with the desk",
  hung_up: "Hung up: with the desk",
  failed: "Failed: with the desk",
  no_key: "No key pressed: with the desk",
  book_failed: "Booking failed: with the desk",
};
const slotDay = (d: Record<string, unknown>) => (typeof d.date === "string" ? `${day(`${d.date}T06:30:00Z`)}, ${String(d.slot)}` : null);
export function outcomeText(r: CallRow): string | null {
  if (r.status === "cancelled") return `Not called: ${CALL_CANCELLED[r.outcome ?? ""] ?? "not needed any more"}`;
  if (r.status !== "ended" || !r.outcome) return null;
  if (r.outcome !== "booked") return NEXT[r.outcome] ?? r.outcome;
  const booked = r.events.find((e) => e.kind === "call_booked");
  const when = booked && slotDay(booked.detail);
  return when ? `Booked by phone: ${when}` : "Booked by phone";
}

const BAD_END = new Set(["no_answer", "busy", "hung_up", "failed", "no_key"]);
const bad = (e: EventView) =>
  e.kind === "call_book_failed" ||
  e.kind === "call_not_dialled" ||
  (e.kind === "call_ended" && BAD_END.has(String(e.detail.outcome))) ||
  (e.kind === "call_key" && (e.detail.key === "3" || e.detail.meaning === "no key" || e.detail.meaning === "not on the menu"));
function stepNote(e: EventView): string | null {
  const d = e.detail;
  if (e.kind === "call_queued" && typeof d.due === "string") return `due ${hm(d.due)}`;
  if (e.kind === "call_readback" || e.kind === "call_booked") return slotDay(d);
  if (e.kind === "call_test_person") return d.at ? `Call at ${hm(String(d.at))}` : d.fast ? "Fast timing" : null;
  return null;
}

// The browser's clock, ticking each second, set to the server's: the timers count from server timestamps.
function useServerNow(server: string | undefined, fetchedAt: number) {
  const [t, setT] = React.useState(() => Date.now());
  React.useEffect(() => {
    const i = setInterval(() => setT(Date.now()), 1000);
    return () => clearInterval(i);
  }, []);
  return server ? Math.max(t, fetchedAt) + Date.parse(server) - fetchedAt : t;
}

const GROUPS: Record<string, string> = { all: "All", queued: "Queued", calling: "Calling now", done: "Finished" };
const inGroup = (r: CallRow, g: string) => g === "all" || (g === "queued" ? OPEN.has(r.status) : g === "calling" ? LIVE.has(r.status) : !OPEN.has(r.status) && !LIVE.has(r.status));
const STRIP = [
  ["queued", "Queued"],
  ["calling", "Calling now"],
  ["answered", "Answered today"],
  ["booked", "Booked by phone"],
  ["noAnswer", "No answer"],
  ["desk", "Handed to the desk"],
] as const;

export default function RingRescue() {
  const q = useQuery({ queryKey: ["calls"], queryFn: () => api<CallsView>("/api/console/calls") });
  const now = useServerNow(q.data?.now, q.dataUpdatedAt);
  const qc = useQueryClient();
  const [group, setGroup] = useSessionState("calls:status", "all");
  const [lang, setLang] = useSessionState("calls:lang", "all");
  const [brand, setBrand] = useSessionState("calls:brand", "all");
  const [sel, setSel] = useSessionState<string | null>("calls:sel", null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const detail = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    document.title = "Ring Rescue · Dellivery NDR Rescue";
  }, []);
  if (q.isPending) return <Loading rows={6} label="Loading the calls" />;
  if (q.isError) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const v = q.data;
  const open = callingHours(new Date(now));
  const rows = v.rows.filter((r) => inGroup(r, group) && (lang === "all" || r.lang === lang) && (brand === "all" || r.brand === brand));
  const picked = rows.find((r) => r.id === sel) ?? rows[0];
  const brands = Object.fromEntries([...new Set(v.rows.map((r) => r.brand))].sort().map((b) => [b, b]));
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setNotice(errorText(e));
      return false;
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ["calls"] });
    }
  };
  // Side by side from lg; below it the call sits under the queue, so picking one brings it into view.
  const select = (id: string) => {
    setSel(id);
    if (!matchMedia("(min-width: 1024px)").matches) requestAnimationFrame(() => detail.current?.scrollIntoView({ block: "start" }));
  };
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div>
          <h1 className="font-display text-display-lg">Ring Rescue</h1>
          <p className="text-muted">Calls for customers who haven't replied</p>
        </div>
        {open.open ? (
          <Badge tone="mint" case="keep" className="text-body-sm font-semibold sm:ml-auto">
            Calling hours: open until 19:00 IST
          </Badge>
        ) : (
          <Badge tone="butter" case="keep" className="text-body-sm font-semibold sm:ml-auto">
            Calling hours: closed · opens {open.next ? when(open.next, new Date(now)) : "10:00"} IST
          </Badge>
        )}
      </div>
      <section aria-label="Today's calls" className="rounded-sm border-2 border-ink bg-surface-card px-5 py-4 shadow-hard">
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
          {STRIP.map(([k, label]) => (
            <li key={k}>
              <div className="font-number text-number-md tabular-nums">{v.counts[k]}</div>
              <div className="whitespace-nowrap text-body-sm">{label}</div>
            </li>
          ))}
        </ul>
      </section>
      {notice && (
        <p role="status" className="rounded-md bg-note-butter px-4 py-2 text-body-sm">
          {notice}
        </p>
      )}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(340px,420px)]">
        <div className="flex min-w-0 flex-col gap-5">
          <TestPerson
            v={v}
            onAdd={(body) =>
              act(async () => {
                select((await api<{ id: string }>("/api/console/calls/test-person", body)).id);
              })
            }
            busy={busy}
          />
          <section aria-labelledby="queue-h" className="rounded-md border-2 border-ink bg-surface-card shadow-hard">
            <div className="flex flex-wrap items-center gap-2 border-b-2 border-ink px-4 py-3">
              <h2 id="queue-h" className="mr-auto whitespace-nowrap font-headline text-headline-sm">
                Call queue
              </h2>
              <Filter label="Status" value={group} onChange={setGroup} options={GROUPS} />
              <Filter label="Language" value={lang} onChange={setLang} options={{ all: "All", ...LANG_LABEL }} />
              <Filter label="Brand" value={brand} onChange={setBrand} options={{ all: "All", ...brands }} />
            </div>
            {!v.on ? (
              <Empty title="Calls are off on this server">Ring Rescue needs the Twilio settings: the runbook lists them.</Empty>
            ) : rows.length === 0 ? (
              <Empty title={v.rows.length > 0 ? "No calls match these filters" : "No calls today"}>
                {v.rows.length > 0 ? "Choose All to see every call." : "A conversation still silent after its reminder is queued here for one call."}
              </Empty>
            ) : (
              <ul aria-label="Calls">
                {rows.map((r) => (
                  <CallItem key={r.id} r={r} now={now} open={open.open} selected={r.id === picked?.id} onSelect={() => select(r.id)} />
                ))}
              </ul>
            )}
          </section>
        </div>
        <div ref={detail} className="min-w-0 scroll-mt-4 lg:sticky lg:top-4">
          {picked ? (
            <CallDetail
              key={picked.id}
              r={picked}
              now={now}
              busy={busy}
              onCallNow={() => act(() => api(`/api/console/calls/${picked.id}/now`, {}))}
              onTakeOver={() =>
                act(async () => {
                  await api(`/api/console/conversations/${picked.conversationId}/takeover`, {});
                  navigate(`/c/${picked.conversationId}`);
                })
              }
            />
          ) : (
            <section aria-label="Selected call" className="rounded-md border-2 border-ink bg-surface-card shadow-hard">
              <Empty title="No call selected">Pick a call in the queue to follow it live.</Empty>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function Filter({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: Record<string, string> }) {
  return (
    <NativeSelect aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="h-9 [field-sizing:content]">
      {Object.entries(options).map(([k, l]) => (
        <NativeSelectOption key={k} value={k}>
          {label}: {l}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}

// The test person (the calls brief, section 3): a fresh sandbox parcel, Not reachable, in Hindi. Its call goes to the
// number the tester types, once they say it is theirs (the user's ask of 24 Dec), or else to the test number, shown
// masked. The typed number stays in this field: never in the browser's storage. Fast timing: the reminder 30 s after
// the opener, the call 30 s after the reminder.
function TestPerson({ v, onAdd, busy }: { v: CallsView; onAdd: (body: { fast: boolean; at: string | null; phone?: string }) => Promise<boolean>; busy: boolean }) {
  const [fast, setFast] = useSessionState("calls:fast", true);
  const [at, setAt] = useSessionState("calls:at", "");
  const [phone, setPhone] = React.useState("");
  const [mine, setMine] = React.useState(false);
  const typed = phone.trim();
  const off = !v.on ? "Calls are off on this server." : null;
  const why = off ?? (!typed && !v.testNumber ? "Type your phone number." : typed && !mine ? "Tick the box to say the number is yours." : null);
  const add = async () => {
    if (!(await onAdd({ fast, at: at || null, ...(typed ? { phone: typed } : {}) }))) return;
    setPhone("");
    setMine(false);
  };
  return (
    <section aria-labelledby="tp-h" className="flex flex-col gap-3 rounded-md border-2 border-ink bg-surface-card p-4 shadow-hard">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="mr-auto min-w-0">
          <h2 id="tp-h" className="whitespace-nowrap font-headline text-headline-sm">
            Test person
          </h2>
          <p className="text-body-sm text-muted">
            A fresh sandbox parcel, not reachable, in Hindi. It calls the number you type
            {v.testNumber && (
              <>
                , or <span className="whitespace-nowrap font-mono">{v.testNumber}</span> when that's empty
              </>
            )}
            .
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="tp-phone" className="whitespace-nowrap">
            Your phone
          </Label>
          <Input id="tp-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98765 43210" autoComplete="tel-national" maxLength={20} className="h-9 w-[150px] font-mono" aria-describedby="tp-phone-hint" />
        </div>
        <div className="flex items-center gap-2">
          <Switch id="tp-fast" checked={fast} onCheckedChange={setFast} aria-describedby="tp-fast-hint" />
          <label htmlFor="tp-fast" className="cursor-pointer whitespace-nowrap font-label text-body-sm font-semibold">
            Fast timing
          </label>
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="tp-at" className="whitespace-nowrap">
            Call at
          </Label>
          <Input id="tp-at" value={at} onChange={(e) => setAt(e.target.value.trim())} placeholder="HH:MM" inputMode="numeric" maxLength={5} className="h-9 w-[80px] font-mono" aria-describedby="tp-at-hint" />
        </div>
        <Button variant="primary" size="sm" disabled={busy || why !== null} aria-describedby={why ? "tp-why" : undefined} onClick={add}>
          <UserPlus aria-hidden />
          Add a test person
        </Button>
      </div>
      {typed && (
        <div className="flex items-center gap-2">
          <input id="tp-mine" type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} className="size-4 shrink-0 cursor-pointer accent-ink" />
          <label htmlFor="tp-mine" className="cursor-pointer font-label text-body-sm font-semibold">
            It's my own number, and I agree to one test call
          </label>
        </div>
      )}
      <p id="tp-fast-hint" className="text-body-sm text-muted">
        Fast timing: the reminder 30 s after the opener, the call 30 s after the reminder. <span id="tp-at-hint">Call at: a time in IST, or empty for when it falls due.</span> A new test person replaces the one still waiting for the same number.
      </p>
      <p id="tp-phone-hint" className="text-body-sm text-muted">
        Your phone: an Indian mobile, three test calls a day. It is kept only until the call ends, and shown masked.
      </p>
      {why && (
        <p id="tp-why" className={cn("text-body-sm", off ? "text-red" : "text-muted")}>
          {why}
        </p>
      )}
    </section>
  );
}

// A row of the call queue. The customer's name is the button; the row around it reads as text.
export function CallItem({ r, now, open, selected, onSelect }: { r: CallRow; now: number; open: boolean; selected: boolean; onSelect: () => void }) {
  const s = statusOf(r);
  const due = dueText(r, now, open);
  return (
    <li
      className={cn(
        "relative flex flex-col gap-1 border-b border-hairline px-4 py-3 last:border-b-0 focus-within:bg-note-sky hover:bg-surface-sunken",
        selected && "bg-note-sky hover:bg-note-sky",
        LIVE.has(r.status) && "border-l-4 border-l-blue",
        justChanged(r.conversationId) && "animate-flash",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <button type="button" aria-current={selected ? "true" : undefined} onClick={onSelect} className="cursor-pointer whitespace-nowrap font-semibold outline-none after:absolute after:inset-0 focus-visible:underline">
          {r.customer}
        </button>
        <LangTag lang={r.lang} />
        <span className="whitespace-nowrap">{r.brand}</span>
        <span className="whitespace-nowrap text-muted">{REASON_LABEL[r.reason] ?? r.reason}</span>
        {r.testPerson && <Badge tone="purple">Test person</Badge>}
        <Badge tone={s.tone} className="ml-auto">
          {s.label}
        </Badge>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm">
        <span className="font-mono text-mono-sm text-muted">{r.awb}</span>
        <span className="whitespace-nowrap">
          Silent for <span className="font-mono tabular-nums">{span(now - Date.parse(lastHeard(r)))}</span>
        </span>
        {r.blocked && (
          <Badge tone="butter" case="keep" className="font-semibold">
            {r.blocked}
          </Badge>
        )}
        <span className="ml-auto whitespace-nowrap font-mono tabular-nums">
          {due.text}
          {due.at && (
            <>
              {" · "}
              <time dateTime={due.at}>{when(due.at, new Date(now))}</time>
            </>
          )}
        </span>
      </div>
    </li>
  );
}

// The selected call, live: the connected time, the keys pressed, what happened next, the actions, and each step.
export function CallDetail({ r, now, onCallNow, onTakeOver, busy = false }: { r: CallRow; now: number; onCallNow: () => void; onTakeOver: () => void; busy?: boolean }) {
  const s = statusOf(r);
  const live = LIVE.has(r.status);
  const keys = r.events.filter((e) => e.kind === "call_key" && e.detail.key);
  const next = outcomeText(r);
  const latest = r.events.at(-1);
  const why = `call-now-why-${r.id}`;
  return (
    <section aria-labelledby={`call-h-${r.id}`} className="rounded-md border-2 border-ink bg-surface-card shadow-hard">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-ink px-5 py-3">
        <div className="min-w-0">
          <h2 id={`call-h-${r.id}`} className="whitespace-nowrap font-headline text-headline-sm">
            {r.customer}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span className="font-mono text-mono-sm">{r.awb}</span>
            <LangTag lang={r.lang} />
            <span className="whitespace-nowrap font-semibold">{r.brand}</span>
            {r.testPerson && <Badge tone="purple">Test person</Badge>}
          </div>
        </div>
        <Badge tone={s.tone}>{s.label}</Badge>
      </header>
      <div className="flex flex-col gap-4 px-5 py-4">
        <div>
          <p className={cn("font-number text-number-xl tabular-nums max-sm:text-[72px]", !r.answeredAt && "text-muted")}>{clock(talkSeconds(r, now))}</p>
          <p className="text-body-sm text-muted">{live ? (r.answeredAt ? "Connected" : r.status === "ringing" ? "Ringing" : "Dialling") : r.answeredAt ? "Call length" : "Not connected"}</p>
        </div>
        {keys.length > 0 && (
          <div>
            <h3 className="mb-1.5 whitespace-nowrap font-label text-label-caps text-muted uppercase">Keys pressed</h3>
            <ul className="flex flex-wrap gap-2">
              {keys.map((e) => (
                <li key={e.id} className="flex items-center gap-2 rounded-sm bg-surface-sunken py-1 pr-2.5 pl-1">
                  <Kbd className="size-8 border-2 border-ink bg-surface-card text-body-md font-semibold text-ink opacity-100">{String(e.detail.key)}</Kbd>
                  <span className="whitespace-nowrap text-body-sm">{String(e.detail.meaning)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {next && <p className={cn("rounded-sm px-3 py-2 text-body-sm font-semibold", r.outcome === "booked" ? "bg-note-mint text-green" : s.tone === "red" ? "bg-note-red text-red" : "bg-note-butter")}>{next}</p>}
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm">
              <Link to={`/c/${r.conversationId}`}>Open conversation</Link>
            </Button>
            <Button size="sm" onClick={onTakeOver} disabled={busy}>
              Take over
            </Button>
            <Button variant="primary" size="sm" onClick={onCallNow} disabled={busy || !r.canCall.ok} aria-describedby={r.canCall.ok ? undefined : why}>
              <PhoneCall aria-hidden />
              Call now
            </Button>
          </div>
          {!r.canCall.ok && r.canCall.reason && (
            <p id={why} className="text-body-sm text-muted">
              {r.canCall.reason}
            </p>
          )}
        </div>
        <Steps r={r} live={live} />
      </div>
      <p className="sr-only" aria-live="polite">
        {latest ? callStep(latest) : ""}
      </p>
    </section>
  );
}

// The call's steps with their times, in the tracker's style. Its own scroll box that follows the latest step, so the
// timer and the newest steps fit on one screen.
function Steps({ r, live }: { r: CallRow; live: boolean }) {
  const box = React.useRef<HTMLOListElement>(null);
  React.useLayoutEffect(() => {
    if (box.current && r.events.length > 0) box.current.scrollTop = box.current.scrollHeight;
  }, [r.events.length]);
  if (r.events.length === 0) return null;
  return (
    <ol
      ref={box}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must take focus, or a keyboard can't scroll it (axe's scrollable-region-focusable)
      tabIndex={0}
      aria-label="Call steps"
      className="flex max-h-[min(42dvh,440px)] flex-col overflow-y-auto border-t border-hairline pt-3"
    >
      {r.events.map((e, i) => {
        const note = stepNote(e);
        return (
          <li key={e.id} className="relative flex gap-3 pb-3 last:pb-0">
            {i < r.events.length - 1 && <span aria-hidden className="absolute top-6 left-[11px] h-full w-0.5 bg-green" />}
            <Dot state={bad(e) ? "problem" : live && i === r.events.length - 1 ? "current" : "done"} />
            <div className="min-w-0">
              <p className="font-label font-semibold">{callStep(e)}</p>
              {note && <p className="text-body-sm text-ink">{note}</p>}
              <time dateTime={e.at} className="font-mono text-mono-sm text-muted">
                {hms(e.at)}
              </time>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
