// Console times: IST, 24-hour. Dates as "Thu 24 Dec".
const ist = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hourCycle: "h23", ...o });
const HM = ist({ hour: "2-digit", minute: "2-digit" });
const HMS = ist({ hour: "2-digit", minute: "2-digit", second: "2-digit" });
const DAY = ist({ weekday: "short", day: "numeric", month: "short" });
const DATE = ist({ day: "numeric", month: "short" });
const KEY = ist({ year: "numeric", month: "2-digit", day: "2-digit" });

export const hm = (iso: string) => HM.format(new Date(iso));
export const hms = (iso: string) => HMS.format(new Date(iso)); // a call's steps, seconds apart
export const day = (iso: string) => DAY.format(new Date(iso)).replace(",", "");
export const date = (iso: string) => DATE.format(new Date(iso));
const sameDay = (a: string, b: Date) => KEY.format(new Date(a)) === KEY.format(b);
// "10:42" today, "Thu 08:00" on any other day.
export const when = (iso: string, now = new Date()) => (sameDay(iso, now) ? hm(iso) : `${day(iso).split(" ")[0]} ${hm(iso)}`);

// A call's length: "00:38" on Ring Rescue's big timer, "0:38" in a step.
const two = (n: number) => String(n).padStart(2, "0");
export const clock = (s: number, pad = true) => `${pad ? two(Math.floor(s / 60)) : Math.floor(s / 60)}:${two(s % 60)}`;

// "14 min", "2 h 10 min", "3 d"
export function age(iso: string, now = Date.now()) {
  const min = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (min < 60) return `${min} min`;
  if (min < 24 * 60) return min % 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min / 60} h`;
  return `${Math.floor(min / 1440)} d`;
}

// "under 1 min", "42 min", "2 h 30 min", "5 days"
export const mins = (m: number | null) =>
  m === null ? "—" : m < 1 ? "under 1 min" : m < 120 ? `${Math.round(m)} min` : m < 2880 ? `${Math.floor(m / 60)} h ${Math.round(m % 60)} min` : `${Math.round(m / 1440)} days`;

export const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
