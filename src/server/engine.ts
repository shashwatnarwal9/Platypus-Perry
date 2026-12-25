// One engine for every channel. startConversation() and handleInbound() are the only ways in; the eval
// hooks, the web chat and the demo all call them. A turn (handleInbound), in order:
//   1. Store the message and take the conversation's turn lease; a second message waits for it.
//   2. Already opted out: send nothing. An exact STOP: opt out now, no model, whoever is in control.
//   3. The desk in control: still read the message (the desk gets its English line) and honour an opt-out.
//      Send nothing else.
//   4. The rules parser. A bare yes or no to a proposal, a bare pincode we asked for, or a message it explains
//      completely skips the model.
//   5. Otherwise mask the text and ask the model.
//   6. The policy picks the action from the conversation, the meaning, the brand and the clock.
//   7. Do the work (pincode check, writes), then pick the template from what actually happened.
//   8. Before saving a reply or sending a write, check that the desk hasn't taken over. An opt-out and its
//      goodbye go through whoever is in control.
// The due job lives here too, because it finishes what turns leave behind (pending writes, reminders, hand-offs)
// under the same turn lease.
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { allows, within } from "../core/brand.js";
import { type Lang, openerLanguage, turnLanguage } from "../core/lang.js";
import { mask, unmask } from "../core/mask.js";
import { gloss, isExactStop, MAX_CHARS, type Parsed, parse, type Reading } from "../core/parse.js";
import { type Ask, afterWrite, type Ctx, cityOf, type Facts, newCtx, nextSlots, type Op, opener, openQuestion, type Phase, type Plan, type Proposal, plan, recheck } from "../core/policy.js";
import { callingHours, type Slot, slotProblem, upcoming } from "../core/slots.js";
import { type Piece, promiseGuard, render } from "../core/templates.js";
import { IDLE_MIN, type RtoReason } from "../core/view.js";
import { brandRules } from "./brands.js";
import { hash } from "./crypto.js";
import type { Db } from "./db.js";
import { decide, type Executed, execute, type LedgerDeps } from "./ledger.js";
import type { LlmReader } from "./llm.js";
import { log } from "./log.js";
import { auditLog, calls, conversations, messages, ndrs, optOuts, shipments, type tenants, timelineEvents, tmsOperations } from "./schema.js";
import type { NdrItem, Shipment, TmsClient } from "./tms.js";

export interface EngineCfg {
  reminderAfterMin: number;
  handoffAfterMin: number;
  rtoUndoMin: number;
  turnBudgetMs: number;
  callAfterMin?: number | undefined; // Ring Rescue: set when a telephony provider is, and calls are queued at the reminder
  forceLlm?: boolean; // evals only: ask the model even when the rules have read the message
}
export type Tenant = typeof tenants.$inferSelect;
export interface EngineDeps {
  db: Db;
  now: () => Date;
  tms: (tenant: Tenant) => TmsClient;
  tenant: (id: string) => Promise<Tenant | undefined>;
  llm: LlmReader | null;
  cfg: EngineCfg;
  owner: string; // this process, for leases
}
type Conv = typeof conversations.$inferSelect;
type Stored = Ctx & { phoneHash: string };
export type Out = { text: string }[];

const SANDBOX_AWB = /^DLVS[0-9A-F]{8}$/u;
const ASKING: Phase[] = ["awaiting_customer", "collecting", "confirming"];
const ASKED: Record<Ask, string> = {
  day_slot: "Which day and time suits you?",
  when_deliver: "Which day and time should we deliver it?",
  slot: "Which time suits you: morning, afternoon or evening?",
  address: "Send the house number and street, a landmark and the pincode in one message.",
  pincode: "Send the correct 6-digit pincode.",
  street: "Add the street or area to the house number.",
  pay_or_cash: "Pay online instead, or keep cash ready and choose a day?",
  deliver_or_return: "Deliver it again, or return it to the seller?",
  how_proceed: "How should we proceed?",
  change: "The delivery is already booked or returned. Would you like to change it?",
  what_change: "What should we change?",
  choices: "Reply 1 to deliver again, 2 to change the address, 3 to pay online, 4 to return it.",
  none: "Nothing; the request is handled.",
};
// What our last message asked, in English, so the model can read "yes" and "2". The bake-off uses it too.
// Plain words, not op names: "We proposed: rto" read as a yes to "send it". No address text: this goes to the model.
const PROPOSED: Record<string, string> = { address: "changing the delivery address", "payment-mode": "switching to online payment", rto: "returning the parcel to the seller", "opt-out": "stopping all messages" };
export const askedLine = (ask: Ask, ops: Op[] | null) =>
  ops ? `We proposed: ${ops.map((o) => (o.op === "reattempt" ? `delivery on ${o.body.date} ${o.body.slot}` : (PROPOSED[o.op] ?? o.op))).join(", ")}. Is that correct?` : ASKED[ask];

// ---- small helpers -------------------------------------------------------------------------------------------

// STOP on one parcel silences all of that customer's parcels; sandbox clones share one phone, so
// those are scoped by AWB.
const subjectOf = (tenantId: string, awb: string, phoneHash: string) =>
  SANDBOX_AWB.test(awb) ? { tenantId, scope: "awb" as const, subjectHash: hash("awb", awb) } : { tenantId, scope: "phone" as const, subjectHash: phoneHash };

// One guard for every outbound path (opener, reply, reminder, desk message, late confirmation).
export async function canMessage(db: Db, conv: Conv): Promise<boolean> {
  if (conv.phase === "opted_out") return false;
  const s = subjectOf(conv.tenantId, conv.awb, (conv.ctx as Stored).phoneHash);
  const [row] = await db.select().from(optOuts).where(and(eq(optOuts.tenantId, s.tenantId), eq(optOuts.scope, s.scope), eq(optOuts.subjectHash, s.subjectHash)));
  return !row;
}

async function addMessage(d: EngineDeps, conversationId: string, author: "customer" | "bot" | "desk", text: string, extra: { templateIds?: string[]; understood?: unknown } = {}) {
  for (let i = 0; ; i++) {
    const [m] = await d.db.select({ n: sql<number>`coalesce(max(${messages.seq}), 0)` }).from(messages).where(eq(messages.conversationId, conversationId));
    try {
      const [row] = await d.db
        .insert(messages)
        .values({ conversationId, seq: Number(m?.n ?? 0) + 1, author, text, templateIds: extra.templateIds ?? null, understood: extra.understood ?? null, at: d.now() })
        .returning();
      return row as typeof messages.$inferSelect;
    } catch (e) {
      if (i >= 4) throw e; // two writers took the same seq: the unique constraint said no, take the next one
    }
  }
}

export const event = (d: Pick<EngineDeps, "db" | "now">, conv: Pick<Conv, "tenantId" | "awb" | "id">, kind: string, detail: Record<string, unknown>) =>
  d.db.insert(timelineEvents).values({ tenantId: conv.tenantId, awb: conv.awb, conversationId: conv.id, kind, detail, at: d.now() });

// Render, guard, store. Every templated message goes out through here: the bot's, and the desk's
// confirmations after its writes.
async function say(d: EngineDeps, conv: Conv, lang: Lang, pieces: Piece[], o: { goodbye?: boolean; author?: "bot" | "desk" } = {}): Promise<boolean> {
  if (pieces.length === 0) return true;
  // An opt-out can land while a turn runs (STOP on another parcel of the same phone). Only the goodbye
  // itself may follow one.
  if (!o.goodbye && !(await canMessage(d.db, conv))) return false;
  const voice = (conv.ctx as Stored).brand; // the brand's tone and desk contact
  let { text, ids } = render(lang, pieces, voice);
  if (!promiseGuard(text).ok) {
    // Usually customer text echoed in a read-back. Something safe goes out instead, and the desk looks at it.
    log("promise_guard_blocked", { conversation_id: conv.id, templates: ids.join(",") });
    ({ text, ids } = render(lang, [o.goodbye ? "bye" : "human"], voice));
    if (!o.goodbye) await d.db.update(conversations).set({ needsHuman: true, needsHumanReason: "reply_blocked" }).where(eq(conversations.id, conv.id));
  }
  await addMessage(d, conv.id, o.author ?? "bot", text, { templateIds: ids });
  await event(d, conv, "message_out", { templates: ids, lang, ...(o.author === "desk" ? { author: "desk" } : {}) });
  log("message_out", { conversation_id: conv.id, templates: ids.join(","), lang });
  return true;
}

