// Section 12's web chat: the page (one HTML string, no build step) and its quick-reply chips. A chip sends ordinary
// text, so it goes through the parser and the engine like typing. Each chip is in the conversation's language: an
// English chip in a Tamil conversation would switch its replies to English.
import type { Lang } from "../core/lang.js";
import type { Ask } from "../core/policy.js";

type ChipSet = Record<"yes" | "no" | "tomorrowMorning" | "tomorrowEvening" | "morning" | "afternoon" | "evening" | "online" | "cash" | "deliver" | "back", string>;
const CHIPS: Record<Lang, ChipSet> = {
  en: { yes: "Yes", no: "No", tomorrowMorning: "Tomorrow morning", tomorrowEvening: "Tomorrow evening", morning: "Morning", afternoon: "Afternoon", evening: "Evening", online: "Pay online", cash: "I will keep cash ready", deliver: "Deliver it", back: "Return it" },
  hinglish: { yes: "haan", no: "nahi", tomorrowMorning: "kal subah", tomorrowEvening: "kal shaam", morning: "subah", afternoon: "dopahar", evening: "shaam", online: "online pay karunga", cash: "cash ready rakhunga", deliver: "bhej do", back: "wapas bhej do" },
  hi: { yes: "हाँ", no: "नहीं", tomorrowMorning: "कल सुबह", tomorrowEvening: "कल शाम", morning: "सुबह", afternoon: "दोपहर", evening: "शाम", online: "ऑनलाइन भुगतान", cash: "नकद तैयार रखूंगा", deliver: "भेज दो", back: "वापस भेज दो" },
  ta: { yes: "ஆம்", no: "இல்லை", tomorrowMorning: "நாளை காலை", tomorrowEvening: "நாளை மாலை", morning: "காலை", afternoon: "மதியம்", evening: "மாலை", online: "ஆன்லைன்", cash: "பணம் தயார்", deliver: "அனுப்புங்கள்", back: "திருப்பி அனுப்புங்கள்" },
};

// The answers to what we last asked, then STOP. Nothing for an open question (an address, a change): typing is better.
export function chipsFor(lang: Lang, ask: Ask, proposing: boolean): string[] {
  const c = CHIPS[lang];
  const answers = proposing
    ? [c.yes, c.no]
    : ask === "day_slot" || ask === "when_deliver"
      ? [c.tomorrowMorning, c.tomorrowEvening]
      : ask === "slot"
        ? [c.morning, c.afternoon, c.evening]
        : ask === "pay_or_cash"
          ? [c.online, c.cash]
          : ask === "deliver_or_return"
            ? [c.deliver, c.back]
            : [];
  return [...answers, "STOP"];
}

