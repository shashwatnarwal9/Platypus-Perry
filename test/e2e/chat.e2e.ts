// Gate 4, on the React chat (UI §7): the web chat works on a phone. A real page in phone-sized Chromium against the
// in-process app: the opener, a chip, a typed yes, the booking in the TMS. Needs `vite build` first (npm run test:e2e).
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { expect, test } from "@playwright/test";
import { chatToken } from "../../src/server/crypto.js";
import { type World, world } from "../helpers/world.js";

let w: World;
let base = "";
let close = () => {};
test.beforeAll(async () => {
  w = await world({ at: "2026-12-21T05:00:10Z" }); // Monday 10:30 IST
  const server = serve({ fetch: w.app.fetch, port: 0, hostname: "127.0.0.1" });
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});
test.afterAll(async () => {
  close();
  await w.close();
});

async function begin(language: string) {
  const key = w.mock.addTenant();
  const n = w.mock.addNdr(key, { reason_code: "CUSTOMER_NOT_REACHABLE", customer: { name: "Phone Test", phone: "9000066666", preferred_language: language } });
  const id = (await w.start(n.awb, key)).body.conversation_id as string;
  const booked = () => w.mock.tenant(key).shipments.get(n.awb)?.timeline.filter((e) => e.event === "REATTEMPT_SCHEDULED").length;
  return { url: `${base}/chat/${chatToken(id)}`, booked };
}

test("a customer books a re-attempt from a phone: a chip, then a typed yes", async ({ page }) => {
  const c = await begin("hi");
  await page.goto(c.url);
  const bot = page.locator('[data-author="bot"]');
  const customer = page.locator('[data-author="customer"]');
  await expect(bot).toHaveCount(1);
  await expect(page.locator("html")).toHaveAttribute("lang", "hi");
  await expect(page.getByRole("banner")).toContainText("Dellivery");
  await expect(page.getByText("Demo · test parcel")).toHaveCount(0); // not a demo conversation
  const chipsNow = () => page.locator("button:not([type=submit])").allInnerTexts();
  expect(await chipsNow()).toEqual(["कल सुबह", "कल शाम", "STOP"]);

  await page.getByRole("button", { name: "कल सुबह" }).tap();
  await expect(customer).toHaveCount(1);
  await expect(customer).toContainText("कल सुबह");
  await expect(bot).toHaveCount(2);
  await expect(page.getByRole("button", { name: "हाँ" })).toBeVisible();
  expect(await chipsNow()).toEqual(["हाँ", "नहीं", "STOP"]);
  await page.screenshot({ path: test.info().outputPath("chat-proposal.png") });

  const box = page.getByRole("textbox", { name: "संदेश लिखिए" });
  await box.fill("हाँ");
  await page.getByRole("button", { name: "भेजें" }).tap();
  await expect(bot).toHaveCount(3);
  await expect(box).toHaveValue("");
  expect(c.booked()).toBe(1);

  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true); // no sideways scrolling
  await expect(box).toBeInViewport();
  await page.screenshot({ path: test.info().outputPath("chat-booked.png") });
});

test("Tamil renders, and a bad link says so instead of failing silently", async ({ page }) => {
  const c = await begin("ta");
  await page.goto(c.url);
  await expect(page.getByRole("button", { name: "நாளை காலை" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "செய்தியை எழுதுங்கள்" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("chat-tamil.png") });
  await page.goto(`${c.url.slice(0, -1)}${c.url.endsWith("0") ? "1" : "0"}`);
  await expect(page.getByRole("alert")).toContainText("This link isn't valid.");
  await expect(page.getByRole("textbox")).toHaveCount(0);
});
