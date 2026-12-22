// Section 9.4: IST for everything, from the injected clock. Valid: today to +3 days, not Sunday, slot not over.
export type Slot = "morning" | "afternoon" | "evening";
export const SLOTS: readonly Slot[] = ["morning", "afternoon", "evening"];

// Last call for a same-day slot, IST. An assumption (open question for Karan), so it is a parameter.
export const LAST_CALL: Record<Slot, string> = { morning: "09:00", afternoon: "13:00", evening: "17:00" };

const IST_MS = 330 * 60_000;
export const istDate = (now: Date, plusDays = 0) => new Date(now.getTime() + IST_MS + plusDays * 86_400_000).toISOString().slice(0, 10);
const istTime = (now: Date) => new Date(now.getTime() + IST_MS).toISOString().slice(11, 16);

export function slotProblem(date: string, slot: string, now: Date, lastCall = LAST_CALL): "BAD_DATE" | "SUNDAY" | "BAD_SLOT" | "SLOT_OVER" | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < istDate(now) || date > istDate(now, 3)) return "BAD_DATE";
  if (new Date(`${date}T00:00:00Z`).getUTCDay() === 0) return "SUNDAY";
  if (!SLOTS.includes(slot as Slot)) return "BAD_SLOT";
  if (date === istDate(now) && istTime(now) >= lastCall[slot as Slot]) return "SLOT_OVER";
  return null;
}
