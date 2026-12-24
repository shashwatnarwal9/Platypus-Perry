// Section 17: stage the app's secrets on Fly without printing any of them.
// Usage: node --env-file=.env scripts/fly-secrets.mjs [--app dellivery-ndr-rescue]
// - LLM_API_KEY comes from .env (typed by the user) and is always staged.
// - TMS_API_KEY (the live demo tenant): from .env if set; else kept if Fly has it; else a new sandbox tenant is made.
// - APP_ENCRYPTION_KEY, SESSION_SECRET, WEBHOOK_SECRET: random, and only if Fly doesn't have them yet. Never rotate
//   APP_ENCRYPTION_KEY: stored TMS keys would become unreadable.
// - TELEGRAM_BOT_TOKEN (optional, UI §6): from the environment if set; else Fly keeps what it has.
// - Ring Rescue (optional): TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER, VOICE_TEST_TO and
//   VOICE_TRIAL_UNSIGNED, the same way. On a trial: VOICE_TRIAL_UNSIGNED=true node --env-file=.env scripts/fly-secrets.mjs
// - DATABASE_URL is set by `fly mpg attach`, not here.
// --stage: setting a secret must not restart the running app; the next deploy picks them up.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { app: { type: "string", default: "dellivery-ndr-rescue" } } });
const app = values.app;
const fly = (args, input) => spawnSync("fly", args, { input, encoding: "utf8", stdio: [input ? "pipe" : "ignore", "pipe", "pipe"] });

const list = fly(["secrets", "list", "--app", app, "--json"]);
if (list.status !== 0) {
  console.error(`fly secrets list failed (is flyctl installed and signed in, and does ${app} exist?)`);
  process.exit(1);
}
const have = new Set(JSON.parse(list.stdout || "[]").map((s) => s.Name ?? s.name));
const random = () => randomBytes(32).toString("base64url");
const staged = {};

if (!process.env.LLM_API_KEY) {
  console.error("LLM_API_KEY is not in .env: run with node --env-file=.env");
  process.exit(1);
}
staged.LLM_API_KEY = process.env.LLM_API_KEY;
for (const name of ["APP_ENCRYPTION_KEY", "SESSION_SECRET", "WEBHOOK_SECRET"]) if (!have.has(name)) staged[name] = random();
if (process.env.TELEGRAM_BOT_TOKEN) staged.TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
for (const name of ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM_NUMBER", "VOICE_TEST_TO", "VOICE_TRIAL_UNSIGNED"]) if (process.env[name]) staged[name] = process.env[name];
if (process.env.TMS_API_KEY) staged.TMS_API_KEY = process.env.TMS_API_KEY;
else if (!have.has("TMS_API_KEY")) {
  const base = process.env.TMS_BASE_URL ?? "https://d2fx6o52qv8n2b.cloudfront.net";
  const res = await fetch(`${base}/v1/sandbox/tenants`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "dellivery-ndr-rescue-live" }) });
  const body = await res.json().catch(() => null);
  if (res.status !== 201 || !body?.api_key) {
    console.error(`could not create the live demo tenant: ${res.status}`);
    process.exit(1);
  }
  staged.TMS_API_KEY = body.api_key;
}

const lines = Object.entries(staged).map(([k, v]) => `${k}=${v}`).join("\n");
const r = fly(["secrets", "import", "--stage", "--app", app], `${lines}\n`);
if (r.status !== 0) {
  console.error(`fly secrets import failed with exit code ${r.status}`); // its output may echo values: not shown
  process.exit(1);
}
console.log(`staged on ${app}: ${Object.keys(staged).join(", ")}. Already there and kept: ${[...have].filter((n) => !(n in staged)).join(", ") || "none"}.`);
