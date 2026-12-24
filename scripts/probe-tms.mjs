// Re-checks docs/tms-contract.md against the live TMS sandbox. Creates two sandbox tenants and paces
// itself under 30 calls a minute per key. Full log (keys redacted) goes to git-ignored data/probe-<time>.json.
// Usage: node scripts/probe-tms.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const BASE = process.env.TMS_BASE_URL ?? "https://d2fx6o52qv8n2b.cloudfront.net";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const toNextMinute = () => sleep(60_000 - (Date.now() % 60_000) + 1500);
const log = [];
const results = [];
const used = new Map(); // key -> { minute, n }

async function spend(key) {
  const minute = () => Math.floor(Date.now() / 60_000);
  if (used.get(key)?.minute !== minute()) used.set(key, { minute: minute(), n: 0 });
  if (used.get(key).n >= 27) {
    await toNextMinute();
    used.set(key, { minute: minute(), n: 0 });
  }
  used.get(key).n++;
}

// pace=false: no budget, no 429 wait (rate-limit test). retry: GETs only, so writes show what really happened.
async function call(key, method, path, body, extraHeaders = {}, { retry = method === "GET", pace = true } = {}) {
  for (let attempt = 1; ; attempt++) {
    if (pace && key) await spend(key);
    const headers = { ...extraHeaders };
    if (key) headers.authorization = `Bearer ${key}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const t0 = performance.now();
    let entry;
    try {
      const res = await fetch(BASE + path, {
        method,
        headers,
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      const text = await res.text();
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        json = text;
      }
      if (json?.api_key) json = { ...json, api_key: `…${json.api_key.slice(-4)}` , _key: json.api_key };
      entry = { method, path, reqBody: body, idemKey: extraHeaders["idempotency-key"], status: res.status, ms: Math.round(performance.now() - t0), attempt, headers: Object.fromEntries(res.headers), body: json };
    } catch (e) {
      entry = { method, path, error: String(e), attempt, ms: Math.round(performance.now() - t0) };
    }
    const { _key, ...logged } = entry.body ?? {};
    log.push(_key ? { ...entry, body: logged } : entry);
    if (pace && entry.status === 429 && attempt < 4) {
      await sleep((Number(entry.headers["retry-after"]) || 5) * 1000 + 500);
      continue;
    }
    if (retry && (entry.error || entry.status >= 500) && attempt < 4) {
      await sleep(300 * attempt);
      continue;
    }
    return entry;
  }
}

function check(name, ok, detail) {
  const verdict = ok === null ? "INFO" : ok ? "PASS" : "FAIL";
  results.push({ name, verdict, detail });
  console.log(`${verdict}  ${name}${detail === undefined ? "" : "  -> " + (typeof detail === "string" ? detail : JSON.stringify(detail))}`);
}

const istNow = () => new Date(Date.now() + 5.5 * 3600_000);
const istDate = (days = 0) => new Date(istNow().getTime() + days * 86_400_000).toISOString().slice(0, 10);
const countEv = (ship, type) => (ship?.timeline ?? []).filter((e) => JSON.stringify(e).includes(type)).length;

try {
  const t = await call(null, "POST", "/v1/sandbox/tenants", { name: `probe-${Date.now()}` }, {}, { retry: true });
  check("tenant: 201 {tenant_id, api_key, ndr_events: 2000}", t.status === 201 && t.body._key && t.body.ndr_events === 2000, { status: t.status, keys: Object.keys(t.body ?? {}).filter((k) => k !== "_key"), ndr_events: t.body?.ndr_events });
  const K = t.body._key;
  if (!K) throw new Error("no tenant key");
  const ship =async (awb) => (await call(K, "GET", `/v1/shipments/${awb}`)).body;
  const ndrStatus = async (awb) => (await call(K, "GET", `/v1/ndr?awb=${awb}`)).body?.data?.[0]?.status;

  // ---- 4.1 reads
  const p1 = await call(K, "GET", "/v1/ndr?status=open&page=1&per_page=100");
  check("per_page silently capped at 50", p1.body.per_page === 50 && p1.body.data.length === 50, { per_page: p1.body.per_page, len: p1.body.data?.length, total: p1.body.total, page: p1.body.page, next_page: p1.body.next_page, envelope: Object.keys(p1.body) });
  check("list items carry no status / opted_out", p1.body.data.every((i) => !("status" in i) && !("opted_out" in i)), Object.keys(p1.body.data[0]));
  const total = p1.body.total;
  const lastPage = Math.ceil(total / 50);
  check("page 1 order", null, { first: p1.body.data[0].ndr_id, last: p1.body.data.at(-1).ndr_id, firstAt: p1.body.data[0].attempted_at, lastAt: p1.body.data.at(-1).attempted_at });
  const pDefault = await call(K, "GET", "/v1/ndr?page=1");
  check("no status param means open", pDefault.body.total === total, { total: pDefault.body.total });
  const pLast = await call(K, "GET", `/v1/ndr?status=open&page=${lastPage}&per_page=50`);
  check("next_page null on the last page", pLast.body.next_page === null, { page: lastPage, len: pLast.body.data?.length, next_page: pLast.body.next_page, lastId: pLast.body.data?.at(-1)?.ndr_id });
  const pPast = await call(K, "GET", `/v1/ndr?status=open&page=${lastPage + 1}&per_page=50`);
  check("page past the end: 200, empty data", pPast.status === 200 && pPast.body.data?.length === 0, { status: pPast.status, len: pPast.body.data?.length });

  const [A1, A2, A3, A4, A5, A6, A7, A8, A9, A10, A11] = p1.body.data.map((i) => i.awb);
  const byAwb = await call(K, "GET", `/v1/ndr?awb=${A1}`);
  check("?awb= gives 0/1 items, with status", byAwb.body.data?.length === 1 && byAwb.body.data[0].status === "open", { len: byAwb.body.data?.length, status: byAwb.body.data?.[0]?.status });
  const unknownAwb = await call(K, "GET", "/v1/ndr?awb=DLVNOPE0000");
  check("unknown AWB: 200, empty data", unknownAwb.status === 200 && unknownAwb.body.data?.length === 0, { status: unknownAwb.status });
  const s1 = await ship(A1);
  check("shipment fields", null, Object.keys(s1));
  check("shipment has no name, phone, language or reason", !["customer", "phone", "name", "preferred_language", "reason_code"].some((k) => k in s1));
  const s404 = await call(K, "GET", "/v1/shipments/NOPE0000");
  check("unknown shipment: 404 NOT_FOUND", s404.status === 404 && s404.body.error?.code === "NOT_FOUND", s404.body);
  for (const [pin, want] of [["400001", false], ["560038", true], ["110001", false], ["641012", true], [s1.address.pincode, null]]) {
    const r = await call(K, "GET", `/v1/pincodes/${pin}`);
    check(`pincode ${pin}${want === null ? " (seeded address)" : ` serviceable=${want}`}`, want === null ? null : r.status === 200 && r.body.valid === true && r.body.serviceable === want, r.body);
  }
  const pin5 = await call(K, "GET", "/v1/pincodes/40001");
  check("5-digit pincode: 200 valid:false", pin5.status === 200 && pin5.body.valid === false, { status: pin5.status, body: pin5.body });
  const pinAlpha = await call(K, "GET", "/v1/pincodes/abcdef");
  check("letters: 404 'No such route'", pinAlpha.status === 404, { status: pinAlpha.status, body: pinAlpha.body });

  // ---- 4.2 writes, 4.3 idempotency
  const [d0, d1, d2, d3] = [0, 1, 2, 3].map((d) => istDate(d));
  const w = (awb, ep, body, key) => call(K, "POST", `/v1/shipments/${awb}/${ep}`, body, key ? { "idempotency-key": key } : {});

  const nk1 = await w(A1, "reattempt", { date: d1, slot: "morning", note: "probe" });
  await w(A1, "reattempt", { date: d1, slot: "morning", note: "probe" });
  check("write 200 body keys", nk1.status === 200, Object.keys(nk1.body ?? {}));
  let s = await ship(A1);
  check("no key: same POST twice gives 2 REATTEMPT_SCHEDULED", countEv(s, "REATTEMPT_SCHEDULED") === 2, s.timeline);
  check("reattempt: status REATTEMPT_SCHEDULED, next_attempt set", s.status === "REATTEMPT_SCHEDULED" && !!s.next_attempt, { status: s.status, next_attempt: s.next_attempt });
  check("reattempt closes the NDR", (await ndrStatus(A1)) === "closed");

  const K1 = `probe-${randomUUID()}`;
  const i1 = await w(A2, "reattempt", { date: d1, slot: "evening", note: "probe" }, K1);
  const i2 = await w(A2, "reattempt", { date: d1, slot: "evening", note: "probe" }, K1);
  check("same key again: 200 + Idempotent-Replay: true", i2.status === 200 && i2.headers["idempotent-replay"] === "true", { first: i1.headers["idempotent-replay"] ?? null, second: i2.headers["idempotent-replay"] });
  const i3 = await w(A2, "reattempt", { date: d2, slot: "morning", note: "probe" }, K1);
  check("same key, different body: 200 with the OLD result", i3.status === 200 && JSON.stringify(i3.body.next_attempt).includes("evening"), i3.body.next_attempt);
  s = await ship(A2);
  check("...one event, TMS still on evening", countEv(s, "REATTEMPT_SCHEDULED") === 1 && JSON.stringify(s.next_attempt).includes("evening"), s.next_attempt);
  const i4 = await w(A3, "reattempt", { date: d1, slot: "afternoon", note: "probe" }, K1);
  check("key reused on another AWB: 200 with the first AWB's data", i4.status === 200 && i4.body.awb === A2, { status: i4.status, sameAwb: i4.body.awb === A2 });
  check("...nothing written on the second AWB", countEv(await ship(A3), "REATTEMPT_SCHEDULED") === 0);
  const i5 = await w(A2, "rto", { reason: "probe" }, K1);
  check("key reused on /rto replays the re-attempt", i5.status === 200 && i5.body.status !== "RTO_CONFIRMED", { status: i5.body.status });

  const K3 = `probe-${randomUUID()}`;
  const par = await Promise.all([1, 2, 3].map(() => w(A4, "reattempt", { date: d2, slot: "afternoon", note: "probe" }, K3)));
  check("3 parallel sends, one key: one event", countEv(await ship(A4), "REATTEMPT_SCHEDULED") === 1, par.map((p) => [p.status, p.headers?.["idempotent-replay"] ?? null]));

  const K2 = `probe-${randomUUID()}`;
  const bad = await w(A10, "reattempt", { date: istDate(4), slot: "morning", note: "probe" }, K2);
  check("+4 days: 422 BAD_DATE", bad.status === 422 && bad.body.error?.code === "BAD_DATE", bad.body);
  // The last day in the window that isn't a Sunday: from Thursday IST, +3 is one.
  const lastGood = [d3, d2].find((d) => new Date(`${d}T00:00:00Z`).getUTCDay() !== 0);
  const fixed = await w(A10, "reattempt", { date: lastGood, slot: "morning", note: "probe" }, K2);
  check("422 not stored: same key works once the body is fixed", fixed.status === 200 && !fixed.headers["idempotent-replay"], { status: fixed.status, replay: fixed.headers["idempotent-replay"] ?? null });
  // From 18:30 UTC to midnight UTC, IST's yesterday is UTC's today: refused means the window follows IST.
  const yest = await w(A11, "reattempt", { date: istDate(-1), slot: "morning", note: "probe" });
  const utcToday = istDate(-1) === new Date().toISOString().slice(0, 10) ? " (UTC's today)" : "";
  check(`yesterday${utcToday}: 422 BAD_DATE`, yest.status === 422 && yest.body.error?.code === "BAD_DATE", yest.body);
  const badSlot = await w(A11, "reattempt", { date: d1, slot: "night", note: "probe" });
  check("slot night: 422 BAD_SLOT", badSlot.status === 422 && badSlot.body.error?.code === "BAD_SLOT", badSlot.body);
  // A Sunday inside the window, when there is one (Thursday to Sunday, IST). Measured 24 Dec: 422 SUNDAY.
  const sunday = [d0, d1, d2, d3].find((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0);
  if (sunday) {
    const sun = await w(A11, "reattempt", { date: sunday, slot: "morning", note: "probe" });
    check(`Sunday ${sunday}: 422 SUNDAY`, sun.status === 422 && sun.body.error?.code === "SUNDAY", sun.body);
  }
  const tm = await w(A11, "reattempt", { date: d0, slot: "morning", note: "probe" });
  check(`today morning accepted at ${istNow().toISOString().slice(11, 16)} IST`, tm.status === 200, tm.status);
  // The contract doesn't say whether an address write keeps an earlier booking; the bot follows each write's answer
  // (afterWrite), so this is recorded, not asserted.
  const kept = await w(A11, "address", { line1: "12 AB Road", landmark: "Temple", pincode: "560038" });
  check("address after a re-attempt: the booking afterwards", null, { booked: tm.status === 200, status: kept.status, shipment: kept.body.status, next_attempt: kept.body.next_attempt });
  const badJson = await call(K, "POST", `/v1/shipments/${A11}/reattempt`, "{bad");
  check("bad JSON: 400 BAD_JSON", badJson.status === 400 && badJson.body.error?.code === "BAD_JSON", badJson.body);
  const unauth = await call("nope", "GET", "/v1/ndr?page=1", undefined, {}, { pace: false });
  check("bad key: 401 UNAUTHORIZED", unauth.status === 401 && unauth.body.error?.code === "UNAUTHORIZED", unauth.body);

  const s5 = await ship(A5);
  const short = await w(A5, "address", { line1: "B-17", landmark: "SBI ATM", city: s5.address.city, pincode: "560038" });
  check("line1 'B-17': 422, message 'line1 is required'", short.status === 422, short.body);
  const sp = await w(A5, "address", { line1: "12 AB Road", landmark: "Temple", city: "Bengaluru", pincode: " 400021" });
  check("pincode ' 400021': 422 BAD_PINCODE", sp.status === 422 && sp.body.error?.code === "BAD_PINCODE", sp.body);
  const ns = await w(A5, "address", { line1: "12 AB Road", landmark: "Temple", city: "Delhi", pincode: "110001" });
  check("unserviceable pincode: 422 NOT_SERVICEABLE", ns.status === 422 && ns.body.error?.code === "NOT_SERVICEABLE", ns.body);
  const ok12 = await w(A5, "address", { line1: "12 AB", pincode: "560038" });
  check("'12 AB' passes; no city keeps old city; no landmark gives null", ok12.status === 200 && ok12.body.address?.city === s5.address.city && ok12.body.address?.landmark == null, { status: ok12.status, address: ok12.body.address });
  const mism = await w(A5, "address", { line1: "Flat 302, Shanti Apartments", landmark: "SBI ATM", city: "Chennai", pincode: "400099" });
  check("city that doesn't match the pincode: accepted", mism.status === 200, mism.body.address);
  s = await ship(A5);
  check("address: status still NDR, next_attempt null", s.status === "NDR" && s.next_attempt == null, { status: s.status, next_attempt: s.next_attempt, events: s.timeline?.map((e) => e.type ?? e.event) });
  check("address leaves the NDR open", (await ndrStatus(A5)) === "open");

  const pm1 = await w(A6, "payment-mode", { mode: "prepaid" });
  check("prepaid: PREPAID_PENDING + payment_link, status NDR", pm1.status === 200 && pm1.body.payment_mode === "PREPAID_PENDING" && !!pm1.body.payment_link && pm1.body.status === "NDR", { payment_mode: pm1.body.payment_mode, status: pm1.body.status, link: pm1.body.payment_link });
  const pm2 = await w(A6, "payment-mode", { mode: "prepaid" });
  check("second prepaid switch accepted", pm2.status === 200, { sameLink: pm2.body.payment_link === pm1.body.payment_link });
  const pmCod = await w(A6, "payment-mode", { mode: "cod" });
  check("mode cod: 422 BAD_MODE", pmCod.status === 422 && pmCod.body.error?.code === "BAD_MODE", pmCod.body);
  s = await ship(A6);
  check("2 PAYMENT_LINK_SENT events, payment_link on the shipment", countEv(s, "PAYMENT_LINK_SENT") === 2 && !!s.payment_link, { n: countEv(s, "PAYMENT_LINK_SENT") });
  check("prepaid leaves the NDR open", (await ndrStatus(A6)) === "open");

  await w(A7, "reattempt", { date: d1, slot: "morning", note: "probe" });
  const r1 = await w(A7, "rto", { reason: "probe" });
  check("rto: RTO_CONFIRMED, earlier next_attempt not cleared", r1.status === 200 && r1.body.status === "RTO_CONFIRMED" && !!r1.body.next_attempt, { status: r1.body.status, next_attempt: r1.body.next_attempt });
  const r2 = await w(A7, "rto", { reason: "probe" });
  const r3 = await w(A7, "reattempt", { date: d2, slot: "evening", note: "probe" });
  s = await ship(A7);
  check("second rto and a re-attempt after rto: both accepted", r2.status === 200 && r3.status === 200, { status: s.status, rtoEvents: countEv(s, "RTO_CONFIRMED") });
  check("rto closes the NDR", (await ndrStatus(A7)) === "closed");

  await w(A8, "reattempt", { date: d1, slot: "afternoon", note: "probe" });
  const o1 = await w(A8, "opt-out", {});
  check("opt-out: opted_out, status unchanged, booking survives", o1.status === 200 && o1.body.opted_out === true && o1.body.status === "REATTEMPT_SCHEDULED" && !!o1.body.next_attempt, { status: o1.body.status, next_attempt: o1.body.next_attempt });
  for (const [ep, body, claimed] of [
    ["reattempt", { date: d2, slot: "morning", note: "probe" }, true],
    ["address", { line1: "12 AB Road", landmark: "Temple", city: "Mumbai", pincode: "400099" }, true],
    ["rto", { reason: "probe" }, true],
    ["payment-mode", { mode: "prepaid" }, false],
  ]) {
    const r = await w(A8, ep, body);
    check(`${ep} after opt-out: 409 OPTED_OUT${claimed ? "" : " (not claimed)"}`, claimed ? r.status === 409 && r.body.error?.code === "OPTED_OUT" : null, { status: r.status, body: r.status === 200 ? "200" : r.body });
  }
  const o2 = await w(A8, "opt-out", {});
  check("second opt-out accepted", o2.status === 200, o2.status);
  await w(A9, "opt-out", {});
  const n9 = (await call(K, "GET", `/v1/ndr?awb=${A9}`)).body.data?.[0];
  check("opt-out leaves the NDR open; NDR item shows no opt-out", n9?.status === "open" && !("opted_out" in n9), n9 && Object.keys(n9));

  // ---- 4.5 sandbox NDRs
  const sb1 = await call(K, "POST", "/v1/sandbox/ndr", { reason_code: "COD_NOT_READY", language: "ta", customer_name: "Probe Customer" });
  check("sandbox ndr: 201", sb1.status === 201, sb1.body);
  const sb2 = await call(K, "POST", "/v1/sandbox/ndr", { reason_code: "NOPE", language: "hinglish", customer_name: "Probe Two" });
  check("sandbox ndr: reason NOPE and language hinglish accepted", sb2.status === 201, { status: sb2.status });
  const p1b = await call(K, "GET", "/v1/ndr?status=open&page=1&per_page=50");
  check("open total fell after closing writes", p1b.body.total < total, { before: total, after: p1b.body.total });
  const last2 = await call(K, "GET", `/v1/ndr?status=open&page=${Math.ceil(p1b.body.total / 50)}&per_page=50`);
  const made = (last2.body.data ?? []).filter((i) => i.customer?.name?.startsWith("Probe"));
  check("new NDRs are appended to the last page", made.length === 2, { lastPageLen: last2.body.data?.length });
  check("sandbox clones", null, made.map((f) => ({ ndr_id: f.ndr_id, awb: f.awb, awbPattern: /^DLVS[0-9A-F]{8}$/.test(f.awb), reason: f.reason_code, lang: f.customer.preferred_language, samePhone: f.customer.phone === p1.body.data[0].customer?.phone, city: f.address.city, pincode: f.address.pincode, brand: f.brand, remark: f.courier_remark, attempt: f.attempt_no, item: f.items?.[0]?.name })));
  const closed = await call(K, "GET", "/v1/ndr?status=closed&page=1");
  check("status=closed lists closed NDRs", closed.status === 200 && closed.body.total > 0, { total: closed.body.total, itemHasStatus: !!closed.body.data?.[0] && "status" in closed.body.data[0] });

  // ---- 4.4 rate limit, on its own key
  const t2 = await call(null, "POST", "/v1/sandbox/tenants", { name: `probe-rl-${Date.now()}` }, {}, { retry: true });
  const KR = t2.body._key;
  await toNextMinute();
  const statuses = [];
  for (let i = 0; i < 35; i++) {
    const r = await call(KR, "GET", "/v1/pincodes/560038", undefined, {}, { retry: false, pace: false });
    statuses.push(r.status ?? "ERR");
    if (r.status === 429) {
      check(`429 on request ${i + 1} of the minute, with Retry-After`, i === 30 && !!r.headers["retry-after"], { retryAfter: r.headers["retry-after"], body: r.body, statuses: statuses.join(",") });
      break;
    }
  }
  await toNextMinute();
  const after = await call(KR, "GET", "/v1/pincodes/560038", undefined, {}, { pace: false });
  check("quota resets at the next clock minute", after.status === 200, after.status);
} catch (e) {
  console.error("probe aborted:", e);
  process.exitCode = 1;
} finally {
  const names = new Set(log.flatMap((e) => Object.keys(e.headers ?? {})));
  check("no remaining-quota headers", ![...names].some((h) => /ratelimit|remaining/i.test(h)), [...names].sort().join(" "));
  const gets = log.filter((e) => e.method === "GET");
  const writes = log.filter((e) => e.method === "POST" && e.path.startsWith("/v1/shipments"));
  const bad = (arr) => arr.filter((e) => e.error || e.status >= 500);
  const ms = log.filter((e) => !e.error).map((e) => e.ms).sort((a, b) => a - b);
  console.log(`\nGET 5xx/network: ${bad(gets).length}/${gets.length} ${JSON.stringify(bad(gets).map((e) => [e.status ?? e.error, e.body?.error?.code]))}`);
  console.log(`write 5xx/network: ${bad(writes).length}/${writes.length}`);
  console.log(`latency p50 ${ms[Math.floor(ms.length / 2)]} ms, p95 ${ms[Math.floor(ms.length * 0.95)]} ms, calls ${log.length}`);
  console.log(`FAIL count: ${results.filter((r) => r.verdict === "FAIL").length}`);
  const dir = join(import.meta.dirname, "..", "data");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `probe-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, JSON.stringify({ base: BASE, at: new Date().toISOString(), results, log }, null, 2));
  console.log(`log: ${file}`);
}
