// `npm run simulate [-- --count N --pause-ms M]`: plays N of the pilot pack's sample conversations
// (default 10, a different reason or language each) through the real pipeline, tagged `simulated`, on the console's
// TMS account (TMS_API_KEY), so the console has something to show. Background priority: TMS calls in the
// 12-a-minute tier, model calls only while the minute has used fewer than 12 of the shared budget, so customers and
// openers go first. Run it against the app's own database (the budgets live there). On Fly:
// `fly ssh console -C "node dist/simulate.js --count 10"`.
// `npm run simulate -- --queue [--limit N]` makes no parcels: it plays the customer on those already waiting in the
// queue until each is booked, 20 TMS calls a minute, so visitors keep 10. Stop it any time and run it again.
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { parseArgs } from "node:util";
import { fromEnv, tenantFor, wire } from "./server/app.js";
import { db, sql } from "./server/db.js";
import { llmFromEnv } from "./server/llm.js";
import { log } from "./server/log.js";
import { pick, playQueue, type Sample, simulate } from "./server/simulate.js";

const env = process.env;
const { values } = parseArgs({ options: { count: { type: "string", default: "10" }, "pause-ms": { type: "string", default: "4000" }, queue: { type: "boolean", default: false }, limit: { type: "string" } } });
if (!db || !env.TMS_API_KEY) {
  console.error("simulate needs DATABASE_URL and TMS_API_KEY, the same as the app (README, Setup).");
  process.exit(1);
}
const rows = readFileSync(new URL("../test/fixtures/sample_conversations.jsonl", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l) as Sample);
// The model's budget is shared in Postgres: a lower limit means this process calls only while the minute has room.
env.LLM_RPM = String(Math.min(12, Number(env.LLM_RPM ?? 36)));
const engine = wire({ db, ...fromEnv(env), llm: llmFromEnv(db), owner: `simulate:${hostname()}:${process.pid}`, priority: values.queue ? "outreach" : "background" });
try {
  const tenant = await tenantFor(db, env.TMS_API_KEY, "live");
  if (values.queue) log("simulate_done", await playQueue(engine, tenant, rows, { limit: Number(values.limit) || undefined }));
  else {
    const done = await simulate(engine, tenant, pick(rows, Math.max(1, Number(values.count) || 10)), { pauseMs: Math.max(0, Number(values["pause-ms"]) || 0) });
    log("simulate_done", { conversations: done.length });
  }
} finally {
  await sql?.end();
}
