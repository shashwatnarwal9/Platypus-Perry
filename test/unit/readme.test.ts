import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const readme = readFileSync(new URL("../../README.md", import.meta.url), "utf8");
const section = (name: string) => readme.split(`\n## ${name}`)[1]?.split("\n## ")[0] ?? "";

// The Try it page is gone (24 Dec): nothing sends a reader to it or to its "Lose the TMS response" switch.
it("the README sends nobody to Try it or its Lose the TMS response switch", () => {
  expect(readme).not.toMatch(/try it|lose the tms response/iu);
});

// Exactly once is shown by the chaos eval and a write's key in the Why panel, in the demo and in Where to look.
it("the demo's exactly-once step points to the chaos eval and the Why panel", () => {
  const step = section("Demo, in five minutes")
    .split("\n")
    .find((l) => /exactly once/iu.test(l));
  expect(step).toMatch(/chaos/iu);
  expect(step).toMatch(/Why panel/u);
  expect(section("Where to look")).toMatch(/chaos/iu);
});
