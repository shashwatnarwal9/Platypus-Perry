// The console API, which nobody signs in to: the desk's session, what the desk may see,
// the queue, takeover and hand-back, the desk's actions through the same write path, reveal and the audit log, test parcels,
// and the live feed. T29 is here too.
import { and, eq, sql } from "drizzle-orm";
import { generateSignedCookie } from "hono/cookie";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Reading } from "../../src/core/parse.js";
import { type ConversationView, type LiveView, trackerSteps, whyPanels } from "../../src/core/view.js";
import { chatToken } from "../../src/server/crypto.js";
import { handleInbound, startConversation, takeOver } from "../../src/server/engine.js";
import { outreach, poll } from "../../src/server/feed.js";
import type { LlmReader } from "../../src/server/llm.js";
import { auditLog, conversations, llmCalls, messages, timelineEvents, tmsOperations } from "../../src/server/schema.js";
import { SESSION_SECRET, type World, world } from "../helpers/world.js";

let w: World;
beforeAll(async () => {
  w = await world({ at: "2026-12-21T05:00:10Z" }); // Monday 10:30 IST
});
afterAll(() => w.close());

const MIN = 60_000;
const feed = (x: World = w) => ({ db: x.db, tms: x.engine.tms(x.live), tenantId: x.live.id, now: x.now });
// A live NDR in the feed (the poll stored it), with or without a conversation.
async function live(over: Record<string, unknown> = {}, x: World = w) {
  const n = x.mock.addNdr(x.liveKey, over);
  await poll(feed(x));
  return n;
}
async function liveConv(over: Record<string, unknown> = {}, x: World = w) {
  const n = await live(over, x);
  const s = await startConversation(x.engine, x.live, n.awb, "live");
  if (!s.ok) throw new Error("start failed");
  return { n, id: s.conversationId };
}
const row = async (id: string, x: World = w) => (await x.db.select().from(conversations).where(eq(conversations.id, id)))[0];
const ago = (min: number) => new Date(w.now().getTime() - min * MIN).toISOString();
const ids = (body: { rows: { id: string | null; awb: string }[] }) => body.rows.map((r) => r.id);

describe("access: nobody signs in", () => {
  it("a visitor works as a desk of their own: the first call makes the session and its name", async () => {
    const first = await w.app.request("/api/console/me");
    expect(first.status).toBe(200);
    const me = await first.json();
    expect(me).toEqual({ email: expect.stringMatching(/^Desk [0-9A-F]{4}$/u), llm: "degraded" }); // this world has no model
    const cookie = (first.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    expect(cookie).toMatch(/^ndr_session=/u);
    const again = await w.app.request("/api/console/me", { headers: { cookie } });
    expect([(await again.json()).email, again.headers.get("set-cookie")]).toEqual([me.email, null]); // the same desk next time
    expect((await w.app.request("/api/console/queue")).status).toBe(200);
  });

  it("the sign-in is gone: no password, no sign-out, no demo access", async () => {
    for (const path of ["/api/auth/signin", "/api/auth/signout", "/api/auth/demo"]) {
      const r = await w.app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "lead@example.com", password: "ops-test-password" }) });
      expect(r.status, path).toBe(404);
    }
  });

  it("an ops sign-in from before 24 Dec is no session now: it gets a desk name, never the email", async () => {
    const old = (await generateSignedCookie("ndr_session", JSON.stringify({ email: "lead@example.com", open: false, exp: Date.now() + 3_600_000 }), SESSION_SECRET)).split(";")[0] ?? "";
    const r = await w.app.request("/api/console/me", { headers: { cookie: old } });
    expect((await r.json()).email).toMatch(/^Desk [0-9A-F]{4}$/u);
  });

  it("a cookie that was changed is no session: it gets a new desk", async () => {
    const s = await w.desk();
    const [name, value = ""] = s.cookie.split("=");
    const forged = `${name}=${encodeURIComponent(decodeURIComponent(value).replace('"exp":', '"exp":9'))}`;
    expect(forged).not.toBe(s.cookie);
    expect((await w.app.request("/api/console/me", { headers: { cookie: forged } })).headers.get("set-cookie")).toMatch(/^ndr_session=/u);
  });

  it("a form posted from another site is refused (CSRF)", async () => {
    const desk = await w.desk();
    const form = await w.app.request("/api/console/try", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://evil.example", cookie: desk.cookie }, body: "reason=CUSTOMER_NOT_REACHABLE" });
    expect(form.status).toBe(403);
  });

  it("SESSION_SECRET left blank, as .env.example has it, still gives each visitor a desk", async () => {
    const x = await world({ at: "2026-12-21T05:00:10Z", sessionSecret: "" });
    try {
      const s = await x.desk();
      expect((await s.get("/api/console/me")).body.email).toBe(s.email);
    } finally {
      await x.close();
    }
  });
});

describe("what the desk sees", () => {
  it("live, test-parcel and simulated conversations; never eval, even when asked: the evaluators' tests run there", async () => {
    const liveC = await liveConv();
    const evalKey = w.mock.addTenant();
    const evalN = w.mock.addNdr(evalKey);
    const evalId = (await w.start(evalN.awb, evalKey)).body.conversation_id as string;
    const desk = await w.desk();
    const tried = await desk.post("/api/console/try", { reason: "CUSTOMER_NOT_REACHABLE", language: "en" });
    expect(tried.status).toBe(200);
    const demoId = tried.body.id as string;

    const seen = ids((await desk.get("/api/console/queue")).body);
    expect(seen).toContain(demoId);
    expect(seen).toContain(liveC.id);
    expect(seen).not.toContain(evalId);
    expect((await desk.get(`/api/console/conversations/${liveC.id}`)).status).toBe(200);
    expect(ids((await desk.get("/api/console/queue?source=eval")).body)).not.toContain(evalId);
    for (const path of [`/api/console/conversations/${evalId}`, `/api/console/conversations/${evalId}/takeover`, `/api/console/conversations/${evalId}/reveal`]) {
      expect((path.endsWith(evalId) ? await desk.get(path) : await desk.post(path)).status, path).toBe(404);
    }
  });

  it("an email from an old ops sign-in never shows: it reads Ops, as holder, in the timeline and feed, and in a refusal", async () => {
    const c = await liveConv();
    expect((await takeOver(w.engine, c.id, "lead@example.com")).ok).toBe(true); // held since before 24 Dec
    const desk = await w.desk();
    const v = (await desk.get(`/api/console/conversations/${c.id}`)).body as ConversationView;
    expect(v.controlBy).toBe("Ops");
    expect(v.timeline.find((e) => e.kind === "takeover")?.detail.by).toBe("Ops");
    const refused = await desk.post(`/api/console/conversations/${c.id}/takeover`);
    expect([refused.status, refused.body.error?.message]).toEqual([409, "Ops holds this conversation."]);
    for (const path of ["/api/console/queue", "/api/console/live", `/api/console/conversations/${c.id}`]) {
      expect(JSON.stringify((await desk.get(path)).body), path).not.toContain("lead@example.com");
    }
    // Whoever held it is gone, so any desk can give it back to the bot.
    expect((await desk.post(`/api/console/conversations/${c.id}/handback`)).status).toBe(200);
  });
});

