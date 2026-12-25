// What 1,000 failed deliveries cost to work and how many are rescued, step by step. A forecast, never a measurement:
// "Unit economics" in the README says where each input comes from, and a test keeps it equal to this file.
import { costParts, PRICES } from "./metrics.js";

// The pilot pack's 2,000 NDRs by reason, on their first and second failed attempt, and how many of the sample customers
// who answered ended with a new slot, a fixed address or a prepaid order.
const REASONS: { reason: string; ndrs: [number, number]; fixed: number }[] = [
  { reason: "CUSTOMER_NOT_REACHABLE", ndrs: [361, 396], fixed: 50 / 89 },
  { reason: "ADDRESS_ISSUE", ndrs: [240, 222], fixed: 55 / 61 },
  { reason: "FUTURE_DELIVERY_REQUESTED", ndrs: [145, 125], fixed: 47 / 47 },
  { reason: "CUSTOMER_REFUSED", ndrs: [121, 145], fixed: 0 / 45 },
  { reason: "COD_NOT_READY", ndrs: [118, 127], fixed: 31 / 37 },
];
const PACK = 2_000;
const REFUSED = 266 / PACK;

// Of the customers each step reaches out to, the share who answer. Assumed: no real customer has had a message yet.
export const ANSWERS = {
  low: { opener: 0.25, reminder: 0.1, call: 0.25 },
  expected: { opener: 0.4, reminder: 0.15, call: 0.35 },
  high: { opener: 0.55, reminder: 0.2, call: 0.45 },
};
export const INPUTS = {
  messages: 3, // bot messages in a chat: the opener, the read-back, the confirmation
  ai: 0.03, // ₹ a chat at a paid price, if the model read every message
  callMin: 1, // minutes billed for a call someone picks up
  stuck: 0.1, // of those who write, the share who end with a person
  deskMin: 4, // desk minutes on one customer
  deskReach: 0.35, // customers today's desk gets on the phone
  deskReachLate: 0.25, // the same, after a message, a reminder and a call went unanswered
  delivered: 0.7, // re-attempts that deliver
  returned: [0.202, 0.455] as const, // parcels that go back after a first and a second failed attempt
  freight: 175, // ₹ for one return
  rtoToday: 0.31,
  serverUsd: 9, // a month, with the database
  phoneNumber: 200, // ₹ a month
};

type ByAttempt = readonly [number, number];
type Range = readonly [low: number, high: number];
interface Step {
  name: string;
  rescued: ByAttempt; // on their first and their second failed attempt
  sent?: number; // messages
  chats?: number; // conversations the AI reads
  callMin?: number;
  deskMin?: number;
}
export interface Plan {
  name: string;
  rescued: number;
  cost: number;
  perRescue: number;
  saved: number; // freight for the returns it avoids, less its cost
  rto: Range; // the kind and the careful reading of today's 31% (rtoRange)
  parts: { messages: number; ai: number; calls: number; desk: number };
}

const each = (f: (k: 0 | 1) => number): ByAttempt => [f(0), f(1)];
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const share = each((k) => sum(REASONS.map((r) => r.ndrs[k])) / PACK);
const fixRate = (rows: typeof REASONS) => each((k) => sum(rows.map((r) => r.ndrs[k] * r.fixed)) / (share[k] * PACK));
const FIX = fixRate(REASONS);
const KEYPAD = fixRate(REASONS.filter((r) => r.reason !== "ADDRESS_ISSUE")); // an address can't be typed on a keypad

// Today's 31%, read two ways. Kind: the desk calls too late to change it. Careful: the desk's calls already keep
// parcels out of it, and every refused parcel goes back whatever anyone does.
const TODAY = INPUTS.deskReach * sum([share[0] * FIX[0], share[1] * FIX[1]]); // rescued today, at best
function rtoRange(rescued: number): Range {
  const { rtoToday, delivered } = INPUTS;
  const others = (rtoToday - REFUSED) / (1 - (delivered * TODAY) / (1 - REFUSED));
  return [rtoToday * (1 - delivered * rescued), REFUSED + others * (1 - (delivered * rescued) / (1 - REFUSED))];
}

