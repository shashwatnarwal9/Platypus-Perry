// The customer's web chat (section 12; UI §7), phone-first. Every word on it comes from the templates, in the
// customer's language, but Home in customer mode. Chips send ordinary text through the same engine as typing. A signed
// link opens it.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Truck } from "lucide-react";
import * as React from "react";
import type { Lang } from "../../core/lang";
import { PAGE_TEXT } from "../../core/page-text";
import { Chips, Composer, Thread } from "../components/chat";
import { Logo } from "../components/frames";
import { Loading } from "../components/states";
import { api } from "../lib/api";
import { useMode } from "../lib/mode";
import { Link } from "../lib/router";
import { cn } from "../lib/utils";

export interface ChatView {
  brand: string;
  language: Lang;
  messages: { author: "customer" | "bot" | "desk"; text: string; at: string }[];
  chips: string[];
  demo: boolean;
  ui: { header: string; placeholder: string; send: string; demo: string; messages: string };
  track: string | null; // UI §7: the tracking page link chip, once a fix has landed
}
export const HTML_LANG: Record<Lang, string> = { en: "en", hinglish: "en", hi: "hi", ta: "ta" };

export function CustomerChat({ token, embedded = false }: { token: string; embedded?: boolean }) {
  const qc = useQueryClient();
  const key = ["chat", token];
  const [sending, setSending] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  // A new message from the bot or the desk (a reminder, a reply) shows up within 5 s; no polling while hidden.
  const q = useQuery({ queryKey: key, queryFn: () => api<ChatView>(`/api/chat/${token}`), refetchInterval: () => (document.hidden || sending ? false : 5_000) });
  React.useEffect(() => {
    if (embedded || !q.data) return;
    document.title = "Dellivery";
    document.documentElement.lang = HTML_LANG[q.data.language];
  }, [embedded, q.data]);
  const send = async (text: string) => {
    setSending(true);
    setFailed(false);
    try {
      qc.setQueryData(key, await api<ChatView>(`/api/chat/${token}/messages`, { text }));
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  };
  if (q.isPending) return <Loading rows={5} label={null} />;
  if (q.isError) return <Unavailable />;
  const v = q.data;
  return (
    <div className={cn("flex flex-col bg-surface-card", embedded ? "h-full" : "mx-auto h-dvh max-w-[480px] border-x border-hairline")} lang={HTML_LANG[v.language]}>
      <header className={cn("flex items-center gap-3 border-b border-hairline px-4 pb-3", embedded ? "pt-7" : "pt-4")}>
        <Logo className="size-8" />
        <div className="min-w-0 leading-tight">
          <p lang="en" className="font-label font-semibold">
            Dellivery
          </p>
          <p className="truncate text-body-sm text-muted">{v.ui.header}</p>
        </div>
        {!embedded && <HomeLink />}
      </header>
      {v.demo && <p className="bg-note-butter px-4 py-1.5 text-center font-label text-body-sm font-semibold text-amber-text">{v.ui.demo}</p>}
      <Thread messages={v.messages} lang={v.language} className="flex-1" live customer label={v.ui.messages} />
      <div className="flex flex-col gap-3 border-t border-hairline p-3">
        {failed && (
          <p role="alert" lang={HTML_LANG[v.language]} className="text-body-sm text-red">
            {PAGE_TEXT["ui.send_failed"][v.language]}
          </p>
        )}
        {v.track && <TrackChip token={token} text={v.track} embedded={embedded} />}
        <Chips chips={v.chips} onPick={send} disabled={sending} lang={v.language} />
        <Composer placeholder={v.ui.placeholder} sendLabel={v.ui.send} onSend={send} disabled={sending} lang={v.language} draftKey={`chat:${token}`} />
      </div>
    </div>
  );
}

// Home, for someone who picked customer mode on Home; a customer from the bot's link has no mode and sees only the
// templates' words (UI §9).
export function HomeLink() {
  return useMode() === "customer" ? (
    <Link to="/" lang="en" className="ml-auto font-label text-body-sm font-semibold text-blue underline underline-offset-4">
      Home
    </Link>
  ) : null;
}

// Opens the tracking page; from the Customers page, in a new tab so the console stays.
function TrackChip({ token, text, embedded }: { token: string; text: string; embedded: boolean }) {
  const cls = "inline-flex h-9 items-center gap-2 self-start rounded-full border-2 border-ink bg-note-mint px-4 font-button text-body-sm font-semibold hover:bg-note-butter";
  const body = (
    <>
      <Truck className="size-4" strokeWidth={1.75} aria-hidden />
      {text}
    </>
  );
  return embedded ? (
    <a href={`/track/${token}`} target="_blank" rel="noreferrer" className={cls}>
      {body}
    </a>
  ) : (
    <Link to={`/track/${token}`} className={cls}>
      {body}
    </Link>
  );
}

// The page couldn't load, so there is no conversation and no language yet: the template in all four.
export function Unavailable() {
  return (
    <div role="alert" className="mx-auto flex max-w-[480px] flex-col items-center gap-3 px-6 py-16 text-center">
      <AlertTriangle className="size-6 text-red" strokeWidth={1.75} aria-hidden />
      {(["en", "hinglish", "hi", "ta"] as const).map((l) => (
        <p key={l} lang={HTML_LANG[l]} className="font-semibold">
          {PAGE_TEXT["ui.unavailable"][l]}
        </p>
      ))}
    </div>
  );
}
