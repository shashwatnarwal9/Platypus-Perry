// Ring Rescue (the calls brief): the calls job, Twilio's webhooks, and what the console shows and does. The engine
// queues a call when the reminder goes (queueCall); this places it when it falls due, inside calling hours and only to
// an allowed number, then follows it through Twilio's callbacks. Every keypress acts once: each prompt carries its step
// number, and a callback for a step already taken gets the same answer and changes nothing. No speech, no model, no
// recording.
import { randomUUID, timingSafeEqual } from "node:crypto";
import { and, asc, eq, gte, inArray, isNotNull, isNull, notInArray, or, sql } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { allows } from "../core/brand.js";
import { type Ask, type Ctx, opener } from "../core/policy.js";
import { alternative, callingHours, callingOpen, formatDay, istDate, type Slot, slotProblem } from "../core/slots.js";
import { type Piece, render } from "../core/templates.js";
import type { CallRow, CallsView, Source } from "../core/view.js";
import { hash, seal, unseal } from "./crypto.js";
import { callToDesk, canMessage, type EngineDeps, event, PHONE_DESK, phoneChoice, phoneConfirm, phoneOptOut } from "./engine.js";
import { log } from "./log.js";
import { calls, conversations, messages, ndrs, timelineEvents } from "./schema.js";
import { e164, gather, HANGUP, maskNumber, say, twiml, VOICES, type VoiceProvider, validSignature } from "./voice.js";

export interface VoiceCfg {
  provider: VoiceProvider;
  publicUrl: string; // where Twilio reaches us: VOICE_PUBLIC_URL, or the Fly app's own address
  testTo: () => string | null; // VOICE_TEST_TO, read at call time and never stored
  allowed: () => Set<string>; // VOICE_ALLOWED_NUMBERS (default VOICE_TEST_TO): the only numbers dialled, but a tester's own
  unsignedTwiml: boolean; // VOICE_TRIAL_UNSIGNED: see voiceRoutes
}
type Call = typeof calls.$inferSelect;
type Conv = typeof conversations.$inferSelect;
type Offer = { key: string; date: string; slot: Slot };
type Choice = Offer & { proposalId: string };

const OPEN = ["waiting", "queued"];
const LIVE = ["dialling", "ringing", "answered"];
const DESK_OUTCOMES = new Set(["desk", "no_answer", "busy", "hung_up", "failed", "no_key", "book_failed"]);
// The desk's reason for each call that ended without a choice; pressing 3 has its own (PHONE_DESK).
const DESK_AFTER: Record<string, string> = { no_answer: "call_no_answer", busy: "call_busy", hung_up: "call_hung_up", failed: "call_failed", no_key: "call_no_key" };
export const NOT_DIALLED = "Sandbox: not dialled";
export const HOURS = "Calling hours are 10:00 to 19:00 IST";
const SANDBOX_AWB = /^DLVS[0-9A-F]{8}$/u;

// Real customers hear from us between 10:00 and 19:00 IST only; the test person any time.

// The number a tester typed (checked when they added it, sealed until the call is over); else the test person's number
// from the environment; a customer's own from the TMS, but never a sandbox parcel's (the sandbox's shared number may
// belong to a real person); and, typed numbers apart, only a number on the allowlist.
function numberFor(v: VoiceCfg, call: Call, data: unknown): string | null {
  if (call.toHash) {
    try {
      return call.toSealed ? unseal(call.toSealed) : null;
    } catch {
      return null;
    }
  }
  const to = call.testPerson ? v.testTo() : SANDBOX_AWB.test(call.awb) ? null : e164((data as { customer?: { phone?: string } } | null)?.customer?.phone);
  return to && v.allowed().has(to) ? to : null;
}
const phoneKey = (to: string) => hash("phone", to.slice(-10)); // as ndrs.phone_hash keys a customer's number
// The test person's own calls: those to one typed number, or those to the test number.
const sameTarget = (to: string | null) => (to ? eq(calls.toHash, phoneKey(to)) : isNull(calls.toHash));
const tokenFor = (id: string) => hash("call", id).slice(0, 32);

