// Section 12's cost per rescued shipment, priced once for the Metrics page and the eval report: the paid LLM figure
// follows the dollar rate the deployment sets (USD_INR, section 17), and messages carry GST.
import { describe, expect, it } from "vitest";
import { computeMetrics, costParts } from "../../src/core/metrics.js";

describe("cost parts (section 12)", () => {
  it("prices input and output tokens apart, messages with GST, desk time by the minute", () => {
    const c = costParts({ promptTokens: 2_000_000, completionTokens: 1_000_000, sent: 10, deskMin: 3 });
    expect(c.llmPaidInr).toBeCloseTo((2 * 0.1 + 1 * 0.5) * 92.35, 6);
    expect(c.messagesInr).toBeCloseTo(10 * 0.115 * 1.18, 6);
    expect(c.deskInr).toBe(6);
  });

  it("the paid LLM figure follows the deployment's dollar rate", () => {
    expect(costParts({ promptTokens: 1_000_000, completionTokens: 0, sent: 0, deskMin: 0, usdInr: 100 }).llmPaidInr).toBeCloseTo(10, 6);
    const m = computeMetrics([], { goLive: "2026-12-21T00:00:00Z", now: "2026-12-21T01:00:00Z", mode: "fresh", promptTokens: 1_000_000, completionTokens: 0, usdInr: 100 });
    expect(m.cost.parts.llmPaidInr).toBeCloseTo(10, 6);
  });
});
