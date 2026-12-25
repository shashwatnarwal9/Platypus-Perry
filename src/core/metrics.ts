// The metric definitions, in one place. Every percentage comes with its count and denominator.
// - Eligible: open, not opted out, inside OUTREACH_MODE. Not eligible: a conversation opted out before its opener;
//   a live NDR outreach claimed without starting one (closed since, or no such shipment); a live NDR nobody contacted
//   that outreach would never pick (mode off, or fresh and it failed more than a day before go-live).
// - Contacted: eligible NDRs with an opener ÷ eligible NDRs.
// - Contacted within 30 min: NDRs that failed after go-live only; the backlog (failed before it) is counted on its own.
// - Resolved ÷ contacted: the NDR reached an outcome in the TMS, a landed re-attempt or return (an address fix or a
//   prepaid switch alone leaves the NDR open). Split by who made the write that closed it (the first one): the bot
//   after a customer's yes, or the desk.
// - Rescued ÷ contacted: at least one landed fix (re-attempt, address or prepaid) with no landed return after it, so a
//   re-attempt that undoes a return counts. "With a re-attempt booked" counts those with such a
//   re-attempt, since a fix alone doesn't send the courier. "Who replied" is the rescues among customers who wrote, or
//   pressed a key on a call: the rest never heard us, which a better conversation can't change. Returned: a landed
//   return, and not rescued.
// - Time to resolve: medians, in minutes, from the failed attempt and from the opener, to the write that closed the
//   NDR. A later change of slot (row 26) or an undone return (row 15) leaves it closed, so it moves neither. The
//   backlog had waited for days before we started, so its median from the failed attempt stands apart. Parcels our
//   script answered count in neither: their time says when we ran it.
// - Cost per rescued: (LLM + messages + calls + desk time) ÷ rescued, with and without desk time. LLM is ₹0 today
//   (free tier); the paid figure prices the stored tokens at $0.10/M input and $0.50/M output at ₹92.35/$. Messages at
//   WhatsApp's ₹0.115 each and call minutes started at an Indian provider's ₹0.38, both plus 18% GST. Desk time at ₹2 a
//   minute, from takeover to hand-back.
import { type Display, display } from "./view.js";

export interface MetricRow {
  id: string | null;
  source: string;
  reason: string;
  phase: string | null;
  needsHuman: boolean;
  outcome: string | null;
  status: string | null;
  failedAt: string;
  openerAt: string | null;
  sent: number; // bot and desk messages
  replied: boolean; // the customer wrote, or pressed a key on the call
  callMin: number; // minutes started on the phone
  claimed: boolean; // outreach took the NDR (contacted_at), with or without starting a conversation
  ops: { op: string; status: string; at: string; desk: boolean }[];
  desk: { action: string; at: string }[]; // takeover and handback, in order
}
export const PRICES = { usdInr: 92.35, inPerM: 0.1, outPerM: 0.5, message: 0.115, callPerMin: 0.38, gst: 0.18, deskPerMin: 2, limit: 10, rto: [150, 200] } as const;
// The cost parts in ₹: the LLM at the paid stand-in price (₹0 today on the free key), messages and calls with GST, desk
// time. The Metrics page and the eval report both use it. usdInr: the deployment's USD_INR.
export function costParts(o: { promptTokens: number; completionTokens: number; sent: number; callMin: number; deskMin: number; usdInr?: number | undefined }) {
  return {
    llmPaidInr: ((o.promptTokens / 1e6) * PRICES.inPerM + (o.completionTokens / 1e6) * PRICES.outPerM) * (o.usdInr ?? PRICES.usdInr),
    messagesInr: o.sent * PRICES.message * (1 + PRICES.gst),
    callsInr: o.callMin * PRICES.callPerMin * (1 + PRICES.gst),
    deskInr: o.deskMin * PRICES.deskPerMin,
  };
}
// What the Metrics page asks for: one source, and a period in days (0: all time). T30 calls the same path.
export const metricsPath = (source: string, days: number) => `/api/console/metrics?source=${source}&days=${days}`;

const LANDED = new Set(["done", "noop", "reconciled"]);
const MIN = 60_000;
const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 1000) / 10 : null);
const ratio = (n: number, of: number) => ({ n, of, pct: pct(n, of) });
export function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
}
const istHour = (at: string) => new Date(Date.parse(at) + 330 * MIN).getUTCHours();

