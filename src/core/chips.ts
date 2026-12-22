// Section 12's web chat: its quick-reply chips. A chip sends ordinary
// text, so it goes through the parser and the engine like typing. Each chip is in the conversation's language: an
// English chip in a Tamil conversation would switch its replies to English.
import type { Lang } from "./lang.js";
import type { Ask } from "./policy.js";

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