export const CHAT_PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#27326b">
<title>Delivery help</title>
<style>
  :root { --ink: #1d2433; --muted: #667085; --line: #d9dee7; --brand: #27326b; --me: #dfe6ff; --desk: #fff4d6; --bg: #eef2f6; }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html, body { margin: 0; height: 100%; }
  body { font: 16px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Devanagari", "Noto Sans Tamil", sans-serif; color: var(--ink); background: var(--bg); }
  .app { display: flex; flex-direction: column; height: 100vh; height: 100dvh; max-width: 720px; margin: 0 auto; background: var(--bg); }
  header { display: flex; align-items: center; gap: 12px; padding: 10px 14px; padding-top: max(10px, env(safe-area-inset-top)); background: var(--brand); color: #fff; }
  .avatar { width: 38px; height: 38px; border-radius: 50%; display: grid; place-items: center; background: #ffffff26; font-weight: 600; font-size: 18px; flex: none; }
  header h1 { margin: 0; font-size: 17px; font-weight: 600; }
  header p { margin: 0; font-size: 13px; opacity: 0.8; }
  #log { flex: 1; overflow-y: auto; padding: 12px 10px 4px; display: flex; flex-direction: column; gap: 4px; }
  .day { align-self: center; margin: 8px 0; padding: 3px 10px; border-radius: 10px; background: #dde3ec; color: var(--muted); font-size: 12px; }
  .msg { max-width: 82%; padding: 7px 10px 5px; border-radius: 14px; background: #fff; box-shadow: 0 1px 1px #1d243314; white-space: pre-wrap; overflow-wrap: anywhere; }
  .msg.bot, .msg.desk { align-self: flex-start; border-top-left-radius: 4px; }
  .msg.customer { align-self: flex-end; background: var(--me); border-top-right-radius: 4px; }
  .msg.desk { background: var(--desk); }
  .msg .who { display: block; font-size: 12px; font-weight: 600; color: #8a5a00; }
  .msg time { display: block; text-align: right; font-size: 11px; color: var(--muted); margin-top: 2px; }
  .msg.pending { opacity: 0.6; }
  .typing { align-self: flex-start; background: #fff; border-radius: 14px; padding: 10px 14px; display: flex; gap: 4px; }
  .typing i { width: 7px; height: 7px; border-radius: 50%; background: #98a2b3; animation: blink 1.2s infinite; }
  .typing i:nth-child(2) { animation-delay: 0.2s; } .typing i:nth-child(3) { animation-delay: 0.4s; }
  @keyframes blink { 0%, 80%, 100% { opacity: 0.3; } 40% { opacity: 1; } }
  @media (prefers-reduced-motion: reduce) { .typing i { animation: none; } }
  #notice { margin: 0 10px 6px; padding: 8px 10px; border-radius: 8px; background: #fde8e8; color: #8b1d1d; font-size: 14px; }
  #chips { display: flex; gap: 8px; overflow-x: auto; padding: 6px 10px; scrollbar-width: none; }
  #chips button { flex: none; border: 1px solid var(--brand); background: #fff; color: var(--brand); border-radius: 18px; padding: 7px 14px; font: inherit; font-size: 15px; cursor: pointer; }
  #chips button:disabled { opacity: 0.5; }
  form { display: flex; align-items: flex-end; gap: 8px; padding: 8px 10px; padding-bottom: max(8px, env(safe-area-inset-bottom)); background: var(--bg); }
  textarea { flex: 1; resize: none; max-height: 120px; border: 1px solid var(--line); border-radius: 20px; padding: 9px 14px; font: inherit; background: #fff; color: var(--ink); }
  textarea:focus, #chips button:focus-visible, form button:focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; }
  form button { width: 44px; height: 44px; flex: none; border: 0; border-radius: 50%; background: var(--brand); color: #fff; display: grid; place-items: center; cursor: pointer; }
  form button:disabled { background: #98a2b3; }
  [hidden] { display: none !important; }
</style>
</head>
<body>
<div class="app">
  <header><div class="avatar" id="avatar" aria-hidden="true"></div><div><h1 id="brand">Delivery help</h1><p id="sub"></p></div></header>
  <div id="log" role="log" aria-live="polite"></div>
  <div id="notice" role="status" hidden></div>
  <div id="chips"></div>
  <form id="composer">
    <textarea id="text" rows="1" maxlength="2000" autocomplete="off" aria-label="Message"></textarea>
    <button id="send" type="submit" aria-label="Send"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.4 20.4 21 12 3.4 3.6 3.4 10l12.6 2-12.6 2z"/></svg></button>
  </form>
</div>
<script>
(() => {
  const WORDS = {
    en: { sub: "Delivery help", type: "Type a message", today: "Today", offline: "Can't reach us right now. Retrying…", dead: "This link isn't valid. Please ask for a new one.", failed: "Your message didn't go through. Please try again.", desk: "Desk" },
    hinglish: { sub: "Delivery help", type: "Message likhiye", today: "Aaj", offline: "Abhi connect nahi ho pa raha. Dobara koshish kar rahe hain…", dead: "Yeh link sahi nahi hai. Naya link maangiye.", failed: "Message nahi gaya. Dobara bhejiye.", desk: "Team" },
    hi: { sub: "डिलीवरी सहायता", type: "संदेश लिखें", today: "आज", offline: "अभी जुड़ नहीं पा रहे। फिर से कोशिश कर रहे हैं…", dead: "यह लिंक सही नहीं है। नया लिंक माँगें।", failed: "संदेश नहीं गया। फिर से भेजें।", desk: "टीम" },
    ta: { sub: "டெலிவரி உதவி", type: "செய்தியை எழுதுங்கள்", today: "இன்று", offline: "இப்போது இணைக்க முடியவில்லை. மீண்டும் முயல்கிறோம்…", dead: "இந்த இணைப்பு சரியில்லை. புதிய இணைப்பைக் கேளுங்கள்.", failed: "செய்தி செல்லவில்லை. மீண்டும் அனுப்புங்கள்.", desk: "குழு" },
  };
  const HTML_LANG = { en: "en", hinglish: "hi-Latn", hi: "hi", ta: "ta" };
  const api = "/api/chat/" + encodeURIComponent(location.pathname.split("/").pop() || "");
  const $ = (id) => document.getElementById(id);
  const log = $("log"), chipsEl = $("chips"), notice = $("notice"), text = $("text"), send = $("send");
  const time = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
  const dayOf = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" });
  let view = null, pending = null, sending = false, dead = false, drawn = "";
  const words = () => WORDS[(view && view.language) || "en"] || WORDS.en;
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };

  function say(msg) { notice.textContent = msg || ""; notice.hidden = !msg; }

  function draw() {
    const key = JSON.stringify([view, pending, sending, dead]);
    if (key === drawn) return;
    drawn = key;
    const w = words();
    if (view) {
      document.documentElement.lang = HTML_LANG[view.language] || "en";
      $("brand").textContent = view.brand || "Delivery help";
      $("avatar").textContent = (view.brand || "?").slice(0, 1).toUpperCase();
      $("sub").textContent = w.sub;
      document.title = (view.brand ? view.brand + " · " : "") + w.sub;
      text.placeholder = w.type;
    }
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    log.replaceChildren();
    let lastDay = "";
    const today = dayOf.format(new Date());
    for (const m of (view && view.messages) || []) {
      const day = dayOf.format(new Date(m.at));
      if (day !== lastDay) { log.append(el("div", "day", day === today ? w.today : day)); lastDay = day; }
      const b = el("div", "msg " + m.author);
      if (m.author === "desk") b.append(el("span", "who", w.desk));
      b.append(document.createTextNode(m.text), el("time", "", time.format(new Date(m.at))));
      log.append(b);
    }
    if (pending) { const b = el("div", "msg customer pending", pending); log.append(b); }
    if (sending) { const t = el("div", "typing"); t.setAttribute("aria-label", "…"); t.append(el("i"), el("i"), el("i")); log.append(t); }
    if (atBottom || sending) log.scrollTop = log.scrollHeight;
    chipsEl.replaceChildren(...((view && !dead && view.chips) || []).map((c) => { const b = el("button", "", c); b.type = "button"; b.disabled = sending; b.onclick = () => post(c); return b; }));
    send.disabled = sending || dead;
    text.disabled = dead;
  }

  async function load() {
    try {
      const r = await fetch(api, { cache: "no-store" });
      if (r.status === 404) { dead = true; say(words().dead); draw(); return; }
      if (!r.ok) throw new Error(String(r.status));
      view = await r.json();
      say("");
    } catch { say(words().offline); }
    draw();
  }

  async function post(msg) {
    msg = msg.trim();
    if (!msg || sending || dead) return;
    sending = true; pending = msg; draw();
    try {
      const r = await fetch(api + "/messages", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: msg }) });
      const body = (await r.text()).trim();
      const v = body ? JSON.parse(body) : null;
      if (!r.ok || !v || v.error) throw new Error("failed");
      view = v; text.value = ""; fit(); say("");
    } catch { say(words().failed); }
    sending = false; pending = null; draw();
  }

  function fit() { text.style.height = "auto"; text.style.height = Math.min(text.scrollHeight, 120) + "px"; }
  text.addEventListener("input", fit);
  text.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); post(text.value); } });
  $("composer").addEventListener("submit", (e) => { e.preventDefault(); post(text.value); });

  // A new bot message (a reminder, the desk) shows up within 5 s; no polling while hidden or while a turn runs.
  (function tick() { if (!dead && !sending && document.visibilityState === "visible") load(); if (!dead) setTimeout(tick, 5000); })();
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && !sending) load(); });
})();
</script>
</body>
</html>
`;