// Every bot and desk message not yet returned, oldest first (including a late confirmation).
async function collect(d: EngineDeps, conversationId: string): Promise<Out> {
  const rows = await d.db
    .update(messages)
    .set({ deliveredAt: d.now() })
    .where(and(eq(messages.conversationId, conversationId), inArray(messages.author, ["bot", "desk"]), isNull(messages.deliveredAt)))
    .returning();
  return rows.sort((a, b) => a.seq - b.seq).map((m) => ({ text: m.text }));
}

// What the customer has written since our last message, oldest first.
async function unanswered(d: EngineDeps, conversationId: string) {
  const rows = await d.db.select().from(messages).where(eq(messages.conversationId, conversationId)).orderBy(desc(messages.seq)).limit(20);
  const ours = rows.findIndex((m) => m.author !== "customer");
  return (ours < 0 ? rows : rows.slice(0, ours)).reverse();
}

// The turn lease: one turn at a time per conversation; a second message waits for it.
async function takeLease(d: EngineDeps, conversationId: string, token: string, waitUntil: number): Promise<boolean> {
  for (;;) {
    const now = d.now();
    const got = await d.db
      .update(conversations)
      .set({ leaseOwner: token, leaseUntil: new Date(now.getTime() + d.cfg.turnBudgetMs + 30_000) })
      .where(and(eq(conversations.id, conversationId), or(isNull(conversations.leaseUntil), lt(conversations.leaseUntil, now))))
      .returning({ id: conversations.id });
    if (got.length > 0) return true;
    if (Date.now() > waitUntil) return false;
    await new Promise((r) => setTimeout(r, 25));
  }
}
const releaseLease = (d: EngineDeps, conversationId: string, token: string) =>
  d.db.update(conversations).set({ leaseOwner: null, leaseUntil: null }).where(and(eq(conversations.id, conversationId), eq(conversations.leaseOwner, token)));

async function withLease<T>(d: EngineDeps, conversationId: string, waitMs: number, fn: () => Promise<T>): Promise<T | undefined> {
  const token = `${d.owner}:${randomUUID()}`;
  if (!(await takeLease(d, conversationId, token, Date.now() + waitMs))) return undefined;
  try {
    return await fn();
  } finally {
    await releaseLease(d, conversationId, token);
  }
}

const ledgerFor = async (d: EngineDeps, conv: Conv): Promise<LedgerDeps> => {
  const t = await d.tenant(conv.tenantId);
  if (!t) throw new Error("conversation without tenant");
  return { db: d.db, tms: d.tms(t), tenantId: t.id, now: d.now };
};
// Row 33 with the brand's own delays; conversations from before brand config use the deployment's.
const nextAction = (d: EngineDeps, phase: Phase, ctx: Ctx, reminded: boolean) =>
  ASKING.includes(phase) && !ctx.silent
    ? new Date(d.now().getTime() + (reminded ? (ctx.brand?.handoffAfterMin ?? d.cfg.handoffAfterMin) : (ctx.brand?.reminderAfterMin ?? d.cfg.reminderAfterMin)) * 60_000)
    : null;

function factsFrom(n: { customer: { name: string }; brand: string; items: { name: string }[]; cod_amount: number; reason_code: string; courier_remark: string }, s: Shipment, now: Date): Facts {
  return {
    first: n.customer.name.trim().split(/\s+/u)[0] ?? "",
    name: n.customer.name.trim(),
    brand: n.brand,
    item: n.items[0]?.name ?? "order",
    amount: n.cod_amount,
    reason: n.reason_code,
    remark: n.courier_remark,
    address: { line1: s.address.line1, landmark: s.address.landmark ?? null, city: s.address.city, pincode: s.address.pincode },
    paymentMode: s.payment_mode,
    paymentLink: s.payment_link ?? null,
    status: s.status,
    nextAttempt: upcoming(s.next_attempt, now),
    rtoAt: s.timeline.findLast((e) => e.event === "RTO_CONFIRMED")?.at ?? null,
  };
}

// ---- start ---------------------------------------------------------------------------------------------------

export type Started = { ok: true; conversationId: string; messages: Out } | { ok: false; status: 401 | 404 | 503 };

// Start: GET the NDR and the shipment in parallel (two calls), then the opener. Outreach passes the NDR
// from the feed and the shipment it has just read, so it costs no more calls here.
// Simulate and the Customers page's test parcels make a sandbox NDR on the console's own account, where outreach works too. They claim it the
// way outreach does, before anything else, so outreach never sends it a live opener and their turns never land in a
// live conversation (the source filter). False: someone claimed it first.
export async function claimNdr(d: EngineDeps, tenant: Tenant, item: NdrItem): Promise<boolean> {
  const at = d.now();
  const phoneHash = hash("phone", item.customer.phone.replace(/\D/gu, "").slice(-10));
  const won = await d.db
    .insert(ndrs)
    .values({ tenantId: tenant.id, ndrId: item.ndr_id, awb: item.awb, phoneHash, data: item, firstSeenAt: at, lastSeenAt: at, contactedAt: at })
    .onConflictDoUpdate({ target: [ndrs.tenantId, ndrs.ndrId], set: { contactedAt: at }, setWhere: isNull(ndrs.contactedAt) })
    .returning({ id: ndrs.ndrId });
  return won.length > 0;
}

