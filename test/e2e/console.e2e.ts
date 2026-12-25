// The console in real Chromium against the in-process app. The desk's flow: filter,
// open, take over in the middle of a bot turn, reply, book, hand back. Then every screen at 1440 × 900, 1366 × 768 and
// phone width: screenshots in test-results/screens, an axe check, no sideways scrolling at
// 1280 × 720. Then the three modes picked on Home. Needs `vite build` first (npm run test:e2e).
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import AxeBuilder from "@axe-core/playwright";
import { serve } from "@hono/node-server";
import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import { DEFINITIONS, type Metrics, metricsPath } from "../../src/core/metrics.js";
import type { Reading } from "../../src/core/parse.js";
import { type HomeView, playedNote } from "../../src/core/view.js";
import { chatToken } from "../../src/server/crypto.js";
import { handleInbound, startConversation } from "../../src/server/engine.js";
import { poll } from "../../src/server/feed.js";
import type { LlmReader } from "../../src/server/llm.js";
import { and, eq } from "drizzle-orm";
import { auditLog, conversations, llmCalls } from "../../src/server/schema.js";
import { telegramClient } from "../../src/server/telegram.js";
import { type World, world } from "../helpers/world.js";

test.describe.configure({ mode: "serial" });

// The model, held at a gate when a test arms it: a bot turn the desk can step into (T29, in a browser). Unarmed it
// declines, and the rules' reading stands.
const yes: Reading = { language: "en", intents: ["confirm"], day: { kind: "none" }, slot: "none", address: { line1: null, landmark: null }, info_question: null, gloss_en: "Yes, go ahead.", confidence: 0.95 };
let reads = 0;
let hold: { entered: () => void; gate: Promise<void> } | null = null;
const llm: LlmReader = {
  read: async () => {
    reads++;
    const h = hold;
    if (!h) return { ok: false, reason: "no_budget" };
    h.entered();
    await h.gate;
    return { ok: true, model: "gated", reading: yes };
  },
};

let w: World;
let base = "";
let close = () => {};
const main = { id: "", awb: "" };
let bookedId = ""; // a conversation whose re-attempt the TMS has: the tracking page
let addressIssues = 0;
const booked = (awb: string) => w.mock.tenant(w.liveKey).shipments.get(awb)?.timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED").length ?? 0;

test.beforeAll(async () => {
  // A bot that answers getMe, so the Customers page shows its Telegram card. Nothing here sends to Telegram.
  const telegram = telegramClient("0:e2e", { fetch: (async () => Response.json({ ok: true, result: { username: "dellivery_ndr_rescue_bot" } })) as typeof fetch });
  await telegram.setup(null);
  w = await world({ at: "2026-12-21T05:00:10Z", ndrs: 14, llm, telegram }); // Monday 10:30 IST
  const server = serve({ fetch: w.app.fetch, port: 0, hostname: "127.0.0.1" });
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();

  // A morning's queue on the live tenant: 14 failed deliveries, 7 of them contacted, in different states.
  const n = w.mock.addNdr(w.liveKey, { reason_code: "CUSTOMER_NOT_REACHABLE", customer: { name: "Desk Flow", phone: "9000077777", preferred_language: "en" } });
  await poll({ db: w.db, tms: w.engine.tms(w.live), tenantId: w.live.id, now: w.now });
  const start = async (awb: string) => {
    const s = await startConversation(w.engine, w.live, awb, "live");
    if (!s.ok) throw new Error(`start failed: ${s.status}`);
    return s.conversationId;
  };
  const items = w.mock.tenant(w.liveKey).ndrs.filter((x) => x.awb !== n.awb);
  addressIssues = items.filter((x) => x.reason_code === "ADDRESS_ISSUE").length;
  const ids: string[] = [];
  for (const x of items.slice(0, 7)) ids.push(await start(x.awb));
  const say = (i: number, text: string) => handleInbound(w.engine, ids[i] as string, text);
  await say(0, "kal shaam");
  await say(0, "haan"); // booked
  await w.db.update(conversations).set({ source: "simulated" }).where(eq(conversations.id, ids[0] as string)); // as if our script had answered
  bookedId = ids[0] as string;
  await say(1, "agent"); // needs a person
  await say(2, "STOP"); // stopped
  await say(3, "kal subah"); // waiting for a yes
  main.awb = n.awb;
  main.id = await start(n.awb);
  await handleInbound(w.engine, main.id, "tomorrow evening"); // the rules read it; the bot reads it back
  w.advance(130 * 60_000); // 12:40 IST: the uncontacted ones are past 30 min, the open ones past 2 h
});
test.afterAll(async () => {
  close();
  await w?.close();
});

const shot = (name: string) => `test-results/screens/${name}.png`;
// What sticks out past the right edge, so the page scrolls sideways: [] when nothing does. Names the outermost
// culprits; anything inside a box that scrolls or clips on its own doesn't count.
const sideways = (page: Page) =>
  page.evaluate(() => {
    if (document.documentElement.scrollWidth <= window.innerWidth) return [];
    const edge = window.innerWidth + 1;
    const clipped = (el: HTMLElement) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== "visible") return true;
      return false;
    };
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("body *")) {
      const parent = el.parentElement;
      if (el.getBoundingClientRect().right <= edge || (parent && parent !== document.body && parent.getBoundingClientRect().right > edge) || clipped(el)) continue;
      out.push(`${el.tagName.toLowerCase()}.${[...el.classList].slice(0, 5).join(".")} (${Math.round(el.getBoundingClientRect().right)} px)`);
    }
    return out.length > 0 ? out.slice(0, 5) : [`scrollWidth ${document.documentElement.scrollWidth}`];
  });