// Why a queued call is no longer wanted: they replied, opted out, or the desk has the conversation.
async function stale(d: EngineDeps, call: Call, conv: Conv): Promise<string | null> {
  if (conv.source === "eval") return "eval";
  if (conv.phase === "opted_out" || !(await canMessage(d.db, conv))) return "opted_out";
  if (conv.outcome === "superseded" || conv.phase === "closed") return "closed";
  if (conv.control === "human" || conv.needsHuman) return "desk";
  if (!["awaiting_customer", "collecting", "confirming"].includes(conv.phase)) return "resolved";
  const since = call.status === "waiting" ? call.createdAt : (conv.reminderSentAt ?? call.createdAt);
  const [m] = await d.db
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.conversationId, conv.id), eq(messages.author, "customer"), gte(messages.at, since)))
    .limit(1);
  return m ? "replied" : null;
}
async function cancel(d: EngineDeps, call: Call, conv: Conv, reason: string) {
  const [c] = await d.db
    .update(calls)
    .set({ status: "cancelled", outcome: reason, updatedAt: d.now() })
    .where(and(eq(calls.id, call.id), inArray(calls.status, OPEN)))
    .returning();
  if (c) await event(d, conv, "call_cancelled", { call_id: call.id, reason });
  return Boolean(c);
}

// ---- the calls job (every 5 s) ----------------------------------------------------------------------------------
const due = (d: EngineDeps, only?: string) =>
  d.db
    .select({ call: calls, conv: conversations, data: ndrs.data })
    .from(calls)
    .innerJoin(conversations, eq(conversations.id, calls.conversationId))
    .leftJoin(ndrs, and(eq(ndrs.tenantId, calls.tenantId), eq(ndrs.ndrId, calls.ndrId)))
    .where(and(inArray(calls.status, OPEN), only ? eq(calls.id, only) : undefined))
    .orderBy(asc(calls.dueAt));

export async function runCalls(d: EngineDeps, v: VoiceCfg, only?: string): Promise<{ dialled: number; cancelled: number }> {
  const out = { dialled: 0, cancelled: 0 };
  for (const { call, conv, data } of await due(d, only)) {
    const why = await stale(d, call, conv);
    if (why) {
      if (await cancel(d, call, conv, why)) out.cancelled++;
      continue;
    }
    if (call.status !== "queued" || !call.dueAt || call.dueAt > d.now()) continue;
    const to = numberFor(v, call, data);
    if (!to) {
      if (call.blocked !== NOT_DIALLED) {
        await d.db.update(calls).set({ blocked: NOT_DIALLED, updatedAt: d.now() }).where(eq(calls.id, call.id));
        await event(d, conv, "call_not_dialled", { call_id: call.id, reason: NOT_DIALLED });
      }
      continue;
    }
    if (!call.testPerson && !callingOpen(d.now())) continue;
    if (await dial(d, v, call, conv, to)) out.dialled++;
  }
  return out;
}

async function dial(d: EngineDeps, v: VoiceCfg, call: Call, conv: Conv, to: string): Promise<boolean> {
  const [claimed] = await d.db
    .update(calls)
    .set({ status: "dialling", dialledAt: d.now(), blocked: null, updatedAt: d.now() })
    .where(and(eq(calls.id, call.id), eq(calls.status, "queued")))
    .returning();
  if (!claimed) return false;
  const q = `call=${call.id}`;
  const r = await v.provider.dial({ to, answerUrl: `${v.publicUrl}/api/voice/answer?${q}&t=${tokenFor(call.id)}`, statusUrl: `${v.publicUrl}/api/voice/status?${q}` });
  if (!r.ok) {
    await d.db.update(calls).set({ status: "ended", outcome: "failed", error: r.error, endedAt: d.now(), updatedAt: d.now() }).where(eq(calls.id, call.id));
    await event(d, conv, "call_ended", { call_id: call.id, outcome: "failed", reason: r.error });
    await callToDesk(d, conv.id, "call_failed");
    log("call_failed", { call_id: call.id, error: r.error });
    return false;
  }
  await d.db.update(calls).set({ providerSid: r.sid, updatedAt: d.now() }).where(eq(calls.id, call.id));
  await event(d, conv, "call_dialling", { call_id: call.id, test_person: call.testPerson });
  log("call_dialled", { call_id: call.id, test_person: call.testPerson, events: r.events });
  return true;
}

