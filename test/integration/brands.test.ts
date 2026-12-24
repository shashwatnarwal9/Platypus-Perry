// Section 13 and G2: a brand's config, set in the console and audited, captured when a conversation starts, and
// enforced by the policy and the desk's write path, not by a prompt. Brands belong to the console's tenant (the
// TMS_API_KEY one): an evaluator's own key gets the defaults.
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chatToken } from "../../src/server/crypto.js";
import { startConversation } from "../../src/server/engine.js";
import { auditLog, brandConfigs, conversations, messages } from "../../src/server/schema.js";
import type { NdrItem, Shipment } from "../mock-tms/server.js";
import { type World, world } from "../helpers/world.js";

let w: World;
beforeAll(async () => {
  w = await world({ at: "2026-12-21T05:00:10Z" }); // Monday 10:30 IST
});
afterAll(() => w.close());

const ALL = { reattempt: true, address: true, prepaid: true, rto: true };
const config = (name: string, over: Record<string, unknown> = {}) => ({
  displayName: name,
  tone: "warm",
  languages: ["en", "hi", "hinglish", "ta"],
  actions: ALL,
  reminderAfterMin: 60,
  handoffAfterMin: 60,
  deskContact: {},
  ...over,
});
// Saved from a desk of its own unless one is given: nobody signs in (the user's ask, 24 Dec).
async function setBrand(name: string, over: Record<string, unknown> = {}, desk?: Awaited<ReturnType<World["desk"]>>) {
  const r = await (desk ?? (await w.desk())).post(`/api/console/brands/${encodeURIComponent(name)}`, config(name, over));
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
}

const conv = async (id: string) => (await w.db.select().from(conversations).where(eq(conversations.id, id)))[0];
const sent = async (id: string) =>
  w.db
    .select()
    .from(messages)
    .where(and(eq(messages.conversationId, id), eq(messages.author, "bot")))
    .orderBy(asc(messages.seq));
const lastIds = async (id: string) => (await sent(id)).at(-1)?.templateIds ?? [];

