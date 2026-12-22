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

  it("never retries a refusal", async () => {
    const r = await client().write(awb(1), "reattempt", { date: "2026-12-20", slot: "morning", note: "x" }, "k-refused");
    expect(r).toMatchObject({ ok: false, kind: "refused", status: 422, code: "BAD_DATE", attempts: 1 });
    expect(seen()).toHaveLength(1);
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
    const [a, b] = [client(), client({ db: t.second() })];
    const all = await Promise.all(Array.from({ length: 25 }, (_, i) => [a.shipment(awb(i), { deadline: clock }), b.shipment(awb(i), { deadline: clock })]).flat());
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
