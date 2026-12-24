import { hostname } from "node:os";
import { createApp, fromEnv, type Job, serveApp, tenantFor, wire } from "./app.js";
import { runCalls, type VoiceCfg } from "./calls.js";
import { db, sql } from "./db.js";
import { runDue } from "./engine.js";
import { type OutreachMode, outreach, pollJob, sweep } from "./feed.js";
import { llmFromEnv } from "./llm.js";
import { log } from "./log.js";
import { deliver, telegramClient } from "./telegram.js";
import { e164, twilio } from "./voice.js";

if (!db) {
  log("no_database", { hint: "set DATABASE_URL" });
  process.exit(1);
}
const env = process.env;
const owner = `${env.FLY_MACHINE_ID ?? hostname()}:${process.pid}`;
// Ring Rescue (the calls brief), with TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN: a call to a customer still silent 30 min
// after the reminder. Twilio reaches us at VOICE_PUBLIC_URL, the Fly app's own address by default. Only numbers on
// VOICE_ALLOWED_NUMBERS (default: VOICE_TEST_TO) are dialled, besides the number a tester types for their own test call;
// both are read when a call is placed, never stored.
// VOICE_TRIAL_UNSIGNED=true takes a trial account's unsigned TwiML fetches (docs/runbook.md).
const numbers = (s: string | undefined) => (s ?? "").split(",").flatMap((n) => e164(n.trim()) ?? []);
const voice: VoiceCfg | undefined =
  env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN
    ? {
        provider: twilio({ accountSid: env.TWILIO_ACCOUNT_SID, authToken: env.TWILIO_AUTH_TOKEN, from: env.TWILIO_FROM_NUMBER }),
        publicUrl: (env.VOICE_PUBLIC_URL ?? (env.FLY_APP_NAME ? `https://${env.FLY_APP_NAME}.fly.dev` : `http://localhost:${env.PORT ?? 8080}`)).replace(/\/+$/u, ""),
        testTo: () => e164(process.env.VOICE_TEST_TO),
        allowed: () => new Set(numbers(process.env.VOICE_ALLOWED_NUMBERS || process.env.VOICE_TEST_TO)),
        unsignedTwiml: env.VOICE_TRIAL_UNSIGNED === "true",
      }
    : undefined;
const { tmsUrl, cfg } = fromEnv(env);
const engine = wire({ db, tmsUrl, cfg: { ...cfg, ...(voice ? { callAfterMin: 30 } : {}) }, llm: llmFromEnv(db), owner });
// The live demo tenant (TMS_API_KEY) gets the feed and outreach. A key the eval hook registered first stays an eval
// tenant, and an eval tenant never gets either (section 8).
const live = env.TMS_API_KEY ? await tenantFor(db, env.TMS_API_KEY, "live") : null;
const outreachMode: OutreachMode = env.OUTREACH_MODE === "off" || env.OUTREACH_MODE === "all" ? env.OUTREACH_MODE : "fresh";
const jobs: Job[] = [{ name: "due", everyMs: 15_000, run: () => runDue(engine) }];
if (voice) jobs.push({ name: "calls", everyMs: 5_000, run: () => runCalls(engine, voice) });
if (live?.kind === "live") {
  const feed = { db, tms: engine.tms(live), tenantId: live.id, now: engine.now };
  jobs.push(
    { name: "poll", everyMs: 60_000, run: pollJob(feed) },
    { name: "outreach", everyMs: 30_000, run: () => outreach(engine, live, { mode: outreachMode, max: 5 }) },
    { name: "sweep", everyMs: 3_600_000, run: () => sweep(feed) },
  );
}

// UI §6: Telegram, with TELEGRAM_BOT_TOKEN. On Fly the bot's webhook points here; anywhere else setup only checks the
// token, so a developer's run never takes the bot's updates away from production. Setup runs on every Machine (each
// needs the bot's name for the Customers page's link) and again each minute until it works; the outbox, every 2 s, on one.
const telegram = env.TELEGRAM_BOT_TOKEN ? telegramClient(env.TELEGRAM_BOT_TOKEN) : null;
if (telegram) {
  const hookUrl = env.FLY_APP_NAME ? `https://${env.FLY_APP_NAME}.fly.dev/api/telegram/webhook` : null;
  const setup = async () => {
    if (!(await telegram.setup(hookUrl))) setTimeout(setup, 60_000).unref();
  };
  void setup();
  jobs.push({
    name: "telegram",
    everyMs: 2_000,
    run: async () => {
      if (telegram.username) await deliver(engine, telegram);
    },
  });
}

// The console (section 12). Without SESSION_SECRET, every desk gets a new name at each restart.
if (!env.SESSION_SECRET) log("session_secret_missing", { hint: "set SESSION_SECRET, or desk names change at each restart" });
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
  telegram: telegram ?? undefined,
  voice,
  console: {
    sessionSecret: env.SESSION_SECRET,
    liveTenantId: live?.kind === "live" ? live.id : undefined,
    secure: env.NODE_ENV === "production",
    listen: pg ? async (onId) => (await pg.listen("console", onId)).unlisten : undefined,
    goLiveAt: env.GO_LIVE_AT ? new Date(env.GO_LIVE_AT) : undefined,
    outreachMode,
    usdInr: Number(env.USD_INR) || undefined,
    voice,
  },
});

const running = serveApp(app, Number(env.PORT ?? 8080), db, jobs, owner, (port) => {
  ready = true;
  log("listening", { port, hooks: env.EVAL_HOOKS_ENABLED === "true", llm: engine.llm !== null, live_tenant: live?.kind === "live" ? live.keyLast4 : null, outreach: outreachMode, webhook: Boolean(env.WEBHOOK_SECRET), telegram: telegram !== null, calls: Boolean(voice), voice_unsigned: voice?.unsignedTwiml ?? false });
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
