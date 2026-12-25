// The forecast in src/core/economics.ts: its arithmetic against figures worked out by hand, and the README's "Unit
// economics" against the code, so the page can't drift from the model behind it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ANSWERS, best, forecast, monthly, type Plan, sentBack, steps } from "../../src/core/economics.js";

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
      expect(pick.name, answers).toBe("The desk phones the silent ones whose parcel has failed twice");
      expect(all.every((p) => p.saved <= pick.saved), answers).toBe(true);
      expect(pick.perRescue, answers).toBeLessThan(10);
    }
  });
});

describe("Unit economics, in the README", () => {
  const doc = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
  const section = doc("README.md").split("\n## ").find((x) => x.startsWith("Unit economics: what a rescue costs\n")) ?? "";
  const n = (x: number) => Math.round(x).toLocaleString("en-IN");
  const inr = (x: number) => `₹${n(x)}`;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const row = (...cells: string[]) => `| ${cells.join(" | ")} |`;
  const [today, run] = [plans[0] as Plan, best(plans)];

  it("sets today beside this service", () => {
    const back = (p: Plan) => sentBack(p).join(" to ");
    for (const r of [
      row("Parcels rescued", n(today.rescued), `**${n(run.rescued)}**`),
      row("What the work costs", inr(today.cost), `**${inr(run.cost)}**`),
      row("**Cost of one rescue**", `**₹${today.perRescue.toFixed(2)}**`, `**₹${run.perRescue.toFixed(2)}**`),
      row("Parcels sent back to the seller", back(today), `**${back(run)}**`),
      row("Freight saved, minus the cost", inr(today.saved), `**${inr(run.saved)}**`),
    ])
      expect(section).toContain(r);
  });

  it("lists the steps in order, and they add up to the plan", () => {
    const list = steps(plans);
    const until = list.slice(0, plans.indexOf(run));
    for (const [i, x] of until.entries()) expect(section).toContain(row(`${i + 1}. ${x.name}`, i ? `+${n(x.rescued)}` : n(x.rescued), inr(x.cost)));
    expect(section).toContain(row("**Together**", `**${n(run.rescued)}**`, `**${inr(run.cost)}**`));
    expect([until.reduce((a, x) => a + x.rescued, 0), until.reduce((a, x) => a + x.cost, 0)]).toEqual([Math.round(run.rescued), Math.round(run.cost)]);
    // Why it stops there: the next step costs more than the freight it saves.
    const [last, next] = [list[until.length], plans[until.length + 1] as Plan];
    const freight = Math.round((next.saved + next.cost - run.saved - run.cost) / 10) * 10;
    expect(section).toContain(`${n(last?.rescued ?? 0)} more for ${inr(last?.cost ?? 0)}, and save only about ${inr(freight)} of freight`);
  });

  it("says it's a forecast, with the low and high cases, a month's bill and the assumed answers", () => {
    expect(section).toContain("**This is a forecast.**");
    const [low, high] = [best(forecast("low")), best(forecast("high"))];
    expect(section).toContain(`If only ${pct(ANSWERS.low.opener).replace("%", "")} do, a rescue costs ₹${low.perRescue.toFixed(2)}; if ${pct(ANSWERS.high.opener).replace("%", "")} do, ₹${high.perRescue.toFixed(2)}`);
    expect(section).toContain(`about ${inr(Math.round(monthly(run, 12_000).total / 1_000) * 1_000)} a month`);
    for (const a of Object.values(ANSWERS)) expect(section).toContain(Object.values(a).map(pct).join(", "));
  });

  it("the discovery note and the build log quote its headline", () => {
    for (const f of ["README.md", "docs/discovery.md", "docs/build-log.md"]) expect(doc(f), f).toContain(`₹${run.perRescue.toFixed(2)}`);
  });
});
