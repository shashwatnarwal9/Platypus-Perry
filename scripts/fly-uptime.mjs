// node scripts/fly-uptime.mjs [since]: section 19, "the app has run for 24 hours without stopping, and it polled the
// whole time". Reads /api/health for the uptime, then counts, inside the Fly Machine, the minutes since [since] (default:
// 24 hours ago) in which the live key made a TMS call: tms_rate keeps one row per key and minute and never deletes
// one, and the poll makes a call every minute. Passes with 24 hours of uptime and no gap over two minutes. Needs flyctl.
import { spawnSync } from "node:child_process";

const APP = "dellivery-ndr-rescue";
const since = process.argv[2] ?? new Date(Date.now() - 86_400_000).toISOString();
const health = await (await fetch(`https://${APP}.fly.dev/api/health`, { signal: AbortSignal.timeout(20_000) })).json();
const inMachine = `(async () => {
  const { default: postgres } = await import("/app/node_modules/postgres/src/index.js");
  const sql = postgres(process.env.DATABASE_URL, { max: 1, connect_timeout: 30 });
  const [r] = await sql\`
    select count(*)::int as minutes, min(minute) as first, max(minute) as last,
      coalesce(max(extract(epoch from minute - prev)) / 60, 0)::int as max_gap_min
    from (select minute, lag(minute) over (order by minute) as prev from tms_rate
          where key_hash = (select key_hash from tenants where kind = 'live') and minute >= \${process.argv[2]}::timestamptz) t\`;
  console.log(JSON.stringify(r));
  await sql.end();
})().catch((e) => console.log(JSON.stringify({ error: String(e.message).slice(0, 200) })));`;
const b64 = Buffer.from(inMachine).toString("base64");
const r = spawnSync("fly", ["ssh", "console", "--app", APP, "-C", `node -e "eval(atob(process.argv[1]))" ${b64} ${since}`], { encoding: "utf8" });
const line = (r.stdout ?? "").split("\n").find((l) => l.startsWith("{"));
const poll = line ? JSON.parse(line) : { error: `no answer from the Machine (fly exit ${r.status})` };
const span = poll.first ? Math.round((new Date(poll.last) - new Date(poll.first)) / 60_000) + 1 : 0;
console.log(JSON.stringify({ commit: health.commit, uptime_h: +(health.uptime_s / 3600).toFixed(2), since, ...poll, span_minutes: span }));
const ok = health.uptime_s >= 86_400 && !poll.error && span > 0 && poll.max_gap_min <= 2;
console.log(ok ? "PASS: up 24 hours, polling with no gap over two minutes" : "not yet, or FAIL: see above");
process.exit(ok ? 0 : 1);
