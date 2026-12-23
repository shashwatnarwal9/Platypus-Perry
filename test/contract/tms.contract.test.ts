// Section 14.1: one TMS contract suite. It runs against the mock in `npm run verify`, and against the live sandbox
// with `npm run test:contract -- --live` (2 fresh sandbox tenants, about 90 calls, paced under 30 a minute per key).
// Facts checked here are the ones in docs/tms-contract.md.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type MockTms, startMockTms } from "../mock-tms/server.js";

const LIVE = process.env.TMS_LIVE === "1";
const LIVE_URL = "https://d2fx6o52qv8n2b.cloudfront.net";

// The mock runs on this clock, so waiting for the next minute costs nothing there.
let offset = 0;
const now = () => new Date(Date.now() + offset);
const wait = async (ms: number) => {
  if (LIVE) await new Promise((r) => setTimeout(r, ms));
  else offset += ms;
};
const istDate = (plusDays = 0) => new Date(now().getTime() + 330 * 60_000 + plusDays * 86_400_000).toISOString().slice(0, 10);
const isSunday = (ymd: string) => new Date(`${ymd}T00:00:00Z`).getUTCDay() === 0;
const goodDate = () => [1, 2, 3].map((d) => istDate(d)).find((d) => !isSunday(d)) as string;

// biome-ignore lint/suspicious/noExplicitAny: assertions read arbitrary JSON
type Json = any;
type Res = { status: number; json: Json; headers: Headers };