const fonts = (page: Page) => page.evaluate(() => document.fonts.ready.then(() => true));
async function axe(page: Page, name: string) {
  const r = await new AxeBuilder({ page }).analyze();
  return r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${name}: ${v.id} ×${v.nodes.length}: ${v.nodes.slice(0, 3).map((x) => x.target.join(" ")).join(" | ")}`);
}
// Nobody signs in: each page is a desk of its own. Its mode, picked on Home and kept per tab
// (sessionStorage, with localStorage for a new tab), is set here straight. The page's clock is the app's frozen clock, so ages agree with the flags.
type Mode = "customer" | "desk" | "ops";
const setMode = (page: Page, mode: Mode) =>
  page.evaluate((m) => {
    localStorage.setItem("mode", m); // what a new tab starts in
    sessionStorage.setItem("mode", m); // this tab's own
  }, mode);
async function asMode(page: Page, mode: Mode) {
  await page.clock.setFixedTime(w.now());
  await page.goto(`${base}/api/health`); // this origin, for its storage
  await setMode(page, mode);
}
const consoleNav = (page: Page) => page.getByRole("navigation", { name: "Console" });
// Home offers the walkthrough once, on a first visit that starts there (its own test is below). The other tests that
// start on Home arrive as if they had seen it.
const seenOffer = (ctx: BrowserContext) => ctx.addInitScript(() => localStorage.setItem("walkthrough-offered", "1"));

test("the desk: filter, open, take over in the middle of a bot turn, reply, book, hand back", async ({ page }) => {
  await page.clock.setFixedTime(w.now());
  await page.goto(`${base}/queue`); // no sign-in and no mode yet: the queue is the Desk team's, so that is the mode
  await expect(page).toHaveURL(`${base}/queue`);
  await expect(consoleNav(page).getByRole("link")).toHaveText(["Home", "Queue", "Ring Rescue", "Live tracking"]);
  await expect(page.getByText(/ in the queue · \d+ needs? a person · our script answered for 1 of them$/)).toBeVisible();
  const rows = page.locator("tbody tr[data-row]");
  await expect(rows).toHaveCount(15);
  await expect(page.getByText("Not contacted in 30 min").first()).toBeVisible();
  await expect(page.getByText("Unresolved 2 h").first()).toBeVisible();

  // Filter: only the address issues, and the filter shows as a chip that removes it.
  expect(addressIssues).toBeGreaterThan(0);
  await page.getByRole("combobox", { name: "Reason" }).selectOption("ADDRESS_ISSUE");
  await expect(page).toHaveURL(/reason=ADDRESS_ISSUE/);
  await expect(rows).toHaveCount(addressIssues);
  await expect(rows.locator("td:nth-child(3)").filter({ hasNotText: "Address issue" })).toHaveCount(0);
  await page.getByRole("button", { name: "Remove the Reason filter" }).click();
  await expect(rows).toHaveCount(15);
  await page.getByRole("textbox", { name: "Search AWB" }).fill(main.awb.slice(-6).toLowerCase());
  await expect(rows).toHaveCount(1);

  // Open: the bot is in control and the desk can't type.
  await rows.first().click();
  await expect(page).toHaveURL(`${base}/c/${main.id}`);
  await expect(page.getByText("Bot in control")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "The bot is handling this. Take over to type." })).toBeDisabled();
  await fonts(page);
  await page.screenshot({ path: shot("conversation-bot-1440"), fullPage: true });

  // Take over while the bot is reading the customer's yes: no bot reply, no write.
  let entered = () => {};
  let release = () => {};
  const inside = new Promise<void>((r) => (entered = r));
  hold = { entered, gate: new Promise<void>((r) => (release = r)) };
  const turn = handleInbound(w.engine, main.id, "yes yes okie dokie");
  await inside;
  await page.getByRole("button", { name: /^Take over/ }).click();
  await expect(page.getByText("You are in control · the bot is paused")).toBeVisible();
  hold = null;
  release();
  expect((await turn).ok).toBe(true);
  const last = page.locator("[data-author]").last();
  await expect(last).toContainText("yes yes okie dokie");
  await expect(last).toHaveAttribute("data-author", "customer");
  expect(booked(main.awb)).toBe(0);

  // Reply as the desk. One that doesn't go through stays in the box to send again.
  const reply = page.getByRole("textbox", { name: "Type to the customer" });
  await reply.fill("Hello, this is Ravi from the delivery team. I'll book that for you now.");
  await page.route("**/messages", (r) => r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "DOWN", message: "Try again in a moment." } }) }), { times: 1 });
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Try again in a moment.")).toBeVisible();
  await expect(reply).toHaveValue(/^Hello, this is Ravi/u);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator('[data-author="desk"]').last()).toContainText("Hello, this is Ravi");

  // Book through the same write path as the bot: one re-attempt in the TMS, and the timeline says so.
  await page.getByRole("button", { name: "Book slot" }).click();
  const dialog = page.getByRole("dialog", { name: "Book a slot" });
  await dialog.getByLabel("Day").selectOption("2026-12-22");
  await dialog.getByLabel("Slot").selectOption("evening");
  await dialog.getByRole("button", { name: "Book", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(booked(main.awb)).toBe(1);
  const timeline = page.getByRole("region", { name: "Timeline" });
  await expect(timeline.getByText("Re-attempt booked for Tue 22 Dec, evening")).toBeVisible();
  await expect(timeline.getByText("Desk confirmed: Booking")).toBeVisible();
  await fonts(page);
  await page.screenshot({ path: shot("conversation-desk-1440"), fullPage: true });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.screenshot({ path: shot("conversation-desk-1366"), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });

  // Hand back.
  await page.getByRole("button", { name: "Hand back to the bot" }).click();
  await expect(page.getByText("Bot in control")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Take over/ })).toBeEnabled();

  // The report: from stored records only. Opening it calls neither the TMS nor the model.
  const seen = { tms: w.mock.requests.length, ai: reads };
  await page.getByRole("link", { name: "Report" }).click();
  await expect(page).toHaveURL(`${base}/c/${main.id}/report`);
  await expect(page.getByText("One booking")).toBeVisible();
  await expect(page.getByText("Opening this page made no TMS or AI call.")).toBeVisible();
  // The customer's name and phone, shown as it opens; the audit log says who saw them.
  await expect(page.locator("article dl dd").first()).toHaveText("Desk Flow");
  await expect(page.locator("article dl dd").nth(1)).toHaveText("9000077777");
  await expect(page.getByRole("switch")).toHaveCount(0);
  expect({ tms: w.mock.requests.length, ai: reads }).toEqual(seen);
  expect(await w.db.select().from(auditLog).where(and(eq(auditLog.conversationId, main.id), eq(auditLog.action, "reveal")))).toHaveLength(1);
  await expect(consoleNav(page).getByRole("link", { name: "Home" })).toBeVisible();
  await page.getByRole("link", { name: "← Back to conversation" }).click();
  await expect(page).toHaveURL(`${base}/c/${main.id}`);
});

// T30 on screen: the cards show what the page's own query returns; test/integration/metrics.test.ts checks that
// query against SQL.
test("T30 on screen: the Metrics page shows the figures its query returns", async ({ page }) => {
  await asMode(page, "ops");
  await page.goto(`${base}/metrics`);
  // From the start it counts what Home counts, over all time. A note above the figures says on how many parcels
  // our script answered for the customer, so they never pass as real. Eval only when picked.
  const sources = page.getByRole("toolbar", { name: "Source" }).getByRole("button");
  await expect(sources).toHaveText(["Live", "Test parcels", "Simulated", "Eval"]);
  for (const [i, on] of [true, true, true, false].entries()) await expect(sources.nth(i)).toHaveAttribute("aria-pressed", String(on));
  await expect(page.getByText(/eligible NDRs from Live, Test parcels and Simulated:/)).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Period" })).toHaveValue("0");
  await expect(page.getByText(playedNote(1))).toBeVisible();
  const m = (await (await page.request.get(`${base}${metricsPath("live,demo,simulated", 0)}`)).json()) as Metrics;
  expect(m.rescued.n).toBe(((await (await page.request.get(`${base}/api/home`)).json()) as HomeView).rescued); // the two pages agree
  expect(m.rescued.n).toBeGreaterThan(0); // the bot booked one, the desk another
  const card = (name: string) => page.getByRole("region", { name, exact: true });
  await expect(card("Contacted")).toContainText(`${m.contacted.n} of ${m.contacted.of}`);
  await expect(card("Contacted within 30 min")).toContainText(`${m.within30.n} of ${m.within30.of} that failed after go-live`);
  await expect(card("Resolved")).toContainText(`${m.resolved.n} of ${m.resolved.of} contacted · bot ${m.resolved.bot}, desk ${m.resolved.desk}`);
  await expect(card("Rescued")).toContainText(`${m.rescued.n} of ${m.rescued.of} contacted`);
  await expect(card("Rescued")).toContainText(`with a re-attempt booked: ${m.rescued.reattempt}`);
  await expect(card("Rescued")).toContainText(`${m.rescued.replied.n} of the ${m.rescued.replied.of} who replied`);
  await expect(card("Against the client's goals")).toContainText(`${m.returned.n} of ${m.returned.of} · goal below 24%`);
  await expect(card("Forecast for 1,000 failed deliveries")).toContainText("a forecast, not a measurement");
  // Every figure is shown with its definition.
  for (const [name, def] of Object.entries(DEFINITIONS)) await expect(card(name), name).toContainText(def);
  // Sources switch on and off; the last one stays on, so the page always counts something.
  await sources.nth(2).click();
  await expect(page.getByText(/eligible NDRs from Live and Test parcels:/)).toBeVisible();
  await expect(page.getByText("Not counted here: 1 where our script answered for the customer.")).toBeVisible();
  await sources.nth(0).click();
  await expect(page.getByText(/eligible NDRs from Test parcels:/)).toBeVisible();
  await sources.nth(1).click();
  await expect(sources.nth(1)).toHaveAttribute("aria-pressed", "true");
  await sources.nth(0).click();
  await expect(page.getByText(/eligible NDRs from Live and Test parcels:/)).toBeVisible();
});

// Brand settings on screen: the editor, the previews that follow the unsaved form, the save and its audit trail.
test("Brands: the preview follows the form; saving applies it and the change is in the history", async ({ page }) => {
  await asMode(page, "ops");
  await page.goto(`${base}/brands`);
  const first = page.getByRole("navigation", { name: "Brands" }).getByRole("link").first();
  await expect(first).toHaveAttribute("aria-current", "page");
  const brand = (await first.textContent())?.trim() ?? "";
  await expect(page.getByRole("heading", { level: 2, name: brand })).toBeVisible();
  await expect(page.getByText("This brand uses the defaults.")).toBeVisible();
  const english = page.locator('[data-preview="en"]');
  await expect(english).toHaveText(/^Hi Asha, this is about your .+ order \(Wireless earbuds\)\./);

  await page.getByRole("radio", { name: "Formal" }).click();
  await expect(english).toHaveText(/^Hello Asha, this message is about your .+ order/);
  await page.getByRole("combobox", { name: "Reason for the preview" }).selectOption("CUSTOMER_REFUSED");
  await expect(english).toContainText("Should we deliver it again, or return it to the seller?");
  await page.getByRole("switch", { name: /Send it back/ }).click();
  await expect(english).not.toContainText("return it to the seller");
  await expect(english).toContainText("Which day and time suits you?");
  await page.getByRole("button", { name: "தமிழ்" }).click(); // the brand stops using Tamil: a Tamil customer gets English
  await expect(page.locator('[data-preview="ta"]')).toHaveText((await english.textContent()) ?? "");

  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save changes" })).toBeDisabled();
  const saved = (await (await page.request.get(`${base}/api/console/brands`)).json()) as { brands: { brand: string; config: { tone: string; languages: string[]; actions: { rto: boolean } } }[] };
  expect(saved.brands.find((b) => b.brand === brand)?.config).toMatchObject({ tone: "formal", languages: ["en", "hi", "hinglish"], actions: { rto: false } });
  const me = (await (await page.request.get(`${base}/api/console/me`)).json()) as { email: string }; // this page's desk
  await page.getByRole("button", { name: new RegExp(`^Last changed by ${me.email} at `) }).click();
  const history = page.getByRole("dialog");
  await expect(history).toContainText("Tone: Warm → Formal");
  await expect(history).toContainText("Languages: English, हिंदी, Hinglish, தமிழ் → English, हिंदी, Hinglish");
  await expect(history).toContainText("Send it back: on → off");
  await fonts(page);
  await page.screenshot({ path: shot("brands-history-1440") });
  expect(await axe(page, "brands-history")).toEqual([]);
});

// Each screen with what shows it has loaded.
const READY = {
  queue: (p) => p.locator("tbody tr[data-row]").first(),
  live: (p) => p.getByRole("region", { name: "Open shipments" }).getByRole("link").first(),
  conversation: (p) => p.getByRole("heading", { name: "Shipment" }),
  report: (p) => p.getByText("Built from stored records"),
  metrics: (p) => p.getByRole("heading", { name: "Rescues by hour" }),
  brands: (p) => p.locator('[data-preview="ta"]'),
  customers: (p) => p.getByRole("img", { name: "QR code: t.me/dellivery_ndr_rescue_bot" }), // the card comes with the conversation, after the opener
  ui: (p) => p.getByRole("heading", { name: "Components" }),
  gone: (p) => p.getByRole("heading", { name: "Not here" }),
  "other-mode": (p) => p.getByRole("button", { name: /^Switch to / }),
} satisfies Record<string, (p: Page) => Locator>;

test("every console screen: screenshots at 1440 × 900, 1366 × 768 and phone width; axe; no sideways scrolling at 1280 × 720", async ({ page }) => {
  await asMode(page, "desk");
  // Each in its own mode; "other-mode" is the Ops head's Metrics opened as the Desk team.
  const screens: [keyof typeof READY, string, Mode][] = [
    ["queue", `${base}/queue`, "desk"],
    ["live", `${base}/live`, "ops"],
    ["conversation", `${base}/c/${main.id}`, "desk"],
    ["report", `${base}/c/${main.id}/report`, "ops"],
    ["metrics", `${base}/metrics`, "ops"],
    ["brands", `${base}/brands`, "ops"],
    ["gone", `${base}/try`, "desk"], // no Try it page any more
    ["customers", `${base}/customers?c=${main.id}`, "customer"],
    ["ui", `${base}/ui`, "desk"],
    ["other-mode", `${base}/metrics`, "desk"],
  ];
  const problems: string[] = [];
  for (const [name, url, mode] of screens) {
    await setMode(page, mode);
    for (const [width, height] of [
      [1366, 768],
      [1440, 900],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.goto(url);
      await expect(READY[name](page)).toBeVisible();
      await fonts(page);
      await page.screenshot({ path: shot(`${name}-${width}`), fullPage: true });
    }
    problems.push(...(await axe(page, name)));
    await page.setViewportSize({ width: 1280, height: 720 });
    expect.soft(await sideways(page), `${name} scrolls sideways at 1280 × 720`).toEqual([]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: shot(`${name}-phone`), fullPage: true });
    expect.soft(await sideways(page), `${name} scrolls sideways at phone width`).toEqual([]);
  }
  expect(problems).toEqual([]);
});

test("LLM degraded: the top bar says so while the model's last call failed", async ({ page }) => {
  await asMode(page, "desk");
  let n = 0;
  const call = (outcome: string) => w.db.insert(llmCalls).values({ conversationId: null, model: "m", outcome, ms: 1, at: new Date(w.now().getTime() + ++n * 1000) });
  const badge = page.getByRole("status").filter({ hasText: "LLM degraded" });
  await call("timeout");
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto(`${base}/queue`);
  await expect(badge).toBeVisible();
  await fonts(page);
  await page.screenshot({ path: shot("llm-degraded-360") });
  expect(await sideways(page)).toEqual([]);
  expect(await axe(page, "llm-degraded")).toEqual([]);
  await call("ok");
  await page.reload();
  await expect(page.locator("tbody tr[data-row]").first()).toBeVisible();
  await expect(badge).toHaveCount(0);
});

// A customer from the bot's link has picked no mode: their pages carry nothing but the templates' words, no Home link.
test("a customer's chat and the tracking page, from the bot's link", async ({ browser }) => {
  const problems: string[] = [];
  const ctx = await browser.newContext({ viewport: { width: 360, height: 760 } }); // the narrowest phone we design for
  const page = await ctx.newPage();
  await page.goto(`${base}/chat/${chatToken(main.id)}`);
  await expect(page.locator('[data-author="bot"]').first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Home" })).toHaveCount(0);
  await fonts(page);
  await page.screenshot({ path: shot("chat-360"), fullPage: true });
  expect.soft(await sideways(page), "the chat scrolls sideways at 360 px").toEqual([]);
  problems.push(...(await axe(page, "chat")));
  await ctx.close();

  // A booked customer's chat carries the link chip; it opens the tracking page, and "change time" goes back.
  const token = chatToken(bookedId);
  const tv = (await (await w.app.request(`/api/track/${token}`)).json()) as { ui: { title: string; change: string } };
  const tctx = await browser.newContext({ viewport: { width: 360, height: 760 } });
  const tp = await tctx.newPage();
  await tp.goto(`${base}/chat/${token}`);
  await tp.getByRole("link", { name: tv.ui.title }).click();
  await expect(tp.getByRole("heading", { level: 1, name: tv.ui.title })).toBeVisible();
  await expect(tp.getByRole("listitem")).toHaveCount(4); // attempted, booked, out, delivered
  await expect(tp.getByRole("link", { name: "Home" })).toHaveCount(0);
  await fonts(tp);
  await tp.screenshot({ path: shot("track-360"), fullPage: true });
  expect.soft(await sideways(tp), "the tracking page scrolls sideways at 360 px").toEqual([]);
  problems.push(...(await axe(tp, "track")));
  await tp.getByRole("link", { name: tv.ui.change }).click();
  await expect(tp.locator('[data-author="bot"]').first()).toBeVisible();
  await tctx.close();
  expect(problems).toEqual([]);
});

test("Home: the pilot's figures and nothing personal; the three ways in, and the four small steps", async ({ browser }) => {
  const figures = (await (await w.app.request("/api/home")).json()) as HomeView;
  expect(figures.doubles).toBe(0); // It should read 0
  const problems: string[] = [];
  for (const [name, width, height] of [
    ["home-1440", 1440, 900],
    ["home-1366", 1366, 768],
    ["home-phone", 360, 760],
  ] as const) {
    const ctx = await browser.newContext({ viewport: { width, height } });
    await seenOffer(ctx);
    const page = await ctx.newPage();
    await page.goto(`${base}/`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Every failed delivery gets a second chance.");
    await expect(page.locator("dl dd")).toHaveText([figures.contacted, figures.waiting, figures.desk, figures.doubles].map(String));
    await expect(page.getByText(playedNote(1))).toBeVisible();
    await expect(page.getByText(/masked before any AI|the messages stop|Our logs hold/u)).toHaveCount(0); // no fine print
    await fonts(page);
    await page.screenshot({ path: shot(name), fullPage: true });
    expect.soft(await sideways(page), `${name} scrolls sideways`).toEqual([]);
    problems.push(...(await axe(page, name)));
    if (width === 1366) {
      await page.setViewportSize({ width: 1280, height: 720 });
      expect.soft(await sideways(page), "home scrolls sideways at 1280 × 720").toEqual([]);
      const text = await page.locator("body").innerText(); // No AWB, no name
      expect(text).not.toContain(main.awb);
      expect(text).not.toContain("Desk Flow");
    }
    await ctx.close();
  }
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await seenOffer(ctx);
  const page = await ctx.newPage();
  await page.goto(`${base}/`);
  const modes = page.getByRole("region", { name: "Choose how you work" });
  await expect(modes.getByRole("heading", { level: 3 })).toHaveText(["Customers", "Desk team", "Ops head"]);
  await expect(page.getByRole("banner").getByRole("link", { name: "Choose a mode" })).toBeVisible(); // nothing picked yet
  await modes.getByRole("link", { name: "Start as a customer" }).click();
  await expect(page).toHaveURL(`${base}/customers`);
  await expect(consoleNav(page).getByRole("link")).toHaveText(["Home", "Customers"]);
  await page.goto(`${base}/`);
  await page.getByRole("region", { name: "Test it in four small steps" }).getByRole("link", { name: "Make a test parcel" }).click(); // the Customers page
  await expect(page).toHaveURL(`${base}/customers`);
  await expect(page.getByRole("button", { name: "Make a test parcel" })).toBeVisible();
  await expect(consoleNav(page).getByRole("link")).toHaveText(["Home", "Customers"]);
  await ctx.close();
  expect(problems).toEqual([]);
});

test("Home: See walkthrough is in the first screen at every width and opens the video in a new tab", async ({ browser }) => {
  for (const [width, height] of [
    [1440, 900],
    [1366, 768],
    [360, 760],
  ] as const) {
    const ctx = await browser.newContext({ viewport: { width, height } });
    await seenOffer(ctx);
    const page = await ctx.newPage();
    await page.goto(`${base}/`);
    const watch = page.getByRole("link", { name: /^See walkthrough/u });
    await expect(watch, `whole and unscrolled at ${width} × ${height}`).toBeInViewport({ ratio: 1 });
    await expect(watch).toHaveAttribute("href", "https://youtu.be/V6dU0IYLNZE");
    await expect(watch).toHaveAttribute("target", "_blank");
    await expect(watch).toHaveAttribute("rel", "noopener noreferrer");
    await ctx.close();
  }
});

// Home offers the walkthrough once: on a first visit that starts on Home. Not on the way back to Home from another page,
// not after a mode switch, not on a later visit, and not when the visit starts on another page.
test("Home: See walkthrough pops up on a first visit, and never on the way back, after a mode switch or on a later visit", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.clock.setFixedTime(w.now());
  await page.goto(`${base}/`);
  const offer = page.getByRole("dialog", { name: "See the walkthrough" });
  await expect(offer).toBeVisible();
  await expect(offer.getByRole("link", { name: /^See walkthrough/u })).toHaveAttribute("href", "https://youtu.be/V6dU0IYLNZE");
  await expect(offer.getByRole("link", { name: /^See walkthrough/u })).toBeFocused(); // Enter plays it
  await expect(offer).not.toContainText("Six and a half minutes"); // just the title and the two buttons
  await fonts(page);
  await page.screenshot({ path: shot("home-walkthrough-offer") });
  expect(await axe(page, "home-walkthrough-offer")).toEqual([]);
  await offer.getByRole("button", { name: "Not now" }).click();
  await expect(offer).toHaveCount(0);
  const figures = page.locator("dl dd").first(); // the figures load after Home has mounted, so a late offer would be open by then

  // Into a mode, back to the modes from the top bar, a switch, and Home again: no offer.
  await page.getByRole("link", { name: "Start as the desk team" }).click();
  await expect(page).toHaveURL(`${base}/queue`);
  await page.getByRole("link", { name: "Mode: Desk team" }).click();
  await expect(page).toHaveURL(`${base}/#modes`);
  await expect(figures).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("link", { name: "Start as the ops head" }).click();
  await expect(page).toHaveURL(`${base}/metrics`);
  await consoleNav(page).getByRole("link", { name: "Home" }).click();
  await expect(page).toHaveURL(`${base}/`);
  await expect(figures).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload(); // a later visit
  await expect(figures).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await ctx.close();

  // A first visit that starts on another page: Home, reached from there, offers nothing.
  const other = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await other.newPage();
  await asMode(p, "desk");
  await p.goto(`${base}/queue`);
  await consoleNav(p).getByRole("link", { name: "Home" }).click();
  await expect(p).toHaveURL(`${base}/`);
  await expect(p.locator("dl dd").first()).toBeVisible();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await other.close();

  // At phone width the offer fits, its buttons stacked.
  const phone = await browser.newContext({ viewport: { width: 360, height: 760 } });
  const pp = await phone.newPage();
  await pp.goto(`${base}/`);
  const small = pp.getByRole("dialog", { name: "See the walkthrough" });
  await expect(small.getByRole("link", { name: /^See walkthrough/u })).toBeInViewport({ ratio: 1 });
  await expect(small.getByRole("button", { name: "Not now" })).toBeInViewport({ ratio: 1 });
  await fonts(pp);
  await pp.screenshot({ path: shot("home-walkthrough-offer-phone") });
  expect(await sideways(pp), "the offer scrolls sideways at phone width").toEqual([]);
  await phone.close();
});

