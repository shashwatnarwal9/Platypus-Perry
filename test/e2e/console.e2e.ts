// Gate 5 (section 12; UI §11, §12): the console in real Chromium against the in-process app. The desk's flow: filter,
// open, take over in the middle of a bot turn, reply, book, hand back. Then every screen at 1440 × 900, 1366 × 768 and
// phone width: screenshots for the gate report in test-results/screens, an axe check, no sideways scrolling at
// 1280 × 720. Needs `vite build` first (npm run test:e2e).
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import AxeBuilder from "@axe-core/playwright";
import { serve } from "@hono/node-server";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { DEFINITIONS, type Metrics, metricsPath } from "../../src/core/metrics.js";
import type { Reading } from "../../src/core/parse.js";
import type { HomeView } from "../../src/core/view.js";
import { chatToken } from "../../src/server/crypto.js";
import { handleInbound, startConversation } from "../../src/server/engine.js";
import { poll } from "../../src/server/feed.js";
import type { LlmReader } from "../../src/server/llm.js";
import { llmCalls } from "../../src/server/schema.js";
import { OPS_PASSWORD, type World, world } from "../helpers/world.js";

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
  w = await world({ at: "2026-12-21T05:00:10Z", ndrs: 14, llm }); // Monday 10:30 IST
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
async function signedIn(page: Page) {
  const { cookie } = await w.signIn("ops", "ravi@example.com");
  const at = cookie.indexOf("=");
  await page.context().addCookies([{ name: cookie.slice(0, at), value: cookie.slice(at + 1), url: base }]);
  await page.clock.setFixedTime(w.now()); // the page's clock is the app's frozen clock, so ages agree with the flags
}

test("the desk: filter, open, take over in the middle of a bot turn, reply, book, hand back", async ({ page }) => {
  await page.clock.setFixedTime(w.now());
  await page.goto(`${base}/queue`); // no sign-in: whoever opens the site is the desk (the user's ask, 24 Dec)
  await expect(page).toHaveURL(`${base}/queue`);
  await expect(page.getByText("access · sandbox only")).toHaveCount(0);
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

  // Reply as the desk.
  await page.getByRole("textbox", { name: "Type to the customer" }).fill("Hello, this is Ravi from the delivery team. I'll book that for you now.");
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
  expect({ tms: w.mock.requests.length, ai: reads }).toEqual(seen);
});

// T30 on screen: the cards show what the page's own query returns; test/integration/metrics.test.ts checks that
// query against SQL.
test("T30 on screen: the Metrics page shows the figures its query returns", async ({ page }) => {
  await signedIn(page);
  await page.goto(`${base}/metrics`);
  const m = (await (await page.request.get(`${base}${metricsPath("live", 1)}`)).json()) as Metrics;
  expect(m.rescued.n).toBeGreaterThan(0); // the bot booked one, the desk another
  const card = (name: string) => page.getByRole("region", { name, exact: true });
  await expect(card("Contacted")).toContainText(`${m.contacted.n} of ${m.contacted.of}`);
  await expect(card("Contacted within 30 min")).toContainText(`${m.within30.n} of ${m.within30.of} that failed after go-live`);
  await expect(card("Resolved")).toContainText(`${m.resolved.n} of ${m.resolved.of} contacted · bot ${m.resolved.bot}, desk ${m.resolved.desk}`);
  await expect(card("Rescued")).toContainText(`${m.rescued.n} of ${m.rescued.of} contacted`);
  await expect(card("Rescued")).toContainText(`with a re-attempt booked: ${m.rescued.reattempt}`);
  await expect(card("Against the client's goals")).toContainText(`${m.returned.n} of ${m.returned.of} · goal below 24%`);
  // Section 19: every figure is shown with its definition.
  for (const [name, def] of Object.entries(DEFINITIONS)) await expect(card(name), name).toContainText(def);
});