// ---- what the call says ------------------------------------------------------------------------------------------
// The chat's own slot chips, tomorrow evening and tomorrow morning, evening first; each moves to the next day that
// takes it when tomorrow doesn't (a Sunday). Only where the open question takes a day and the brand allows a
// re-attempt: an address can't be typed on a keypad, so that call offers 3 and 9 only.
const DAY_ASKS: Ask[] = ["day_slot", "when_deliver", "slot", "how_proceed", "choices", "pay_or_cash", "deliver_or_return"];
export function menuSlots(ctx: Ctx, now: Date): Offer[] {
  if (!DAY_ASKS.includes(ctx.ask) || !allows(ctx.brand, "reattempt")) return [];
  const tomorrow = istDate(now, 1);
  return (["evening", "morning"] as const)
    .flatMap((slot) => {
      const date = slotProblem(tomorrow, slot, now) === null ? tomorrow : alternative(tomorrow, slot, now);
      return date ? [{ date, slot }] : [];
    })
    .map((p, i) => ({ key: String(i + 1), ...p }));
}
const slotText = (o: Offer, now: Date) => (o.date === istDate(now, 1) ? `tomorrow ${o.slot}` : `${formatDay(o.date, "en")}, ${o.slot}`);

// The TwiML for where the call is now: the menu (with the opener the first time), the read-back, or the last words.
// A replayed callback gets this same answer.
function prompt(v: VoiceCfg, call: Call, conv: Conv): string {
  const ctx = conv.ctx as Ctx;
  const lang = VOICES[ctx.lang].lang;
  const words = (pieces: Piece[]) => say(render(lang, pieces, ctx.brand).text, lang);
  const end = (pieces: Piece[]) => twiml(words(pieces), HANGUP);
  const choice = call.choice as Choice | null;
  if (call.outcome === "booked" && choice) return end([["done.reattempt", { date: choice.date, slot: choice.slot }], "call.thanks"]);
  if (call.outcome === "saving") return end(["call.saving"]);
  if (call.outcome === "book_failed") return end(["call.failed"]);
  if (call.outcome === "desk") return end(["call.team"]);
  if (call.outcome === "opted_out") return end(["call.stopped"]);
  if (call.outcome) return end(["call.nokey"]);
  const next = `${v.publicUrl}/api/voice/gather?call=${call.id}&t=${tokenFor(call.id)}&step=${call.step}`;
  if (choice) return twiml(gather(next, words([["rb.reattempt", { date: choice.date, slot: choice.slot }], "call.confirm"])));
  const offered = (call.offered as Offer[] | null) ?? [];
  const open = call.step === 1 ? opener(ctx.facts, ctx.brand).pieces.slice(0, 2) : []; // the greeting and what went wrong
  const keys = offered.map((o): Piece => [o.key === "1" ? "call.key1" : "call.key2", { date: o.date, slot: o.slot }]);
  return twiml(gather(next, words([...open, ...keys, "call.key3", "call.key9"])));
}
const xml = (c: Context, body: string) => c.body(body, 200, { "content-type": "text/xml; charset=utf-8" });
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref());
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// ---- Twilio's webhooks -------------------------------------------------------------------------------------------
// Each request must carry Twilio's signature over the URL it called and its parameters. One exception, behind
// VOICE_TRIAL_UNSIGNED: a trial account's TwiML fetches (answer, gather) come through Twilio's proxy with no signature
// at all (seen on 24 Dec). Then they need the call's own token, and Twilio's account and call ids must be ours.
// Status callbacks are signed even on a trial, so they always need the signature. Every answer is quick: only the
// booking waits, and at most 3.5 s, inside Twilio's 5 s.
export function voiceRoutes(d: EngineDeps, v: VoiceCfg, background: (p: Promise<unknown>, what: string) => void) {
  const app = new Hono<{ Variables: { call: Call; conv: Conv; params: Record<string, string> } }>();
  app.use("*", bodyLimit({ maxSize: 32 * 1024, onError: (c) => c.text("too large", 413) }));
  app.use("*", async (c, next) => {
    const u = new URL(c.req.url);
    const params = Object.fromEntries(new URLSearchParams(await c.req.text()));
    const id = u.searchParams.get("call") ?? "";
    const [row] = z.uuid().safeParse(id).success
      ? await d.db.select({ call: calls, conv: conversations }).from(calls).innerJoin(conversations, eq(conversations.id, calls.conversationId)).where(eq(calls.id, id))
      : [];
    const given = c.req.header("x-twilio-signature");
    const signed = given !== undefined && validSignature(v.provider.authToken, `${v.publicUrl}${u.pathname}${u.search}`, params, given);
    const trial =
      given === undefined &&
      v.unsignedTwiml &&
      !u.pathname.endsWith("/status") &&
      row !== undefined &&
      same(u.searchParams.get("t") ?? "", tokenFor(row.call.id)) &&
      row.call.providerSid !== null &&
      params.CallSid === row.call.providerSid &&
      params.AccountSid === v.provider.accountSid;
    if (!row || !(signed || trial)) {
      log("voice_rejected", { route: u.pathname, signed: given !== undefined, known: row !== undefined });
      return c.text("Forbidden", 403);
    }
    c.set("call", row.call);
    c.set("conv", row.conv);
    c.set("params", params);
    await next();
  });

  // They picked up: the menu, read from the slots that hold now, which the keys then mean.
  app.post("/answer", async (c) => {
    const { call, conv } = c.var;
    const offered = menuSlots(conv.ctx as Ctx, d.now());
    const [first] = await d.db
      .update(calls)
      .set({ status: "answered", answeredAt: d.now(), step: 1, offered, updatedAt: d.now() })
      .where(and(eq(calls.id, call.id), eq(calls.step, 0), inArray(calls.status, ["dialling", "ringing"])))
      .returning();
    if (first) {
      await event(d, conv, "call_answered", { call_id: call.id });
      await event(d, conv, "call_menu", { call_id: call.id, offered });
    }
    return xml(c, prompt(v, first ?? call, conv));
  });

  // A key, or none (Twilio calls back on a silence too). The step is claimed with the new state in one update, so a
  // retried callback for the same step finds it taken and gets the same answer.
  app.post("/gather", async (c) => {
    const { call, conv, params } = c.var;
    const replay = async () => {
      const [now] = await d.db.select().from(calls).where(eq(calls.id, call.id));
      return xml(c, prompt(v, now ?? call, conv));
    };
    if (Number(c.req.query("step")) !== call.step || call.outcome || call.status === "cancelled" || call.step === 0) return replay();
    const digit = (params.Digits ?? "").slice(0, 1);
    const choice = call.choice as Choice | null;
    const picked = choice ? undefined : ((call.offered as Offer[] | null) ?? []).find((o) => o.key === digit);
    const events: [string, Record<string, unknown>][] = [];
    const key = (meaning: string) => events.push(["call_key", { call_id: call.id, key: digit || null, meaning }]);
    let set: Partial<Call> = {};
    let then: "desk" | "optout" | "book" | null = null;
    if (digit === "3") {
      key("needs a person");
      [set, then] = [{ outcome: "desk" }, "desk"];
    } else if (digit === "9") {
      key("opted out");
      [set, then] = [{ outcome: "opted_out" }, "optout"];
    } else if (picked) {
      key(slotText(picked, d.now()));
      events.push(["call_readback", { call_id: call.id, date: picked.date, slot: picked.slot }]);
      set = { choice: { ...picked, proposalId: randomUUID() } };
    } else if (choice && digit === "1") {
      // "saving" until the TMS answers: a hang-up meanwhile is not a reason to send it to the desk.
      key("confirmed");
      [set, then] = [{ outcome: "saving" }, "book"];
    } else {
      // No key, or one the menu doesn't have: the menu once more, then we message them instead.
      key(digit ? "not on the menu" : "no key");
      const misses = call.misses + 1;
      set = { misses, choice: null, ...(misses >= 2 ? { outcome: "no_key" } : {}) };
    }
    const [claimed] = await d.db
      .update(calls)
      .set({ ...set, step: call.step + 1, keys: digit ? [...call.keys, digit] : call.keys, updatedAt: d.now() })
      .where(and(eq(calls.id, call.id), eq(calls.step, call.step), isNull(calls.outcome)))
      .returning();
    if (!claimed) return replay();
    for (const [kind, detail] of events) await event(d, conv, kind, detail);
    let row: Call | undefined = claimed;
    const pick = claimed.choice as Choice | null;
    if (picked && pick && !(await phoneChoice(d, conv.id, { date: pick.date, slot: pick.slot }, pick.proposalId))) {
      // The desk took the conversation meanwhile: it calls them back.
      [row] = await d.db.update(calls).set({ outcome: "desk", choice: null, updatedAt: d.now() }).where(eq(calls.id, call.id)).returning();
    }
    if (then === "desk") await callToDesk(d, conv.id, PHONE_DESK);
    if (then === "optout") background(phoneOptOut(d, conv.id), "call_opt_out");
    if (then === "book" && choice) {
      // The write as the chat's yes makes it. Its answer within 3.5 s is read out; a later one (the TMS slow, or its
      // answer lost and the write finished by the ledger) reaches the customer as the chat's confirmation.
      const booking = phoneConfirm(d, conv.id, choice.proposalId).then(async (r) => {
        if (r === "pending") return void (await event(d, conv, "call_saving", { call_id: call.id }));
        const outcome = r === "done" ? "booked" : "book_failed";
        await d.db.update(calls).set({ outcome, updatedAt: d.now() }).where(and(eq(calls.id, call.id), eq(calls.outcome, "saving")));
        await event(d, conv, r === "done" ? "call_booked" : "call_book_failed", { call_id: call.id, result: r, date: choice.date, slot: choice.slot });
        if (r !== "done") await callToDesk(d, conv.id, "call_booking_failed");
      });
      background(booking, "call_booking");
      await Promise.race([booking, sleep(3_500)]);
      [row] = await d.db.select().from(calls).where(eq(calls.id, call.id));
    }
    return xml(c, prompt(v, row ?? claimed, conv));
  });

  // Twilio's progress: ringing (when the account allows the event), then the end. A call that ended without an
  // answer, a choice or a booking goes to the desk; the end is recorded once.
  app.post("/status", async (c) => {
    const { call, conv, params } = c.var;
    const s = params.CallStatus ?? "";
    if (s === "ringing") {
      const [r] = await d.db.update(calls).set({ status: "ringing", updatedAt: d.now() }).where(and(eq(calls.id, call.id), eq(calls.status, "dialling"))).returning();
      if (r) await event(d, conv, "call_ringing", { call_id: call.id });
    }
    const ends: Record<string, string> = { completed: call.answeredAt ? "hung_up" : "no_answer", busy: "busy", "no-answer": "no_answer", failed: "failed", canceled: "failed" };
    const mapped = ends[s];
    if (mapped) {
      const seconds = Number.parseInt(params.CallDuration ?? "", 10);
      const [ended] = await d.db
        .update(calls)
        .set({ status: "ended", endedAt: d.now(), durationS: Number.isFinite(seconds) ? seconds : null, outcome: sql`coalesce(${calls.outcome}, ${mapped})`, updatedAt: d.now() })
        .where(and(eq(calls.id, call.id), notInArray(calls.status, ["ended", "cancelled"])))
        .returning();
      if (ended) {
        await event(d, conv, "call_ended", { call_id: call.id, outcome: ended.outcome, duration_s: ended.durationS });
        const reason = DESK_AFTER[ended.outcome ?? ""];
        if (reason) await callToDesk(d, conv.id, reason);
        log("call_ended", { call_id: call.id, outcome: ended.outcome, duration_s: ended.durationS });
      }
    }
    return c.body(null, 204);
  });
  return app;
}

