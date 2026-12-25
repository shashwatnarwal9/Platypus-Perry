// The outreach and T33: openers for new NDRs on the live tenant, at most once per ndr_id,
// newest failure first, never on an eval tenant; and two app processes on one database.
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp, payloadShape, serveApp, tenantFor, wire } from "../../src/server/app.js";
import { handleInbound, runDue, startConversation } from "../../src/server/engine.js";
import { outreach, poll } from "../../src/server/feed.js";
import { conversations, messages, ndrs, timelineEvents } from "../../src/server/schema.js";
import { BACKGROUND, takeBudget } from "../../src/server/rate.js";
import { REAL_POSTGRES } from "../helpers/db.js";
import { CFG, type World, world } from "../helpers/world.js";

let w: World;
beforeAll(async () => {
  w = await world({ at: "2026-12-21T05:00:10Z", ndrs: 3, hooks: false }); // Monday 10:30 IST
});
afterAll(() => w.close());

// A live tenant with its own feed, read once by poll as the job does.
async function live() {
  const key = w.mock.addTenant();
  const tenant = await tenantFor(w.db, key, "live");
  await poll({ db: w.db, tms: w.engine.tms(tenant), tenantId: tenant.id, now: w.now });
  return { key, tenant };
}
const started = (tenantId: string) => w.db.select().from(conversations).where(eq(conversations.tenantId, tenantId));
const botLines = async (conversationId: string) => (await w.db.select().from(messages).where(and(eq(messages.conversationId, conversationId), eq(messages.author, "bot")))).length;
const shipmentGets = (key: string) => w.mock.requests.filter((r) => r.key === key && r.path.startsWith("/v1/shipments/")).length;

