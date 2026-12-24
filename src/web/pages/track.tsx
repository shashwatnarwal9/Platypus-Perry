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

export function Track({ token }: { token: string }) {
  const q = useQuery({ queryKey: ["track", token], queryFn: () => api<TrackView>(`/api/track/${token}`), refetchInterval: () => (document.hidden ? false : 30_000) });
  useEffect(() => {
    if (!q.data) return;
    document.title = "Dellivery";
    document.documentElement.lang = HTML_LANG[q.data.language];
  }, [q.data]);
  if (q.isPending) return <Loading rows={4} label={null} />;
  if (q.isError) return <Unavailable />;
  const v = q.data;
  const script = v.language === "hi" || v.language === "ta"; // Noto, never DM Serif (UI §9)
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
        <div>
          <h1 className={cn("text-headline-md", script ? "font-semibold" : "font-headline")}>{v.ui.title}</h1>
          <p className="mt-1 text-body-sm text-muted">
            {v.brand} · {v.item}
            {v.amount ? ` · ₹${v.amount.toLocaleString("en-IN")}` : ""}
          </p>
        </div>
        <Tracker steps={v.steps} orientation="vertical" srState={false} />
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
