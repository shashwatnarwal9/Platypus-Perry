// The customer chat page's words for when it can't use the server's (UI §9), in all four languages. They are
// templates like the rest (src/core/templates.ts spreads them in, so the native readers see them), kept apart so the
// page can import them without the whole table.
export const PAGE_TEXT = {
  // The page couldn't load (a broken link, no network): there is no conversation yet, so it shows all four.
  "ui.unavailable": {
    en: "This chat can't be opened right now. Please open the link again later.",
    hinglish: "Yeh chat abhi nahi khul rahi. Thodi der baad link dobara kholiye.",
    hi: "यह चैट अभी नहीं खुल रही। थोड़ी देर बाद लिंक फिर से खोलिए।",
    ta: "இந்த உரையாடலை இப்போது திறக்க முடியவில்லை. சிறிது நேரம் கழித்து இணைப்பை மீண்டும் திறக்கவும்.",
  },
  "ui.send_failed": {
    en: "Your message didn't go through. Please send it again.",
    hinglish: "Aapka message nahi gaya. Kripya dobara bhejiye.",
    hi: "आपका संदेश नहीं गया। कृपया फिर से भेजिए।",
    ta: "உங்கள் செய்தி அனுப்பப்படவில்லை. மீண்டும் அனுப்பவும்.",
  },
} as const;