describe("outreach", () => {
  it("is not starved by the sweep: with the minute's background budget gone, the opener still goes", async () => {
    w.at("2026-12-21T06:00:10Z"); // the next minute is 50 s away, past the GET's 20 s deadline
    const { tenant } = await live();
    while (await takeBudget(w.db, tenant.keyHash, BACKGROUND, w.now())); // the sweep has had its 12 this minute
    expect(await outreach(w.engine, tenant, { mode: "all", max: 1 })).toEqual({ started: 1 });
  });

  it("a failure after the claim gives the NDR back, so a later run still opens it", async () => {
    const { tenant } = await live();
    const dropped = { ...w.engine, tms: (t: typeof tenant) => ({ ...w.engine.tms(t), shipment: async () => Promise.reject(new Error("connection dropped")) }) };
    await expect(outreach(dropped, tenant, { mode: "all", max: 1 })).rejects.toThrow("connection dropped");
    expect(await outreach(w.engine, tenant, { mode: "all", max: 10 })).toEqual({ started: 3 });
  });

  it("a claim the app was stopped on goes back after ten minutes, unless the parcel has closed since", async () => {
    const { key, tenant } = await live();
    const m = w.mock.tenant(key);
    const [lost, closed] = m.ndrs.map((n) => n.ndr_id) as [string, string];
    // Two claims with no conversation: a deploy stopped the app right after the first; the second had closed in the TMS.
    await w.db.update(ndrs).set({ contactedAt: w.now() }).where(and(eq(ndrs.tenantId, tenant.id), inArray(ndrs.ndrId, [lost, closed])));
    m.open.delete(closed);
    w.advance(9 * 60_000);
    await poll({ db: w.db, tms: w.engine.tms(tenant), tenantId: tenant.id, now: w.now });
    expect(await outreach(w.engine, tenant, { mode: "all", max: 10 })).toEqual({ started: 1 }); // the third: a claim this young may be another process at work
    w.advance(2 * 60_000);
    expect(await outreach(w.engine, tenant, { mode: "all", max: 10 })).toEqual({ started: 1 });
    const ids = (await started(tenant.id)).map((c) => c.ndrId);
    expect(ids).toContain(lost);
    expect(ids).not.toContain(closed);
    expect(shipmentGets(key)).toBe(2); // and no call spent on the closed one
    // A claim with a conversation is never taken back, however old: the feed lists its NDR until the customer answers.
    w.advance(11 * 60_000);
    await poll({ db: w.db, tms: w.engine.tms(tenant), tenantId: tenant.id, now: w.now });
    expect(await outreach(w.engine, tenant, { mode: "all", max: 10 })).toEqual({ started: 0 });
    for (const c of await started(tenant.id)) expect(await botLines(c.id)).toBe(1);
  });

  it("one opener per new NDR, newest failure first, and never a second", async () => {
    const { key, tenant } = await live();
    const feed = w.mock.tenant(key).ndrs; // attempted 3, 2 and 1 minutes ago
    expect(await outreach(w.engine, tenant, { mode: "fresh", max: 2 })).toEqual({ started: 2 });
    expect((await started(tenant.id)).map((c) => c.ndrId).sort()).toEqual([feed[1]?.ndr_id, feed[2]?.ndr_id].sort());
    expect(await outreach(w.engine, tenant, { mode: "fresh", max: 2 })).toEqual({ started: 1 });
    expect(await outreach(w.engine, tenant, { mode: "fresh", max: 2 })).toEqual({ started: 0 });
    const convs = await started(tenant.id);
    expect(convs).toHaveLength(3);
    for (const c of convs) {
      expect(c.source).toBe("live");
      expect(await botLines(c.id)).toBe(1);
    }
    expect(shipmentGets(key)).toBe(3); // one GET per opener: the feed already holds the NDR
  });

  it("fresh skips failures older than 24 hours, all takes them, off takes none", async () => {
    const { key, tenant } = await live();
    w.mock.addNdr(key, { attempted_at: "2026-12-19T05:00:00Z" });
    await poll({ db: w.db, tms: w.engine.tms(tenant), tenantId: tenant.id, now: w.now });
    expect(await outreach(w.engine, tenant, { mode: "off", max: 10 })).toEqual({ started: 0 });
    expect(await outreach(w.engine, tenant, { mode: "fresh", max: 10 })).toEqual({ started: 3 });
    expect(await outreach(w.engine, tenant, { mode: "all", max: 10 })).toEqual({ started: 1 });
  });

  it("never on an eval tenant, and no TMS call for it", async () => {
    const key = w.mock.addTenant();
    const tenant = await tenantFor(w.db, key, "eval");
    await poll({ db: w.db, tms: w.engine.tms(tenant), tenantId: tenant.id, now: w.now }); // as if its feed were stored
    const before = w.mock.requests.length;
    expect(await outreach(w.engine, tenant, { mode: "all", max: 10 })).toEqual({ started: 0 });
    expect(w.mock.requests.length).toBe(before);
  });

  it("an NDR whose shipment is already booked or returned gets no opener", async () => {
    const { key, tenant } = await live();
    const n = w.mock.tenant(key).ndrs[2];
    const s = w.mock.tenant(key).shipments.get(n?.awb as string);
    if (s) s.status = "REATTEMPT_SCHEDULED";
    expect(await outreach(w.engine, tenant, { mode: "fresh", max: 10 })).toEqual({ started: 2 });
    expect((await started(tenant.id)).map((c) => c.ndrId)).not.toContain(n?.ndr_id);
  });

  it("a conversation already started for an NDR (the demo page) is not started again", async () => {
    const { key, tenant } = await live();
    const n = w.mock.tenant(key).ndrs[2];
    const { startConversation } = await import("../../src/server/engine.js");
    expect((await startConversation(w.engine, tenant, n?.awb as string, "demo")).ok).toBe(true);
    expect(await outreach(w.engine, tenant, { mode: "fresh", max: 10 })).toEqual({ started: 2 });
    expect(await started(tenant.id)).toHaveLength(3);
  });

  it("a TMS that can't be reached leaves the NDR for the next run", async () => {
    const { tenant } = await live();
    w.mock.fail.reads = 1000;
    expect(await outreach(w.engine, tenant, { mode: "fresh", max: 1 })).toEqual({ started: 0 });
    w.mock.fail.reads = 0;
    expect(await outreach(w.engine, tenant, { mode: "fresh", max: 10 })).toEqual({ started: 3 });
  });
});