describe("queue", () => {
  it("order: needs a person, then second attempts, then higher COD, then oldest", async () => {
    const brand = "Order Test Co";
    const a = await live({ brand, attempt_no: 1, cod_amount: 100, attempted_at: ago(180) });
    const b = await live({ brand, attempt_no: 1, cod_amount: 900, attempted_at: ago(60) });
    const c = await live({ brand, attempt_no: 2, cod_amount: 50, attempted_at: ago(60) });
    const d = await liveConv({ brand, attempt_no: 1, cod_amount: 10, attempted_at: ago(20) });
    await w.db.update(conversations).set({ needsHuman: true, needsHumanReason: "asked_for_human" }).where(eq(conversations.id, d.id));
    const ops = await w.desk();
    const q = await ops.get(`/api/console/queue?brand=${encodeURIComponent(brand)}`);
    expect(q.body.rows.map((r: { awb: string }) => r.awb)).toEqual([d.n.awb, c.awb, b.awb, a.awb]);
    expect(q.body.rows[0]).toMatchObject({ phase: "needs_person", brand, id: d.id });
    expect(q.body.rows[3]).toMatchObject({ phase: "new", id: null, cod: 100, attempt: 1 });
  });

  it("of those who need a person: the one who pressed 3, then those who answered, then the silent, second attempts first", async () => {
    const brand = "Desk Order Co";
    const person = async (reason: string, over: Record<string, unknown>) => {
      const c = await liveConv({ brand, attempted_at: ago(60), ...over });
      await w.db.update(conversations).set({ needsHuman: true, needsHumanReason: reason }).where(eq(conversations.id, c.id));
      return c.n.awb;
    };
    const silentFirst = await person("no_reply", { attempt_no: 1, cod_amount: 1600 });
    const silentSecond = await person("call_no_answer", { attempt_no: 2, cod_amount: 200 });
    const noKey = await person("call_no_key", { attempt_no: 2, cod_amount: 100 });
    const asked = await person("asked_for_human", { attempt_no: 1, cod_amount: 300 });
    const stuck = await person("call_booking_failed", { attempt_no: 2, cod_amount: 50 });
    const pressed3 = await person("asked_for_the_desk_by_phone", { attempt_no: 1, cod_amount: 10 });
    const ops = await w.desk();
    const rows = (await ops.get(`/api/console/queue?brand=${encodeURIComponent(brand)}`)).body.rows as { awb: string }[];
    expect(rows.map((r) => r.awb)).toEqual([pressed3, stuck, asked, silentSecond, noKey, silentFirst]);
  });

  it("marks rows not contacted within 30 min and rows unresolved after 2 h", async () => {
    const brand = "Flag Test Co";
    const late = await live({ brand, attempted_at: ago(45) });
    const fresh = await live({ brand, attempted_at: ago(10) });
    const open = await liveConv({ brand, attempted_at: ago(180) });
    const booked = await liveConv({ brand, attempted_at: ago(180) });
    await handleInbound(w.engine, booked.id, "tomorrow evening");
    await handleInbound(w.engine, booked.id, "yes");
    const ops = await w.desk();
    const rows = (await ops.get(`/api/console/queue?brand=${encodeURIComponent(brand)}`)).body.rows as { awb: string; flags: { late30: boolean; open2h: boolean }; phase: string }[];
    const by = (awb: string) => rows.find((r) => r.awb === awb);
    expect(by(late.awb)?.flags).toEqual({ late30: true, open2h: false });
    expect(by(fresh.awb)?.flags).toEqual({ late30: false, open2h: false });
    expect(by(open.n.awb)?.flags).toEqual({ late30: false, open2h: true });
    expect(by(booked.n.awb)).toMatchObject({ phase: "booked", flags: { late30: false, open2h: false } });
  });

  it("filters by phase, reason, language and AWB; ids= gives just those rows", async () => {
    const one = await liveConv({ reason_code: "COD_NOT_READY", customer: { name: "Filter One", phone: "9000011111", preferred_language: "ta" } });
    const two = await liveConv({ reason_code: "ADDRESS_ISSUE" });
    const ops = await w.desk();
    const byAwb = (await ops.get(`/api/console/queue?q=${one.n.awb.slice(-6).toLowerCase()}`)).body.rows;
    expect(byAwb.map((r: { awb: string }) => r.awb)).toEqual([one.n.awb]);
    const cod = (await ops.get("/api/console/queue?reason=COD_NOT_READY")).body.rows as { reason: string }[];
    expect(cod.length).toBeGreaterThan(0);
    expect(cod.every((r) => r.reason === "COD_NOT_READY")).toBe(true);
    const ta = (await ops.get("/api/console/queue?lang=ta")).body.rows as { lang: string; awb: string }[];
    expect(ta.every((r) => r.lang === "ta")).toBe(true);
    expect(ta.map((r) => r.awb)).toContain(one.n.awb);
    const waiting = (await ops.get("/api/console/queue?phase=waiting")).body.rows as { phase: string }[];
    expect(waiting.every((r) => r.phase === "waiting")).toBe(true);
    const just = (await ops.get(`/api/console/queue?ids=${one.id},${two.id}`)).body.rows as { id: string }[];
    expect(just.map((r) => r.id).sort()).toEqual([one.id, two.id].sort());
  });

  it("a second failed delivery for the same AWB: one row, the new one; the old NDR doesn't come back as new", async () => {
    const brand = "Second Attempt Co";
    const first = await liveConv({ brand });
    await handleInbound(w.engine, first.id, "tomorrow evening");
    const again = await live({ brand, awb: first.n.awb, attempt_no: 2 });
    const shipment = w.mock.tenant(w.liveKey).shipments.get(first.n.awb);
    const s = await startConversation(w.engine, w.live, first.n.awb, "live", { item: again, shipment } as never); // as outreach does
    if (!s.ok) throw new Error("start failed");
    const ops = await w.desk();
    const rows = (await ops.get(`/api/console/queue?brand=${encodeURIComponent(brand)}`)).body.rows as { ndrId: string; id: string | null }[];
    expect(rows.map((r) => [r.ndrId, r.id])).toEqual([[again.ndr_id, s.conversationId]]);
  });
});

