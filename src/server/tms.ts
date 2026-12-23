// Section 8: the TMS client. 5 s per attempt; network errors, timeouts, 5xx and 429 are retried with jittered
// backoff while the turn budget allows; 4xx never. Every request first takes budget from the Postgres limiter.
// Response bodies are checked with Zod (section 6: Zod at every boundary).
import { and, eq, gt } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "./db.js";
import { BACKGROUND, exhaustBudget, INTERACTIVE, OUTREACH, takeBudget } from "./rate.js";
import { pincodeCache } from "./schema.js";

const NextAttempt = z.object({ date: z.string(), slot: z.string() }).nullable();
export const NdrItem = z.looseObject({
  ndr_id: z.string(),
  awb: z.string(),
  brand: z.string(),
  reason_code: z.string(),
  courier_remark: z.string(),
  attempt_no: z.number(),
  attempted_at: z.string(),
  payment_mode: z.string(),
  cod_amount: z.number(),
  customer: z.object({ name: z.string(), phone: z.string(), preferred_language: z.string().nullable() }),
  address: z.object({ line1: z.string(), city: z.string(), pincode: z.string() }),
  items: z.array(z.object({ sku: z.string(), name: z.string(), qty: z.number() })),
  status: z.enum(["open", "closed"]).optional(), // only on ?awb= lookups
});
export const NdrPage = z.object({ data: z.array(NdrItem), page: z.number(), per_page: z.number(), total: z.number(), next_page: z.number().nullable() });
const Address = z.object({ line1: z.string(), landmark: z.string().nullable().optional(), city: z.string(), pincode: z.string() });
export const Shipment = z.looseObject({
  awb: z.string(),
  status: z.string(),
  payment_mode: z.string(),
  address: Address,
  next_attempt: NextAttempt,
  opted_out: z.boolean(),
  timeline: z.array(z.object({ at: z.string(), event: z.string(), detail: z.string().nullable().optional() })),
  payment_link: z.string().optional(),
});
export const WriteResult = z.object({
  awb: z.string(),
  status: z.string(),
  next_attempt: NextAttempt,
  address: Address,
  payment_mode: z.string(),
  payment_link: z.string().nullable(),
  opted_out: z.boolean(),
});
const Pincode = z.object({ pincode: z.string(), valid: z.boolean(), serviceable: z.boolean() });
export type NdrItem = z.infer<typeof NdrItem>;
export type Shipment = z.infer<typeof Shipment>;
export type WriteResult = z.infer<typeof WriteResult>;

// Section 8 send order: address, prepaid, re-attempt, RTO, opt-out.
export const OP_TYPES = ["address", "payment-mode", "reattempt", "rto", "opt-out"] as const;
export type OpType = (typeof OP_TYPES)[number];

export interface TmsDeps {
  baseUrl: string;
  apiKey: string;
  keyHash: string;
  db: Db;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  attemptTimeoutMs?: number;
  priority?: CallOpts["priority"]; // for calls that don't name one: `npm run simulate` makes all of its calls background work
}
export interface Attempt {
  status: number | "timeout" | "network" | "lost"; // lost: Try it's simulated network loss, the TMS answered and we dropped it
  ms: number;
  replayed: boolean;
}
export interface CallOpts {
  priority?: "interactive" | "outreach" | "background";
  deadline?: number; // epoch ms; default: 55 s from now (TURN_BUDGET_MS)
  onAttempt?: (a: Attempt) => void;
  loseFirstResponse?: boolean; // Try it (section 12): a write's first answer is thrown away, as if the network lost it
}
export type TmsResult<T> =
  | { ok: true; body: T; replayed: boolean; attempts: number }
  | { ok: false; kind: "refused"; status: number; code: string; attempts: number } // a 4xx: the TMS said no
  | { ok: false; kind: "unknown"; attempts: number } // out of retries or budget: a write may still have landed
  | { ok: false; kind: "bad_body"; attempts: number }; // a 200 we can't read: never report it as done

const BACKOFF_MS = [200, 400, 800, 1600];
const MAX_ATTEMPTS = 1 + BACKOFF_MS.length;
// A read changes nothing, so it may try harder inside the turn budget: at 20% failures, 1 in 400,000 reads fails 8 times.
const READ_ATTEMPTS = 8;
const MIN_ATTEMPT_MS = 250; // less time than this left before the deadline: don't start another attempt
// ponytail: our clock and the TMS's differ by a second or two (1.7 s measured). A 429 whose Retry-After ends this far
// or more before our own minute ends means the TMS is still finishing its old minute: wait it out, don't close ours.
const SKEW_MARGIN_MS = 5_000;