describe(`T33 two app processes on one database${REAL_POSTGRES ? "" : " (PGlite: serialised, run with TEST_DATABASE_URL for real locks)"}`, () => {
  it("one opener per NDR, one reminder each, one write per decision", async () => {
    const { key, tenant } = await live();
    const other = wire({ db: w.second(), tmsUrl: w.mock.url, llm: null, cfg: CFG, owner: "second", now: w.now, sleep: async (ms) => w.advance(ms) });
    const [a, b] = await Promise.all([outreach(w.engine, tenant, { mode: "all", max: 10 }), outreach(other, tenant, { mode: "all", max: 10 })]);
    expect((a?.started ?? 0) + (b?.started ?? 0)).toBe(3);
    const convs = await started(tenant.id);
    expect(convs).toHaveLength(3);
    for (const c of convs) expect(await botLines(c.id)).toBe(1);

    w.advance(61 * 60_000);
    await Promise.all([runDue(w.engine), runDue(other)]);
    const reminders = await w.db.select().from(timelineEvents).where(and(eq(timelineEvents.tenantId, tenant.id), eq(timelineEvents.kind, "reminder")));
    expect(reminders.map((r) => r.conversationId).sort()).toEqual(convs.map((c) => c.id).sort()); // one each, not 2 + 1 + 0

    const id = convs[0]?.id as string;
    await handleInbound(w.engine, id, "tomorrow evening");
    await Promise.all([handleInbound(w.engine, id, "yes"), handleInbound(other, id, "yes")]);
    const awb = convs[0]?.awb as string;
    expect(w.mock.tenant(key).shipments.get(awb)?.timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED")).toHaveLength(1);
  });
});

// Row 33 for a live customer. A world of its own: the clock moves.
describe("the reminder offers a slot, so a yes is enough", () => {
  let x: World;
  beforeAll(async () => {
    x = await world({ at: "2026-12-19T05:00:10Z" }); // Saturday 10:30 IST
  });
  afterAll(() => x.close());
  const customer = { name: "Asha Verma", phone: "9000012345", preferred_language: "en" };
  // A live customer an hour after the opener, with nothing said.
  const reminded = async (over: Record<string, unknown> = {}) => {
    const n = x.mock.addNdr(x.liveKey, { customer, ...over });
    const s = await startConversation(x.engine, x.live, n.awb, "live");
    if (!s.ok) throw new Error("start failed");
    x.advance(60 * 60_000);
    await x.due();
    const bot = async () => (await x.db.select().from(messages).where(and(eq(messages.conversationId, s.conversationId), eq(messages.author, "bot"))).orderBy(messages.seq)).at(-1);
    const conv = async () => (await x.db.select().from(conversations).where(eq(conversations.id, s.conversationId)))[0];
    const booked = () => x.mock.tenant(x.liveKey).shipments.get(n.awb)?.timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED").length;
    return { n, say: (text: string) => handleInbound(x.engine, s.conversationId, text), bot, conv, booked, ship: () => x.mock.tenant(x.liveKey).shipments.get(n.awb) };
  };

  it("never a Sunday", async () => {
    const c = await reminded();
    expect((await c.bot())?.text).toContain("Mon, 21 Dec, in the evening");
  });

  it("'which day and time?' becomes tomorrow evening, and one yes books it", async () => {
    x.at("2026-12-21T05:00:10Z"); // Monday 10:30 IST
    const c = await reminded();
    expect(await c.bot()).toMatchObject({
      text: `A reminder about your ${c.n.brand} parcel. Can we come on Tue, 22 Dec, in the evening? Reply yes, or send a better day and time.`,
      templateIds: ["remind", "q.offer"],
    });
    expect(c.booked()).toBe(0); // an offer, not a booking: silence is never a yes
    await c.say("yes");
    expect(c.booked()).toBe(1);
    expect(c.ship()?.next_attempt).toEqual({ date: "2026-12-22", slot: "evening" });
    expect((await c.conv())?.phase).toBe("resolved");
  });

  it("any other answer is read as an answer to any read-back: a better slot is read back first, a no books nothing", async () => {
    const better = await reminded();
    await better.say("tomorrow morning");
    expect((await better.bot())?.templateIds).toContain("rb.reattempt");
    expect(better.booked()).toBe(0);
    await better.say("yes");
    expect(better.ship()?.next_attempt).toEqual({ date: "2026-12-22", slot: "morning" });
    const same = await reminded();
    await same.say("tomorrow evening"); // the very slot offered, said back: a yes, as to any read-back
    expect(same.booked()).toBe(1);
    const no = await reminded();
    await no.say("no");
    expect((await no.bot())?.templateIds).toEqual(["q.what_change"]);
    await no.say("yes");
    expect(no.booked()).toBe(0);
  });

  it("a question about anything but the day is repeated as it was", async () => {
    expect((await (await reminded({ reason_code: "ADDRESS_ISSUE" })).bot())?.templateIds).toEqual(["remind", "q.address"]);
    expect((await (await reminded({ reason_code: "CUSTOMER_REFUSED" })).bot())?.templateIds).toEqual(["remind", "q.deliver_or_return"]);
  });

  it("never on an evaluator's tenant: the hooks return the reminder only with the next reply, so that yes hasn't seen it", async () => {
    const key = x.mock.addTenant();
    const n = x.mock.addNdr(key, { customer });
    const id = (await x.start(n.awb, key)).body.conversation_id as string;
    x.advance(60 * 60_000);
    await x.due();
    const [conv] = await x.db.select().from(conversations).where(eq(conversations.id, id));
    expect(conv).toMatchObject({ reminderSentAt: x.now(), pendingProposal: null, phase: "awaiting_customer" });
    const r = await x.send(id, "yes");
    expect(r.body.messages?.[0]?.text).toContain("Which day and time suits you?");
    expect(x.mock.tenant(key).shipments.get(n.awb)?.timeline.some((e) => e.event === "REATTEMPT_SCHEDULED")).toBe(false);
  });
});

describe("webhook doorbell (never trust its body)", () => {
  const SECRET = "doorbell-test-secret-0123456789";
  const ring = (app: ReturnType<typeof createApp>["app"], path: string, body: string) => app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body });

  it("rings only with the secret path segment, whatever the body", async () => {
    let rung = 0;
    const { app } = createApp({ engine: w.engine, hooks: false, ready: () => true, commit: "t", startedAt: new Date(), webhookSecret: SECRET, doorbell: () => rung++ });
    expect((await ring(app, "/api/tms/webhook/wrong-secret", "{}")).status).toBe(404);
    expect((await ring(app, `/api/tms/webhook/${SECRET}x`, "{}")).status).toBe(404);
    expect(rung).toBe(0);
    expect((await ring(app, `/api/tms/webhook/${SECRET}`, JSON.stringify({ event: "ndr.created", data: { ndr_id: "NDR1" } }))).status).toBe(200);
    expect((await ring(app, `/api/tms/webhook/${SECRET}`, "not json")).status).toBe(200);
    expect(rung).toBe(2);
    const off = createApp({ engine: w.engine, hooks: false, ready: () => true, commit: "t", startedAt: new Date(), doorbell: () => rung++ });
    expect((await ring(off.app, "/api/tms/webhook/anything", "{}")).status).toBe(404); // no WEBHOOK_SECRET: no doorbell
    expect(rung).toBe(2);
  });

  it("keeps the payload's shape for docs/tms-contract.md, never a name or a phone", () => {
    const shape = payloadShape({ event: "ndr.created", data: { ndr_id: "NDR1", awb: "DLV1", attempt_no: 2, customer: { name: "Ravi Das", phone: "9000015838" }, items: [{ sku: "S1" }], cod: 649 } });
    expect(shape).toEqual({ event: "ndr.created", data: { ndr_id: "NDR1", awb: "DLV1", attempt_no: 2, customer: { name: "string", phone: "string" }, items: [{ sku: "string" }], cod: "number" } });
    expect(JSON.stringify(shape)).not.toMatch(/Ravi|9000015838|649/u);
  });

  it("a ring runs the job now, and at most once in 20 s however often it rings", async () => {
    let runs = 0;
    const running = serveApp({ app: w.app, drain: w.drain }, 0, w.db, [{ name: "poll", everyMs: 3_600_000, run: async () => void runs++ }], "doorbell");
    expect(running.kick("poll")).toBe(true);
    expect(running.kick("poll")).toBe(false);
    expect(running.kick("no-such-job")).toBe(false);
    await running.shutdown();
    expect(runs).toBe(1);
  });
});
