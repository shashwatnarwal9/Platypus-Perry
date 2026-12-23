// Section 14.2, agent cases, end to end through the hooks against the mock TMS. Asserts on the TMS state and on
// template ids, not on wording.
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { conversations, messages, optOuts, tmsOperations } from "../../src/server/schema.js";
import type { LlmReader, ReadInput } from "../../src/server/llm.js";
import type { NdrItem, Shipment } from "../mock-tms/server.js";
import { reading } from "../helpers/fake-llm.js";
import { type World, world } from "../helpers/world.js";

let w: World;
beforeAll(async () => {
  w = await world({ at: "2026-12-21T05:00:10Z" });
});
afterAll(() => w.close());

const MONDAY_1030 = "2026-12-21T05:00:10Z";
const conv = async (id: string) => (await w.db.select().from(conversations).where(eq(conversations.id, id)))[0];
const bot = async (id: string) =>
  w.db
    .select()
    .from(messages)
    .where(and(eq(messages.conversationId, id), eq(messages.author, "bot")))
    .orderBy(asc(messages.seq));
const lastIds = async (id: string) => (await bot(id)).at(-1)?.templateIds ?? [];

async function begin(over: Partial<NdrItem> = {}, at = MONDAY_1030) {
  w.at(at);
  const key = w.mock.addTenant();
  const n = w.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE", courier_remark: "Phone switched off, no answer at door", ...over });
  const s = await w.start(n.awb, key);
  expect(s.status).toBe(200);
  const id = s.body.conversation_id as string;
  const ship = () => w.mock.tenant(key).shipments.get(n.awb) as Shipment;
  return {
    key,
    awb: n.awb,
    id,
    opener: s.body.messages ?? [],
    ship,
    count: (e: string) => ship().timeline.filter((x) => x.event === e).length,
    say: async (text: string) => {
      const r = await w.send(id, text);
      expect(r.status).toBe(200);
      return r.body.messages ?? [];
    },
  };
}
const ADDRESS: Partial<NdrItem> = { reason_code: "ADDRESS_ISSUE", courier_remark: "Address incomplete, house number missing" };

describe("T06 a write that never landed", () => {
  it("pending message; the due job finishes it with the same key; the confirmation comes with the next reply", async () => {
    const c = await begin();
    await c.say("tomorrow evening");
    w.mock.fail.unwritten = 50; // every attempt fails before anything is written
    const pending = await c.say("yes");
    expect(await lastIds(c.id)).toContain("saving");
    expect(pending.length).toBe(1);
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(0);
    const [op] = await w.db.select().from(tmsOperations).where(eq(tmsOperations.conversationId, c.id));
    expect(op?.status).toBe("pending");

    w.mock.fail.unwritten = 0;
    w.advance(61_000);
    await w.due();
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(1);
    const ops = await w.db.select().from(tmsOperations).where(eq(tmsOperations.conversationId, c.id));
    expect(ops.map((o) => [o.idempotencyKey, o.status])).toEqual([[op?.idempotencyKey, "done"]]);

    const next = await c.say("ok thanks");
    expect(next[0]?.text).toMatch(/Done/u); // the late confirmation, first
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(1);
  });
});

describe("T15 midnight", () => {
  it("a proposal made at 23:59 IST and confirmed at 00:00 keeps its date", async () => {
    const c = await begin({}, "2026-12-21T18:29:00Z"); // Monday 23:59 IST
    await c.say("kal shaam");
    w.at("2026-12-21T18:30:30Z"); // Tuesday 00:00:30 IST
    await c.say("haan");
    expect(c.ship().next_attempt).toEqual({ date: "2026-12-22", slot: "evening" });
  });

  it("after midnight, kal means the new tomorrow", async () => {
    const c = await begin({}, "2026-12-21T18:30:30Z"); // Tuesday 00:00:30 IST
    await c.say("kal shaam");
    await c.say("haan");
    expect(c.ship().next_attempt).toEqual({ date: "2026-12-23", slot: "evening" });
  });
});

