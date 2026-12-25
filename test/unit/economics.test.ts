// The forecast in src/core/economics.ts: its arithmetic against figures worked out by hand, and the tables in
// docs/unit-economics.md against the code, so the document can't drift from the model behind it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { best, forecast, INPUTS, monthly, type Plan } from "../../src/core/economics.js";

const plans = forecast("expected");
const close = (p: Plan | undefined, rescued: number, cost: number) => {
  expect(p?.rescued, p?.name).toBeCloseTo(rescued, 0);
  expect(p?.cost, p?.name).toBeCloseTo(cost, 0);
};

describe("the forecast for 1,000 failed deliveries", () => {
  it("matches the arithmetic done by hand", () => {
    // Fixed once they answer: 757 × 50/89 + 462 × 55/61 + 270 + 245 × 31/37 of 2,000 = 65.86%; on a keypad, which takes
    // no address, 45.03%. A message is ₹0.1357 with GST, a call minute ₹0.4484, a desk minute ₹2.
    const [today, opener, reminder, call, asked, second, all] = plans;
    close(today, 350 * 0.6586, 1000 * 4 * 2);
    // 400 answer. 1,000 openers, then 2 more messages and ₹0.03 of AI for each of the 400.
    close(opener, 400 * 0.6586, 1000 * 0.1357 + 400 * (2 * 0.1357 + 0.03));
    // 600 are silent and get the reminder; 90 of them answer.
    close(reminder, 490 * 0.6586, 256.26 + 600 * 0.1357 + 90 * (2 * 0.1357 + 0.03));
    // 510 are still silent and are called; 178.5 pick up, and 80.4 of them book and get a confirmation.
    close(call, 322.7 + 178.5 * 0.4503, 364.81 + 178.5 * 0.4484 + 80.4 * 0.1357);
    // 49 of the 490 who wrote need a person, and 37.2 callers press 3 about an address, which the desk fixes.
    close(asked, 403.1 + 37.2, 455.77 + (49 + 37.18) * 8 + 37.2 * 0.1357);
    // 331.5 never answered: 168.2 on their second attempt, 163.3 on their first. The desk gets a quarter on the phone.
    close(second, 440.2 + 168.2 * 0.25 * 0.6444, 1150.3 + 168.24 * 8 + 27.1 * 0.1357);
    close(all, 467.3 + 163.3 * 0.25 * 0.6732, 2499.9 + 163.26 * 8 + 27.5 * 0.1357);
  });

  it("the return rate is a range: today's calls change nothing, or they already help and every refused parcel goes back", () => {
    expect(plans[0]?.rto).toEqual([0.31, 0.31]);
    const p = plans[5];
    expect(p?.rto[0]).toBeCloseTo(0.31 * (1 - 0.7 * 0.4673), 3); // 20.9%
    expect(p?.rto[1]).toBeCloseTo(0.133 + 0.21747 * (1 - (0.7 * 0.4673) / 0.867), 3); // 26.8%
  });

  it("the plan it recommends saves the most freight after its own cost, under ₹10 a rescue, whoever answers", () => {
    for (const answers of ["low", "expected", "high"] as const) {
      const all = forecast(answers);
      const pick = best(all);
      expect(pick.name, answers).toBe("+ the desk for silent second attempts");
      expect(all.every((p) => p.saved <= pick.saved), answers).toBe(true);
      expect(pick.perRescue, answers).toBeLessThan(10);
    }
  });
});

describe("docs/unit-economics.md", () => {
  const doc = readFileSync(new URL("../../docs/unit-economics.md", import.meta.url), "utf8");
  const n = (x: number) => Math.round(x).toLocaleString("en-IN");
  const inr = (x: number) => (x < 0 ? `-₹${n(-x)}` : `₹${n(x)}`);
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const rto = (p: Plan) => (p.rto[0] === p.rto[1] ? pct(p.rto[0]) : `${pct(p.rto[0])} to ${pct(p.rto[1])}`);
  const bold = (on: boolean, cells: string[]) => `| ${cells.map((c) => (on ? `**${c}**` : c)).join(" | ")} |`;

  it("its table of plans is this model's", () => {
    const pick = best(plans);
    for (const p of plans) expect(doc, p.name).toContain(bold(p === pick, [p.name, n(p.rescued), inr(p.cost), `₹${p.perRescue.toFixed(2)}`, rto(p), inr(p.saved)]));
  });

  it("says what the last step adds, and how many the desk must reach for it to pay", () => {
    const [asked, second] = [plans[4] as Plan, plans[5] as Plan];
    const added = second.saved - asked.saved;
    const desk = second.parts.desk - asked.parts.desk;
    expect(doc).toContain(`${n(second.rescued - asked.rescued)} rescues and ${inr(added)} per 1,000`);
    expect(doc).toContain(`at least ${pct((INPUTS.deskReachLate * desk) / (desk + added))} of them`); // at this reach, it saves exactly what it costs
  });

  it("its monthly bill is this model's", () => {
    const pick = best(plans);
    const at = [1_000, 12_000, 60_000].map((ndrs) => monthly(pick, ndrs));
    const rows = [
      ["Messages", ...at.map((m) => inr(m.messages))],
      ["AI, at a paid price", ...at.map((m) => inr(m.ai))],
      ["Phone calls", ...at.map((m) => inr(m.calls))],
      ["Desk time", ...at.map((m) => inr(m.desk))],
      ["Server, database, phone number", ...at.map((m) => inr(m.fixed))],
      ["**Total**", ...at.map((m) => `**${inr(m.total)}**`)],
      ["**Per rescue**", ...at.map((m) => `**₹${m.perRescue.toFixed(2)}**`)],
    ];
    for (const r of rows) expect(doc, r[0]).toContain(`| ${r.join(" | ")} |`);
  });

  it("the README, the discovery note and the build log quote its headline", () => {
    for (const f of ["README.md", "docs/discovery.md", "docs/build-log.md"])
      expect(readFileSync(new URL(`../../${f}`, import.meta.url), "utf8"), f).toContain(`₹${best(plans).perRescue.toFixed(2)}`);
  });

  it("its low, expected and high cases are this model's", () => {
    for (const [name, answers] of [["Low", "low"], ["Expected", "expected"], ["High", "high"]] as const) {
      const p = best(forecast(answers));
      expect(doc, name).toMatch(new RegExp(`\\| ${name} \\|[^|]+\\|[^|]+\\|[^|]+\\| ${n(p.rescued)} \\| ₹${p.perRescue.toFixed(2)} \\| ${rto(p)} \\|`, "u"));
    }
  });
});
