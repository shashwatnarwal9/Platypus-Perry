// Section 12's web chat: a signed link, the thread, and quick-reply chips that send ordinary text through the same
// engine as typing.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Lang, turnLanguage } from "../../src/core/lang.js";
import { isExactStop, parse } from "../../src/core/parse.js";
import { chatConversation, chatToken } from "../../src/server/crypto.js";
import { chipsFor } from "../../src/core/chips.js";
import { formatDay } from "../../src/core/slots.js";
import { render } from "../../src/core/templates.js";
import { type World, world } from "../helpers/world.js";

let w: World;
beforeAll(async () => {
  w = await world({ at: "2026-12-21T05:00:10Z" }); // Monday 10:30 IST
});
afterAll(() => w.close());

describe("chips (ordinary text, read by the same parser)", () => {
  it.each(["en", "hinglish", "hi", "ta"] as Lang[])("%s: each chip reads as what it says, and keeps the conversation's language", (lang) => {
    const [yes, no] = chipsFor(lang, "none", true);
    const [tomorrowMorning, tomorrowEvening] = chipsFor(lang, "day_slot", false);
    const [morning, afternoon, evening] = chipsFor(lang, "slot", false);
    const [online, cash] = chipsFor(lang, "pay_or_cash", false);
    const [deliver, back] = chipsFor(lang, "deliver_or_return", false);
    expect(parse(yes ?? "").intents).toEqual(["confirm"]);
    expect(parse(no ?? "").intents).toEqual(["reject_proposal"]);
    expect(parse(tomorrowMorning ?? "")).toMatchObject({ day: { kind: "tomorrow" }, slot: "morning", complete: true });
    expect(parse(tomorrowEvening ?? "")).toMatchObject({ day: { kind: "tomorrow" }, slot: "evening", complete: true });
    expect(parse(morning ?? "")).toMatchObject({ slot: "morning", complete: true });
    expect(parse(afternoon ?? "")).toMatchObject({ slot: "afternoon", complete: true });
    expect(parse(evening ?? "")).toMatchObject({ slot: "evening", complete: true });
    expect(parse(online ?? "").intents).toContain("pay_online");
    expect(parse(cash ?? "").intents).toContain("reschedule");
    expect(parse(cash ?? "").intents).not.toContain("pay_online");
    expect(parse(deliver ?? "").intents).toEqual(["reschedule"]);
    expect(parse(back ?? "").intents).toContain("refuse");
    const all = [yes, no, tomorrowMorning, tomorrowEvening, morning, afternoon, evening, online, cash, deliver, back];
    for (const chip of all) expect([chip, turnLanguage(chip ?? "", lang)]).toEqual([chip, lang]);
  });

  it("STOP is always the last chip and opts out on its own; nothing else is offered unasked", () => {
    expect(chipsFor("ta", "address", false)).toEqual(["STOP"]);
    expect(chipsFor("hi", "day_slot", true).at(-1)).toBe("STOP");
    expect(isExactStop("STOP")).toBe(true);
  });
});