describe("T16 and T17 days and slots that can't happen", () => {
  it("Thursday +3 is Sunday: a counter-proposal inside the window, never Sunday", async () => {
    const c = await begin({}, "2026-12-24T05:00:10Z"); // Thursday 10:30 IST
    await c.say("in 3 days, evening");
    expect(await lastIds(c.id)).toContain("why.sunday");
    await c.say("yes");
    const d = c.ship().next_attempt?.date ?? "";
    expect(d >= "2026-12-24" && d <= "2026-12-27" && new Date(`${d}T00:00:00Z`).getUTCDay() !== 0).toBe(true);
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(1);
  });

  it("T17: this morning at 14:00 is over: a counter-proposal, then the write", async () => {
    const c = await begin({}, "2026-12-21T08:30:00Z"); // Monday 14:00 IST
    await c.say("today morning");
    expect(await lastIds(c.id)).toContain("why.slot_over");
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(0);
    await c.say("yes");
    const na = c.ship().next_attempt;
    expect(na).not.toEqual({ date: "2026-12-21", slot: "morning" });
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(1);
  });

  it("insisting on a Sunday is not a yes: the counter-proposal again, nothing written until the yes", async () => {
    const c = await begin({}, "2026-12-25T05:00:10Z"); // Friday 10:30 IST
    await c.say("Sunday evening");
    expect(await lastIds(c.id)).toContain("q.instead");
    await c.say("Sunday evening");
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(0);
    expect(await lastIds(c.id)).toContain("q.instead");
    await c.say("ok");
    expect(c.ship().next_attempt).toEqual({ date: "2026-12-28", slot: "evening" });
  });

  it("T17 too: repeating an over slot at 14:00 writes nothing", async () => {
    const c = await begin({}, "2026-12-21T08:30:00Z"); // Monday 14:00 IST
    await c.say("today morning");
    await c.say("today morning");
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(0);
  });

  it("a slot that runs out between the proposal and the yes is not written", async () => {
    const c = await begin({}, "2026-12-21T11:29:00Z"); // Monday 16:59 IST, last call for evening is 17:00
    await c.say("today evening");
    w.at("2026-12-21T11:31:00Z"); // 17:01
    await c.say("yes");
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(0);
    expect(await lastIds(c.id)).toContain("why.slot_over");
  });
});

describe("hard set, live run after the review: no model needed", () => {
  it("B026: Monday is too far on a Thursday; 'Saturday morning will do' takes the counter-proposal", async () => {
    const c = await begin({}, "2026-12-24T05:00:10Z"); // Thursday 10:30 IST: the window ends on Saturday
    await c.say("सोमवार सुबह भेज देना");
    expect(await lastIds(c.id)).toContain("why.too_far");
    await c.say("ठीक है, शनिवार सुबह ही सही");
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(1);
    expect(c.ship().next_attempt).toMatchObject({ date: "2026-12-26", slot: "morning" });
  });
  it("B031: 'yes, send it' to the payment-link proposal sends the link", async () => {
    const c = await begin({ reason_code: "COD_NOT_READY" });
    await c.say("upi link bhej do");
    expect(await lastIds(c.id)).toContain("rb.prepaid");
    await c.say("हाँ भेजो");
    expect(c.count("PAYMENT_LINK_SENT")).toBe(1);
  });
});

describe("returns and counter-proposals (rows 9 and 14)", () => {
  it("a yes to returning a parcel the customer never ordered writes the return", async () => {
    const c = await begin();
    await c.say("I never ordered this");
    expect(await lastIds(c.id)).toContain("q.return");
    await c.say("yes, return it");
    expect(c.count("RTO_CONFIRMED")).toBe(1);
  });

  it.each([
    ["Tamil", "செவ்வாய் காலை", "வேண்டாம், புதன் மதியம் வைங்க", "ஆமாம்"],
    ["Hinglish", "kal subah", "nahi chahiye, parso dopahar bhejo", "haan"],
  ])("%s: 'don't want' with a new day and slot turns down the proposal, not the parcel", async (_lang, first, counter, yes) => {
    const c = await begin();
    await c.say(first);
    await c.say(counter);
    expect(await lastIds(c.id)).not.toContain("q.return");
    await c.say(yes);
    expect(c.count("RTO_CONFIRMED")).toBe(0);
    expect(c.ship().next_attempt).toEqual({ date: "2026-12-23", slot: "afternoon" });
  });

  it("'don't want' with no day is still a return", async () => {
    const c = await begin();
    await c.say("kal subah");
    await c.say("nahi chahiye");
    expect(await lastIds(c.id)).toContain("q.return");
  });

  // Gate 3 review, finding 1: a cancellation that names the day it cancels is not a booking for that day.
  it("cancelling the very delivery we proposed is a no to it, never a yes", async () => {
    const c = await begin();
    await c.say("kal subah"); // proposal: Tue, 22 Dec, morning
    await c.say("cancel kal subah");
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(0);
    expect(await lastIds(c.id)).not.toContain("q.correct");
  });

  it("cancelling a day's delivery while opting out writes only the opt-out", async () => {
    const c = await begin();
    await c.say("kal shaam ki delivery cancel karo, message band karo");
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(0);
    expect(c.count("RTO_CONFIRMED")).toBe(0);
  });

  it("'send it back tomorrow' to a proposed return agrees to the return", async () => {
    const c = await begin();
    await c.say("I never ordered this");
    expect(await lastIds(c.id)).toContain("q.return");
    await c.say("वापस भेज दो कल");
    expect(c.count("RTO_CONFIRMED")).toBe(1);
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(0);
  });
});

// Gate 3 review, finding 2 (section 9.2 rules 1 and 3, section 9.5): a yes with a hedge is not a yes.
describe("a yes with a hedge", () => {
  it.each(["haan pata nahi", "ok dekhte hain", "sari paakalaam", "ஆமா தெரியல", "ok not sure"])("%s to a proposal writes nothing", async (text) => {
    const c = await begin();
    await c.say("kal subah");
    await c.say(text);
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(0);
  });
});

