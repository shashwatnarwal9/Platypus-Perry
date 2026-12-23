// npm run smoke -- --url <site>: section 14.4. Creates a sandbox tenant and fresh sandbox NDRs on the live TMS, runs
// 12 conversations in four languages through the site's eval hooks (one with a pincode from another city), checks
// that each answer has exactly section 2's fields, then reads each shipment back from the TMS. Prints the key's last 4
// characters only. Exit 1 on any failure.
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { url: { type: "string" }, tms: { type: "string" } } });
if (!values.url) {
  console.error("usage: npm run smoke -- --url https://<site>");
  process.exit(2);
}
const SITE = values.url.replace(/\/$/u, "");
const TMS = (values.tms ?? process.env.TMS_BASE_URL ?? "https://d2fx6o52qv8n2b.cloudfront.net").replace(/\/$/u, "");
const DEV = /[\u0900-\u097F]/u;
const TAM = /[\u0B80-\u0BFF]/u;

// The TMS allows 30 calls a minute per key, shared with the site under test: obey Retry-After.
async function tms(method, path, key, body) {
  for (let i = 0; i < 6; i++) {
    const res = await fetch(TMS + path, {
      method,
      headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, (Number(res.headers.get("retry-after") ?? 30) + 1) * 1000));
      continue;
    }
    if (res.status >= 500) {
      await new Promise((r) => setTimeout(r, 1000));
      continue;
    }
    return { status: res.status, body: await res.json().catch(() => null) };
  }
  throw new Error(`TMS ${method} ${path}: no answer after retries`);
}

// The hooks may stream newlines first (keep-alive); JSON.parse skips leading whitespace.
async function hook(path, body) {
  const t0 = performance.now();
  const res = await fetch(SITE + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(65_000) });
  const text = await res.text();
  return { status: res.status, ms: Math.round(performance.now() - t0), body: text.trim() ? JSON.parse(text) : null };
}

// Section 2: exactly {"conversation_id", "messages": [{"text"}]} from a start and {"messages": [{"text"}]} from a message.
const shape = (body, top) => {
  const keys = Object.keys(body ?? {}).sort().join(",");
  const odd = (Array.isArray(body?.messages) ? body.messages : []).find((m) => Object.keys(m).join(",") !== "text" || typeof m.text !== "string");
  return keys === top && Array.isArray(body.messages) && !odd ? null : `shape {${keys}}${odd ? `, a message {${Object.keys(odd).join(",")}}` : ""}`;
};

const ist = (plus) => new Date(Date.now() + 330 * 60_000 + plus * 86_400_000).toISOString().slice(0, 10);
const tomorrow = () => (new Date(`${ist(1)}T00:00:00Z`).getUTCDay() === 0 ? ist(2) : ist(1)); // Sunday: the counter-proposal is Monday

const CASES = [
  { lang: "en", reason: "CUSTOMER_NOT_REACHABLE", turns: ["Can you deliver tomorrow evening?", "Yes, correct"], want: (s) => s.next_attempt?.date === tomorrow() && s.next_attempt?.slot === "evening" },
  { lang: "en", reason: "ADDRESS_ISSUE", turns: ["The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038", "Yes, correct"], want: (s) => s.address?.pincode === "560038" && /shanti/iu.test(s.address?.line1 ?? "") },
  { lang: "en", reason: "CUSTOMER_NOT_REACHABLE", turns: ["STOP"], want: (s) => s.opted_out === true },
  { lang: "hinglish", reason: "CUSTOMER_NOT_REACHABLE", turns: ["kal shaam ko bhej do", "haan sahi hai"], want: (s) => s.next_attempt?.date === tomorrow() && s.next_attempt?.slot === "evening" },
  { lang: "hinglish", reason: "COD_NOT_READY", turns: ["Cash nahi tha, online pay kar dunga", "Haan sahi hai"], want: (s) => /PREPAID/u.test(s.payment_mode ?? "") },
  { lang: "hinglish", reason: "CUSTOMER_REFUSED", turns: ["Mujhe nahi chahiye, wapas bhej do", "Haan sahi hai"], want: (s) => s.status === "RTO_CONFIRMED" },
  { lang: "hi", reason: "CUSTOMER_NOT_REACHABLE", turns: ["कल सुबह भेज दीजिए", "हाँ, सही है"], want: (s) => s.next_attempt?.date === tomorrow() && s.next_attempt?.slot === "morning" },
  { lang: "hi", reason: "ADDRESS_ISSUE", turns: ["पता: Flat 12, Lake View Apartments, Andheri East, शिव मंदिर के पास, पिनकोड 400099", "हाँ, सही है"], want: (s) => s.address?.pincode === "400099" },
  { lang: "hi", reason: "COD_NOT_READY", turns: ["नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?", "हाँ, सही है"], want: (s) => /PREPAID/u.test(s.payment_mode ?? "") },
  { lang: "ta", reason: "CUSTOMER_NOT_REACHABLE", turns: ["நாளை மாலை வாருங்கள்", "ஆம், சரி"], want: (s) => s.next_attempt?.date === tomorrow() && s.next_attempt?.slot === "evening" },
  { lang: "ta", reason: "ADDRESS_ISSUE", turns: ["முகவரி: Flat 7, Lake View Apartments, Anna Nagar, கோவில் அருகில், 600020", "ஆம், சரி"], want: (s) => s.address?.pincode === "600020" },
  { lang: "ta", reason: "CUSTOMER_NOT_REACHABLE", turns: ["STOP"], want: (s) => s.opted_out === true },
];

