// Ring Rescue (the calls brief, section 2) in real Chromium, against the in-process app and the mock telephony
// provider: the call queue with its live timers, one call followed live from queued to booked over the console's live
// stream (no reload), a sandbox customer not dialled, the test person, and the calls elsewhere: the Queue's Phone
// filter, Live tracking's Called step, the conversation's timeline and the Ops head's figures. At 1280 × 720 and phone
// width: axe, no sideways scrolling, screenshots in test-results/screens. Needs `vite build` first (npm run test:e2e).
import type { AddressInfo } from "node:net";
import AxeBuilder from "@axe-core/playwright";
import { serve } from "@hono/node-server";
import { expect, type Page, test } from "@playwright/test";
import { startConversation } from "../../src/server/engine.js";
import { poll } from "../../src/server/feed.js";
import { TEST_TO } from "../helpers/voice.js";
import { type World, world } from "../helpers/world.js";

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 720 } });

const CUST = "+919000011111"; // on VOICE_ALLOWED_NUMBERS
let w: World;
let base = "";
let close = () => {};
const live = { id: "", awb: "" }; // an allowed customer: called
const sandbox = { id: "", awb: "" }; // a sandbox parcel: never dialled

test.beforeAll(async () => {
  w = await world({ at: "2026-12-21T05:00:10Z", voice: { allowed: [CUST] } }); // Monday 10:30 IST
  const server = serve({ fetch: w.app.fetch, port: 0, hostname: "127.0.0.1" });
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
  const add = async (over: Record<string, unknown>) => {
    const n = w.mock.addNdr(w.liveKey, over);
    await poll({ db: w.db, tms: w.engine.tms(w.live), tenantId: w.live.id, now: w.now });
    const s = await startConversation(w.engine, w.live, n.awb, "live");
    if (!s.ok) throw new Error(`start failed: ${s.status}`);
    return { id: s.conversationId, awb: n.awb };
  };
  Object.assign(live, await add({ awb: "DLVX00000001", reason_code: "CUSTOMER_NOT_REACHABLE", customer: { name: "Asha Verma", phone: "9000011111", preferred_language: "en" } }));
  Object.assign(sandbox, await add({ reason_code: "CUSTOMER_NOT_REACHABLE", customer: { name: "Meena Iyer", phone: "9000022222", preferred_language: "hi" } }));
  w.advance(60 * 60_000); // 11:30 IST: both reminded, so each call is queued for 12:00
  expect((await w.due()).reminded).toBe(2);
});
test.afterAll(async () => {
  close();
  await w?.close();
});

