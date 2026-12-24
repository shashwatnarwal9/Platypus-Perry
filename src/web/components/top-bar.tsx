// UI §6 top bar: logo, name, the tagline, nav, "LLM degraded" while the model is down (section 9.2 rule 7), the Live
// dot, initials, and the ops sign-in or sign-out. No Night pill (UI §8.1). Below lg the nav takes a second row; on a
// phone the name and tagline are for screen readers only.
import { useQueryClient } from "@tanstack/react-query";
import { LogIn, LogOut, TriangleAlert } from "lucide-react";
import { useEffect } from "react";
import { api } from "../lib/api";
import { useLiveState } from "../lib/live";
import { Link, lastUrl, navigate, usePath, useSearch } from "../lib/router";
import { cn } from "../lib/utils";
import { Logo } from "./frames";

const NAV = [
  { to: "/queue", label: "Queue", also: ["/c/"] },
  { to: "/live", label: "Live tracking", also: [] },
  { to: "/metrics", label: "Metrics", also: [] },
  { to: "/brands", label: "Brands", also: [] },
  { to: "/try", label: "Try it", also: [] },
];
// Where each tab was last left: the Queue tab goes back to the conversation that was open under it.
const tabUrl = (to: string) => {
  try {
    return sessionStorage.getItem(`tab:${to}`) ?? lastUrl(to);
  } catch {
    return lastUrl(to);
  }
};

// open: never signed in, so a desk of its own ("Desk 3FA2"), and the ops password is one click away.
export function TopBar({ email, open, llm }: { email: string; open: boolean; llm: "ok" | "degraded" }) {
  const path = usePath();
  const search = useSearch().toString(); // a query change re-renders the bar too, so its links carry the latest filters
  const tab = NAV.find((n) => path === n.to || n.also.some((a) => path.startsWith(a)));
  useEffect(() => {
    try {
      if (tab) sessionStorage.setItem(`tab:${tab.to}`, path + (search && `?${search}`));
    } catch {
      /* storage off: each tab opens its own page */
    }
  }, [tab, path, search]);
  const live = useLiveState();
  const qc = useQueryClient();
  const initials = open ? email.slice(-2) : email.slice(0, 2).toUpperCase();
  const signOut = async () => {
    await api("/api/auth/signout", {}).catch(() => {});
    qc.clear();
    try {
      sessionStorage.clear(); // drafts and filters stay with the person who typed them
    } catch {
      /* storage off: nothing was kept */
    }
    navigate("/queue"); // the console needs no sign-in: back to work as a desk
  };
  return (
    <header className="no-print border-b-2 border-ink bg-canvas">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-8 gap-y-2 px-6 py-3 lg:h-16 lg:flex-nowrap lg:py-0">
        <Link to={lastUrl("/queue")} className="flex items-center gap-3">
          <Logo />
          <span className="flex flex-col leading-none max-sm:sr-only">
            <span className="whitespace-nowrap font-headline text-headline-sm">Dellivery NDR Rescue</span>
            <span className="whitespace-nowrap font-hand text-hand-sm text-red">har parcel ko dusra mauka</span>
          </span>
        </Link>
        <nav aria-label="Console" className="order-last flex w-full flex-wrap items-center gap-x-6 gap-y-1 lg:order-none lg:w-auto lg:flex-nowrap">
          {NAV.map((n) => {
            const on = n === tab; // the tab you're on goes to its own page: on a conversation, Queue is the list
            return (
              <Link key={n.to} to={on ? lastUrl(n.to) : tabUrl(n.to)} aria-current={on ? "page" : undefined} className={cn("whitespace-nowrap border-b-2 py-1 font-label font-semibold", on ? "border-ink" : "border-transparent hover:border-hairline")}>
                {n.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-4">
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
          <span className="grid size-9 place-items-center rounded-full bg-ink font-label text-body-sm font-bold text-on-ink" title={email} role="img" aria-label={open ? `Working as ${email}` : `Signed in as ${email}`}>
            {initials}
          </span>
          {open ? (
            <Link to={`/signin?next=${encodeURIComponent(path + (search && `?${search}`))}`} className="grid size-9 place-items-center rounded-md hover:bg-surface-sunken" aria-label="Sign in with the ops password" title="Sign in with the ops password: adds Reveal and the eval conversations">
              <LogIn className="size-4" strokeWidth={1.75} aria-hidden />
            </Link>
          ) : (
            <button type="button" onClick={signOut} className="grid size-9 cursor-pointer place-items-center rounded-md hover:bg-surface-sunken" aria-label="Sign out" title="Sign out">
              <LogOut className="size-4" strokeWidth={1.75} aria-hidden />
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