test("the first load is under 350 KB of gzipped JS", () => {
  const html = readFileSync("dist/web/index.html", "utf8");
  const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/gu)].map((m) => m[1] as string);
  const kb = files.reduce((sum, f) => sum + gzipSync(readFileSync(`dist/web${f}`)).length, 0) / 1000;
  expect(files.length).toBeGreaterThan(0);
  expect(kb).toBeLessThan(350);
});

// The timeline scrolls in its own box: beside the chat it ends where the chat ends, it opens
// at the latest note, and a keyboard can reach it to scroll.
test("the timeline scrolls in its own box, level with the chat, opened at the latest note", async ({ page }) => {
  await asMode(page, "desk");
  const measure = (list: Locator) =>
    list.evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight, top: Math.ceil(el.scrollTop), bottom: Math.round(el.getBoundingClientRect().bottom), tab: el.tabIndex }));
  const bottomOf = async (l: Locator) => {
    const b = await l.boundingBox();
    return Math.round((b?.y ?? 0) + (b?.height ?? 0));
  };

  // A conversation of its own with a dozen notes and a Why panel, taller than the 680 px chat.
  const n = w.mock.addNdr(w.liveKey, { reason_code: "CUSTOMER_NOT_REACHABLE", customer: { name: "Long Timeline", phone: "9000066666", preferred_language: "en" } });
  await poll({ db: w.db, tms: w.engine.tms(w.live), tenantId: w.live.id, now: w.now });
  const s = await startConversation(w.engine, w.live, n.awb, "live");
  if (!s.ok) throw new Error(`start failed: ${s.status}`);
  for (const text of ["hello", "who is this?", "what happened to my parcel", "ok", "tomorrow evening", "yes"]) await handleInbound(w.engine, s.conversationId, text);
  await page.goto(`${base}/c/${s.conversationId}`);
  const list = page.getByRole("list", { name: "Timeline" });
  await expect(list.getByRole("listitem").last()).toBeVisible();
  const m = await measure(list);
  expect(m.scroll).toBeGreaterThan(m.client);
  expect(m.top + m.client).toBeGreaterThanOrEqual(m.scroll - 1);
  expect(m.bottom).toBe(await bottomOf(page.getByRole("region", { name: "Chat" })));
  expect(m.tab).toBe(0);
});