const shot = (name: string) => `test-results/screens/${name}.png`;
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).analyze();
  return r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id} ×${v.nodes.length}: ${v.nodes.slice(0, 3).map((x) => x.target.join(" ")).join(" | ")}`);
}
// The page's clock starts at the app's frozen clock and runs (Playwright's fake timers), so the timers can be moved on.
async function open(page: Page, path: string) {
  await page.clock.install({ time: w.now() });
  await page.goto(`${base}/api/health`);
  await page.evaluate(() => {
    localStorage.setItem("mode", "desk");
    sessionStorage.setItem("mode", "desk");
  });
  await page.goto(`${base}${path}`);
}
const call = (page: Page, name: string) => page.getByRole("listitem").filter({ has: page.getByRole("button", { name, exact: true }) });
const detail = (page: Page) => page.locator("section[aria-labelledby^='call-h-']");
const seconds = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const timer = async (page: Page) => seconds((await detail(page).locator("p.font-number").textContent()) ?? "");
const action = (twiml: string) => (/action="([^"]+)"/u.exec(twiml)?.[1] ?? "").replaceAll("&amp;", "&");

test("Ring Rescue: the queue, a sandbox customer not dialled, and one call followed live from queued to booked", async ({ page }) => {
  await open(page, "/calls");
  await expect(page.getByRole("heading", { level: 1, name: "Ring Rescue" })).toBeVisible();
  await expect(page.getByText("Calls for customers who haven't replied")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Console" }).getByRole("link")).toHaveText(["Home", "Queue", "Ring Rescue", "Live tracking"]);
  await expect(page.getByText("Calling hours: open until 19:00 IST")).toBeVisible();
  const strip = page.getByRole("region", { name: "Today's calls" });
  await expect(strip.getByRole("listitem").filter({ hasText: "Queued" })).toContainText("2");

  // Both queued for 12:00, counting down; the sandbox customer marked, and Call now off with the reason.
  const asha = call(page, "Asha V.");
  const meena = call(page, "Meena I.");
  await expect(asha).toContainText("Queued");
  await expect(asha).toContainText("in 30:00");
  await expect(meena).toContainText("Sandbox: not dialled");
  await meena.getByRole("button", { name: "Meena I." }).click();
  await expect(detail(page).getByRole("button", { name: "Call now" })).toBeDisabled();
  await expect(detail(page).getByRole("button", { name: "Call now" })).toHaveAccessibleDescription("Sandbox: not dialled");
  await asha.getByRole("button", { name: "Asha V." }).click();
  await expect(detail(page).getByRole("button", { name: "Call now" })).toBeEnabled();
  const before = await asha.textContent();
  await page.clock.runFor(3_000);
  await expect.poll(() => asha.textContent()).not.toBe(before); // silent for, and the countdown, tick
  expect(await sideways(page)).toBe(0);
  expect(await axe(page)).toEqual([]);
  await page.screenshot({ path: shot("ring-rescue-queue-1280"), fullPage: true });

  // 12:00: the runner dials Asha and marks Meena not dialled. The page hears it over the live stream.
  w.advance(30 * 60_000);
  await w.calls();
  const d = w.voice?.dialled.at(-1);
  if (!d) throw new Error("not dialled");
  expect(w.voice?.dialled.map((x) => x.to)).toEqual([CUST]);
  await expect(asha).toContainText("Dialling");
  await expect(meena).toContainText("Not dialled");
  const p = { CallSid: d.sid, AccountSid: w.voice?.accountSid ?? "" };
  await w.twilio(d.statusUrl, { ...p, CallStatus: "ringing" });
  await expect(asha).toContainText("Ringing");
  const menu = await w.twilio(d.answerUrl, { ...p, CallStatus: "in-progress" });
  await expect(asha).toContainText("On the call");
  await expect(detail(page)).toContainText("Menu played");

  // The connected time ticks in the browser, from the server's answer time.
  const t0 = await timer(page);
  await page.clock.runFor(5_000);
  await expect.poll(() => timer(page)).toBeGreaterThanOrEqual(t0 + 5);
  await page.screenshot({ path: shot("ring-rescue-live-1280") });

  // 1 for tomorrow evening, read back; 1 to confirm: booked through the ledger, TMS confirmed.
  const readBack = await w.twilio(action(menu.text), { ...p, Digits: "1" });
  await expect(detail(page)).toContainText("Pressed 1: tomorrow evening");
  await expect(detail(page)).toContainText("Read back");
  await w.twilio(action(readBack.text), { ...p, Digits: "1" });
  await expect(detail(page)).toContainText("Pressed 1: confirmed");
  await expect(detail(page)).toContainText("Booked (TMS confirmed)");
  await expect(detail(page).locator("kbd")).toHaveText(["1", "1"]);

  // Twilio's last callback: the call ends, the timer stops at its length.
  await w.twilio(d.statusUrl, { ...p, CallStatus: "completed", CallDuration: "38" });
  await expect(detail(page)).toContainText("Call ended (0:38)");
  await expect(asha).toContainText("Booked by phone");
  await expect(detail(page).locator("p.font-number")).toHaveText("00:38");
  await page.clock.runFor(5_000);
  await expect(detail(page).locator("p.font-number")).toHaveText("00:38");
  await expect(strip.getByRole("listitem").filter({ hasText: "Booked by phone" })).toContainText("1");
  await expect(strip.getByRole("listitem").filter({ hasText: "Answered today" })).toContainText("1");
  expect(await sideways(page)).toBe(0);
  expect(await axe(page)).toEqual([]);
  await page.screenshot({ path: shot("ring-rescue-finished-1280"), fullPage: true });
});

test("the test person: added with Fast timing, its number masked, called 30 s after its reminder", async ({ page }) => {
  await open(page, "/calls");
  const card = page.getByRole("region", { name: "Test person" });
  await expect(card).toContainText("+91 98•••21");
  await expect(card.getByRole("switch", { name: "Fast timing" })).toBeChecked();
  await card.getByRole("button", { name: "Add a test person" }).click();
  const tp = call(page, "Ravi S."); // the Hindi test parcel
  await expect(tp).toContainText("Waiting");
  await expect(tp).toContainText(/Reminder in 0:[0-3]\d/);
  // The full number is on no page and in no request the page made.
  expect(await page.content()).not.toContain(TEST_TO.slice(3));

  // 30 s: the reminder, and the call queued for 30 s later; then it is dialled to the test number.
  w.advance(30_000);
  await w.due();
  await expect(tp).toContainText("Queued");
  w.advance(30_000);
  await w.calls();
  expect(w.voice?.dialled.at(-1)?.to).toBe(TEST_TO);
  await expect(tp).toContainText("Dialling");
  await page.screenshot({ path: shot("ring-rescue-test-person-1280") });
});

test("a tester's own number: typed, agreed to, called, and shown only masked", async ({ page }) => {
  await open(page, "/calls");
  const card = page.getByRole("region", { name: "Test person" });
  const phone = card.getByRole("textbox", { name: "Your phone" });
  const add = card.getByRole("button", { name: "Add a test person" });
  await phone.fill("98111 22233");
  await expect(add).toBeDisabled(); // not until they say it is their own
  await card.getByRole("checkbox", { name: "It's my own number, and I agree to one test call" }).check();
  await add.click();
  await expect(detail(page)).toContainText("Test person added: calls +91 98•••33");
  await expect(phone).toHaveValue("");
  expect(await page.content()).not.toContain("9811122233");
  await detail(page).getByRole("button", { name: "Call now" }).click();
  await expect.poll(() => w.voice?.dialled.at(-1)?.to).toBe("+919811122233");
  await expect(detail(page)).toContainText("Dialling");
  expect(await axe(page)).toEqual([]);
  await page.screenshot({ path: shot("ring-rescue-tester-number-1280") });
});

test("elsewhere: the Queue's Phone filter, Live tracking's Called step, the conversation's timeline, the Ops head's figures", async ({ page }) => {
  await open(page, "/queue?channel=phone");
  const rows = page.locator("tbody tr[data-row]");
  await expect(rows.filter({ hasText: live.awb })).toHaveCount(1);
  await expect(rows.filter({ hasText: sandbox.awb })).toHaveCount(0); // never dialled
  await expect(rows.first().getByLabel("Phone call")).toBeVisible();
  await page.screenshot({ path: shot("queue-phone-1280") });

  await page.goto(`${base}/live`);
  await expect(page.getByText("Called", { exact: true }).first()).toBeVisible();
  await expect(page.locator("section[aria-labelledby='stages-h']")).toContainText("Called");
  await page.screenshot({ path: shot("live-called-1280") });

  await page.goto(`${base}/c/${live.id}`);
  const tl = page.getByRole("list", { name: "Timeline" });
  await expect(tl).toContainText("Calling the customer");
  await expect(tl).toContainText("Pressed 1: tomorrow evening");
  await expect(tl).toContainText("Call ended (0:38)");

  await page.evaluate(() => sessionStorage.setItem("mode", "ops")); // the clock stays installed: one per page
  await page.goto(`${base}/metrics`);
  const calls = page.getByRole("region", { name: "Ring Rescue calls" });
  await expect(calls).toContainText("Calls placed");
  await expect(calls).toContainText("Booked by phone");
  await expect(calls).toContainText("Minutes used");
  await page.screenshot({ path: shot("metrics-calls-1280"), fullPage: true });
});

test("phone width: no sideways scrolling, and picking a call brings it into view", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await open(page, "/calls");
  await expect(page.getByRole("heading", { level: 1, name: "Ring Rescue" })).toBeVisible();
  expect(await sideways(page)).toBe(0);
  await call(page, "Asha V.").getByRole("button", { name: "Asha V." }).click();
  await expect(detail(page)).toBeInViewport();
  expect(await axe(page)).toEqual([]);
  await page.screenshot({ path: shot("ring-rescue-phone"), fullPage: true });
});