function plan(name: string, steps: Step[], n: number): Plan {
  const total = (f: (s: Step) => number | undefined) => sum(steps.map((s) => f(s) ?? 0));
  const c = costParts({ promptTokens: 0, completionTokens: 0, sent: total((s) => s.sent), callMin: total((s) => s.callMin), deskMin: total((s) => s.deskMin) });
  const parts = { messages: c.messagesInr, ai: total((s) => s.chats) * INPUTS.ai, calls: c.callsInr, desk: c.deskInr };
  const cost = sum(Object.values(parts));
  const rescued = each((k) => total((s) => s.rescued[k]));
  const all = rescued[0] + rescued[1];
  const freight = sum(rescued.map((r, k) => r * (INPUTS.returned[k] as number))) * INPUTS.delivered * INPUTS.freight;
  return { name, rescued: all, cost, perRescue: cost / all, saved: freight - cost, rto: rtoRange(all / n), parts };
}

// Today's desk, then the ladder one step at a time: each plan is the one before it plus one step.
export function forecast(answers: keyof typeof ANSWERS, n = 1_000): Plan[] {
  const a = ANSWERS[answers];
  const { messages, callMin, stuck, deskMin, deskReach, deskReachLate } = INPUTS;
  const wrote = n * a.opener;
  const reminded = n - wrote;
  const wroteLater = reminded * a.reminder;
  const called = reminded - wroteLater;
  const pickedUp = called * a.call;
  const silent = called - pickedUp;
  const of = (customers: number, rate: ByAttempt) => each((k) => customers * share[k] * rate[k]);

  const booked = of(pickedUp, KEYPAD);
  const addresses = each((k) => pickedUp * share[k] * (FIX[k] - KEYPAD[k])); // they press 3, and the desk takes the address
  const late = each((k) => silent * share[k] * deskReachLate * FIX[k]);
  const steps: Step[] = [
    { name: "The bot messages everyone", rescued: of(wrote, FIX), sent: n + wrote * (messages - 1), chats: wrote },
    { name: "The bot reminds whoever didn't reply", rescued: of(wroteLater, FIX), sent: reminded + wroteLater * (messages - 1), chats: wroteLater },
    { name: "The bot calls whoever is still silent", rescued: booked, sent: sum([...booked]), callMin: pickedUp * callMin },
    { name: "The desk helps whoever asked for a person or got stuck", rescued: addresses, sent: sum([...addresses]), deskMin: ((wrote + wroteLater) * stuck + sum([...addresses])) * deskMin },
    { name: "The desk phones the silent ones whose parcel has failed twice", rescued: [0, late[1]], sent: late[1], deskMin: silent * share[1] * deskMin },
    { name: "The desk phones every other silent customer", rescued: [late[0], 0], sent: late[0], deskMin: silent * share[0] * deskMin },
  ];
  const today = plan("The desk phones everyone (today)", [{ name: "", rescued: of(n * deskReach, FIX), deskMin: n * deskMin }], n);
  return [{ ...today, rto: [INPUTS.rtoToday, INPUTS.rtoToday] }, ...steps.map((s, i) => plan(s.name, steps.slice(0, i + 1), n))];
}

// The plan to run: the one that saves the most after its own cost.
export const best = (plans: Plan[]) => plans.reduce((a, b) => (b.saved > a.saved ? b : a));

// What each step adds. The differences of the rounded totals, so a column of them adds up to its plan.
export const steps = ([, ...plans]: Plan[]) =>
  plans.map((p, i) => ({ name: p.name, rescued: Math.round(p.rescued) - Math.round(plans[i - 1]?.rescued ?? 0), cost: Math.round(p.cost) - Math.round(plans[i - 1]?.cost ?? 0) }));

// Of 1,000 parcels, how many go back: one number today, a range with the service.
export const sentBack = (p: Plan) => [...new Set(p.rto.map((x) => Math.round(x * 100) * 10))];

// A month's bill for a plan forecast on 1,000 NDRs, with what costs the same however many there are.
export function monthly(p: Plan, ndrs: number, per = 1_000) {
  const x = ndrs / per;
  const fixed = INPUTS.serverUsd * PRICES.usdInr + INPUTS.phoneNumber;
  const total = p.cost * x + fixed;
  return { messages: p.parts.messages * x, ai: p.parts.ai * x, calls: p.parts.calls * x, desk: p.parts.desk * x, fixed, total, perRescue: total / (p.rescued * x) };
}
