import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Section 15: the discovery note is 900 words at most (2 pages), checked in CI.
it("docs/discovery.md stays within 900 words", () => {
  const text = readFileSync(new URL("../../docs/discovery.md", import.meta.url), "utf8");
  const words = text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  expect(words.length).toBeLessThanOrEqual(900);
});
