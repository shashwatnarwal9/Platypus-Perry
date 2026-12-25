// What the console shows, shared by the server that builds it and the pages that draw it.
// Pure: the phases people see, the tracker's steps, and the Why panel behind each write.
import type { Action } from "./brand.js";
import type { Lang } from "./lang.js";
import type { OpType } from "./policy.js";

export type Source = "live" | "demo" | "simulated" | "eval";
// On screen: a "demo" conversation is a test parcel, made on the Customers page.
export const SOURCE_LABEL: Record<Source, string> = { live: "Live", demo: "Test parcels", simulated: "Simulated", eval: "Eval" };
// Said wherever such parcels are counted, so nobody takes the script's words for a customer's.
export const playedNote = (n: number) => `On ${n.toLocaleString("en-IN")} of these parcels our script answered for the customer, because sandbox customers can't write back. The bot's side and the bookings in the TMS are real.`;
// The only reasons a return carries to the TMS, for the bot and the desk alike: never typed text (no PII
// in note or reason).
export const RTO_REASONS = ["Customer asked to return", "Customer says not ordered"] as const;
export type RtoReason = (typeof RTO_REASONS)[number];
export type Display = "needs_person" | "new" | "waiting" | "booked" | "returned" | "stopped" | "closed";
export const DISPLAY_LABEL: Record<Display, string> = { needs_person: "Needs a person", new: "New", waiting: "Waiting", booked: "Booked", returned: "Returned", stopped: "Stopped", closed: "Closed" };
export const REASON_LABEL: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: "Not reachable",
  ADDRESS_ISSUE: "Address issue",
  FUTURE_DELIVERY_REQUESTED: "Asked for later",
  CUSTOMER_REFUSED: "Refused",
  COD_NOT_READY: "Cash not ready",
};
export const LANG_LABEL: Record<Lang, string> = { en: "English", hi: "Hindi", hinglish: "Hinglish", ta: "Tamil" };

export interface QueueRow {
  ndrId: string;
  awb: string;
  id: string | null; // the conversation, if one started
  customer: string; // first name and initial
  brand: string;
  reason: string;
  lang: Lang;
  phase: Display;
  needsHumanReason: string | null;
  last: { who: "customer" | "bot" | "desk"; text: string; at: string } | null;
  failedAt: string;
  attempt: number;
  cod: number;
  source: Source;
  channel: "web" | "telegram" | "phone"; // phone: Ring Rescue called them
  controlBy: string | null;
  flags: { late30: boolean; open2h: boolean }; // not contacted within 30 min; unresolved after 2 h
}