describe("takeover", () => {
  it("take over bumps control_version; a second desk gets 409 and can't type; any desk can hand back", async () => {
    const c = await liveConv();
    const a = await w.desk();
    const b = await w.desk();
    expect((await a.post(`/api/console/conversations/${c.id}/takeover`)).status).toBe(200);
    expect(await row(c.id)).toMatchObject({ control: "human", controlVersion: 1, controlBy: a.email });
    const taken = await b.post(`/api/console/conversations/${c.id}/takeover`);
    expect([taken.status, taken.body.error.message]).toEqual([409, `${a.email} holds this conversation.`]);
    expect((await b.post(`/api/console/conversations/${c.id}/messages`, { text: "Hello" })).status).toBe(409); // only the holder types
    // With no sign-in a holder who closes the browser never comes back for it, so the hold mustn't be theirs alone.
    expect((await b.post(`/api/console/conversations/${c.id}/handback`)).status).toBe(200);
    expect(await row(c.id)).toMatchObject({ control: "bot", controlVersion: 2, controlBy: null });
    expect((await a.post(`/api/console/conversations/${c.id}/handback`)).status).toBe(409); // the bot has it now
    const audit = await w.db.select().from(auditLog).where(eq(auditLog.conversationId, c.id));
    expect(audit.map((x) => [x.action, x.actor])).toEqual([
      ["takeover", a.email],
      ["handback", b.email],
    ]);
  });
});

// The bot picks up where the desk left off. A world of its own: these move the clock.
describe("after a takeover", () => {
  let x: World;
  beforeAll(async () => {
    x = await world({ at: "2026-12-21T05:00:10Z" }); // Monday 10:30 IST
  });
  afterAll(() => x.close());
  const thread = async (id: string) => x.db.select().from(messages).where(eq(messages.conversationId, id)).orderBy(messages.seq);
  const writes = async (id: string) => x.db.select().from(tmsOperations).where(eq(tmsOperations.conversationId, id));
  const take = async (id: string) => {
    const desk = await x.desk();
    const act = (what: string, body?: unknown) => desk.post(`/api/console/conversations/${id}/${what}`, body);
    expect((await act("takeover")).status).toBe(200);
    return { ...desk, act };
  };

  it("a hand-back starts the silence clock again: one reminder an hour later, the desk an hour after that", async () => {
    const c = await liveConv({}, x);
    await handleInbound(x.engine, c.id, "talk to a person"); // the desk is called for, so the bot's clock stops
    expect(await row(c.id, x)).toMatchObject({ needsHuman: true, needsHumanReason: "asked_for_human", nextActionAt: null });
    const desk = await take(c.id);
    expect((await desk.act("messages", { text: "Hello, how can I help?" })).status).toBe(200);
    expect((await desk.act("handback")).status).toBe(200);
    x.advance(60 * MIN);
    await x.due();
    expect(await row(c.id, x)).toMatchObject({ reminderSentAt: x.now(), needsHuman: false });
    x.advance(60 * MIN);
    await x.due();
    expect(await row(c.id, x)).toMatchObject({ needsHuman: true, needsHumanReason: "no_reply" });
  });

  it("what the customer wrote while the desk had the chat is answered after the hand-back", async () => {
    const c = await liveConv({}, x);
    const desk = await take(c.id);
    await handleInbound(x.engine, c.id, "tomorrow evening"); // read for the desk, not answered
    expect((await thread(c.id)).at(-1)?.author).toBe("customer");
    await desk.act("handback");
    await x.due();
    expect((await thread(c.id)).at(-1)).toMatchObject({ author: "bot", templateIds: expect.arrayContaining(["rb.reattempt"]) });
    expect((await row(c.id, x))?.pendingProposal).toMatchObject({ ops: [{ op: "reattempt", body: { date: "2026-12-22", slot: "evening" } }] });
    expect(await writes(c.id)).toEqual([]); // read back, not booked
  });

  it("a takeover left idle for 5 minutes goes back to the bot, which answers the customer", async () => {
    const c = await liveConv({}, x);
    const desk = await take(c.id);
    x.advance(4 * MIN);
    await handleInbound(x.engine, c.id, "tomorrow evening"); // the desk gets five minutes from here to answer
    x.advance(4 * MIN);
    await x.due();
    expect(await row(c.id, x)).toMatchObject({ control: "human", controlBy: desk.email });
    x.advance(MIN);
    await x.due();
    expect(await row(c.id, x)).toMatchObject({ control: "bot", controlBy: null, controlVersion: 2 });
    expect((await thread(c.id)).at(-1)).toMatchObject({ author: "bot", templateIds: expect.arrayContaining(["rb.reattempt"]) });
    // The desk's time ends in the audit log, which the metrics read, and the timeline says why.
    const audit = await x.db.select().from(auditLog).where(eq(auditLog.conversationId, c.id)).orderBy(auditLog.id);
    expect(audit.map((a) => [a.action, a.actor, a.detail])).toEqual([
      ["takeover", desk.email, {}],
      ["handback", "Bot", { idle: true }],
    ]);
    const [back] = await x.db.select().from(timelineEvents).where(and(eq(timelineEvents.conversationId, c.id), eq(timelineEvents.kind, "handback")));
    expect(back?.detail).toEqual({ by: "Bot", idle: true });
    // The holder's next click is refused as any other desk's would be, and one click takes it back.
    expect((await desk.act("messages", { text: "Hello" })).body.error).toMatchObject({ code: "NOT_HOLDER", message: "Take over first." });
    expect((await desk.act("takeover")).status).toBe(200);
  });

  it("a desk at work keeps it: a message, or a look at the phone number before calling, starts the five minutes again", async () => {
    const c = await liveConv({}, x);
    const desk = await take(c.id);
    for (const act of [() => desk.act("messages", { text: "One moment, please." }), () => desk.act("reveal")]) {
      x.advance(4 * MIN);
      expect((await act()).status).toBe(200);
      x.advance(4 * MIN);
      await x.due();
      expect(await row(c.id, x)).toMatchObject({ control: "human", controlBy: desk.email });
    }
    x.advance(MIN);
    await x.due();
    expect(await row(c.id, x)).toMatchObject({ control: "bot" });
  });

  it("one that needs a person still does after an idle takeover: back in the queue, and no reminder", async () => {
    const c = await liveConv({}, x);
    await handleInbound(x.engine, c.id, "talk to a person");
    await take(c.id);
    x.advance(5 * MIN);
    await x.due();
    expect(await row(c.id, x)).toMatchObject({ control: "bot", needsHuman: true, needsHumanReason: "asked_for_human", nextActionAt: null });
    x.advance(120 * MIN);
    await x.due();
    expect(await row(c.id, x)).toMatchObject({ reminderSentAt: null, needsHumanReason: "asked_for_human" });
  });

  it("a yes to the desk's own question never books what the bot had read back before", async () => {
    const c = await liveConv({}, x);
    await handleInbound(x.engine, c.id, "tomorrow evening"); // read back, waiting for a yes
    expect((await row(c.id, x))?.pendingProposal).toBeTruthy();
    const desk = await take(c.id);
    await desk.act("messages", { text: "Is this still the right number for you?" });
    await desk.act("handback");
    await handleInbound(x.engine, c.id, "yes");
    expect(await writes(c.id)).toEqual([]);
  });

  it("when a reminder falls due, a message whose own turn is still coming is left to it; one no turn ever read is answered", async () => {
    const c = await liveConv({}, x);
    x.advance(60 * MIN);
    await x.db.insert(messages).values({ conversationId: c.id, seq: 2, author: "customer", text: "tomorrow evening", at: x.now() });
    await x.due();
    expect((await thread(c.id)).length).toBe(2); // no reminder, and no second reading of it
    x.advance(2 * MIN); // longer than any turn can take
    await x.due();
    const after = await thread(c.id);
    expect(after.map((m) => m.author)).toEqual(["bot", "customer", "bot"]);
    expect(after[1]?.understood).toMatchObject({ intents: expect.any(Array) });
    expect(after[2]?.templateIds).toContain("rb.reattempt");
    expect((await row(c.id, x))?.reminderSentAt).toBeNull();
  });
});

