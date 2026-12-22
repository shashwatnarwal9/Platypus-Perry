import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hash } from "../../src/server/crypto.js";
import { poll, pollJob, sweep } from "../../src/server/feed.js";
import { ndrs, tenants } from "../../src/server/schema.js";
import { tmsClient } from "../../src/server/tms.js";
import { testDb } from "../helpers/db.js";
import { type MockTms, startMockTms } from "../mock-tms/server.js";

let clock = Date.parse("2026-12-21T05:00:10Z");
const now = () => new Date(clock);
const sleep = async (ms: number) => {
  clock += ms;
};

let t: Awaited<ReturnType<typeof testDb>>;
let mock: MockTms;
let key = "";
let tenantId = "";
beforeAll(async () => {
  t = await testDb();
  mock = await startMockTms({ now, ndrs: 520 }); // 11 pages
});
afterAll(async () => {
  await mock.close();
  await t.close();
});
beforeEach(async () => {
  key = mock.addTenant();
  mock.afterList = undefined;
  const [row] = await t.db.insert(tenants).values({ kind: "live", keyHash: hash("tms-key", key), keyEnc: "-", keyLast4: key.slice(-4) }).returning();
  tenantId = row?.id as string;
});
const tms = () => tmsClient({ baseUrl: mock.url, apiKey: key, keyHash: hash("tms-key", key), db: t.db, now, sleep });
const deps = () => ({ db: t.db, tms: tms(), tenantId, now });
const stored = async () => new Set((await t.db.select({ id: ndrs.ndrId }).from(ndrs).where(eq(ndrs.tenantId, tenantId))).map((r) => r.id));
const openIds = () => {
  const tn = mock.tenant(key);
  return tn.ndrs.filter((n) => tn.open.has(n.ndr_id)).map((n) => n.ndr_id);
};
// After every page served, three NDRs at the front of the list close, so later items shift towards page 1.
const closeUnderneath = () => {
  mock.afterList = () => {
    for (const id of openIds().slice(0, 3)) mock.tenant(key).open.delete(id);
  };
};

describe("feed reader (section 8)", () => {
  it("T13: a full sweep while NDRs close underneath misses none that stay open", async () => {
    closeUnderneath();
    expect(await sweep(deps())).toMatchObject({ pages: 11 });
    const have = await stored();
    expect(openIds().filter((id) => !have.has(id))).toEqual([]);

    // Control: reading the same way forwards does miss NDRs, so the test above exercises real shifting.
    const c = tms();
    const forward = new Set<string>();
    for (let p = 1; ; p++) {
      const r = await c.page(p, { priority: "background", deadline: clock + 600_000 });
      if (!r.ok || r.body.data.length === 0) break;
      for (const n of r.body.data) forward.add(n.ndr_id);
    }
    expect(openIds().filter((id) => !forward.has(id)).length).toBeGreaterThan(0);
  });

  it("stores each NDR once with a phone hash, never the raw phone outside the feed data", async () => {
    await sweep(deps());
    await sweep(deps());
    const first = mock.tenant(key).ndrs[0];
    const rows = await t.db.select().from(ndrs).where(and(eq(ndrs.tenantId, tenantId), eq(ndrs.ndrId, first?.ndr_id as string)));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.phoneHash).toBe(hash("phone", first?.customer.phone as string));
  });

  it("T14: poll finds a new NDR on the last page, and stops at the first page it already knows", async () => {
    expect(await poll(deps())).toMatchObject({ fresh: 520 });
    const created = await fetch(`${mock.url}/v1/sandbox/ndr`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ reason_code: "COD_NOT_READY", language: "ta", customer_name: "Feed Test" }),
    }).then((r) => r.json());
    const before = mock.requests.length;
    expect(await poll(deps())).toMatchObject({ fresh: 1 });
    expect(mock.requests.length - before).toBe(3); // page 1, the last page (new NDR), the page before it (all known)
    expect((await stored()).has(created.ndr_id)).toBe(true);
  });

  it("a poll that fails part-way is finished by the next one, which reads past pages it already knows", async () => {
    await sweep(deps());
    for (let i = 0; i < 60; i++) mock.addNdr(key); // 580 open: the new ones fill page 12 and most of page 11
    let lists = 0;
    mock.afterList = () => {
      if (++lists === 2) mock.fail.reads = 8; // page 1 and page 12 are read, then all 8 tries at page 11 fail
    };
    expect(await poll(deps())).toMatchObject({ fresh: 30, incompleteAt: 11 });
    mock.afterList = undefined;
    expect(await poll(deps(), {}, 11)).toMatchObject({ fresh: 30, incompleteAt: null });
    const have = await stored();
    expect(openIds().filter((id) => !have.has(id))).toEqual([]);
  });

  it("the poll job carries the missed page to its next run by itself", async () => {
    await sweep(deps());
    for (let i = 0; i < 60; i++) mock.addNdr(key);
    let lists = 0;
    mock.afterList = () => {
      if (++lists === 2) mock.fail.reads = 8; // the first run reads page 1 and page 12, then fails at page 11
    };
    const run = pollJob(deps());
    await run();
    mock.afterList = undefined;
    await run(); // page 12 is known now: without the carried page this run would stop there
    const have = await stored();
    expect(openIds().filter((id) => !have.has(id))).toEqual([]);
  });
});