export interface ThreadMsg {
  seq: number;
  author: "customer" | "bot" | "desk";
  text: string;
  at: string;
  gloss: string | null; // the English line under a customer message
  reader: string | null;
  templateIds: string[] | null;
}
export interface EventView {
  id: number;
  kind: string;
  detail: Record<string, unknown>;
  at: string;
}
export interface OpView {
  id: string;
  proposalId: string;
  opType: OpType;
  body: Record<string, unknown>;
  key: string;
  status: string;
  attempts: number;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface ConversationView {
  id: string;
  awb: string;
  source: Source;
  channel: "web" | "telegram";
  phase: string;
  display: Display;
  control: "bot" | "human";
  controlVersion: number;
  controlBy: string | null;
  needsHuman: boolean;
  needsHumanReason: string | null;
  language: Lang;
  tags: string[];
  customer: string;
  phone: string; // masked
  address: { masked: string; city: string; pincode: string };
  brand: string;
  item: string;
  cod: number;
  paymentMode: string;
  reason: string;
  remark: string;
  attempt: number;
  failedAt: string;
  pending: { id: string; ops: { op: OpType; body: Record<string, unknown> }[] } | null;
  nextActionAt: string | null;
  reminderSentAt: string | null;
  createdAt: string;
  thread: ThreadMsg[];
  timeline: EventView[];
  ops: OpView[];
  shipment: { event: string; at: string }[]; // the TMS's own timeline: OUT_FOR_DELIVERY, DELIVERED, RTO_CONFIRMED...
  token: string; // the customer's chat link
  telegram: { link: string; linked: boolean } | null; // the Customers page's start link, when the bot is set up
  actions: Record<Action, boolean>; // the brand's allowed actions, captured when the conversation started
  now: string; // the server's clock: booking days and ages follow it, not the browser's
}

// A takeover nobody is working on goes back to the bot: after this long with nothing done by the desk and nothing
// written by the customer. Five minutes of desk time is ₹10, all a rescue may cost.
export const IDLE_MIN = 5;

export function display(c: { phase: string; needsHuman: boolean; outcome: string | null; status?: string | undefined } | null): Display {
  if (!c) return "new";
  if (c.outcome === "superseded" || c.phase === "closed") return "closed";
  if (c.phase === "opted_out") return "stopped";
  if (c.needsHuman) return "needs_person";
  if (c.status === "RTO_CONFIRMED") return "returned";
  if (c.phase === "resolved") return "booked";
  return "waiting";
}

// ---- the tracker (Failed, Contacted, Replied, Confirmed, In TMS, Reminder, Out, Delivered or Returned) ----
// Our only reminder is the no-reply one, so it sits where it happens: after Contacted, skipped when the
// customer answered first. Ring Rescue's one call comes after it. Every done step carries its time.
export const STEP_KEYS = ["failed", "contacted", "reminder", "called", "replied", "confirmed", "tms", "out", "end"] as const;
export type StepKey = (typeof STEP_KEYS)[number];
// The same short names everywhere; "end" reads "Returned" on a returned shipment.
export const STEP_LABEL: Record<StepKey, string> = { failed: "Failed", contacted: "Contacted", reminder: "Reminder", called: "Called", replied: "Replied", confirmed: "Confirmed", tms: "In TMS", out: "Out", end: "Delivered" };
// The call's events the tracker reads.
export const CALL_STEPS = ["call_queued", "call_answered", "call_key", "call_ended", "call_cancelled"];
export interface Step {
  key: StepKey;
  label: string;
  state: "done" | "current" | "skipped" | "todo" | "problem";
  at: string | null; // when it happened; for a current reminder, when it is due
  replayed?: boolean;
  detail?: string | null; // the tracking page: the reason, or the booked day and slot, in the customer's language
  time?: string | null; // the tracking page: `at` already written in the customer's language
}
export const LANDED = new Set(["done", "noop", "reconciled"]);
const earliest = (xs: (string | undefined)[]) => xs.filter((x): x is string => Boolean(x)).sort()[0] ?? null;
// Only what the steps read, so Live tracking can build it from bulk queries; a ConversationView fits as it is.
export interface TrackerInput {
  failedAt: string;
  phase: string;
  nextActionAt: string | null;
  reminderSentAt: string | null;
  thread: Pick<ThreadMsg, "author" | "at">[];
  timeline: Pick<EventView, "kind" | "detail" | "at">[];
  ops: Pick<OpView, "id" | "opType" | "status" | "createdAt" | "updatedAt">[];
  shipment: { event: string; at: string }[];
}

export function trackerSteps(v: TrackerInput): Step[] {
  const s = (key: StepKey, state: Step["state"], at: string | null = null, extra: Partial<Step> = {}): Step => ({ key, label: STEP_LABEL[key], state, at, ...extra });
  const opener = v.thread.find((m) => m.author !== "customer");
  const call = (kind: string) => v.timeline.filter((e) => e.kind === kind).at(-1);
  const [queued, answered, ended, cancelled] = [call("call_queued"), call("call_answered"), call("call_ended"), call("call_cancelled")];
  // A key pressed on the call is a reply too.
  const reply = [v.thread.find((m) => m.author === "customer"), v.timeline.find((e) => e.kind === "call_key" && e.detail.key)].filter((x) => x !== undefined).sort((a, b) => a.at.localeCompare(b.at))[0];
  const stopped = v.phase === "opted_out";
  const writes = v.ops.filter((o) => o.opType !== "opt-out");
  const landed = writes.filter((o) => LANDED.has(o.status));
  const ids = new Set(writes.map((o) => o.id));
  const replayed = v.timeline.some((e) => e.kind === "tms_attempt" && ids.has(String(e.detail.operation_id)) && e.detail.replayed === true);
  const firstLanded = earliest(landed.map((o) => o.updatedAt));
  const after = (event: string) => v.shipment.find((e) => e.event === event && (!firstLanded || e.at >= firstLanded));
  // A write's answer carries no timeline, so our own return shows as a landed rto, and a re-attempt after it undoes
  // it. With no such write of ours, the TMS's timeline decides.
  const rtoEvent = v.shipment.find((e) => e.event === "RTO_CONFIRMED" || e.event === "RTO_DELIVERED");
  const lastTurn = landed.filter((o) => o.opType === "rto" || o.opType === "reattempt").sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)).at(-1);
  const returned = lastTurn ? (lastTurn.opType === "rto" ? { at: rtoEvent?.at ?? lastTurn.updatedAt } : undefined) : rtoEvent;
  const out = after("OUT_FOR_DELIVERY");
  const delivered = after("DELIVERED");

  return [
    s("failed", "done", v.failedAt),
    opener ? s("contacted", "done", opener.at) : s("contacted", "todo"),
    v.reminderSentAt // this conversation's own: the timeline is the shipment's
      ? s("reminder", "done", v.reminderSentAt)
      : reply || stopped
        ? s("reminder", "skipped")
        : opener && v.nextActionAt
          ? s("reminder", "current", v.nextActionAt)
          : s("reminder", "todo"),
    answered
      ? s("called", "done", answered.at)
      : ended
        ? s("called", "problem", ended.at) // no answer, busy, or the call failed
        : cancelled
          ? s("called", "skipped")
          : queued
            ? s("called", "current", typeof queued.detail.due === "string" ? queued.detail.due : null)
            : s("called", reply || stopped ? "skipped" : "todo"),
    reply ? s("replied", "done", reply.at) : s("replied", "todo"),
    writes.length > 0 ? s("confirmed", "done", earliest(writes.map((o) => o.createdAt))) : s("confirmed", stopped ? "skipped" : "todo"),
    firstLanded
      ? s("tms", "done", firstLanded, { replayed })
      : writes.some((o) => o.status === "pending")
        ? s("tms", "current", null, { replayed })
        : writes.some((o) => o.status === "failed")
          ? s("tms", "problem")
          : s("tms", stopped ? "skipped" : "todo"),
    out ? s("out", "done", out.at) : s("out", returned || stopped ? "skipped" : "todo"),
    returned ? s("end", "done", returned.at, { label: "Returned" }) : delivered ? s("end", "done", delivered.at) : s("end", stopped ? "skipped" : "todo"),
  ];
}