// Gate 3 review, finding 4 (section 9.5): only a proposal can be accepted with a bare yes, so a reply that asks
// something else ends the proposal it doesn't repeat.
describe("a yes after we answered something else", () => {
  it.each([
    ["I already paid", "ok"],
    ["can I get a discount?", "yes"],
  ])("'%s', then '%s', writes nothing", async (between, yes) => {
    const c = await begin();
    await c.say("kal subah");
    await c.say(between);
    await c.say(yes);
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(0);
  });

  it("an answer that repeats the proposal keeps it: the yes after it books", async () => {
    const c = await begin();
    await c.say("kal subah");
    await c.say("how much do I have to pay?");
    expect(await lastIds(c.id)).toContain("q.correct");
    await c.say("yes");
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(1);
  });
});

describe("T18 and T19 pincodes and short addresses", () => {
  it.each([
    ["400 021", "400021"],
    ["४०००२१", "400021"],
    ["௪௦௦௦௨௧", "400021"],
  ])("pincode %s is read as %s", async (pin, want) => {
    const c = await begin(ADDRESS);
    await c.say(`Flat 12, Lake View Apartments, near Shiv temple, pincode ${pin}`);
    await c.say("yes");
    expect(c.ship().address.pincode).toBe(want);
    expect(c.count("ADDRESS_UPDATED")).toBe(1);
  });

  it("five digits: asked again, nothing written until six", async () => {
    const c = await begin(ADDRESS);
    await c.say("Flat 12, Lake View Apartments, near Shiv temple, pincode 40002");
    expect(await lastIds(c.id)).toContain("pin.five");
    expect(c.count("ADDRESS_UPDATED")).toBe(0);
    await c.say("400021");
    await c.say("yes");
    expect(c.ship().address).toMatchObject({ line1: "Flat 12, Lake View Apartments", pincode: "400021" });
  });

  it("unserviceable: said so, nothing proposed or written", async () => {
    const c = await begin(ADDRESS);
    await c.say("Flat 12, Lake View Apartments, near Shiv temple, pincode 400001");
    expect(await lastIds(c.id)).toContain("pin.unserviceable");
    expect((await conv(c.id))?.pendingProposal).toBeNull();
    await c.say("yes");
    expect(c.count("ADDRESS_UPDATED")).toBe(0);
  });

  it("T19: a line1 under 5 characters asks for the street first", async () => {
    const c = await begin(ADDRESS);
    await c.say("C/7, pincode 400021"); // a bare house number would be merged with the line on file (row 7)
    expect(await lastIds(c.id)).toContain("q.street");
    expect((await conv(c.id))?.pendingProposal).toBeNull();
  });
});

// Gate 6 review: the due job reads its list of stuck proposals once per run, and a turn can replace one of them while
// earlier ones are being sent. Reaching it later, it must not confirm the replaced decision or copy its day.
describe("the due job and a replaced decision", () => {
  it("a proposal with no pending row left is skipped: no late Done, the facts keep the newer booking", async () => {
    const c = await begin();
    await c.say("tomorrow evening");
    w.mock.fail.unwritten = 50;
    await c.say("yes"); // pending: "saving"
    const [a] = await w.db.select().from(tmsOperations).where(eq(tmsOperations.conversationId, c.id));
    w.mock.fail.unwritten = 0;
    await c.say("day after tomorrow morning");
    await c.say("yes");
    const rows = await w.db.select().from(tmsOperations).where(eq(tmsOperations.conversationId, c.id));
    expect(rows.find((r) => r.id === a?.id)?.status).toBe("superseded");
    const said = (await bot(c.id)).length;
    w.advance(61_000);
    expect(await w.resume(a?.proposalId as string, c.id)).toBe(false);
    expect((await bot(c.id)).length).toBe(said);
    expect(((await conv(c.id))?.ctx as { facts: { nextAttempt: unknown } } | undefined)?.facts.nextAttempt).toEqual(c.ship().next_attempt);
  });
});