describe("web chat (section 12)", () => {
  async function begin(over: Record<string, unknown> = {}) {
    const key = w.mock.addTenant();
    const n = w.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE", ...over });
    const id = (await w.start(n.awb, key)).body.conversation_id as string;
    const booked = () => w.mock.tenant(key).shipments.get(n.awb)?.timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED").length;
    return { id, booked, n };
  }
  const conv = async () => (await begin()).id;
  const get = (path: string) => w.app.request(path);
  const post = (path: string, body: unknown) => w.app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  it("the signed link shows its own conversation's thread and chips, and nothing else", async () => {
    const id = await conv();
    const token = chatToken(id);
    expect(chatConversation(token)).toBe(id);
    const r = await get(`/api/chat/${token}`);
    expect(r.status).toBe(200);
    const v = await r.json();
    expect(v.messages).toMatchObject([{ author: "bot" }]); // the opener
    expect(v.chips.at(-1)).toBe("STOP");
    expect(v.brand).toBeTruthy();
    const other = chatToken(await conv());
    expect((await get(`/api/chat/${id}.${other.split(".")[1]}`)).status).toBe(404); // another conversation's signature
    expect((await get(`/api/chat/${token.slice(0, -1)}${token.endsWith("0") ? "1" : "0"}`)).status).toBe(404);
    expect((await get("/api/chat/not-a-token")).status).toBe(404);
    expect(chatConversation(`${id}.`)).toBe(null);
  });

  it("the page's own words come from the templates, in the customer's language (UI section 9)", async () => {
    const { id } = await begin({ customer: { name: "Ravi Sharma", phone: "9876501234", preferred_language: "hi" } });
    const v = await (await get(`/api/chat/${chatToken(id)}`)).json();
    expect(v.language).toBe("hi");
    expect(v.ui).toEqual({
      header: render("hi", [["ui.header", { brand: v.brand }]]).text,
      placeholder: render("hi", ["ui.placeholder"]).text,
      send: render("hi", ["ui.send"]).text,
      demo: render("hi", ["ui.demo"]).text,
      messages: render("hi", ["ui.messages"]).text, // the message list's name for screen readers
    });
    expect(v.ui.header).toContain(v.brand);
    expect(v.ui.placeholder).toBe("संदेश लिखिए");
    expect(v.ui.messages).toBe("संदेश");
    expect(v.demo).toBe(false); // an eval conversation
  });

  it("a chip goes through the engine like typing: the reply and the next chips come back", async () => {
    const c = await begin({ customer: { name: "Chat Test", phone: "9000077777", preferred_language: "hi" } });
    const token = chatToken(c.id);
    const v0 = await (await get(`/api/chat/${token}`)).json();
    expect(v0.chips).toEqual(chipsFor("hi", "day_slot", false)); // the opener asked for a day and time
    const r = await post(`/api/chat/${token}/messages`, { text: v0.chips[0] }); // "कल सुबह"
    expect(r.status).toBe(200);
    const v = JSON.parse((await r.text()).trim());
    expect(v.messages.map((m: { author: string }) => m.author)).toEqual(["bot", "customer", "bot"]);
    expect(v.messages[1].text).toBe("कल सुबह");
    expect(v.chips).toEqual(chipsFor("hi", "none", true)); // a proposal now: yes, no, STOP
    expect(c.booked()).toBe(0);
    await post(`/api/chat/${token}/messages`, { text: v.chips[0] }); // "हाँ"
    expect(c.booked()).toBe(1);
  });

  it("refuses an empty or a too long message before it reaches the engine", async () => {
    const token = chatToken(await conv());
    expect((await post(`/api/chat/${token}/messages`, { text: "  " })).status).toBe(400);
    expect((await post(`/api/chat/${token}/messages`, { text: "x".repeat(2001) })).status).toBe(400);
    expect((await post("/api/chat/not-a-token/messages", { text: "hi" })).status).toBe(404);
  });

  it("the page is made for a phone and carries no WhatsApp name (UI §8.9); message text is only ever set as text", () => {
    const web = new URL("../../src/web/", import.meta.url);
    expect(readFileSync(new URL("index.html", web), "utf8")).toContain('name="viewport"');
    const files = readdirSync(web, { recursive: true, encoding: "utf8" }).filter((f) => /\.(tsx?|html|css)$/u.test(f));
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) {
      const src = readFileSync(new URL(f.replaceAll("\\", "/"), web), "utf8");
      expect(src, f).not.toMatch(/whatsapp/iu);
      expect(src, f).not.toMatch(/dangerouslySetInnerHTML|innerHTML/u);
    }
  });

  it("the tracking page (UI §7, §10): the chat's own link, after a fix the TMS confirmed; steps, reason and slot in the customer's language; never the address", async () => {
    const c = await begin({ customer: { name: "Ravi Sharma", phone: "9876501234", preferred_language: "hi" } });
    const token = chatToken(c.id);
    expect((await (await get(`/api/chat/${token}`)).json()).track).toBeNull(); // nothing to track yet
    await post(`/api/chat/${token}/messages`, { text: "कल शाम" });
    await post(`/api/chat/${token}/messages`, { text: "हाँ" });
    expect(c.booked()).toBe(1);
    expect((await (await get(`/api/chat/${token}`)).json()).track).toBe(render("hi", ["track.title"]).text); // the link chip

    const r = await get(`/api/track/${token}`);
    expect(r.status).toBe(200);
    const v = await r.json();
    expect(v.language).toBe("hi");
    expect(v.steps.map((s: { key: string; state: string }) => [s.key, s.state])).toEqual([
      ["failed", "done"],
      ["tms", "done"],
      ["out", "todo"],
      ["end", "todo"],
    ]);
    expect(v.steps.map((s: { label: string }) => s.label)).toEqual(["track.attempted", "track.booked", "track.out", "track.delivered"].map((id) => render("hi", [id as never]).text));
    expect(v.steps[0].detail).toBe(render("hi", ["why.not_reachable"]).text);
    expect(v.steps[0].time).toMatch(new RegExp(`^${formatDay("2026-12-21", "hi")}, \\d\\d:\\d\\d$`, "u")); // Monday, in Hindi, IST
    expect(v.steps[1].detail).toBe(render("hi", [["track.slot", { date: "2026-12-22", slot: "evening" }]]).text);
    expect(v.ui).toMatchObject({ title: render("hi", ["track.title"]).text, change: render("hi", ["track.change"]).text, header: render("hi", [["ui.header", { brand: v.brand }]]).text });
    expect(v.amount).toBe(c.n.cod_amount);
    const text = JSON.stringify(v);
    expect(text).not.toContain(c.n.address.line1);
    expect(text).not.toContain(c.n.address.pincode);
    expect((await get("/api/track/not-a-token")).status).toBe(404);
  });
});
