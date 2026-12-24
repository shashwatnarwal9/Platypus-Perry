// Section 13 and G2: a brand's config. The engine copies it into the conversation when it starts, so changes apply
// to new conversations, a turn needs no lookup, and the policy stays pure. Policy code enforces it, not a prompt.
import { LANGS, type Lang } from "./lang.js";

export const ACTIONS = ["reattempt", "address", "prepaid", "rto"] as const;
export type Action = (typeof ACTIONS)[number];
export type Tone = "warm" | "formal";
export interface BrandRules {
  displayName: string; // what the customer sees: customers know the brand, not "NDR"
  tone: Tone;
  languages: Lang[]; // at least one
  actions: Record<Action, boolean>;
  reminderAfterMin: number;
  handoffAfterMin: number;
  callAfterMin: number; // Ring Rescue: still silent this long after the reminder, one phone call
  deskContact: Partial<Record<Lang, string>>; // a language left out gets the template's "reply HELP" line
}

export const defaultRules = (brand: string, delays: { reminderAfterMin: number; handoffAfterMin: number; callAfterMin?: number | undefined }): BrandRules => ({
  displayName: brand,
  tone: "warm",
  languages: [...LANGS],
  actions: { reattempt: true, address: true, prepaid: true, rto: true },
  reminderAfterMin: delays.reminderAfterMin,
  handoffAfterMin: delays.handoffAfterMin,
  callAfterMin: delays.callAfterMin ?? 30,
  deskContact: {},
});

// The customer's language if the brand uses it. Hindi and Hinglish stand in for each other (one language, two
// scripts); then English; then the brand's first.
const SIBLING: Partial<Record<Lang, Lang>> = { hi: "hinglish", hinglish: "hi" };
export function within(l: Lang, allowed: readonly Lang[]): Lang {
  if (allowed.length === 0 || allowed.includes(l)) return l;
  const s = SIBLING[l];
  if (s && allowed.includes(s)) return s;
  return allowed.includes("en") ? "en" : (allowed[0] as Lang);
}

// Conversations from before brand config have none: everything is allowed, as it was.
export const allows = (b: BrandRules | undefined, a: Action) => b?.actions[a] ?? true;