// At 1440 px and wider the feed is a side column; it kept growing with every event. It scrolls in its own box there too.
test("the live feed scrolls in its own box, also as the side column at 1440 px and wider", async ({ page }) => {
  await asMode(page, "desk");
  await page.setViewportSize({ width: 1600, height: 720 });
  for (const [name, phone] of [["Feed One", "9000077771"], ["Feed Two", "9000077772"]] as const) {
    const n = w.mock.addNdr(w.liveKey, { reason_code: "CUSTOMER_NOT_REACHABLE", customer: { name, phone, preferred_language: "en" } });
    await poll({ db: w.db, tms: w.engine.tms(w.live), tenantId: w.live.id, now: w.now });
    const s = await startConversation(w.engine, w.live, n.awb, "live");
    if (!s.ok) throw new Error(`start failed: ${s.status}`);
    for (const text of ["hello", "who is this?", "tomorrow evening", "yes"]) await handleInbound(w.engine, s.conversationId, text);
  }
  await page.goto(`${base}/live`);
  const list = page.getByRole("list", { name: "Latest events" });
  await expect(list.getByRole("listitem").first()).toBeVisible();
  const m = await list.evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight, max: getComputedStyle(el).maxHeight, tab: el.tabIndex, vh: window.innerHeight }));
  expect(m.max).not.toBe("none");
  expect(m.client).toBeLessThanOrEqual(m.vh * 0.75);
  expect(m.scroll).toBeGreaterThan(m.client);
  expect(m.tab).toBe(0);
});

