import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { createApp, type Job, serveApp, tenantFor, wire } from "./app.js";
import { db, sql } from "./db.js";
import { runDue } from "./engine.js";
import { type OutreachMode, outreach, pollJob, sweep } from "./feed.js";
import { jsonKeepAlive } from "./keepalive.js";
import { llmFromEnv } from "./llm.js";
import { log } from "./log.js";

if (!db) {
  log("no_database", { hint: "set DATABASE_URL" });
  process.exit(1);
}
const env = process.env;
const owner = `${env.FLY_MACHINE_ID ?? hostname()}:${process.pid}`;
const engine = wire({
  db,
  tmsUrl: env.TMS_BASE_URL ?? "https://d2fx6o52qv8n2b.cloudfront.net",
  llm: llmFromEnv(db),
  owner,
  cfg: {
    reminderAfterMin: Number(env.REMINDER_AFTER_MIN ?? 60),
    handoffAfterMin: Number(env.HANDOFF_AFTER_MIN ?? 60),
    rtoUndoMin: Number(env.RTO_UNDO_MIN ?? 30),
    turnBudgetMs: Number(env.TURN_BUDGET_MS ?? 55_000),
  },
});
// The live demo tenant (TMS_API_KEY) gets the feed and outreach. A key the eval hook registered first stays an eval
// tenant, and an eval tenant never gets either (section 8).
const live = env.TMS_API_KEY ? await tenantFor(db, env.TMS_API_KEY, "live") : null;
const outreachMode: OutreachMode = env.OUTREACH_MODE === "off" || env.OUTREACH_MODE === "all" ? env.OUTREACH_MODE : "fresh";
const jobs: Job[] = [{ name: "due", everyMs: 15_000, run: () => runDue(engine) }];
if (live?.kind === "live") {
  const feed = { db, tms: engine.tms(live), tenantId: live.id, now: engine.now };
  jobs.push(
    { name: "poll", everyMs: 60_000, run: pollJob(feed) },
    { name: "outreach", everyMs: 30_000, run: () => outreach(engine, live, { mode: outreachMode, max: 5 }) },
    { name: "sweep", everyMs: 3_600_000, run: () => sweep(feed) },
  );
}

// The console (section 12). Without SESSION_SECRET, sign-ins last until the next restart.
if (!env.SESSION_SECRET) log("session_secret_missing", { hint: "set SESSION_SECRET, or sign-ins end at each restart" });
const pg = sql;

let ready = false;
let kick: (name: string) => boolean = () => false;
const app = createApp({
  engine,
  hooks: env.EVAL_HOOKS_ENABLED === "true",
  ready: () => ready,
  commit: env.GIT_COMMIT ?? "dev",
  startedAt: new Date(),
  webhookSecret: env.WEBHOOK_SECRET,
  doorbell: () => void kick("poll"),
  console: {
    sessionSecret: env.SESSION_SECRET ?? randomBytes(32).toString("hex"),
    opsPassword: env.OPS_PASSWORD,
    liveTenantId: live?.kind === "live" ? live.id : undefined,
    secure: env.NODE_ENV === "production",
    listen: pg ? async (onId) => (await pg.listen("console", onId)).unlisten : undefined,
    kickDue: () => void kick("due"),
    goLiveAt: env.GO_LIVE_AT ? new Date(env.GO_LIVE_AT) : undefined,
    outreachMode,
  },
});

// TEMPORARY, Gate 0 only: measures what Fly's proxy does to a request that stays silent. Remove after.
app.app.get("/slow", (c) => {
  const seconds = Math.min(Number(c.req.query("s") ?? 55) || 0, 120);
  const work = new Promise((resolve) => setTimeout(() => resolve({ slept_s: seconds }), seconds * 1000));
  return c.req.query("keepalive") === "1" ? jsonKeepAlive(work) : work.then((v) => c.json(v as object));
});

const running = serveApp(app, Number(env.PORT ?? 8080), db, jobs, owner, (port) => {
  ready = true;
  log("listening", { port, hooks: env.EVAL_HOOKS_ENABLED === "true", llm: engine.llm !== null, live_tenant: live?.kind === "live" ? live.keyLast4 : null, outreach: outreachMode, webhook: Boolean(env.WEBHOOK_SECRET) });
});
kick = running.kick;

// Fly sends SIGTERM and waits kill_timeout (90 s): stop the jobs and new requests, let running turns finish, exit.
process.on("SIGTERM", async () => {
  ready = false;
  log("sigterm");
  setTimeout(() => process.exit(1), 85_000).unref();
  await running.shutdown();
  await sql?.end({ timeout: 5 });
  process.exit(0);
});