// ---- the console: Ring Rescue's queue, Call now, the test person, the figures ------------------------------------
function canCall(call: Call, to: string | null, now: Date): { ok: boolean; reason: string | null } {
  if (OPEN.includes(call.status)) {
    if (!to) return { ok: false, reason: NOT_DIALLED };
    if (!call.testPerson && !callingOpen(now)) return { ok: false, reason: HOURS };
    return { ok: true, reason: null };
  }
  if (LIVE.includes(call.status)) return { ok: false, reason: "In a call now" };
  return { ok: false, reason: call.status === "ended" ? "Already called: one call per parcel" : "Not needed any more" };
}

// Every call still to make or in progress, and every one that finished today (IST): in progress first, then the
// queue by due time, then the finished ones, newest first.
export async function callsView(d: EngineDeps, v: VoiceCfg | undefined, sources: Source[], customer: (name: string) => string): Promise<CallsView> {
  const now = d.now();
  const today = new Date(`${istDate(now)}T00:00:00+05:30`);
  const zero = { queued: 0, calling: 0, answered: 0, booked: 0, noAnswer: 0, desk: 0 };
  if (!v) return { now: now.toISOString(), on: false, hours: callingHours(now), testNumber: null, counts: zero, rows: [] };
  const found = await d.db
    .select({ call: calls, conv: conversations, data: ndrs.data })
    .from(calls)
    .innerJoin(conversations, eq(conversations.id, calls.conversationId))
    .leftJoin(ndrs, and(eq(ndrs.tenantId, calls.tenantId), eq(ndrs.ndrId, calls.ndrId)))
    .where(and(inArray(conversations.source, sources), or(inArray(calls.status, [...OPEN, ...LIVE]), gte(calls.updatedAt, today))));
  const ids = found.length > 0 ? found.map((r) => r.conv.id) : ["00000000-0000-0000-0000-000000000000"];
  const [events, heard] = await Promise.all([
    d.db
      .select()
      .from(timelineEvents)
      .where(and(inArray(timelineEvents.conversationId, ids), sql`${timelineEvents.kind} like 'call\\_%'`))
      .orderBy(asc(timelineEvents.id)),
    // Silent since the customer's last message, or the opener when they never wrote (on the engine's clock, as the
    // messages are; a conversation's created_at is the database's).
    d.db
      .select({ id: messages.conversationId, heard: sql<Date | null>`max(${messages.at}) filter (where ${messages.author} = 'customer')`, opener: sql<Date>`min(${messages.at})` })
      .from(messages)
      .where(inArray(messages.conversationId, ids))
      .groupBy(messages.conversationId),
  ]);
  const iso = (t: Date | string | null | undefined) => (t ? new Date(t).toISOString() : null);
  const rows = found.map(({ call, conv, data }): CallRow => {
    const n = (data ?? {}) as { brand?: string; reason_code?: string; customer?: { name?: string } };
    const to = OPEN.includes(call.status) ? numberFor(v, call, data) : null;
    const h = heard.find((x) => x.id === conv.id);
    return {
      id: call.id,
      conversationId: conv.id,
      awb: call.awb,
      customer: customer(n.customer?.name ?? ""),
      lang: ((conv.ctx as Ctx).lang ?? "en") as CallRow["lang"],
      brand: n.brand ?? "",
      reason: n.reason_code ?? "",
      status: call.status as CallRow["status"],
      outcome: call.outcome,
      testPerson: call.testPerson,
      dueAt: iso(call.dueAt),
      reminderAt: call.status === "waiting" ? iso(conv.nextActionAt) : null,
      silentSince: iso(h?.heard) ?? iso(h?.opener) ?? conv.createdAt.toISOString(),
      dialledAt: iso(call.dialledAt),
      answeredAt: iso(call.answeredAt),
      endedAt: iso(call.endedAt),
      durationS: call.durationS,
      keys: call.keys,
      blocked: call.blocked ?? (OPEN.includes(call.status) && !to ? NOT_DIALLED : null),
      canCall: canCall(call, to, now),
      events: events.filter((e) => e.conversationId === conv.id && (e.detail as { call_id?: string }).call_id === call.id).map((e) => ({ id: e.id, kind: e.kind, detail: e.detail as Record<string, unknown>, at: e.at.toISOString() })),
    };
  });
  const rank = (r: CallRow) => (LIVE.includes(r.status) ? 0 : OPEN.includes(r.status) ? 1 : 2);
  const when = (r: CallRow) => r.dueAt ?? r.reminderAt ?? "9";
  rows.sort((a, b) => rank(a) - rank(b) || (rank(a) === 2 ? (b.endedAt ?? "").localeCompare(a.endedAt ?? "") : when(a).localeCompare(when(b))));
  const on = (t: string | null) => t !== null && t >= today.toISOString();
  return {
    now: now.toISOString(),
    on: true,
    hours: callingHours(now),
    testNumber: maskNumber(v.testTo()),
    counts: {
      queued: rows.filter((r) => OPEN.includes(r.status)).length,
      calling: rows.filter((r) => LIVE.includes(r.status)).length,
      answered: rows.filter((r) => on(r.answeredAt)).length,
      booked: rows.filter((r) => r.outcome === "booked" && on(r.endedAt ?? now.toISOString())).length,
      noAnswer: rows.filter((r) => (r.outcome === "no_answer" || r.outcome === "busy") && on(r.endedAt)).length,
      desk: rows.filter((r) => DESK_OUTCOMES.has(r.outcome ?? "") && on(r.endedAt ?? now.toISOString())).length,
    },
    rows,
  };
}

