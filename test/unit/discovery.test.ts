import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Section 15: the discovery note is 900 words at most (2 pages), checked in CI.
it("docs/discovery.md stays within 900 words", () => {
  const text = readFileSync(new URL("../../docs/discovery.md", import.meta.url), "utf8");
  const words = text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  expect(words.length).toBeLessThanOrEqual(900);
});

// Section 15: each finding is marked fact or assumption, nothing else.
it("docs/discovery.md marks every numbered finding Fact or Assumption", () => {
  const text = readFileSync(new URL("../../docs/discovery.md", import.meta.url), "utf8");
  const found = text.split("## What we found")[1]?.split("\n## ")[0] ?? "";
  const findings = found.split("\n").filter((l) => /^\d+\.\s/u.test(l));
  expect(findings.length).toBeGreaterThan(0);
  expect(findings.filter((l) => !/^\d+\.\s\*\*(?:Fact|Assumption)\.\*\*/u.test(l))).toEqual([]);
});