// Section 13 on screen: the editor, the previews that follow the unsaved form, the save and its audit trail.
test("Brands: the preview follows the form; saving applies it and the change is in the history", async ({ page }) => {
  await signedIn(page);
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
  await page.getByRole("button", { name: /^Last changed by ravi@example\.com at / }).click();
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
  try: (p) => p.locator('[data-author="bot"]').first(),
  ui: (p) => p.getByRole("heading", { name: "Components" }),
} satisfies Record<string, (p: Page) => Locator>;

test("every console screen: screenshots at 1440 × 900, 1366 × 768 and phone width; axe; no sideways scrolling at 1280 × 720", async ({ page }) => {
  await signedIn(page);
  // Try it, in the browser: a fresh sandbox NDR, its chat in the phone frame.
  await page.goto(`${base}/try`);
  await page.getByRole("button", { name: "Create a fresh sandbox NDR" }).click();
  await expect(page).toHaveURL(/\/try\?c=/);
  await expect(READY.try(page)).toBeVisible();
  const screens: [keyof typeof READY, string][] = [
    ["queue", `${base}/queue`],
    ["live", `${base}/live`],
    ["conversation", `${base}/c/${main.id}`],
    ["report", `${base}/c/${main.id}/report`],
    ["metrics", `${base}/metrics`],
    ["brands", `${base}/brands`],
    ["try", page.url()],
    ["ui", `${base}/ui`],
  ];
  const problems: string[] = [];
  for (const [name, url] of screens) {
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

test("LLM degraded: the top bar says so while the model's last call failed (section 9.2 rule 7)", async ({ page }) => {
  await signedIn(page);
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

test("signed out: the sign-in page, a customer's chat and the tracking page", async ({ browser }) => {
  const problems: string[] = [];
  for (const [name, width, height] of [
    ["signin", 1440, 900],
    ["signin-phone", 390, 844],
  ] as const) {
    const ctx = await browser.newContext({ viewport: { width, height } }); // axe wants a page from its own context
    const page = await ctx.newPage();
    await page.goto(`${base}/signin`);
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Demo access" })).toHaveCount(0);
    await fonts(page);
    await page.screenshot({ path: shot(name), fullPage: true });
    expect.soft(await sideways(page), `${name} scrolls sideways`).toEqual([]);
    problems.push(...(await axe(page, name)));
    await ctx.close();
  }
  const ctx = await browser.newContext({ viewport: { width: 360, height: 760 } }); // the narrowest phone UI §11 names
  const page = await ctx.newPage();
  await page.goto(`${base}/chat/${chatToken(main.id)}`);
  await expect(page.locator('[data-author="bot"]').first()).toBeVisible();
  await fonts(page);
  await page.screenshot({ path: shot("chat-360"), fullPage: true });
  expect.soft(await sideways(page), "the chat scrolls sideways at 360 px").toEqual([]);
  problems.push(...(await axe(page, "chat")));
  await ctx.close();

  // UI §7: a booked customer's chat carries the link chip; it opens the tracking page, and "change time" goes back.
  const token = chatToken(bookedId);
  const tv = (await (await w.app.request(`/api/track/${token}`)).json()) as { ui: { title: string; change: string } };
  const tctx = await browser.newContext({ viewport: { width: 360, height: 760 } });
  const tp = await tctx.newPage();
  await tp.goto(`${base}/chat/${token}`);
  await tp.getByRole("link", { name: tv.ui.title }).click();
  await expect(tp.getByRole("heading", { level: 1, name: tv.ui.title })).toBeVisible();
  await expect(tp.getByRole("listitem")).toHaveCount(4); // attempted, booked, out, delivered
  await fonts(tp);
  await tp.screenshot({ path: shot("track-360"), fullPage: true });
  expect.soft(await sideways(tp), "the tracking page scrolls sideways at 360 px").toEqual([]);
  problems.push(...(await axe(tp, "track")));
  await tp.getByRole("link", { name: tv.ui.change }).click();
  await expect(tp.locator('[data-author="bot"]').first()).toBeVisible();
  await tctx.close();
  expect(problems).toEqual([]);
});

test("Home (UI §7, §10): the pilot's figures and nothing personal; its buttons open the console, Try it and a test chat", async ({ browser }) => {
  const figures = (await (await w.app.request("/api/home")).json()) as HomeView;
  expect(figures.doubles).toBe(0); // UI §7: it should read 0
  const problems: string[] = [];
  for (const [name, width, height] of [
    ["home-1440", 1440, 900],
    ["home-1366", 1366, 768],
    ["home-phone", 360, 760],
  ] as const) {
    const ctx = await browser.newContext({ viewport: { width, height } });
    const page = await ctx.newPage();
    await page.goto(`${base}/`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Every failed delivery gets a second chance.");
    await expect(page.locator("dl dd")).toHaveText([figures.contacted, figures.waiting, figures.desk, figures.doubles].map(String));
    await fonts(page);
    await page.screenshot({ path: shot(name), fullPage: true });
    expect.soft(await sideways(page), `${name} scrolls sideways`).toEqual([]);
    problems.push(...(await axe(page, name)));
    if (width === 1366) {
      await page.setViewportSize({ width: 1280, height: 720 });
      expect.soft(await sideways(page), "home scrolls sideways at 1280 × 720").toEqual([]);
      const text = await page.locator("body").innerText(); // UI §10: no AWB, no name
      expect(text).not.toContain(main.awb);
      expect(text).not.toContain("Desk Flow");
    }
    await ctx.close();
  }
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${base}/`);
  await page.getByRole("button", { name: "Try the customer chat" }).click();
  await expect(page).toHaveURL(/\/chat\/[^/]+$/);
  const chat = (await (await w.app.request(`/api/chat/${new URL(page.url()).pathname.split("/").at(-1)}`)).json()) as { demo: boolean; ui: { demo: string } };
  expect(chat.demo).toBe(true);
  await expect(page.getByText(chat.ui.demo)).toBeVisible(); // "Demo · test parcel", in the chat's language
  await expect(page.locator('[data-author="bot"]').first()).toBeVisible();
  await page.goto(`${base}/`);
  await page.getByRole("banner").getByRole("link", { name: "Open the console" }).click();
  await expect(page).toHaveURL(`${base}/queue`);
  await expect(page.locator("tbody tr[data-row]").first()).toBeVisible();
  await page.goto(`${base}/`);
  await page.getByRole("main").getByRole("link", { name: "Try it", exact: true }).first().click();
  await expect(page).toHaveURL(/\/try$/);
  await expect(page.getByRole("button", { name: "Create a fresh sandbox NDR" })).toBeVisible();
  await ctx.close();
  expect(problems).toEqual([]);
});

test("the first load is under 350 KB of gzipped JS (UI §11)", () => {
  const html = readFileSync("dist/web/index.html", "utf8");
  const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/gu)].map((m) => m[1] as string);
  const kb = files.reduce((sum, f) => sum + gzipSync(readFileSync(`dist/web${f}`)).length, 0) / 1000;
  expect(files.length).toBeGreaterThan(0);
  expect(kb).toBeLessThan(350);
});

// The timeline scrolls in its own box (the user's ask, 24 Dec): beside the chat it ends where the chat ends, it opens
// at the latest note, and a keyboard can reach it to scroll.
test("the timeline scrolls in its own box, level with the chat or the phone, opened at the latest note", async ({ page }) => {
  await signedIn(page);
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

  // Try it: level with the phone, however few notes there are yet.
  const made = await page.request.post(`${base}/api/console/try`, { data: { reason: "CUSTOMER_NOT_REACHABLE", language: "en" } });
  expect(made.status()).toBe(200);
  await page.goto(`${base}/try?c=${(await made.json()).id}`);
  const tryList = page.getByRole("list", { name: "Timeline" });
  await expect(tryList.getByRole("listitem").first()).toBeVisible();
  expect((await measure(tryList)).bottom).toBe(await bottomOf(page.locator(".rounded-phone")));
});

// Switching pages keeps what was typed and picked (the user's ask, 24 Dec): the top bar goes back to each page as it
// was left, and half-typed text waits in its box.
test("switching pages keeps the queue's filters, Try it's test, half-typed replies and the brand search", async ({ page }) => {
  await signedIn(page);
  const nav = page.getByRole("navigation", { name: "Console" });
  await page.goto(`${base}/queue`);
  await page.getByRole("combobox", { name: "Reason" }).selectOption("ADDRESS_ISSUE");
  await expect(page).toHaveURL(/reason=ADDRESS_ISSUE/);

  await nav.getByRole("link", { name: "Try it" }).click();
  await page.getByRole("combobox", { name: "Language" }).selectOption("en");
  await page.getByRole("button", { name: "Create a fresh sandbox NDR" }).click();
  await expect(page).toHaveURL(/\/try\?c=/);
  const tryUrl = page.url();
  const phoneBox = page.getByRole("textbox", { name: "Type a message" });
  await phoneBox.fill("half a reply");

  await nav.getByRole("link", { name: "Brands" }).click();
  await page.getByRole("textbox", { name: "Search brands" }).fill("wake");
  const nameBox = page.getByLabel("Display name");
  const savedName = await nameBox.inputValue();
  await nameBox.fill("Not saved yet");

  await nav.getByRole("link", { name: "Queue" }).click();
  await expect(page).toHaveURL(/reason=ADDRESS_ISSUE/);
  await expect(page.getByRole("combobox", { name: "Reason" })).toHaveValue("ADDRESS_ISSUE");

  await nav.getByRole("link", { name: "Try it" }).click();
  await expect(page).toHaveURL(tryUrl);
  await expect(page.getByRole("combobox", { name: "Language" })).toHaveValue("en");
  await expect(phoneBox).toHaveValue("half a reply");

  await nav.getByRole("link", { name: "Brands" }).click();
  await expect(page.getByRole("textbox", { name: "Search brands" })).toHaveValue("wake");
  await expect(nameBox).toHaveValue("Not saved yet");

  // The desk's half-typed reply, kept per conversation.
  await page.goto(`${base}/c/${new URL(tryUrl).searchParams.get("c")}`);
  await page.getByRole("button", { name: /^Take over/ }).click();
  const deskBox = page.getByRole("textbox", { name: "Type to the customer" });
  await deskBox.fill("a desk draft");
  await nav.getByRole("link", { name: "Live tracking" }).click();
  await page.goBack();
  await expect(deskBox).toHaveValue("a desk draft");

  // Signing out forgets it all, for whoever works in this tab next: back in the queue, as a desk with no sign-in.
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(`${base}/queue`);
  await expect(page.getByRole("link", { name: "Sign in with the ops password" })).toBeVisible();
  await signedIn(page);
  await page.goto(`${base}/brands`);
  await expect(page.getByRole("textbox", { name: "Search brands" })).toHaveValue("");
  await expect(nameBox).toHaveValue(savedName);
  await nav.getByRole("link", { name: "Queue" }).click();
  await expect(page).toHaveURL(`${base}/queue`);
});

// The Queue tab keeps your place (the user's ask, 24 Dec): leave a conversation for another page and the Queue tab
// brings it back; "Back to queue" goes to the list as it was left.
test("the Queue tab goes back to the conversation you left, and Back to queue goes to the list", async ({ page }) => {
  await signedIn(page);
  const nav = page.getByRole("navigation", { name: "Console" });
  const rows = page.locator("tbody tr[data-row]");
  await page.goto(`${base}/queue`);
  await page.getByRole("textbox", { name: "Search AWB" }).fill(main.awb.slice(-6).toLowerCase());
  await expect(page).toHaveURL(/q=/);
  await expect(rows).toHaveCount(1);
  const listUrl = page.url();
  await rows.first().click();
  await expect(page).toHaveURL(`${base}/c/${main.id}`);

  await nav.getByRole("link", { name: "Metrics" }).click();
  await expect(page).toHaveURL(/\/metrics/);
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

// No sign-in (the user's ask, 24 Dec): the site opens as the desk. A customer's full phone and address still need the
// ops password; Reveal says so and links to the sign-in, which comes back to the conversation.
test("no sign-in: the console opens as the desk; Reveal asks for the ops password and the sign-in comes back", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.clock.setFixedTime(w.now());
  await page.goto(`${base}/metrics`); // the desk's sources: no eval without the password, and test parcels are "Try it"
  await expect(page.getByRole("radiogroup", { name: "Source" }).getByRole("radio")).toHaveText(["Live", "Try it", "Simulated"]);
  await page.goto(`${base}/queue`);
  await expect(page.getByRole("combobox", { name: "Source" }).locator("option")).toHaveText(["Source: All", "Source: Live", "Source: Try it", "Source: Simulated"]);
  await page.goto(`${base}/c/${main.id}`);
  await expect(page).toHaveURL(`${base}/c/${main.id}`);
  await page.getByRole("button", { name: "Reveal" }).click();
  await expect(page.getByRole("alert")).toContainText("needs the ops password");
  await page.getByRole("alert").getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(`${base}/signin?next=${encodeURIComponent(`/c/${main.id}`)}`);
  await page.getByLabel("Work email").fill("ravi@example.com");
  await page.getByLabel("Password").fill(OPS_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(`${base}/c/${main.id}`);
  await page.getByRole("button", { name: "Reveal" }).click();
  await expect(page.getByText("This is in the audit log.")).toBeVisible();
  await ctx.close();
});
