// Timeline notes, the Why panel and the "TMS CONFIRMED" stamp. Notes come from the stored
// timeline events, so the console and the report tell the same story. "lost" attempts
// come from the old Try it page's simulated network loss: production still holds some.
import * as React from "react";
import { type ConversationView, type EventView, IDLE_MIN, LANG_LABEL, type LiveFeedItem, type OpView, REASON_LABEL, type Why, whyPanels } from "../../core/view";
import { cn } from "../lib/utils";
import { clock, day, when } from "../lib/time";
import { ReplayedChip } from "./tags";

export type Tone = "bot" | "customer" | "tms" | "problem" | "desk" | "done" | "muted";
export interface Note {
  id: string;
  at: string;
  tone: Tone;
  title: string;
  who: "TMS" | "Bot" | "Customer" | "Desk";
  detail?: string;
  replayed?: boolean;
  why?: Why;
}
const OP_NAME: Record<string, string> = { reattempt: "Booking", address: "Address fix", "payment-mode": "Prepaid switch", rto: "Return", "opt-out": "Opt-out" };
const SLOT: Record<string, string> = { morning: "morning", afternoon: "afternoon", evening: "evening" };
const LANDED = new Set(["done", "noop", "reconciled"]);

export function landedText(o: Pick<OpView, "opType" | "body">) {
  const b = o.body as { date?: string; slot?: string; pincode?: string; line1?: string };
  if (o.opType === "reattempt") return `Re-attempt booked for ${b.date ? day(`${b.date}T06:30:00Z`) : "the new day"}${b.slot ? `, ${SLOT[b.slot] ?? b.slot}` : ""}`;
  if (o.opType === "address") return `Address updated${b.pincode ? ` · ${b.pincode}` : ""}`;
  if (o.opType === "payment-mode") return "Switched to prepaid";
  if (o.opType === "rto") return "Return to the brand confirmed";
  return "Opted out in the TMS";
}

const WENT_QUIET = `Back to the bot after ${IDLE_MIN} quiet minutes`;
const optedOut = (d: Record<string, unknown>) =>
  d.source === "tms" ? (["TMS", "Opted out in the TMS"] as const) : d.source === "desk" ? (["Desk", "The desk opted the customer out"] as const) : (["Customer", "Customer opted out"] as const);

// The live feed's line for one event (Live tracking), in the timeline's words; null for what the feed leaves out.
// Why a Telegram chat left a conversation (telegram_unlinked): the customer is on the web chat again.
const LEFT: Record<string, string> = { moved: "the chat moved to another parcel", blocked: "blocked the bot", not_found: "Telegram doesn't know the chat" };
const left = (d: Record<string, unknown>) => LEFT[String(d.reason)] ?? "unlinked";

export function feedText(e: Pick<LiveFeedItem, "kind" | "detail" | "lang" | "op">): string | null {
  const d = e.detail;
  const name = OP_NAME[String(d.op)] ?? String(d.op);
  switch (e.kind) {
    case "message_out":
      return ((d.templates as string[] | undefined) ?? []).includes("open.greet") ? `Opener sent in ${LANG_LABEL[e.lang]}` : null;
    case "message_in":
      return ((d.intents as string[] | undefined) ?? []).includes("confirm") ? "Customer said yes" : `Customer replied in ${LANG_LABEL[e.lang]}`;
    case "reminder":
      return "Reminder sent";
    case "needs_human":
      return `Handed to the desk: ${String(d.reason ?? "").replaceAll("_", " ")}`;
    case "opted_out":
      return optedOut(d)[1];
    case "takeover":
      return `${String(d.by ?? "The desk")} took over`;
    case "handback":
      return d.idle ? WENT_QUIET : "Handed back to the bot";
    case "desk_write":
      return `Desk confirmed: ${((d.ops as string[] | undefined) ?? []).map((o) => OP_NAME[o] ?? o).join(", ")}`;
    case "tms_write":
      return LANDED.has(String(d.status)) ? (e.op ? landedText(e.op) : `${name} written`) : `${name} not written`;
    case "tms_attempt":
      return d.status === "lost" ? `${name}: TMS response lost (simulated)` : d.replayed === true ? `${name} replayed by the TMS: same key, written once` : null;
    case "late_confirmation":
      return "The TMS confirmed it later";
    case "telegram_linked":
      return "Customer continued on Telegram";
    case "telegram_unlinked":
      return `Customer left Telegram: ${left(d)}`;
  }
  return null;
}