export function computeMetrics(all: MetricRow[], o: { goLive: string; now: string; mode: "off" | "fresh" | "all"; promptTokens: number; completionTokens: number; usdInr?: number | undefined }) {
  const landed = (r: MetricRow, ...ops: string[]) => r.ops.filter((x) => LANDED.has(x.status) && ops.includes(x.op)); // in time order
  // The write that closed the NDR in the TMS: its first booking or return. A later change of slot leaves it closed.
  const resolving = (r: MetricRow) => landed(r, "reattempt", "rto")[0] ?? null;
  const lastRto = (r: MetricRow) => landed(r, "rto").at(-1)?.at ?? "";
  const after = (r: MetricRow, ...ops: string[]) => landed(r, ...ops).filter((x) => x.at > lastRto(r)); // no return after them (ISO strings)
  const fixes = (r: MetricRow) => after(r, "reattempt", "address", "payment-mode");
  const isRescued = (r: MetricRow) => fixes(r).length > 0;

  const eligible = (r: MetricRow) =>
    r.id ? !(r.phase === "opted_out" && r.sent === 0) : !r.claimed && (o.mode === "all" || (o.mode === "fresh" && Date.parse(r.failedAt) >= Date.parse(o.goLive) - 1440 * MIN));
  const rows = all.filter(eligible);
  const contacted = rows.filter((r) => r.openerAt);
  const old = (r: MetricRow) => r.failedAt < o.goLive;
  const post = rows.filter((r) => !old(r));
  const backlog = rows.filter(old);
  const within30 = post.filter((r) => r.openerAt && Date.parse(r.openerAt) - Date.parse(r.failedAt) <= 30 * MIN);
  const resolved = contacted.filter((r) => resolving(r));
  const byDesk = resolved.filter((r) => resolving(r)?.desk);
  const rescued = contacted.filter(isRescued);
  const replied = contacted.filter((r) => r.replied);
  const withReattempt = rescued.filter((r) => after(r, "reattempt").length > 0);
  const returned = contacted.filter((r) => landed(r, "rto").length > 0 && !isRescued(r));

  const took = (rs: MetricRow[], from: "failedAt" | "openerAt") => median(rs.map((r) => (Date.parse(resolving(r)?.at ?? "") - Date.parse(r[from] ?? "")) / MIN));
  const timed = resolved.filter((r) => r.source !== "simulated");
  const fresh = timed.filter((r) => !old(r));

  const sent = rows.reduce((s, r) => s + r.sent, 0);
  const callMin = rows.reduce((s, r) => s + r.callMin, 0);
  let deskMin = 0;
  for (const r of rows) {
    let from: number | null = null;
    for (const d of r.desk) {
      if (d.action === "takeover" && from === null) from = Date.parse(d.at);
      if (d.action === "handback" && from !== null) {
        deskMin += (Date.parse(d.at) - from) / MIN;
        from = null;
      }
    }
    if (from !== null) deskMin += (Date.parse(o.now) - from) / MIN; // still holding it
  }
  const { llmPaidInr, messagesInr, callsInr, deskInr } = costParts({ promptTokens: o.promptTokens, completionTokens: o.completionTokens, sent, callMin, deskMin, usdInr: o.usdInr });
  const bot = messagesInr + callsInr;
  const per = (inr: number) => (rescued.length > 0 ? Math.round((inr / rescued.length) * 100) / 100 : null);

  const reasons = [...new Set(rows.map((r) => r.reason))].sort();
  const state = (r: MetricRow): "rescued" | "returned" | "desk" | "waiting" => {
    if (isRescued(r)) return "rescued";
    if (landed(r, "rto").length > 0) return "returned";
    const d: Display = r.id ? display({ phase: r.phase ?? "", needsHuman: r.needsHuman, outcome: r.outcome, status: r.status ?? undefined }) : "new";
    return d === "needs_person" ? "desk" : "waiting";
  };
  const byHour = Array.from({ length: 24 }, (_, h) => ({ hour: h, rescued: 0 }));
  for (const r of rescued) {
    const at = fixes(r)[0]?.at;
    if (at) (byHour[istHour(at)] as { rescued: number }).rescued++;
  }

  return {
    mode: o.mode,
    eligible: rows.length,
    contacted: ratio(contacted.length, rows.length),
    within30: ratio(within30.length, post.length),
    backlog: { n: backlog.length, contacted: backlog.filter((r) => r.openerAt).length },
    resolved: { ...ratio(resolved.length, contacted.length), bot: resolved.length - byDesk.length, desk: byDesk.length },
    rescued: { ...ratio(rescued.length, contacted.length), reattempt: withReattempt.length, replied: ratio(replied.filter(isRescued).length, replied.length) },
    returned: ratio(returned.length, contacted.length),
    medianMin: { fromFailed: took(fresh, "failedAt"), fromOpener: took(fresh, "openerAt"), backlog: took(timed.filter(old), "failedAt") },
    cost: {
      today: { withDesk: per(bot + deskInr), withoutDesk: per(bot) },
      paid: { withDesk: per(llmPaidInr + bot + deskInr), withoutDesk: per(llmPaidInr + bot) },
      parts: { llmTodayInr: 0, llmPaidInr, messagesInr, callsInr, deskInr, deskMin, callMin, sent, promptTokens: o.promptTokens, completionTokens: o.completionTokens },
    },
    byHour,
    byReason: reasons.map((reason) => {
      const mine = rows.filter((r) => r.reason === reason);
      const count = (s: ReturnType<typeof state>) => mine.filter((r) => state(r) === s).length;
      return { reason, rescued: count("rescued"), waiting: count("waiting"), desk: count("desk"), returned: count("returned") };
    }),
  };
}
export type Metrics = ReturnType<typeof computeMetrics>;

// Each figure is shown with its definition, keyed by its card's title. "Resolved" means the NDR closed in the TMS
// (docs/decisions.md has why).
export const DEFINITIONS = {
  Contacted: "Openers sent ÷ eligible NDRs.",
  "Contacted within 30 min": "Opener within 30 min of the failed attempt.",
  Resolved: "The NDR closed in the TMS: a re-attempt booked or a return confirmed. An address or prepaid fix alone leaves it open.",
  Rescued: "At least one fix the TMS confirmed (slot, address or prepaid), with no return after it.",
  "Median time to resolve": "Up to the booking or return that closed the NDR. The backlog from before go-live stands apart, and parcels our script answered don't count here.",
  "Cost per rescued": "(LLM + messages + calls + desk time) ÷ rescued.",
} as const;