// The open shipments grew the page by one tall row each. They scroll in their own box, the column heads stay at its
// top, and a keyboard can reach it to scroll.
test("Live tracking's shipments scroll in their own box, with the column heads held at its top", async ({ page }) => {
  await asMode(page, "desk");
  await page.setViewportSize({ width: 1440, height: 720 });
  for (const [name, phone] of [["List One", "9000088881"], ["List Two", "9000088882"], ["List Three", "9000088883"], ["List Four", "9000088884"]] as const) {
    const n = w.mock.addNdr(w.liveKey, { reason_code: "CUSTOMER_NOT_REACHABLE", customer: { name, phone, preferred_language: "en" } });
    await poll({ db: w.db, tms: w.engine.tms(w.live), tenantId: w.live.id, now: w.now });
    const s = await startConversation(w.engine, w.live, n.awb, "live");
    if (!s.ok) throw new Error(`start failed: ${s.status}`);
  }
  await page.goto(`${base}/live`);
  const box = page.getByRole("region", { name: "Open shipments" });
  await expect(box.getByRole("listitem").first()).toBeVisible();
  const m = await box.evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight, tab: el.tabIndex, vh: window.innerHeight }));
  expect(m.client).toBeLessThanOrEqual(m.vh * 0.75);
  expect(m.scroll).toBeGreaterThan(m.client);
  expect(m.tab).toBe(0);
  await box.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  const [head, frame] = await Promise.all([box.getByText("Shipment", { exact: true }).boundingBox(), box.boundingBox()]);
  expect(Math.abs((head?.y ?? 0) - (frame?.y ?? 0))).toBeLessThan(24);
  // The page ends where its boxes end: nothing inside the list (a screen-reader label) stretches it past them.
  const past = await page.evaluate(() => document.documentElement.scrollHeight - Math.max(...[...document.querySelectorAll("section")].map((s) => s.getBoundingClientRect().bottom + window.scrollY)));
  expect(past).toBeLessThan(120);
});