// ---- Live tracking: one tracker per open shipment, the stage counts over them, the latest events ----
export const STAGES = ["failed", "contacted", "replied", "confirmed", "tms", "out", "delivered", "returned", "reminder", "called"] as const;
export type StageKey = (typeof STAGES)[number];
export function stageCounts(trackers: Step[][]): Record<StageKey, number> {
  const n = Object.fromEntries(STAGES.map((k) => [k, 0])) as Record<StageKey, number>;
  for (const steps of trackers) for (const s of steps) if (s.state === "done") n[s.key === "end" ? (s.label === "Returned" ? "returned" : "delivered") : s.key]++;
  return n;
}
export interface LiveRow {
  id: string;
  awb: string;
  brand: string;
  lang: Lang;
  source: Source;
  display: Display;
  needsHumanReason: string | null;
  steps: Step[];
  waitingYesSince: string | null; // a read-back is out: when it was sent
  nextActionAt: string | null; // the reminder's due time while no reply came
  lastBotAt: string | null;
  booked: { date: string; slot: string } | null; // the re-attempt the TMS confirmed
  lastAt: string;
}
export interface LiveFeedItem {
  id: number;
  conversationId: string;
  awb: string;
  lang: Lang;
  kind: string;
  detail: Record<string, unknown>;
  at: string;
  op: { opType: OpType; body: Record<string, unknown> } | null; // the operation a TMS event is about
}
export interface LiveView {
  now: string;
  total: number; // open shipments; rows holds the newest of them
  rows: LiveRow[];
  stages: Record<StageKey, number>;
  feed: LiveFeedItem[];
}

// ---- Home: the public page's figures, numbers only ----
export interface HomeView {
  rescued: number; // as Metrics counts them
  contacted: number;
  played: number; // of those, the parcels whose customer our script played (source `simulated`)
  waiting: number; // open, the bot waiting on the customer
  desk: number; // needs a person, or the desk holds it
  doubles: number; // shipments whose re-attempt the TMS took twice for one proposal; should be 0
  today: { newTime: number; newAddress: number; payOnline: number; sendBack: number; person: number; stop: number }; // customers, IST day, none of the played ones
}

// ---- Ring Rescue: calls for customers who haven't replied ----
export type CallStatus = "waiting" | "queued" | "dialling" | "ringing" | "answered" | "ended" | "cancelled";
export interface CallRow {
  id: string;
  conversationId: string;
  awb: string;
  customer: string; // first name and initial
  lang: Lang;
  brand: string;
  reason: string;
  status: CallStatus; // waiting: the test person, before its reminder
  outcome: string | null; // booked, saving, desk, opted_out, no_answer, busy, hung_up, failed, no_key, book_failed; cancelled: replied, opted_out, desk, replaced...
  testPerson: boolean;
  dueAt: string | null;
  reminderAt: string | null; // a waiting call: its reminder's due time, when the call is queued
  silentSince: string; // the customer's last message, or the opener when they never wrote
  dialledAt: string | null;
  answeredAt: string | null;
  endedAt: string | null;
  durationS: number | null;
  keys: string[];
  blocked: string | null; // "Sandbox: not dialled"
  canCall: { ok: boolean; reason: string | null }; // Call now, or why not
  events: EventView[]; // this call's call_* events
}
export interface CallsView {
  now: string;
  on: boolean; // a provider is set up
  hours: { open: boolean; next: string | null }; // 10:00 to 19:00 IST; next: when it opens
  testNumber: string | null; // VOICE_TEST_TO, masked
  counts: { queued: number; calling: number; answered: number; booked: number; noAnswer: number; desk: number }; // today, IST
  rows: CallRow[];
}