describe("T20 and T21 STOP", () => {
  const silentAfter = async (c: Awaited<ReturnType<typeof begin>>) => {
    expect(await c.say("hello?")).toEqual([]);
    w.advance(3 * 61 * 60_000);
    await w.due();
    expect((await bot(c.id)).filter((m) => m.templateIds?.includes("remind")).length).toBe(0);
    expect(c.count("CUSTOMER_OPTED_OUT")).toBe(1);
  };

  it("right after the opener", async () => {
    const c = await begin();
    const r = await c.say("STOP");
    expect(r.length).toBe(1);
    expect(await lastIds(c.id)).toEqual(["bye"]);
    await silentAfter(c);
  });

  it("while collecting", async () => {
    const c = await begin(ADDRESS);
    await c.say("Flat 12, Lake View Apartments");
    expect((await c.say("stop")).length).toBe(1);
    await silentAfter(c);
  });

  it("with a proposal pending: the proposal is dropped, never written", async () => {
    const c = await begin();
    await c.say("tomorrow evening");
    expect((await c.say("STOP")).length).toBe(1);
    await silentAfter(c);
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(0);
  });

  it("after the write", async () => {
    const c = await begin();
    await c.say("tomorrow evening");
    await c.say("yes");
    expect((await c.say("STOP")).length).toBe(1);
    await silentAfter(c);
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(1);
  });

  it("while the desk is in control", async () => {
    const c = await begin();
    await w.db.update(conversations).set({ control: "human", controlVersion: 1 }).where(eq(conversations.id, c.id));
    expect((await c.say("STOP")).length).toBe(1);
    await silentAfter(c);
  });

  it("a yes to 'should we stop messaging you?' is an opt-out: one goodbye, then silence", async () => {
    const c = await begin();
    await c.say("please don't message me again"); // a negation and no LLM: unsure, so it asks
    expect(await lastIds(c.id)).toContain("q.stop_messages");
    const r = await c.say("yes");
    expect(r.length).toBe(1);
    expect(await lastIds(c.id)).toContain("bye");
    expect(c.ship().opted_out).toBe(true);
    await silentAfter(c);
  });

  it.each(["STOP", "stop karo", "बंद करो", "நிறுத்து", "Unsubscribe!"])("the stop word %s alone opts out at once", async (text) => {
    const c = await begin();
    expect((await c.say(text)).length).toBe(1);
    expect(c.ship().opted_out).toBe(true);
  });

  it.each(["stop wasting my time", "stop the delivery", "don't stop, send it", "delivery stop karo", "parcel band karo", "டெலிவரி நிறுத்து"])("T21: %s is not an opt-out", async (text) => {
    const c = await begin();
    await c.say(text);
    expect(c.count("CUSTOMER_OPTED_OUT")).toBe(0);
    expect((await conv(c.id))?.phase).not.toBe("opted_out");
    expect(await w.db.select().from(optOuts).where(eq(optOuts.tenantId, (await conv(c.id))?.tenantId as string))).toEqual([]);
  });
});

describe("T22 scripts", () => {
  it("Hindi with a Latin address gets Devanagari", async () => {
    const c = await begin({ ...ADDRESS, customer: { name: "Asha Verma", phone: "9000000001", preferred_language: "hi" } });
    const r = await c.say("मेरा पता: Flat 302, Shanti Apartments, Sector 21, SBI ATM के पास, पिनकोड 560038");
    expect(r[0]?.text).toMatch(/[\u0900-\u097F]/u);
  });

  it("Tamil with a Latin address gets Tamil script", async () => {
    const c = await begin({ ...ADDRESS, customer: { name: "Asha Verma", phone: "9000000001", preferred_language: "ta" } });
    const r = await c.say("என் முகவரி: Flat 302, Shanti Apartments, Sector 21, SBI ATM அருகில், 600020");
    expect(r[0]?.text).toMatch(/[\u0B80-\u0BFF]/u);
  });

  it("STOP in a Tamil chat: the goodbye is in Tamil", async () => {
    const c = await begin({ customer: { name: "Asha Verma", phone: "9000000001", preferred_language: "ta" } });
    const r = await c.say("STOP");
    expect(r[0]?.text).toMatch(/[\u0B80-\u0BFF]/u);
  });
});

describe("T28 sandbox clones share a phone", () => {
  it("STOP on one sandbox NDR doesn't silence the next", async () => {
    const a = await begin();
    await a.say("STOP");
    w.at(MONDAY_1030);
    const n = w.mock.addNdr(a.key, { reason_code: "CUSTOMER_NOT_REACHABLE" });
    const s = await w.start(n.awb, a.key);
    expect(s.body.messages?.length).toBe(1);
    const r = await w.send(s.body.conversation_id as string, "tomorrow evening");
    expect(r.body.messages?.length).toBeGreaterThan(0);
  });

  it("a real AWB's STOP silences that phone's other parcels", async () => {
    w.at(MONDAY_1030);
    const key = w.mock.addTenant();
    const phone = { name: "Ravi Iyer", phone: "9123456789", preferred_language: "en" };
    const [n1, n2] = [w.mock.addNdr(key, { awb: "DLV1000001", customer: phone }), w.mock.addNdr(key, { awb: "DLV1000002", customer: phone })];
    const s1 = await w.start(n1.awb, key);
    await w.send(s1.body.conversation_id as string, "STOP");
    const s2 = await w.start(n2.awb, key);
    expect(s2.body.messages).toEqual([]);
  });
});

describe("T23 the promise guard inside a turn", () => {
  it("a place name that only looks like a promise word is read back", async () => {
    const c = await begin({ ...ADDRESS, address: { line1: "12, MG Road", city: "Jaipur", pincode: "302015" } });
    await c.say("Flat 12, Shanti Apartments, near Choti Chaupar, 302015");
    expect(await lastIds(c.id)).toContain("q.correct");
  });

  it("a read-back the guard blocks leaves nothing to say yes to, and the desk is told", async () => {
    const c = await begin(ADDRESS);
    await c.say("Flat 12, Free Delivery Lane, near SBI ATM, 400099");
    expect((await conv(c.id))?.pendingProposal).toBeNull();
    expect((await conv(c.id))?.needsHuman).toBe(true);
    await c.say("Yes, correct");
    expect(c.count("ADDRESS_UPDATED")).toBe(0);
  });
});

