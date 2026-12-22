// T26 and T27: the eval hooks end to end, in process, against the mock TMS.
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { conversations, tenants } from "../../src/server/schema.js";
import { WEBHOOK_SECRET, type World, world } from "../helpers/world.js";

let w: World;
beforeAll(async () => {
  w = await world({ at: "2026-12-21T05:00:10Z" }); // Monday 10:30 IST
});
afterAll(() => w.close());

describe("T26 hooks", () => {
  it("start and message return exactly the section 2 fields", async () => {
    const key = w.mock.addTenant();
    const n = w.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE", courier_remark: "Phone switched off, no answer at door" });
    const s = await w.start(n.awb, key);
    expect(s.status).toBe(200);
    expect(Object.keys(s.body).sort()).toEqual(["conversation_id", "messages"]);
    expect(s.body.messages?.length).toBe(1);
    expect(Object.keys(s.body.messages?.[0] ?? {})).toEqual(["text"]);

    const m = await w.send(s.body.conversation_id as string, "Deliver tomorrow evening");
    expect(m.status).toBe(200);
    expect(Object.keys(m.body)).toEqual(["messages"]);
    expect(m.body.messages?.length).toBeGreaterThan(0);
    expect(Object.keys(m.body.messages?.[0] ?? {})).toEqual(["text"]);
  });

  it("take a JSON body whatever its content-type says: curl -d, a string body, none (section 2: keep them exactly)", async () => {
    const key = w.mock.addTenant();
    const n = w.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE" });
    const raw = (path: string, body: unknown, type?: string) =>
      w.app.request(path, { method: "POST", headers: type ? { "content-type": type } : {}, body: new TextEncoder().encode(JSON.stringify(body)) });
    for (const type of [undefined, "application/x-www-form-urlencoded", "text/plain;charset=UTF-8"]) {
      const s = await raw("/api/eval/conversations", { awb: n.awb, tms_api_key: key }, type);
      expect(s.status, `start, content-type ${type}`).toBe(200);
      const id = ((await s.json()) as { conversation_id: string }).conversation_id;
      expect((await raw(`/api/eval/conversations/${id}/messages`, { text: "hello" }, type)).status, `message, content-type ${type}`).toBe(200);
    }
  });

  it("400 for a bad body, 404 for an unknown AWB or conversation, 401 for a refused key", async () => {
    const key = w.mock.addTenant();
    expect((await w.post("/api/eval/conversations", "not json")).status).toBe(400);
    expect((await w.post("/api/eval/conversations", { awb: "X" })).status).toBe(400);
    expect((await w.start("DLVNOSUCHAWB", key)).status).toBe(404);
    const bad = await w.start("DLVNOSUCHAWB", "mock_wrong_key");
    expect(bad.status).toBe(401);
    expect(bad.body.error?.code).toBe("UNAUTHORIZED");
    expect((await w.send("00000000-0000-4000-8000-000000000000", "hi")).status).toBe(404);
    expect((await w.send("not-a-uuid", "hi")).status).toBe(404);
    const s = await w.start(w.mock.addNdr(key).awb, key);
    expect((await w.post(`/api/eval/conversations/${s.body.conversation_id}/messages`, { txt: "hi" })).status).toBe(400);
  });

  it("503 when the TMS can't be reached", async () => {
    const key = w.mock.addTenant();
    const n = w.mock.addNdr(key);
    w.mock.fail.reads = 100;
    const r = await w.start(n.awb, key);
    w.mock.fail.reads = 0;
    expect(r.status).toBe(503);
  });

  it("an opted-out shipment gets a conversation id and no messages", async () => {
    const key = w.mock.addTenant();
    const n = w.mock.addNdr(key);
    const ship = w.mock.tenant(key).shipments.get(n.awb);
    if (ship) ship.opted_out = true;
    const r = await w.start(n.awb, key);
    expect(r.status).toBe(200);
    expect(r.body.conversation_id).toMatch(/^[0-9a-f-]{36}$/u);
    expect(r.body.messages).toEqual([]);
  });

  it("flag off: both hooks are 404", async () => {
    const { app } = createApp({ engine: w.engine, hooks: false, ready: () => true, commit: "t", startedAt: new Date() });
    const res = await app.request("/api/eval/conversations", { method: "POST", body: "{}" });
    expect(res.status).toBe(404);
    const res2 = await app.request("/api/eval/conversations/00000000-0000-4000-8000-000000000000/messages", { method: "POST", body: "{}" });
    expect(res2.status).toBe(404);
  });

  it("health says nothing secret and calls no TMS", async () => {
    const before = w.mock.requests.length;
    const res = await w.app.request("/api/health");
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(Object.keys(body).sort()).toEqual(["commit", "database", "hooks", "llm_configured", "tms_last_contact", "uptime_s"]);
    expect(w.mock.requests.length).toBe(before);
    expect((await w.app.request("/healthz")).status).toBe(200);
  });
});

describe("the TMS webhook in the full app", () => {
  it("rings whatever the TMS says the body is (section 8)", async () => {
    const before = w.rung();
    for (const type of ["application/json", "text/plain", "application/x-www-form-urlencoded"]) {
      const res = await w.app.request(`/api/tms/webhook/${WEBHOOK_SECRET}`, { method: "POST", headers: { "content-type": type }, body: "{}" });
      expect(res.status, type).toBe(200);
    }
    expect(w.rung() - before).toBeGreaterThan(0);
  });
});

describe("T27 tenants and repeated starts", () => {
  it("two tenants at once: no cross-talk", async () => {
    const [k1, k2] = [w.mock.addTenant(), w.mock.addTenant()];
    const [n1, n2] = [w.mock.addNdr(k1, { reason_code: "CUSTOMER_NOT_REACHABLE" }), w.mock.addNdr(k2, { reason_code: "CUSTOMER_NOT_REACHABLE" })];
    const [s1, s2] = await Promise.all([w.start(n1.awb, k1), w.start(n2.awb, k2)]);
    await Promise.all([w.send(s1.body.conversation_id as string, "tomorrow morning"), w.send(s2.body.conversation_id as string, "tomorrow evening")]);
    await Promise.all([w.send(s1.body.conversation_id as string, "yes"), w.send(s2.body.conversation_id as string, "yes")]);
    expect(w.mock.tenant(k1).shipments.get(n1.awb)?.next_attempt?.slot).toBe("morning");
    expect(w.mock.tenant(k2).shipments.get(n2.awb)?.next_attempt?.slot).toBe("evening");
    // Each key reached only its own tenant, and each tenant row holds its own key.
    const rows = await w.db.select().from(tenants);
    expect(new Set(rows.map((r) => r.keyHash)).size).toBe(rows.length);
    // The other tenant's AWB is unknown under this key.
    expect((await w.start(n2.awb, k1)).status).toBe(404);
  });

  it("a repeated start before any reply returns the same conversation; after a reply, a new one", async () => {
    const key = w.mock.addTenant();
    const n = w.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE" });
    const a = await w.start(n.awb, key);
    const b = await w.start(n.awb, key);
    expect(b.body.conversation_id).toBe(a.body.conversation_id);
    expect(b.body.messages).toEqual(a.body.messages);
    await w.send(a.body.conversation_id as string, "tomorrow");
    const c = await w.start(n.awb, key);
    expect(c.body.conversation_id).not.toBe(a.body.conversation_id);
    const [old] = await w.db.select().from(conversations).where(eq(conversations.id, a.body.conversation_id as string));
    expect(old?.outcome).toBe("superseded");
  });
});
