// `npm run simulate` plays the pack's sample conversations through the real pipeline, tagged `simulated`,
// at background priority, so the console has something to show. Only on the console's own TMS account.
// `--queue` plays the customer on every parcel still waiting there, until it is booked.
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chipsFor } from "../../src/core/chips.js";
import { tenantFor, wire } from "../../src/server/app.js";
import { handleInbound, startConversation, takeOver, type Tenant } from "../../src/server/engine.js";
import { outreach, poll } from "../../src/server/feed.js";
import { takeBudget } from "../../src/server/rate.js";
import type { CallOpts } from "../../src/server/tms.js";
import { conversations, messages, ndrs, timelineEvents } from "../../src/server/schema.js";
import { pick, playQueue, simulate } from "../../src/server/simulate.js";
import type { Shipment } from "../mock-tms/server.js";
import { loadRows } from "../eval/harness.js";
import { CFG, type World, world } from "../helpers/world.js";

let w: World;
beforeAll(async () => {
  w = await world({ at: "2026-12-21T05:00:10Z" }); // Monday 10:30 IST
});
afterAll(() => w.close());

const rows = loadRows();
// The engine the script wires: every TMS call that doesn't name a priority goes in the background tier.
const background = () => wire({ db: w.db, tmsUrl: w.mock.url, llm: null, cfg: CFG, owner: "simulate", now: w.now, sleep: async (ms) => w.advance(ms), priority: "background" });

describe("npm run simulate", () => {
  it("plays each sample's turns through the real engine: a fresh sandbox NDR, tagged simulated, the writes in the TMS", async () => {
    const samples = rows.filter((r) => ["CONV001", "CONV002", "CONV003"].includes(r.conversation_id)); // address in English, a day in Hinglish, no reply in Hindi
    const done = await simulate(background(), w.live, samples, { pauseMs: 0 });
    expect(done.map((d) => [d.sample, d.reason, d.language])).toEqual([
      ["CONV001", "ADDRESS_ISSUE", "en"],
      ["CONV002", "CUSTOMER_NOT_REACHABLE", "hinglish"],
      ["CONV003", "CUSTOMER_NOT_REACHABLE", "hi"],
    ]);
    for (const [i, d] of done.entries()) {
      const [c] = await w.db.select().from(conversations).where(eq(conversations.id, d.id));
      expect(c?.source).toBe("simulated");
      const said = await w.db
        .select()
        .from(messages)
        .where(and(eq(messages.conversationId, d.id), eq(messages.author, "customer")))
        .orderBy(asc(messages.seq));
      expect(said.map((m) => m.text)).toEqual(samples[i]?.customer_turns);
    }
    const events = (awb: string) => ((w.mock.tenant(w.liveKey).shipments.get(awb) as Shipment).timeline ?? []).map((e) => e.event);
    expect(events(done[0]?.awb ?? "")).toContain("ADDRESS_UPDATED");
    expect(events(done[1]?.awb ?? "")).toContain("REATTEMPT_SCHEDULED");
    expect(done[2]?.phase).toBe("awaiting_customer"); // no reply: the opener, then the reminder job's turn
  });

  it("waits in the background tier: with the minute's 12 background calls used, it goes in the next minute", async () => {
    w.at("2026-12-21T05:30:05Z");
    for (let i = 0; i < 12; i++) await takeBudget(w.db, w.live.keyHash, 12, w.now());
    const start = w.now().getTime();
    const done = await simulate(background(), w.live, rows.slice(0, 1), { pauseMs: 0 });
    expect(done).toHaveLength(1);
    expect(w.now().getTime()).toBeGreaterThanOrEqual(Date.parse("2026-12-21T05:31:00Z")); // it slept into the next minute
    expect(w.now().getTime() - start).toBeLessThan(5 * 60_000);
    // A customer's turn in the same full minute isn't held up: the interactive tier still has 18.
    w.at("2026-12-21T05:40:05Z");
    for (let i = 0; i < 12; i++) await takeBudget(w.db, w.live.keyHash, 12, w.now());
    const r = await w.engine.tms(w.live).shipment(done[0]?.awb ?? "");
    expect([r.ok, w.now().toISOString()]).toEqual([true, "2026-12-21T05:40:05.000Z"]);
  });

  it("outreach on the same account never takes a sample's NDR: its turns stay in a simulated conversation", async () => {
    const x = await world({ at: "2026-12-21T05:00:10Z" });
    try {
      const e = wire({ db: x.db, tmsUrl: x.mock.url, llm: null, cfg: CFG, owner: "simulate", now: x.now, sleep: async (ms) => x.advance(ms), priority: "background" });
      // The race, made certain: the poll stores the new NDR and outreach runs while simulate waits on its shipment read.
      const racing = {
        ...e,
        tms: (t: Tenant) => {
          const c = e.tms(t);
          return {
            ...c,
            shipment: async (awb: string, o?: CallOpts) => {
              await poll({ db: x.db, tms: x.engine.tms(x.live), tenantId: x.live.id, now: x.now });
              await outreach(x.engine, x.live, { mode: "fresh", max: 50 });
              return c.shipment(awb, o);
            },
          };
        },
      };
      const [d] = await simulate(racing, x.live, rows.slice(1, 2), { pauseMs: 0 });
      const all = await x.db.select().from(conversations).where(eq(conversations.awb, d?.awb ?? ""));
      expect(all.map((c) => [c.id, c.source])).toEqual([[d?.id, "simulated"]]); // and no live opener went to it
    } finally {
      await x.close();
    }
  });

  it("never runs on an eval tenant", async () => {
    const evalTenant = await tenantFor(w.db, w.mock.addTenant(), "eval");
    await expect(simulate(background(), evalTenant, rows.slice(0, 1), { pauseMs: 0 })).rejects.toThrow(/eval/);
  });

  it("picks a spread: a different reason or language each time before any repeats", () => {
    const p = pick(rows, 20);
    expect(new Set(p.map((r) => `${r.reason_code}/${r.language}`)).size).toBe(20);
    expect(pick(rows, 3)).toHaveLength(3);
  });
});

