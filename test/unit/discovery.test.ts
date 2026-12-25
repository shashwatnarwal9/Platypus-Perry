import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// The discovery note has to fit 2 pages. At 898 words it printed to 3 (A4, 11 pt, 1-inch margins); 850 words fit.
it("docs/discovery.md stays within 850 words", () => {
  const text = readFileSync(new URL("../../docs/discovery.md", import.meta.url), "utf8");
  const words = text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  expect(words.length).toBeLessThanOrEqual(850);
});

// Each finding is marked fact or assumption, nothing else.
it("docs/discovery.md marks every numbered finding Fact or Assumption", () => {
  const text = readFileSync(new URL("../../docs/discovery.md", import.meta.url), "utf8");
  const found = text.split("## What we found")[1]?.split("\n## ")[0] ?? "";
  const findings = found.split("\n").filter((l) => /^\d+\.\s/u.test(l));
  expect(findings.length).toBeGreaterThan(0);
  expect(findings.filter((l) => !/^\d+\.\s\*\*(?:Fact|Assumption)\.\*\*/u.test(l))).toEqual([]);
});