// The queue's word for a parcel follows what happened to it: booked is booked, whoever was called for before.
describe("booked after the desk was called for", () => {
  let x: World;
  beforeAll(async () => {
    x = await world({ at: "2026-12-21T05:00:10Z" }); // Monday 10:30 IST
  });
  afterAll(() => x.close());
  const queued = async (awb: string) => (await (await x.desk()).get(`/api/console/queue?q=${awb}`)).body.rows[0];

  it("a silent customer who comes back leaves the desk's list; silent again, they return to it", async () => {
    const c = await liveConv({}, x);
    for (let i = 0; i < 2; i++) {
      x.advance(60 * MIN); // the reminder, then the desk
      await x.due();
    }
    expect(await queued(c.n.awb)).toMatchObject({ phase: "needs_person", needsHumanReason: "no_reply" });
    await handleInbound(x.engine, c.id, "tomorrow morning"); // not the slot the reminder offered: that would be a yes
    expect(await row(c.id, x)).toMatchObject({ phase: "confirming", needsHuman: false, needsHumanReason: null });
    x.advance(60 * MIN);
    await x.due();
    expect(await row(c.id, x)).toMatchObject({ needsHuman: true, needsHumanReason: "no_reply" });
    await handleInbound(x.engine, c.id, "yes");
    expect(await queued(c.n.awb)).toMatchObject({ phase: "booked", needsHumanReason: null });
  });

  it("one who asked for a person still gets one, even after booking with the bot", async () => {
    const c = await liveConv({}, x);
    for (const text of ["talk to a person", "tomorrow evening", "yes"]) await handleInbound(x.engine, c.id, text);
    expect(await row(c.id, x)).toMatchObject({ phase: "resolved", needsHuman: true, needsHumanReason: "asked_for_human" });
  });

  it("a slot the desk booked needs nobody else, even when the desk never handed it back", async () => {
    const c = await liveConv({}, x);
    await handleInbound(x.engine, c.id, "talk to a person");
    const desk = await x.desk();
    await desk.post(`/api/console/conversations/${c.id}/takeover`);
    expect((await desk.post(`/api/console/conversations/${c.id}/actions`, { action: "book", date: "2026-12-22", slot: "evening" })).status).toBe(200);
    x.advance(5 * MIN);
    await x.due(); // nobody at the desk: back to the bot
    expect(await queued(c.n.awb)).toMatchObject({ phase: "booked", controlBy: null });
  });
});

describe("T29: takeover during a bot turn", () => {
  it("no bot reply and no write", async () => {
    let entered!: () => void;
    let release!: () => void;
    const inside = new Promise<void>((r) => (entered = r));
    const gate = new Promise<void>((r) => (release = r));
    const yes: Reading = { language: "en", intents: ["confirm"], day: { kind: "none" }, slot: "none", address: { line1: null, landmark: null }, info_question: null, gloss_en: "Yes, go ahead.", confidence: 0.95 };
    const llm: LlmReader = {
      read: async () => {
        entered();
        await gate;
        return { ok: true, model: "gated", reading: yes } as Awaited<ReturnType<LlmReader["read"]>>;
      },
    };
    const x = await world({ at: "2026-12-21T05:00:10Z", llm });
    try {
      const c = await liveConv({}, x);
      await handleInbound(x.engine, c.id, "tomorrow evening"); // the rules read it; the bot reads it back
      expect((await x.db.select().from(conversations).where(eq(conversations.id, c.id)))[0]?.pendingProposal).toBeTruthy();
      const turn = handleInbound(x.engine, c.id, "yes yes okie dokie"); // the rules can't finish it: the model reads it
      await inside;
      const desk = await x.desk();
      expect((await desk.post(`/api/console/conversations/${c.id}/takeover`)).status).toBe(200);
      release();
      expect((await turn).ok).toBe(true);
      const thread = await x.db.select().from(messages).where(eq(messages.conversationId, c.id)).orderBy(messages.seq);
      expect(thread.at(-1)).toMatchObject({ author: "customer", text: "yes yes okie dokie" });
      expect(thread.at(-1)?.understood).toMatchObject({ gloss_en: "Yes, go ahead." }); // the desk still gets the English line
      expect(await x.db.select().from(tmsOperations).where(eq(tmsOperations.conversationId, c.id))).toEqual([]);
      expect(x.mock.tenant(x.liveKey).shipments.get(c.n.awb)?.timeline.some((e) => e.event === "REATTEMPT_SCHEDULED")).toBe(false);
    } finally {
      release();
      await x.close();
    }
  });
});

describe("T29: control that changes while a turn runs", () => {
  // A gate: the code under test stops at it until the test opens it.
  const held = () => {
    let entered!: () => void;
    let release!: () => void;
    const inside = new Promise<void>((r) => (entered = r));
    const gate = new Promise<void>((r) => (release = r));
    const wait = async () => {
      entered();
      await gate;
    };
    return { inside, release, wait };
  };

  it("the desk takes over while the write is at the TMS: the write lands, the bot sends no reply", async () => {
    const x = await world({ at: "2026-12-21T05:00:10Z" });
    const h = held();
    try {
      const c = await liveConv({}, x);
      await handleInbound(x.engine, c.id, "tomorrow evening"); // read back: a proposal
      x.mock.beforeWrite = h.wait;
      const turn = handleInbound(x.engine, c.id, "yes"); // a bare yes: the rules read it, decide() passes, the write starts
      await h.inside;
      const desk = await x.desk();
      expect((await desk.post(`/api/console/conversations/${c.id}/takeover`)).status).toBe(200);
      h.release();
      await turn;
      expect(x.mock.tenant(x.liveKey).shipments.get(c.n.awb)?.timeline.some((e) => e.event === "REATTEMPT_SCHEDULED")).toBe(true);
      const thread = await x.db.select().from(messages).where(eq(messages.conversationId, c.id)).orderBy(messages.seq);
      expect(thread.at(-1)).toMatchObject({ author: "customer", text: "yes" });
      const v = (await desk.get(`/api/console/conversations/${c.id}`)).body;
      expect(JSON.stringify(v.timeline)).toContain("reattempt"); // the desk sees the booking and tells the customer
    } finally {
      x.mock.beforeWrite = undefined;
      h.release();
      await x.close();
    }
  });

  it("the desk hands back while the message is being read: the bot answers it", async () => {
    const h = held();
    const evening: Reading = { language: "en", intents: ["reschedule"], day: { kind: "tomorrow" }, slot: "evening", address: { line1: null, landmark: null }, info_question: null, gloss_en: "Tomorrow evening, not morning.", confidence: 0.95 };
    const llm: LlmReader = {
      read: async () => {
        await h.wait();
        return { ok: true, model: "gated", reading: evening } as Awaited<ReturnType<LlmReader["read"]>>;
      },
    };
    const x = await world({ at: "2026-12-21T05:00:10Z", llm });
    try {
      const c = await liveConv({}, x);
      const desk = await x.desk();
      expect((await desk.post(`/api/console/conversations/${c.id}/takeover`)).status).toBe(200);
      const turn = handleInbound(x.engine, c.id, "tomorrow evening please, not morning"); // a negation: the model reads it
      await h.inside;
      expect((await desk.post(`/api/console/conversations/${c.id}/handback`)).status).toBe(200);
      h.release();
      await turn;
      const thread = await x.db.select().from(messages).where(eq(messages.conversationId, c.id)).orderBy(messages.seq);
      expect(thread.at(-1)?.author).toBe("bot");
    } finally {
      h.release();
      await x.close();
    }
  });
});