let base = "";
async function send(key: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Res> {
  const res = await fetch(base + path, {
    method,
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json: Json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, json, headers: res.headers };
}

// At most 27 calls per key in any 60 s. A sliding window, because the TMS counts per *its* clock minute and this
// machine ran 1.7 s ahead of it (22 Dec): pacing by local minutes still tripped 429s. GETs retried on 5xx.
const sent = new Map<string, number[]>();
async function call(key: string | null, method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Res> {
  for (let attempt = 1; ; attempt++) {
    if (key) {
      const times = sent.get(key) ?? [];
      sent.set(key, times);
      for (;;) {
        const cutoff = now().getTime() - 60_000;
        while (times.length > 0 && (times[0] as number) <= cutoff) times.shift();
        if (times.length < 27) break;
        await wait((times[0] as number) - cutoff + 250);
      }
      times.push(now().getTime());
    }
    const r = await send(key, method, path, body, headers);
    if (method !== "GET" || r.status < 500 || attempt === 4) return r;
  }
}
const events = async (key: string, awb: string, event: string) =>
  ((await call(key, "GET", `/v1/shipments/${awb}`)).json.timeline as Json[]).filter((e) => e.event === event);

let mock: MockTms | undefined;
let tenant: Json;
let key = "";
let page1: Json[] = [];

beforeAll(async () => {
  if (LIVE) base = LIVE_URL;
  else {
    mock = await startMockTms({ now });
    base = mock.url;
  }
  tenant = (await call(null, "POST", "/v1/sandbox/tenants", { name: `contract-${Date.now()}` })).json;
  key = tenant.api_key;
}, 60_000);
afterAll(() => mock?.close());

describe(`TMS contract (${LIVE ? "live sandbox" : "mock"})`, { timeout: LIVE ? 600_000 : 10_000 }, () => {
  it("gives each sandbox tenant its own 2,000 NDRs", () => {
    expect(tenant).toMatchObject({ tenant_id: expect.any(String), api_key: expect.any(String), ndr_events: 2000 });
  });

  it("pages 50 at most, next_page null on the last page, an empty 200 past the end", async () => {
    const p1 = await call(key, "GET", "/v1/ndr?status=open&page=1&per_page=100");
    expect(p1.status).toBe(200);
    expect(p1.json).toMatchObject({ page: 1, per_page: 50, total: 2000, next_page: 2 });
    expect(p1.json.data).toHaveLength(50);
    page1 = p1.json.data;
    const last = await call(key, "GET", "/v1/ndr?page=40&per_page=50");
    expect(last.json).toMatchObject({ page: 40, next_page: null });
    expect(last.json.data).toHaveLength(50);
    const past = await call(key, "GET", "/v1/ndr?page=41&per_page=50");
    expect([past.status, past.json.data]).toEqual([200, []]);
  });

  it("lists items with no status and no opt-out flag; no status parameter means open", async () => {
    expect(Object.keys(page1[0]).sort()).toEqual(
      ["address", "attempt_no", "attempted_at", "awb", "brand", "cod_amount", "courier_remark", "customer", "items", "ndr_id", "payment_mode", "reason_code"],
    );
    expect(Object.keys(page1[0].customer).sort()).toEqual(["name", "phone", "preferred_language"]);
    expect((await call(key, "GET", "/v1/ndr?page=1")).json.total).toBe(2000);
    expect((await call(key, "GET", "/v1/ndr?status=closed&page=1")).json.total).toBe(0);
  });

  it("finds one NDR by awb, with its status; an unknown awb is an empty 200", async () => {
    const one = await call(key, "GET", `/v1/ndr?awb=${page1[0].awb}`);
    expect(one.json.data).toHaveLength(1);
    expect(one.json.data[0]).toMatchObject({ awb: page1[0].awb, ndr_id: page1[0].ndr_id, status: "open" });
    const none = await call(key, "GET", "/v1/ndr?awb=DLVNOSUCH00000");
    expect([none.status, none.json.data]).toEqual([200, []]);
  });

  it("returns a shipment with state and timeline but no customer; an unknown awb is 404", async () => {
    const s = await call(key, "GET", `/v1/shipments/${page1[0].awb}`);
    expect(Object.keys(s.json).sort()).toEqual(["address", "awb", "brand", "cod_amount", "next_attempt", "opted_out", "payment_mode", "status", "timeline"]);
    expect(s.json).toMatchObject({ awb: page1[0].awb, status: "NDR", payment_mode: "COD", next_attempt: null, opted_out: false });
    expect(s.json.timeline[0]).toMatchObject({ event: "DELIVERY_FAILED", detail: page1[0].reason_code });
    const missing = await call(key, "GET", "/v1/shipments/DLVNOSUCH00000");
    expect([missing.status, missing.json.error.code]).toEqual([404, "NOT_FOUND"]);
  });

  it("checks pincodes: serviceable, not serviceable, five digits, letters", async () => {
    expect((await call(key, "GET", "/v1/pincodes/560038")).json).toEqual({ pincode: "560038", valid: true, serviceable: true });
    expect((await call(key, "GET", "/v1/pincodes/400001")).json).toEqual({ pincode: "400001", valid: true, serviceable: false });
    const five = await call(key, "GET", "/v1/pincodes/40001");
    expect(five.status).toBe(200);
    expect(five.json).toMatchObject({ valid: false, serviceable: false });
    expect((await call(key, "GET", "/v1/pincodes/abcdef")).status).toBe(404);
  });

  it("refuses a bad key, a body that isn't JSON, and unknown routes", async () => {
    const bad = await send("not-a-key", "GET", "/v1/ndr?page=1");
    expect([bad.status, bad.json.error.code]).toEqual([401, "UNAUTHORIZED"]);
    const badJson = await call(key, "POST", `/v1/shipments/${page1[1].awb}/reattempt`, "{not json");
    expect([badJson.status, badJson.json.error.code]).toEqual([400, "BAD_JSON"]);
    expect((await call(key, "GET", "/v1/nothing-here")).status).toBe(404);
  });

  it("re-attempt: books the slot, closes the NDR, puts the note in the timeline", async () => {
    const awb = page1[2].awb;
    const date = goodDate();
    const r = await call(key, "POST", `/v1/shipments/${awb}/reattempt`, { date, slot: "evening", note: "contract" });
    expect(r.status).toBe(200);
    expect(r.headers.get("idempotent-replay")).toBeNull();
    expect(Object.keys(r.json).sort()).toEqual(["address", "awb", "next_attempt", "opted_out", "payment_link", "payment_mode", "status"]);
    expect(r.json).toMatchObject({ awb, status: "REATTEMPT_SCHEDULED", next_attempt: { date, slot: "evening" }, opted_out: false });
    expect((await call(key, "GET", `/v1/ndr?awb=${awb}`)).json.data[0].status).toBe("closed");
    expect((await events(key, awb, "REATTEMPT_SCHEDULED")).at(-1).detail).toBe(`${date} evening: contract`);
    const closed = await call(key, "GET", "/v1/ndr?status=closed&page=1");
    expect(closed.json.data.map((n: Json) => n.awb)).toContain(awb);
    expect(closed.json.data[0]).not.toHaveProperty("status");
  });

  it("without a key, the same re-attempt twice books twice", async () => {
    const awb = page1[14].awb;
    const body = { date: goodDate(), slot: "morning", note: "twice" };
    await call(key, "POST", `/v1/shipments/${awb}/reattempt`, body);
    await call(key, "POST", `/v1/shipments/${awb}/reattempt`, body);
    expect(await events(key, awb, "REATTEMPT_SCHEDULED")).toHaveLength(2);
  });

  it("address: replaced, NDR stays open, no courier booked; missing landmark is null, missing city is kept", async () => {
    const awb = page1[3].awb;
    const r = await call(key, "POST", `/v1/shipments/${awb}/address`, { line1: "12 AB Road", landmark: "near the temple", city: "Chennai", pincode: "400099" });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ status: "NDR", next_attempt: null, address: { line1: "12 AB Road", landmark: "near the temple", city: "Chennai", pincode: "400099" } });
    expect((await call(key, "GET", `/v1/ndr?awb=${awb}`)).json.data[0].status).toBe("open");
    const r2 = await call(key, "POST", `/v1/shipments/${awb}/address`, { line1: "12 AB", pincode: "560038" });
    expect(r2.status).toBe(200);
    expect(r2.json.address).toEqual({ line1: "12 AB", landmark: null, city: "Chennai", pincode: "560038" });
  });

  it("prepaid: returns the payment link and keeps the NDR open; a second switch adds a second event", async () => {
    const awb = page1[4].awb;
    const r = await call(key, "POST", `/v1/shipments/${awb}/payment-mode`, { mode: "prepaid" });
    expect(r.json).toMatchObject({ status: "NDR", payment_mode: "PREPAID_PENDING", payment_link: `https://pay.dellivery.example/${awb}` });
    expect((await call(key, "GET", `/v1/ndr?awb=${awb}`)).json.data[0].status).toBe("open");
    expect((await call(key, "POST", `/v1/shipments/${awb}/payment-mode`, { mode: "prepaid" })).json.payment_link).toBe(r.json.payment_link);
    expect(await events(key, awb, "PAYMENT_LINK_SENT")).toHaveLength(2);
  });

  it("rto: confirmed and closed, an earlier booking kept; a re-attempt after it is accepted", async () => {
    const booked = page1[2].awb;
    const r = await call(key, "POST", `/v1/shipments/${booked}/rto`, { reason: "contract" });
    expect(r.json.status).toBe("RTO_CONFIRMED");
    expect(r.json.next_attempt).not.toBeNull();
    const awb = page1[5].awb;
    expect((await call(key, "POST", `/v1/shipments/${awb}/rto`, { reason: "contract" })).json.status).toBe("RTO_CONFIRMED");
    expect((await call(key, "GET", `/v1/ndr?awb=${awb}`)).json.data[0].status).toBe("closed");
    const again = await call(key, "POST", `/v1/shipments/${awb}/reattempt`, { date: goodDate(), slot: "morning", note: "after rto" });
    expect(again.status).toBe(200);
    expect(again.json).toMatchObject({ status: "REATTEMPT_SCHEDULED", next_attempt: { date: goodDate(), slot: "morning" } }); // row 15 undo
  });

  it("opt-out: flag set, NDR open; then every other write is 409 OPTED_OUT; a second opt-out is accepted", async () => {
    const awb = page1[6].awb;
    const r = await call(key, "POST", `/v1/shipments/${awb}/opt-out`, {});
    expect(r.json).toMatchObject({ opted_out: true, status: "NDR" });
    expect((await call(key, "GET", `/v1/ndr?awb=${awb}`)).json.data[0].status).toBe("open");
    const writes: [string, object][] = [
      ["reattempt", { date: goodDate(), slot: "morning", note: "x" }],
      ["address", { line1: "12 AB Road", pincode: "560038" }],
      ["rto", { reason: "x" }],
      ["payment-mode", { mode: "prepaid" }],
    ];
    for (const [op, body] of writes) {
      const w = await call(key, "POST", `/v1/shipments/${awb}/${op}`, body);
      expect([op, w.status, w.json.error.code]).toEqual([op, 409, "OPTED_OUT"]);
    }
    expect((await call(key, "POST", `/v1/shipments/${awb}/opt-out`, {})).status).toBe(200);
  });

  it("validates slot, date window, short line1, untrimmed and unserviceable pincodes, and mode", async () => {
    const awb = page1[7].awb;
    const expectError = async (op: string, body: object, code: string) => {
      const r = await call(key, "POST", `/v1/shipments/${awb}/${op}`, body);
      expect([op, r.status, r.json.error.code]).toEqual([op, 422, code]);
      return r.json.error.message as string;
    };
    await expectError("reattempt", { date: goodDate(), slot: "night", note: "x" }, "BAD_SLOT");
    expect(await expectError("reattempt", { date: istDate(-1), slot: "morning", note: "x" }, "BAD_DATE")).toBe(
      `date must be between ${istDate()} and ${istDate(3)}`,
    );
    await expectError("reattempt", { date: istDate(4), slot: "morning", note: "x" }, "BAD_DATE");
    await expectError("address", { line1: "B-17", city: "Mumbai", pincode: "400013" }, "BAD_ADDRESS");
    await expectError("address", { line1: "12 AB Road", city: "Mumbai", pincode: " 400021" }, "BAD_PINCODE");
    await expectError("address", { line1: "12 AB Road", city: "Mumbai", pincode: "400001" }, "NOT_SERVICEABLE");
    await expectError("payment-mode", { mode: "cod" }, "BAD_MODE");
  });

  it("accepts today with any slot, even one already over (we refuse those ourselves)", async () => {
    if (isSunday(istDate())) return;
    expect((await call(key, "POST", `/v1/shipments/${page1[8].awb}/reattempt`, { date: istDate(), slot: "morning", note: "x" })).status).toBe(200);
  });

  it("idempotency: replay header, the old body for a changed body, keys shared tenant-wide, 422 not stored, one event for parallel sends", async () => {
    const [a, b, c, d] = [page1[10].awb, page1[11].awb, page1[12].awb, page1[13].awb];
    const date = goodDate();
    const k = (n: number) => ({ "idempotency-key": `contract-${n}-${Date.now()}` });
    const k1 = k(1);
    expect((await call(key, "POST", `/v1/shipments/${a}/reattempt`, { date, slot: "evening", note: "k" }, k1)).headers.get("idempotent-replay")).toBeNull();
    const again = await call(key, "POST", `/v1/shipments/${a}/reattempt`, { date, slot: "evening", note: "k" }, k1);
    expect([again.status, again.headers.get("idempotent-replay")]).toEqual([200, "true"]);
    expect((await call(key, "POST", `/v1/shipments/${a}/reattempt`, { date, slot: "morning", note: "k" }, k1)).json.next_attempt.slot).toBe("evening");
    expect((await call(key, "POST", `/v1/shipments/${b}/rto`, { reason: "k" }, k1)).json.awb).toBe(a);
    expect(await events(key, a, "REATTEMPT_SCHEDULED")).toHaveLength(1);
    expect((await call(key, "GET", `/v1/shipments/${b}`)).json.status).toBe("NDR");

    const k2 = k(2);
    expect((await call(key, "POST", `/v1/shipments/${c}/reattempt`, { date: istDate(-1), slot: "evening", note: "k" }, k2)).status).toBe(422);
    const fixed = await call(key, "POST", `/v1/shipments/${c}/reattempt`, { date, slot: "evening", note: "k" }, k2);
    expect([fixed.status, fixed.headers.get("idempotent-replay")]).toEqual([200, null]);

    const k3 = k(3);
    const three = await Promise.all([1, 2, 3].map(() => call(key, "POST", `/v1/shipments/${d}/reattempt`, { date, slot: "morning", note: "k" }, k3)));
    expect(three.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await events(key, d, "REATTEMPT_SCHEDULED")).toHaveLength(1);
  });

  it("sandbox NDRs clone the first seeded NDR, take name, reason and language as given, and land on the last page", async () => {
    const first = page1[0];
    const r = await call(key, "POST", "/v1/sandbox/ndr", { reason_code: "NOPE", language: "hinglish", customer_name: "Contract Test" });
    expect(r.status).toBe(201);
    expect(r.json.awb).toMatch(/^DLVS[0-9A-F]{8}$/);
    expect(r.json.ndr_id).toMatch(/^NDRS[0-9A-F]{8}$/);
    expect(r.json).toMatchObject({
      reason_code: "NOPE",
      brand: first.brand,
      courier_remark: first.courier_remark,
      attempt_no: first.attempt_no,
      cod_amount: first.cod_amount,
      address: first.address,
      items: first.items,
      customer: { name: "Contract Test", phone: first.customer.phone, preferred_language: "hinglish" },
    });
    const total = (await call(key, "GET", "/v1/ndr?page=1")).json.total;
    const last = await call(key, "GET", `/v1/ndr?page=${Math.ceil(total / 50)}`);
    expect(last.json.data.at(-1).awb).toBe(r.json.awb);
    expect((await call(key, "GET", `/v1/shipments/${r.json.awb}`)).json.status).toBe("NDR");
  });

  it("answers the 31st request in a clock minute with 429 and Retry-After", async () => {
    const k = (await send(null, "POST", "/v1/sandbox/tenants", { name: `contract-rate-${Date.now()}` })).json.api_key;
    // Start well inside a minute on both clocks. The TMS ran 1.7 s behind ours (22 Dec): a burst begun in our first
    // seconds straddles its minute boundary, the window resets mid-burst and the 31st call gets a 200.
    const second = now().getUTCSeconds();
    if (second < 5 || second > 40) await wait(((65 - second) % 60) * 1_000 + 500);
    const statuses: number[] = [];
    let last: Res | undefined;
    for (let i = 0; i < 31; i++) {
      last = await send(k, "GET", "/v1/pincodes/560038");
      statuses.push(last.status);
    }
    expect(statuses.slice(0, 30).filter((s) => s !== 200 && s !== 500)).toEqual([]);
    expect([last?.status, last?.json.error.code]).toEqual([429, "RATE_LIMITED"]);
    const retryAfter = Number(last?.headers.get("retry-after"));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
  });

  // Last, because on the mock it moves the clock on to a Thursday (IST), the first day whose window holds a Sunday.
  it("refuses a Sunday inside the window with SUNDAY, not BAD_DATE (live, 24 Dec)", async () => {
    while (!LIVE && new Date(`${istDate()}T00:00:00Z`).getUTCDay() !== 4) offset += 86_400_000;
    const sunday = [0, 1, 2, 3].map((d) => istDate(d)).find(isSunday);
    if (!sunday) return; // live, Monday to Wednesday
    const r = await call(key, "POST", `/v1/shipments/${page1[9].awb}/reattempt`, { date: sunday, slot: "morning", note: "x" });
    expect(r).toMatchObject({ status: 422, json: { error: { code: "SUNDAY", message: "No deliveries on Sunday" } } });
  });
});