// Why a queued call wasn't made.
export const CALL_CANCELLED: Record<string, string> = {
  replied: "the customer replied",
  opted_out: "the customer opted out",
  desk: "the desk has it",
  resolved: "already resolved",
  closed: "the parcel is closed",
  eval: "an eval conversation",
  replaced: "a new test person replaced it",
};
// A Ring Rescue call event as a step, in plain words: the call's own timeline, and the conversation's.
export function callStep(e: Pick<EventView, "kind" | "detail">): string {
  const d = e.detail;
  switch (e.kind) {
    case "call_queued":
      return "Queued";
    case "call_test_person":
      return d.to ? `Test person added: calls ${String(d.to)}` : "Test person added";
    case "call_now":
      return `Call now, by ${String(d.by ?? "the desk")}`;
    case "call_not_dialled":
      return "Sandbox: not dialled";
    case "call_dialling":
      return "Dialling";
    case "call_ringing":
      return "Ringing";
    case "call_answered":
      return "Answered";
    case "call_menu":
      return "Menu played";
    case "call_key":
      return d.key ? `Pressed ${String(d.key)}: ${String(d.meaning)}` : "No key pressed";
    case "call_readback":
      return "Read back";
    case "call_saving":
      return "Saving to the TMS";
    case "call_booked":
      return "Booked (TMS confirmed)";
    case "call_book_failed":
      return "Booking failed";
    case "call_cancelled":
      return `Not called: ${CALL_CANCELLED[String(d.reason)] ?? String(d.reason)}`;
    case "call_ended": {
      const len = typeof d.duration_s === "number" ? ` (${clock(d.duration_s, false)})` : "";
      if (d.outcome === "no_answer") return "No answer";
      if (d.outcome === "busy") return "Busy";
      if (d.outcome === "hung_up") return `Hung up${len}`;
      if (d.outcome === "failed") return d.reason ? `Failed (${String(d.reason)})` : "Failed";
      return `Call ended${len}`;
    }
  }
  return e.kind;
}

