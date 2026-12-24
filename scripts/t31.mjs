// node scripts/t31.mjs --url <site>: must-pass case T31. A turn that waits most of a minute returns valid JSON through
// the public URL. Takes a fresh sandbox key, has the site propose a slot, uses up the key's 30 calls at the start of a
// TMS minute, then confirms, so the turn meets a 429 and waits it out behind the keep-alive. Prints the key's last 4
// characters only. Exit 1 on any failure.
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { url: { type: "string" }, tms: { type: "string" } } });
if (!values.url) {
  console.error("usage: node scripts/t31.mjs --url https://<site>");
  process.exit(2);
}
const SITE = values.url.replace(/\/$/u, "");
const TMS = (values.tms ?? process.env.TMS_BASE_URL ?? "https://d2fx6o52qv8n2b.cloudfront.net").replace(/\/$/u, "");
const WAIT_S = 48; // seconds the confirming turn should spend waiting: inside the 55 s turn budget, so it doesn't give up
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tms = (method, path, key, body) =>
  fetch(TMS + path, {
    method,
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });

async function hook(path, body) {
  const t0 = performance.now();
  const res = await fetch(SITE + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(65_000) });
  const text = await res.text();
  return { status: res.status, ms: Math.round(performance.now() - t0), text };
}

const ist = (plus) => new Date(Date.now() + 330 * 60_000 + plus * 86_400_000).toISOString().slice(0, 10);
const tomorrow = () => (new Date(`${ist(1)}T00:00:00Z`).getUTCDay() === 0 ? ist(2) : ist(1)); // Sunday: Monday

const tenant = await tms("POST", "/v1/sandbox/tenants", null, { name: "dellivery-ndr-rescue-t31" });
const { api_key: key } = await tenant.json();
if (tenant.status !== 201 || !key) throw new Error(`sandbox tenant: ${tenant.status}`);
const ndr = await tms("POST", "/v1/sandbox/ndr", key, { reason_code: "CUSTOMER_NOT_REACHABLE", language: "en", customer_name: "Hosting Test" });
const { awb } = await ndr.json();
if (ndr.status !== 201 || !awb) throw new Error(`sandbox NDR: ${ndr.status}`);
console.log(`site ${SITE}, sandbox key …${key.slice(-4)}, ${awb}`);

const start = await hook("/api/eval/conversations", { awb, tms_api_key: key });
const id = JSON.parse(start.text).conversation_id;
const proposal = await hook(`/api/eval/conversations/${id}/messages`, { text: "Can you deliver tomorrow evening?" });
console.log(`proposal: ${proposal.status} in ${proposal.ms} ms`);

// Burn the key at the start of a minute: 35 reads at once, 30 succeed, the rest get 429 with the TMS's Retry-After.
// Second 3, not 0: this laptop's clock ran 1.7 s ahead of the TMS, and the burn must not straddle its minute.
await sleep(63_000 - (Date.now() % 60_000));
const burn = await Promise.all(Array.from({ length: 35 }, () => tms("GET", `/v1/shipments/${awb}`, key)));
const limited = burn.filter((r) => r.status === 429);
const retryAfter = Math.max(...limited.map((r) => Number(r.headers.get("retry-after") ?? 0)));
console.log(`burn: ${burn.length - limited.length} ok, ${limited.length} limited, Retry-After ${retryAfter} s`);
if (limited.length === 0) throw new Error("the burn never reached the limit");
await sleep(Math.max(0, retryAfter - WAIT_S) * 1000);

const yes = await hook(`/api/eval/conversations/${id}/messages`, { text: "Yes, correct" });
const newlines = yes.text.length - yes.text.trimStart().length;
let reply = null;
try {
  reply = JSON.parse(yes.text);
} catch {
  /* reported below */
}
console.log(`confirm: ${yes.status} in ${(yes.ms / 1000).toFixed(1)} s, ${newlines} keep-alive newlines, valid JSON: ${reply !== null}`);
console.log(`reply: ${(reply?.messages ?? []).map((m) => m.text).join(" | ").slice(0, 200)}`);

// The turn wrote in the next minute and used only a few of its calls: read the result back now. The TMS answers about
// one GET in fifteen with a 500 (docs/tms-contract.md), so a 5xx is retried here as the app retries it.
let read;
for (let i = 0; i < 3; i++) {
  read = await tms("GET", `/v1/shipments/${awb}`, key);
  if (read.status < 500) break;
  await sleep(1000);
}
const ship = await read.json().catch(() => ({}));
const writes = (ship.timeline ?? []).filter((e) => e.event !== "DELIVERY_FAILED").map((e) => e.event);
console.log(`TMS: read ${read.status}, next_attempt ${JSON.stringify(ship.next_attempt)}, events after the failure: ${writes.join(",") || "none"}`);

const problems = [];
if (yes.status !== 200) problems.push(`status ${yes.status}`);
if (reply === null) problems.push("reply is not JSON");
if (yes.ms < 40_000) problems.push(`the turn took ${yes.ms} ms, not most of a minute`);
if (read.status !== 200) problems.push(`the read-back got ${read.status}`);
else if (ship.next_attempt?.date !== tomorrow() || ship.next_attempt?.slot !== "evening") problems.push("TMS not rescheduled to tomorrow evening");
if (new Set(writes).size !== writes.length) problems.push("duplicate events");
console.log(problems.length ? `T31 FAIL: ${problems.join("; ")}` : "T31 PASS");
process.exit(problems.length ? 1 : 0);
