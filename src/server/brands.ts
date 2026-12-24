// Section 13: brand configs, read when a conversation starts and edited in the console. One per TMS account and brand
// string; a brand without one gets the defaults, with the deployment's reminder and hand-off delays.
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { type BrandRules, defaultRules } from "../core/brand.js";
import type { Db } from "./db.js";
import { brandConfigs } from "./schema.js";

const line = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^[^\r\n]*$/u, "One line only.");
const LANG = z.enum(["en", "hi", "hinglish", "ta"]);
// The console sends the whole config. Every text in it reaches customers, so the console also runs the promise guard.
export const BrandConfig = z
  .object({
  displayName: line(40).min(1),
  tone: z.enum(["warm", "formal"]),
  languages: z
    .array(LANG)
    .min(1, "Pick at least one language.")
    .refine((l) => new Set(l).size === l.length, "Each language once."),
  actions: z.object({ reattempt: z.boolean(), address: z.boolean(), prepaid: z.boolean(), rto: z.boolean() }),
  reminderAfterMin: z.number().int().min(15).max(1440),
  handoffAfterMin: z.number().int().min(15).max(1440),
  callAfterMin: z.number().int().min(5).max(1440).default(30),
  deskContact: z.object({ en: line(200), hi: line(200), hinglish: line(200), ta: line(200) }).partial(),
  })
  // After the hand-off the desk has the conversation, and a queued call is dropped: the call must come first.
  .refine((b) => b.callAfterMin < b.handoffAfterMin, { message: "The call must come before the hand-off to the desk.", path: ["callAfterMin"] }) satisfies z.ZodType<BrandRules>;

export type Delays = { reminderAfterMin: number; handoffAfterMin: number; callAfterMin?: number | undefined };
export const withDefaults = (brand: string, config: unknown, delays: Delays): BrandRules => ({ ...defaultRules(brand, delays), ...(config as Partial<BrandRules>) });

export async function brandRules(db: Db, tenantId: string, brand: string, delays: Delays): Promise<BrandRules> {
  const [row] = await db
    .select({ config: brandConfigs.config })
    .from(brandConfigs)
    .where(and(eq(brandConfigs.tenantId, tenantId), eq(brandConfigs.brand, brand)));
  return withDefaults(brand, row?.config ?? {}, delays);
}
