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