export function tmsClient(deps: TmsDeps) {
  const d = { now: () => new Date(), sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), attemptTimeoutMs: 5_000, ...deps };

  async function request<T>(method: "GET" | "POST", path: string, schema: z.ZodType<T>, opts: CallOpts, body?: object, idempotencyKey?: string): Promise<TmsResult<T>> {
    const priority = opts.priority ?? d.priority;
    const limit = priority === "background" ? BACKGROUND : priority === "outreach" ? OUTREACH : INTERACTIVE;
    const deadline = opts.deadline ?? d.now().getTime() + 55_000;
    let attempts = 0;
    for (;;) {
      while (!(await takeBudget(d.db, d.keyHash, limit, d.now()))) {
        const toNextMinute = 60_000 - (d.now().getTime() % 60_000) + 50;
        if (d.now().getTime() + toNextMinute > deadline) return { ok: false, kind: "unknown", attempts };
        await d.sleep(toNextMinute);
      }
      const left = deadline - d.now().getTime();
      if (left < MIN_ATTEMPT_MS) return { ok: false, kind: "unknown", attempts };
      attempts++;
      const started = Date.now();
      let delay = Math.round((BACKOFF_MS[attempts - 1] ?? 1600) * (0.75 + Math.random() * 0.5));
      try {
        const res = await fetch(d.baseUrl + path, {
          method,
          headers: {
            authorization: `Bearer ${d.apiKey}`,
            ...(body ? { "content-type": "application/json" } : {}),
            ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(Math.min(d.attemptTimeoutMs, left)), // an attempt never outlives the turn
        });
        const text = await res.text();
        const replayed = res.headers.get("idempotent-replay") === "true";
        if (opts.loseFirstResponse && method === "POST" && attempts === 1) {
          // The write happened; we act as if its answer never came, so the retry carries the same key.
          opts.onAttempt?.({ status: "lost", ms: Date.now() - started, replayed });
          await d.sleep(delay);
          continue;
        }
        opts.onAttempt?.({ status: res.status, ms: Date.now() - started, replayed });
        let json: unknown;
        try {
          json = JSON.parse(text);
        } catch {
          json = undefined;
        }
        if (res.ok) {
          const parsed = schema.safeParse(json);
          return parsed.success ? { ok: true, body: parsed.data, replayed, attempts } : { ok: false, kind: "bad_body", attempts };
        }
        if (res.status === 429) {
          // Our count can be low (the evaluators share the key): close our minute too, unless the TMS minute ends
          // well before ours does (clock skew right after our minute rolled over).
          delay = Number(res.headers.get("retry-after") ?? 60) * 1_000;
          const t = d.now().getTime();
          if (t + delay >= (Math.floor(t / 60_000) + 1) * 60_000 - SKEW_MARGIN_MS) await exhaustBudget(d.db, d.keyHash, d.now());
        } else if (res.status < 500) {
          const code = (json as { error?: { code?: string } } | undefined)?.error?.code ?? "UNKNOWN";
          return { ok: false, kind: "refused", status: res.status, code, attempts };
        }
      } catch (e) {
        opts.onAttempt?.({ status: (e as Error).name === "TimeoutError" ? "timeout" : "network", ms: Date.now() - started, replayed: false });
      }
      if (attempts >= (method === "GET" ? READ_ATTEMPTS : MAX_ATTEMPTS) || d.now().getTime() + delay > deadline) return { ok: false, kind: "unknown", attempts };
      await d.sleep(delay);
    }
  }

  const enc = encodeURIComponent;
  return {
    page: (page: number, opts: CallOpts = {}) => request("GET", `/v1/ndr?status=open&page=${page}&per_page=50`, NdrPage, opts),
    ndr: (awb: string, opts: CallOpts = {}) => request("GET", `/v1/ndr?awb=${enc(awb)}`, NdrPage, opts),
    shipment: (awb: string, opts: CallOpts = {}) => request("GET", `/v1/shipments/${enc(awb)}`, Shipment, opts),
    write: (awb: string, op: OpType, body: object, idempotencyKey: string, opts: CallOpts = {}) =>
      request("POST", `/v1/shipments/${enc(awb)}/${op}`, WriteResult, opts, body, idempotencyKey),
    // Try it: a fresh sandbox NDR, a clone of the tenant's first seeded one (docs/tms-contract.md).
    sandboxNdr: (body: { reason_code: string; language: string; customer_name?: string }, opts: CallOpts = {}) => request("POST", "/v1/sandbox/ndr", NdrItem, opts, body),
    // Section 8: cache pincode answers for 24 hours (serviceability is the same for every tenant).
    async pincode(pincode: string, opts: CallOpts = {}): Promise<TmsResult<z.infer<typeof Pincode>>> {
      const since = new Date(d.now().getTime() - 86_400_000);
      const [hit] = await d.db.select().from(pincodeCache).where(and(eq(pincodeCache.pincode, pincode), gt(pincodeCache.checkedAt, since)));
      if (hit) return { ok: true, body: { pincode, valid: hit.valid, serviceable: hit.serviceable }, replayed: false, attempts: 0 };
      const r = await request("GET", `/v1/pincodes/${enc(pincode)}`, Pincode, opts);
      if (r.ok) {
        const row = { valid: r.body.valid, serviceable: r.body.serviceable, checkedAt: d.now() };
        await d.db.insert(pincodeCache).values({ pincode, ...row }).onConflictDoUpdate({ target: pincodeCache.pincode, set: row });
      }
      return r;
    },
  };
}
export type TmsClient = ReturnType<typeof tmsClient>;
