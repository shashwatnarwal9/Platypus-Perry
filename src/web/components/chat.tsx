// Chat: bot, desk and customer bubbles, the English line under a customer message, date dividers, quick-reply
// chips, the composer, and the desk banner. Our own design: no messenger app's name, logo or green.
import { SendHorizontal } from "lucide-react";
import * as React from "react";
import type { Lang } from "../../core/lang";
import { IDLE_MIN } from "../../core/view";
import { cn, useSessionState } from "../lib/utils";
import { date, hm } from "../lib/time";
import { Button } from "./ui/button";

export interface Bubble {
  author: "customer" | "bot" | "desk";
  text: string;
  at: string;
  gloss?: string | null;
}
const LANG_ATTR: Record<Lang, string> = { en: "en", hinglish: "en", hi: "hi", ta: "ta" };
const IST_DAY = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });

// customer: the customer's own page, so no console words ("Desk") and dates in their language.
export function ChatBubble({ m, lang, customer }: { m: Bubble; lang: Lang; customer?: boolean }) {
  const mine = m.author === "customer"; // the customer's side is on the right
  const script = /[\u0900-\u097F]/u.test(m.text) ? "hi" : /[\u0B80-\u0BFF]/u.test(m.text) ? "ta" : LANG_ATTR[lang];
  return (
    <div data-author={m.author} className={cn("flex max-w-[85%] flex-col gap-1", mine ? "items-end self-end" : "items-start self-start")}>
      <div lang={script} className={cn("rounded-lg px-4 py-2.5 text-body-md", mine ? "bg-note-sky text-ink" : "border border-hairline bg-surface-card text-ink", script === "hi" && "text-hindi-md", script === "ta" && "text-tamil-md")}>
        {m.text}
      </div>
      {mine && m.gloss && (
        <div lang="en" className="text-body-sm text-muted italic">
          {m.gloss}
        </div>
      )}
      <div className="flex items-center gap-2 font-mono text-mono-sm text-muted">
        {m.author === "desk" && !customer && <span className="font-label text-label-caps text-blue uppercase">Desk</span>}
        <time dateTime={m.at}>{hm(m.at)}</time>
      </div>
    </div>
  );
}

export const DateDivider = ({ label }: { label: string }) => (
  <div className="flex justify-center">
    <span className="rounded-full bg-surface-sunken px-3 py-0.5 font-label text-body-sm text-muted">{label}</span>
  </div>
);

export function Thread({ messages, lang, className, live, customer, label = "Messages" }: { messages: Bubble[]; lang: Lang; className?: string; live?: boolean; customer?: boolean; label?: string }) {
  const local = new Intl.DateTimeFormat(`${LANG_ATTR[lang]}-IN`, { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
  // Only this box scrolls, and only when the reader was at its bottom: scrollIntoView moved the whole page.
  const box = React.useRef<HTMLDivElement>(null);
  const atEnd = React.useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: follow each new message
  React.useLayoutEffect(() => {
    if (box.current && atEnd.current) box.current.scrollTop = box.current.scrollHeight;
  }, [messages.length]);
  let last = "";
  return (
    <div
      ref={box}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling log must take focus so a keyboard can scroll it (axe scrollable-region-focusable)
      tabIndex={0}
      onScroll={(e) => {
        const el = e.currentTarget;
        atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
      className={cn("flex flex-col gap-4 overflow-y-auto p-4", className)}
      role="log" aria-live={live ? "polite" : "off"} aria-label={label}>
      {messages.map((m, i) => {
        const d = IST_DAY.format(new Date(m.at));
        const divider = i > 0 && d !== last;
        last = d;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: a thread only grows at the end
          <React.Fragment key={i}>
            {divider && <DateDivider label={customer ? local.format(new Date(m.at)) : date(m.at)} />}
            <ChatBubble m={m} lang={lang} customer={customer} />
          </React.Fragment>
        );
      })}
    </div>
  );
}

export const Chips = ({ chips, onPick, disabled, lang }: { chips: string[]; onPick: (c: string) => void; disabled?: boolean; lang: Lang }) =>
  chips.length === 0 ? null : (
    <div className="flex flex-wrap gap-2" lang={LANG_ATTR[lang]}>
      {chips.map((c) => (
        <button
          key={c}
          type="button"
          disabled={disabled}
          onClick={() => onPick(c)}
          className="h-9 cursor-pointer whitespace-nowrap rounded-full border-2 border-ink bg-surface-card px-4 font-button text-body-sm font-semibold hover:bg-note-butter disabled:cursor-default disabled:border-hairline disabled:text-muted"
        >
          {c}
        </button>
      ))}
    </div>
  );

// draftKey keeps a half-typed message through a page switch, one per conversation. onSend answers false when the
// message didn't go: it stays in the box to send again.
export function Composer({ placeholder, sendLabel, disabled, onSend, lang = "en", draftKey = "" }: { placeholder: string; sendLabel: string; disabled?: boolean; onSend: (text: string) => unknown; lang?: Lang; draftKey?: string }) {
  const [text, setText] = useSessionState(draftKey && `draft:${draftKey}`, "");
  const [busy, setBusy] = React.useState(false);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    try {
      if ((await onSend(t)) !== false) setText("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={send} className="flex gap-2">
      <input
        lang={LANG_ATTR[lang]}
        value={text}
        onChange={(e) => setText(e.target.value)}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={placeholder}
        maxLength={2000}
        className="h-11 min-w-0 flex-1 rounded-md border-2 border-ink bg-surface-card px-3 text-body-md placeholder:text-muted disabled:border-hairline disabled:bg-surface-sunken"
      />
      <Button type="submit" variant="primary" size="icon" className="size-11" disabled={disabled || busy || !text.trim()} aria-label={sendLabel} title={sendLabel}>
        <SendHorizontal aria-hidden />
      </Button>
    </form>
  );
}

// Any desk can hand back, not just the holder.
export const DeskBanner = ({ by, mine, onHandBack }: { by: string; mine: boolean; onHandBack?: () => void }) => (
  <div className="flex items-center justify-between gap-3 border-b-2 border-ink bg-note-butter px-4 py-2">
    <div className="min-w-0 text-body-sm">
      <p className="font-label font-semibold">{mine ? "You are" : `${by} is`} in control · the bot is paused</p>
      <p>After {IDLE_MIN} quiet minutes the bot takes it back.</p>
    </div>
    {onHandBack && (
      <Button size="sm" onClick={onHandBack}>
        Hand back
      </Button>
    )}
  </div>
);