export function buildNotes(v: Pick<ConversationView, "failedAt" | "reason" | "remark" | "attempt" | "timeline" | "ops" | "thread" | "language">): Note[] {
  const why = new Map<string, Why>();
  for (const w of whyPanels(v)) for (const o of w.ops) why.set(o.id, w);
  const opById = new Map(v.ops.map((o) => [o.id, o]));
  const tries = new Map<string, number>();
  const notes: Note[] = [{ id: "failed", at: v.failedAt, tone: "tms", who: "TMS", title: `Delivery failed · ${REASON_LABEL[v.reason] ?? v.reason}`, detail: `Attempt ${v.attempt}${v.remark ? `, "${v.remark}"` : ""}` }];
  let openerSent = false;
  for (const e of v.timeline) {
    const d = e.detail as Record<string, unknown>;
    const id = String(e.id);
    const op = opById.get(String(d.operation_id ?? ""));
    const ids = (d.templates as string[] | undefined) ?? [];
    switch (e.kind) {
      case "message_out": {
        if (d.author === "desk") {
          notes.push({ id, at: e.at, tone: "desk", who: "Desk", title: "Desk sent a message" });
          break;
        }
        if (ids.includes("remind")) break; // the reminder event says it
        const title = !openerSent ? `Opener sent in ${LANG_LABEL[v.language]}` : ids.some((t) => t.startsWith("rb.")) ? "Read-back sent" : ids.some((t) => t.startsWith("done.")) ? "Confirmation sent" : "Reply sent";
        openerSent = true;
        notes.push({ id, at: e.at, tone: "bot", who: "Bot", title });
        break;
      }
      case "message_in":
        notes.push({ id, at: e.at, tone: "customer", who: "Customer", title: ((d.intents as string[] | undefined) ?? []).includes("confirm") ? "Customer said yes" : "Customer replied" });
        break;
      case "conversation_started": // the timeline is the shipment's: each conversation has its own opener
        openerSent = false;
        break;
      case "simulated":
        notes.push({ id, at: e.at, tone: "muted", who: "Customer", title: "Simulated from here: our script answers for the customer" });
        break;
      case "reminder":
        notes.push({ id, at: e.at, tone: "bot", who: "Bot", title: "Reminder sent" });
        break;
      case "needs_human":
        notes.push({ id, at: e.at, tone: "problem", who: "Bot", title: "Needs a person", detail: String(d.reason ?? "").replaceAll("_", " ") });
        break;
      case "opted_out": {
        const [who, title] = optedOut(d);
        notes.push({ id, at: e.at, tone: "muted", who, title });
        break;
      }
      case "takeover":
        notes.push({ id, at: e.at, tone: "desk", who: "Desk", title: `${String(d.by ?? "The desk")} took over` });
        break;
      case "handback":
        notes.push({ id, at: e.at, ...(d.idle ? { tone: "bot", who: "Bot", title: WENT_QUIET } : { tone: "desk", who: "Desk", title: "Handed back to the bot" }) });
        break;
      case "telegram_linked":
        notes.push({ id, at: e.at, tone: "customer", who: "Customer", title: "Continued on Telegram" });
        break;
      case "telegram_unlinked":
        notes.push({ id, at: e.at, tone: "customer", who: "Customer", title: `Left Telegram: ${left(d)}` });
        break;
      case "desk_write":
        notes.push({ id, at: e.at, tone: "desk", who: "Desk", title: `Desk confirmed: ${((d.ops as string[] | undefined) ?? []).map((o) => OP_NAME[o] ?? o).join(", ")}` });
        break;
      case "tms_attempt": {
        const key = String(d.operation_id);
        const n = (tries.get(key) ?? 0) + 1;
        tries.set(key, n);
        const lost = d.status === "lost";
        const name = OP_NAME[String(d.op)] ?? String(d.op);
        notes.push({
          id,
          at: e.at,
          tone: lost ? "problem" : "tms",
          who: "TMS",
          title: `${name} attempt ${n}${lost ? " · response lost (simulated)" : n > 1 ? " · same key" : ""}`,
          detail: lost ? "Simulated network loss: the TMS did the write, the answer never arrived" : `HTTP ${String(d.status)} in ${String(d.ms ?? "?")} ms`,
          replayed: d.replayed === true,
        });
        break;
      }
      case "tms_write":
        if (op && LANDED.has(String(d.status)))
          notes.push({ id, at: e.at, tone: "done", who: "TMS", title: landedText(op), ...(why.get(op.id) ? { why: why.get(op.id) } : {}) });
        else if (LANDED.has(String(d.status))) notes.push({ id, at: e.at, tone: "done", who: "TMS", title: `${OP_NAME[String(d.op)] ?? String(d.op)} written, in an earlier conversation` });
        else notes.push({ id, at: e.at, tone: "problem", who: "TMS", title: `${OP_NAME[String(d.op)] ?? String(d.op)} not written`, detail: String(d.code ?? d.status ?? "") });
        break;
      case "tms_mismatch":
        notes.push({ id, at: e.at, tone: "problem", who: "TMS", title: "The TMS shows something else", detail: "Check the shipment before telling the customer anything" });
        break;
      case "late_confirmation":
        notes.push({ id, at: e.at, tone: "done", who: "TMS", title: "The TMS confirmed it later" });
        break;
      case "conversation_superseded":
        notes.push({ id, at: e.at, tone: "muted", who: "TMS", title: "A newer failed delivery replaced this one" });
        break;
      default:
        if (e.kind.startsWith("call_") && !QUIET_CALL.has(e.kind)) notes.push(callNote(e, id));
    }
  }
  return notes;
}

// A Ring Rescue step in the conversation's story. The ringing, the menu and the saving only make noise; the booking
// shows as the TMS's own note, with its Why.
const QUIET_CALL = new Set(["call_ringing", "call_menu", "call_saving", "call_booked", "call_book_failed"]);
const CALL_TITLE: Record<string, string> = { call_queued: "Call queued", call_dialling: "Calling the customer", call_answered: "Customer answered the call", call_readback: "Read back on the call" };
function callNote(e: Pick<EventView, "kind" | "detail" | "at">, id: string): Note {
  const d = e.detail;
  const who = e.kind === "call_answered" || e.kind === "call_key" ? "Customer" : e.kind === "call_now" ? "Desk" : "Bot";
  const problem = (e.kind === "call_ended" && ["no_answer", "busy", "hung_up", "failed", "no_key"].includes(String(d.outcome))) || e.kind === "call_not_dialled" || (e.kind === "call_key" && d.key === "3");
  const tone: Tone = problem ? "problem" : who === "Customer" ? "customer" : who === "Desk" ? "desk" : "bot";
  const due = e.kind === "call_queued" && typeof d.due === "string" ? { detail: `for ${when(d.due)}` } : {};
  return { id, at: e.at, tone, who, title: CALL_TITLE[e.kind] ?? callStep(e), ...due };
}

