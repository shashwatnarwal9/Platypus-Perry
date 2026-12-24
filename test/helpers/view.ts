// One waiting conversation, Monday 21 Dec 10:30 IST, for unit tests of what the console shows. Override what a test
// is about.
import type { ConversationView } from "../../src/core/view.js";

export const at = (min: number) => new Date(Date.parse("2026-12-21T05:00:00Z") + min * 60_000).toISOString();
export function view(over: Partial<ConversationView> = {}): ConversationView {
  return {
    id: "c1",
    awb: "DLVS0000AAAA",
    source: "demo",
    channel: "web",
    phase: "awaiting_customer",
    display: "waiting",
    control: "bot",
    controlVersion: 0,
    controlBy: null,
    needsHuman: false,
    needsHumanReason: null,
    language: "en",
    tags: [],
    customer: "Asha V.",
    phone: "91670•••21",
    address: { masked: "•••, Mumbai 400013", city: "Mumbai", pincode: "400013" },
    brand: "boAt",
    item: "Trimmer",
    cod: 649,
    paymentMode: "COD",
    reason: "CUSTOMER_NOT_REACHABLE",
    remark: "Phone switched off",
    attempt: 1,
    failedAt: at(-30),
    pending: null,
    nextActionAt: null,
    reminderSentAt: null,
    createdAt: at(0),
    thread: [],
    timeline: [],
    ops: [],
    shipment: [],
    token: "t",
    telegram: null,
    simulateLoss: false,
    actions: { reattempt: true, address: true, prepaid: true, rto: true },
    now: at(0),
    ...over,
  };
}
export const msg = (seq: number, author: "customer" | "bot" | "desk", min: number, extra = {}) => ({ seq, author, text: `m${seq}`, at: at(min), gloss: null, reader: null, templateIds: null, ...extra });
export const op = (id: string, opType: "reattempt" | "address" | "rto" | "opt-out", status: string, min: number, proposalId = "p1") => ({
  id,
  proposalId,
  opType,
  body: opType === "reattempt" ? { date: "2026-12-22", slot: "evening" } : {},
  key: `DLVS0000AAAA:${opType}:${id}`,
  status,
  attempts: 1,
  error: null,
  createdAt: at(min),
  updatedAt: at(min + 1),
});
export const ev = (id: number, kind: string, min: number, detail: Record<string, unknown> = {}) => ({ id, kind, detail, at: at(min) });