describe("a write the due job lands later", () => {
  const thread = (x: World, id: string) => x.db.select().from(messages).where(eq(messages.conversationId, id)).orderBy(messages.seq);

  it("the bot's write, after the desk took over: the timeline shows it, the bot says nothing", async () => {
    const x = await world({ at: "2026-12-21T05:00:10Z" });
    try {
      const c = await liveConv({}, x);
      await handleInbound(x.engine, c.id, "tomorrow evening");
      x.mock.fail.unwritten = 50; // every attempt fails before anything is written
      await handleInbound(x.engine, c.id, "yes");
      expect((await thread(x, c.id)).at(-1)?.templateIds).toContain("saving");
      const desk = await x.desk();
      expect((await desk.post(`/api/console/conversations/${c.id}/takeover`)).status).toBe(200);
      x.mock.fail.unwritten = 0;
      x.advance(61_000);
      await x.due();
      expect(x.mock.tenant(x.liveKey).shipments.get(c.n.awb)?.timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED")).toHaveLength(1);
      expect((await thread(x, c.id)).at(-1)?.templateIds).toContain("saving"); // nothing new
    } finally {
      await x.close();
    }
  });

  it("the desk's own write: its \"we'll confirm here shortly\" is kept, in the desk's name", async () => {
    const x = await world({ at: "2026-12-21T05:00:10Z" });
    try {
      const c = await liveConv({}, x);
      await handleInbound(x.engine, c.id, "talk to a person");
      const desk = await x.desk();
      await desk.post(`/api/console/conversations/${c.id}/takeover`);
      x.mock.fail.unwritten = 50;
      const r = await desk.post(`/api/console/conversations/${c.id}/actions`, { action: "book", date: "2026-12-22", slot: "evening" });
      expect(r.body.outcome).toBe("pending");
      expect(await row(c.id, x)).toMatchObject({ needsHuman: true }); // not booked yet
      x.mock.fail.unwritten = 0;
      x.advance(61_000);
      await x.due();
      const last = (await thread(x, c.id)).at(-1);
      expect(last?.author).toBe("desk");
      expect(last?.templateIds).toContain("done.reattempt");
      expect(await row(c.id, x)).toMatchObject({ phase: "resolved", needsHuman: false, needsHumanReason: null });
    } finally {
      await x.close();
    }
  });

  it("a bot write the desk half replaced: the address still lands, the facts keep the desk's booking", async () => {
    const x = await world({ at: "2026-12-21T05:00:10Z" });
    try {
      const c = await liveConv({}, x);
      await handleInbound(x.engine, c.id, "Flat 12, Lake View Apartments, near Shiv temple, pincode 400021, tomorrow evening");
      expect(((await x.db.select().from(conversations).where(eq(conversations.id, c.id)))[0]?.pendingProposal as { ops: { op: string }[] } | undefined)?.ops.map((o) => o.op)).toEqual(["address", "reattempt"]);
      x.mock.fail.unwritten = 50;
      await handleInbound(x.engine, c.id, "yes");
      const desk = await x.desk();
      await desk.post(`/api/console/conversations/${c.id}/takeover`);
      x.mock.fail.unwritten = 0;
      expect((await desk.post(`/api/console/conversations/${c.id}/actions`, { action: "book", date: "2026-12-23", slot: "morning" })).body.outcome).toBe("done");
      const before = await x.db.select().from(tmsOperations).where(eq(tmsOperations.conversationId, c.id));
      expect(before.map((o) => `${o.opType} ${o.status}`).sort()).toEqual(["address pending", "reattempt done", "reattempt superseded"]);
      x.advance(61_000);
      await x.due();
      const sh = x.mock.tenant(x.liveKey).shipments.get(c.n.awb);
      expect(sh?.address.line1).toBe("Flat 12, Lake View Apartments"); // the customer said yes to it
      expect(sh?.timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED")).toHaveLength(1);
      const [after] = await x.db.select().from(conversations).where(eq(conversations.id, c.id));
      expect((after?.ctx as { facts: { nextAttempt: unknown } } | undefined)?.facts.nextAttempt).toEqual({ date: "2026-12-23", slot: "morning" });
      // The TMS still has the desk's booking, so the conversation stays booked: no "when should we deliver?" now or
      // after the hand-back.
      expect([after?.phase, (after?.ctx as { ask: string } | undefined)?.ask]).toEqual(["resolved", "none"]);
      expect((await desk.post(`/api/console/conversations/${c.id}/handback`)).status).toBe(200);
      await handleInbound(x.engine, c.id, "ok thanks");
      const last = (await thread(x, c.id)).at(-1);
      expect(last?.templateIds).not.toContain("q.when_deliver");
      expect(sh?.timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED")).toHaveLength(1);
    } finally {
      await x.close();
    }
  });
});

describe("the timeline is the shipment's (every event on a per-shipment timeline)", () => {
  it("a newer conversation on the same AWB shows every event of the older one; its Why panels stay its own", async () => {
    const c = await liveConv();
    await handleInbound(w.engine, c.id, "tomorrow evening");
    const s = await startConversation(w.engine, w.live, c.n.awb, "live"); // the customer spoke, so a new start supersedes
    if (!s.ok) throw new Error("start failed");
    expect(s.conversationId).not.toBe(c.id);
    const older = await w.db.select().from(timelineEvents).where(eq(timelineEvents.conversationId, c.id));
    expect(older.map((e) => e.kind)).toEqual(expect.arrayContaining(["proposal", "conversation_superseded"]));
    const desk = await w.desk();
    const v = (await desk.get(`/api/console/conversations/${s.conversationId}`)).body as ConversationView;
    const shown = new Set(v.timeline.map((e) => e.id));
    expect(older.filter((e) => !shown.has(e.id)).map((e) => e.kind)).toEqual([]);
    expect(v.ops).toEqual([]);
  });
});

describe("an opt-out during a takeover (it goes through whoever is in control)", () => {
  it("read by the model while the desk takes over: recorded, written to the TMS, one goodbye, nothing more", async () => {
    let entered!: () => void;
    let release!: () => void;
    const inside = new Promise<void>((r) => (entered = r));
    const gate = new Promise<void>((r) => (release = r));
    const stop: Reading = { language: "en", intents: ["opt_out"], day: { kind: "none" }, slot: "none", address: { line1: null, landmark: null }, info_question: null, gloss_en: "Please stop messaging me.", confidence: 0.95 };
    const llm: LlmReader = {
      read: async () => {
        entered();
        await gate;
        return { ok: true, model: "gated", reading: stop } as Awaited<ReturnType<LlmReader["read"]>>;
      },
    };
    const x = await world({ at: "2026-12-21T05:00:10Z", llm });
    try {
      const c = await liveConv({}, x);
      const turn = handleInbound(x.engine, c.id, "please don't message me again"); // a negation: the model reads it
      await inside;
      const desk = await x.desk();
      expect((await desk.post(`/api/console/conversations/${c.id}/takeover`)).status).toBe(200);
      release();
      await turn;
      expect(x.mock.tenant(x.liveKey).shipments.get(c.n.awb)?.opted_out).toBe(true);
      const thread = await x.db.select().from(messages).where(eq(messages.conversationId, c.id)).orderBy(messages.seq);
      expect(thread.at(-1)?.author).toBe("bot"); // the one goodbye
      expect((await desk.post(`/api/console/conversations/${c.id}/messages`, { text: "Hello?" })).status).toBe(409);
    } finally {
      release();
      await x.close();
    }
  });
});

describe("desk actions (the same write path and checks)", () => {
  it("only the holder can type; the customer sees the desk's message; an opted-out customer gets nothing", async () => {
    const c = await liveConv();
    const desk = await w.desk();
    expect((await desk.post(`/api/console/conversations/${c.id}/messages`, { text: "Hello" })).status).toBe(409);
    await desk.post(`/api/console/conversations/${c.id}/takeover`);
    expect((await desk.post(`/api/console/conversations/${c.id}/messages`, { text: "Hello, this is Ravi from the delivery team." })).status).toBe(200);
    const chat = await (await w.app.request(`/api/chat/${chatToken(c.id)}`)).json();
    expect(chat.messages.at(-1)).toMatchObject({ author: "desk", text: "Hello, this is Ravi from the delivery team." });
    await handleInbound(w.engine, c.id, "STOP");
    const after = await desk.post(`/api/console/conversations/${c.id}/messages`, { text: "One more thing" });
    expect(after.status).toBe(409);
    expect(after.body.error.code).toBe("OPTED_OUT");
  });

  it("the promise guard checks the desk's messages too: blocked, nothing sent, and the desk is told why", async () => {
    const c = await liveConv();
    const desk = await w.desk();
    await desk.post(`/api/console/conversations/${c.id}/takeover`);
    const r = await desk.post(`/api/console/conversations/${c.id}/messages`, { text: "Sorry for the trouble, we'll give you 10% off" });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("PROMISE");
    expect(r.body.error.message).toContain("% off");
    const thread = await w.db.select().from(messages).where(eq(messages.conversationId, c.id));
    expect(thread.some((m) => m.text.includes("10% off"))).toBe(false);
    expect((await desk.post(`/api/console/conversations/${c.id}/messages`, { text: "मुफ्त डिलीवरी कर देंगे" })).status).toBe(422);
    expect((await desk.post(`/api/console/conversations/${c.id}/messages`, { text: "Aapko 100 off mil jayega" })).status).toBe(422); // no currency word: strict for the desk
    expect((await desk.post(`/api/console/conversations/${c.id}/messages`, { text: "We'll try again tomorrow evening." })).status).toBe(200);
  });

  it("the desk books a slot: one write with its own key and a templated confirmation", async () => {
    const c = await liveConv();
    const desk = await w.desk();
    expect((await desk.post(`/api/console/conversations/${c.id}/actions`, { action: "book", date: "2026-12-22", slot: "evening" })).status).toBe(409); // not holding
    await desk.post(`/api/console/conversations/${c.id}/takeover`);
    const r = await desk.post(`/api/console/conversations/${c.id}/actions`, { action: "book", date: "2026-12-22", slot: "evening" });
    expect(r.status).toBe(200);
    expect(r.body.outcome).toBe("done");
    const ops = await w.db.select().from(tmsOperations).where(eq(tmsOperations.conversationId, c.id));
    expect(ops).toMatchObject([{ opType: "reattempt", status: "done", body: { date: "2026-12-22", slot: "evening" } }]);
    expect(ops[0]?.idempotencyKey.startsWith(`${c.n.awb}:reattempt:`)).toBe(true);
    expect(w.mock.tenant(w.liveKey).shipments.get(c.n.awb)?.timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED").length).toBe(1);
    const last = (await w.db.select().from(messages).where(eq(messages.conversationId, c.id)).orderBy(messages.seq)).at(-1);
    expect(last).toMatchObject({ author: "desk" });
    expect(last?.templateIds).toContain("done.reattempt");
    const ev = await w.db.select().from(timelineEvents).where(and(eq(timelineEvents.conversationId, c.id), eq(timelineEvents.kind, "desk_write")));
    expect(ev.length).toBe(1);
    expect(await row(c.id)).toMatchObject({ control: "human" });
  });

  it("the desk's opt-out is the desk's in the Why panel, not a customer's STOP", async () => {
    const c = await liveConv();
    await handleInbound(w.engine, c.id, "kal shaam");
    const desk = await w.desk();
    await desk.post(`/api/console/conversations/${c.id}/takeover`);
    expect((await desk.post(`/api/console/conversations/${c.id}/actions`, { action: "optout" })).status).toBe(200);
    const v = (await desk.get(`/api/console/conversations/${c.id}`)).body as ConversationView;
    const why = whyPanels(v).find((x) => x.ops.some((o) => o.opType === "opt-out"));
    expect(why).toMatchObject({ by: "desk", deskBy: desk.email, understood: null, yes: null });
    expect(why?.rule).toContain("The desk opted the customer out");
    expect(v.timeline.filter((e) => e.kind === "opted_out").map((e) => e.detail.source)).toEqual(["desk"]); // the timeline says who
  });

  it("a re-attempt's TMS note leads back to the conversation, from the bot and from the desk", async () => {
    const notes = (awb: string) => w.mock.tenant(w.liveKey).shipments.get(awb)?.timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED").map((e) => e.detail.split(": ")[1]);
    const bot = await liveConv();
    await handleInbound(w.engine, bot.id, "kal shaam");
    await handleInbound(w.engine, bot.id, "haan");
    expect(notes(bot.n.awb)).toEqual([`Dellivery NDR Rescue ${bot.id.slice(0, 8)}`]);
    const c = await liveConv();
    const desk = await w.desk();
    await desk.post(`/api/console/conversations/${c.id}/takeover`);
    expect((await desk.post(`/api/console/conversations/${c.id}/actions`, { action: "book", date: "2026-12-22", slot: "evening" })).status).toBe(200);
    expect(notes(c.n.awb)).toEqual([`Dellivery NDR Rescue ${c.id.slice(0, 8)}`]);
  });

  it("the desk's writes are checked like the bot's: no Sunday, no unserviceable pincode, no street under 5 characters", async () => {
    const c = await liveConv();
    const desk = await w.desk();
    await desk.post(`/api/console/conversations/${c.id}/takeover`);
    const act = (body: object) => desk.post(`/api/console/conversations/${c.id}/actions`, body);
    const t0 = w.now().toISOString();
    w.at("2026-12-24T05:00:10Z"); // Thursday: the booking window (to +3 days) reaches Sunday 27th
    expect((await act({ action: "book", date: "2026-12-27", slot: "morning" })).body.error.code).toBe("SUNDAY");
    w.at(t0);
    expect((await act({ action: "address", line1: "12 MG Road", landmark: null, pincode: "110001" })).body.error.code).toBe("NOT_SERVICEABLE");
    expect((await act({ action: "address", line1: "12 MG Road", landmark: null, pincode: "123456" })).status).toBe(200);
    expect((await act({ action: "address", line1: "B-17", landmark: null, pincode: "400021" })).status).toBe(400); // the TMS needs 5 characters
    const ops = await w.db.select().from(tmsOperations).where(eq(tmsOperations.conversationId, c.id));
    expect(ops.map((o) => o.opType)).toEqual(["address"]);
  });

  it("the desk's return takes one of the fixed reasons to the TMS, never typed text (no PII in reason)", async () => {
    const c = await liveConv();
    const desk = await w.desk();
    await desk.post(`/api/console/conversations/${c.id}/takeover`);
    const act = (body: object) => desk.post(`/api/console/conversations/${c.id}/actions`, body);
    expect((await act({ action: "rto", reason: "Kavya says her husband refused it, call 9811122233" })).status).toBe(400);
    expect((await act({ action: "rto" })).status).toBe(400);
    expect((await act({ action: "rto", reason: "Customer says not ordered" })).status).toBe(200);
    const ops = await w.db.select().from(tmsOperations).where(eq(tmsOperations.conversationId, c.id));
    expect(ops.map((o) => [o.opType, o.body])).toEqual([["rto", { reason: "Customer says not ordered" }]]);
  });
});

describe("LLM degraded", () => {
  it("the console says so while the model is failing, and when there is none", async () => {
    expect((await (await w.desk()).get("/api/console/me")).body.llm).toBe("degraded"); // this world has no model
    const x = await world({ at: "2026-12-21T05:00:10Z", llm: { read: async () => ({ ok: false, reason: "error" }) } });
    try {
      const ops = await x.desk();
      const llm = async () => (await ops.get("/api/console/me")).body.llm;
      const call = (outcome: string, min: number) => x.db.insert(llmCalls).values({ conversationId: null, model: "m", outcome, ms: 1, at: new Date(x.now().getTime() + min * MIN) });
      expect(await llm()).toBe("ok"); // nothing has failed
      await call("ok", 1);
      expect(await llm()).toBe("ok");
      await call("timeout", 2);
      expect(await llm()).toBe("degraded");
      await call("ok", 3); // the fallback answered, or the next call did
      expect(await llm()).toBe("ok");
    } finally {
      await x.close();
    }
  });
});

describe("reveal", () => {
  it("phones are masked in the queue and the conversation; reveal shows any desk the name, phone and address and writes the audit log", async () => {
    const c = await liveConv({ customer: { name: "Mask Test", phone: "9876501234", preferred_language: "en" } });
    const desk = await w.desk();
    const detail = await desk.get(`/api/console/conversations/${c.id}`);
    expect(detail.body.phone).toBe("98765•••34");
    expect(JSON.stringify(detail.body)).not.toContain("9876501234");
    expect(JSON.stringify((await desk.get("/api/console/queue")).body)).not.toContain("9876501234");
    const shown = await desk.post(`/api/console/conversations/${c.id}/reveal`);
    expect([shown.status, shown.body.name, shown.body.phone]).toEqual([200, "Mask Test", "9876501234"]);
    const audit = await w.db.select().from(auditLog).where(and(eq(auditLog.conversationId, c.id), eq(auditLog.action, "reveal")));
    expect(audit).toMatchObject([{ actor: desk.email }]);
  });
});

describe("test parcels (the Customers page)", () => {
  it("makes a fresh sandbox NDR and a demo conversation with its opener; the chat link works", async () => {
    const desk = await w.desk();
    const r = await desk.post("/api/console/try", { reason: "CUSTOMER_NOT_REACHABLE", language: "hi" });
    expect(r.status).toBe(200);
    expect(await row(r.body.id)).toMatchObject({ source: "demo", language: "hi" });
    const chat = await (await w.app.request(`/api/chat/${r.body.token}`)).json();
    expect(chat.demo).toBe(true);
    expect(chat.messages[0].text).toMatch(/[\u0900-\u097F]/u); // the opener, in Devanagari
  });

  it("outreach running while a test parcel is made never takes it: one demo conversation", async () => {
    const x = await world({ at: "2026-12-21T05:00:10Z" });
    try {
      // The race, made certain: the poll stores the new NDR and outreach runs while the test parcel waits on its shipment read.
      const real = x.engine.tms;
      let raced = false;
      x.engine.tms = (t) => {
        const c = real(t);
        return {
          ...c,
          shipment: async (awb: string, o?: Parameters<typeof c.shipment>[1]) => {
            if (!raced) {
              raced = true;
              await poll({ db: x.db, tms: real(x.live), tenantId: x.live.id, now: x.now });
              await outreach(x.engine, x.live, { mode: "fresh", max: 50 });
            }
            return c.shipment(awb, o);
          },
        };
      };
      const r = await (await x.desk()).post("/api/console/try", { reason: "CUSTOMER_NOT_REACHABLE", language: "en" });
      expect([r.status, raced]).toEqual([200, true]);
      const awb = (await row(r.body.id, x))?.awb ?? "";
      const all = await x.db.select().from(conversations).where(eq(conversations.awb, awb));
      expect(all.map((c) => [c.id, c.source])).toEqual([[r.body.id, "demo"]]); // and no live opener went to it
    } finally {
      await x.close();
    }
  });

});

describe("live feed (LISTEN/NOTIFY)", () => {
  it("a change to a conversation reaches the event stream as its id", async () => {
    const c = await liveConv();
    const s = await w.desk();
    const res = await w.app.request("/api/console/events", { headers: { cookie: s.cookie } });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const seen = (async () => {
      let text = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return text;
        text += new TextDecoder().decode(value);
        if (text.includes(c.id)) return text;
      }
    })();
    await new Promise((r) => setTimeout(r, 50)); // the stream is listening
    await handleInbound(w.engine, c.id, "tomorrow evening");
    const text = await Promise.race([seen, new Promise<string>((r) => setTimeout(() => r("timeout"), 3_000))]);
    await reader.cancel();
    expect(text).toContain(c.id);
  });
});

describe("Live tracking (the stage counts, one tracker per live shipment, the live feed)", () => {
  it("each open shipment's tracker is the conversation page's; counts and the feed come from the same records", async () => {
    const x = await world({ at: "2026-12-21T05:00:10Z" });
    try {
      const booked = await liveConv({}, x);
      await handleInbound(x.engine, booked.id, "tomorrow evening");
      await handleInbound(x.engine, booked.id, "yes");
      const asked = await liveConv({}, x);
      await handleInbound(x.engine, asked.id, "tomorrow evening"); // a read-back is out
      const quiet = await liveConv({}, x); // no reply yet: the reminder is next
      const desk = await x.desk();
      const tried = (await desk.post("/api/console/try", { reason: "CUSTOMER_NOT_REACHABLE", language: "ta" })).body.id as string;

      const ops = await x.desk();
      const r = await ops.get("/api/console/live");
      expect(r.status).toBe(200);
      const rows = r.body.rows as { id: string; steps: unknown; waitingYesSince: string | null; booked: unknown; display: string }[];
      expect(rows.map((x) => x.id).sort()).toEqual([booked.id, asked.id, quiet.id, tried].sort());
      for (const row of rows) {
        const v = (await ops.get(`/api/console/conversations/${row.id}`)).body as ConversationView;
        expect(row.steps, row.id).toEqual(trackerSteps(v));
      }
      const byId = new Map(rows.map((x) => [x.id, x]));
      expect(byId.get(booked.id)).toMatchObject({ display: "booked", booked: { date: "2026-12-22", slot: "evening" }, waitingYesSince: null });
      const readBack = (await x.db.select().from(messages).where(eq(messages.conversationId, asked.id)).orderBy(messages.seq)).at(-1);
      expect(byId.get(asked.id)).toMatchObject({ display: "waiting", booked: null, waitingYesSince: readBack?.at.toISOString() });
      expect(byId.get(quiet.id)).toMatchObject({ waitingYesSince: null, booked: null });

      expect(r.body.stages).toEqual({ failed: 4, contacted: 4, reminder: 0, called: 0, replied: 2, confirmed: 1, tms: 1, out: 0, delivered: 0, returned: 0 });

      const feed = r.body.feed as { conversationId: string; kind: string; detail: { templates?: string[] }; op: { opType: string; body: Record<string, unknown> } | null }[];
      const openers = feed.filter((e) => e.kind === "message_out");
      expect(openers.map((e) => e.conversationId).sort()).toEqual([booked.id, asked.id, quiet.id, tried].sort()); // read-backs and replies stay out
      expect(feed.filter((e) => e.kind === "tms_write")).toMatchObject([{ conversationId: booked.id, op: { opType: "reattempt", body: { date: "2026-12-22", slot: "evening" } } }]);
      expect(feed.filter((e) => e.kind === "message_in").length).toBe(3);

      const seenByDesk = (await desk.get("/api/console/live")).body as { rows: { id: string }[] }; // another desk sees the same
      expect(seenByDesk.rows.map((x) => x.id).sort()).toEqual(rows.map((x) => x.id).sort());
    } finally {
      await x.close();
    }
  });

  it("each feed item keeps its own message's language when the customer switches; a return the TMS confirmed counts as Returned", async () => {
    const x = await world({ at: "2026-12-21T05:00:10Z" });
    try {
      const b = await liveConv({ customer: { name: "Switches Language", phone: "9000012345", preferred_language: "hi" } }, x);
      await handleInbound(x.engine, b.id, "tomorrow evening please"); // English from here on
      const e = await liveConv({}, x);
      await handleInbound(x.engine, e.id, "I never ordered this");
      await handleInbound(x.engine, e.id, "yes, return it");
      expect(x.mock.tenant(x.liveKey).shipments.get(e.n.awb)?.status).toBe("RTO_CONFIRMED");

      const r = await (await x.desk()).get("/api/console/live");
      const feed = r.body.feed as { conversationId: string; kind: string; lang: string }[];
      expect(feed.filter((i) => i.conversationId === b.id).map((i) => [i.kind, i.lang])).toEqual([
        ["message_in", "en"],
        ["message_out", "hi"],
      ]);
      expect(r.body.stages.returned).toBe(1);
    } finally {
      await x.close();
    }
  });

  it("a burst of bookings doesn't hide the rest: a parcel that needs a person, or went back, is still behind its filter", async () => {
    const x = await world({ at: "2026-12-21T05:00:10Z" });
    try {
      const stuck = await liveConv({}, x);
      await handleInbound(x.engine, stuck.id, "I want to talk to a person");
      const sentBack = await liveConv({}, x);
      await handleInbound(x.engine, sentBack.id, "I never ordered this");
      await handleInbound(x.engine, sentBack.id, "yes, return it");
      const booked = await liveConv({}, x);
      await handleInbound(x.engine, booked.id, "tomorrow evening");
      await handleInbound(x.engine, booked.id, "yes");
      // 200 more like the last one, all newer.
      const newer = new Date(x.now().getTime() + 60 * MIN).toISOString();
      await x.db.execute(sql`insert into ndrs select (jsonb_populate_record(n, jsonb_build_object('ndr_id', 'N' || i, 'awb', 'A' || i, 'data', jsonb_set(n.data, '{attempted_at}', to_jsonb(${newer}::text))))).* from ndrs n, generate_series(1, 200) i where n.ndr_id = ${booked.n.ndr_id}`);
      await x.db.execute(sql`insert into conversations select (jsonb_populate_record(c, jsonb_build_object('id', gen_random_uuid(), 'ndr_id', 'N' || i, 'awb', 'A' || i))).* from conversations c, generate_series(1, 200) i where c.id = ${booked.id}`);

      const v = (await (await x.desk()).get("/api/console/live")).body as LiveView;
      expect(v.total).toBe(203);
      expect(v.rows.filter((r) => r.display !== "booked").map((r) => [r.display, r.id]).sort()).toEqual([["needs_person", stuck.id], ["returned", sentBack.id]]);
      expect(v.rows).toHaveLength(202); // the newest 200, and those two
      expect(v.stages.returned).toBe(1);
    } finally {
      await x.close();
    }
  });
});
