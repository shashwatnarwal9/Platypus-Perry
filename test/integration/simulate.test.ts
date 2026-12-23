// Section 12: `npm run simulate` plays the pack's sample conversations through the real pipeline, tagged `simulated`,
// at background priority, so the console has something to show. Only on the console's own TMS account.
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tenantFor, wire } from "../../src/server/app.js";
import type { Tenant } from "../../src/server/engine.js";
import { outreach, poll } from "../../src/server/feed.js";
import { takeBudget } from "../../src/server/rate.js";
import type { CallOpts } from "../../src/server/tms.js";
import { conversations, messages } from "../../src/server/schema.js";
import { pick, simulate } from "../../src/server/simulate.js";
import type { Shipment } from "../mock-tms/server.js";
import { loadRows } from "../eval/harness.js";
import { CFG, type World, world } from "../helpers/world.js";

let w: World;
beforeAll(async () => {
  w = await world({ at: "2026-12-21T05:00:10Z" }); // Monday 10:30 IST
});
afterAll(() => w.close());

const rows = loadRows();
// The engine the script wires: every TMS call that doesn't name a priority goes in the background tier.
const background = () => wire({ db: w.db, tmsUrl: w.mock.url, llm: null, cfg: CFG, owner: "simulate", now: w.now, sleep: async (ms) => w.advance(ms), priority: "background" });

describe("npm run simulate (section 12)", () => {
  it("plays each sample's turns through the real engine: a fresh sandbox NDR, tagged simulated, the writes in the TMS", async () => {
    const samples = rows.filter((r) => ["CONV001", "CONV002", "CONV003"].includes(r.conversation_id)); // address in English, a day in Hinglish, no reply in Hindi
    const done = await simulate(background(), w.live, samples, { pauseMs: 0 });
    expect(done.map((d) => [d.sample, d.reason, d.language])).toEqual([
      ["CONV001", "ADDRESS_ISSUE", "en"],
      ["CONV002", "CUSTOMER_NOT_REACHABLE", "hinglish"],
      ["CONV003", "CUSTOMER_NOT_REACHABLE", "hi"],
    ]);
    for (const [i, d] of done.entries()) {
      const [c] = await w.db.select().from(conversations).where(eq(conversations.id, d.id));
      expect(c?.source).toBe("simulated");
      const said = await w.db
        .select()
        .from(messages)
        .where(and(eq(messages.conversationId, d.id), eq(messages.author, "customer")))
        .orderBy(asc(messages.seq));
      expect(said.map((m) => m.text)).toEqual(samples[i]?.customer_turns);
    }
    const events = (awb: string) => ((w.mock.tenant(w.liveKey).shipments.get(awb) as Shipment).timeline ?? []).map((e) => e.event);
    expect(events(done[0]?.awb ?? "")).toContain("ADDRESS_UPDATED");
    expect(events(done[1]?.awb ?? "")).toContain("REATTEMPT_SCHEDULED");
    expect(done[2]?.phase).toBe("awaiting_customer"); // no reply: the opener, then the reminder job's turn
  });

  it("waits in the background tier: with the minute's 12 background calls used, it goes in the next minute", async () => {
    w.at("2026-12-21T05:30:05Z");
    for (let i = 0; i < 12; i++) await takeBudget(w.db, w.live.keyHash, 12, w.now());
    const start = w.now().getTime();
    const done = await simulate(background(), w.live, rows.slice(0, 1), { pauseMs: 0 });
    expect(done).toHaveLength(1);
    expect(w.now().getTime()).toBeGreaterThanOrEqual(Date.parse("2026-12-21T05:31:00Z")); // it slept into the next minute
    expect(w.now().getTime() - start).toBeLessThan(5 * 60_000);
    // A customer's turn in the same full minute isn't held up: the interactive tier still has 18.
    w.at("2026-12-21T05:40:05Z");
    for (let i = 0; i < 12; i++) await takeBudget(w.db, w.live.keyHash, 12, w.now());
    const r = await w.engine.tms(w.live).shipment(done[0]?.awb ?? "");
    expect([r.ok, w.now().toISOString()]).toEqual([true, "2026-12-21T05:40:05.000Z"]);
  });

  it("outreach on the same account never takes a sample's NDR: its turns stay in a simulated conversation", async () => {
    const x = await world({ at: "2026-12-21T05:00:10Z" });
    try {
      const e = wire({ db: x.db, tmsUrl: x.mock.url, llm: null, cfg: CFG, owner: "simulate", now: x.now, sleep: async (ms) => x.advance(ms), priority: "background" });
      // The race, made certain: the poll stores the new NDR and outreach runs while simulate waits on its shipment read.
      const racing = {
        ...e,
        tms: (t: Tenant) => {
          const c = e.tms(t);
          return {
            ...c,
            shipment: async (awb: string, o?: CallOpts) => {
              await poll({ db: x.db, tms: x.engine.tms(x.live), tenantId: x.live.id, now: x.now });
              await outreach(x.engine, x.live, { mode: "fresh", max: 50 });
              return c.shipment(awb, o);
            },
          };
        },
      };
      const [d] = await simulate(racing, x.live, rows.slice(1, 2), { pauseMs: 0 });
      const all = await x.db.select().from(conversations).where(eq(conversations.awb, d?.awb ?? ""));
      expect(all.map((c) => [c.id, c.source])).toEqual([[d?.id, "simulated"]]); // and no live opener went to it
    } finally {
      await x.close();
    }
  });

  it("never runs on an eval tenant (section 8)", async () => {
    const evalTenant = await tenantFor(w.db, w.mock.addTenant(), "eval");
    await expect(simulate(background(), evalTenant, rows.slice(0, 1), { pauseMs: 0 })).rejects.toThrow(/eval/);
  });

  it("picks a spread: a different reason or language each time before any repeats", () => {
    const p = pick(rows, 20);
    expect(new Set(p.map((r) => `${r.reason_code}/${r.language}`)).size).toBe(20);
    expect(pick(rows, 3)).toHaveLength(3);
  });
});