// A message landing moved the whole page (scrollIntoView scrolls every box up to the window). Only the chat box
// follows, and only when the reader was at its bottom.
test("a message landing scrolls only the chat box, and only when it was at the bottom; the page stays put", async ({ page }) => {
  await asMode(page, "desk");
  await page.setViewportSize({ width: 1280, height: 720 });
  const n = w.mock.addNdr(w.liveKey, { reason_code: "CUSTOMER_NOT_REACHABLE", customer: { name: "Page Stays", phone: "9000055555", preferred_language: "en" } });
  await poll({ db: w.db, tms: w.engine.tms(w.live), tenantId: w.live.id, now: w.now });
  const s = await startConversation(w.engine, w.live, n.awb, "live");
  if (!s.ok) throw new Error(`start failed: ${s.status}`);
  for (const text of ["hello", "who is this?", "what happened to my parcel", "ok", "hmm", "fine"]) await handleInbound(w.engine, s.conversationId, text);
  await page.goto(`${base}/c/${s.conversationId}`);
  const log = page.getByRole("log", { name: "Messages" });
  await expect(log.getByText("fine", { exact: true })).toBeVisible();
  const state = () =>
    log.evaluate((el) => ({ page: Math.round(window.scrollY), gap: Math.round(el.scrollHeight - el.scrollTop - el.clientHeight), top: Math.round(el.scrollTop), scrolls: el.scrollHeight > el.clientHeight }));
  await page.evaluate(() => window.scrollTo(0, 0));
  expect(await state()).toMatchObject({ page: 0, scrolls: true });
  expect((await state()).gap).toBeLessThan(40); // opened at the latest message

  await handleInbound(w.engine, s.conversationId, "are you there");
  await expect(log.getByText("are you there")).toBeVisible();
  await expect.poll(async () => (await state()).gap).toBeLessThan(40); // it followed
  expect((await state()).page).toBe(0); // the page didn't move

  await log.evaluate((el) => el.scrollTo(0, 0)); // the reader scrolls up to read
  await expect.poll(async () => (await state()).top).toBe(0);
  await handleInbound(w.engine, s.conversationId, "hello again");
  await expect(log.getByText("hello again")).toBeVisible();
  expect(await state()).toMatchObject({ page: 0, top: 0 }); // left where they were reading
});

