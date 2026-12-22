import { defineConfig, devices } from "@playwright/test";

process.env.LOG ??= "off"; // the app's JSON logs, as in vitest

// Browser tests (section 14): each file starts its own app in-process on PGlite and the mock TMS, so no web server
// to manage. Phone-sized Chromium, because the web chat must work on a phone.
export default defineConfig({
  testDir: "test/e2e",
  testMatch: "**/*.e2e.ts",
  timeout: 60_000,
  projects: [{ name: "phone", use: { ...devices["Pixel 7"] } }],
});
