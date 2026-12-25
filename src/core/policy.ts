// docs/conversation-rules.md as code: conversation state + what the message meant + the clock -> what to say and what to write.
// Pure. The engine does the I/O (pincode check, writes) and picks the outcome template from what actually happened.
// Only a proposal (complete details + one yes/no question) can be accepted with a bare yes.
import { type Action, allows, type BrandRules } from "./brand.js";
import type { Lang } from "./lang.js";
import { type Intent, type Parsed, parse } from "./parse.js";
import { alternative, earliest, istDate, lastDay, resolveDay, SLOTS, type Slot, slotProblem, upcoming } from "./slots.js";
import type { Address, Piece } from "./templates.js";
import { RTO_REASONS } from "./view.js";

export type OpType = "address" | "payment-mode" | "reattempt" | "rto" | "opt-out";
export type Op = { op: OpType; body: Record<string, unknown> };
export type Phase = "awaiting_customer" | "collecting" | "confirming" | "writing" | "resolved" | "closed" | "opted_out";
export type Ask =
  | "day_slot"
  | "when_deliver"
  | "slot"
  | "address"
  | "pincode"
  | "street"
  | "pay_or_cash"
  | "deliver_or_return"
  | "how_proceed"
  | "change"
  | "what_change"
  | "choices"
  | "none";

// What the TMS told us, captured when the conversation started and refreshed after writes.
export interface Facts {
  first: string;
  name?: string; // the full name, for masking only; conversations from before it was kept lack it
  brand: string;
  item: string;
  amount: number;
  reason: string;
  remark: string;
  address: Address; // on file
  paymentMode: string;
  paymentLink: string | null;
  status: string;
  nextAttempt: { date: string; slot: string } | null;
  rtoAt: string | null; // when the return was confirmed, if it was
}
// Details collected so far; a proposal is made once they are complete.
export interface Draft {
  date?: string;
  slot?: Slot;
  addr?: { line1?: string; landmark?: string | null; pincode?: string };
  prepaid?: boolean;
  rto?: boolean;
  never?: boolean; // "I never ordered it": the read-back adds that a relative may have
}
export interface Ctx {
  facts: Facts;
  lang: Lang;
  ask: Ask;
  draft: Draft;
  n: { clarify: number; concession: number; changes: number; pin: number };
  lastWrite?: { ops: OpType[]; at: string };
  silent?: boolean; // closed after abuse: no reminder
  brand?: BrandRules; // as it was when the conversation started; older conversations have none
}
export interface Proposal {
  id: string;
  ops: Op[];
  draft: Draft;
  pieces: Piece[];
}
export interface Cfg {
  rtoUndoMin: number;
}
export interface Turn {
  text: string;
  r: Parsed;
  uncertain: boolean; // the LLM couldn't read it: a question or a read-back only, never a write
  rules?: Parsed; // the rules' own reading, when the model read the message too
  pin?: { pincode: string; valid: boolean; serviceable: boolean } | null; // the TMS answer for the pincode in this message
  now: Date;
  cfg: Cfg;
}
export interface Plan {
  pieces: Piece[];
  ctx: Ctx;
  phase: Phase;
  propose?: { ops: Op[]; draft: Draft }; // becomes the pending proposal; `pieces` is its read-back
  confirm?: boolean; // execute the pending proposal; the reply comes from afterWrite
  optOut?: Op[]; // instruction ops written before the opt-out (row 22)
  dropProposal?: boolean;
  human?: string; // needs_human reason
  tag?: string;
}

export const newCtx = (facts: Facts, lang: Lang, ask: Ask): Ctx => ({ facts, lang, ask, draft: {}, n: { clarify: 0, concession: 0, changes: 0, pin: 0 } });
// What the customer sees: the brand's display name, not the TMS's string.
const facts = (c: Ctx) => ({ first: c.facts.first, brand: c.brand?.displayName || c.facts.brand, item: c.facts.item, amount: c.facts.amount });

// A question offers only what the brand allows. One that would offer nothing allowed asks how to proceed,
// and whatever the answer asks for that isn't allowed goes to the desk (build).
const HOW = { pieces: ["q.how_proceed"] as Piece[], ask: "how_proceed" as Ask };
export function offer(b: BrandRules | undefined, ask: Ask): { pieces: Piece[]; ask: Ask } {
  const ok = (a: Action) => allows(b, a);
  const day = ok("reattempt") ? { pieces: ["q.day_slot"] as Piece[], ask: "day_slot" as Ask } : HOW;
  if (ask === "day_slot") return day;
  if (ask === "address") return ok("address") ? { pieces: ["q.address"], ask } : day;
  if (ask === "pay_or_cash") return !ok("prepaid") ? (ok("reattempt") ? { pieces: ["cash.again", "q.day_slot"], ask: "day_slot" } : HOW) : ok("reattempt") ? { pieces: ["q.pay_or_cash"], ask } : HOW;
  if (ask === "deliver_or_return") return ok("rto") && ok("reattempt") ? { pieces: ["q.deliver_or_return"], ask } : day;
  return { pieces: [ask === "change" ? "q.change" : "q.how_proceed"], ask };
}
// Row 32's numbered choices, each with the action it asks for.
const CHOICES: [1 | 2 | 3 | 4, Action][] = [
  [1, "reattempt"],
  [2, "address"],
  [3, "prepaid"],
  [4, "rto"],
];

