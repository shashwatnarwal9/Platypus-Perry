// node scripts/fly-webhook.mjs: registers the TMS webhook for the live tenant (POST /v1/webhooks) from inside the Fly
// Machine. The secret and the key never reach this laptop: the code reads them from the Machine's environment, and it
// prints the TMS's reply with both replaced. Run it after the first deploy and after a new WEBHOOK_SECRET or
// TMS_API_KEY (docs/runbook.md). Needs flyctl, signed in.
import { spawnSync } from "node:child_process";

const APP = "dellivery-ndr-rescue";
const inMachine = `(async () => {
  const tms = process.env.TMS_BASE_URL ?? "https://d2fx6o52qv8n2b.cloudfront.net";
  const key = process.env.TMS_API_KEY;
  const secret = process.env.WEBHOOK_SECRET;
  if (!key || !secret) return console.log(JSON.stringify({ error: "TMS_API_KEY or WEBHOOK_SECRET is not set" }));
  const url = "https://" + process.env.FLY_APP_NAME + ".fly.dev/api/tms/webhook/" + secret;
  const res = await fetch(tms + "/v1/webhooks", { method: "POST", headers: { authorization: "Bearer " + key, "content-type": "application/json" }, body: JSON.stringify({ url }) });
  const reply = (await res.text()).split(secret).join("<secret>").split(key).join("<key>");
  console.log(JSON.stringify({ status: res.status, key_last4: key.slice(-4), reply: reply.slice(0, 300) }));
})();`;
const b64 = Buffer.from(inMachine).toString("base64");
const r = spawnSync("fly", ["ssh", "console", "--app", APP, "-C", `node -e "eval(atob(process.argv[1]))" ${b64}`], { encoding: "utf8" });
const line = (r.stdout ?? "").split("\n").find((l) => l.startsWith("{"));
console.log(line ?? `no answer from the Machine (fly exit ${r.status}): ${(r.stderr ?? "").trim().slice(0, 300)}`);
process.exit(line && JSON.parse(line).status === 200 ? 0 : 1);
