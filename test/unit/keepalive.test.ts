import { describe, expect, it } from "vitest";
import { jsonKeepAlive } from "../../src/server/keepalive.js";

const resolveAfter = <T>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms));

describe("jsonKeepAlive", () => {
  it("answers plain JSON when the work is quick", async () => {
    const res = await jsonKeepAlive(resolveAfter(5, { ok: 1 }), 200);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('{"ok":1}');
  });

  it("streams newlines while the work is slow, then JSON that still parses", async () => {
    const res = await jsonKeepAlive(resolveAfter(150, { ok: 2 }), 40);
    const text = await res.text();
    expect(text).toMatch(/^\n+\{/);
    expect(JSON.parse(text)).toEqual({ ok: 2 });
  });

  it("keeps the status of a quick Response, and sends only its body once streaming has started", async () => {
    const quick = await jsonKeepAlive(resolveAfter(5, Response.json({ error: { code: "NOT_FOUND" } }, { status: 404 })), 200);
    expect([quick.status, await quick.json()]).toEqual([404, { error: { code: "NOT_FOUND" } }]);
    const slow = await jsonKeepAlive(resolveAfter(120, Response.json({ error: { code: "TMS_UNAVAILABLE" } }, { status: 503 })), 30);
    expect([slow.status, JSON.parse(await slow.text())]).toEqual([200, { error: { code: "TMS_UNAVAILABLE" } }]);
  });

  it("puts an error in the body once streaming has started", async () => {
    const failing = new Promise((_, reject) => setTimeout(() => reject(new Error("boom")), 80));
    const res = await jsonKeepAlive(failing, 20);
    expect(res.status).toBe(200);
    expect(JSON.parse(await res.text())).toEqual({ error: { code: "INTERNAL" } });
  });
});