export async function startConversation(d: EngineDeps, tenant: Tenant, awb: string, source: "eval" | "live" | "demo" | "simulated", known?: { item: NdrItem; shipment: Shipment }): Promise<Started> {
  let item: NdrItem | undefined = known?.item;
  let shipment: Shipment | undefined = known?.shipment;
  if (!item || !shipment) {
    const tms = d.tms(tenant);
    const deadline = d.now().getTime() + d.cfg.turnBudgetMs;
    const [n, s] = await Promise.all([tms.ndr(awb, { deadline }), tms.shipment(awb, { deadline })]);
    const fail = (r: { ok: false; kind: string; status?: number }): Started => ({ ok: false, status: r.kind === "refused" ? (r.status === 401 ? 401 : 404) : 503 });
    if (!n.ok) return fail(n as { ok: false; kind: string; status?: number });
    item = n.body.data.find((x) => x.awb === awb);
    if (!item) return { ok: false, status: 404 };
    if (!s.ok) return fail(s as { ok: false; kind: string; status?: number });
    shipment = s.body;
  }

  // A repeat start for an AWB whose conversation has no customer message yet returns the same conversation.
  const [prev] = await d.db.select().from(conversations).where(and(eq(conversations.tenantId, tenant.id), eq(conversations.awb, awb))).orderBy(desc(conversations.createdAt)).limit(1);
  if (prev && prev.outcome !== "superseded") {
    const [spoke] = await d.db.select({ id: messages.id }).from(messages).where(and(eq(messages.conversationId, prev.id), eq(messages.author, "customer"))).limit(1);
    if (!spoke) {
      const all = await d.db.select().from(messages).where(eq(messages.conversationId, prev.id)).orderBy(asc(messages.seq));
      await d.db.update(messages).set({ deliveredAt: d.now() }).where(and(eq(messages.conversationId, prev.id), isNull(messages.deliveredAt)));
      return { ok: true, conversationId: prev.id, messages: all.filter((m) => m.author !== "customer").map((m) => ({ text: m.text })) };
    }
    await d.db.update(conversations).set({ phase: "closed", outcome: "superseded", nextActionAt: null, updatedAt: d.now() }).where(eq(conversations.id, prev.id));
    await event(d, prev, "conversation_superseded", {});
  }

  const at = d.now();
  const phoneHash = hash("phone", item.customer.phone.replace(/\D/gu, "").slice(-10));
  // Any start counts as contact, so outreach never opens a second conversation for this NDR.
  await d.db
    .insert(ndrs)
    .values({ tenantId: tenant.id, ndrId: item.ndr_id, awb, phoneHash, data: item, firstSeenAt: at, lastSeenAt: at, contactedAt: at })
    .onConflictDoUpdate({ target: [ndrs.tenantId, ndrs.ndrId], set: { lastSeenAt: at, data: item, contactedAt: sql`coalesce(${ndrs.contactedAt}, ${at.toISOString()}::timestamptz)` } });
  await d.db
    .insert(shipments)
    .values({ tenantId: tenant.id, awb, state: shipment, updatedAt: at })
    .onConflictDoUpdate({ target: [shipments.tenantId, shipments.awb], set: { state: shipment, updatedAt: at } });

  const facts = factsFrom(item, shipment, at);
  // The brand's config as it is now. Later edits apply to new conversations.
  const brand = await brandRules(d.db, tenant.id, item.brand, d.cfg);
  const lang = within(openerLanguage(item.customer.preferred_language, item.address.city), brand.languages);
  const o = opener(facts, brand);
  const ctx: Stored = { ...newCtx(facts, lang, o.ask), brand, phoneHash };
  const [conv] = await d.db
    .insert(conversations)
    .values({ tenantId: tenant.id, awb, ndrId: item.ndr_id, source, language: lang, ctx, phase: "awaiting_customer", nextActionAt: nextAction(d, "awaiting_customer", ctx, false), updatedAt: at })
    .returning();
  if (!conv) throw new Error("conversation insert returned nothing");
  await event(d, conv, "conversation_started", { reason: facts.reason, lang, source });

  // The feed doesn't show opt-outs, so the shipment decides before any first message.
  if (shipment.opted_out || !(await canMessage(d.db, conv))) {
    await d.db.update(conversations).set({ phase: "opted_out", nextActionAt: null }).where(eq(conversations.id, conv.id));
    return { ok: true, conversationId: conv.id, messages: [] };
  }
  await say(d, conv, lang, o.pieces);
  return { ok: true, conversationId: conv.id, messages: await collect(d, conv.id) };
}

// ---- one turn ------------------------------------------------------------------------------------------------

export type Handled = { ok: true; messages: Out } | { ok: false; status: 404 };

export async function handleInbound(d: EngineDeps, conversationId: string, rawText: string): Promise<Handled> {
  const text = rawText.slice(0, MAX_CHARS); // row 34
  const [conv] = await d.db.select({ id: conversations.id }).from(conversations).where(eq(conversations.id, conversationId));
  if (!conv) return { ok: false, status: 404 };
  const msg = await addMessage(d, conversationId, "customer", text); // stored first: a lost turn never loses the message
  const ran = await withLease(d, conversationId, d.cfg.turnBudgetMs, async () => {
    await turn(d, conversationId, text, msg.id);
    return true;
  });
  if (!ran) log("turn_lease_timeout", { conversation_id: conversationId });
  return { ok: true, messages: await collect(d, conversationId) };
}

// messageId is null when the desk already has this text's reading (the due job, after a hand-back).
async function turn(d: EngineDeps, conversationId: string, text: string, messageId: number | null) {
  const deadline = d.now().getTime() + d.cfg.turnBudgetMs;
  let [conv] = await d.db.select().from(conversations).where(eq(conversations.id, conversationId));
  if (!conv) return;
  let ctx = conv.ctx as Stored;
  // They answered: no reminder for now, and a person isn't needed for being silent.
  await d.db.update(conversations).set({ nextActionAt: null, updatedAt: d.now(), ...(SILENT.has(conv.needsHumanReason ?? "") ? NOBODY : {}) }).where(eq(conversations.id, conv.id));

  // Opted out, nothing; exact STOP, opt out now, no LLM, whoever is in control.
  if (!(await canMessage(d.db, conv))) return;
  if (isExactStop(text)) {
    await understood(d, conv, messageId, { reader: "exact_stop", intents: ["opt_out"], gloss_en: "STOP" });
    return optOut(d, conv, ctx, [], deadline);
  }
  // A newer conversation has this AWB: the old link may still say STOP, but it can't book beside it.
  if (conv.outcome === "superseded") return;

  // Tamil in Latin letters is answered in Tamil script, and only ever in a language the brand uses.
  ctx.lang = ctx.brand ? within(turnLanguage(text, ctx.lang), ctx.brand.languages) : turnLanguage(text, ctx.lang);
  let proposal = conv.pendingProposal as Proposal | null;
  const { r, rules, uncertain, reader } = await read(d, conv, ctx, text, proposal);
  await understood(d, conv, messageId, { reader, intents: r.intents, gloss_en: r.gloss_en, day: r.day, slot: r.slot, uncertain, lang: ctx.lang });
  // The desk may have taken over, or handed back, while the message was read: act for whoever holds it now, on the
  // state they left (a desk write changes the facts).
  const [now] = await d.db.select().from(conversations).where(eq(conversations.id, conv.id));
  if (!now) return;
  if (now.controlVersion !== conv.controlVersion) [conv, ctx, proposal] = [now, { ...(now.ctx as Stored), lang: ctx.lang }, now.pendingProposal as Proposal | null];

  // Step 3: the desk is in control. It gets the English line; an opt-out is still honoured; nothing else is sent.
  // The same once the customer pressed 3 on a call: the desk calls them back, and the bot stops messaging.
  if (conv.control !== "bot" || conv.needsHumanReason === PHONE_DESK) {
    if (r.intents.includes("opt_out") && !uncertain) return optOut(d, conv, ctx, [], deadline);
    return;
  }

  // Step 7, first half: the pincode is checked before anything is proposed (check before writing).
  const ledger = await ledgerFor(d, conv);
  let pin: { pincode: string; valid: boolean; serviceable: boolean } | null = null;
  const addressy = r.intents.includes("fix_address") || ["address", "pincode", "street"].includes(ctx.ask) || r.address.line1 !== null || r.address.landmark !== null;
  if (r.pincode && addressy && allows(ctx.brand, "address")) {
    const p = await ledger.tms.pincode(r.pincode, { deadline });
    if (p.ok) pin = { pincode: r.pincode, valid: p.body.valid, serviceable: p.body.serviceable };
  }
  const p = plan(ctx, conv.phase as Phase, proposal, { text, r, rules, uncertain, pin, now: d.now(), cfg: { rtoUndoMin: d.cfg.rtoUndoMin } });
  await apply(d, conv, ledger, p, proposal, deadline);
}

async function understood(d: EngineDeps, conv: Conv, messageId: number | null, u: Record<string, unknown>) {
  if (messageId === null) return;
  log("message_in", { conversation_id: conv.id, reader: u.reader, intents: u.intents, uncertain: u.uncertain ?? false });
  await d.db.update(messages).set({ understood: u }).where(eq(messages.id, messageId));
  await event(d, conv, "message_in", { reader: u.reader, intents: u.intents, ...(u.lang ? { lang: u.lang } : {}) }); // the feed keeps each message's language
}

