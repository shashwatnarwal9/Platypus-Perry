// UI §6 top bar: logo, name, the tagline, nav, the mode, "LLM degraded" while the model is down (section 9.2 rule 7),
// the Live dot and the desk's initials. The nav is Home and the mode's own pages (the user's ask, 24 Dec). No Night
// pill (UI §8.1). Below lg the nav takes a second row; on a phone the name and tagline are for screen readers only.
import { TriangleAlert } from "lucide-react";
import { useEffect } from "react";
import { useLiveState } from "../lib/live";
import { MODES, type Mode } from "../lib/mode";
import { Link, lastUrl, usePath, useSearch } from "../lib/router";
import { cn } from "../lib/utils";
import { Logo } from "./frames";

const TAB = "whitespace-nowrap border-b-2 py-1 font-label font-semibold";
// Where each tab was last left: the Queue tab goes back to the conversation that was open under it.
const tabUrl = (to: string) => {
  try {
    return sessionStorage.getItem(`tab:${to}`) ?? lastUrl(to);
  } catch {
    return lastUrl(to);
  }
};

// email: the desk's name, "Desk 3FA2".
export function TopBar({ email, mode, llm }: { email: string; mode: Mode; llm: "ok" | "degraded" }) {
  const path = usePath();
  const search = useSearch().toString(); // a query change re-renders the bar too, so its links carry the latest filters
  const nav = MODES[mode].nav;
  const tab = nav.find((n) => path === n.to || n.also?.some((a) => path.startsWith(a)));
  useEffect(() => {
    try {
      if (tab) sessionStorage.setItem(`tab:${tab.to}`, path + (search && `?${search}`));
    } catch {
      /* storage off: each tab opens its own page */
    }
  }, [tab, path, search]);
  const live = useLiveState();
  return (
    <header className="no-print border-b-2 border-ink bg-canvas">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-8 gap-y-2 px-6 py-3 lg:h-16 lg:flex-nowrap lg:py-0">
        <Link to="/" className="flex items-center gap-3">
          <Logo />
          <span className="flex flex-col leading-none max-sm:sr-only">
            <span className="whitespace-nowrap font-headline text-headline-sm">Dellivery NDR Rescue</span>
            <span className="whitespace-nowrap font-hand text-hand-sm text-red">har parcel ko dusra mauka</span>
          </span>
        </Link>
        <nav aria-label="Console" className="order-last flex w-full flex-wrap items-center gap-x-6 gap-y-1 lg:order-none lg:w-auto lg:flex-nowrap">
          <Link to="/" className={cn(TAB, "border-transparent hover:border-hairline")}>
            Home
          </Link>
          {nav.map((n) => {
            const on = n === tab; // the tab you're on goes to its own page: on a conversation, Queue is the list
            return (
              <Link key={n.to} to={on ? lastUrl(n.to) : tabUrl(n.to)} aria-current={on ? "page" : undefined} className={cn(TAB, on ? "border-ink" : "border-transparent hover:border-hairline")}>
                {n.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-4">
          <Link to="/#modes" title="Change the mode on Home" className="whitespace-nowrap rounded-full border-2 border-ink px-3 py-0.5 font-label text-body-sm font-semibold hover:bg-surface-sunken max-sm:hidden">
            <span className="sr-only">Mode: </span>
            {MODES[mode].label}
          </Link>
          {llm === "degraded" && (
            <span role="status" className="flex items-center gap-1 whitespace-nowrap rounded-sm bg-note-butter px-2 py-0.5 font-label text-label-caps text-amber-text uppercase" title="The model is not answering. The rules read messages meanwhile, and anything unclear gets a question.">
              <TriangleAlert className="size-3.5" strokeWidth={1.75} aria-hidden />
              LLM<span className="max-md:sr-only"> degraded</span>
            </span>
          )}
          <span className="flex items-center gap-1.5 whitespace-nowrap font-label text-body-sm font-semibold" title={live ? "Updates arrive as they happen" : "Refreshing every 15 s"}>
            <span aria-hidden className={cn("size-2 rounded-full", live ? "animate-live bg-green" : "bg-amber")} />
            {live ? "Live" : "Every 15 s"}
          </span>
          <span className="grid size-9 place-items-center rounded-full bg-ink font-label text-body-sm font-bold text-on-ink" title={email} role="img" aria-label={`Working as ${email}`}>
            {email.slice(-2)}
          </span>
        </div>
      </div>
    </header>
  );
}
