// T32: SIGTERM in the middle of a turn. main.ts's handler calls shutdown(): the running turn finishes, its write
// lands once, the server stops taking requests, and the job leases are let go.
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serveApp } from "../../src/server/app.js";
import { llmReader } from "../../src/server/llm.js";
import { jobLeases } from "../../src/server/schema.js";
import { type FakeLlm, reading, startFakeLlm } from "../helpers/fake-llm.js";
import { type World, world } from "../helpers/world.js";

let fake: FakeLlm;
let w: World;
beforeAll(async () => {
  // A slow model makes the "yes" turn take most of a second, so SIGTERM lands inside it.
  fake = await startFakeLlm((_model, user) =>
    user.includes("<<<\nyes\n>>>")
      ? { delayMs: 800, content: reading({ intents: ["confirm"], gloss_en: "yes" }) }
      : { status: 200, content: reading({ intents: ["reschedule"], day: { kind: "tomorrow" }, slot: "evening" }) },
  );
  w = await world({
    at: "2026-12-21T05:00:10Z",
    llm: (db, now) => llmReader({ baseURL: fake.url, apiKey: "t", primary: { model: "m", jsonMode: "json_object" }, fallback: null, timeoutMs: 5_000, rpm: 100, budgetWaitMs: 0 }, db, now),
    cfg: { forceLlm: true },
  });
});
afterAll(async () => {
  await w.close();
  await fake.close();
});

it("T32: SIGTERM in the middle of a turn: the turn finishes and leaves one event", async () => {
  const running = serveApp({ app: w.app, drain: w.drain }, 0, w.db, [{ name: "due", everyMs: 50, run: () => w.due() }], "t32");
  await new Promise((r) => running.server.once("listening", r));
  const base = `http://127.0.0.1:${(running.server.address() as AddressInfo).port}`;
  const post = async (path: string, body: object) => {
    const res = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: JSON.parse(await res.text()) };
  };
  const key = w.mock.addTenant();
  const n = w.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE" });
  const id = (await post("/api/eval/conversations", { awb: n.awb, tms_api_key: key })).body.conversation_id as string;
  await post(`/api/eval/conversations/${id}/messages`, { text: "tomorrow evening" });
  await new Promise((r) => setTimeout(r, 120)); // let the due job take its lease once
  expect((await w.db.select().from(jobLeases)).map((l) => l.owner)).toEqual(["t32"]);

  const yes = post(`/api/eval/conversations/${id}/messages`, { text: "yes" });
  await new Promise((r) => setTimeout(r, 250)); // the turn is now waiting on the model
  const stopped = running.shutdown();
  const reply = await yes;
  await stopped;

  expect(reply.status).toBe(200);
  expect(reply.body.messages?.[0]?.text).toMatch(/Done/u);
  expect(w.mock.tenant(key).shipments.get(n.awb)?.timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED").length).toBe(1);
  expect(await w.db.select().from(jobLeases)).toEqual([]);
  await expect(fetch(`${base}/healthz`)).rejects.toThrow(); // no longer listening
});

it("T32: the client has gone (timed out) when SIGTERM comes: the turn still finishes before the process stops", async () => {
  const running = serveApp({ app: w.app, drain: w.drain }, 0, w.db, [], "t32b");
  await new Promise((r) => running.server.once("listening", r));
  const base = `http://127.0.0.1:${(running.server.address() as AddressInfo).port}`;
  const key = w.mock.addTenant();
  const n = w.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE" });
  const start = await fetch(`${base}/api/eval/conversations`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ awb: n.awb, tms_api_key: key }) });
  const id = ((await start.json()) as { conversation_id: string }).conversation_id;
  await fetch(`${base}/api/eval/conversations/${id}/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "tomorrow evening" }) }).then((r) => r.text());

  const gone = new AbortController();
  const yes = fetch(`${base}/api/eval/conversations/${id}/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "yes" }), signal: gone.signal }).catch(() => "aborted");
  await new Promise((r) => setTimeout(r, 250));
  gone.abort();
  expect(await yes).toBe("aborted");
  await running.shutdown();
  expect(w.mock.tenant(key).shipments.get(n.awb)?.timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED").length).toBe(1);
});