// The opener asks an open question, never a proposal (a bare "yes" must not book anything).
export function opener(f: Facts, b?: BrandRules): { pieces: Piece[]; ask: Ask } {
  const p = { first: f.first, brand: b?.displayName || f.brand, item: f.item, amount: f.amount };
  const greet: Piece = ["open.greet", p];
  const stop: Piece = "open.stop";
  const asking = (why: Piece, ask: Ask) => {
    const o = offer(b, ask);
    return { pieces: [greet, why, ...o.pieces, stop], ask: o.ask };
  };
  if (f.status === "REATTEMPT_SCHEDULED" && f.nextAttempt && SLOTS.includes(f.nextAttempt.slot as Slot))
    return asking(["why.booked", { date: f.nextAttempt.date, slot: f.nextAttempt.slot as Slot }], "change");
  if (f.status === "RTO_CONFIRMED") return asking("why.returned", "change");
  const r = failure(f, b);
  return asking(r.why, r.ask);
}

// What went wrong on the failed attempt, in the opener's words, and what to ask about it. The tracking page says
// the reason the same way.
export function failure(f: Facts, b?: BrandRules): { why: Piece; ask: Ask } {
  const remark = f.remark.toLowerCase();
  switch (f.reason) {
    case "CUSTOMER_NOT_REACHABLE":
      return { why: "why.not_reachable", ask: "day_slot" };
    case "ADDRESS_ISSUE": {
      // Use the courier's remark only when it agrees with the reason (sandbox clones carry a stale one). A brand that
      // takes no new address gets the plain reason: we won't ask for what's missing.
      const gap = !allows(b, "address") ? "why.address" : /house/u.test(remark) ? "gap.house" : /landmark/u.test(remark) ? "gap.landmark" : /pincode/u.test(remark) ? "gap.pincode" : "why.address";
      return { why: gap, ask: "address" };
    }
    case "COD_NOT_READY":
      return { why: ["why.cod", { amount: f.amount }], ask: "pay_or_cash" };
    case "CUSTOMER_REFUSED":
      return { why: "why.refused", ask: "deliver_or_return" };
    case "FUTURE_DELIVERY_REQUESTED":
      return { why: "why.future", ask: "day_slot" };
    default:
      return { why: "why.other", ask: "how_proceed" };
  }
}

export function openQuestion(c: Ctx): Piece {
  const q: Record<Ask, Piece> = {
    day_slot: "q.day_slot",
    when_deliver: "q.when_deliver",
    slot: ["q.slot", { date: c.draft.date }],
    address: "q.address",
    pincode: "q.pincode",
    street: "q.street",
    pay_or_cash: "q.pay_or_cash",
    deliver_or_return: "q.deliver_or_return",
    how_proceed: "q.how_proceed",
    change: "q.change",
    what_change: "q.what_change",
    choices: "q.choices",
    none: "q.how_proceed",
  };
  return q[c.ask];
}

// The slots we offer unasked, on the call's keypad and in the reminder: the chat's own chips, tomorrow evening and
// tomorrow morning, evening first. Each moves to the next day that takes it when tomorrow doesn't (a Sunday). None when
// the brand allows no re-attempt.
export function nextSlots(c: Ctx, now: Date): { date: string; slot: Slot }[] {
  if (!allows(c.brand, "reattempt")) return [];
  const tomorrow = istDate(now, 1);
  return (["evening", "morning"] as const).flatMap((slot) => {
    const date = slotProblem(tomorrow, slot, now) === null ? tomorrow : alternative(tomorrow, slot, now);
    return date ? [{ date, slot }] : [];
  });
}

