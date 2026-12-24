// The customer's tracking page (UI §7, §10), phone-first. The chat's link chip opens it with the chat's own signed
// token. Every word comes from the templates in the customer's language, and it never shows the address.
import { useQuery } from "@tanstack/react-query";
import { MessageCircle } from "lucide-react";
import { useEffect } from "react";
import type { Lang } from "../../core/lang";
import type { Step } from "../../core/view";
import { Logo } from "../components/frames";
import { Button } from "../components/ui/button";
import { Loading } from "../components/states";
import { Tracker } from "../components/tracker";
import { api } from "../lib/api";
import { Link } from "../lib/router";
import { cn } from "../lib/utils";
import { HomeLink, HTML_LANG, Unavailable } from "./chat";

export interface TrackView {
  brand: string;
  language: Lang;
  item: string;
  amount: number | null; // to pay on delivery; null when prepaid
  demo: boolean;
  steps: Step[];
  ui: { header: string; title: string; change: string; demo: string };
}

// The console's live updates refetch it too (lib/live.ts), on the Customers page.
export const useTrack = (token: string) => useQuery({ queryKey: ["track", token], queryFn: () => api<TrackView>(`/api/track/${token}`), refetchInterval: () => (document.hidden ? false : 30_000) });

export function Track({ token }: { token: string }) {
  const q = useTrack(token);
  useEffect(() => {
    if (!q.data) return;
    document.title = "Dellivery";
    document.documentElement.lang = HTML_LANG[q.data.language];
  }, [q.data]);
  if (q.isPending) return <Loading rows={4} label={null} />;
  if (q.isError) return <Unavailable />;
  const v = q.data;
  const ended = v.steps.some((s) => s.key === "end" && s.state === "done");
  return (
    <div className="mx-auto min-h-dvh max-w-[480px] border-x border-hairline bg-surface-card" lang={HTML_LANG[v.language]}>
      <header className="flex items-center gap-3 border-b border-hairline px-4 pt-4 pb-3">
        <Logo className="size-8" />
        <div className="min-w-0 leading-tight">
          <p lang="en" className="font-label font-semibold">
            Dellivery
          </p>
          <p className="truncate text-body-sm text-muted">{v.ui.header}</p>
        </div>
        <HomeLink />
      </header>
      {v.demo && <p className="bg-note-butter px-4 py-1.5 text-center font-label text-body-sm font-semibold text-amber-text">{v.ui.demo}</p>}
      <main className="flex flex-col gap-6 px-5 py-6">
        <TrackSummary v={v} />
        {!ended && (
          <Button asChild variant="primary" className="self-start">
            <Link to={`/chat/${token}`}>
              <MessageCircle aria-hidden />
              {v.ui.change}
            </Link>
          </Button>
        )}
      </main>
    </div>
  );
}

// The parcel in the customer's words: the tracking page's body, and the Customers page's card (an h2 there).
export function TrackSummary({ v, level = 1, id }: { v: TrackView; level?: 1 | 2; id?: string }) {
  const H = level === 1 ? "h1" : "h2";
  const script = v.language === "hi" || v.language === "ta"; // Noto, never DM Serif (UI §9)
  return (
    <>
      <div>
        <H id={id} className={cn("text-headline-md", script ? "font-semibold" : "font-headline")}>
          {v.ui.title}
        </H>
        <p className="mt-1 text-body-sm text-muted">
          {v.brand} · {v.item}
          {v.amount ? ` · ₹${v.amount.toLocaleString("en-IN")}` : ""}
        </p>
      </div>
      <Tracker steps={v.steps} orientation="vertical" srState={false} />
    </>
  );
}