// Steps 4 and 5: the rules parser, then the model when the rules can't explain the message (llm.ts falls back
// from LLM_MODEL to LLM_FALLBACK_MODEL; with neither, the rules' best reading).
async function read(d: EngineDeps, conv: Conv, ctx: Stored, text: string, proposal: Proposal | null): Promise<{ r: Parsed; rules: Parsed; uncertain: boolean; reader: string }> {
  const expectAddress = ["address", "pincode", "street"].includes(ctx.ask);
  const rules = parse(text, { expectAddress });
  const noDetails = rules.day.kind === "none" && rules.slot === "none" && !rules.address.line1 && !rules.address.landmark;
  // A bare "no" is its own negation; a yes with one ("ok not sure") is for the model to read.
  const bareYesNo = proposal && rules.complete && noDetails && rules.pincodeRaw === null && rules.intents.length === 1 && (rules.intents[0] === "reject_proposal" || (rules.intents[0] === "confirm" && !rules.negation));
  const barePin = ctx.ask === "pincode" && rules.complete && noDetails && rules.pincodeRaw !== null && rules.intents.length === 0;
  if (!d.cfg.forceLlm && (bareYesNo || barePin || (rules.complete && !rules.negation))) return { rules, r: rules, uncertain: false, reader: "rules" };
  if (!d.llm) return { rules, r: rules, uncertain: true, reader: "rules_no_llm" };

  const m = mask(text, { name: ctx.facts.name ?? ctx.facts.first, line1: ctx.facts.address.line1, landmark: ctx.facts.address.landmark, pincode: ctx.facts.address.pincode, brand: `${ctx.facts.brand} ${ctx.brand?.displayName ?? ""}`, item: ctx.facts.item }, { expectAddress });
  if (!m.clean) return { rules, r: rules, uncertain: true, reader: "rules_mask_unsure" };
  const asked = askedLine(ctx.ask, proposal?.ops ?? null);
  const input = { masked: m.masked, asked, conversationId: conv.id };
  const merge = (x: Reading): Parsed => {
    // Rules find addresses on the raw text; otherwise the model's spans, mapped back, and only if they were there.
    const own = rules.address.line1 || rules.address.landmark;
    // The model's spans count only if it says the address changes or we asked for one: "between 2 and 4" isn't one.
    const theirs = expectAddress || x.intents.includes("fix_address");
    const address = own
      ? rules.address
      : theirs
        ? { line1: x.address.line1 ? unmask(x.address.line1, m) : null, landmark: x.address.landmark ? unmask(x.address.landmark, m) : null }
        : { line1: null, landmark: null };
    // Phrases, not guesses, so they stay when the model leaves them out. "Nobody came" adds an apology and the
    // courier_dispute tag for the desk, never a write. A "no" while a proposal is pending keeps the same details from
    // counting as a yes; against a yes from the model it is a disagreement instead (rule 6, below).
    const kept = rules.intents.filter((i) => !x.intents.includes(i) && (i === "courier_never_came" || (i === "reject_proposal" && proposal !== null && !x.intents.includes("confirm"))));
    const intents = [...x.intents, ...kept];
    return { ...x, intents, address, gloss_en: x.gloss_en.replace(/⟦[A-Z]+\d+⟧/gu, (p) => m.spans[p] ?? p), pincode: rules.pincode, pincodeProblem: rules.pincodeProblem, pincodeRaw: rules.pincodeRaw, complete: true, negation: rules.negation, hedge: rules.hedge };
  };
  const a = await d.llm.read(input);
  if (!a.ok) return { rules, r: rules, uncertain: true, reader: `rules_after_${a.reason}` };
  const first = merge(a.reading);
  if (!disagree(rules, first)) return { rules, r: first, uncertain: false, reader: a.model };
  // Rule 6: rules and model disagree on intent, day or slot: the fallback model once; still unsettled, ask.
  const b = await d.llm.read(input, "fallback");
  // A second opinion comes from another model: after a primary timeout, the fallback is the one that answered.
  const second = b.ok && b.model !== a.model;
  if (second && !disagree(first, merge(b.reading), true)) return { rules, r: first, uncertain: false, reader: `${a.model}+${b.model}` };
  // No second opinion (a timeout, or the same model again): the model's reading, to ask or read back only, never to
  // write. A second opinion that disagrees leaves it unsettled: ask.
  if (!second) return { rules, r: first, uncertain: true, reader: `${a.model}_unconfirmed` };
  return { rules, r: { ...first, intents: ["unclear"] }, uncertain: true, reader: "disagreement" };
}

const KEY_INTENTS = ["reschedule", "fix_address", "pay_online", "refuse", "never_ordered", "opt_out"];
function disagree(a: Parsed, b: Parsed, both = false): boolean {
  const day = (x: Parsed) => JSON.stringify([x.day.kind, x.day.weekday ?? null, x.day.day_of_month ?? null, x.day.month ?? null]);
  if ((both || a.day.kind !== "none") && day(a) !== day(b)) return true;
  if ((both || a.slot !== "none") && a.slot !== b.slot) return true;
  // A yes disagrees only with a no. A reading that leaves a yes or a no out has not contradicted it: the rules read
  // "no" in "wrong number, no one by that name here", and a model may drop the "yes" in "yes send it back".
  const flips = (x: Parsed, y: Parsed) => x.intents.includes("confirm") && y.intents.includes("reject_proposal");
  if (flips(a, b) || flips(b, a)) return true;
  const ka = a.intents.filter((i) => KEY_INTENTS.includes(i));
  const kb = new Set(b.intents.filter((i) => KEY_INTENTS.includes(i)));
  return both ? ka.length !== kb.size || ka.some((i) => !kb.has(i)) : ka.some((i) => !kb.has(i));
}

// Steps 6 to 8: do the work, then say what actually happened.
async function apply(d: EngineDeps, conv: Conv, ledger: LedgerDeps, p0: Plan, proposal: Proposal | null, deadline: number) {
  let p = p0;
  // Step 8: before saving a reply or sending a write, check that the desk hasn't taken over (T29). An opt-out and its
  // goodbye go through whoever is in control; an instruction sent with it (row 22) only while the bot still holds it.
  const [fresh] = await d.db.select().from(conversations).where(eq(conversations.id, conv.id));
  if (!fresh) return;
  const held = fresh.controlVersion === conv.controlVersion && fresh.control === "bot";
  // An opt-out is written only through optOut(): recorded on our side first, then one goodbye.
  if (p.optOut) return optOut(d, fresh, p.ctx as Stored, held ? p.optOut : [], deadline);
  if (p.confirm && proposal?.ops.some((o) => o.op === "opt-out")) return optOut(d, fresh, p.ctx as Stored, held ? proposal.ops.filter((o) => o.op !== "opt-out") : [], deadline);
  if (!held) return;

  let pending: Proposal | null = p.dropProposal ? null : (fresh.pendingProposal as Proposal | null);
  let pieces = p.pieces;
  let ctx = p.ctx;
  let phase = p.phase;
  let human = p.human;
  if (p.confirm && proposal) {
    const dec = await decide(ledger, conv.id, proposal.id, conv.controlVersion);
    if (!dec.ok) {
      if (dec.reason === "opted_out" || dec.reason === "control_moved" || dec.reason === "no_conversation") return;
      if (dec.reason === "not_pending") return; // a parallel yes already took it (T11)
      p = recheck(ctx, proposal, d.now()); // the day or slot ran out between proposal and yes (T15)
      [pieces, ctx, phase, pending] = [p.pieces, p.ctx, p.phase, null];
    } else {
      const ex = dec.repeated ? null : await execute(ledger, proposal.id, { deadline });
      if (!ex) return; // the second of two parallel yeses: the first one answers
      if (ex.ops.some((o) => o.code === "OPTED_OUT")) return tmsSaysOptedOut(d, conv, ctx as Stored);
      const code = ex.ops.find((o) => o.status === "failed")?.code ?? null;
      const aw = afterWrite(ctx, proposal.ops, ex.outcome, await tmsAfter(d, conv), code, d.now());
      [pieces, ctx, phase, human, pending] = [aw.pieces, aw.ctx, aw.phase, aw.human, null];
    }
  }
  if (p.propose) pending = { id: randomUUID(), ops: p.propose.ops, draft: p.propose.draft, pieces: p.pieces };
  // A reply the promise guard would block can't carry a proposal: nothing may be accepted that wasn't read back.
  if (pieces.length > 0 && !promiseGuard(render(ctx.lang, pieces, ctx.brand).text).ok) [pieces, pending, human] = [["human"], null, human ?? "reply_blocked"];
  // Step 8 again: a write can take a while (backoff, Retry-After). If the desk took over meanwhile, what happened is
  // still recorded, the timeline shows it, and the bot sends no reply: the desk tells the customer (T29).
  const [after] = await d.db.select({ control: conversations.control, controlVersion: conversations.controlVersion }).from(conversations).where(eq(conversations.id, conv.id));
  const still = after?.control === "bot" && after.controlVersion === conv.controlVersion;
  if (!still) pending = null; // nothing the bot proposed may be accepted by a yes it never sent
  await d.db
    .update(conversations)
    .set({
      ctx,
      phase,
      language: ctx.lang,
      pendingProposal: pending,
      nextActionAt: human || fresh.needsHuman || !still ? null : nextAction(d, phase, ctx, fresh.reminderSentAt !== null), // the desk follows up, not the bot
      ...(human ? { needsHuman: true, needsHumanReason: human } : {}),
      ...(p.tag && !fresh.tags.includes(p.tag) ? { tags: [...fresh.tags, p.tag] } : {}),
      updatedAt: d.now(),
    })
    .where(eq(conversations.id, conv.id));
  if (pending && p.propose) await event(d, conv, "proposal", { proposal_id: pending.id, ops: pending.ops.map((o) => o.op) });
  if (human) await event(d, conv, "needs_human", { reason: human });
  if (still) await say(d, fresh, ctx.lang, pieces);
}

