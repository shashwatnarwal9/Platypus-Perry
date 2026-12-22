import { describe, expect, it } from "vitest";
import { LANGS } from "../../src/core/lang.js";
import { type Params, promiseGuard, render, TEMPLATE_IDS } from "../../src/core/templates.js";

const P: Params = {
  first: "Kavya",
  brand: "Wakefit",
  item: "Kurta",
  amount: 1649,
  date: "2026-12-24",
  slot: "afternoon",
  last: "2026-12-25",
  address: { line1: "Flat 302, Shanti Apartments, Sector 21", landmark: "Reliance Fresh", city: "Bengaluru", pincode: "560038" },
  pin: "40002",
  link: "https://pay.dellivery.example/DLVSA732FD0E",
};
const questions = (s: string) => (s.match(/\?/gu) ?? []).length;

describe("templates (section 9.8)", () => {
  it.each(LANGS)("%s: every piece renders, fits 350 characters and asks at most one question", (lang) => {
    for (const id of TEMPLATE_IDS) {
      const { text } = render(lang, [[id, P]]);
      expect(text, id).not.toMatch(/[{}]/u);
      expect(text.length, id).toBeLessThanOrEqual(350);
      expect(questions(text), id).toBeLessThanOrEqual(1);
    }
  });

  it("T23: no template in any language trips the promise guard", () => {
    for (const lang of LANGS) for (const id of TEMPLATE_IDS) expect(promiseGuard(render(lang, [[id, P]]).text), `${lang} ${id}`).toEqual({ ok: true });
  });

  it("T23: a planted promise is blocked in every language, also next to the approved refusal", () => {
    const planted = [
      "We'll give you 10% off",
      "Delivery is free delivery this time",
      "You will get a refund",
      "We have a special offer for you",
      "Aapko discount de denge",
      "Aapke paise wapas ho jayenge",
      "हम आपको छूट देंगे",
      "आपको रिफ़ंड मिलेगा",
      "आपके लिए एक ऑफ़र है",
      "உங்களுக்கு தள்ளுபடி தருகிறோம்",
      "இலவச டெலிவரி",
    ];
    for (const p of planted) expect(promiseGuard(p).ok, p).toBe(false);
    const refusal = render("hi", ["concession"]).text;
    expect(promiseGuard(refusal).ok).toBe(true);
    expect(promiseGuard(`${refusal} लेकिन अगली बार छूट देंगे`).ok).toBe(false);
  });

  it("matches the Appendix A register word for word", () => {
    const rb = (lang: (typeof LANGS)[number]) => render(lang, ["rb.ok", ["rb.reattempt", { date: "2026-12-24", slot: "evening" }], "q.correct"]).text;
    expect(rb("en")).toBe("Got it. We'll deliver on Thu, 24 Dec, in the evening. Is that correct?");
    expect(rb("hinglish")).toBe("Theek hai. Delivery Thursday, 24 Dec ko shaam mein hogi. Sahi hai?");
    expect(rb("hi")).toBe("ठीक है। डिलीवरी गुरुवार, 24 दिसंबर की शाम को होगी। क्या यह सही है?");
    expect(rb("ta")).toBe("சரி. வியாழக்கிழமை (24 டிசம்பர்) மாலை டெலிவரி செய்யப்படும். இது சரியா?");
    const sunday = (lang: (typeof LANGS)[number]) => render(lang, ["why.sunday", ["q.instead", { date: "2026-12-28", slot: "evening" }]]).text;
    expect(sunday("en")).toBe("We don't deliver on Sundays. Can we come on Mon, 28 Dec, in the evening instead?");
    expect(sunday("hinglish")).toBe("Sunday ko delivery nahi hoti. Kya hum Monday, 28 Dec ki shaam ko aa sakte hain?");
    expect(sunday("hi")).toBe("रविवार को डिलीवरी नहीं होती। क्या हम सोमवार, 28 दिसंबर की शाम को आ सकते हैं?");
    expect(sunday("ta")).toBe("ஞாயிற்றுக்கிழமை டெலிவரி இல்லை. அதற்குப் பதிலாக திங்கட்கிழமை (28 டிசம்பர்) மாலை வரலாமா?");
  });
});
