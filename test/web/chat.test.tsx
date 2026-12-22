// The customer's chat shows only the customer's words (UI §9; section Names): no console terms like "Desk", and dates
// in their language. The console's thread keeps the desk label.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Thread } from "../../src/web/components/chat";

const desk = [
  { author: "bot" as const, text: "नमस्ते", at: "2026-12-21T05:00:00Z" },
  { author: "desk" as const, text: "मैं डिलीवरी टीम से हूँ", at: "2026-12-22T05:00:00Z" },
];

describe("the thread", () => {
  it("in the console: the desk's messages are labelled, dates in English", () => {
    const html = renderToStaticMarkup(<Thread messages={desk} lang="hi" />);
    expect(html).toContain(">Desk<");
    expect(html).toContain("22 Dec");
  });

  it("for the customer: no desk label, the date and the list's name in their language", () => {
    const html = renderToStaticMarkup(<Thread messages={desk} lang="hi" customer label="संदेश" />);
    expect(html).not.toContain(">Desk<");
    expect(html).not.toContain("Dec");
    expect(html).toContain("22 दिस॰");
    expect(html).toContain('aria-label="संदेश"');
  });
});
