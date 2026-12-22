import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exhaustBudget, takeBudget } from "../../src/server/rate.js";
import { testDb } from "../helpers/db.js";

let t: Awaited<ReturnType<typeof testDb>>;
beforeAll(async () => {
  t = await testDb();
});
afterAll(() => t.close());

describe("Postgres rate limiter (section 8)", () => {
  it("grants 12 to background work, then 18 to interactive work, then nothing until the next minute", async () => {
    const at = new Date("2026-12-21T05:00:10Z");
    let background = 0;
    for (let i = 0; i < 20; i++) if (await takeBudget(t.db, "k1", 12, at)) background++;
    let interactive = 0;
    for (let i = 0; i < 25; i++) if (await takeBudget(t.db, "k1", 30, at)) interactive++;
    expect([background, interactive]).toEqual([12, 18]);
    expect(await takeBudget(t.db, "k1", 30, new Date("2026-12-21T05:00:59.999Z"))).toBe(false);
    expect(await takeBudget(t.db, "k1", 30, new Date("2026-12-21T05:01:00Z"))).toBe(true);
  });

  it("a limit of 0 grants nothing, not even the first of a minute (LLM_RPM=0 turns the model off)", async () => {
    expect(await takeBudget(t.db, "k3", 0, new Date("2026-12-21T05:20:10Z"))).toBe(false);
  });

  it("after a 429 nothing more is granted this minute", async () => {
    const at = new Date("2026-12-21T05:10:10Z");
    expect(await takeBudget(t.db, "k2", 30, at)).toBe(true);
    await exhaustBudget(t.db, "k2", at);
    expect(await takeBudget(t.db, "k2", 30, at)).toBe(false);
    expect(await takeBudget(t.db, "k2", 30, new Date("2026-12-21T05:11:00Z"))).toBe(true);
  });
});
