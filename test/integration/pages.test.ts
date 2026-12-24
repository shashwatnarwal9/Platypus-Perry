// The built pages (UI §7): every browser route gets index.html, never cached, and the browser routes it; hashed
// assets are cached for good; /api stays the API's. A throwaway webRoot stands in for `vite build`.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type World, world } from "../helpers/world.js";

let w: World;
beforeAll(async () => {
  const root = mkdtempSync(join(tmpdir(), "web-"));
  mkdirSync(join(root, "assets"));
  writeFileSync(join(root, "index.html"), "<!doctype html><title>app</title>");
  writeFileSync(join(root, "assets", "index-abc123.js"), "console.log(1)");
  w = await world({ at: "2026-12-21T05:00:10Z", webRoot: root });
});
afterAll(() => w.close());

describe("pages", () => {
  it.each(["/", "/queue", "/c/123", "/c/123/report", "/chat/some.token", "/metrics"])("%s gets the app's index.html, not cached", async (path) => {
    const r = await w.app.request(path);
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("<title>app</title>");
    expect(r.headers.get("cache-control")).toBe("no-cache");
  });

  it("hashed assets are cached for good; a missing file is a 404", async () => {
    const r = await w.app.request("/assets/index-abc123.js");
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toContain("immutable");
    expect((await w.app.request("/assets/nope-000.js")).status).toBe(404);
    expect((await w.app.request("/favicon.ico")).status).toBe(404);
  });

  it("/api paths stay the API's", async () => {
    const r = await w.app.request("/api/console/queue"); // the desk's queue, open with no sign-in since 24 Dec
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("application/json");
  });
});