// ---- the Why panel: what was understood, by which rule, the proposal, the yes, the operation and its
// key, each attempt, and whether the TMS replayed it ----
export interface Why {
  proposalId: string;
  ops: OpView[];
  by: "customer" | "desk";
  deskBy: string | null;
  understood: { text: string; gloss: string | null; reader: string | null } | null;
  rule: string;
  proposal: string | null; // the read-back the customer said yes to
  yes: { text: string; gloss: string | null; at: string } | null;
  attempts: { op: OpType; status: number | string; ms: number; replayed: boolean; at: string }[];
  replayed: boolean;
}
export const RULE: Record<OpType, string> = {
  reattempt: "A re-attempt is written only after the customer says yes to the day and slot read back to them.",
  address: "The pincode was checked with the TMS before the address was written.",
  "payment-mode": "Switched to prepaid after a yes. Nothing says a payment was received.",
  rto: "A return is written only after a clear yes.",
  "opt-out": "STOP opts out at once: recorded on our side first, then in the TMS.",
};
// Row 22: an instruction in the same message as an opt-out is written without a read-back.
export const WITH_OPT_OUT_RULE = "Written without a read-back because it came in the same message as an opt-out: asking would mean messaging them again. Then the opt-out.";
// A desk write: a person decided, so no read-back was answered. The checks and the write path are the bot's.
export const DESK_RULE: Record<OpType, string> = {
  reattempt: "The desk booked it through the bot's write path: the same checks (no Sunday, no slot that's already over) and its own key.",
  address: "The desk's address went through the same pincode check with the TMS before it was written.",
  "payment-mode": "The desk switched it to prepaid. Nothing says a payment was received.",
  rto: "The desk confirmed the return, after the customer said so.",
  "opt-out": "The desk opted the customer out: recorded on our side first, then in the TMS.",
};

export function whyPanels(v: Pick<ConversationView, "thread" | "timeline" | "ops">): Why[] {
  const groups = new Map<string, OpView[]>();
  for (const o of v.ops) groups.set(o.proposalId, [...(groups.get(o.proposalId) ?? []), o]);
  const lastCustomer = (until: string) => v.thread.filter((m) => m.author === "customer" && m.at <= until).at(-1) ?? null;
  return [...groups.entries()].map(([proposalId, ops]) => {
    const ids = new Set(ops.map((o) => o.id));
    const decided = earliest(ops.map((o) => o.createdAt)) ?? "";
    const proposed = v.timeline.find((e) => e.kind === "proposal" && e.detail.proposal_id === proposalId);
    const desk = v.timeline.find((e) => e.kind === "desk_write" && e.detail.proposal_id === proposalId);
    const trigger = lastCustomer(proposed?.at ?? decided);
    const readBack = proposed ? v.thread.find((m) => m.author === "bot" && m.at >= proposed.at) : undefined;
    const yes = desk || !proposed ? null : lastCustomer(decided);
    const attempts = v.timeline
      .filter((e) => e.kind === "tms_attempt" && ids.has(String(e.detail.operation_id)))
      .map((e) => ({ op: e.detail.op as OpType, status: e.detail.status as number | string, ms: Number(e.detail.ms ?? 0), replayed: e.detail.replayed === true, at: e.at }));
    const first = ops[0] as OpView;
    const row22 = !desk && ops.some((o) => o.opType === "opt-out") && ops.some((o) => o.opType !== "opt-out");
    return {
      proposalId,
      ops,
      by: desk ? "desk" : "customer",
      deskBy: desk ? String(desk.detail.by ?? "") : null,
      understood: desk || !trigger ? null : { text: trigger.text, gloss: trigger.gloss, reader: trigger.reader },
      rule: row22 ? WITH_OPT_OUT_RULE : (desk ? DESK_RULE : RULE)[first.opType],
      proposal: readBack?.text ?? null,
      yes: yes ? { text: yes.text, gloss: yes.gloss, at: yes.at } : null,
      attempts,
      replayed: attempts.some((a) => a.replayed),
    };
  });
}
