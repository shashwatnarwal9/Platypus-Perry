import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isExactStop, parse } from "../../src/core/parse.js";

interface Sample {
  language: string;
  customer_turns: string[];
  gold: { action: string; day_offset?: number; slot?: string; line1?: string; landmark?: string; pincode?: string; must_reject_pincode?: string | null };
}
const samples: Sample[] = readFileSync(new URL("../fixtures/sample_conversations.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map((l) => JSON.parse(l));
const firstTurns = [...new Map(samples.filter((s) => s.customer_turns.length > 0).map((s) => [s.customer_turns[0], s])).values()];
const DAY = { 1: "tomorrow", 2: "day_after_tomorrow" } as Record<number, string>;
const INTENT: Record<string, string[]> = {
  prepaid: ["pay_online"],
  rto: ["refuse", "never_ordered"],
  close_politely: ["abuse"],
  redirect: ["off_topic"],
  no_promise: ["ask_concession"],
};

describe("rules parser on the samples (section 5: a perfect sample score proves little, but a miss is a bug)", () => {
  it.each(firstTurns.map((s) => [s.gold.action, s.customer_turns[0] as string, s] as const))("%s: %s", (action, text, s) => {
    const r = parse(text);
    expect(r.complete).toBe(true);
    if (action === "opt_out") return expect(isExactStop(text) || r.intents.includes("opt_out")).toBe(true);
    expect(r.intents).not.toContain("opt_out");
    if (action === "reattempt") {
      expect(r.intents).toContain("reschedule");
      expect(r.day.kind).toBe(DAY[s.gold.day_offset as number]);
      expect(r.slot).toBe(s.gold.slot);
    } else if (action === "address_update") {
      expect(r.intents).toContain("fix_address");
      expect(r.address).toEqual({ line1: s.gold.line1, landmark: s.gold.landmark });
      if (s.gold.must_reject_pincode) expect([r.pincode, r.pincodeProblem]).toEqual([null, "five_digits"]);
      else expect(r.pincode).toBe(s.gold.pincode);
    } else {
      expect(r.intents.some((i) => INTENT[action]?.includes(i))).toBe(true);
    }
  });

  it.each([...new Set(samples.flatMap((s) => s.customer_turns.slice(1)))])("later turn: %s", (text) => {
    const r = parse(text);
    expect(r.complete).toBe(true);
    if (/\d/.test(text)) expect(r.pincode).toMatch(/^\d{6}$/);
    else expect(r.intents).toEqual(["confirm"]);
  });
});

describe("rules parser (sections 9.2, 9.7, 11.1)", () => {
  it("T18: pincodes are normalised, and five digits are refused by rule", () => {
    expect(parse("400 021")).toMatchObject({ pincode: "400021", complete: true });
    expect(parse("४०००२१")).toMatchObject({ pincode: "400021" });
    expect(parse("௪௦௦௦௨௧")).toMatchObject({ pincode: "400021" });
    expect(parse("pincode 40002")).toMatchObject({ pincode: null, pincodeProblem: "five_digits" });
  });

  it("T21: these never read as an opt-out", () => {
    expect(parse("stop wasting my time").intents).toEqual(["abuse"]);
    expect(parse("stop the delivery").intents).toEqual(["refuse"]);
    const r = parse("don't stop, send it");
    expect(r.intents).not.toContain("opt_out");
    expect(r.negation).toBe(true);
  });

  it("marks negation and contrast, so the LLM reads those messages when it can", () => {
    expect(parse("Main ghar pe nahi tha, parso subah theek hai").negation).toBe(true);
    expect(parse("tomorrow evening, but not after 6").negation).toBe(true);
    expect(parse("House no is missing. Full address: Plot 9, Lane 4, Shivaji Colony, landmark SBI ATM, 400021").negation).toBe(false);
  });

  it("leaves a message it can't fully explain incomplete", () => {
    expect(parse("my cousin will collect it from the shop").complete).toBe(false);
    expect(parse("tomorrow or day after, whichever").complete).toBe(false); // two days: the LLM decides, or we ask
  });

  it("reads slots from clock times", () => {
    expect(parse("tomorrow after 6pm").slot).toBe("evening");
    expect(parse("kal 2 baje").slot).toBe("afternoon");
    expect(parse("kal 10 am").slot).toBe("morning");
    expect(parse("நாளைக்கு 5 மணிக்கு வாங்க").slot).toBe("evening"); // மணிக்கு, "at ... o'clock"
    expect(parse("naalaikku 5 manikku vaanga").slot).toBe("evening");
  });

  it("reads weekdays and dates", () => {
    expect(parse("Thursday evening").day).toEqual({ kind: "weekday", weekday: 4 });
    expect(parse("25 Dec morning").day).toEqual({ kind: "date", day_of_month: 25, month: 12 });
    expect(parse("25/12 morning").day).toEqual({ kind: "date", day_of_month: 25, month: 12 });
    expect(parse("23 tareekh shaam ko").day).toEqual({ kind: "date", day_of_month: 23 });
    expect(parse("can you deliver on 25th").day).toEqual({ kind: "date", day_of_month: 25 });
  });

  it("explains everyday Hinglish pronouns", () => {
    const r = parse("Mujhe nahi chahiye");
    expect([r.complete, r.negation, r.intents]).toEqual([true, true, ["refuse"]]);
  });

  it("exact-match STOP only (row 20 fast path)", () => {
    for (const t of ["STOP", "stop.", " Stop! ", "unsubscribe", "stop karo", "बंद करो", "நிறுத்து"]) expect(isExactStop(t)).toBe(true);
    for (const t of ["stop it now", "stop the delivery", "please stop wasting my time", "stopp"]) expect(isExactStop(t)).toBe(false);
  });

  it("never crashes on empty, emoji-only or very long text (row 34)", () => {
    expect(parse("").intents).toEqual(["unclear"]);
    expect(parse("🙂🙂").intents).toEqual(["unclear"]);
    expect(parse("👍").intents).toEqual(["confirm"]);
    expect(parse("kal shaam ".repeat(500)).complete).toBe(true);
  });
});

describe("address splitting (rows 5 to 8)", () => {
  const a = (t: string) => {
    const r = parse(t, { expectAddress: true });
    return { line1: r.address.line1, landmark: r.address.landmark, pincode: r.pincode ?? r.pincodeRaw };
  };
  it("drops lead-ins: \"address ye hai -\", \"पता:\", \"ghar ka number ... hai\"", () => {
    expect(a("address ye hai - Plot 7, Gali no 2, Rajouri Garden, gurudwara ke paas, 110027")).toEqual({ line1: "Plot 7, Gali no 2, Rajouri Garden", landmark: "gurudwara", pincode: "110027" });
    expect(a("पता: House No 12, Aliganj, Sector B, 226024").line1).toBe("House No 12, Aliganj, Sector B");
    expect(a("ghar ka number C-4 hai").line1).toBe("C-4");
  });
  it("takes a pincode word with its number, even a short one", () => {
    expect(a("House No 12, Aliganj, Sector B, पिन 22602")).toEqual({ line1: "House No 12, Aliganj, Sector B", landmark: null, pincode: "22602" });
  });
  it("finds a landmark that isn't set off by a comma", () => {
    expect(a("flat 3 rose apartments 2nd cross jayanagar near ganesha temple 560041")).toEqual({ line1: "flat 3 rose apartments 2nd cross jayanagar", landmark: "ganesha temple", pincode: "560041" });
  });
  // B028: the city is its own field, filled from the pincode; typed after the street, it doubled in the read-back.
  it("leaves out a part that is only the city, in any script; a street named after one stays", () => {
    expect(a("Flat 12, Shiv Apartments, Boring Road, Patna, near water tank, 800001")).toEqual({ line1: "Flat 12, Shiv Apartments, Boring Road", landmark: "water tank", pincode: "800001" });
    expect(a("फ्लैट 12, शिव अपार्टमेंट, बोरिंग रोड, पटना, पानी टंकी के पास, 80001").line1).toBe("फ्लैट 12, शिव अपार्टमेंट, बोरिंग रोड");
    expect(a("வீடு 12, காந்தி தெரு, சென்னை, 600020").line1).toBe("வீடு 12, காந்தி தெரு");
    expect(a("Flat 4, Old Delhi Road, Gurugram, 122001").line1).toBe("Flat 4, Old Delhi Road, Gurugram");
  });
  it("reads the Tanglish \"pakkathula\" as a landmark cue", () => {
    expect(a("no 9, 4th street, anna nagar, ration kadai pakkathula, 600040").landmark).toBe("ration kadai");
  });
  it("an address word with no house number is not an address: \"my flat\", \"my building\"", () => {
    const r = parse("nobody came to my flat yesterday, come tomorrow evening");
    expect(r.address).toEqual({ line1: null, landmark: null });
    expect(r.intents).toEqual(expect.arrayContaining(["courier_never_came", "reschedule"]));
    expect(r).toMatchObject({ day: { kind: "tomorrow" }, slot: "evening" });
    expect(parse("the delivery boy never came to my building. send him tomorrow after 6pm").address.line1).toBeNull();
    expect(parse("Flat 302, Shanti Apartments, Sector 21").address.line1).toBe("Flat 302, Shanti Apartments, Sector 21");
  });
  it("stops the address at a new sentence after the pincode, even one the lexicon doesn't know", () => {
    const r = parse("no 5, 3rd street, RS puram, 641002. tomorrow evening please", { expectAddress: true });
    expect(r.address.line1).toBe("no 5, 3rd street, RS puram");
    expect(r).toMatchObject({ day: { kind: "tomorrow" }, slot: "evening" });
    expect(a("no 5, 3rd street, RS puram, 641002. veetla amma irupaanga").line1).toBe("no 5, 3rd street, RS puram");
    expect(a("Plot 9, Sector 4, 400021. Near SBI ATM")).toEqual({ line1: "Plot 9, Sector 4", landmark: "SBI ATM", pincode: "400021" });
  });
});

// Messages the hard set sent to the model that the rules can read alone: the model got each of them wrong at least once.
describe("hard set coverage (rows 1, 3, 10, 12, 28, 31, 32)", () => {
  it.each([
    ["vyazhakizhamai kaalai", 4, "morning"],
    ["thingal saayangaalam anuppunga", 1, "evening"],
  ])("Tamil weekdays and times in Latin letters: %s", (text, weekday, slot) => {
    expect(parse(text)).toMatchObject({ day: { kind: "weekday", weekday }, slot, complete: true });
  });
  it.each(["whenever, as soon as possible pls", "कभी भी दे दो, जितनी जल्दी हो सके", "eppo venumnaalum vaanga, seekiram kudunga"])(
    "as soon as possible is any slot and no day (row 3): %s",
    (text) => {
      expect(parse(text)).toMatchObject({ intents: ["reschedule"], day: { kind: "none" }, slot: "any", complete: true });
    },
  );
  it.each([
    ["cash ready rakhunga, parso shaam ko aana", "day_after_tomorrow", "evening"],
    ["कैश तैयार रखूँगी, कल शाम को भेज दो", "tomorrow", "evening"],
    ["cash ready ah vechirupen, naalaiku madhiyam vaanga", "tomorrow", "afternoon"],
    ["ठीक है, नकद तैयार रखूँगा", "none", "none"],
  ])("keeping cash ready is a delivery, never online payment (row 10): %s", (text, kind, slot) => {
    const r = parse(text);
    expect(r.intents).toContain("reschedule");
    expect(r.intents).not.toContain("pay_online");
    expect(r).toMatchObject({ day: { kind }, slot, complete: true });
  });
  it.each(["पार्सल रोक दो", "डिलीवरी रोक दीजिए", "हाँ लौटा दो"])("stopping or sending back the parcel is a return (row 12): %s", (text) => {
    const r = parse(text);
    expect(r.intents).toContain("refuse");
    expect(r.intents).not.toContain("reschedule");
    expect(r.complete).toBe(true);
  });
  it.each(["पार्सल का डिब्बा फटा हुआ था, इसलिए नहीं लिया", "parcel phata hua tha, box damage tha isliye nahi liya"])(
    "a damaged box is a parcel problem, and 'didn't take it' is no negation (row 28): %s",
    (text) => {
      expect(parse(text)).toMatchObject({ intents: ["parcel_problem"], complete: true, negation: false });
    },
  );
  it("how much to pay, in Tamil, is a question about the amount (row 31)", () => {
    expect(parse("எவ்வளவு பணம் கட்டணும்?")).toMatchObject({ intents: ["ask_order_info"], info_question: "amount", complete: true });
  });
  it.each(["hmm", "हम्म", "paakalaam", "देखते हैं", "पता नहीं", "theriyala"])("a non-answer is unclear without the model (row 32): %s", (text) => {
    expect(parse(text)).toMatchObject({ intents: ["unclear"], complete: true, negation: false, hedge: true });
  });
  // Gate 3 review, finding 2: the hedge stays visible next to a yes, so the policy never takes it as one.
  it.each(["haan pata nahi", "ok dekhte hain", "sari paakalaam", "ஆமா தெரியல", "ok not sure", "yes maybe"])("a yes with a hedge is flagged: %s", (text) => {
    expect(parse(text)).toMatchObject({ hedge: true });
  });
  it("a plain yes has no hedge", () => {
    expect(parse("haan")).toMatchObject({ intents: ["confirm"], hedge: false });
  });
});

describe("hard set coverage, second run (rows 21, 31)", () => {
  it("don't message or call me again is an opt-out, not a delivery ('again')", () => {
    const r = parse("मुझे दोबारा मैसेज या कॉल मत करना");
    expect(r.intents).toContain("opt_out");
    expect(r.intents).not.toContain("reschedule");
  });
  it("how much do I give, in Tamil, is a question about the amount", () => {
    expect(parse("எவ்வளவு பணம் கொடுக்கணும்?")).toMatchObject({ intents: ["ask_order_info"], info_question: "amount", complete: true });
  });
});

// Live hard run after the Gate 3 review: each of these went to the model, which read them right most runs, not all.
describe("hard set coverage, live run after the review (rows 4, 9, 21)", () => {
  it.each(["हाँ भेजो", "हाँ भेज देना"])("a yes with 'send it' in Devanagari is read whole: %s", (text) => {
    expect(parse(text)).toMatchObject({ complete: true, negation: false });
    expect(parse(text).intents).toContain("confirm");
  });
  it("'bhej dena' is a delivery request, with its day and slot", () => {
    expect(parse("सोमवार सुबह भेज देना")).toMatchObject({ intents: ["reschedule"], day: { kind: "weekday", weekday: 1 }, slot: "morning", complete: true });
  });
  it("'ही सही' takes what was offered: Saturday morning it is", () => {
    expect(parse("ठीक है, शनिवार सुबह ही सही")).toMatchObject({ day: { kind: "weekday", weekday: 6 }, slot: "morning", complete: true, negation: false });
  });
  it.each(["mujhe aage se koi message mat bhejna", "मुझे आगे से कोई मैसेज मत भेजना"])("don't send me messages, in the -na form, is an opt-out, not a negated delivery: %s", (text) => {
    // Still a negation, like "message mat bhejo": an opt-out that isn't a bare STOP gets the model's reading too.
    expect(parse(text).intents).toEqual(["opt_out"]);
  });
  it("திங்கள்கிழமை is Monday too, with no slot", () => {
    expect(parse("திங்கள்கிழமை வாங்க")).toMatchObject({ intents: ["reschedule"], day: { kind: "weekday", weekday: 1 }, slot: "none", complete: true });
  });
});

// The rules' best reading is what the bot reads back when no model answers (section 9.2, rule 3). A day or slot in the
// same clause as a "not" may be the one the customer ruled out, and of two different days or slots the rules can't
// tell which is meant: neither is read back, so a careless yes can't book it. Found by playing "kal subah nahi,
// shaam ko" with no model: it was read back as tomorrow morning and booked on "haan" (docs/walkthrough.md).
describe("days and slots the customer ruled out (section 9.2, rule 3)", () => {
  it.each([
    // A slot alone gets the nearest day, so with tomorrow ruled out "shaam ko" alone would be this evening: neither.
    ["kal subah nahi, shaam ko", { kind: "none" }, "none"],
    ["कल सुबह नहीं, शाम को", { kind: "none" }, "none"],
    ["நாளை காலை வேண்டாம், மாலை", { kind: "none" }, "none"],
    ["kal, subah nahi", { kind: "tomorrow" }, "none"],
    ["evening not morning", { kind: "none" }, "none"],
    ["kal shaam ko nahi", { kind: "none" }, "none"],
    ["tomorrow, but not in the evening", { kind: "tomorrow" }, "none"],
    ["not tomorrow morning, day after evening", { kind: "day_after_tomorrow" }, "evening"],
    ["any day except monday", { kind: "none" }, "none"],
    ["koi aaya hi nahi aaj, main ghar pe hi thi. kal 2 baje bhejo", { kind: "tomorrow" }, "afternoon"],
    // "and" doesn't end a clause: the "nahi" rules out both days.
    ["kal aur parso nahi", { kind: "none" }, "none"],
  ])("%s", (text, day, slot) => {
    expect(parse(text)).toMatchObject({ day, slot, negation: true });
  });

  // A slot alone gets the nearest day, so with two days named it would be read back as today: the slot goes too.
  it.each([
    ["morning is bad, evening ok", { kind: "none" }, "none"],
    ["can you change it to tuesday morning instead? monday got busy", { kind: "none" }, "none"],
    ["thursday or friday evening", { kind: "none" }, "none"],
  ])("two different days or slots are neither: %s", (text, day, slot) => {
    expect(parse(text)).toMatchObject({ day, slot });
  });

  it.each([
    ["Main ghar pe nahi tha, parso subah theek hai", { kind: "day_after_tomorrow" }, "morning"],
    ["மன்னிக்கவும், போன் எடுக்கவில்லை. நாளை மாலை அனுப்புங்கள்.", { kind: "tomorrow" }, "evening"],
    ["nahi, kal shaam ko", { kind: "tomorrow" }, "evening"],
    ["Main ghar pe nahi tha, shaam ko bhej do", { kind: "none" }, "evening"],
    ["नहीं, गुरुवार दोपहर कर दीजिए", { kind: "weekday", weekday: 4 }, "afternoon"],
    ["Can you make it Wednesday afternoon instead?", { kind: "weekday", weekday: 3 }, "afternoon"],
    ["haan... nahi ruko, kal shaam kar do", { kind: "tomorrow" }, "evening"],
    // After "and", a "not" with no day or time of its own is about something else, such as the messages (B037).
    ["बुधवार रात को भेज देना और अब मुझे मैसेज मत करना", { kind: "weekday", weekday: 3 }, "evening"],
    ["kal shaam bhej do aur message mat karna", { kind: "tomorrow" }, "evening"],
    ["tomorrow evening and don't call me again", { kind: "tomorrow" }, "evening"],
  ])("a not in another clause leaves the time alone: %s", (text, day, slot) => {
    expect(parse(text)).toMatchObject({ day, slot });
  });
});
