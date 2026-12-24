// Section 9.4: IST for everything, from the injected clock. Valid: today to +3 days, not Sunday, slot not over.
import type { Lang } from "./lang.js";
export type Slot = "morning" | "afternoon" | "evening";
export const SLOTS: readonly Slot[] = ["morning", "afternoon", "evening"];

// Last call for a same-day slot, IST. An assumption (open question for Karan), so it is a parameter.
export const LAST_CALL: Record<Slot, string> = { morning: "09:00", afternoon: "13:00", evening: "17:00" };

const IST_MS = 330 * 60_000;
export const istDate = (now: Date, plusDays = 0) => new Date(now.getTime() + IST_MS + plusDays * 86_400_000).toISOString().slice(0, 10);
export const istTime = (now: Date) => new Date(now.getTime() + IST_MS).toISOString().slice(11, 16);
// The TMS may still say REATTEMPT_SCHEDULED once the day has gone (Gate 6 confirmation passes): that booking is no
// booking, wherever it is read. Today's still stands.
// Ring Rescue's calling hours, 10:00 to 19:00 IST, and when they next open. The server dials by it; the console's chip
// shows it from its own ticking clock.
export const callingOpen = (now: Date) => istTime(now) >= "10:00" && istTime(now) < "19:00";
export function callingHours(now: Date): { open: boolean; next: string | null } {
  if (callingOpen(now)) return { open: true, next: null };
  return { open: false, next: new Date(`${istDate(now, istTime(now) < "10:00" ? 0 : 1)}T10:00:00+05:30`).toISOString() };
}
export const upcoming = <T extends { date: string }>(na: T | null | undefined, now: Date): T | null => (na && na.date >= istDate(now) ? na : null);

export function slotProblem(date: string, slot: string, now: Date, lastCall = LAST_CALL): "BAD_DATE" | "SUNDAY" | "BAD_SLOT" | "SLOT_OVER" | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < istDate(now) || date > istDate(now, 3)) return "BAD_DATE";
  if (new Date(`${date}T00:00:00Z`).getUTCDay() === 0) return "SUNDAY";
  if (!SLOTS.includes(slot as Slot)) return "BAD_SLOT";
  if (date === istDate(now) && istTime(now) >= lastCall[slot as Slot]) return "SLOT_OVER";
  return null;
}

// The day a customer named (the LLM and the rules parser both return this symbol, never a computed date).
export type DayKind = "none" | "today" | "tomorrow" | "day_after_tomorrow" | "in_3_days" | "weekday" | "date" | "later";
export interface DayRef {
  kind: DayKind;
  weekday?: number | null; // 0 = Sunday
  day_of_month?: number | null;
  month?: number | null; // 1 to 12
}

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const weekdayOf = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const ymd = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
};
const OFFSET: Partial<Record<DayKind, number>> = { today: 0, tomorrow: 1, day_after_tomorrow: 2, in_3_days: 3, later: 7 };

// The IST date for a named day. A past day or one beyond the window comes back as it is: slotProblem says why.
export function resolveDay(day: DayRef, now: Date): string | null {
  const today = istDate(now);
  const off = OFFSET[day.kind];
  if (off !== undefined) return addDays(today, off);
  if (day.kind === "weekday") return day.weekday == null ? null : addDays(today, (day.weekday - weekdayOf(today) + 7) % 7);
  if (day.kind !== "date" || !day.day_of_month) return null;
  const [y, m] = today.split("-").map(Number) as [number, number];
  if (day.month) {
    const d = ymd(y, day.month, day.day_of_month);
    return d && d < addDays(today, -60) ? ymd(y + 1, day.month, day.day_of_month) : d; // "2 Jan" said in December
  }
  const d = ymd(y, m, day.day_of_month); // "23 tareekh": this month, or next month once it has passed
  if (d && d >= today) return d;
  return m === 12 ? ymd(y + 1, 1, day.day_of_month) : ymd(y, m + 1, day.day_of_month);
}

const windowDays = (now: Date) => [0, 1, 2, 3].map((n) => istDate(now, n));
// The last day we deliver: three days out, or two when that is a Sunday.
export const lastDay = (now: Date) => windowDays(now).filter((d) => weekdayOf(d) !== 0).at(-1) as string;

// Section 9.7 row 4: one valid alternative with the same slot: the next valid day if it is inside the window,
// else the last valid day before it.
export function alternative(date: string, slot: Slot, now: Date, lastCall = LAST_CALL): string | null {
  const ok = windowDays(now).filter((d) => slotProblem(d, slot, now, lastCall) === null);
  return ok.find((d) => d > date) ?? ok.filter((d) => d < date).at(-1) ?? null;
}

// Row 3: the earliest valid day for a slot, or the earliest valid day and slot.
export function earliest(now: Date, slot?: Slot, lastCall = LAST_CALL): { date: string; slot: Slot } | null {
  for (const date of windowDays(now)) for (const s of slot ? [slot] : SLOTS) if (slotProblem(date, s, now, lastCall) === null) return { date, slot: s };
  return null;
}

// Every read-back shows weekday and date: "Thu, 24 Dec" (Appendix A).
const WEEKDAYS: Record<Lang, string[]> = {
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  hinglish: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  hi: ["रविवार", "सोमवार", "मंगलवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार"],
  ta: ["ஞாயிற்றுக்கிழமை", "திங்கட்கிழமை", "செவ்வாய்க்கிழமை", "புதன்கிழமை", "வியாழக்கிழமை", "வெள்ளிக்கிழமை", "சனிக்கிழமை"],
};
const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS: Record<Lang, string[]> = {
  en: EN_MONTHS,
  hinglish: EN_MONTHS,
  hi: ["जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"],
  ta: ["ஜனவரி", "பிப்ரவரி", "மார்ச்", "ஏப்ரல்", "மே", "ஜூன்", "ஜூலை", "ஆகஸ்ட்", "செப்டம்பர்", "அக்டோபர்", "நவம்பர்", "டிசம்பர்"],
};
export function formatDay(date: string, lang: Lang): string {
  const [, m, d] = date.split("-").map(Number) as [number, number, number];
  const [wd, mon] = [WEEKDAYS[lang][weekdayOf(date)], MONTHS[lang][m - 1]];
  return lang === "ta" ? `${wd} (${d} ${mon})` : `${wd}, ${d} ${mon}`;
}