// Call now: a queued call, or the test person still waiting for its reminder, placed at once where calling is allowed.
export async function callNow(d: EngineDeps, v: VoiceCfg, id: string, by: string): Promise<{ ok: true; conversationId: string } | { ok: false; status: 404 | 409; reason: string }> {
  const [r] = await due(d, id);
  if (!r) {
    const [any] = await d.db.select().from(calls).where(eq(calls.id, id));
    return any ? { ok: false, status: 409, reason: canCall(any, null, d.now()).reason ?? "Not needed any more" } : { ok: false, status: 404, reason: "No such call." };
  }
  const can = canCall(r.call, numberFor(v, r.call, r.data), d.now());
  if (!can.ok) return { ok: false, status: 409, reason: can.reason ?? "" };
  const why = await stale(d, r.call, r.conv);
  if (why) {
    await cancel(d, r.call, r.conv, why);
    return { ok: false, status: 409, reason: "Not needed any more" };
  }
  await d.db.update(calls).set({ status: "queued", dueAt: d.now(), updatedAt: d.now() }).where(and(eq(calls.id, id), inArray(calls.status, OPEN)));
  await event(d, r.conv, "call_now", { call_id: id, by });
  await runCalls(d, v, id);
  return { ok: true, conversationId: r.conv.id };
}

