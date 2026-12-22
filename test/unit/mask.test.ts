import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mask, unmask } from "../../src/core/mask.js";

const known = { name: "Kavya Sharma", phone: "9167021521", line1: "108, Civil Lines", pincode: "400013", city: "Mumbai" };

describe("PII masking before the LLM (section 11.1)", () => {
  it("address mode keeps only allow-listed words and numbers the rest", () => {
    const m = mask("Address galat hai. Flat 302, Shanti Apartments, Sector 21, Reliance Fresh ke paas, pincode 400021", known);
    expect(m.masked).toBe("Address galat hai. Flat ⟦N1⟧, ⟦W1⟧ Apartments, Sector ⟦N2⟧, ⟦W2⟧ ⟦W3⟧ ke paas, pincode ⟦PIN1⟧");
    expect(unmask("⟦W1⟧ Apartments", m)).toBe("Shanti Apartments");
    expect(unmask("Flat ⟦N1⟧, ⟦W1⟧ Apartments, Sector ⟦N2⟧", m)).toBe("Flat 302, Shanti Apartments, Sector 21");
    expect(unmask("⟦W9⟧ Apartments", m)).toBeNull(); // not in the masked text: rejected
    expect(unmask("Shanti Apartments", m)).toBeNull(); // the model can't know it, so it invented it
  });

  it("always masks phones, emails, UPI ids, long numbers and the customer's name", () => {
    const m = mask("This is Kavya, call 98765 43210 or +91-9167021521, mail kavya.s@gmail.com, upi kavya@okaxis, order 123456789", known);
    expect(m.masked).not.toMatch(/\d{4}|Kavya|gmail|okaxis/u);
    expect(mask("mera naam Rohit Verma hai, kal shaam", known).masked).toBe("mera naam ⟦NAME1⟧ ⟦NAME2⟧ hai, kal shaam");
    expect(mask("my name is Zorawar, deliver tomorrow", known).masked).toBe("my name is ⟦NAME1⟧, deliver tomorrow");
    // Gate 3 review, finding 8: a name that is also a lexicon word ("velli" is Friday in Tamil) is still a name here.
    expect(mask("my name is Velli, deliver tomorrow", known).masked).toBe("my name is ⟦NAME1⟧, deliver tomorrow");
    expect(mask("मेरा नाम Sani है, कल शाम", known).masked).toBe("मेरा नाम ⟦NAME1⟧ है, कल शाम");
    expect(mask("I'll collect it myself tomorrow", known).masked).toBe("I'll collect it myself tomorrow"); // not a name lead
    expect(mask("Ask Priya to collect it tomorrow", known).masked).toBe("Ask ⟦NAME1⟧ to collect it tomorrow");
  });

  it("an address word alone is enough for address mode, so a building name never reaches the model", () => {
    const m = mask("nobody came to my flat in shanti apartments yesterday", {});
    expect(m.addressMode).toBe(true);
    expect(m.masked).not.toContain("shanti");
  });

  it("leaves ordinary messages alone", () => {
    for (const t of ["kal shaam ko bhej do", "Tomorrow evening please", "नहीं, परसों सुबह", "நாளை மாலை", "deliver on 25 Dec after 6pm"]) expect(mask(t, known).masked).toBe(t);
  });

  it("T24 (unit): no sample address message keeps its line1, landmark or pincode", () => {
    const rows = readFileSync(new URL("../fixtures/sample_conversations.jsonl", import.meta.url), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    for (const r of rows.filter((x) => x.gold.action === "address_update"))
      for (const turn of r.customer_turns as string[]) {
        const { masked } = mask(turn, known);
        for (const pii of [r.gold.line1, r.gold.landmark, r.gold.pincode, r.gold.must_reject_pincode].filter(Boolean)) expect(masked, turn).not.toContain(pii);
      }
  });
});
