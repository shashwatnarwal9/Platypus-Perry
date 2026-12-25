import { defineConfig, devices } from "@playwright/test";

process.env.LOG ??= "off"; // the app's JSON logs, as in vitest

// Browser tests: each file starts its own app in-process on PGlite and the mock TMS, so no web server
// to manage. The customer chat runs in phone-sized Chromium; the console on a 1440 × 900 desktop, Ring Rescue
// at 1280 × 720. The npm scripts pass this file with -c, and its paths are relative to this folder: results go to the
// top-level test-results/, beside the screenshots.
export default defineConfig({
  testDir: "e2e",
  outputDir: "../test-results",
  timeout: 60_000,
  projects: [
    { name: "phone", testMatch: "chat.e2e.ts", use: { ...devices["Pixel 7"] } },
    { name: "desktop", testMatch: ["console.e2e.ts", "calls.e2e.ts"], use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
  ],
});
