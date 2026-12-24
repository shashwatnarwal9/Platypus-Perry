// Ring Rescue's telephony (the calls brief): a provider interface with a Twilio adapter (tests use a mock), Twilio's
// request signature, and the TwiML a call is made of. Nothing here logs or keeps a phone number.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Lang } from "../core/lang.js";

export interface Dial {
  to: string; // E.164
  answerUrl: string; // Twilio fetches the call's TwiML here when the callee picks up
  statusUrl: string; // and posts the call's progress here
}
export interface VoiceProvider {
  readonly accountSid: string;
  readonly authToken: string; // signs Twilio's requests to us
  dial(d: Dial): Promise<{ ok: true; sid: string; events: boolean } | { ok: false; error: string }>;
}

// Twilio's Calls API. A trial account refuses some parameters ("trial accounts have limited parameter access", seen on
// 24 Dec), so the call is made again with only To, Url and StatusCallback: then only the final status comes back, and
// "Ringing" doesn't show. From is the trial number when left out.
export function twilio(o: { accountSid: string; authToken: string; from?: string | undefined; fetch?: typeof fetch }): VoiceProvider {
  const send = o.fetch ?? fetch;
  const auth = `Basic ${Buffer.from(`${o.accountSid}:${o.authToken}`).toString("base64")}`;
  const create = async (params: URLSearchParams) => {
    const r = await send(`https://api.twilio.com/2010-04-01/Accounts/${o.accountSid}/Calls.json`, {
      method: "POST",
      headers: { authorization: auth, "content-type": "application/x-www-form-urlencoded" },
      body: params,
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await r.json().catch(() => ({}))) as { sid?: string; message?: string; code?: number };
    return { ok: r.ok && typeof body.sid === "string", status: r.status, code: body.code, sid: body.sid ?? "", message: body.message ?? `HTTP ${r.status}` };
  };
  return {
    accountSid: o.accountSid,
    authToken: o.authToken,
    async dial(d) {
      try {
        const full = new URLSearchParams({ To: d.to, Url: d.answerUrl, StatusCallback: d.statusUrl, ...(o.from ? { From: o.from } : {}) });
        for (const e of ["initiated", "ringing", "answered", "completed"]) full.append("StatusCallbackEvent", e);
        const r = await create(full);
        if (r.ok) return { ok: true, sid: r.sid, events: true };
        if (r.code === 21219) return { ok: false, error: UNVERIFIED }; // a trial calls only the numbers verified on it
        if (r.status !== 400 || !/trial/iu.test(r.message)) return { ok: false, error: noNumbers(r.message) };
        const r2 = await create(new URLSearchParams({ To: d.to, Url: d.answerUrl, StatusCallback: d.statusUrl }));
        return r2.ok ? { ok: true, sid: r2.sid, events: false } : { ok: false, error: noNumbers(r2.message) };
      } catch (e) {
        return { ok: false, error: (e as Error).name };
      }
    },
  };
}
// A provider's error can quote the number it refused.
const noNumbers = (s: string) => s.replace(/\+?\d[\d\s-]{5,}\d/gu, "•••").slice(0, 200);
export const UNVERIFIED = "Twilio's trial rings only verified numbers";

// Twilio's signature: base64 HMAC-SHA1, keyed by the auth token, of the full URL it called and then each POST
// parameter's name and value, sorted by name.
export function twilioSignature(authToken: string, url: string, params: Record<string, string>): string {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  return createHmac("sha1", authToken).update(data, "utf8").digest("base64");
}
export function validSignature(authToken: string, url: string, params: Record<string, string>, given: string): boolean {
  const want = Buffer.from(twilioSignature(authToken, url, params));
  const got = Buffer.from(given);
  return got.length === want.length && timingSafeEqual(got, want);
}

// "+91 98•••21": the test person's number on screen. The country code, the first two digits and the last two.
export function maskNumber(e164: string | null): string | null {
  if (!e164) return null;
  const d = e164.replace(/\D/gu, "");
  const [cc, rest] = d.startsWith("91") && d.length === 12 ? ["91", d.slice(2)] : [d.slice(0, d.length - 10) || "", d.slice(-10)];
  return `${cc ? `+${cc} ` : ""}${rest.slice(0, 2)}•••${rest.slice(-2)}`;
}
// A TMS phone as E.164: ten digits are an Indian mobile.
export const e164 = (phone: string | undefined) => {
  const d = (phone ?? "").replace(/\D/gu, "");
  return d.length === 10 ? `+91${d}` : d.length >= 11 ? `+${d}` : null;
};
// A number a tester types, as E.164 if it is an Indian mobile (ten digits from 6 to 9, after +91, 91, 0 or nothing).
export const mobile = (typed: string) => {
  const d = /^(?:91|0)?([6-9]\d{9})$/u.exec(typed.replace(/\D/gu, ""))?.[1];
  return d ? `+91${d}` : null;
};

// The voice for each language (Twilio's Google voices): Hindi also speaks to Hinglish customers, from the Hindi
// templates; Tamil has Google's voices only.
export const VOICES: Record<Lang, { voice: string; language: string; lang: Lang }> = {
  en: { voice: "Google.en-IN-Standard-A", language: "en-IN", lang: "en" },
  hi: { voice: "Google.hi-IN-Standard-A", language: "hi-IN", lang: "hi" },
  hinglish: { voice: "Google.hi-IN-Standard-A", language: "hi-IN", lang: "hi" },
  ta: { voice: "Google.ta-IN-Standard-C", language: "ta-IN", lang: "ta" },
};
// The chat's short English dates ("Tue, 22 Dec") read badly aloud: the voice gets the whole words.
const WORDS: Record<string, string> = {
  Sun: "Sunday", Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday",
  Jan: "January", Feb: "February", Mar: "March", Apr: "April", May: "May", Jun: "June", Jul: "July", Aug: "August", Sep: "September", Oct: "October", Nov: "November", Dec: "December",
};
export const spoken = (text: string) => text.replace(/\b(Sun|Mon|Tue|Wed|Thu|Fri|Sat),? (\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/gu, (_, w: string, d: string, m: string) => `${WORDS[w]} ${d} ${WORDS[m]}`);

const esc = (s: string) => s.replace(/[<>&"']/gu, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c] as string); // attributes
const text = (s: string) => s.replace(/[<>&]/gu, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c] as string);
export const say = (words: string, lang: Lang) => {
  const v = VOICES[lang];
  return `<Say voice="${v.voice}" language="${v.language}">${text(spoken(words))}</Say>`;
};
// One key, 8 s to press it; with no key Twilio still calls the action, so a silence is a step too.
export const gather = (action: string, inner: string) => `<Gather input="dtmf" numDigits="1" timeout="8" actionOnEmptyResult="true" action="${esc(action)}" method="POST">${inner}</Gather>`;
export const twiml = (...parts: string[]) => `<?xml version="1.0" encoding="UTF-8"?><Response>${parts.join("")}</Response>`;
export const HANGUP = "<Hangup/>";
