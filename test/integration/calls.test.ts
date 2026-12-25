// Ring Rescue, on the mock provider: when a call happens (the window after the reminder, calling
// hours, one call per NDR, never an opted-out customer or an eval conversation), the allowlist and "Sandbox: not
// dialled", the call itself (menu, read-back, a confirmed choice booked through the ledger; 3 for the desk, 9 to stop,
// no answer to the desk), Twilio's signature and replayed callbacks, and the test person.
import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { handleInbound, startConversation } from "../../src/server/engine.js";
import { poll } from "../../src/server/feed.js";
import { calls, conversations, messages, ndrs, optOuts, timelineEvents, tmsOperations } from "../../src/server/schema.js";
import { TEST_TO } from "../helpers/voice.js";
import { type World, world } from "../helpers/world.js";

const MON_1030 = "2026-12-21T05:00:10Z"; // Monday 10:30 IST
const MIN = 60_000;
const CUST = "+919000011111"; // a customer on VOICE_ALLOWED_NUMBERS
const CUST2 = "+919000044444"; // another one: an opt-out is per phone number off the sandbox
let seq = 0;
let open: World[] = [];
// Each test makes its own world (its own clock). The file's first one pays for starting PGlite, 20 s at the start of a
// full run (home.test.ts): that happens here, under the hook timeout.
beforeAll(async () => {
  await (await world({ at: MON_1030 })).close();
});
afterEach(async () => {
  await Promise.all(open.map((x) => x.close()));
  open = [];
});
async function make(o: Partial<Parameters<typeof world>[0]> = {}) {
  const x = await world({ at: MON_1030, voice: { allowed: [CUST] }, ...o });
  open.push(x);
  return x;
}

// A live customer who never replies. Not a sandbox AWB, so their own number can be dialled if it is allowed.
async function silent(x: World, over: Record<string, unknown> = {}) {
  const n = x.mock.addNdr(x.liveKey, { awb: `DLVX${String(++seq).padStart(6, "0")}`, customer: { name: "Asha Verma", phone: "9000011111", preferred_language: "en" }, ...over });
  await poll({ db: x.db, tms: x.engine.tms(x.live), tenantId: x.live.id, now: x.now });
  const s = await startConversation(x.engine, x.live, n.awb, "live");
  if (!s.ok) throw new Error("start failed");
  return { n, id: s.conversationId };
}
// ...and the reminder an hour later, which queues the call for 30 minutes after it.
async function reminded(x: World, over: Record<string, unknown> = {}) {
  const c = await silent(x, over);
  x.advance(60 * MIN);
  expect((await x.due()).reminded).toBe(1);
  return c;
}
async function dialled(x: World, over: Record<string, unknown> = {}) {
  const c = await reminded(x, over);
  x.advance(30 * MIN);
  await x.calls();
  const d = x.voice?.dialled.at(-1);
  if (!d) throw new Error("not dialled");
  return { ...c, d, p: { CallSid: d.sid, AccountSid: x.voice?.accountSid ?? "" } };
}
async function answered(x: World, over: Record<string, unknown> = {}) {
  const c = await dialled(x, over);
  const a = await x.twilio(c.d.answerUrl, { ...c.p, CallStatus: "in-progress" });
  expect(a.status).toBe(200);
  return { ...c, twiml: a.text };
}
const action = (twiml: string) => (/action="([^"]+)"/u.exec(twiml)?.[1] ?? "").replaceAll("&amp;", "&");
const row = async (x: World, id: string) => (await x.db.select().from(conversations).where(eq(conversations.id, id)))[0];
const callOf = async (x: World, conversationId: string) => (await x.db.select().from(calls).where(eq(calls.conversationId, conversationId)))[0];
const kinds = async (x: World, id: string) =>
  (await x.db.select().from(timelineEvents).where(eq(timelineEvents.conversationId, id)).orderBy(asc(timelineEvents.id))).map((e) => e.kind).filter((k) => k.startsWith("call_"));
const view = async (x: World) => (await (await x.desk()).get("/api/console/calls")).body as CallsBody;
type CallsBody = {
  hours: { open: boolean; next: string | null };
  testNumber: string | null;
  counts: Record<string, number>;
  rows: { id: string; conversationId: string; silentSince: string; status: string; outcome: string | null; blocked: string | null; dueAt: string | null; testPerson: boolean; keys: string[]; durationS: number | null; canCall: { ok: boolean; reason: string | null }; events: { kind: string; detail: Record<string, unknown> }[] }[];
};
const ship = (x: World, awb: string) => x.mock.tenant(x.liveKey).shipments.get(awb);

