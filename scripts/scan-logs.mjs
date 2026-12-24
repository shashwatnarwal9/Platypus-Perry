// node scripts/scan-logs.mjs <log file> <ndr_events.jsonl>: checks that no customer data reached the production logs.
// Capture the logs first with `fly logs -a dellivery-ndr-rescue > <log file>`, stopped after the run; the pack file
// comes from `npm run fetch-pack`. Looks for the pack's names, phones and street lines, a fresh sandbox tenant's
// seeded names and phones, the names test parcels get (the Customers page's and the simulation's), the phrases smoke types,
// phone-shaped digit runs and key leaks. Prints counts and masked hints only, never a value. Exit 1 on any hit, and on
// a group with nothing to look for (a pack or TMS answer of another shape).
import { readFileSync } from "node:fs";

const [logFile, packFile] = process.argv.slice(2);
const log = readFileSync(logFile, "utf8");
const lower = log.toLowerCase();
const TMS = "https://d2fx6o52qv8n2b.cloudfront.net";

const pack = readFileSync(packFile, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const t = await (await fetch(`${TMS}/v1/sandbox/tenants`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "dellivery-ndr-rescue-logscan" }) })).json();
const seeded = [];
for (const page of [1, 2]) seeded.push(...(await (await fetch(`${TMS}/v1/ndr?status=open&page=${page}&per_page=50`, { headers: { authorization: `Bearer ${t.api_key}` } })).json()).data);

// The test parcels' names: every quoted string in simulate.ts's NAMES (console.ts's TRY_NAME takes the first of each).
const NAMES = [...readFileSync(new URL("../src/server/simulate.ts", import.meta.url), "utf8").match(/const NAMES[^;]+;/u)[0].matchAll(/"([^"]+)"/gu)].map((m) => m[1]);
const digits = (s) => String(s ?? "").replace(/\D/gu, "").slice(-10);
const groups = {
  "pack names": pack.map((n) => n.customer?.name),
  "pack phones": pack.map((n) => digits(n.customer?.phone)),
  "pack street lines": pack.map((n) => n.address?.line1),
  "sandbox seeded names": seeded.map((n) => n.customer?.name),
  "sandbox phones": seeded.map((n) => digits(n.customer?.phone)),
  "test parcel names": NAMES,
  "smoke and test names": ["Smoke Test", "Hosting Test", "Webhook Test"],
  "smoke customer text": ["Shanti Apartments", "Lake View", "Flat 302", "Sector 21", "SBI ATM", "Andheri", "Anna Nagar", "kal shaam", "wapas bhej", "online pay kar", "deliver tomorrow evening", "शिव मंदिर", "கோவில்"],
  "key and header leaks": ["authorization", "bearer ", "api_key", "tms_api_key"],
};
let [hits, empty] = [0, 0];
for (const [name, list] of Object.entries(groups)) {
  const needles = [...new Set(list.filter((s) => typeof s === "string" && s.trim().length >= 4))];
  if (needles.length === 0) empty++;
  const found = needles.filter((s) => lower.includes(s.toLowerCase()));
  hits += found.length;
  console.log(`${name}: ${found.length} of ${needles.length} found${found.length ? ` (e.g. ${found[0].slice(0, 2)}…, ${found[0].length} chars)` : ""}`);
}
const runs = log.match(/(?<![\dA-Fa-f])(?:\+?91[ -]?)?[6-9]\d{9}(?![\dA-Fa-f])/gu) ?? [];
hits += runs.length;
console.log(`phone-shaped digit runs: ${runs.length}${runs.length ? ` (e.g. ${runs[0].slice(0, 3)}…)` : ""}`);
console.log(`${log.split("\n").length} log lines, ${hits === 0 ? "no PII found" : `${hits} hits: look closer`}${empty ? `; ${empty} groups had nothing to look for` : ""}`);
process.exit(hits === 0 && empty === 0 ? 0 : 1);
