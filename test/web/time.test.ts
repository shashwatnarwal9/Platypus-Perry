import { expect, it } from "vitest";
import { mins } from "../../src/web/lib/time.js";

// Metrics' durations: a fast test parcel resolves in seconds, which is not "0 min".
it("durations read 'under 1 min' below a minute, then minutes, then hours and minutes", () => {
  expect([mins(null), mins(0), mins(0.4), mins(1), mins(42.4), mins(150), mins(2879), mins(7300)]).toEqual(["—", "under 1 min", "under 1 min", "1 min", "42 min", "2 h 30 min", "47 h 59 min", "5 days"]);
});