// What the TMS said after the writes: sendOne keeps each write's response (or the reconciling read) as the shipment.
async function tmsAfter(d: EngineDeps, conv: Conv): Promise<{ link: string | null; booked: { date: string; slot: string } | null }> {
  const [s] = await d.db.select().from(shipments).where(and(eq(shipments.tenantId, conv.tenantId), eq(shipments.awb, conv.awb)));
  const st = s?.state as { status?: string; payment_link?: string | null; next_attempt?: { date: string; slot: string } | null } | undefined;
  return { link: st?.payment_link || null, booked: st?.status === "REATTEMPT_SCHEDULED" ? upcoming(st.next_attempt, d.now()) : null };
}

// Rows 20 and 22. Recorded on our side before the TMS is called, so a TMS failure can't lead to
// another message. Any instruction from the same message is written first; then one goodbye. `desk`: who at the desk
// opted them out, so the Why panel credits the desk, not a customer's STOP.
async function optOut(d: EngineDeps, conv: Conv, ctx: Stored, instruction0: Op[], deadline: number, desk: string | null = null) {
  let instruction = instruction0;
  let proposal: Proposal = { id: randomUUID(), ops: [...instruction, { op: "opt-out", body: {} }], draft: {}, pieces: [] };
  await d.db.insert(optOuts).values({ ...subjectOf(conv.tenantId, conv.awb, ctx.phoneHash), at: d.now() }).onConflictDoNothing();
  await d.db.update(conversations).set({ phase: "opted_out", pendingProposal: proposal, nextActionAt: null, ctx, language: ctx.lang, updatedAt: d.now() }).where(eq(conversations.id, conv.id));
  // The desk passes no instruction, so its proposal is opt-out only and keeps this id: the retry below is for
  // control_moved, which decide never answers to an opt-out alone.
  if (desk) await event(d, conv, "desk_write", { proposal_id: proposal.id, ops: ["opt-out"], by: desk });
  await event(d, conv, "opted_out", { with: instruction.map((o) => o.op), ...(desk ? { source: "desk" } : {}) });
  const ledger = await ledgerFor(d, conv);
  let dec = await decide(ledger, conv.id, proposal.id, conv.controlVersion);
  if (!dec.ok && dec.reason === "control_moved") {
    // The desk took over in between: the instruction is theirs now, and the opt-out still goes through (step 8).
    instruction = [];
    proposal = { ...proposal, id: randomUUID(), ops: [{ op: "opt-out", body: {} }] };
    await d.db.update(conversations).set({ pendingProposal: proposal }).where(eq(conversations.id, conv.id));
    dec = await decide(ledger, conv.id, proposal.id, conv.controlVersion);
  }
  const ex = dec.ok ? await execute(ledger, proposal.id, { deadline }) : null;
  let pieces: Piece[] = ["bye"];
  if (instruction.length > 0 && ex?.ops.filter((o) => o.op !== "opt-out").every((o) => o.status === "done" || o.status === "noop" || o.status === "reconciled")) {
    const aw = afterWrite(ctx, instruction, "done", await tmsAfter(d, conv), null, d.now());
    pieces = [...aw.pieces.filter((x) => x !== "q.when_deliver"), "bye.after"];
  }
  await say(d, conv, ctx.lang, pieces, { goodbye: true, author: desk ? "desk" : "bot" }); // the one goodbye: canMessage is already false
}

// Always obey the TMS's opted_out too. Nothing more is sent.
async function tmsSaysOptedOut(d: EngineDeps, conv: Conv, ctx: Stored) {
  await d.db.insert(optOuts).values({ ...subjectOf(conv.tenantId, conv.awb, ctx.phoneHash), at: d.now() }).onConflictDoNothing();
  await d.db.update(conversations).set({ phase: "opted_out", pendingProposal: null, nextActionAt: null, updatedAt: d.now() }).where(eq(conversations.id, conv.id));
  await event(d, conv, "opted_out", { source: "tms" });
}

// ---- the desk -------------------------------------------------------------------------------------

export type DeskFail = { ok: false; status: 404 | 409 | 422 | 503; code: string; holder?: string | null; reason?: string; brand?: string };

// control=human and a bumped control_version: a bot turn already running sees the change before it replies or
// writes (apply, T29). Two agents can't hold one conversation; taking it again is a no-op for its holder.
export async function takeOver(d: EngineDeps, conversationId: string, by: string): Promise<{ ok: true; controlVersion: number } | DeskFail> {
  const [got] = await d.db
    .update(conversations)
    .set({ control: "human", controlVersion: sql`${conversations.controlVersion} + 1`, controlBy: by, updatedAt: d.now() })
    .where(and(eq(conversations.id, conversationId), eq(conversations.control, "bot")))
    .returning();
  if (got) {
    await event(d, got, "takeover", { by });
    return { ok: true, controlVersion: got.controlVersion };
  }
  const [conv] = await d.db.select().from(conversations).where(eq(conversations.id, conversationId));
  if (!conv) return { ok: false, status: 404, code: "NOT_FOUND" };
  if (conv.controlBy === by) return { ok: true, controlVersion: conv.controlVersion };
  return { ok: false, status: 409, code: "HELD", holder: conv.controlBy };
}

// The desk isn't needed (any more).
const NOBODY = { needsHuman: false, needsHumanReason: null };

// Any desk gives it back, not just the holder: nobody signs in, so a holder who closes the
// browser never comes back for it. The desk has dealt with whatever it was called for, so the flag goes too.
export async function handBack(d: EngineDeps, conversationId: string, by: string): Promise<{ ok: true; controlVersion: number } | DeskFail> {
  const [conv] = await d.db.select().from(conversations).where(eq(conversations.id, conversationId));
  if (!conv) return { ok: false, status: 404, code: "NOT_FOUND" };
  const got = await release(d, conv, by, null);
  return got ? { ok: true, controlVersion: got.controlVersion } : { ok: false, status: 409, code: "NOT_HELD" };
}