// A live conversation on the console's tenant, as outreach starts it; the customer writes through the web chat. With
// `key`, an evaluator's: started through the eval hook.
let phones = 0;
async function begin(over: Partial<NdrItem>, key?: string) {
  const k = key ?? w.liveKey;
  const customer = { name: "Asha Verma", phone: String(9123400100 + phones++), preferred_language: "en" };
  const n = w.mock.addNdr(k, { reason_code: "CUSTOMER_NOT_REACHABLE", courier_remark: "Phone switched off, no answer at door", customer, ...over });
  let id: string;
  if (key) {
    const s = await w.start(n.awb, key);
    expect(s.status).toBe(200);
    id = s.body.conversation_id as string;
  } else {
    const s = await startConversation(w.engine, w.live, n.awb, "live");
    if (!s.ok) throw new Error(`start failed: ${s.status}`);
    id = s.conversationId;
  }
  const ship = () => w.mock.tenant(k).shipments.get(n.awb) as Shipment;
  return {
    id,
    opener: (await sent(id))[0]?.text ?? "",
    count: (e: string) => ship().timeline.filter((x) => x.event === e).length,
    say: async (text: string) => {
      const before = (await sent(id)).length;
      const r = await w.app.request(`/api/chat/${chatToken(id)}/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
      expect(r.status).toBe(200);
      return (await sent(id))
        .slice(before)
        .map((m) => m.text)
        .join(" ");
    },
  };
}

describe("brand config is captured when a conversation starts", () => {
  it("the display name is what the customer sees, and an edit changes only new conversations", async () => {
    await setBrand("boAt", { displayName: "boAt Lifestyle" });
    const c = await begin({ brand: "boAt" });
    expect(c.opener).toContain("your boAt Lifestyle order");
    const chat = await w.app.request(`/api/chat/${chatToken(c.id)}`);
    expect(((await chat.json()) as { ui: { header: string } }).ui.header).toContain("boAt Lifestyle");

    await setBrand("boAt", { displayName: "boAt Audio" });
    w.advance(61 * 60_000);
    await w.due(); // the reminder of the conversation that started before the edit
    expect((await sent(c.id)).at(-1)?.text).toContain("boAt Lifestyle");
    const d = await begin({ brand: "boAt" });
    expect(d.opener).toContain("your boAt Audio order");
  });

  it("an evaluator's own TMS key gets the defaults, whatever the console's brands say", async () => {
    await setBrand("Snitch", { displayName: "Snitch Menswear", actions: { ...ALL, prepaid: false } });
    const c = await begin({ brand: "Snitch", reason_code: "COD_NOT_READY", courier_remark: "Customer did not have cash" }, w.mock.addTenant());
    expect(c.opener).toContain("your Snitch order");
    expect(await lastIds(c.id)).toContain("q.pay_or_cash");
  });
});

describe("allowed actions (section 13: policy code enforces them)", () => {
  it("no online payment: the opener offers a day with cash ready, and asking to pay online is told it isn't available", async () => {
    await setBrand("Plum", { actions: { ...ALL, prepaid: false } });
    const c = await begin({ brand: "Plum", reason_code: "COD_NOT_READY", courier_remark: "Customer did not have cash" });
    expect(await lastIds(c.id)).toEqual(["open.greet", "why.cod", "cash.again", "q.day_slot", "open.stop"]);
    await c.say("I will pay online");
    expect(await lastIds(c.id)).toEqual(["pay.off", "cash.again", "q.day_slot"]);
    expect((await conv(c.id))?.pendingProposal).toBeNull();
    await c.say("pay online, and come tomorrow evening");
    expect(await lastIds(c.id)).toEqual(["pay.off", "rb.ok", "rb.reattempt", "q.correct"]);
    await c.say("yes");
    expect(c.count("REATTEMPT_SCHEDULED")).toBe(1);
    expect(c.count("PAYMENT_LINK_SENT")).toBe(0);
  });

  it("no returns by the bot: a refusal goes to the desk with nothing written, and the desk can't return it either", async () => {
    await setBrand("Mamaearth", { actions: { ...ALL, rto: false } });
    const c = await begin({ brand: "Mamaearth", reason_code: "CUSTOMER_REFUSED", courier_remark: "Refused at door" });
    expect(await lastIds(c.id)).toEqual(["open.greet", "why.refused", "q.day_slot", "open.stop"]);
    await c.say("return it");
    expect(await lastIds(c.id)).toEqual(["human"]);
    const row = await conv(c.id);
    expect([row?.needsHuman, row?.needsHumanReason, row?.pendingProposal]).toEqual([true, "return_not_allowed", null]);

    const desk = await w.desk();
    expect((await desk.get(`/api/console/conversations/${c.id}`)).body.actions).toEqual({ ...ALL, rto: false }); // the page greys the button out
    expect((await desk.post(`/api/console/conversations/${c.id}/takeover`)).status).toBe(200);
    const r = await desk.post(`/api/console/conversations/${c.id}/actions`, { action: "rto", reason: "Customer asked to return" });
    expect([r.status, r.body.error?.code, r.body.error?.message]).toEqual([422, "NOT_ALLOWED", "Mamaearth doesn't allow this. Its settings are on the Brands page."]);
    expect(c.count("RTO_CONFIRMED")).toBe(0);
  });

  it("no address changes: the address opener asks for a day instead, and a new address goes to the desk", async () => {
    await setBrand("Wakefit", { actions: { ...ALL, address: false } });
    const c = await begin({ brand: "Wakefit", reason_code: "ADDRESS_ISSUE", courier_remark: "Address incomplete, house number missing" });
    expect(await lastIds(c.id)).toEqual(["open.greet", "why.address", "q.day_slot", "open.stop"]);
    await c.say("House 12, MG Road, near the temple, 400013");
    expect(await lastIds(c.id)).toEqual(["human"]);
    expect((await conv(c.id))?.needsHumanReason).toBe("address_not_allowed");
    expect(c.count("ADDRESS_UPDATED")).toBe(0);
  });

  it("numbered choices offer only what the brand allows (row 32), and a number it doesn't allow is no choice", async () => {
    await setBrand("Bewakoof", { actions: { ...ALL, address: false } });
    const c = await begin({ brand: "Bewakoof" });
    await c.say("yes");
    const choices = await c.say("ok");
    expect(choices).toContain("Which one: 1 deliver again, 3 pay online, or 4 return it?");
    await c.say("2"); // would ask for the address; it isn't a choice here, so it is the third unclear answer: the desk
    expect(await lastIds(c.id)).toEqual(["human"]);
    expect((await conv(c.id))?.needsHumanReason).toBe("unclear");
  });
});

describe("languages, delays, tone and desk contact", () => {
  it("a customer in a language the brand doesn't use gets the nearest one it does", async () => {
    await setBrand("Lenskart Lite", { languages: ["en", "hinglish"] });
    const tamil = await begin({ brand: "Lenskart Lite", customer: { name: "Kavitha Raman", phone: "9123400077", preferred_language: "ta" } });
    expect(tamil.opener).toMatch(/^Hi Kavitha/u);
    const hindi = await begin({ brand: "Lenskart Lite", customer: { name: "Ravi Sharma", phone: "9123400078", preferred_language: "hi" } });
    expect(hindi.opener).toMatch(/^Namaste Ravi ji/u); // Hinglish stands in for Hindi
    const reply = await hindi.say("कल शाम को भेज दीजिए");
    expect(reply).not.toMatch(/[\u0900-\u097F]/u);
    expect((await conv(hindi.id))?.language).toBe("hinglish");
  });

  it("the brand's own reminder and hand-off delays", async () => {
    await setBrand("Sugar Cosmetics", { reminderAfterMin: 30, handoffAfterMin: 120 });
    const c = await begin({ brand: "Sugar Cosmetics" });
    w.advance(31 * 60_000);
    expect((await w.due()).reminded).toBeGreaterThanOrEqual(1);
    expect((await conv(c.id))?.reminderSentAt).not.toBeNull();
    w.advance(61 * 60_000);
    await w.due();
    expect((await conv(c.id))?.needsHuman).toBe(false); // 61 of the 120 minutes
    w.advance(60 * 60_000);
    await w.due();
    expect((await conv(c.id))?.needsHumanReason).toBe("no_reply");
  });

  it("the formal tone, and the brand's desk contact in the closing message", async () => {
    await setBrand("Bombay Shaving Co", {
      tone: "formal",
      deskContact: { en: "For help with this delivery, call 1800 123 4567.", hinglish: "Madad ke liye 1800 123 4567 par call kijiye." },
    });
    const en = await begin({ brand: "Bombay Shaving Co" });
    expect(en.opener).toMatch(/^Hello \w+, this message is about your Bombay Shaving Co order/u);
    expect(en.opener).toContain("could not reach you");
    expect(en.opener).not.toMatch(/n't|'ll|'re|'ve/u);
    expect(await en.say("you idiot")).toContain("For help with this delivery, call 1800 123 4567.");

    const ta = await begin({ brand: "Bombay Shaving Co", customer: { name: "Kavitha Raman", phone: "9123400079", preferred_language: "ta" } });
    // No Tamil desk contact was given: the default one, in Tamil.
    expect(await ta.say("முட்டாள்")).toContain("HELP");
  });
});

describe("the Brands screen's API (section 13: editable in the console and audited)", () => {
  it("lists the brands with their config, which desk changed each last, and the history of changes", async () => {
    await begin({ brand: "Noise" });
    const [ritu, fatima] = [await w.desk(), await w.desk()];
    await setBrand("The Souled Store", { displayName: "Souled Store" }, ritu);
    await setBrand("The Souled Store", { displayName: "Souled Store", tone: "formal" }, fatima);
    const list = await ritu.get("/api/console/brands");
    expect(list.status).toBe(200);
    const row = (list.body.brands as { brand: string; config: { tone: string }; custom: boolean; changedBy: string | null }[]).find((b) => b.brand === "The Souled Store");
    expect(row).toMatchObject({ custom: true, changedBy: fatima.email, config: { tone: "formal" } });
    // A brand with NDRs and no config: the defaults.
    expect(list.body.brands.find((b: { brand: string }) => b.brand === "Noise")).toMatchObject({ custom: false, changedBy: null, config: config("Noise") });

    const h = await ritu.get(`/api/console/brands/${encodeURIComponent("The Souled Store")}/history`);
    expect(h.body.history.map((x: { by: string }) => x.by)).toEqual([fatima.email, ritu.email]);
    expect(h.body.history[0].changes).toEqual({ tone: ["warm", "formal"] });
    const audit = await w.db.select().from(auditLog).where(eq(auditLog.action, "brand_config"));
    expect(audit.length).toBeGreaterThanOrEqual(2);
  });

  it("an email from an old ops sign-in never shows on the Brands page: it reads Ops", async () => {
    // Saved before 24 Dec, signed in with a work email. The audit log is append-only, so the old line goes in as it was.
    const brand = "Old Sign-in Co";
    await w.db.insert(brandConfigs).values({ tenantId: w.live.id, brand, config: config(brand, { tone: "formal" }), updatedBy: "fatima@example.com", updatedAt: w.now() });
    await w.db.insert(auditLog).values({ actor: "fatima@example.com", action: "brand_config", conversationId: null, detail: { brand, changes: { tone: ["warm", "formal"] } }, at: w.now() });
    const desk = await w.desk();
    expect((await desk.get("/api/console/brands")).body.brands.find((b: { brand: string }) => b.brand === "Old Sign-in Co").changedBy).toBe("Ops");
    expect((await desk.get("/api/console/brands/Old%20Sign-in%20Co/history")).body.history.map((x: { by: string }) => x.by)).toEqual(["Ops"]);
  });

  it("any desk changes a brand, under its desk name; bad configs are refused with the reason", async () => {
    const desk = await w.desk();
    expect((await desk.post("/api/console/brands/Plum", config("Plum", { tone: "formal" }))).status).toBe(200);
    const plum = (await desk.get("/api/console/brands")).body.brands.find((b: { brand: string }) => b.brand === "Plum");
    expect(plum).toMatchObject({ changedBy: desk.email, config: { tone: "formal" } });

    expect((await desk.post("/api/console/brands/Plum", config("Plum", { languages: [] }))).status).toBe(400);
    expect((await desk.post("/api/console/brands/Plum", config("Plum", { reminderAfterMin: 5 }))).status).toBe(400);
    const promise = await desk.post("/api/console/brands/Plum", config("Free Delivery Store"));
    expect([promise.status, promise.body.error?.code]).toEqual([422, "PROMISE"]);
    const contact = await desk.post("/api/console/brands/Plum", config("Plum", { deskContact: { en: "Reply HELP for a refund." } }));
    expect([contact.status, contact.body.error?.code]).toEqual([422, "PROMISE"]);
    const off = await desk.post("/api/console/brands/Plum", config("Plum", { deskContact: { hi: "HELP लिखिए, 50 ऑफ मिलेगा।" } }));
    expect([off.status, off.body.error?.code]).toEqual([422, "PROMISE"]);
  });
});