export const Stamp = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <span className={cn("stamp inline-block -rotate-6 whitespace-nowrap rounded-sm px-2 py-0.5 font-label text-label-caps tracking-widest uppercase", className)}>{children}</span>
);

const NOTE_BG: Record<Tone, string> = {
  bot: "bg-note-butter",
  customer: "bg-note-mint",
  tms: "bg-note-sky",
  problem: "bg-note-butter border-l-4 border-red",
  desk: "bg-note-sky",
  done: "bg-surface-card border-2 border-ink shadow-hard",
  muted: "bg-surface-sunken",
};
const DOT: Record<Tone, string> = { bot: "bg-amber", customer: "bg-green", tms: "bg-blue", problem: "bg-red", desk: "bg-blue", done: "bg-green", muted: "bg-muted" };

export function TimelineNote({ n }: { n: Note }) {
  return (
    <li className={cn("rounded-md px-4 py-3", NOTE_BG[n.tone])}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 gap-3">
          <span aria-hidden className={cn("mt-1.5 size-2.5 shrink-0 rounded-full", DOT[n.tone])} />
          <div className="min-w-0">
            <time dateTime={n.at} className="block font-mono text-mono-sm text-muted">
              {when(n.at)}
            </time>
            <p className="font-label font-semibold">{n.title}</p>
            {n.detail && <p className="text-body-sm text-muted">{n.detail}</p>}
            {n.replayed && <ReplayedChip />}
          </div>
        </div>
        {n.tone === "done" && <Stamp className="mt-1 shrink-0">TMS confirmed</Stamp>}
      </div>
      {n.why && <WhyPanel why={n.why} />}
    </li>
  );
}

export function WhyPanel({ why }: { why: Why }) {
  const rows: [string, React.ReactNode][] = [];
  if (why.by === "desk") rows.push(["Decided by", why.deskBy || "the desk"]);
  if (why.understood) rows.push(["Understood", why.understood.gloss ?? why.understood.text]);
  if (why.understood?.reader) rows.push(["Read by", why.understood.reader]);
  rows.push(["Rule", why.rule]);
  if (why.proposal) rows.push(["Proposal", why.proposal]);
  if (why.yes) rows.push(["Customer's yes", why.yes.text]);
  rows.push(["Operation", why.ops.map((o) => o.opType).join(", ")]);
  rows.push(["Key", why.ops.map((o) => `…${o.key.slice(-6)}`).join(", ")]);
  rows.push(["Attempts", why.attempts.length > 0 ? why.attempts.map((a) => String(a.status)).join(" → ") : "none yet"]);
  rows.push(["Replay", why.replayed ? "yes: the TMS returned the first result" : "no"]);
  return (
    <details className="mt-3 border-t border-hairline pt-2" open>
      <summary className="cursor-pointer font-label text-label-caps text-muted uppercase">Why</summary>
      <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-body-sm">
        {rows.map(([k, val]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className="text-right">{val}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

// Its own scroll box, so a long story doesn't stretch the page: at most 75% of the screen, or as tall as the page
// makes room for. It opens at the latest note and follows new ones, unless the reader has scrolled up. It keeps to the
// end when a note or the box changes size after the first draw too (a late font, a stamp or a Why panel filling in),
// or it stops a line short. Focusable, so a keyboard can scroll it; the padding keeps the cards' hard shadows inside.
export function Timeline({ notes, className }: { notes: Note[]; className?: string }) {
  const box = React.useRef<HTMLOListElement>(null);
  const atEnd = React.useRef(true);
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el || notes.length === 0) return;
    const toEnd = () => {
      if (atEnd.current) el.scrollTop = el.scrollHeight;
    };
    toEnd();
    const resized = new ResizeObserver(toEnd);
    resized.observe(el);
    for (const li of el.children) resized.observe(li);
    return () => resized.disconnect();
  }, [notes.length]);
  return (
    <ol
      ref={box}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must take focus, or a keyboard can't scroll it (WCAG 2.1.1, axe's scrollable-region-focusable)
      tabIndex={0}
      onScroll={(e) => {
        const el = e.currentTarget;
        atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
      className={cn("flex max-h-[75dvh] min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-1 pb-1", className)}
      aria-label="Timeline"
    >
      {notes.map((n) => (
        <TimelineNote key={n.id} n={n} />
      ))}
    </ol>
  );
}