// Switching pages keeps what was typed and picked: the top bar goes back to each page as it
// was left, half-typed text waits in its box, and a mode's pages wait as they were while another mode works.
test("switching pages keeps the queue's filters, the customer you were, half-typed replies and the brand search", async ({ page }) => {
  await asMode(page, "desk");
  const nav = consoleNav(page);
  await page.goto(`${base}/queue`);
  await page.getByRole("combobox", { name: "Reason" }).selectOption("ADDRESS_ISSUE");
  await expect(page).toHaveURL(/reason=ADDRESS_ISSUE/);
  await nav.getByRole("link", { name: "Live tracking" }).click();
  await expect(page).toHaveTitle("Live tracking · Dellivery NDR Rescue"); // its own tab title, not the Queue's
  await nav.getByRole("link", { name: "Queue" }).click();
  await expect(page).toHaveURL(/reason=ADDRESS_ISSUE/);
  await expect(page.getByRole("combobox", { name: "Reason" })).toHaveValue("ADDRESS_ISSUE");

  // The customer's half-typed reply on the Customers page, and the customer you were.
  const made = await page.request.post(`${base}/api/console/try`, { data: { reason: "CUSTOMER_NOT_REACHABLE", language: "en" } });
  expect(made.status()).toBe(200);
  const id = (await made.json()).id as string;
  await nav.getByRole("link", { name: "Home" }).click();
  await page.getByRole("link", { name: "Start as a customer" }).click();
  await expect(page).toHaveURL(`${base}/customers`);
  await page.goto(`${base}/customers?c=${id}`);
  const phoneBox = page.getByRole("region", { name: "The customer's chat" }).getByRole("textbox", { name: "Type a message" });
  await phoneBox.fill("half a reply");
  await nav.getByRole("link", { name: "Home" }).click();
  await page.getByRole("banner").getByRole("link", { name: "Continue as Customer" }).click();
  await expect(page).toHaveURL(`${base}/customers?c=${id}`);
  await expect(phoneBox).toHaveValue("half a reply");

  // The desk's half-typed reply, kept per conversation.
  await nav.getByRole("link", { name: "Home" }).click();
  await page.getByRole("link", { name: "Start as the desk team" }).click();
  await page.goto(`${base}/c/${id}`);
  await page.getByRole("button", { name: /^Take over/ }).click();
  const deskBox = page.getByRole("textbox", { name: "Type to the customer" });
  await deskBox.fill("a desk draft");
  await nav.getByRole("link", { name: "Live tracking" }).click();
  await page.goBack();
  await expect(deskBox).toHaveValue("a desk draft");

  // The Ops head's Brands page keeps its search and unsaved edits the same way.
  await nav.getByRole("link", { name: "Home" }).click();
  await page.getByRole("link", { name: "Start as the ops head" }).click();
  await expect(page).toHaveURL(/\/metrics/);
  await nav.getByRole("link", { name: "Brands" }).click();
  await page.getByRole("textbox", { name: "Search brands" }).fill("wake");
  const nameBox = page.getByLabel("Display name");
  await nameBox.fill("Not saved yet");
  await nav.getByRole("link", { name: "Metrics" }).click();
  await nav.getByRole("link", { name: "Brands" }).click();
  await expect(page.getByRole("textbox", { name: "Search brands" })).toHaveValue("wake");
  await expect(nameBox).toHaveValue("Not saved yet");

  // Back to the desk: its queue is as it was left.
  await nav.getByRole("link", { name: "Home" }).click();
  await page.getByRole("link", { name: "Start as the desk team" }).click();
  await expect(page).toHaveURL(/reason=ADDRESS_ISSUE/);
});

// The Queue tab keeps your place: leave a conversation for another page and the Queue tab
// brings it back; "Back to queue" goes to the list as it was left.
test("the Queue tab goes back to the conversation you left, and Back to queue goes to the list", async ({ page }) => {
  await asMode(page, "desk");
  const nav = consoleNav(page);
  const rows = page.locator("tbody tr[data-row]");
  await page.goto(`${base}/queue`);
  await page.getByRole("textbox", { name: "Search AWB" }).fill(main.awb.slice(-6).toLowerCase());
  await expect(page).toHaveURL(/q=/);
  await expect(rows).toHaveCount(1);
  const listUrl = page.url();
  await rows.first().click();
  await expect(page).toHaveURL(`${base}/c/${main.id}`);

  await nav.getByRole("link", { name: "Live tracking" }).click();
  await expect(page).toHaveURL(`${base}/live`);
  await nav.getByRole("link", { name: "Queue" }).click();
  await expect(page).toHaveURL(`${base}/c/${main.id}`);

  await page.getByRole("link", { name: "Back to queue" }).click();
  await expect(page).toHaveURL(listUrl);
  await expect(rows).toHaveCount(1);

  // Back on the list, the Queue tab stays on the list. On a conversation, the Queue tab itself goes to the list.
  await nav.getByRole("link", { name: "Live tracking" }).click();
  await nav.getByRole("link", { name: "Queue" }).click();
  await expect(page).toHaveURL(listUrl);
  await rows.first().click();
  await expect(page).toHaveURL(`${base}/c/${main.id}`);
  await nav.getByRole("link", { name: "Queue" }).click();
  await expect(page).toHaveURL(listUrl);
});

// Nobody signs in, so Reveal needs no password: the audit log says which desk looked.
test("the desk's Reveal shows the phone and address with no password, and the audit log records it", async ({ page }) => {
  await asMode(page, "desk");
  const before = (await w.db.select().from(auditLog).where(and(eq(auditLog.conversationId, main.id), eq(auditLog.action, "reveal")))).length;
  await page.goto(`${base}/c/${main.id}`);
  await page.getByRole("button", { name: "Reveal" }).click();
  await expect(page.getByText("Revealed for Desk Flow. This is in the audit log.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Shipment" })).toContainText("9000077777");
  expect(await w.db.select().from(auditLog).where(and(eq(auditLog.conversationId, main.id), eq(auditLog.action, "reveal")))).toHaveLength(before + 1);
});