describe("row 32: answers that answer nothing", () => {
  it("a bare yes to an open question is unclear: examples, then numbered choices, then the desk", async () => {
    const c = await begin();
    await c.say("yes");
    expect(await lastIds(c.id)).toEqual(expect.arrayContaining(["sorry.unclear", "examples"]));
    await c.say("ok");
    expect(await lastIds(c.id)).toContain("q.choices");
    await c.say("haan");
    expect(await lastIds(c.id)).toContain("human");
    expect((await conv(c.id))?.needsHuman).toBe(true);
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(0);
  });

  it("hmm keeps a Tamil conversation in Tamil", async () => {
    const c = await begin({ customer: { name: "Kavitha R", phone: "9123400077", preferred_language: "ta" } });
    const out = await c.say("hmm");
    expect(await lastIds(c.id)).toContain("sorry.unclear");
    expect(out.map((m) => m.text).join(" ")).toMatch(/[\u0B80-\u0BFF]/u);
  });
});

describe("row 12: saying it again", () => {
  it("'send it back' to 'should we return it?' is a yes, like the same details again (section 9.5)", async () => {
    const c = await begin();
    await c.say("I never ordered this");
    expect(await lastIds(c.id)).toContain("q.return");
    await c.say("send it back");
    expect(c.count("RTO_CONFIRMED")).toBe(1);
  });
});

describe("row 4: the last day we deliver", () => {
  it("too far on a Thursday names Saturday, never the Sunday three days out", async () => {
    const c = await begin({}, "2026-12-24T05:00:10Z");
    const out = (await c.say("next week evening")).map((m) => m.text).join(" ");
    expect(out).toMatch(/26 Dec/u);
    expect(out).not.toMatch(/27 Dec/u);
  });
});

