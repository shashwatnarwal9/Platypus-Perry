// What the console shows (section 12; UI §6, §7), shared by the server that builds it and the pages that draw it.
// Pure: the phases people see, the tracker's steps, and the Why panel behind each write.
import type { Action } from "./brand.js";
import type { Lang } from "./lang.js";
import type { OpType } from "./policy.js";

export type Source = "live" | "demo" | "simulated" | "eval";
// The only reasons a return carries to the TMS, for the bot and the desk alike: never typed text (section 8: no PII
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
  channel: "web" | "telegram";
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
  simulateLoss: boolean;
  actions: Record<Action, boolean>; // the brand's allowed actions, captured when the conversation started
  now: string; // the server's clock: booking days and ages follow it, not the browser's
}

export function display(c: { phase: string; needsHuman: boolean; outcome: string | null; status?: string | undefined } | null): Display {
  if (!c) return "new";
  if (c.outcome === "superseded" || c.phase === "closed") return "closed";
  if (c.phase === "opted_out") return "stopped";
  if (c.needsHuman) return "needs_person";
  if (c.status === "RTO_CONFIRMED") return "returned";
  if (c.phase === "resolved") return "booked";
  return "waiting";
}

// ---- the tracker (UI §6: Failed, Contacted, Replied, Confirmed, In TMS, Reminder, Out, Delivered or Returned) ----
// Our only reminder is the no-reply one (section 9), so it sits where it happens: after Contacted, skipped when the
// customer answered first. Every done step carries its time.
export type StepKey = "failed" | "contacted" | "reminder" | "replied" | "confirmed" | "tms" | "out" | "end";
export interface Step {
  key: StepKey;
  label: string;
  state: "done" | "current" | "skipped" | "todo" | "problem";
  at: string | null; // when it happened; for a current reminder, when it is due
  replayed?: boolean;
}
const LANDED = new Set(["done", "noop", "reconciled"]);
const earliest = (xs: (string | undefined)[]) => xs.filter((x): x is string => Boolean(x)).sort()[0] ?? null;
type TrackerInput = Pick<ConversationView, "failedAt" | "thread" | "timeline" | "ops" | "shipment" | "nextActionAt" | "reminderSentAt" | "phase">;

export function trackerSteps(v: TrackerInput): Step[] {
  const s = (key: StepKey, label: string, state: Step["state"], at: string | null = null, extra: Partial<Step> = {}): Step => ({ key, label, state, at, ...extra });
  const opener = v.thread.find((m) => m.author !== "customer");
  const reply = v.thread.find((m) => m.author === "customer");
  const stopped = v.phase === "opted_out";
  const writes = v.ops.filter((o) => o.opType !== "opt-out");
  const landed = writes.filter((o) => LANDED.has(o.status));
  const ids = new Set(writes.map((o) => o.id));
  const replayed = v.timeline.some((e) => e.kind === "tms_attempt" && ids.has(String(e.detail.operation_id)) && e.detail.replayed === true);
  const firstLanded = earliest(landed.map((o) => o.updatedAt));
  const after = (event: string) => v.shipment.find((e) => e.event === event && (!firstLanded || e.at >= firstLanded));
  const returned = v.shipment.find((e) => e.event === "RTO_CONFIRMED" || e.event === "RTO_DELIVERED");
  const out = after("OUT_FOR_DELIVERY");
  const delivered = after("DELIVERED");

  return [
    s("failed", "Failed", "done", v.failedAt),
    opener ? s("contacted", "Contacted", "done", opener.at) : s("contacted", "Contacted", "todo"),
    v.reminderSentAt // this conversation's own: the timeline is the shipment's
      ? s("reminder", "Reminder", "done", v.reminderSentAt)
      : reply || stopped
        ? s("reminder", "Reminder", "skipped")
        : opener && v.nextActionAt
          ? s("reminder", "Reminder", "current", v.nextActionAt)
          : s("reminder", "Reminder", "todo"),
    reply ? s("replied", "Replied", "done", reply.at) : s("replied", "Replied", "todo"),
    writes.length > 0 ? s("confirmed", "Confirmed", "done", earliest(writes.map((o) => o.createdAt))) : s("confirmed", "Confirmed", stopped ? "skipped" : "todo"),
    firstLanded
      ? s("tms", "In TMS", "done", firstLanded, { replayed })
      : writes.some((o) => o.status === "pending")
        ? s("tms", "In TMS", "current", null, { replayed })
        : writes.some((o) => o.status === "failed")
          ? s("tms", "In TMS", "problem")
          : s("tms", "In TMS", stopped ? "skipped" : "todo"),
    out ? s("out", "Out", "done", out.at) : s("out", "Out", returned || stopped ? "skipped" : "todo"),
    returned ? s("end", "Returned", "done", returned.at) : delivered ? s("end", "Delivered", "done", delivered.at) : s("end", "Delivered", stopped ? "skipped" : "todo"),
  ];
}

// ---- the Why panel (section 12): what was understood, by which rule, the proposal, the yes, the operation and its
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
  reattempt: "A re-attempt is written only after the customer says yes to the day and slot read back to them (section 9.4).",
  address: "The pincode was checked with the TMS before the address was written (section 2).",
  "payment-mode": "Switched to prepaid after a yes. Nothing says a payment was received.",
  rto: "A return is written only after a clear yes (section 9.5).",
  "opt-out": "STOP opts out at once: recorded on our side first, then in the TMS (section 11.3).",
};
// Row 22: an instruction in the same message as an opt-out is written without a read-back (section 9.5).
export const WITH_OPT_OUT_RULE = "Written without a read-back because it came in the same message as an opt-out: asking would mean messaging them again (section 9.5, row 22). Then the opt-out.";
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