// The bot picks up where the desk left off: it answers what the customer wrote meanwhile (the due job, within 15 s),
// or starts the silence clock again. idleSince: nobody handed it back, the desk just stopped; then a conversation that
// needed a person still does.
async function release(d: EngineDeps, conv: Conv, by: string, idleSince: Date | null): Promise<Conv | undefined> {
  const flagged = idleSince !== null && conv.needsHuman;
  const wrote = (await unanswered(d, conv.id)).length > 0;
  const [got] = await d.db
    .update(conversations)
    .set({
      control: "bot",
      controlVersion: sql`${conversations.controlVersion} + 1`,
      controlBy: null,
      nextActionAt: wrote ? d.now() : flagged ? null : nextAction(d, conv.phase as Phase, conv.ctx as Ctx, conv.reminderSentAt !== null),
      ...(flagged ? {} : NOBODY),
      updatedAt: d.now(),
    })
    .where(and(eq(conversations.id, conv.id), eq(conversations.control, "human"), idleSince ? lte(conversations.updatedAt, idleSince) : undefined))
    .returning();
  if (got) await event(d, got, "handback", { by, ...(idleSince ? { idle: true } : {}) });
  return got;
}

const holding = (conv: Conv | undefined, by: string): DeskFail | null =>
  !conv ? { ok: false, status: 404, code: "NOT_FOUND" } : conv.control !== "human" || conv.controlBy !== by ? { ok: false, status: 409, code: "NOT_HOLDER", holder: conv.controlBy } : null;

// The desk types: its own words, through the same opt-out guard as every outbound message.
export async function deskMessage(d: EngineDeps, conversationId: string, by: string, text: string): Promise<{ ok: true } | DeskFail> {
  const [conv] = await d.db.select().from(conversations).where(eq(conversations.id, conversationId));
  const no = holding(conv, by);
  if (no || !conv) return no ?? { ok: false, status: 404, code: "NOT_FOUND" };
  if (!(await canMessage(d.db, conv))) return { ok: false, status: 409, code: "OPTED_OUT" };
  // The guard checks the desk too. Blocked, it tells the desk why; the text is never logged.
  const g = promiseGuard(text, { strict: true });
  if (!g.ok) {
    log("promise_guard_blocked", { conversation_id: conv.id, author: "desk" });
    return { ok: false, status: 422, code: "PROMISE", reason: g.reason };
  }
  await addMessage(d, conv.id, "desk", text);
  // The customer's next yes answers the desk, not what the bot had read back before it.
  await d.db.update(conversations).set({ pendingProposal: null, updatedAt: d.now() }).where(eq(conversations.id, conv.id));
  await event(d, conv, "message_out", { author: "desk" });
  return { ok: true };
}

export type DeskAction =
  | { action: "book"; date: string; slot: Slot }
  | { action: "address"; line1: string; landmark: string | null; pincode: string }
  | { action: "prepaid" }
  | { action: "rto"; reason: RtoReason }
  | { action: "optout" };

// The desk's writes take the customer's path: the turn lease, the same checks (slot, pincode, opt-out,
// control), a proposal decided and executed by the ledger, and a templated message saying what actually happened.
export async function deskWrite(d: EngineDeps, conversationId: string, by: string, a: DeskAction): Promise<{ ok: true; outcome: Executed["outcome"]; ops: Executed["ops"] } | DeskFail> {
  const r = await withLease(d, conversationId, d.cfg.turnBudgetMs, async (): Promise<{ ok: true; outcome: Executed["outcome"]; ops: Executed["ops"] } | DeskFail> => {
    const [conv] = await d.db.select().from(conversations).where(eq(conversations.id, conversationId));
    const no = holding(conv, by);
    if (no || !conv) return no ?? { ok: false, status: 404, code: "NOT_FOUND" };
    const ctx = conv.ctx as Stored;
    const deadline = d.now().getTime() + d.cfg.turnBudgetMs;
    if (!(await canMessage(d.db, conv))) return { ok: false, status: 409, code: "OPTED_OUT" };
    if (a.action === "optout") {
      await optOut(d, conv, ctx, [], deadline, by);
      return { ok: true, outcome: "done", ops: [] };
    }
    // The brand's allowed actions hold for the desk too (the same checks as the bot).
    const action = a.action === "book" ? "reattempt" : a.action;
    if (!allows(ctx.brand, action)) return { ok: false, status: 422, code: "NOT_ALLOWED", brand: ctx.facts.brand };
    const ledger = await ledgerFor(d, conv);
    let op: Op;
    if (a.action === "book") {
      const problem = slotProblem(a.date, a.slot, d.now());
      if (problem) return { ok: false, status: 422, code: problem };
      op = { op: "reattempt", body: { date: a.date, slot: a.slot } };
    } else if (a.action === "address") {
      const p = await ledger.tms.pincode(a.pincode, { deadline });
      if (!p.ok) return { ok: false, status: 503, code: "TMS_UNAVAILABLE" };
      if (!p.body.valid) return { ok: false, status: 422, code: "BAD_PINCODE" };
      if (!p.body.serviceable) return { ok: false, status: 422, code: "NOT_SERVICEABLE" };
      const city = cityOf(a.pincode);
      op = { op: "address", body: { line1: a.line1, landmark: a.landmark, pincode: a.pincode, ...(city ? { city } : {}) } };
    } else if (a.action === "prepaid") {
      if (ctx.facts.paymentMode.startsWith("PREPAID")) return { ok: false, status: 422, code: "ALREADY_PREPAID" };
      op = { op: "payment-mode", body: { mode: "prepaid" } };
    } else op = { op: "rto", body: { reason: a.reason } };

    const proposal: Proposal = { id: randomUUID(), ops: [op], draft: {}, pieces: [] };
    await d.db.update(conversations).set({ pendingProposal: proposal, updatedAt: d.now() }).where(eq(conversations.id, conv.id));
    const dec = await decide(ledger, conv.id, proposal.id, conv.controlVersion);
    if (!dec.ok) {
      await d.db.update(conversations).set({ pendingProposal: null }).where(eq(conversations.id, conv.id));
      return { ok: false, status: dec.reason === "control_moved" || dec.reason === "opted_out" ? 409 : 422, code: dec.reason.toUpperCase() };
    }
    await event(d, conv, "desk_write", { proposal_id: proposal.id, ops: [op.op], by });
    const ex = await execute(ledger, proposal.id, { deadline });
    if (ex.ops.some((o) => o.code === "OPTED_OUT")) {
      await tmsSaysOptedOut(d, conv, ctx);
      return { ok: false, status: 409, code: "OPTED_OUT" };
    }
    const code = ex.ops.find((o) => o.status === "failed")?.code ?? null;
    const aw = afterWrite(ctx, [op], ex.outcome, await tmsAfter(d, conv), code, d.now());
    // Booked or returned: the desk has done what it was called for, whether or not it hands back.
    await d.db.update(conversations).set({ ctx: aw.ctx, phase: aw.phase, language: aw.ctx.lang, updatedAt: d.now(), ...(aw.phase === "resolved" ? NOBODY : {}) }).where(eq(conversations.id, conv.id));
    await say(d, conv, aw.ctx.lang, aw.pieces, { author: "desk" });
    return { ok: true, outcome: ex.outcome, ops: ex.ops };
  });
  return r ?? { ok: false, status: 409, code: "BUSY" };
}

// ---- the due job (every 15 s) ----------------------------------------------------------------------