describe("npm run simulate -- --queue", () => {
  const MIN = 60_000;
  let x: World;
  beforeAll(async () => {
    x = await world({ at: "2026-12-21T05:00:10Z" }); // Monday 10:30 IST
  });
  afterAll(() => x.close());
  const feed = () => poll({ db: x.db, tms: x.engine.tms(x.live), tenantId: x.live.id, now: x.now });
  beforeEach(async () => {
    x.advance(61 * MIN); // nothing left waiting by the world or by the test before
    await feed();
    await play();
  });
  let asked = 0; // calls to the model
  const llm = {
    read: async () => {
      asked++;
      return { ok: false as const, reason: "timeout" as const };
    },
  };
  const play = (o: { limit?: number } = {}) =>
    playQueue(wire({ db: x.db, tmsUrl: x.mock.url, llm, cfg: CFG, owner: "simulate", now: x.now, sleep: async (ms) => x.advance(ms), priority: "outreach" }), x.live, rows, o);
  // An NDR the feed holds and outreach never contacted, and one with its opener out.
  const parcel = async (reason: string, language: string | null = "en") => {
    const n = x.mock.addNdr(x.liveKey, { reason_code: reason, courier_remark: reason === "ADDRESS_ISSUE" ? "Pincode mismatch" : "Refused at door", customer: { name: "Asha Verma", phone: "9000000001", preferred_language: language } });
    await feed();
    return n;
  };
  const opened = async (reason = "CUSTOMER_NOT_REACHABLE") => {
    const n = await parcel(reason);
    const s = await startConversation(x.engine, x.live, n.awb, "live");
    if (!s.ok) throw new Error("start failed");
    return { awb: n.awb, id: s.conversationId };
  };
  const conv = async (awb: string) => (await x.db.select().from(conversations).where(eq(conversations.awb, awb)))[0];
  const inTms = (awb: string) => x.mock.tenant(x.liveKey).shipments.get(awb) as Shipment;

  it("books every waiting parcel, whatever the reason and language, and says a script answered", async () => {
    const REASONS = ["CUSTOMER_NOT_REACHABLE", "ADDRESS_ISSUE", "FUTURE_DELIVERY_REQUESTED", "CUSTOMER_REFUSED", "COD_NOT_READY"];
    const fresh = [];
    for (const reason of REASONS) for (const language of ["en", "hi", "hinglish", "ta"]) fresh.push(await parcel(reason, language));
    const silent = await opened(); // an opener, a reminder, then the desk's list, and never a word back
    for (let i = 0; i < 3; i++) {
      x.advance(61 * MIN);
      await x.due();
    }
    expect(await conv(silent.awb)).toMatchObject({ source: "live", needsHumanReason: "no_reply" });
    const before = new Map(fresh.map((n) => [n.awb, inTms(n.awb).address.pincode]));

    const done = await play();
    expect(done).toEqual({ played: 21, booked: 21 });
    for (const n of [...fresh, silent]) {
      expect(inTms(n.awb), n.awb).toMatchObject({ status: "REATTEMPT_SCHEDULED", opted_out: false });
      expect(await conv(n.awb), n.awb).toMatchObject({ source: "simulated", phase: "resolved", needsHuman: false });
    }
    // The address is the pack's; the pincode stays the parcel's own, which the TMS has checked.
    for (const n of fresh.filter((f) => f.reason_code === "ADDRESS_ISSUE")) {
      expect(inTms(n.awb).address.pincode).toBe(before.get(n.awb));
      expect(inTms(n.awb).timeline.map((e) => e.event)).toContain("ADDRESS_UPDATED");
    }
    const said = await x.db.select({ text: messages.text }).from(messages).where(eq(messages.author, "customer"));
    for (const l of ["en", "hi", "hinglish", "ta"] as const) for (const never of [chipsFor(l, "deliver_or_return", false)[1], "STOP"]) expect(said.map((m) => m.text)).not.toContain(never);
    const marks = await x.db.select().from(timelineEvents).where(eq(timelineEvents.kind, "simulated"));
    expect(marks.find((e) => e.awb === silent.awb)?.detail).toEqual({ was: "live" });
    for (const n of [...fresh, silent]) expect(marks.filter((e) => e.awb === n.awb), n.awb).toHaveLength(1);

    expect(await play()).toEqual({ played: 0, booked: 0 }); // nothing left to play
    expect(asked).toBe(0); // the model's free minute stays with real visitors
  });

  it("a return somebody started and left gets a no, then a booking", async () => {
    const c = await opened();
    await handleInbound(x.engine, c.id, "cancel it, return it");
    expect((await conv(c.awb))?.pendingProposal).toMatchObject({ ops: [{ op: "rto" }] });
    x.advance(61 * MIN);
    expect(await play()).toEqual({ played: 1, booked: 1 });
    expect(inTms(c.awb)).toMatchObject({ status: "REATTEMPT_SCHEDULED", opted_out: false });
  });

  it("leaves alone whoever stopped, returned or booked, the desk's own, a Telegram chat, and a chat in use", async () => {
    const say = async (texts: string[]) => {
      const c = await opened();
      for (const t of texts) await handleInbound(x.engine, c.id, t);
      return c;
    };
    const stopped = await say(["STOP"]);
    const returned = await say(["cancel it, return it", "yes"]);
    const booked = await say(["tomorrow evening", "yes"]);
    const asked = await say(["talk to a person"]);
    const held = await opened();
    await takeOver(x.engine, held.id, "Desk 3FA2");
    const telegram = await opened();
    await x.db.update(conversations).set({ telegramChatId: "42" }).where(eq(conversations.id, telegram.id));
    const closed = await parcel("CUSTOMER_NOT_REACHABLE");
    inTms(closed.awb).status = "DELIVERED"; // since the feed was read
    const optedOut = await parcel("CUSTOMER_NOT_REACHABLE");
    inTms(optedOut.awb).opted_out = true;
    x.advance(61 * MIN);
    const inUse = await say(["who is this?"]);
    const left = [stopped, returned, booked, asked, held, telegram, inUse];
    const was = await Promise.all(left.map((c) => conv(c.awb)));

    expect(await play()).toEqual({ played: 0, booked: 0 });
    expect(await Promise.all(left.map((c) => conv(c.awb)))).toEqual(was);
    expect((await x.db.select().from(ndrs).where(eq(ndrs.awb, closed.awb)))[0]?.contactedAt).toBeNull();
    expect(await conv(optedOut.awb)).toMatchObject({ source: "live", phase: "opted_out" }); // nothing sent, nothing typed
  });

  it("--limit plays that many; the rest wait for the next run", async () => {
    for (let i = 0; i < 3; i++) await parcel("CUSTOMER_NOT_REACHABLE");
    expect((await play({ limit: 2 })).played).toBe(2);
    expect((await play()).played).toBe(1);
  });

  it("never on an eval tenant", async () => {
    const evalTenant = await tenantFor(x.db, x.mock.addTenant(), "eval");
    await expect(playQueue(x.engine, evalTenant, rows)).rejects.toThrow(/eval/);
  });
});