describe("when a call happens", () => {
  it("a conversation still silent 30 min after the reminder gets one call, inside calling hours, to its allowed number", async () => {
    const x = await make();
    const { id } = await reminded(x);
    expect(await callOf(x, id)).toMatchObject({ status: "queued", dueAt: new Date(Date.parse(MON_1030) + 90 * MIN), testPerson: false });
    await x.calls();
    x.advance(29 * MIN);
    await x.calls();
    expect(x.voice?.dialled).toEqual([]); // not due yet
    x.advance(MIN);
    await x.calls();
    await x.calls();
    expect(x.voice?.dialled.map((d) => d.to)).toEqual([CUST]);
    expect(await callOf(x, id)).toMatchObject({ status: "dialling", providerSid: x.voice?.dialled[0]?.sid });
    expect(await kinds(x, id)).toEqual(["call_queued", "call_dialling"]);
  });

  it("calls go out only between 10:00 and 19:00 IST; the console says when calling opens", async () => {
    const x = await make({ at: "2026-12-21T12:50:00Z" }); // 18:20 IST: the reminder at 19:20, the call due at 19:50
    const { id } = await reminded(x);
    x.advance(30 * MIN);
    await x.calls();
    expect(x.voice?.dialled).toEqual([]);
    const v = await view(x);
    expect(v.hours).toEqual({ open: false, next: "2026-12-22T04:30:00.000Z" }); // Tuesday 10:00 IST
    expect(v.rows.find((r) => r.conversationId === id)).toMatchObject({ status: "queued", canCall: { ok: false, reason: "Calling hours are 10:00 to 19:00 IST" } });
  });

  it("a call due after 19:00 waits for 10:00, and the desk waits for the call", async () => {
    const x = await make({ at: "2026-12-21T12:50:00Z" }); // 18:20 IST: the reminder at 19:20, the call due at 19:50
    const { id } = await reminded(x);
    x.advance(60 * MIN); // 20:20, when a silent customer would go to the desk
    await x.calls();
    await x.due();
    expect(await row(x, id)).toMatchObject({ needsHuman: false, nextActionAt: new Date("2026-12-22T05:00:00Z") }); // half an hour after the call
    expect(await callOf(x, id)).toMatchObject({ status: "queued" });
    x.at("2026-12-22T04:30:00Z"); // Tuesday 10:00 IST
    await x.due();
    await x.calls();
    expect(x.voice?.dialled.map((d) => d.to)).toEqual([CUST]);
    const d = x.voice?.dialled[0];
    await x.twilio(d?.statusUrl ?? "", { CallSid: d?.sid ?? "", AccountSid: x.voice?.accountSid ?? "", CallStatus: "no-answer", CallDuration: "0" });
    expect(await row(x, id)).toMatchObject({ needsHuman: true, needsHumanReason: "call_no_answer" });
  });

  it("the desk doesn't wait for a call that can't be made, or that was due and never went out", async () => {
    const x = await make({ at: "2026-12-21T12:50:00Z" });
    const sandbox = await reminded(x, { awb: "DLVS0A1B2C3D" }); // the sandbox's shared number is never dialled
    x.advance(30 * MIN);
    await x.calls();
    expect(await callOf(x, sandbox.id)).toMatchObject({ blocked: "Sandbox: not dialled" });
    x.advance(30 * MIN);
    await x.due();
    expect(await row(x, sandbox.id)).toMatchObject({ needsHuman: true, needsHumanReason: "no_reply" });

    const y = await make(); // Monday 10:30: the call was due at 12:00, inside calling hours, and the calls job is down
    const late = await reminded(y);
    y.advance(60 * MIN);
    await y.due();
    expect(await row(y, late.id)).toMatchObject({ needsHuman: true, needsHumanReason: "no_reply" });
  });

  it("a customer still on the call at hand-off time keeps their keys: the desk waits for the call to end", async () => {
    const x = await make();
    const { id } = await reminded(x);
    x.advance(59 * MIN);
    await x.calls(); // placed late, or by Call now
    const d = x.voice?.dialled[0];
    const p = { CallSid: d?.sid ?? "", AccountSid: x.voice?.accountSid ?? "" };
    const menu = await x.twilio(d?.answerUrl ?? "", { ...p, CallStatus: "in-progress" });
    x.advance(MIN);
    await x.due();
    expect(await row(x, id)).toMatchObject({ needsHuman: false });
    const back = await x.twilio(action(menu.text), { ...p, Digits: "1" });
    await x.twilio(action(back.text), { ...p, Digits: "1" });
    expect((await callOf(x, id))?.outcome).toBe("booked");
  });

  it("never an opted-out customer, and a reply after the reminder makes the call unnecessary", async () => {
    const x = await make({ voice: { allowed: [CUST, CUST2] } });
    const stopped = await reminded(x);
    await handleInbound(x.engine, stopped.id, "STOP");
    const replied = await reminded(x, { customer: { name: "Ravi Kumar", phone: CUST2.slice(3), preferred_language: "en" } });
    await handleInbound(x.engine, replied.id, "tomorrow morning"); // not the slot the reminder offered: read back first
    x.advance(30 * MIN);
    await x.calls();
    expect(x.voice?.dialled).toEqual([]);
    expect(await callOf(x, stopped.id)).toMatchObject({ status: "cancelled", outcome: "opted_out" });
    expect(await callOf(x, replied.id)).toMatchObject({ status: "cancelled", outcome: "replied" });
  });

  it("never for an eval conversation", async () => {
    const x = await make();
    const key = x.mock.addTenant();
    const n = x.mock.addNdr(key, { awb: "DLVX900001", customer: { name: "Eval Person", phone: "9000011111", preferred_language: "en" } });
    const started = await x.start(n.awb, key);
    expect(started.status).toBe(200);
    x.advance(60 * MIN);
    expect((await x.due()).reminded).toBe(1);
    x.advance(30 * MIN);
    await x.calls();
    expect(await x.db.select().from(calls)).toEqual([]);
    expect(x.voice?.dialled).toEqual([]);
  });

  it("one call per NDR: after a call, a new conversation for the same parcel is never called again", async () => {
    const x = await make();
    const { id, n, d } = await dialled(x);
    await x.twilio(d.statusUrl, { CallSid: d.sid, AccountSid: x.voice?.accountSid ?? "", CallStatus: "no-answer", CallDuration: "0" });
    await handleInbound(x.engine, id, "hello"); // they wrote, so a restart is a new conversation
    const again = await startConversation(x.engine, x.live, n.awb, "live");
    if (!again.ok) throw new Error("restart failed");
    expect(again.conversationId).not.toBe(id);
    x.advance(60 * MIN);
    await x.due();
    x.advance(30 * MIN);
    await x.calls();
    expect(x.voice?.dialled.length).toBe(1);
    expect((await x.db.select().from(calls)).length).toBe(1);
    const v = await view(x);
    const r = v.rows.find((c) => c.conversationId !== again.conversationId);
    expect((await (await x.desk()).post(`/api/console/calls/${r?.id}/now`)).status).toBe(409);
  });
});

