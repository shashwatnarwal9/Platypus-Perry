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

  it("puts an error in the body once streaming has started", async () => {
    const failing = new Promise((_, reject) => setTimeout(() => reject(new Error("boom")), 80));
    const res = await jsonKeepAlive(failing, 20);
    expect(res.status).toBe(200);
    expect(JSON.parse(await res.text())).toEqual({ error: { code: "INTERNAL" } });
  });
});