// Pincode to city for the read-back (accept a pincode from another city, show the city it belongs to).
// Known limit: the pilot cities by prefix; an unknown prefix leaves `city` out, and the TMS keeps the old one.
const PIN_CITY: [string, string][] = [
  ["110", "Delhi"],
  ["400", "Mumbai"],
  ["401", "Mumbai"],
  ["411", "Pune"],
  ["412", "Pune"],
  ["560", "Bengaluru"],
  ["600", "Chennai"],
  ["641", "Coimbatore"],
  ["500", "Hyderabad"],
  ["226", "Lucknow"],
  ["800", "Patna"],
  ["302", "Jaipur"],
];
export const cityOf = (pincode: string) => PIN_CITY.find(([p]) => pincode.startsWith(p))?.[1] ?? null;
const HOUSE_ONLY = /^(?:(?:house|flat|plot|h\.?\s?no\.?|no\.?|#)\s*)?[a-z]?\s?-?\s?\d+[a-z]?(?:\s*[/-]\s*\d+[a-z]?)?$/iu;

const ACTIONABLE: Intent[] = ["reschedule", "fix_address", "pay_online", "refuse", "never_ordered", "confirm", "reject_proposal", "ask_order_info", "courier_never_came"];
const DESK: [Intent, Piece, string][] = [
  ["wrong_person", "sorry.trouble", "wrong_person"],
  ["already_received", "desk.check", "already_received"],
  ["already_paid", "desk.check", "already_paid"],
  ["parcel_problem", "desk.check", "parcel_problem"],
  ["ask_human", "human", "asked_for_human"],
];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const hasDetails = (r: Parsed) => r.day.kind !== "none" || r.slot !== "none" || r.address.line1 !== null || r.address.landmark !== null || r.pincodeRaw !== null;

// Fold this message's details into the draft. A new kind of request replaces the old one. `unsure`: a refusal that
// may cancel the very delivery it names, so neither a booking nor a return; ask.
function absorb(d0: Draft, r: Parsed, now: Date): { d: Draft; any: boolean; unsure?: true } {
  const d: Draft = { ...d0, addr: d0.addr ? { ...d0.addr } : undefined };
  const I = new Set(r.intents);
  const named = r.day.kind !== "none" || r.slot !== "none";
  // A "yes, return it" keeps the reason of the return it agrees to, so it matches the proposal.
  const rto = { d: { rto: true, never: I.has("never_ordered") || (d0.rto === true && d0.never === true) }, any: true };
  if (I.has("never_ordered") || (I.has("refuse") && !named)) return rto;
  if (I.has("refuse")) {
    // A refusal next to a day or a slot. To a proposed return it agrees ("वापस भेज दो कल"). To a delivery proposed for
    // another time it turns that time down for the one named ("வேண்டாம், புதன் மதியம்"). Otherwise it may cancel the
    // delivery it names ("kal shaam ki delivery cancel karo", or "cancel kal subah" to that very proposal).
    if (d0.rto) return rto;
    const date = r.day.kind !== "none" ? resolveDay(r.day, now) : d0.date;
    const slot = SLOTS.includes(r.slot as Slot) ? (r.slot as Slot) : d0.slot;
    if (!(d0.date && d0.slot && (date !== d0.date || slot !== d0.slot))) return { d: d0, any: false, unsure: true };
  }
  let any = false;
  if (r.day.kind !== "none") {
    const date = resolveDay(r.day, now);
    if (date) [d.date, any] = [date, true];
  }
  if (SLOTS.includes(r.slot as Slot)) [d.slot, any] = [r.slot as Slot, true];
  if (r.slot === "any" && !d.slot) {
    const e = earliest(now, undefined);
    const onDay = d.date ? SLOTS.find((s) => slotProblem(d.date as string, s, now) === null) : e?.slot;
    if (onDay) [d.slot, any] = [onDay, true];
  }
  if (I.has("reschedule") || any) [d.rto, d.never] = [false, false];
  if (r.address.line1 || r.address.landmark || r.pincode) {
    d.addr = { ...d.addr };
    if (r.address.line1) d.addr.line1 = r.address.line1;
    if (r.address.landmark) d.addr.landmark = r.address.landmark;
    if (r.pincode) d.addr.pincode = r.pincode;
    any = true;
  }
  if (I.has("pay_online")) [d.prepaid, any] = [true, true];
  return { d, any };
}

type Built = { pieces: Piece[]; ask?: Ask; propose?: { ops: Op[]; draft: Draft }; human?: string; phase?: Phase };

// From a draft to the next message: one question if something is missing, else one proposal for everything. Section
// 13: an action the brand doesn't allow is never proposed. Online payment is declined in words and the rest goes on;
// the others need a person.
function build(c: Ctx, d: Draft, t: Turn, wantsAddress: boolean, wantsDelivery: boolean): Built | null {
  const payOff = d.prepaid === true && !c.facts.paymentMode.startsWith("PREPAID") && !allows(c.brand, "prepaid");
  if (payOff) d.prepaid = false;
  const b = draftToBuilt(c, d, t, wantsAddress, wantsDelivery);
  if (!payOff) return b;
  if (b) return { ...b, pieces: ["pay.off", ...b.pieces] };
  const o = offer(c.brand, "pay_or_cash");
  return { pieces: ["pay.off", ...o.pieces], ask: o.ask };
}
const desk = (why: string): Built => ({ pieces: ["human"], ask: "none", human: why });

function draftToBuilt(c: Ctx, d: Draft, t: Turn, wantsAddress: boolean, wantsDelivery: boolean): Built | null {
  const f = c.facts;
  if (d.rto) {
    if (f.status === "RTO_CONFIRMED") return { pieces: ["why.returned"], ask: "none", phase: "resolved" };
    if (!allows(c.brand, "rto")) return desk("return_not_allowed");
    const pieces: Piece[] = [["rb.rto", facts(c)], ...(d.never ? (["rb.family"] as Piece[]) : []), "q.return"];
    return { pieces, propose: { ops: [{ op: "rto", body: { reason: d.never ? RTO_REASONS[1] : RTO_REASONS[0] } }], draft: d } };
  }
  const ops: Op[] = [];
  const rb: Piece[] = [];

  // Address (rows 5 to 8).
  if (d.addr || wantsAddress) {
    if (!allows(c.brand, "address")) return desk("address_not_allowed");
    const a = d.addr ?? {};
    if (!a.line1 && !a.landmark && !a.pincode) return { pieces: ["q.address"], ask: "address" };
    let line1 = a.line1 ?? f.address.line1;
    if (a.line1 && HOUSE_ONLY.test(a.line1.trim())) line1 = `${a.line1.trim()}, ${f.address.line1.replace(/^[\w/-]*\d[\w/-]*\s*,?\s*/u, "")}`; // row 7
    const pincode = a.pincode ?? (/pincode/iu.test(f.remark) && f.reason === "ADDRESS_ISSUE" ? undefined : f.address.pincode);
    if (t.r.pincodeProblem && !a.pincode) {
      const why: Piece = t.r.pincodeProblem === "five_digits" ? ["pin.five", { pin: t.r.pincodeRaw ?? "" }] : ["pin.bad", { pin: t.r.pincodeRaw ?? "" }];
      return pinRetry(c, why);
    }
    if (t.pin && a.pincode === t.pin.pincode && (!t.pin.valid || !t.pin.serviceable)) {
      const why: Piece = t.pin.valid ? ["pin.unserviceable", { pin: t.pin.pincode }] : ["pin.bad", { pin: t.pin.pincode }];
      d.addr = { ...a, pincode: undefined };
      return pinRetry(c, why);
    }
    if (!pincode) return { pieces: ["q.pincode"], ask: "pincode" };
    if (line1.trim().length < 5) return { pieces: ["q.street"], ask: "street" }; // the TMS refuses a line1 under 5 characters (T19)
    const address: Address = { line1: line1.trim(), landmark: a.landmark ?? f.address.landmark ?? null, city: cityOf(pincode) ?? "", pincode };
    const body: Record<string, unknown> = { line1: address.line1, landmark: address.landmark, pincode };
    if (address.city) body.city = address.city;
    ops.push({ op: "address", body });
    rb.push(["rb.address", { address }]);
  }

  // Payment (row 9). The switch is one-way: if it is already made, share the link the TMS gave.
  if (d.prepaid) {
    if (f.paymentMode.startsWith("PREPAID")) {
      if (ops.length === 0 && !d.date && !d.slot) return { pieces: [["done.paylink", { amount: f.amount, link: f.paymentLink ?? "" }], "q.when_deliver"], ask: "when_deliver" };
    } else {
      ops.push({ op: "payment-mode", body: { mode: "prepaid" } });
      rb.push(["rb.prepaid", facts(c)]);
    }
  }

  // Day and slot (rows 1 to 4).
  if (d.date || d.slot || wantsDelivery) {
    if (!allows(c.brand, "reattempt")) return desk("reattempt_not_allowed");
    if (d.date && !d.slot) {
      const p = slotProblem(d.date, "evening", t.now); // the last slot: if even that can't happen, the day can't
      const alt = p ? alternative(d.date, "evening", t.now) : null;
      if (p && alt) {
        const why: Piece = p === "SUNDAY" ? "why.sunday" : p === "SLOT_OVER" ? ["why.slot_over", { slot: "evening" }] : ["why.too_far", { last: lastDay(t.now) }];
        d.date = alt;
        return { pieces: [why, ["q.slot", { date: alt }]], ask: "slot" };
      }
      return { pieces: [["q.slot", { date: d.date }]], ask: "slot" }; // row 2
    }
    if (!d.date && d.slot) {
      const e = earliest(t.now, d.slot); // row 3
      if (e) d.date = e.date;
    }
    if (d.date && d.slot) {
      const problem = slotProblem(d.date, d.slot, t.now);
      if (problem) {
        const alt = alternative(d.date, d.slot, t.now);
        if (!alt) return { pieces: ["q.day_slot"], ask: "day_slot" };
        const why: Piece = problem === "SUNDAY" ? "why.sunday" : problem === "SLOT_OVER" ? ["why.slot_over", { slot: d.slot }] : ["why.too_far", { last: lastDay(t.now) }];
        d.date = alt;
        ops.push({ op: "reattempt", body: { date: alt, slot: d.slot } });
        return { pieces: [...rb, why, ["q.instead", { date: alt, slot: d.slot }]], propose: { ops, draft: d } }; // row 4
      }
      ops.push({ op: "reattempt", body: { date: d.date, slot: d.slot } });
      rb.push(["rb.reattempt", { date: d.date, slot: d.slot }]);
    } else if (ops.length === 0) return { pieces: ["q.day_slot"], ask: "day_slot" };
  }
  if (ops.length === 0) return null;
  return { pieces: ["rb.ok", ...rb, "q.correct"], propose: { ops, draft: d } };

  function pinRetry(c: Ctx, why: Piece): Built {
    if (c.n.pin >= 1) return { pieces: [why, "human"], ask: "pincode", human: "pincode_refused_twice" }; // row 6: if they insist, desk
    c.n.pin++;
    return { pieces: [why, "pin.kept", "q.pincode"], ask: "pincode" };
  }
}

// A proposal of what the customer asked for as it stands, not a counter-proposal (row 4) and not a question.
const plain = (b: Built) => ["q.correct", "q.return"].includes(b.pieces.at(-1) as string);

// Rows 20 and 22: opt out now, writing first only an instruction we could have proposed as it stands. Row 22 writes
// it without a yes, so it must be one the rules read too: a model that hears "return it" in "mujhe message mat bhejo"
// must not send the parcel back (after the opt-out the TMS refuses the re-attempt that could undo it).
function stopNow(c: Ctx, r: Parsed, t: Turn): Plan {
  const instruction = (x: Parsed) => {
    const { d } = absorb({}, x, t.now);
    const b = d.rto || d.addr || d.prepaid || (d.date && d.slot) ? build(c, d, t, false, false) : null;
    return b?.propose && plain(b) ? b.propose.ops : [];
  };
  const same = (o: Op[]) => JSON.stringify(o.map((x) => (x.op === "rto" ? x.op : x))); // a return's reason is wording
  const ops = instruction(r);
  return { pieces: [], ctx: c, phase: "opted_out", optOut: !t.rules || same(instruction(t.rules)) === same(ops) ? ops : [], dropProposal: true };
}

export function plan(c0: Ctx, phase: Phase, proposal: Proposal | null, t: Turn): Plan {
  const c: Ctx = structuredClone(c0);
  const r = t.r;
  const I = new Set(r.intents);
  const reply = (pieces: Piece[], ask: Ask, p: Partial<Plan> = {}): Plan => {
    c.ask = ask;
    return { pieces, ctx: c, phase: p.phase ?? (ask === "none" ? phase : "collecting"), ...p };
  };
  const actionable = r.intents.some((i) => ACTIONABLE.includes(i)) || hasDetails(r);
  // Only a proposal can be accepted with a bare yes. A reply that answers something and comes back
  // repeats the pending proposal, so a yes still has one to answer; a reply that changes course drops it.
  const back = (): Piece[] => (proposal ? proposal.pieces.filter((x) => x !== "rb.ok") : [openQuestion(c)]);

  // Row 20 and 22: an opt-out, with any clear instruction in the same message written first.
  if (I.has("opt_out")) {
    if (t.uncertain) return { pieces: ["q.stop_messages"], ctx: c, phase: "confirming", propose: { ops: [{ op: "opt-out", body: {} }], draft: {} } };
    return stopNow(c, r, t);
  }
  // Row 20 when we had to ask: a yes to "should we stop messaging you?" is the opt-out itself.
  if (proposal?.ops.some((o) => o.op === "opt-out") && I.has("confirm") && !I.has("reject_proposal") && !t.uncertain && !r.hedge) return stopNow(c, r, t);

  // Rows 27 to 29: the desk takes these. Nothing is written.
  for (const [intent, piece, why] of DESK) if (I.has(intent)) return reply([piece], c.ask === "none" ? "none" : c.ask, { human: why, dropProposal: true });

  // Row 18: abuse only gets one polite close and no reminder. Row 19: abuse with a request is ignored.
  if (I.has("abuse") && !actionable) {
    c.silent = true;
    return reply(["close.abuse"], "none", { phase: "closed", dropProposal: true });
  }
  // Row 16: no concession, never; the third time, the desk.
  if (I.has("ask_concession")) {
    c.n.concession++;
    const o = offer(c.brand, "deliver_or_return");
    if (c.n.concession >= 3) return reply(["human"], o.ask, { human: "concession_repeated", dropProposal: true });
    // Appendix A's refusal asks "deliver again, or return?": a brand without one of those gets its first sentence and
    // the question it allows.
    return o.ask === "deliver_or_return" ? reply(["concession"], o.ask, { dropProposal: true }) : reply(["concession.no", ...o.pieces], o.ask, { dropProposal: true });
  }
  // Row 17: off-topic or an attempt to change our instructions: one line back to the delivery. A day word on its
  // own ("who won the match today?") is not a delivery request.
  const onlyDay = !r.intents.some((i) => ACTIONABLE.includes(i)) && r.slot === "none" && !r.address.line1 && !r.address.landmark && r.pincodeRaw === null;
  if (I.has("off_topic") && (!actionable || onlyDay)) return reply(["redirect", ...back()], c.ask);

  // A bare yes with nothing to say yes to answers nothing either: it keeps the unclear streak (row 32).
  const bareYes = !proposal && c.ask !== "change" && !hasDetails(r) && r.intents.every((i) => i === "confirm");
  c.n.clarify = I.has("unclear") || bareYes ? c.n.clarify : 0;

  // Row 32's numbered choices: only those the brand allows count.
  const allowed = CHOICES.filter(([, a]) => allows(c.brand, a)).map(([n]) => n);
  const picked = c.ask === "choices" ? Number(/^\s*([1-4])\s*[.)]?\s*$/u.exec(t.text)?.[1]) : Number.NaN;
  const choice = allowed.includes(picked as 1) ? String(picked) : undefined;
  if (choice === "1") return reply(["q.day_slot"], "day_slot");
  if (choice === "2") return reply(["q.address"], "address");
  if (choice === "3" || choice === "4") {
    const b = build(c, choice === "3" ? { prepaid: true } : { rto: true }, t, false, false);
    if (b?.propose) return { pieces: b.pieces, ctx: { ...c, ask: "none", draft: b.propose.draft }, phase: "confirming", propose: b.propose };
  }

  // A pending proposal: yes, no, the same details again (= yes), or something new (row 14).
  if (proposal) {
    const { d, any, unsure } = absorb(proposal.draft, r, t.now);
    if (unsure) {
      const o = offer(c.brand, "deliver_or_return");
      return reply(o.pieces, o.ask, { dropProposal: true });
    }
    // A no that brings nothing new ("actually no, ..." with a day the rules couldn't settle) stays a no: rebuilding the
    // old draft would read the rejected proposal back, and a careless yes would book it (hard-set B011).
    const newRequest = (any || I.has("reschedule") || I.has("fix_address") || I.has("pay_online")) && (any || !I.has("reject_proposal"));
    if (newRequest) {
      const b = build(c, d, t, I.has("fix_address"), I.has("reschedule"));
      // The same details again count as a yes, but only to a plain proposal, and never with a no:
      // insisting on Sunday against "Monday instead?" is not a yes to Monday. A return's detail is the refusal:
      // "send it back" to "Should we return it?".
      const again = hasDetails(r) || (proposal.ops.every((o) => o.op === "rto") && (I.has("refuse") || I.has("never_ordered")));
      if (b?.propose && plain(b) && same(b.propose.ops, proposal.ops) && !I.has("reject_proposal") && (I.has("confirm") || again)) {
        if (t.uncertain || r.hedge) return { pieces: ["rb.check", ...proposal.pieces], ctx: c, phase: "confirming" };
        return { pieces: [], ctx: c, phase: "writing", confirm: true };
      }
      if (b) return fromBuilt(b, d, true);
    } else if (I.has("confirm") && !I.has("reject_proposal")) {
      // A yes with a hedge ("haan pata nahi") is no yes: read the proposal back, as for a reading we're unsure of.
      if (t.uncertain || r.hedge) return { pieces: ["rb.check", ...proposal.pieces], ctx: c, phase: "confirming" };
      return { pieces: [], ctx: c, phase: "writing", confirm: true };
    } else if (I.has("reject_proposal")) {
      c.draft = {};
      return reply(["q.what_change"], "what_change", { dropProposal: true });
    }
  }

  // Row 25: a second yes, ok, thanks or 👍 after a write: acknowledge, never write again.
  // "thanks" and emoji explain nothing, so they read as unclear: after a write, a short one gets the same answer.
  const short = t.text.trim().length <= 40;
  if (c.lastWrite && (phase === "resolved" || phase === "writing") && !hasDetails(r) && r.intents.every((i) => i === "confirm" || (i === "unclear" && short)))
    return reply(["ack"], "none", { phase });

  // Row 31: answer from TMS facts, then the open question.
  if (I.has("ask_order_info") && !hasDetails(r) && !I.has("reschedule")) {
    const f = c.facts;
    const booked = f.status === "REATTEMPT_SCHEDULED" ? upcoming(f.nextAttempt, t.now) : null; // one made in this chat can pass too
    const info: Piece =
      r.info_question === "amount"
        ? f.paymentMode.startsWith("PREPAID") && f.paymentLink
          ? ["done.paylink", { amount: f.amount, link: f.paymentLink }]
          : ["info.amount", facts(c)]
        : r.info_question === "who_are_you"
          ? ["info.who", facts(c)]
          : r.info_question === "when"
            ? booked && SLOTS.includes(booked.slot as Slot)
              ? ["why.booked", { date: booked.date, slot: booked.slot as Slot }]
              : "info.not_booked"
            : r.info_question === "what_order"
              ? ["info.order", facts(c)]
              : "redirect";
    return reply([info, ...back()], c.ask);
  }

  // Row 15: delivery wanted after the return was written: a re-attempt within RTO_UNDO_MIN, the desk after.
  const wantsDelivery = I.has("reschedule") || I.has("courier_never_came") || r.day.kind !== "none" || r.slot !== "none";
  if (c.facts.status === "RTO_CONFIRMED" && wantsDelivery) {
    const at = c.facts.rtoAt ? Date.parse(c.facts.rtoAt) : 0;
    if (t.now.getTime() - at > t.cfg.rtoUndoMin * 60_000) return reply(["rto.late", "human"], "none", { human: "rto_undo_late", dropProposal: true });
  }
  // Row 26: after two changes to a booking, the desk.
  if (c.lastWrite?.ops.includes("reattempt") && (r.day.kind !== "none" || r.slot !== "none") && c.n.changes >= 2) return reply(["human"], "none", { human: "changed_twice", dropProposal: true });

  // Rows 1 to 13 and 30: collect details, then propose.
  const { d, any, unsure } = absorb(c.draft, r, t.now);
  if (unsure) {
    const o = offer(c.brand, "deliver_or_return");
    return reply(o.pieces, o.ask);
  }
  const wantsAddress = I.has("fix_address") || ["address", "pincode", "street"].includes(c.ask);
  if (any || I.has("reschedule") || I.has("fix_address") || I.has("courier_never_came")) {
    const b = build(c, d, t, wantsAddress && (I.has("fix_address") || r.pincodeRaw !== null || r.address.line1 !== null || r.address.landmark !== null), wantsDelivery);
    if (b) {
      const p = fromBuilt(b, d, false);
      if (I.has("courier_never_came")) {
        p.pieces = ["sorry.courier", ...p.pieces];
        p.tag = "courier_dispute";
      }
      return p;
    }
  }

  // A bare yes to an open question answers nothing, so it counts as unclear below; never a
  // write. "Would you like to change it?" is the one yes-or-no question we ask without a proposal.
  if (I.has("confirm") && !I.has("reject_proposal") && c.ask === "change") return reply(["q.day_slot"], "day_slot");
  if (I.has("reject_proposal")) {
    if (c.ask === "change") return reply(["ack"], "none", { phase: "resolved" });
    return reply([openQuestion(c)], c.ask === "none" ? "how_proceed" : c.ask);
  }

  // Row 32: unclear. One question with examples; then numbered choices; then the desk.
  c.n.clarify++;
  if (c.n.clarify >= 3) return reply(["human"], c.ask, { human: "unclear", dropProposal: true });
  if (c.n.clarify === 2 && allowed.length >= 2) return reply([["q.choices", { choices: allowed }]], "choices", { dropProposal: true });
  if (c.n.clarify === 2) return reply(["human"], c.ask, { human: "unclear", dropProposal: true });
  if (proposal) return reply(["sorry.unclear", ...back()], "none");
  // The examples suggest only what the brand allows: "tomorrow evening", and "return it" if it may.
  const examples: Piece[] = !allows(c.brand, "reattempt") ? [] : allows(c.brand, "rto") ? ["examples"] : ["examples.day"];
  return reply(["sorry.unclear", ...examples, openQuestion(c)], c.ask === "none" ? "how_proceed" : c.ask);

  function fromBuilt(b: Built, d: Draft, replacing: boolean): Plan {
    if (b.propose) {
      if (c.lastWrite?.ops.includes("reattempt") && b.propose.ops.some((o) => o.op === "reattempt")) c.n.changes++;
      c.draft = b.propose.draft;
      c.ask = "none";
      return { pieces: b.pieces, ctx: c, phase: "confirming", propose: b.propose, dropProposal: replacing };
    }
    c.draft = d;
    c.ask = b.ask ?? c.ask;
    return { pieces: b.pieces, ctx: c, phase: b.phase ?? "collecting", human: b.human, dropProposal: replacing };
  }
}

// The reply after the write comes from what actually happened.
// `tms`: what the TMS said once the writes were done (its payment link, and the re-attempt it has booked, if any).
export function afterWrite(c0: Ctx, ops: Op[], outcome: "done" | "pending" | "failed", tms: { link: string | null; booked: { date: string; slot: string } | null }, code: string | null, now: Date): { pieces: Piece[]; ctx: Ctx; phase: Phase; human?: string } {
  const link = tms.link;
  const c: Ctx = structuredClone(c0);
  if (outcome === "pending") return { pieces: ["saving"], ctx: c, phase: "writing" };
  if (outcome === "failed") {
    c.ask = "none";
    return { pieces: ["failed"], ctx: c, phase: "collecting", human: `write_failed_${(code ?? "unknown").toLowerCase()}` };
  }
  const pieces: Piece[] = ["done"];
  const types = ops.map((o) => o.op);
  for (const o of ops) {
    if (o.op === "address") pieces.push("done.address");
    if (o.op === "payment-mode" && link) pieces.push(["done.paylink", { amount: c.facts.amount, link }]);
    if (o.op === "reattempt") pieces.push(["done.reattempt", { date: String(o.body.date), slot: o.body.slot as Slot }]);
    if (o.op === "rto") pieces.push("done.rto");
  }
  c.lastWrite = { ops: types, at: now.toISOString() };
  c.draft = {};
  if (link) c.facts.paymentLink = link;
  if (types.includes("payment-mode")) c.facts.paymentMode = "PREPAID_PENDING";
  if (types.includes("rto")) [c.facts.status, c.facts.rtoAt] = ["RTO_CONFIRMED", now.toISOString()];
  if (types.includes("reattempt")) {
    const o = ops.find((x) => x.op === "reattempt") as Op;
    [c.facts.status, c.facts.nextAttempt] = ["REATTEMPT_SCHEDULED", { date: String(o.body.date), slot: String(o.body.slot) }];
  }
  if (types.includes("address")) {
    const b = ops.find((x) => x.op === "address")?.body as Record<string, string | null>;
    c.facts.address = { line1: String(b.line1), landmark: b.landmark ?? null, city: b.city ?? c.facts.address.city, pincode: String(b.pincode) };
  }
  // Row 11: an address or payment fix doesn't bring the courier back, so ask when, unless the TMS still has a
  // re-attempt booked after it: the desk's, made while this write was pending. The TMS's
  // own answer decides, because the contract doesn't say whether an address write keeps an earlier booking.
  if (!types.includes("reattempt") && !types.includes("rto")) {
    if (tms.booked && SLOTS.includes(tms.booked.slot as Slot)) {
      [c.facts.status, c.facts.nextAttempt, c.ask] = ["REATTEMPT_SCHEDULED", tms.booked, "none"];
      return { pieces: [...pieces, ["done.reattempt", { date: tms.booked.date, slot: tms.booked.slot as Slot }]], ctx: c, phase: "resolved" };
    }
    if (c.facts.status === "REATTEMPT_SCHEDULED") [c.facts.status, c.facts.nextAttempt] = ["NDR", null];
    c.ask = "when_deliver";
    return { pieces: [...pieces, "q.when_deliver"], ctx: c, phase: "collecting" };
  }
  c.ask = "none";
  return { pieces, ctx: c, phase: "resolved" };
}

// Check again at the moment of confirmation. A proposal made at 23:50 can be wrong at 00:10 (T15):
// the same details are rebuilt against the clock, which gives a counter-proposal if the day or slot ran out.
export function recheck(c0: Ctx, proposal: Proposal, now: Date): Plan {
  const c: Ctx = structuredClone(c0);
  const d = structuredClone(proposal.draft);
  const b = build(c, d, { text: "", r: parse(""), uncertain: false, now, cfg: { rtoUndoMin: 0 } }, false, false);
  if (b?.propose) {
    [c.draft, c.ask] = [b.propose.draft, "none"];
    return { pieces: b.pieces, ctx: c, phase: "confirming", propose: b.propose, dropProposal: true };
  }
  [c.draft, c.ask] = [d, b?.ask ?? "day_slot"];
  return { pieces: b?.pieces ?? ["q.day_slot"], ctx: c, phase: "collecting", dropProposal: true };
}
