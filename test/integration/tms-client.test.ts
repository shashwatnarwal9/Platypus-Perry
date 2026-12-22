import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hash } from "../../src/server/crypto.js";
import { type TmsDeps, tmsClient } from "../../src/server/tms.js";
import { REAL_POSTGRES, testDb } from "../helpers/db.js";
import { type MockTms, startMockTms } from "../mock-tms/server.js";

// One fake clock for the app and the mock TMS; sleeping moves it, so waits cost nothing.
let clock = Date.parse("2026-12-21T05:00:10Z"); // Monday 10:30 IST
const now = () => new Date(clock);
const sleep = async (ms: number) => {
  clock += ms;
};

let t: Awaited<ReturnType<typeof testDb>>;
let mock: MockTms;
let key = "";
beforeAll(async () => {
  t = await testDb();
  mock = await startMockTms({ now, ndrs: 120 });
});
afterAll(async () => {
  await mock.close();
  await t.close();
});
beforeEach(() => {
  key = mock.addTenant(); // a fresh key: fresh quota on both sides
  mock.fail = { reads: 0, writes: 0, writeMode: "500" };
});
const client = (extra: Partial<TmsDeps> = {}) =>
  tmsClient({ baseUrl: mock.url, apiKey: key, keyHash: hash("tms-key", key), db: t.db, now, sleep, attemptTimeoutMs: 300, ...extra });
const awb = (i: number) => mock.tenant(key).ndrs[i]?.awb as string;
const seen = () => mock.requests.filter((q) => q.key === key);
const fillMinute = () => Object.assign(mock.tenant(key), { minute: Math.floor(clock / 60_000), used: 30 });

describe("TMS client (section 8)", () => {
  it("T01: a read fails with 500 twice, then works", async () => {
    mock.fail.reads = 2;
    const r = await client().shipment(awb(0));
    expect(r).toMatchObject({ ok: true, attempts: 3, body: { awb: awb(0) } });
    expect(seen().map((q) => q.status)).toEqual([500, 500, 200]);
  });

  it("a read is safe to repeat: 7 failures in a row still end in an answer; a write stops after 5 attempts", async () => {
    mock.fail.reads = 7;
    expect(await client().shipment(awb(0))).toMatchObject({ ok: true, attempts: 8 });
    mock.fail = { reads: 0, writes: 0, writeMode: "500", unwritten: 7 };
    expect(await client().write(awb(1), "rto", { reason: "t" }, "k-five")).toMatchObject({ ok: false, kind: "unknown", attempts: 5 });
  });

  it("never retries a refusal: 400, 401, 404, 409, 422", async () => {
    const c = client();
    await c.write(awb(2), "opt-out", {}, "k-optout");
    const before = seen().length;
    const note = { slot: "morning", note: "x" };
    expect(await c.write(awb(1), "reattempt", [] as unknown as object, "k-400")).toMatchObject({ kind: "refused", status: 400, attempts: 1 });
    expect(await client({ apiKey: "not-a-key" }).shipment(awb(1))).toMatchObject({ kind: "refused", status: 401, attempts: 1 });
    expect(await c.shipment("NO-SUCH-AWB")).toMatchObject({ kind: "refused", status: 404, attempts: 1 });
    expect(await c.write(awb(2), "reattempt", { date: "2026-12-22", ...note }, "k-409")).toMatchObject({ kind: "refused", status: 409, code: "OPTED_OUT", attempts: 1 });
    expect(await c.write(awb(1), "reattempt", { date: "2026-12-20", ...note }, "k-422")).toMatchObject({ kind: "refused", status: 422, code: "BAD_DATE", attempts: 1 });
    expect(seen().length - before).toBe(4); // the 401 went out under the wrong key
  });

  it("an attempt that hangs is cut at the deadline, not after 5 s", async () => {
    mock.fail = { reads: 0, writes: 99, writeMode: "hang" };
    const c = client({ now: () => new Date(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)), attemptTimeoutMs: 5_000 });
    const started = Date.now();
    const r = await c.write(awb(3), "reattempt", { date: "2026-12-22", slot: "evening", note: "x" }, "k-hang", { deadline: started + 800 });
    expect(r).toMatchObject({ ok: false, kind: "unknown", attempts: 1 });
    expect(Date.now() - started).toBeLessThan(1_500);
  });

  it("T07: a 429 just after our minute rolls over, with the TMS clock behind ours, waits Retry-After and not a minute", async () => {
    const behind = await startMockTms({ now: () => new Date(clock - 1_700), ndrs: 3 }); // measured: the TMS ran 1.7 s behind
    const k = behind.addTenant();
    const c = tmsClient({ baseUrl: behind.url, apiKey: k, keyHash: hash("tms-key", k), db: t.db, now, sleep, attemptTimeoutMs: 300 });
    const a = behind.tenant(k).ndrs[0]?.awb as string;
    clock = Date.parse("2026-12-21T05:10:58Z");
    for (let i = 0; i < 30; i++) expect((await c.shipment(a)).ok).toBe(true); // fills our :10 and the TMS's :10
    clock = Date.parse("2026-12-21T05:11:00.500Z"); // ours is :11; the TMS is at :10:58.8, still full: Retry-After 2
    const start = clock;
    expect(await c.shipment(a, { deadline: start + 55_000 })).toMatchObject({ ok: true, attempts: 2 });
    expect(clock - start).toBeLessThan(5_000);
    await behind.close();
  });

  it("T07: waits out Retry-After when it fits the turn budget", async () => {
    clock = Date.parse("2026-12-21T05:00:50Z");
    fillMinute();
    const start = clock;
    const r = await client().shipment(awb(0), { deadline: start + 55_000 });
    expect(r).toMatchObject({ ok: true, attempts: 2 });
    expect(clock - start).toBeGreaterThanOrEqual(10_000);
    expect(clock - start).toBeLessThan(15_000);
  });

  it("T07: gives up at once when Retry-After is beyond the turn budget", async () => {
    clock = Date.parse("2026-12-21T05:02:01Z");
    fillMinute();
    const start = clock;
    const r = await client().shipment(awb(0), { deadline: start + 20_000 });
    expect(r).toMatchObject({ ok: false, kind: "unknown", attempts: 1 });
    expect(clock - start).toBeLessThan(1_000);
  });

  it(`T08: two app processes share one minute and never exceed 30${REAL_POSTGRES ? "" : " (PGlite: serialised, run with TEST_DATABASE_URL for real locks)"}`, async () => {
    clock = Date.parse("2026-12-21T05:05:05Z");
    const [a, b] = [client({ attemptTimeoutMs: 5_000 }), client({ db: t.second(), attemptTimeoutMs: 5_000 })]; // budget, not timeouts: a slow box must not fail it
    const all = await Promise.all(Array.from({ length: 25 }, (_, i) => [a.shipment(awb(i), { deadline: clock + 5_000 }), b.shipment(awb(i), { deadline: clock + 5_000 })]).flat());
    expect(all.filter((r) => r.ok)).toHaveLength(30);
    expect(seen()).toHaveLength(30);
    expect(seen().filter((q) => q.status !== 200)).toEqual([]);
  });

  it("caches pincode answers for 24 hours", async () => {
    const c = client();
    expect(await c.pincode("641012")).toMatchObject({ ok: true, body: { valid: true, serviceable: true } });
    await c.pincode("641012");
    clock += 24 * 3_600_000 + 1;
    await c.pincode("641012");
    expect(seen().filter((q) => q.path.startsWith("/v1/pincodes"))).toHaveLength(2);
  });
});