// One stuck proposal: its pending writes finished with their stored keys, under the conversation's turn lease, then
// the confirmation. True if it was sent. The stuck list is read before the lease, and a newer decision (the
// customer's or the desk's) may have replaced rows meanwhile: a replaced row is no longer this proposal's, so it is
// neither confirmed nor put in the facts, and a proposal with nothing left pending is skipped.
export async function resumeProposal(d: EngineDeps, proposalId: string, cid: string): Promise<boolean> {
  let resumed = false;
  await withLease(d, cid, 0, async () => {
    const [conv] = await d.db.select().from(conversations).where(eq(conversations.id, cid));
    if (!conv) return;
    const live = await d.db.select({ id: tmsOperations.id }).from(tmsOperations).where(and(eq(tmsOperations.proposalId, proposalId), eq(tmsOperations.status, "pending")));
    if (live.length === 0) return;
    const ledger = await ledgerFor(d, conv);
    const ex = await execute(ledger, proposalId, { priority: "background", deadline: d.now().getTime() + d.cfg.turnBudgetMs });
    resumed = true;
    if (ex.outcome === "pending") return;
    const rows = await d.db.select().from(tmsOperations).where(eq(tmsOperations.proposalId, proposalId));
    const ops = rows.filter((o) => o.status !== "superseded").map((o) => ({ op: o.opType, body: o.body }) as Op);
    if (ops.some((o) => o.op === "opt-out") || !(await canMessage(d.db, conv))) return;
    if (ex.ops.some((o) => o.code === "OPTED_OUT")) return tmsSaysOptedOut(d, conv, conv.ctx as Stored);
    const code = ex.ops.find((o) => o.status === "failed")?.code ?? null;
    const aw = afterWrite(conv.ctx as Ctx, ops, ex.outcome, await tmsAfter(d, conv), code, d.now());
    // The confirmation comes from whoever made the write, while they still hold the conversation: the desk's own
    // "we'll confirm here shortly" is kept. A bot write that lands after a takeover is the desk's to tell (step 8).
    const [cur] = await d.db.select({ control: conversations.control }).from(conversations).where(eq(conversations.id, cid));
    const bot = cur?.control === "bot";
    const desks = await d.db.select({ detail: timelineEvents.detail }).from(timelineEvents).where(and(eq(timelineEvents.conversationId, cid), eq(timelineEvents.kind, "desk_write")));
    const deskMade = desks.some((e) => (e.detail as { proposal_id?: string }).proposal_id === proposalId);
    const author = bot ? "bot" : deskMade ? "desk" : null;
    await d.db
      .update(conversations)
      .set({ ctx: aw.ctx, phase: aw.phase, nextActionAt: aw.human || conv.needsHuman || !bot ? null : nextAction(d, aw.phase, aw.ctx, conv.reminderSentAt !== null), ...(aw.human ? { needsHuman: true, needsHumanReason: aw.human } : deskMade && aw.phase === "resolved" ? NOBODY : {}), updatedAt: d.now() })
      .where(eq(conversations.id, cid));
    await event(d, conv, "late_confirmation", { outcome: ex.outcome });
    if (author) await say(d, conv, aw.ctx.lang, aw.pieces, { author });
  });
  return resumed;
}

// Pending writes are finished with their stored keys, under the conversation's turn lease, and the confirmation
// follows. Then idle takeovers go back to the bot, and what a customer wrote to an absent desk is answered. Then one
// reminder after REMINDER_AFTER_MIN; the desk after HANDOFF_AFTER_MIN more.
export async function runDue(d: EngineDeps): Promise<{ resumed: number; released: number; answered: number; reminded: number; handedOff: number }> {
  const out = { resumed: 0, released: 0, answered: 0, reminded: 0, handedOff: 0 };
  const quiet = new Date(d.now().getTime() - 60_000);
  const stuck = await d.db
    .selectDistinct({ proposalId: tmsOperations.proposalId, conversationId: tmsOperations.conversationId })
    .from(tmsOperations)
    .where(and(eq(tmsOperations.status, "pending"), lt(tmsOperations.updatedAt, quiet)));
  for (const s of stuck) if (s.conversationId && (await resumeProposal(d, s.proposalId, s.conversationId))) out.resumed++;

  const idleSince = new Date(d.now().getTime() - IDLE_MIN * 60_000);
  const idle = await d.db.select().from(conversations).where(and(eq(conversations.control, "human"), lte(conversations.updatedAt, idleSince)));
  for (const conv of idle) {
    if (!(await release(d, conv, "Bot", idleSince))) continue;
    await d.db.insert(auditLog).values({ actor: "Bot", action: "handback", conversationId: conv.id, detail: { idle: true }, at: d.now() });
    out.released++;
  }

  const due = await d.db
    .select({ id: conversations.id })
    .from(conversations)
    .where(and(lte(conversations.nextActionAt, d.now()), ne(conversations.control, "human")));
  for (const { id } of due) {
    await withLease(d, id, 0, async () => {
      const [conv] = await d.db.select().from(conversations).where(eq(conversations.id, id));
      if (!conv?.nextActionAt || conv.nextActionAt > d.now() || conv.control === "human") return;
      const ctx = conv.ctx as Stored;
      const wrote = await unanswered(d, id);
      if (wrote.length > 0) {
        // Read while the desk had the chat, or older than any turn can run: answered now, as one message. Otherwise its
        // own turn is waiting for this lease. A STOP among them is a STOP.
        const over = new Date(d.now().getTime() - d.cfg.turnBudgetMs - 30_000);
        if (!wrote.every((m) => m.understood !== null || m.at < over)) return;
        const last = wrote.at(-1);
        await turn(d, id, (wrote.find((m) => isExactStop(m.text))?.text ?? wrote.map((m) => m.text).join("\n")).slice(-MAX_CHARS), last?.understood ? null : (last?.id ?? null));
        out.answered++;
        return;
      }
      // Once the desk has a conversation the bot doesn't chase it, and the desk's reason stays (row 29: a stranger).
      if (conv.needsHuman || !ASKING.includes(conv.phase as Phase) || !(await canMessage(d.db, conv))) return void (await d.db.update(conversations).set({ nextActionAt: null }).where(eq(conversations.id, id)));
      const proposal = conv.pendingProposal as Proposal | null;
      // "Should we stop messaging you?" is never asked twice: no reminder, the desk takes it at the reminder's time.
      if (!conv.reminderSentAt && !proposal?.ops.some((o) => o.op === "opt-out")) {
        // Row 33: one reminder that repeats the open question or the proposal. Never assume a yes. A
        // re-attempt's day or slot can run out while we wait (an evening after 17:00), so offer what holds now.
        const checked = proposal?.ops.some((o) => o.op === "reattempt") ? recheck(ctx, proposal, d.now()) : null;
        const moved = checked !== null && JSON.stringify(checked.propose?.ops ?? null) !== JSON.stringify(proposal?.ops);
        // "Which day and time?" goes out as an offer of the next slot, so a yes is enough. Never on eval: the hooks
        // return the reminder only with the next reply, so that yes would answer what the customer hadn't seen.
        const slot = !proposal && conv.source !== "eval" && ["day_slot", "when_deliver"].includes(ctx.ask) ? nextSlots(ctx, d.now())[0] : undefined;
        const pending: Proposal | null = slot
          ? { id: randomUUID(), ops: [{ op: "reattempt", body: slot }], draft: slot, pieces: [["q.offer", slot]] }
          : moved && checked.propose
            ? { id: randomUUID(), ops: checked.propose.ops, draft: checked.propose.draft, pieces: checked.pieces }
            : null;
        const repeat: Piece[] = pending?.pieces ?? (moved ? checked.pieces : proposal ? proposal.pieces.filter((x) => x !== "rb.ok") : [openQuestion(ctx)]);
        const phase = (slot ? "confirming" : moved ? checked.phase : conv.phase) as Phase;
        await d.db
          .update(conversations)
          .set({ reminderSentAt: d.now(), nextActionAt: nextAction(d, phase, ctx, true), ...(moved ? { ctx: { ...ctx, ...checked.ctx } } : {}), ...(moved || slot ? { phase, pendingProposal: pending } : {}) })
          .where(eq(conversations.id, id));
        await event(d, conv, "reminder", {});
        if (pending) await event(d, conv, "proposal", { proposal_id: pending.id, ops: pending.ops.map((o) => o.op) });
        await say(d, conv, ctx.lang, [["remind", { brand: ctx.brand?.displayName || ctx.facts.brand }], ...repeat]);
        await queueCall(d, conv, ctx);
        out.reminded++;
      } else {
        const later = await afterCall(d, id, ctx);
        if (later) return void (await d.db.update(conversations).set({ nextActionAt: later }).where(eq(conversations.id, id)));
        await d.db.update(conversations).set({ needsHuman: true, needsHumanReason: "no_reply", nextActionAt: null }).where(eq(conversations.id, id));
        await event(d, conv, "needs_human", { reason: "no_reply" });
        out.handedOff++;
      }
    });
  }
  return out;
}

