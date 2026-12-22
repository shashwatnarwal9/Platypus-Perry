// The customer's web chat (section 12; UI §7), phone-first. Every word on it comes from the templates, in the
// customer's language. Chips send ordinary text through the same engine as typing. A signed link opens it.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import type { Lang } from "../../core/lang";
import { Chips, Composer, Thread } from "../components/chat";
import { Logo } from "../components/frames";
import { ErrorState, Loading } from "../components/states";
import { api, errorText } from "../lib/api";
import { cn } from "../lib/utils";

export interface ChatView {
  brand: string;
  language: Lang;
  messages: { author: "customer" | "bot" | "desk"; text: string; at: string }[];
  chips: string[];
  demo: boolean;
  ui: { header: string; placeholder: string; send: string; demo: string; messages: string };
}
const HTML_LANG: Record<Lang, string> = { en: "en", hinglish: "en", hi: "hi", ta: "ta" };

export function CustomerChat({ token, embedded = false }: { token: string; embedded?: boolean }) {
  const qc = useQueryClient();
  const key = ["chat", token];
  const [sending, setSending] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  // A new message from the bot or the desk (a reminder, a reply) shows up within 5 s; no polling while hidden.
  const q = useQuery({ queryKey: key, queryFn: () => api<ChatView>(`/api/chat/${token}`), refetchInterval: () => (document.hidden || sending ? false : 5_000) });
  React.useEffect(() => {
    if (embedded || !q.data) return;
    document.title = "Dellivery";
    document.documentElement.lang = HTML_LANG[q.data.language];
  }, [embedded, q.data]);
  const send = async (text: string) => {
    setSending(true);
    setErr(null);
    try {
      qc.setQueryData(key, await api<ChatView>(`/api/chat/${token}/messages`, { text }));
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setSending(false);
    }
  };
  if (q.isPending) return <Loading rows={5} label="Loading" />;
  if (q.isError) return <ErrorState error={q.error} />;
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
      </header>
      {v.demo && <p className="bg-note-butter px-4 py-1.5 text-center font-label text-body-sm font-semibold text-amber-text">{v.ui.demo}</p>}
      <Thread messages={v.messages} lang={v.language} className="flex-1" live customer label={v.ui.messages} />
      <div className="flex flex-col gap-3 border-t border-hairline p-3">
        {err && (
          <p role="alert" lang="en" className="text-body-sm text-red">
            {err}
          </p>
        )}
        <Chips chips={v.chips} onPick={send} disabled={sending} lang={v.language} />
        <Composer placeholder={v.ui.placeholder} sendLabel={v.ui.send} onSend={send} disabled={sending} lang={v.language} />
      </div>
    </div>
  );
}