describe("the allowlist (VOICE_ALLOWED_NUMBERS)", () => {
  it("a sandbox parcel is never dialled: it stays queued as 'Sandbox: not dialled' with its due time, and Call now says why", async () => {
    const x = await make();
    const n = x.mock.addNdr(x.liveKey, { customer: { name: "Sandbox Person", phone: "9000011111", preferred_language: "en" } }); // DLVS…: the TMS's shared number
    await poll({ db: x.db, tms: x.engine.tms(x.live), tenantId: x.live.id, now: x.now });
    const s = await startConversation(x.engine, x.live, n.awb, "live");
    if (!s.ok) throw new Error("start failed");
    x.advance(60 * MIN);
    await x.due();
    x.advance(30 * MIN);
    await x.calls();
    expect(x.voice?.dialled).toEqual([]);
    const r = (await view(x)).rows.find((c) => c.conversationId === s.conversationId);
    expect(r).toMatchObject({ status: "queued", blocked: "Sandbox: not dialled", dueAt: new Date(Date.parse(MON_1030) + 90 * MIN).toISOString(), canCall: { ok: false, reason: "Sandbox: not dialled" } });
    const now = await (await x.desk()).post(`/api/console/calls/${r?.id}/now`);
    expect([now.status, now.body.error.message]).toEqual([409, "Sandbox: not dialled"]);
    expect(x.voice?.dialled).toEqual([]);
  });

  it("a number that isn't on the list is not dialled either", async () => {
    const x = await make();
    const { id } = await reminded(x, { customer: { name: "Not Listed", phone: "9000022222", preferred_language: "en" } });
    x.advance(30 * MIN);
    await x.calls();
    expect(x.voice?.dialled).toEqual([]);
    expect(await callOf(x, id)).toMatchObject({ status: "queued", blocked: "Sandbox: not dialled" });
  });
});