// ---- Ring Rescue: one call to a customer still silent after the reminder ------------------------

// Queued when the reminder goes, due N minutes later (the brand's call delay): one per NDR (the unique key), never on
// eval. The test person's row is already there, waiting for this moment with the time picked for it, if one was.
async function queueCall(d: EngineDeps, conv: Conv, ctx: Stored) {
  if (d.cfg.callAfterMin === undefined || conv.source === "eval" || !conv.ndrId) return;
  const due = new Date(d.now().getTime() + (ctx.brand?.callAfterMin ?? d.cfg.callAfterMin) * 60_000);
  const [waiting] = await d.db.select().from(calls).where(and(eq(calls.conversationId, conv.id), eq(calls.status, "waiting")));
  const [row] = waiting
    ? await d.db.update(calls).set({ status: "queued", dueAt: waiting.dueAt ?? due, updatedAt: d.now() }).where(and(eq(calls.id, waiting.id), eq(calls.status, "waiting"))).returning()
    : await d.db.insert(calls).values({ tenantId: conv.tenantId, ndrId: conv.ndrId, awb: conv.awb, conversationId: conv.id, status: "queued", dueAt: due }).onConflictDoNothing().returning();
  if (row) await event(d, conv, "call_queued", { call_id: row.id, due: row.dueAt?.toISOString() ?? null });
}

// The one call comes before the desk. When the desk's turn moves to: past a call that waits for calling hours (or for
// the test person's picked time), or that is going on now. Null when there is none to wait for: made already, not
// allowed, or due and never placed.
async function afterCall(d: EngineDeps, conversationId: string, ctx: Ctx): Promise<Date | null> {
  if (d.cfg.callAfterMin === undefined) return null;
  const [c] = await d.db
    .select()
    .from(calls)
    .where(and(eq(calls.conversationId, conversationId), inArray(calls.status, ["queued", "dialling", "ringing", "answered"]), isNull(calls.blocked)));
  const now = d.now().getTime();
  if (c?.dialledAt) return now - c.dialledAt.getTime() < 5 * 60_000 ? new Date(now + 60_000) : null; // no call lasts 5 minutes
  if (!c?.dueAt) return null;
  const opens = c.testPerson ? null : callingHours(c.dueAt).next;
  const goes = opens ? new Date(opens) : c.dueAt;
  const rest = (ctx.brand?.handoffAfterMin ?? d.cfg.handoffAfterMin) - (ctx.brand?.callAfterMin ?? d.cfg.callAfterMin);
  return goes.getTime() > now ? new Date(goes.getTime() + rest * 60_000) : null;
}

export const PHONE_DESK = "asked_for_the_desk_by_phone";
// The desk's reason for each call that ended without a choice; pressing 3 has its own (above).
export const DESK_AFTER: Record<string, string> = { no_answer: "call_no_answer", busy: "call_busy", hung_up: "call_hung_up", failed: "call_failed", no_key: "call_no_key" };
// Why the desk has a customer nobody has heard from. These end when the customer answers; any other needs the desk.
export const SILENT = new Set(["no_reply", ...Object.values(DESK_AFTER)]);

// 1 or 2 on the keypad: the slot becomes the conversation's proposal, as a typed one would after its read-back, and
// waits for 1 to confirm. Nothing is written yet. The call picked the proposal's id when it took the key. Null if the
// bot no longer holds the conversation.
export async function phoneChoice(d: EngineDeps, conversationId: string, pick: { date: string; slot: Slot }, id: string): Promise<string | null> {
  const r = await withLease(d, conversationId, 3_000, async () => {
    const [conv] = await d.db.select().from(conversations).where(eq(conversations.id, conversationId));
    if (conv?.control !== "bot" || conv.needsHuman || !ASKING.includes(conv.phase as Phase)) return null;
    const p = { date: pick.date, slot: pick.slot };
    const proposal: Proposal = { id, ops: [{ op: "reattempt", body: p }], draft: p, pieces: [["rb.reattempt", p], "q.correct"] };
    await d.db.update(conversations).set({ pendingProposal: proposal, phase: "confirming", updatedAt: d.now() }).where(eq(conversations.id, conv.id));
    await event(d, conv, "proposal", { proposal_id: proposal.id, ops: ["reattempt"], by: "phone" });
    return proposal.id;
  });
  return r ?? null;
}

// 1 after the read-back: the write, through the ledger with its own key, as a yes in the chat makes it, and the
// confirmation in the chat too. "refused": nothing was written (the proposal moved on, or the desk has it).
export async function phoneConfirm(d: EngineDeps, conversationId: string, proposalId: string): Promise<Executed["outcome"] | "refused"> {
  const r = await withLease(d, conversationId, 3_000, async (): Promise<Executed["outcome"] | "refused"> => {
    const [conv] = await d.db.select().from(conversations).where(eq(conversations.id, conversationId));
    const proposal = conv?.pendingProposal as Proposal | null | undefined;
    if (conv?.control !== "bot" || proposal?.id !== proposalId) return "refused";
    const ctx = conv.ctx as Stored;
    const ledger = await ledgerFor(d, conv);
    const dec = await decide(ledger, conv.id, proposal.id, conv.controlVersion);
    if (!dec.ok || dec.repeated) return "refused";
    const ex = await execute(ledger, proposal.id, { deadline: d.now().getTime() + d.cfg.turnBudgetMs });
    if (ex.ops.some((o) => o.code === "OPTED_OUT")) {
      await tmsSaysOptedOut(d, conv, ctx);
      return "failed";
    }
    const code = ex.ops.find((o) => o.status === "failed")?.code ?? null;
    const aw = afterWrite(ctx, proposal.ops, ex.outcome, await tmsAfter(d, conv), code, d.now());
    await d.db
      .update(conversations)
      .set({ ctx: aw.ctx, phase: aw.phase, language: aw.ctx.lang, pendingProposal: null, nextActionAt: aw.human ? null : nextAction(d, aw.phase, aw.ctx, true), ...(aw.human ? { needsHuman: true, needsHumanReason: aw.human } : {}), updatedAt: d.now() })
      .where(eq(conversations.id, conv.id));
    if (aw.human) await event(d, conv, "needs_human", { reason: aw.human });
    await say(d, conv, aw.ctx.lang, aw.pieces);
    return ex.outcome;
  });
  return r ?? "refused";
}

// 3, and a call that ended with no answer, no choice or no booking: the desk takes the conversation, and nothing more
// is sent on a timer. Never over a desk's own reason or an opt-out.
export async function callToDesk(d: EngineDeps, conversationId: string, reason: string) {
  const [conv] = await d.db
    .update(conversations)
    .set({ needsHuman: true, needsHumanReason: reason, nextActionAt: null, updatedAt: d.now() })
    .where(and(eq(conversations.id, conversationId), eq(conversations.needsHuman, false), ne(conversations.phase, "opted_out")))
    .returning();
  if (conv) await event(d, conv, "needs_human", { reason });
}

// 9: the same opt-out as STOP, with the one goodbye in the chat.
export async function phoneOptOut(d: EngineDeps, conversationId: string) {
  await withLease(d, conversationId, d.cfg.turnBudgetMs, async () => {
    const [conv] = await d.db.select().from(conversations).where(eq(conversations.id, conversationId));
    if (!conv || conv.phase === "opted_out") return;
    await optOut(d, conv, conv.ctx as Stored, [], d.now().getTime() + d.cfg.turnBudgetMs);
  });
}

export const glossOf = gloss; // the desk's English line for a rules-only reading
