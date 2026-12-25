// The cost per rescued shipment, priced once for the Metrics page and the eval report: the paid LLM figure
// follows the dollar rate the deployment sets (USD_INR), and messages carry GST.
import { describe, expect, it } from "vitest";
import { computeMetrics, costParts } from "../../src/core/metrics.js";

describe("cost parts", () => {
  it("prices input and output tokens apart, messages and call minutes with GST, desk time by the minute", () => {
    const c = costParts({ promptTokens: 2_000_000, completionTokens: 1_000_000, sent: 10, callMin: 4, deskMin: 3 });
    expect(c.llmPaidInr).toBeCloseTo((2 * 0.1 + 1 * 0.5) * 92.35, 6);
    expect(c.messagesInr).toBeCloseTo(10 * 0.115 * 1.18, 6);
    expect(c.callsInr).toBeCloseTo(4 * 0.38 * 1.18, 6);
    expect(c.deskInr).toBe(6);
  });

  it("the paid LLM figure follows the deployment's dollar rate", () => {
    expect(costParts({ promptTokens: 1_000_000, completionTokens: 0, sent: 0, callMin: 0, deskMin: 0, usdInr: 100 }).llmPaidInr).toBeCloseTo(10, 6);
    const m = computeMetrics([], { goLive: "2026-12-21T00:00:00Z", now: "2026-12-21T01:00:00Z", mode: "fresh", promptTokens: 1_000_000, completionTokens: 0, usdInr: 100 });
    expect(m.cost.parts.llmPaidInr).toBeCloseTo(10, 6);
  });
});

// Time to resolve runs "up to the booking or return that closed the NDR". The TMS closes it at the first one; a
// later change of slot (row 26) doesn't close it again, so it moves neither the time nor who resolved it.
describe("time to resolve and who resolved", () => {
  it("count to the first booking or return, and credit whoever made it", () => {
    const row = {
      id: "c1",
      source: "live",
      reason: "CUSTOMER_NOT_REACHABLE",
      phase: "resolved",
      needsHuman: false,
      outcome: null,
      status: "REATTEMPT_SCHEDULED",
      failedAt: "2026-12-21T05:00:00Z",
      openerAt: "2026-12-21T05:05:00Z",
      sent: 4,
      replied: true,
      callMin: 0,
      claimed: true,
      ops: [
        { op: "reattempt", status: "done", at: "2026-12-21T05:15:00Z", desk: false }, // booked 10 min after the opener
        { op: "reattempt", status: "done", at: "2026-12-22T05:15:00Z", desk: true }, // the desk moved it the next day
      ],
      desk: [],
    };
    const at = (goLive: string, source = row.source) => computeMetrics([{ ...row, source }], { goLive, now: "2026-12-22T06:00:00Z", mode: "fresh", promptTokens: 0, completionTokens: 0 });
    const m = at("2026-12-21T00:00:00Z");
    expect(m.medianMin).toEqual({ fromFailed: 15, fromOpener: 10, backlog: null });
    expect(m.resolved).toMatchObject({ n: 1, bot: 1, desk: 0 });
    expect(at("2026-12-21T05:01:00Z").medianMin).toEqual({ fromFailed: null, fromOpener: null, backlog: 15 }); // it failed before go-live
    // Our script answered: how long that took says when we ran it, so it is no time to resolve.
    for (const goLive of ["2026-12-21T00:00:00Z", "2026-12-21T05:01:00Z"]) expect(at(goLive, "simulated")).toMatchObject({ resolved: { n: 1 }, medianMin: { fromFailed: null, fromOpener: null, backlog: null } });
  });
});