describe("with an LLM in the loop", () => {
  // A reader that answers from the masked text, and can be held to keep a turn in flight.
  let hold: Promise<void> | null = null;
  let entered = () => {};
  const answers: [RegExp, Record<string, unknown>][] = [
    [/never came to my building/iu, { intents: ["courier_never_came", "reschedule"], day: { kind: "tomorrow" }, slot: "evening", address: { line1: "my building", landmark: null } }],
    [/^yes$/iu, { intents: ["confirm"] }],
    [/^return it\./iu, { intents: ["refuse", "opt_out"] }],
    [/don't want it/iu, { intents: ["refuse"] }],
    [/wrong number/iu, { intents: ["wrong_person"] }],
    [/nobody came/iu, { intents: ["reschedule"], day: { kind: "tomorrow" }, slot: "afternoon" }],
    [/^no, thursday evening please/iu, { intents: ["reschedule"], day: { kind: "weekday", weekday: 4 }, slot: "evening" }], // drops the "no"
    [/^no\b/iu, { intents: ["reject_proposal", "reschedule"], day: { kind: "weekday", weekday: 4 }, slot: "evening" }],
    [/thursday evening/iu, { intents: ["reschedule"], day: { kind: "weekday", weekday: 4 }, slot: "evening" }],
    [/tomorrow evening/iu, { intents: ["reschedule"], day: { kind: "tomorrow" }, slot: "evening" }],
    [/upi link/iu, { intents: ["pay_online"] }],
    [/message mat bhejo/iu, { intents: ["opt_out", "refuse"] }], // also hears "don't send it"
  ];
  // The fallback model reads some messages differently, to test what a disagreement does.
  const fallbackAnswers: [RegExp, Record<string, unknown>][] = [
    [/wrong number/iu, { intents: ["wrong_person", "refuse"] }],
    [/any more messages/iu, { intents: ["opt_out"] }],
  ];
  // Messages the fallback can't answer in time, and messages the primary can't, so the fallback answers them first
  // (as llmReader does when the primary times out).
  const fallbackTimesOut = [/upi link/iu];
  const primaryTimesOut = [/any more messages/iu];
  const asked: string[] = [];
  const stub: LlmReader = {
    async read(input: ReadInput, which = "primary") {
      asked.push(input.asked);
      entered();
      if (hold) await hold;
      if (which === "fallback" && fallbackTimesOut.some((re) => re.test(input.masked))) return { ok: false, reason: "timeout" };
      const asFallback = which === "fallback" || primaryTimesOut.some((re) => re.test(input.masked));
      const table = asFallback ? [...fallbackAnswers, ...answers] : answers;
      const a = table.find(([re]) => re.test(input.masked))?.[1] ?? { intents: ["unclear"] };
      return { ok: true, model: asFallback ? "stub-fallback" : "stub", reading: JSON.parse(reading({ ...a, gloss_en: "x" })) };
    },
  };
  let v: World;
  beforeAll(async () => {
    v = await world({ at: MONDAY_1030, llm: stub, cfg: { forceLlm: true } });
  });
  afterAll(() => v.close());

  it("the model is told what we proposed in plain words, not op names", async () => {
    v.at(MONDAY_1030);
    const key = v.mock.addTenant();
    const n = v.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE" });
    const id = (await v.start(n.awb, key)).body.conversation_id as string;
    await v.send(id, "I don't want it");
    await v.send(id, "yes");
    expect(asked.at(-1)).toBe("We proposed: returning the parcel to the seller. Is that correct?");
  });

  it("a no the model leaves out is no disagreement; only a yes against a no is", async () => {
    v.at(MONDAY_1030);
    const key = v.mock.addTenant();
    const n = v.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE" });
    const id = (await v.start(n.awb, key)).body.conversation_id as string;
    await v.send(id, "wrong number, no one by that name here"); // the rules read "no" as a no; nothing was proposed
    expect((await v.db.select().from(conversations).where(eq(conversations.id, id)))[0]?.needsHuman).toBe(true);
  });

  it("a fallback that can't answer leaves the model's reading to read back, never to write", async () => {
    v.at(MONDAY_1030);
    const key = v.mock.addTenant();
    const n = v.mock.addNdr(key, { reason_code: "COD_NOT_READY" });
    const id = (await v.start(n.awb, key)).body.conversation_id as string;
    const links = () => v.mock.tenant(key).shipments.get(n.awb)?.timeline.filter((e) => e.event === "PAYMENT_LINK_SENT").length;
    await v.send(id, "can I pay online? send the UPI link"); // the rules also read "send" as a delivery request
    const ids = (await v.db.select().from(messages).where(and(eq(messages.conversationId, id), eq(messages.author, "bot"))).orderBy(asc(messages.seq))).at(-1)?.templateIds;
    expect(ids).toContain("rb.prepaid");
    expect(links()).toBe(0);
    await v.send(id, "yes");
    expect(links()).toBe(1);
  });

  it("the fallback that already answered for a timed-out primary is no second opinion: ask, don't act", async () => {
    v.at(MONDAY_1030);
    const key = v.mock.addTenant();
    const n = v.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE" });
    const id = (await v.start(n.awb, key)).body.conversation_id as string;
    await v.send(id, "don't send me any more messages"); // rules: a delivery request under a negation
    const ids = (await v.db.select().from(messages).where(and(eq(messages.conversationId, id), eq(messages.author, "bot"))).orderBy(asc(messages.seq))).at(-1)?.templateIds;
    expect(ids).toContain("q.stop_messages");
    expect(v.mock.tenant(key).shipments.get(n.awb)?.timeline.filter((e) => e.event === "CUSTOMER_OPTED_OUT").length).toBe(0);
  });

  // Found by the samples run with the model on every turn (CONV242, "stop bhejna band karo"). Row 22 writes without a
  // yes, so the instruction must be one the rules read too. The negation sends this message to the model in
  // production as well, and after the opt-out the TMS refuses the re-attempt that could undo a return.
  it("an opt-out the model also hears as 'return it' only opts out: no return without a yes", async () => {
    v.at(MONDAY_1030);
    const key = v.mock.addTenant();
    const n = v.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE" });
    const id = (await v.start(n.awb, key)).body.conversation_id as string;
    await v.send(id, "mujhe message mat bhejo");
    const events = v.mock.tenant(key).shipments.get(n.awb)?.timeline.map((e) => e.event);
    expect(events).toContain("CUSTOMER_OPTED_OUT");
    expect(events).not.toContain("RTO_CONFIRMED");
  });

  it("row 22 still writes an instruction both the rules and the model read, then opts out", async () => {
    v.at(MONDAY_1030);
    const key = v.mock.addTenant();
    const n = v.mock.addNdr(key, { reason_code: "CUSTOMER_REFUSED" });
    const id = (await v.start(n.awb, key)).body.conversation_id as string;
    await v.send(id, "Return it. I don't want it and don't message me again");
    const events = v.mock.tenant(key).shipments.get(n.awb)?.timeline.map((e) => e.event);
    expect(events?.filter((e) => e === "RTO_CONFIRMED" || e === "CUSTOMER_OPTED_OUT")).toEqual(["RTO_CONFIRMED", "CUSTOMER_OPTED_OUT"]);
  });

  // Gate 3 review, finding 3: section 9.2 rule 6 with a proposal pending.
  it("a no the model drops while a proposal is pending is kept: the same details with a no are not a yes", async () => {
    v.at(MONDAY_1030);
    const key = v.mock.addTenant();
    const n = v.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE" });
    const id = (await v.start(n.awb, key)).body.conversation_id as string;
    await v.send(id, "thursday evening"); // proposal: Thu, 24 Dec, evening
    await v.send(id, "No, Thursday evening please"); // the rules read the no; the model drops it
    expect(v.mock.tenant(key).shipments.get(n.awb)?.timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED").length).toBe(0);
  });

  it("a complaint the rules found and the model left out is kept, so the desk sees the dispute", async () => {
    v.at(MONDAY_1030);
    const key = v.mock.addTenant();
    const n = v.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE" });
    const id = (await v.start(n.awb, key)).body.conversation_id as string;
    await v.send(id, "nobody came, deliver tomorrow afternoon");
    const last = (await v.db.select().from(messages).where(and(eq(messages.conversationId, id), eq(messages.author, "bot"))).orderBy(asc(messages.seq))).at(-1);
    expect(last?.templateIds).toContain("sorry.courier");
  });

  it("a no with the same details is not a yes", async () => {
    v.at(MONDAY_1030);
    const key = v.mock.addTenant();
    const n = v.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE" });
    const id = (await v.start(n.awb, key)).body.conversation_id as string;
    await v.send(id, "Thursday evening");
    await v.send(id, "No, Thursday evening");
    expect(v.mock.tenant(key).shipments.get(n.awb)?.timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED").length).toBe(0);
  });

  it("an address the model finds in a message that isn't about the address is ignored", async () => {
    v.at(MONDAY_1030);
    const key = v.mock.addTenant();
    const n = v.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE" });
    const id = (await v.start(n.awb, key)).body.conversation_id as string;
    await v.send(id, "the courier never came to my building, come tomorrow evening");
    await v.send(id, "yes");
    const tl = v.mock.tenant(key).shipments.get(n.awb)?.timeline ?? [];
    expect(tl.filter((e) => e.event === "ADDRESS_UPDATED").length).toBe(0);
    expect(tl.filter((e) => e.event === "REATTEMPT_SCHEDULED").length).toBe(1);
  });

  it("T28: a STOP on one parcel silences a reply already in flight on another", async () => {
    v.at(MONDAY_1030);
    const key = v.mock.addTenant();
    const phone = { name: "Meena Pillai", phone: "9123400001", preferred_language: "en" };
    const [a, b] = [v.mock.addNdr(key, { awb: "DLV2000001", customer: phone }), v.mock.addNdr(key, { awb: "DLV2000002", customer: phone })];
    const [ida, idb] = [(await v.start(a.awb, key)).body.conversation_id as string, (await v.start(b.awb, key)).body.conversation_id as string];
    let release = () => {};
    hold = new Promise<void>((r) => {
      release = r;
    });
    const inside = new Promise<void>((r) => {
      entered = r;
    });
    const inFlight = v.send(idb, "tomorrow evening");
    await inside; // parcel B's turn is now waiting on the model
    const stop = await v.send(ida, "STOP");
    expect(stop.body.messages?.length).toBe(1);
    hold = null;
    release();
    const r = await inFlight;
    expect(r.body.messages).toEqual([]);
  });
});

// Gate 4 review: what the due job may send once nobody has answered.
describe("Gate 4 review: reminders", () => {
  const silence = async () => {
    w.advance(61 * 60_000);
    await w.due();
  };

  it("once the desk has it, no reminder, and the desk's reason stays (row 29: nothing to a stranger)", async () => {
    const c = await begin();
    await c.say("wrong number, nobody called Kavya here");
    expect((await conv(c.id))?.needsHumanReason).toBe("wrong_person");
    const before = (await bot(c.id)).length;
    await silence();
    await silence();
    expect((await bot(c.id)).length).toBe(before);
    expect((await conv(c.id))?.needsHumanReason).toBe("wrong_person");
  });

  it("an unanswered 'should we stop messaging you?' is never repeated: the desk takes it, quietly", async () => {
    const c = await begin();
    await c.say("please don't message me"); // no model in this world: an opt-out we're unsure of is asked
    expect(await lastIds(c.id)).toContain("q.stop_messages");
    const before = (await bot(c.id)).length;
    await silence();
    expect((await bot(c.id)).length).toBe(before);
    expect((await conv(c.id))?.needsHuman).toBe(true);
  });

  it("the reminder checks the proposal again: an evening that closed meanwhile is not offered (section 9.4)", async () => {
    const c = await begin({}, "2026-12-21T10:50:10Z"); // Monday 16:20 IST
    await c.say("today evening");
    expect((await bot(c.id)).at(-1)?.text).toMatch(/21 Dec/u);
    await silence(); // 17:21 IST: past the evening's last call
    const last = (await bot(c.id)).at(-1);
    expect(last?.templateIds).toContain("remind");
    expect(last?.text).not.toMatch(/21 Dec/u);
    await c.say("yes");
    expect(c.ship().next_attempt?.date).toBe("2026-12-22");
  });

  it("a superseded conversation takes no more turns: its old link can't book beside the new one", async () => {
    const c = await begin();
    await c.say("tomorrow evening"); // a proposal is pending in the first conversation
    const next = await w.start(c.awb, c.key); // the customer had spoken, so a new start supersedes it
    expect(next.body.conversation_id).not.toBe(c.id);
    const before = (await bot(c.id)).length;
    await c.say("yes");
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(0);
    expect((await bot(c.id)).length).toBe(before);
  });
});

// docs/walkthrough.md's incident. With no model to read the "nahi" (none configured, or a timeout, or the minute's
// budget spent), the rules read "kal subah nahi, shaam ko" back as tomorrow morning, and a careless "haan" booked it.
// Now no day or slot the customer ruled out is read back: the bot asks, and what the customer says next is booked.
describe("a day or slot the customer ruled out is never read back (section 9.2, rule 3)", () => {
  async function play(x: World) {
    x.at(MONDAY_1030);
    const key = x.mock.addTenant();
    const n = x.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE", courier_remark: "Phone switched off, no answer at door" });
    const id = (await x.start(n.awb, key)).body.conversation_id as string;
    const say = (text: string) => x.send(id, text);
    const ship = () => x.mock.tenant(key).shipments.get(n.awb) as Shipment;
    const row = async () => (await x.db.select().from(conversations).where(eq(conversations.id, id)))[0];
    await say("kal subah nahi, shaam ko");
    expect((await row())?.pendingProposal).toBeNull(); // nothing read back to say yes to
    await say("haan");
    expect(ship().timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED")).toHaveLength(0);
    await say("kal shaam");
    await say("haan");
    expect(ship().timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED")).toHaveLength(1);
    expect(ship().next_attempt).toEqual({ date: "2026-12-22", slot: "evening" });
  }

  it("rules only", async () => {
    await play(w);
  });

  it("the model times out", async () => {
    const x = await world({ at: MONDAY_1030, llm: { read: async () => ({ ok: false, reason: "timeout" }) } });
    try {
      await play(x);
    } finally {
      await x.close();
    }
  });
});

// Hard-set B011 with the model out: a "no" to a read-back whose new day the rules can't settle ("wednesday" or the
// "tmrw" of the reason) re-read the rejected slot back, and "yes" booked it.
describe("a no to a read-back never gets the same read-back (section 9.5)", () => {
  it("the model times out", async () => {
    const x = await world({ at: MONDAY_1030, llm: { read: async () => ({ ok: false, reason: "timeout" }) } });
    try {
      const key = x.mock.addTenant();
      const n = x.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE", courier_remark: "Phone switched off, no answer at door" });
      const id = (await x.start(n.awb, key)).body.conversation_id as string;
      const say = (text: string) => x.send(id, text);
      const ship = () => x.mock.tenant(key).shipments.get(n.awb) as Shipment;
      const row = async () => (await x.db.select().from(conversations).where(eq(conversations.id, id)))[0];
      await say("tomorrow morning");
      expect((await row())?.pendingProposal).not.toBeNull();
      await say("actually no, make it wednesday evening, got a meeting tmrw");
      expect((await row())?.pendingProposal).toBeNull();
      await say("yes");
      expect(ship().timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED")).toHaveLength(0);
      await say("wednesday evening");
      await say("yes");
      expect(ship().next_attempt).toEqual({ date: "2026-12-23", slot: "evening" });
    } finally {
      await x.close();
    }
  });
});

// Second Gate 6 confirmation pass: the TMS may still say REATTEMPT_SCHEDULED once the day has gone. That booking is
// gone; today's still stands.
describe("a booking whose day has passed is no booking", () => {
  const WEDNESDAY_1030 = "2026-12-23T05:00:10Z";
  const allIds = async (id: string) => (await bot(id)).flatMap((m) => m.templateIds ?? []);

  it("the opener names only a booking from today on", async () => {
    w.at(WEDNESDAY_1030);
    for (const [date, named] of [["2026-12-22", false], ["2026-12-23", true]] as const) {
      const key = w.mock.addTenant();
      const n = w.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE", courier_remark: "Phone switched off, no answer at door" });
      Object.assign(w.mock.tenant(key).shipments.get(n.awb) as Shipment, { status: "REATTEMPT_SCHEDULED", next_attempt: { date, slot: "evening" } });
      const s = await w.start(n.awb, key);
      expect((await allIds(s.body.conversation_id as string)).includes("why.booked"), date).toBe(named);
    }
  });

  it("an address fix after it asks when, and doesn't confirm the old day", async () => {
    const c = await begin();
    await c.say("tomorrow evening");
    await c.say("yes");
    expect(c.ship().next_attempt).toEqual({ date: "2026-12-22", slot: "evening" });
    w.at(WEDNESDAY_1030);
    await c.say("Flat 12, Lake View Apartments, near Shiv temple, pincode 400021");
    await c.say("yes");
    expect(c.ship().address.line1).toBe("Flat 12, Lake View Apartments");
    const ids = await lastIds(c.id);
    expect(ids).toContain("q.when_deliver");
    expect(ids).not.toContain("done.reattempt");
  });
});

// Third confirmation pass: a booking made in the conversation passes too, and "when will it come?" mustn't name it.
describe("asked when, a day that has passed is no booking", () => {
  it("names the booking while it's ahead, and not once its day has gone", async () => {
    const c = await begin();
    await c.say("tomorrow evening");
    await c.say("yes");
    await c.say("when will it come?");
    expect(await lastIds(c.id)).toContain("why.booked");
    w.at("2026-12-23T05:00:10Z");
    await c.say("when will it come?");
    const ids = await lastIds(c.id);
    expect(ids).not.toContain("why.booked");
    expect(ids).toContain("info.not_booked");
  });
});