// The test person (the calls brief, section 3): a fresh sandbox parcel the console made, whose call goes to
// VOICE_TEST_TO, or to the number the tester typed (`to`, the user's ask of 24 Dec). One at a time for each number: a
// new one cancels one still waiting for the same number. Fast timing changes only this conversation's copy of the
// brand's delays: the reminder 30 s after the opener, the call 30 s after the reminder. Call at: that HH:MM IST, the
// next time it comes round.
export async function addTestPerson(d: EngineDeps, conversationId: string, o: { fast: boolean; at: string | null; to?: string | null }) {
  const [conv] = await d.db.select().from(conversations).where(eq(conversations.id, conversationId));
  if (!conv?.ndrId) throw new Error("test person without a conversation");
  const to = o.to ?? null;
  const old = await d.db
    .update(calls)
    .set({ status: "cancelled", outcome: "replaced", updatedAt: d.now() })
    .where(and(eq(calls.testPerson, true), inArray(calls.status, OPEN), sameTarget(to)))
    .returning();
  for (const c of old) await event(d, { tenantId: c.tenantId, awb: c.awb, id: c.conversationId }, "call_cancelled", { call_id: c.id, reason: "replaced" });
  let at: Date | null = null;
  if (o.at) {
    at = new Date(`${istDate(d.now())}T${o.at}:00+05:30`);
    if (at <= d.now()) at = new Date(at.getTime() + 86_400_000);
  }
  const typed = to ? { toSealed: seal(to), toHash: phoneKey(to) } : {};
  const [row] = await d.db.insert(calls).values({ tenantId: conv.tenantId, ndrId: conv.ndrId, awb: conv.awb, conversationId: conv.id, testPerson: true, status: "waiting", dueAt: at, ...typed }).returning();
  const ctx = conv.ctx as Ctx;
  if (o.fast && ctx.brand)
    await d.db
      .update(conversations)
      .set({ ctx: { ...ctx, brand: { ...ctx.brand, reminderAfterMin: 0.5, callAfterMin: 0.5 } }, nextActionAt: new Date(d.now().getTime() + 30_000) })
      .where(eq(conversations.id, conv.id));
  if (row) await event(d, conv, "call_test_person", { call_id: row.id, fast: o.fast, at: at?.toISOString() ?? null, ...(to ? { to: maskNumber(to) } : {}) });
  return row;
}
export const testCallInProgress = async (d: EngineDeps, to: string | null) =>
  (await d.db.select({ id: calls.id }).from(calls).where(and(eq(calls.testPerson, true), inArray(calls.status, LIVE), sameTarget(to))).limit(1)).length > 0;

