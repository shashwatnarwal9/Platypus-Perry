import { describe, expect, it } from "vitest";
import { normalizeDigits, openerLanguage, turnLanguage } from "../../src/core/lang.js";

describe("language (section 9.3)", () => {
  it("opener: preferred language if we support it, else by city", () => {
    expect(openerLanguage("ta", "Mumbai")).toBe("ta");
    expect(openerLanguage("hinglish", "Pune")).toBe("hinglish");
    expect(openerLanguage("fr", "Hyderabad")).toBe("en");
    const byCity = { Chennai: "ta", Coimbatore: "ta", Lucknow: "hi", Patna: "hi", Delhi: "hinglish", Mumbai: "hinglish", Jaipur: "hinglish", Pune: "en", Bengaluru: "en" };
    for (const [city, lang] of Object.entries(byCity)) expect(openerLanguage(null, city)).toBe(lang);
  });

  it("every turn: any Tamil or Devanagari character wins over Latin letters", () => {
    expect(turnLanguage("முகவரி தவறு. B-17, Green Park Extension, Hanuman temple அருகில், பின்கோடு 600020", "en")).toBe("ta");
    expect(turnLanguage("पता गलत है। B-17, Green Park Extension, SBI ATM के पास, पिनकोड 800012", "en")).toBe("hi");
    expect(turnLanguage("Main ghar pe nahi tha, parso subah theek hai", "en")).toBe("hinglish");
    expect(turnLanguage("Please come tomorrow evening", "hinglish")).toBe("en");
    expect(turnLanguage("naalai maalai vaanga", "en")).toBe("ta"); // Tamil typed in Latin letters gets Tamil script
  });

  it("short neutral messages keep the current language", () => {
    for (const t of ["STOP", "HELP", "ok", "Yes", "👍", "400021", "Haan", "Yes, correct", "  ", "UNSUBSCRIBE", "unsubscribe."]) expect(turnLanguage(t, "ta")).toBe("ta");
    expect(turnLanguage("Unsubscribe", "hi")).toBe("hi"); // an exact stop word: the goodbye stays in their language
  });

  it("normalises Devanagari and Tamil digits", () => {
    expect(normalizeDigits("४०००२१ / ௪௦௦௦௨௧")).toBe("400021 / 400021");
  });
});

describe("language of fillers (row 32)", () => {
  it("hmm keeps the conversation's language; Tamil fillers in Latin letters are Tamil", () => {
    expect(turnLanguage("hmm", "ta")).toBe("ta");
    expect(turnLanguage("theriyala", "en")).toBe("ta");
    expect(turnLanguage("paakalaam", "hinglish")).toBe("ta");
  });
});
