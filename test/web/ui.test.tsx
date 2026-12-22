// UI §12, on the rendered components: the Replayed chip shows only on a replayed write, brand names keep their case,
// and the report's summary reads as a sentence.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type ConversationView, trackerSteps } from "../../src/core/view";
import { CategoryTag } from "../../src/web/components/tags";
import { buildNotes, Timeline } from "../../src/web/components/timeline";
import { Tracker } from "../../src/web/components/tracker";
import { summary } from "../../src/web/pages/report";
import { ev, msg, op, view } from "../helpers/view.js";

const written = (replayed: boolean) =>
  view({
    thread: [msg(1, "bot", 1), msg(2, "customer", 5)],
    ops: [op("o1", "reattempt", "done", 6)],
    timeline: [
      ev(1, "tms_attempt", 6, { op: "reattempt", operation_id: "o1", status: "lost", replayed: false, ms: 0 }),
      ev(2, "tms_attempt", 6, { op: "reattempt", operation_id: "o1", status: 200, replayed, ms: 40 }),
      ev(3, "tms_write", 6, { op: "reattempt", operation_id: "o1", status: "done" }),
    ],
  });
const page = (v: ConversationView) =>
  renderToStaticMarkup(
    <>
      <Tracker steps={trackerSteps(v)} />
      <Timeline notes={buildNotes(v)} />
    </>,
  );

describe("the Replayed chip (UI §8)", () => {
  it("shows on the tracker and on the attempt only when the TMS replayed the write", () => {
    expect(page(written(true)).match(/>Replayed</g)).toHaveLength(2);
    expect(page(written(false))).not.toContain(">Replayed<");
  });
});

describe("brand names keep their case (UI §6)", () => {
  it("boAt stays boAt: the tag doesn't upper-case it", () => {
    const html = renderToStaticMarkup(<CategoryTag>boAt</CategoryTag>);
    expect(html).toContain(">boAt<");
    expect(html).not.toMatch(/class="[^"]*(?<![\w-])uppercase/);
  });
});

describe("the report's summary", () => {
  it("says what the TMS confirmed with the day and month as written", () => {
    const v = view({ thread: [msg(1, "bot", 1), msg(2, "customer", 5)], ops: [op("o1", "reattempt", "done", 7)], timeline: [ev(1, "desk_write", 7, { proposal_id: "p1", ops: ["reattempt"], by: "ravi@example.com" })] });
    expect(summary(v)).toContain("The desk wrote it to the TMS, which confirmed: re-attempt booked for Tue 22 Dec, evening.");
  });
});
