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

describe("templates", () => {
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
      // Free delivery said the other way round, or in English loanwords.
      "Is baar delivery free mein kar denge",
      "delivery free hai",
      "This time delivery is free",
      "free mein bhej denge",
      "फ्री डिलीवरी कर देंगे",
      "डिलीवरी फ्री होगी",
      "ஃப்ரீ டெலிவரி தருகிறோம்",
      // A fixed amount off.
      "₹100 off de dete hain",
      "Rs 50 off de denge",
      "100 rupaye kam kar denge",
      "100 रुपये कम कर देंगे",
      "100 ரூபாய் குறைச்சு தருகிறோம்",
      // Other common spellings, and no charge said without "free".
      "Aapka paisa wapas mil jayega",
      "Paise vapas kar denge",
      "पैसा वापस मिल जाएगा",
      "delivery charge free hai",
      "shipping charges free hain",
      "free mai bhej denge",
      "delivery charges nahi lagenge",
      "No delivery charges this time",
      "डिलीवरी चार्ज नहीं लगेगा",
      "டெலிவரி கட்டணம் இல்லை",
      // "Off" and "less" in Hindi and Tamil script, "ka" before "charge", Devanagari digits.
      "आपको 10% ऑफ मिलेगा",
      "आपको १०% ऑफ मिलेगा",
      "₹100 ऑफ",
      "10% ஆஃப் தருகிறோம்",
      "₹100 कम कर देंगे",
      "₹100 குறைத்து தருகிறோம்",
      "delivery ka charge nahi lagega",
      "Is baar delivery ka koi charge nahi hai",
      "डिलीवरी का चार्ज नहीं लगेगा",
      "डिलीवरी का कोई चार्ज नहीं है",
      "டெலிவரிக்கு கட்டணம் இல்லை",
      // The short-i spelling, and Tamil "free" without ஃ.
      "फ्री डिलिवरी कर देंगे",
      "डिलिवरी का चार्ज नहीं लगेगा",
      "ப்ரீ டெலிவரி",
      "டெலிவரி ப்ரீயா கொடுக்கிறோம்", // a Tamil ending on "free"
    ];
    for (const p of planted) expect(promiseGuard(p).ok, p).toBe(false);
    // The desk's and a brand's own words repeat no address, so there a bare amount off counts too.
    const bare = ["Aapko 100 off mil jayega", "50 off de denge", "आपको 100 ऑफ मिलेगा", "100 ஆஃப் தருகிறோம்", "Aapke liye 100 kam kar denge", "100 कम कर देंगे", "100 less this time", "100 குறைச்சு தருகிறோம்", "Aapko 100/- off milega"];
    for (const p of [...planted, ...bare])
      expect(promiseGuard(p, { strict: true }).ok, p).toBe(false);
    expect(promiseGuard("Are you free tomorrow evening? We'll come after 6.", { strict: true }).ok).toBe(true);
    // "Free" as in available, which the desk does say; "off" in an address, which the read-back repeats.
    for (const ok of [
      "Are you free tomorrow evening?",
      "Aap kab free ho? Delivery ke liye time bataiye",
      "आप कब फ्री हैं?",
      "Feel free to reply here",
      "Plot 12 off SV Road, Andheri West, Mumbai 400058",
      "No 5 off Linking Road, Bandra West",
      "Sector 7 off Golf Course Road, Gurugram 122002",
      "உங்கள் டெலிவரி ப்ரீபெய்டாக மாற்றப்பட்டது", // the desk's prepaid notice: ப்ரீ starts "prepaid" here
    ])
      expect(promiseGuard(ok).ok, ok).toBe(true);
    const readBack = render("en", ["rb.ok", ["rb.address", { address: { line1: "Plot 12 off SV Road", landmark: null, city: "Mumbai", pincode: "400058" } }], "q.correct"]).text;
    expect(readBack).toContain("12 off SV Road");
    expect(promiseGuard(readBack)).toEqual({ ok: true });
    const refusal = render("hi", ["concession"]).text;
    expect(promiseGuard(refusal).ok).toBe(true);
    expect(promiseGuard(`${refusal} लेकिन अगली बार छूट देंगे`).ok).toBe(false);
  });

  it("the reminder's offer names the day, the date and the slot, and says how to change them", () => {
    const offer = (lang: (typeof LANGS)[number]) => render(lang, [["q.offer", { date: "2026-12-24", slot: "evening" }]]).text;
    expect(offer("en")).toBe("Can we come on Thu, 24 Dec, in the evening? Reply yes, or send a better day and time.");
    expect(offer("hinglish")).toBe("Kya hum Thursday, 24 Dec ki shaam ko aa sakte hain? Haan likhiye, ya koi aur din aur time bataiye.");
    expect(offer("hi")).toBe("क्या हम गुरुवार, 24 दिसंबर की शाम को आ सकते हैं? हाँ लिखिए, या कोई और दिन और समय बताइए।");
    expect(offer("ta")).toBe("வியாழக்கிழமை (24 டிசம்பர்) மாலை வரலாமா? ஆம் என்று அனுப்புங்கள், அல்லது வேறு நாளும் நேரமும் சொல்லுங்கள்.");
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

describe("a brand's config in the templates", () => {
  it("numbered choices list only the actions given, joined the way each language joins a list", () => {
    expect(render("en", [["q.choices", { choices: [1, 2, 4] }]]).text).toBe("Which one: 1 deliver again, 2 change the address, or 4 return it?");
    expect(render("en", [["q.choices", { choices: [1, 4] }]]).text).toBe("Which one: 1 deliver again or 4 return it?");
    expect(render("hinglish", [["q.choices", { choices: [1, 2, 3, 4] }]]).text).toBe("Kaunsa chahiye: 1 dobara delivery, 2 address badalna, 3 online payment, ya 4 wapas bhejna?");
    expect(render("hi", ["q.choices"]).text).toBe("कौन-सा विकल्प: 1 दोबारा डिलीवरी, 2 पता बदलना, 3 ऑनलाइन भुगतान, या 4 वापस भेजना?");
    expect(render("ta", ["q.choices"]).text).toBe("எது வேண்டும்: 1 மீண்டும் டெலிவரி, 2 முகவரி மாற்றம், 3 ஆன்லைன் கட்டணம், அல்லது 4 திருப்பி அனுப்புதல்?");
  });

  it("the closing message carries the brand's desk contact, and Appendix A's line without one", () => {
    expect(render("en", ["close.abuse"]).text).toBe(
      "Sorry for the trouble. We'll leave it here. If you need help with this delivery, reply HELP and our team will talk to you. To stop messages, reply STOP.",
    );
    expect(render("hi", ["close.abuse"]).text).toBe("परेशानी के लिए माफ़ कीजिए। हम यहीं रुकते हैं। डिलीवरी में मदद चाहिए तो HELP लिखिए, हमारी टीम बात करेगी। संदेश बंद करने के लिए STOP लिखिए।");
    const voice = { tone: "warm" as const, deskContact: { en: "Call 1800 123 4567." } };
    expect(render("en", ["close.abuse"], voice).text).toBe("Sorry for the trouble. We'll leave it here. Call 1800 123 4567. To stop messages, reply STOP.");
    expect(render("ta", ["close.abuse"], voice).text).toBe(render("ta", ["close.abuse"]).text); // no Tamil one given
  });

  it("formal: no English contraction anywhere, a formal greeting in every language, the rest as warm", () => {
    const formal = { tone: "formal" as const, deskContact: {} };
    for (const id of TEMPLATE_IDS) expect(render("en", [[id, P]], formal).text, id).not.toMatch(/\b\w+(?:n't|'ll|'re|'ve|'m|'d)\b/u);
    expect(render("en", [["open.greet", P]], formal).text).toBe("Hello Kavya, this message is about your Wakefit order (Kurta).");
    expect(render("en", ["rb.ok", ["rb.reattempt", { date: "2026-12-24", slot: "evening" }], "q.correct"], formal).text).toBe("Thank you. We will deliver on Thu, 24 Dec, in the evening. Is that correct?");
    for (const lang of LANGS) expect(render(lang, [["open.greet", P]], formal).text, lang).not.toBe(render(lang, [["open.greet", P]]).text);
    expect(render("hi", ["q.day_slot"], formal).text).toBe(render("hi", ["q.day_slot"]).text);
  });

  it.each(LANGS)("%s formal: every piece renders, fits 350 characters, asks at most one question and passes the guard", (lang) => {
    for (const id of TEMPLATE_IDS) {
      const { text } = render(lang, [[id, P]], { tone: "formal", deskContact: {} });
      expect(text, id).not.toMatch(/[{}]/u);
      expect(text.length, id).toBeLessThanOrEqual(350);
      expect(questions(text), id).toBeLessThanOrEqual(1);
      expect(promiseGuard(text), id).toEqual({ ok: true });
    }
  });
});