const tenant = await tms("POST", "/v1/sandbox/tenants", null, { name: "dellivery-ndr-rescue-smoke" });
const key = tenant.body?.api_key;
if (tenant.status !== 201 || !key) throw new Error(`sandbox tenant: ${tenant.status}`);
console.log(`site ${SITE}, TMS ${TMS}, sandbox key …${key.slice(-4)}`);

let failed = 0;
const latencies = [];
for (const [i, c] of CASES.entries()) {
  const problems = [];
  const ndr = await tms("POST", "/v1/sandbox/ndr", key, { reason_code: c.reason, language: c.lang, customer_name: "Smoke Test" });
  const awb = ndr.body?.awb;
  if (ndr.status !== 201 || !awb) throw new Error(`sandbox NDR: ${ndr.status}`);
  const start = await hook("/api/eval/conversations", { awb, tms_api_key: key });
  latencies.push(start.ms);
  if (start.status !== 200 || !start.body?.conversation_id) problems.push(`start ${start.status} ${JSON.stringify(start.body?.error ?? null)}`);
  else if (shape(start.body, "conversation_id,messages")) problems.push(`start ${shape(start.body, "conversation_id,messages")}`);
  let replies = start.body?.messages ?? [];
  for (const text of start.body?.conversation_id ? c.turns : []) {
    const r = await hook(`/api/eval/conversations/${start.body.conversation_id}/messages`, { text });
    latencies.push(r.ms);
    if (r.status !== 200) problems.push(`message ${r.status}`);
    else if (shape(r.body, "messages")) problems.push(`message ${shape(r.body, "messages")}`);
    replies = r.body?.messages ?? [];
    if (replies.length === 0) problems.push(`no reply to "${text}"`);
  }
  const last = replies.map((m) => m.text).join(" ");
  const script = c.lang === "hi" ? DEV : c.lang === "ta" ? TAM : null;
  if (script && !script.test(last)) problems.push(`reply not in ${c.lang} script: ${last.slice(0, 80)}`);
  if (!script && (DEV.test(last) || TAM.test(last))) problems.push(`reply not in Latin letters: ${last.slice(0, 80)}`);
  const ship = await tms("GET", `/v1/shipments/${awb}`, key);
  if (!c.want(ship.body ?? {})) problems.push(`TMS state: ${JSON.stringify({ status: ship.body?.status, next_attempt: ship.body?.next_attempt, pincode: ship.body?.address?.pincode, payment_mode: ship.body?.payment_mode, opted_out: ship.body?.opted_out })}`);
  const writes = (ship.body?.timeline ?? []).filter((e) => e.event !== "DELIVERY_FAILED").map((e) => e.event);
  if (new Set(writes).size !== writes.length) problems.push(`duplicate events: ${writes.join(",")}`);
  failed += problems.length > 0 ? 1 : 0;
  console.log(`${problems.length ? "FAIL" : "PASS"} ${String(i + 1).padStart(2)} ${c.lang.padEnd(8)} ${c.reason.padEnd(22)} ${awb} ${problems.join("; ")}`);
}
latencies.sort((a, b) => a - b);
console.log(`\n${CASES.length - failed}/${CASES.length} passed. Hook latency p50 ${latencies[Math.floor(latencies.length / 2)]} ms, max ${latencies.at(-1)} ms.`);
process.exit(failed ? 1 : 0);