// A typed number is never one a TMS parcel carries (the sandbox's shared number may belong to a real person). Each IST
// day: three calls a number and twenty in all, counting only the calls Twilio placed, so a refused number costs none.
export async function typedRefusal(d: EngineDeps, to: string): Promise<{ status: 409 | 429; code: string; message: string } | null> {
  const key = phoneKey(to);
  const [held] = await d.db.select({ id: ndrs.ndrId }).from(ndrs).where(eq(ndrs.phoneHash, key)).limit(1);
  if (held) return { status: 409, code: "TMS_NUMBER", message: "That number belongs to a parcel in the TMS, so it isn't called. Type your own." };
  const today = new Date(`${istDate(d.now())}T00:00:00+05:30`);
  const [n] = await d.db
    .select({ mine: sql<number>`count(*) filter (where ${calls.toHash} = ${key})::int`, all: sql<number>`count(*)::int` })
    .from(calls)
    .where(and(isNotNull(calls.toHash), isNotNull(calls.providerSid), gte(calls.dialledAt, today)));
  if ((n?.mine ?? 0) >= 3) return { status: 429, code: "NUMBER_LIMIT", message: "That number has had three test calls today. Try again tomorrow." };
  if ((n?.all ?? 0) >= 20) return { status: 429, code: "DAY_LIMIT", message: "Today's test calls are used up. Try again tomorrow." };
  return null;
}

// Metrics (the ops head): calls placed, answered, booked by phone, handed to the desk, and minutes used (each call
// rounded up to the minute, as telephony bills it).
export async function callFigures(d: EngineDeps, sources: Source[], since: Date) {
  const rows =
    sources.length === 0
      ? []
      : await d.db
          .select({ answeredAt: calls.answeredAt, outcome: calls.outcome, durationS: calls.durationS })
          .from(calls)
          .innerJoin(conversations, eq(conversations.id, calls.conversationId))
          .where(and(inArray(conversations.source, sources), gte(calls.createdAt, since), isNotNull(calls.dialledAt)));
  return {
    placed: rows.length,
    answered: rows.filter((r) => r.answeredAt).length,
    booked: rows.filter((r) => r.outcome === "booked").length,
    desk: rows.filter((r) => DESK_OUTCOMES.has(r.outcome ?? "")).length,
    minutes: rows.reduce((n, r) => n + Math.ceil((r.durationS ?? 0) / 60), 0),
  };
}