describe("the call", () => {
  it("the opener, a menu from the chat's slots, a read-back, and only a confirmed choice books, through the ledger with its own key", async () => {
    const x = await make();
    const { id, n, d, p, twiml } = await answered(x);
    expect(twiml).toContain('<Say voice="Google.en-IN-Standard-A" language="en-IN">');
    expect(twiml).toContain("Hi Asha, this is about your");
    expect(twiml).toContain("For Tuesday 22 December, in the evening, press 1.");
    expect(twiml).toContain("For Tuesday 22 December, in the morning, press 2.");
    expect(twiml).toContain("To talk to our team, press 3.");
    expect(twiml).toContain("To stop all messages and calls, press 9.");
    expect(twiml).not.toMatch(/STOP|<Record|<Stream/u); // no chat words, no recording

    const back = await x.twilio(action(twiml), { ...p, Digits: "1" });
    expect(back.text).toContain("We'll deliver on Tuesday 22 December, in the evening. To confirm, press 1.");
    expect(ship(x, n.awb)?.next_attempt ?? null).toBeNull(); // nothing written before the yes
    expect((await row(x, id))?.pendingProposal).toMatchObject({ ops: [{ op: "reattempt", body: { date: "2026-12-22", slot: "evening" } }] });

    const done = await x.twilio(action(back.text), { ...p, Digits: "1" });
    expect(done.text).toContain("Your order will be delivered on Tuesday 22 December, in the evening.");
    expect(done.text).toContain("<Hangup/>");
    expect(ship(x, n.awb)?.next_attempt).toEqual({ date: "2026-12-22", slot: "evening" });
    const ops = await x.db.select().from(tmsOperations).where(eq(tmsOperations.conversationId, id));
    expect(ops).toMatchObject([{ opType: "reattempt", status: "done", idempotencyKey: `${n.awb}:reattempt:${ops[0]?.id}` }]);
    const last = (await x.db.select().from(messages).where(eq(messages.conversationId, id)).orderBy(asc(messages.seq))).at(-1);
    expect(last?.templateIds).toContain("done.reattempt"); // the chat has it in writing too
    expect((await row(x, id))?.phase).toBe("resolved");

    await x.twilio(d.statusUrl, { ...p, CallStatus: "completed", CallDuration: "38" });
    const r = (await view(x)).rows.find((c) => c.conversationId === id);
    expect(r).toMatchObject({ status: "ended", outcome: "booked", durationS: 38, keys: ["1", "1"] });
    expect(r?.events.map((e) => e.kind)).toEqual(["call_queued", "call_dialling", "call_answered", "call_menu", "call_key", "call_readback", "call_key", "call_booked", "call_ended"]);
  });

  it("a replayed keypress acts once and answers the same; a replayed status callback ends the call once", async () => {
    const x = await make();
    const { id, n, d, p, twiml } = await answered(x);
    const again = await x.twilio(d.answerUrl, { ...p, CallStatus: "in-progress" });
    expect(again.text).toBe(twiml);
    const first = await x.twilio(action(twiml), { ...p, Digits: "1" });
    const replay = await x.twilio(action(twiml), { ...p, Digits: "1" });
    expect(replay.text).toBe(first.text);
    const yes = await x.twilio(action(first.text), { ...p, Digits: "1" });
    const yesAgain = await x.twilio(action(first.text), { ...p, Digits: "1" });
    expect(yesAgain.text).toBe(yes.text);
    expect((await x.db.select().from(tmsOperations).where(eq(tmsOperations.conversationId, id))).length).toBe(1);
    expect(ship(x, n.awb)?.timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED").length).toBe(1);
    for (let i = 0; i < 2; i++) await x.twilio(d.statusUrl, { ...p, CallStatus: "completed", CallDuration: "41" });
    expect((await kinds(x, id)).filter((k) => k === "call_ended")).toEqual(["call_ended"]);
    expect((await callOf(x, id))?.keys).toEqual(["1", "1"]);
  });

  it("a bad or missing signature gets 403 and changes nothing", async () => {
    const x = await make();
    const { id, d, p } = await dialled(x);
    expect((await x.twilio(d.answerUrl, { ...p, CallStatus: "in-progress" }, { sign: "bm90LWEtc2lnbmF0dXJl" })).status).toBe(403);
    expect((await x.twilio(d.answerUrl, { ...p, CallStatus: "in-progress" }, { sign: false })).status).toBe(403);
    expect((await x.twilio(d.statusUrl, { ...p, CallStatus: "completed", CallDuration: "9" }, { sign: false })).status).toBe(403);
    expect(await callOf(x, id)).toMatchObject({ status: "dialling", step: 0, answeredAt: null });
    expect(await kinds(x, id)).toEqual(["call_queued", "call_dialling"]);
  });

  it("the trial's unsigned TwiML fetch, only behind the switch, only with the call's own token and sids", async () => {
    const x = await make({ voice: { allowed: [CUST], unsignedTwiml: true } });
    const { d, p } = await dialled(x);
    expect((await x.twilio(d.answerUrl.replace(/t=[^&]+/u, "t=forged"), { ...p, CallStatus: "in-progress" }, { sign: false })).status).toBe(403);
    expect((await x.twilio(d.answerUrl, { ...p, CallSid: `CA${"9".repeat(32)}`, CallStatus: "in-progress" }, { sign: false })).status).toBe(403);
    expect((await x.twilio(d.statusUrl, { ...p, CallStatus: "completed", CallDuration: "9" }, { sign: false })).status).toBe(403); // status callbacks are signed
    expect((await x.twilio(d.answerUrl, { ...p, CallStatus: "in-progress" }, { sign: false })).status).toBe(200);
  });

  it.each([
    ["no-answer", null, "no_answer", "call_no_answer"],
    ["busy", null, "busy", "call_busy"],
    ["completed", "answered", "hung_up", "call_hung_up"],
  ])("%s: the call ends and the conversation goes to the desk", async (status, answer, outcome, reason) => {
    const x = await make();
    const { id, d, p } = await dialled(x);
    if (answer) await x.twilio(d.answerUrl, { ...p, CallStatus: "in-progress" });
    await x.twilio(d.statusUrl, { ...p, CallStatus: status, CallDuration: answer ? "12" : "0" });
    expect(await callOf(x, id)).toMatchObject({ status: "ended", outcome });
    expect(await row(x, id)).toMatchObject({ needsHuman: true, needsHumanReason: reason, nextActionAt: null });
  });

  it("3: the team will contact them; Needs a person, asked for the desk by phone, first in the queue; the bot stops messaging", async () => {
    const x = await make();
    x.mock.addNdr(x.liveKey, { customer: { name: "Older Parcel", phone: "9000033333", preferred_language: "en" } }); // older, nobody has written yet
    await poll({ db: x.db, tms: x.engine.tms(x.live), tenantId: x.live.id, now: x.now });
    x.advance(MIN);
    const { id, p, twiml } = await answered(x);
    // Another conversation needs a person too, and its higher COD would put it first: asking by phone comes first.
    const other = await silent(x, { cod_amount: 4999, customer: { name: "Second Try", phone: "9000055555", preferred_language: "en" } });
    await x.db.update(conversations).set({ needsHuman: true, needsHumanReason: "no_reply" }).where(eq(conversations.id, other.id));
    const r = await x.twilio(action(twiml), { ...p, Digits: "3" });
    expect(r.text).toContain("Our team will contact you shortly.");
    expect(r.text).toContain("<Hangup/>");
    expect(await row(x, id)).toMatchObject({ needsHuman: true, needsHumanReason: "asked_for_the_desk_by_phone", nextActionAt: null });
    const q = (await (await x.desk()).get("/api/console/queue")).body as { rows: { id: string; phase: string }[] };
    expect(q.rows[0]).toMatchObject({ id, phase: "needs_person" });
    const sent = (await x.db.select().from(messages).where(eq(messages.conversationId, id))).length;
    x.advance(3 * 60 * MIN);
    await x.due();
    expect((await x.db.select().from(messages).where(eq(messages.conversationId, id))).length).toBe(sent);
  });

  it("9: the same opt-out as STOP", async () => {
    const x = await make();
    const { id, n, p, twiml } = await answered(x);
    const r = await x.twilio(action(twiml), { ...p, Digits: "9" });
    expect(r.text).toContain("Understood. We won't message or call you again.");
    expect(r.text).toContain("<Hangup/>");
    await x.drain();
    expect((await row(x, id))?.phase).toBe("opted_out");
    expect((await x.db.select().from(optOuts)).length).toBe(1);
    expect(ship(x, n.awb)?.opted_out).toBe(true);
    const last = (await x.db.select().from(messages).where(eq(messages.conversationId, id)).orderBy(asc(messages.seq))).at(-1);
    expect(last?.templateIds).toEqual(["bye"]);
  });
});

describe("the test person", () => {
  const add = async (x: World, body: Record<string, unknown> = { fast: true }) => {
    const r = await (await x.desk()).post("/api/console/calls/test-person", body);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as { id: string; conversationId: string };
  };

  it("a fresh sandbox parcel (Not reachable, Hindi) walks the real path; Fast timing: the reminder 30 s after the opener, the call 30 s after that", async () => {
    const x = await make();
    const t = await add(x);
    const c = await row(x, t.conversationId);
    expect(c).toMatchObject({ source: "demo", language: "hi" });
    expect((c?.ctx as { facts: { reason: string } } | undefined)?.facts.reason).toBe("CUSTOMER_NOT_REACHABLE");
    expect(await callOf(x, t.conversationId)).toMatchObject({ status: "waiting", testPerson: true });
    x.advance(29_000);
    expect((await x.due()).reminded).toBe(0);
    x.advance(1_000);
    expect((await x.due()).reminded).toBe(1);
    expect(await callOf(x, t.conversationId)).toMatchObject({ status: "queued", dueAt: new Date(x.now().getTime() + 30_000) });
    x.advance(30_000);
    await x.calls();
    expect(x.voice?.dialled.map((d) => d.to)).toEqual([TEST_TO]);
    const a = await x.twilio(x.voice?.dialled[0]?.answerUrl ?? "", { CallSid: x.voice?.dialled[0]?.sid ?? "", AccountSid: x.voice?.accountSid ?? "", CallStatus: "in-progress" });
    expect(a.text).toContain('<Say voice="Google.hi-IN-Standard-A" language="hi-IN">');
  });

  it("the number is read at call time, shown masked, and written to no table, log or page", async () => {
    const x = await make();
    const lines: string[] = [];
    const was = process.env.LOG;
    process.env.LOG = "on";
    const spy = vi.spyOn(console, "log").mockImplementation((s: string) => void lines.push(String(s)));
    try {
      const t = await add(x);
      const now = await (await x.desk()).post(`/api/console/calls/${t.id}/now`);
      expect(now.status).toBe(200);
      expect(x.voice?.dialled.map((d) => d.to)).toEqual([TEST_TO]);
      const v = await view(x);
      expect(v.testNumber).toBe("+91 98•••21");
      const digits = TEST_TO.slice(3);
      expect(JSON.stringify(v)).not.toContain(digits);
      for (const table of ["conversations", "messages", "timeline_events", "calls", "audit_log", "ndrs", "shipments", "tms_operations"]) {
        const rows = (await x.db.execute(sql.raw(`select row_to_json(t)::text as j from ${table} t`))) as unknown as { rows?: { j: string }[] } | { j: string }[];
        const text = JSON.stringify(rows);
        expect(text.includes(digits), table).toBe(false);
      }
      expect(JSON.stringify([...x.mock.tenant(x.liveKey).ndrs, ...x.mock.tenant(x.liveKey).shipments.values()]).includes(digits)).toBe(false); // nor the TMS
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.filter((l) => l.includes(digits))).toEqual([]);
    } finally {
      spy.mockRestore();
      process.env.LOG = was;
    }
  });

  it("Call at HH:MM IST places it then; Call now places it at once; the test person may be called outside calling hours", async () => {
    const x = await make();
    const t = await add(x, { fast: true, at: "12:00" });
    expect(await callOf(x, t.conversationId)).toMatchObject({ status: "waiting", dueAt: new Date("2026-12-21T06:30:00Z") });
    x.advance(30_000);
    await x.due();
    expect(await callOf(x, t.conversationId)).toMatchObject({ status: "queued", dueAt: new Date("2026-12-21T06:30:00Z") });
    x.at("2026-12-21T06:29:50Z");
    await x.calls();
    expect(x.voice?.dialled).toEqual([]);
    x.at("2026-12-21T06:30:00Z");
    await x.calls();
    expect(x.voice?.dialled.length).toBe(1);

    const late = await make({ at: "2026-12-21T15:30:00Z" }); // 21:00 IST
    const t2 = await add(late, { fast: false });
    expect((await (await late.desk()).post(`/api/console/calls/${t2.id}/now`)).status).toBe(200);
    expect(late.voice?.dialled.map((d) => d.to)).toEqual([TEST_TO]);
  });

  it("one test person at a time: a new one replaces one still waiting", async () => {
    const x = await make();
    const first = await add(x);
    const second = await add(x);
    expect(await callOf(x, first.conversationId)).toMatchObject({ status: "cancelled", outcome: "replaced" });
    const active = (await view(x)).rows.filter((r) => r.testPerson && !["ended", "cancelled"].includes(r.status));
    expect(active.map((r) => r.conversationId)).toEqual([second.conversationId]);
  });

  // A tester's own phone, typed into the card: on no allowlist, and not VOICE_TEST_TO.
  const TYPED = "+919811122233";
  const OTHER = "97000 11122"; // another tester
  const refused = async (x: World, body: Record<string, unknown>) => {
    const r = await (await x.desk()).post("/api/console/calls/test-person", body);
    return [r.status, (r.body as { error?: { code: string } }).error?.code];
  };
  const end = async (x: World) => {
    const d = x.voice?.dialled.at(-1);
    await x.twilio(d?.statusUrl ?? "", { CallSid: d?.sid ?? "", AccountSid: x.voice?.accountSid ?? "", CallStatus: "completed", CallDuration: "0" });
  };

  it("a number the tester types is called instead of the test number; it is sealed until the call ends, then gone, and on no page, table or log", async () => {
    const x = await make();
    const lines: string[] = [];
    const was = process.env.LOG;
    process.env.LOG = "on";
    const spy = vi.spyOn(console, "log").mockImplementation((s: string) => void lines.push(String(s)));
    try {
      const t = await add(x, { fast: true, phone: "098111 22233" });
      const kept = await callOf(x, t.conversationId);
      expect(kept).toMatchObject({ testPerson: true, status: "waiting" });
      expect(kept?.toSealed).toBeTruthy();
      expect(kept?.toHash).toBeTruthy();
      expect((await view(x)).rows[0]?.events.map((e) => e.detail.to)).toContain("+91 98•••33");
      expect((await (await x.desk()).post(`/api/console/calls/${t.id}/now`)).status).toBe(200);
      expect(x.voice?.dialled.map((d) => d.to)).toEqual([TYPED]);
      await end(x);
      expect(await callOf(x, t.conversationId)).toMatchObject({ status: "ended", toSealed: null, toHash: kept?.toHash });

      const digits = TYPED.slice(3);
      expect(JSON.stringify(await view(x))).not.toContain(digits);
      for (const table of ["conversations", "messages", "timeline_events", "calls", "audit_log", "ndrs", "shipments", "tms_operations"]) {
        const rows = (await x.db.execute(sql.raw(`select row_to_json(t)::text as j from ${table} t`))) as unknown as { rows?: { j: string }[] } | { j: string }[];
        expect(JSON.stringify(rows).includes(digits), table).toBe(false);
      }
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.filter((l) => l.includes(digits))).toEqual([]);
    } finally {
      spy.mockRestore();
      process.env.LOG = was;
    }
  });

  it("only an Indian mobile; never a number a TMS parcel carries; never a number while it is in a call", async () => {
    const x = await make();
    for (const phone of ["12345", "+1 415 555 0100", "58111 22233", "98111 2223"]) expect(await refused(x, { fast: true, phone }), phone).toEqual([400, "BAD_PHONE"]);
    const t = await add(x); // the test number's test person: its sandbox parcel carries the sandbox's shared number
    const [n] = await x.db.select({ data: ndrs.data }).from(ndrs).where(eq(ndrs.awb, (await callOf(x, t.conversationId))?.awb ?? ""));
    const shared = (n?.data as { customer?: { phone?: string } } | undefined)?.customer?.phone ?? "";
    expect(await refused(x, { fast: true, phone: shared })).toEqual([409, "TMS_NUMBER"]);
    expect(await x.db.select().from(calls)).toHaveLength(1);

    const a = await add(x, { fast: true, phone: TYPED });
    expect((await (await x.desk()).post(`/api/console/calls/${a.id}/now`)).status).toBe(200);
    expect(await refused(x, { fast: true, phone: TYPED })).toEqual([409, "IN_A_CALL"]);
    await add(x, { fast: true, phone: OTHER }); // another tester isn't held up by it
  });

  it("three calls a number a day and twenty in all, counting only the calls Twilio placed", async () => {
    const x = await make();
    const desk = await x.desk();
    const place = async (phone: string, answered = true) => {
      const t = await add(x, { fast: true, phone });
      expect((await desk.post(`/api/console/calls/${t.id}/now`)).status).toBe(200);
      if (answered) await end(x);
    };
    if (!x.voice) throw new Error("no voice");
    x.voice.fail = "Twilio's trial rings only verified numbers";
    await place(TYPED, false); // refused by Twilio: not counted
    x.voice.fail = null;
    for (let i = 0; i < 3; i++) await place(TYPED);
    expect(await refused(x, { fast: true, phone: TYPED })).toEqual([429, "NUMBER_LIMIT"]);

    const rows = Array.from({ length: 17 }, (_, i) => ({ tenantId: x.live.id, ndrId: `cap-${i}`, awb: `DLVX9${String(i).padStart(5, "0")}`, conversationId: randomUUID(), testPerson: true, status: "ended", providerSid: `CA${i}`, dialledAt: x.now(), toHash: `other-${i}` }));
    await x.db.insert(calls).values(rows);
    expect(await refused(x, { fast: true, phone: OTHER })).toEqual([429, "DAY_LIMIT"]);
    expect((await desk.post("/api/console/calls/test-person", { fast: true })).status).toBe(200); // the test number has no cap

    x.advance(24 * 60 * MIN); // the next day in IST
    await add(x, { fast: true, phone: TYPED });
  });

  it("a new test person replaces only the one still waiting for the same number, and the replaced one's number is gone", async () => {
    const x = await make();
    const a1 = await add(x, { fast: true, phone: TYPED });
    const b = await add(x, { fast: true, phone: OTHER });
    const own = await add(x);
    const a2 = await add(x, { fast: true, phone: "+91 98111 22233" });
    expect(await callOf(x, a1.conversationId)).toMatchObject({ status: "cancelled", outcome: "replaced", toSealed: null });
    for (const t of [b, own, a2]) expect((await callOf(x, t.conversationId))?.status).toBe("waiting");
  });
});

