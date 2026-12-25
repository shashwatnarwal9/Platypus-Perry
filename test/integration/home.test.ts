// Home: the public page's figures. Aggregates only, from the records Metrics and the write ledger read.
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleInbound, startConversation } from "../../src/server/engine.js";
import { poll } from "../../src/server/feed.js";
import { conversations, timelineEvents, tmsOperations } from "../../src/server/schema.js";
import { type World, world } from "../helpers/world.js";

// The world is made in beforeAll, under the hook timeout: at the start of a full run every file starts its database at
// once, and making one took 20 s there (1.2 s alone).
let x: World;
beforeAll(async () => {
  x = await world({ at: "2026-12-21T05:00:10Z" }); // Monday 10:30 IST
});
afterAll(() => x.close());

describe("Home", () => {
  it("rescued, contacted, waiting, with the desk, double bookings and today's choices; numbers only, eval left out", async () => {
    const conv = async (...says: string[]) => {
      const n = x.mock.addNdr(x.liveKey);
      await poll({ db: x.db, tms: x.engine.tms(x.live), tenantId: x.live.id, now: x.now });
      const s = await startConversation(x.engine, x.live, n.awb, "live");
      if (!s.ok) throw new Error("start failed");
      for (const t of says) await handleInbound(x.engine, s.conversationId, t);
      return s.conversationId;
    };
    const booked = await conv("tomorrow evening", "yes");
    await conv("tomorrow evening"); // the read-back waits for a yes
    await conv(); // no reply yet
    await conv("I want to talk to a person");
    await conv("STOP");
    const demo = await x.desk(); // test parcels, from the desk with no sign-in
    await demo.post("/api/console/try", { reason: "CUSTOMER_NOT_REACHABLE", language: "ta" }); // waiting for a reply
    const lost = (await demo.post("/api/console/try", { reason: "CUSTOMER_NOT_REACHABLE", language: "en" })).body.id as string;
    await handleInbound(x.engine, lost, "tomorrow evening");
    x.mock.fail = { reads: 0, writes: 1, writeMode: "drop" }; // the booking lands and its answer is lost
    await handleInbound(x.engine, lost, "yes"); // the retry with the same key is replayed: one booking, not a double
    // A parcel whose customer we played counts as rescued, and Home says how many of those there are. "Today" is what
    // customers chose, so it isn't there.
    const played = await conv("tomorrow evening", "yes");
    await x.db.update(conversations).set({ source: "simulated" }).where(eq(conversations.id, played));
    // An eval run's booking counts nowhere.
    const key = x.mock.addTenant();
    const ev = (await x.start(x.mock.addNdr(key).awb, key)).body.conversation_id as string;
    await x.send(ev, "tomorrow evening");
    await x.send(ev, "yes");

    const home = async () => {
      const r = await x.app.request("/api/home"); // no session
      expect(r.status).toBe(200);
      return r.json();
    };
    // toEqual: these keys and nothing else, so no name, phone, address, AWB or message text.
    expect(await home()).toEqual({ rescued: 3, contacted: 8, played: 1, waiting: 3, desk: 1, doubles: 0, today: { newTime: 2, newAddress: 0, payOnline: 0, sendBack: 0, person: 1, stop: 1 } });

    // A booking the TMS took twice: a second accepted attempt for the same operation that wasn't a replay.
    const [op] = await x.db.select().from(tmsOperations).where(eq(tmsOperations.conversationId, booked));
    if (!op) throw new Error("no operation");
    await x.db.insert(timelineEvents).values({ tenantId: op.tenantId, awb: op.awb, conversationId: booked, kind: "tms_attempt", detail: { op: "reattempt", operation_id: op.id, status: 200, ms: 5, replayed: false }, at: x.now() });
    x.advance(15_000); // past the figures' cache
    expect((await home()).doubles).toBe(1);

    // The next day in IST, today's choices start again; the totals don't.
    x.advance(86_400_000);
    expect(await home()).toMatchObject({ rescued: 3, contacted: 8, today: { newTime: 0, newAddress: 0, payOnline: 0, sendBack: 0, person: 0, stop: 0 } });
  });
});
