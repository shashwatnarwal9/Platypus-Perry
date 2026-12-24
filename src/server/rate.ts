// Section 8: the TMS rate limiter lives in Postgres, so it survives restarts and holds when two Machines overlap.
// 30 for work a customer is waiting on, 20 for openers, 12 for background work: each tier yields to the one above,
// and a sweep that has used its 12 still leaves openers 8 slots and customer turns the last 10.
// The minute comes from the injected clock (tests freeze time); Machines are NTP-synced.
// Known limit: fixed windows on two clocks (ours, the TMS's) can overflow at a minute boundary when they drift apart
// (this laptop ran 1.7 s ahead of the TMS). The 429 that follows has a short Retry-After, and tms.ts then waits it
// out without closing our new minute (SKEW_MARGIN_MS). If 429s cluster at boundaries, learn the TMS clock offset
// from its Date header.
import { sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { tmsRate } from "./schema.js";

export const INTERACTIVE = 30;
export const OUTREACH = 20;
export const BACKGROUND = 12;
const minuteOf = (now: Date) => sql`date_trunc('minute', ${now.toISOString()}::timestamptz)`;

export async function takeBudget(db: Db, keyHash: string, limit: number, now: Date): Promise<boolean> {
  if (limit <= 0) return false; // the insert below grants the minute's first call without looking at the limit
  const granted = await db
    .insert(tmsRate)
    .values({ keyHash, minute: minuteOf(now), used: 1 })
    .onConflictDoUpdate({ target: [tmsRate.keyHash, tmsRate.minute], set: { used: sql`${tmsRate.used} + 1` }, setWhere: sql`${tmsRate.used} < ${limit}` })
    .returning({ used: tmsRate.used });
  return granted.length > 0;
}

// A 429 means our count was low (the evaluators share the eval tenant's key): nothing more this minute.
export async function exhaustBudget(db: Db, keyHash: string, now: Date): Promise<void> {
  await db
    .insert(tmsRate)
    .values({ keyHash, minute: minuteOf(now), used: INTERACTIVE })
    .onConflictDoUpdate({ target: [tmsRate.keyHash, tmsRate.minute], set: { used: INTERACTIVE } });
}