describe("the console's figures", () => {
  it("the strip counts today's calls, and Metrics gets calls placed, answered, booked by phone, handed to the desk and minutes used", async () => {
    const x = await make();
    const a = await answered(x);
    const yes = await x.twilio(action(a.twiml), { ...a.p, Digits: "1" });
    await x.twilio(action(yes.text), { ...a.p, Digits: "1" });
    await x.twilio(a.d.statusUrl, { ...a.p, CallStatus: "completed", CallDuration: "61" });
    const b = await dialled(x);
    await x.twilio(b.d.statusUrl, { ...b.p, CallStatus: "no-answer", CallDuration: "0" });
    await reminded(x); // queued
    const v = await view(x);
    expect(v.counts).toEqual({ queued: 1, calling: 0, answered: 1, booked: 1, noAnswer: 1, desk: 1 });
    const m = (await (await x.desk()).get("/api/console/metrics?source=live&days=1")).body as { calls: Record<string, number> };
    expect(m.calls).toEqual({ placed: 2, answered: 1, booked: 1, desk: 1, minutes: 2 });
    const statuses = (await x.db.select({ s: calls.status }).from(calls).where(and(eq(calls.testPerson, false)))).map((c) => c.s).sort();
    expect(statuses).toEqual(["ended", "ended", "queued"]);
  });

  it("silent for: from the opener when the customer never wrote, from their last message when they did", async () => {
    const x = await make();
    const quiet = await reminded(x); // opened at 10:30:10, reminded at 11:30:10
    const v = await view(x);
    expect(v.rows.find((r) => r.conversationId === quiet.id)?.silentSince).toBe(MON_1030.replace("Z", ".000Z"));
    const wrote = await silent(x, { customer: { name: "Ravi Iyer", phone: "9000044444", preferred_language: "en" } });
    x.advance(5 * MIN);
    await handleInbound(x.engine, wrote.id, "hello");
    const at = x.now().toISOString();
    x.advance(60 * MIN);
    await x.due();
    expect((await view(x)).rows.find((r) => r.conversationId === wrote.id)?.silentSince).toBe(at);
  });
});