// The three modes: picked on Home, each sees only its own pages, and Home is a tab on every
// page. A page of another mode, opened by its address, says whose it is and offers the switch.
test("modes: the Desk team and the Ops head each see only their pages; another mode's page offers the switch; Home is everywhere", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await seenOffer(ctx);
  const page = await ctx.newPage();
  await page.clock.setFixedTime(w.now());
  const nav = consoleNav(page);
  await page.goto(`${base}/`);
  await page.getByRole("link", { name: "Start as the desk team" }).click();
  await expect(page).toHaveURL(`${base}/queue`);
  await expect(nav.getByRole("link")).toHaveText(["Home", "Queue", "Ring Rescue", "Live tracking"]);
  await expect(page.getByRole("link", { name: "Mode: Desk team" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Source" }).locator("option")).toHaveText(["Source: All", "Source: Live", "Source: Test parcels", "Source: Simulated"]); // never eval

  await page.goto(`${base}/metrics`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This page is for the Ops head");
  await expect(page.getByRole("toolbar", { name: "Source" })).toHaveCount(0);
  await page.getByRole("button", { name: "Switch to Ops head" }).click();
  await expect(nav.getByRole("link")).toHaveText(["Home", "Metrics", "Live tracking", "Brands"]);
  await expect(page.getByRole("toolbar", { name: "Source" }).getByRole("button")).toHaveText(["Live", "Test parcels", "Simulated", "Eval"]);

  // The Ops head's Live tracking opens each shipment's report, and the report goes back there.
  await nav.getByRole("link", { name: "Live tracking" }).click();
  await page.getByRole("region", { name: "Open shipments" }).getByRole("link", { name: main.awb }).click();
  await expect(page).toHaveURL(`${base}/c/${main.id}/report`);
  await expect(page.locator("article dl dd").first()).toHaveText("Desk Flow");
  await page.getByRole("link", { name: "← Back to live tracking" }).click();
  await expect(page).toHaveURL(`${base}/live`);

  await nav.getByRole("link", { name: "Home" }).click();
  await expect(page).toHaveURL(`${base}/`);
  await page.getByRole("banner").getByRole("link", { name: "Continue as Ops head" }).click();
  await expect(page).toHaveURL(`${base}/metrics`);
  await ctx.close();
});

// The Customers page: customer mode picks any customer in the queue and replies as them. It
// all goes through the engine, so the desk's open conversation shows it with no reload, and the customer's own
// tracking beside the chat moves as the booking lands. The Telegram card for that customer is there too.
test("customer mode: pick a customer in the queue and reply as them; the desk sees it live; their tracking and Telegram beside; a test parcel; Home and the switch", async ({ browser }) => {
  const n = w.mock.addNdr(w.liveKey, { reason_code: "CUSTOMER_NOT_REACHABLE", customer: { name: "Zoya Picked", phone: "9000055555", preferred_language: "en" } });
  await poll({ db: w.db, tms: w.engine.tms(w.live), tenantId: w.live.id, now: w.now });
  const s = await startConversation(w.engine, w.live, n.awb, "live"); // the bot has written to Zoya
  if (!s.ok) throw new Error(`start failed: ${s.status}`);
  const id = s.conversationId;
  const problems: string[] = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await seenOffer(ctx);
  const page = await ctx.newPage();
  await page.goto(`${base}/`);
  await page.getByRole("region", { name: "Choose how you work" }).getByRole("link", { name: "Start as a customer" }).click();
  await expect(page).toHaveURL(`${base}/customers`);
  await expect(consoleNav(page).getByRole("link")).toHaveText(["Home", "Customers"]);
  const picker = page.getByRole("region", { name: "Customers in the queue" });
  await expect(picker.getByRole("link", { name: new RegExp(main.awb) })).toBeVisible();
  // A chat our script answered says so, as on Live tracking; a real customer's has no tag.
  await expect(picker.locator(`a[href="/customers?c=${bookedId}"]`)).toContainText("Simulated");
  await expect(picker.getByRole("link", { name: new RegExp(main.awb) })).not.toContainText(/Simulated|Test parcels/u);
  await picker.getByRole("searchbox", { name: "Find a customer" }).fill("zoya");
  await expect(picker.getByRole("link")).toHaveCount(1);
  await picker.getByRole("link", { name: new RegExp(n.awb) }).click();
  await expect(page).toHaveURL(`${base}/customers?c=${id}`);
  await expect(picker.getByRole("link", { name: new RegExp(n.awb) })).toHaveAttribute("aria-current", "true");

  // The desk has her conversation open in another tab of the same browser: each tab keeps its own mode.
  const desk = await ctx.newPage();
  await asMode(desk, "desk");
  await desk.goto(`${base}/c/${id}`);
  await expect(desk.getByRole("heading", { name: "Shipment" })).toBeVisible();

  // Reply as her, in the phone: the desk's chat and timeline show it, and her tracking moves as the booking lands.
  const phone = page.getByRole("region", { name: "The customer's chat" });
  await expect(phone.locator('[data-author="bot"]').first()).toBeVisible();
  const say = async (text: string) => {
    await phone.getByRole("textbox").fill(text);
    await phone.getByRole("textbox").press("Enter");
    await expect(phone.locator('[data-author="customer"]').last()).toContainText(text);
    await expect(phone.locator("[data-author]").last()).toHaveAttribute("data-author", "bot"); // the send's answer carries the bot's reply
  };
  await say("tomorrow evening please");
  await expect(desk.locator('[data-author="customer"]').last()).toContainText("tomorrow evening please");
  await expect(desk.getByRole("list", { name: "Timeline" })).toContainText("Customer replied");
  await say("yes");
  await expect(desk.getByRole("list", { name: "Timeline" })).toContainText("Customer said yes");
  const token = chatToken(id);
  const track = (await (await w.app.request(`/api/track/${token}`)).json()) as { ui: { title: string }; steps: { key: string; state: string; detail?: string | null }[] };
  const tms = track.steps.find((x) => x.key === "tms");
  expect(tms?.state).toBe("done");
  await expect(page.getByRole("region", { name: track.ui.title })).toContainText(tms?.detail ?? "no detail");
  expect(booked(n.awb)).toBe(1);
  // The same customer on Telegram, from the QR or the link.
  const tg = page.getByRole("region", { name: "Continue on Telegram" });
  await expect(tg.getByRole("link", { name: "t.me/dellivery_ndr_rescue_bot", exact: true })).toHaveAttribute("href", /^https:\/\/t\.me\/dellivery_ndr_rescue_bot\?start=[0-9a-f]{64}$/u);
  await expect(tg).toContainText("press Start in Telegram");
  problems.push(...(await axe(page, "customers")));
  await desk.close();

  // A fresh test parcel, for when nobody in the queue suits: any reason, any language.
  await picker.getByRole("combobox", { name: "Reason" }).selectOption("ADDRESS_ISSUE");
  await picker.getByRole("combobox", { name: "Language" }).selectOption("ta");
  await picker.getByRole("button", { name: "Make a test parcel" }).click();
  await expect(page).not.toHaveURL(`${base}/customers?c=${id}`);
  await expect(page).toHaveURL(/\/customers\?c=[0-9a-f-]{36}$/u);
  const made = new URL(page.url()).searchParams.get("c") as string;
  const chat = (await (await w.app.request(`/api/chat/${chatToken(made)}`)).json()) as { demo: boolean; language: string; ui: { demo: string } };
  expect([chat.demo, chat.language]).toEqual([true, "ta"]);
  const madeView = (await (await w.desk()).get(`/api/console/conversations/${made}`)).body as { reason: string; source: string };
  expect([madeView.reason, madeView.source]).toEqual(["ADDRESS_ISSUE", "demo"]);
  await expect(phone.getByText(chat.ui.demo)).toBeVisible(); // "Demo · test parcel", in the chat's language

  // Home, and back to the same customer.
  await consoleNav(page).getByRole("link", { name: "Home" }).click();
  await expect(page).toHaveURL(`${base}/`);
  await page.getByRole("banner").getByRole("link", { name: "Continue as Customer" }).click();
  await expect(page).toHaveURL(`${base}/customers?c=${made}`);

  await page.goto(`${base}/track/${chatToken(bookedId)}`);
  await expect(page.getByRole("link", { name: "Home" })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${base}/queue`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This page is for the Desk team");
  await expect(page.locator("tbody tr[data-row]")).toHaveCount(0);
  await expect(consoleNav(page).getByRole("link")).toHaveText(["Home", "Customers"]);
  problems.push(...(await axe(page, "other-mode-customer")));
  expect.soft(await sideways(page), "the switch scrolls sideways at phone width").toEqual([]);
  await page.getByRole("link", { name: "Back to Customers" }).click();
  await expect(page).toHaveURL(`${base}/customers?c=${made}`);
  await ctx.close();
  expect(problems).toEqual([]);
});
