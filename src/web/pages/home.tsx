// Home: public, no sign-in. Fixed text, three example notes, the three ways in (customer, desk team, ops
// head), and the pilot's figures from /api/home: numbers only, never a name, phone, address,
// AWB or message. Left out for time: the pilot polaroids, the weather card and the rider row.
import { useQuery } from "@tanstack/react-query";
import { Clock, Hand, Headphones, type LucideIcon, MapPin, Play, Undo2, Wallet } from "lucide-react";
import * as React from "react";
import type { HomeView } from "../../core/view";
import { CorkBoard, Logo, PinnedNote } from "../components/frames";
import { ErrorState, Loading } from "../components/states";
import { Button } from "../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../components/ui/dialog";
import { api } from "../lib/api";
import { MODES, type Mode, setMode, startOf, useMode } from "../lib/mode";
import { entryPath, Link, lastUrl } from "../lib/router";
import { cn } from "../lib/utils";

const REPO = "https://github.com/shashwatnarwal9/platypus-perry";
const WALKTHROUGH = "https://youtu.be/V6dU0IYLNZE";
const OFFERED = "walkthrough-offered";
let offered = false; // once a page load, also with storage off
// What customers can choose, in the status colours where they mean the same (red needs a person, purple returned).
const CHOICES: { key: keyof HomeView["today"]; label: string; icon: LucideIcon; strip: string; ink: string }[] = [
  { key: "newTime", label: "New time", icon: Clock, strip: "bg-amber", ink: "text-amber-text" },
  { key: "newAddress", label: "New address", icon: MapPin, strip: "bg-blue", ink: "text-blue" },
  { key: "payOnline", label: "Pay online", icon: Wallet, strip: "bg-green", ink: "text-green" },
  { key: "sendBack", label: "Send it back", icon: Undo2, strip: "bg-purple", ink: "text-purple" },
  { key: "person", label: "Talk to a person", icon: Headphones, strip: "bg-red", ink: "text-red" },
  { key: "stop", label: "Stop messages", icon: Hand, strip: "bg-teal", ink: "text-teal-text" },
];
const TRAVELS: [string, string][] = [
  ["Failed attempt", "The courier marks it. We pick it up from the TMS within a minute."],
  ["Chat", "The customer gets a message in their language and answers in their own words."],
  ["Confirmed", "We read it back. Nothing is written until they say yes."],
  ["Rebooked", "Written to the TMS exactly once, so the courier never gets it twice."],
];
const STEPS = ["Pick a reason", "Pick a language", "Make a test parcel", "Reply as the customer"];
const navLink = "whitespace-nowrap border-b-2 border-transparent py-1 font-label font-semibold hover:border-hairline";

export function Home() {
  const home = useQuery({ queryKey: ["home"], queryFn: () => api<HomeView>("/api/home"), refetchInterval: 30_000 });
  const mode = useMode();
  const start = mode && startOf(mode);
  React.useEffect(() => {
    document.title = "Dellivery NDR Rescue";
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView(); // the top bar's mode link
  }, []);
  // The walkthrough pops up once: on a first visit that starts on Home. Never on the way back from another page or
  // after a mode switch (the router changes pages without a page load), and never on a later visit.
  const [offer, setOffer] = React.useState(false);
  const watch = React.useRef<HTMLAnchorElement>(null);
  React.useEffect(() => {
    if (offered || entryPath !== "/") return;
    offered = true;
    try {
      if (localStorage.getItem(OFFERED)) return;
      localStorage.setItem(OFFERED, "1");
    } catch {
      /* storage off: once a page load */
    }
    setOffer(true);
  }, []);
  return (
    <div className="min-h-screen">
      <header className="border-b-2 border-ink">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center gap-x-8 gap-y-2 px-6 py-3 lg:h-16 lg:flex-nowrap lg:py-0">
          <Link to="/" className="flex items-center gap-3">
            <Logo />
            <span className="flex flex-col leading-none max-sm:sr-only">
              <span className="whitespace-nowrap font-headline text-headline-sm">Dellivery NDR Rescue</span>
              <span className="whitespace-nowrap font-hand text-hand-sm text-red">har parcel ko dusra mauka</span>
            </span>
          </Link>
          <nav aria-label="Site" className="order-last flex w-full flex-wrap items-center gap-x-6 gap-y-1 lg:order-none lg:w-auto lg:flex-nowrap">
            <Link to="/" aria-current="page" className={cn(navLink, "border-ink hover:border-ink")}>
              Home
            </Link>
            <a href="#how" className={navLink}>
              How it works
            </a>
          </nav>
          <Button asChild variant="primary" className="ml-auto">
            {mode && start ? <Link to={start}>Continue as {MODES[mode].label}</Link> : <a href="#modes">Choose a mode</a>}
          </Button>
        </div>
      </header>

      <main className="mx-auto flex max-w-[1120px] flex-col gap-16 px-6 pt-12 pb-16">
        <section className="grid items-center gap-10 lg:grid-cols-[minmax(0,1fr)_420px]">
          <div className="flex flex-col items-start gap-5">
            <p className="font-hand text-hand-md text-red">sandbox pilot · Dec 2026</p>
            <h1 className="font-display text-display-lg sm:text-display-xl">
              Every failed delivery gets a <Underlined>second chance</Underlined>.
            </h1>
            <p className="max-w-[560px] text-body-lg text-muted">
              When a courier can't deliver, we message the customer in their language, fix the problem with them and rebook the courier, exactly once.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Button asChild variant="primary">
                <a href="#modes">Choose how you work</a>
              </Button>
              <Button asChild variant="secondary">
                <a href={WALKTHROUGH} target="_blank" rel="noopener noreferrer">
                  <PlayBadge />
                  See walkthrough
                  <span className="sr-only"> (YouTube, opens in a new tab)</span>
                </a>
              </Button>
            </div>
          </div>
          <CorkBoard label="Examples">
            <PinnedNote className="-rotate-1 sm:mr-10">
              <NoteTag icon={Clock} className="text-amber-text">
                New time
              </NoteTag>
              <p lang="hi" className="mt-2 text-body-lg">
                कल शाम को भेज दीजिए
              </p>
              <p className="text-body-sm text-muted">Hindi · booked for tomorrow evening</p>
            </PinnedNote>
            <PinnedNote tone="sky" className="rotate-1 sm:ml-10">
              <NoteTag icon={MapPin} className="text-blue">
                New address
              </NoteTag>
              <p className="mt-1 font-hand text-hand-md">Ghar badal gaya, naya address bhejta hoon</p>
              <p className="text-body-sm text-muted">Hinglish · address fixed</p>
            </PinnedNote>
            <PinnedNote tone="mint" className="-rotate-1 sm:mr-6">
              <NoteTag icon={Wallet} className="text-green">
                Pay online
              </NoteTag>
              <p className="mt-1 font-hand text-hand-md">Can I pay by UPI instead?</p>
              <p className="text-body-sm text-muted">English · switched to prepaid</p>
            </PinnedNote>
          </CorkBoard>
        </section>

        <section id="modes" aria-labelledby="modes-h" className="flex scroll-mt-6 flex-col gap-6">
          <div>
            <h2 id="modes-h" className="font-display text-display-lg">
              Choose how you work
            </h2>
            <p className="text-muted">Each way in shows only its own pages. Home is the first tab on every page, to switch.</p>
          </div>
          <ul className="grid gap-6 md:grid-cols-3">
            <RoleCard no={1} title="Customers" strip="bg-red" current={mode === "customer"}>
              <p>Be any customer in the queue: reply in their words, on the web or on Telegram, and follow the parcel to the door.</p>
              <Enter mode="customer" to={lastUrl("/customers")}>
                Start as a customer
              </Enter>
            </RoleCard>
            <RoleCard no={2} title="Desk team" strip="bg-green" current={mode === "desk"}>
              <p>Every conversation on one screen. Take over in one click.</p>
              <Enter mode="desk" to={lastUrl("/queue")}>
                Start as the desk team
              </Enter>
            </RoleCard>
            <RoleCard no={3} title="Ops head" strip="bg-ink" current={mode === "ops"}>
              <p>Rescue rate, cost per rescue and a report for every shipment.</p>
              <Enter mode="ops" to={lastUrl("/metrics")}>
                Start as the ops head
              </Enter>
            </RoleCard>
          </ul>
        </section>

        <section aria-labelledby="live-h" className="rounded-md border-2 border-ink bg-surface-card p-6 shadow-hard">
          <h2 id="live-h" className="flex items-center gap-2 font-label text-label-caps uppercase">
            <span aria-hidden className="size-2.5 animate-live rounded-full border-2 border-live-ring" />
            Live · this pilot
          </h2>
          {home.isPending ? (
            <Loading rows={2} />
          ) : home.isError ? (
            <ErrorState error={home.error} retry={() => home.refetch()} />
          ) : (
            <div className="mt-4 flex flex-col gap-6 md:flex-row md:items-center md:gap-10">
              <div>
                <Odometer value={home.data.rescued} />
                <p className="mt-2 font-hand text-hand-md text-mustard">parcels rescued</p>
              </div>
              <dl className="grid grid-cols-2 gap-x-10 gap-y-4 border-hairline max-md:border-t max-md:pt-5 md:border-l md:pl-10">
                <Figure n={home.data.contacted} label="customers contacted" />
                <Figure n={home.data.waiting} label="waiting for a reply" />
                <Figure n={home.data.desk} label="with the desk now" />
                <Figure n={home.data.doubles} label="double bookings" bad={home.data.doubles > 0} />
              </dl>
            </div>
          )}
        </section>

        <section aria-labelledby="try-h" className="rounded-md border-2 border-ink bg-surface-card p-6 shadow-hard-lg">
          <h2 id="try-h" className="font-headline text-headline-md">
            Test it in four small steps
          </h2>
          <p className="mt-1 max-w-[560px] text-muted">Pick a reason, pick a language, make a test parcel, then reply as the customer. Write the way people really write.</p>
          <p className="font-hand text-hand-sm text-mustard">Tip: "parso subah" is enough</p>
          <ol className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((t, i) => (
              <li key={t} className="flex items-center gap-3 font-label font-semibold">
                <Num n={i + 1} small />
                {t}
              </li>
            ))}
          </ol>
          <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border-2 border-ink border-dashed p-6">
            <Button asChild variant="primary">
              <Link to={lastUrl("/customers")} onClick={() => setMode("customer")}>
                Make a test parcel
              </Link>
            </Button>
            <p className="text-body-sm text-muted">It opens the Customers page: the customer's chat, their tracking and the Telegram link.</p>
          </div>
        </section>

        <section aria-labelledby="choose-h" className="flex flex-col items-center gap-1">
          <h2 id="choose-h" className="text-center font-display text-display-lg">
            What customers can choose
          </h2>
          <p className="text-center text-muted">Each tag counts the customers who chose it today.</p>
          <ul className="mt-8 grid w-full grid-cols-2 gap-x-4 gap-y-8 sm:gap-x-6 lg:grid-cols-3">
            {CHOICES.map((c) => (
              <li key={c.key} className="relative rounded-md border-2 border-ink bg-surface-card px-4 pt-6 pb-4 text-center shadow-hard">
                <span aria-hidden className={cn("absolute inset-x-0 top-0 h-1.5 rounded-t-[3px]", c.strip)} />
                <span aria-hidden className="absolute -top-3 left-1/2 h-5 w-3 -translate-x-1/2 rounded-sm border-2 border-ink bg-surface-card" />
                <c.icon aria-hidden className={cn("mx-auto size-5", c.ink)} strokeWidth={1.75} />
                <p className="mt-1 font-label font-semibold">{c.label}</p>
                <p className="mt-1">
                  <span className="font-number text-number-md">{home.data?.today[c.key] ?? "–"}</span> <span className="text-body-sm text-muted">today</span>
                </p>
              </li>
            ))}
          </ul>
        </section>

        <section id="how" aria-labelledby="how-h" className="scroll-mt-6">
          <h2 id="how-h" className="text-center font-display text-display-lg">
            How a failed delivery travels
          </h2>
          <ol className="mt-8 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
            {TRAVELS.map(([t, d], i) => (
              <li key={t} className="flex flex-col items-center gap-2 text-center">
                <Num n={i + 1} />
                <h3 className="font-headline text-headline-sm">{t}</h3>
                <p className="max-w-[240px] text-body-sm text-muted">{d}</p>
              </li>
            ))}
          </ol>
        </section>

      </main>

      <footer className="mx-auto max-w-[1120px] px-6 pb-10">
        <div className="flex flex-wrap items-end justify-between gap-4 border-ink border-t-2 pt-6">
          <div>
            <p className="font-hand text-hand-md">Dellivery NDR Rescue · built for the India AI Open</p>
          </div>
          <nav aria-label="About" className="flex gap-6 text-body-sm font-semibold">
            <a className="text-blue underline underline-offset-4" href={REPO}>
              How it's built
            </a>
            <a className="text-blue underline underline-offset-4" href="/api/health">
              Status
            </a>
          </nav>
        </div>
      </footer>

      <Dialog open={offer} onOpenChange={setOffer}>
        <DialogContent
          onOpenAutoFocus={(e) => {
            e.preventDefault(); // focus the video, not Not now, so Enter plays it
            watch.current?.focus();
          }}
        >
          <DialogHeader>
            <p className="font-hand text-hand-sm text-red">new here?</p>
            <DialogTitle>See the walkthrough</DialogTitle>
            <DialogDescription>Six and a half minutes on YouTube: what the app does, before you try it.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="max-sm:flex-col-reverse">
            <DialogClose asChild>
              <Button variant="ghost">Not now</Button>
            </DialogClose>
            <Button asChild variant="primary">
              <a ref={watch} href={WALKTHROUGH} target="_blank" rel="noopener noreferrer" onClick={() => setOffer(false)}>
                <PlayBadge />
                See walkthrough
                <span className="sr-only"> (YouTube, opens in a new tab)</span>
              </a>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const PlayBadge = () => (
  <span aria-hidden className="grid size-6 place-items-center rounded-full bg-red text-on-ink">
    <Play className="size-3 fill-current" />
  </span>
);

// The hand-drawn underline: an inline SVG path.
const Underlined = ({ children }: { children: React.ReactNode }) => (
  <span className="relative inline-block whitespace-nowrap">
    {children}
    <svg aria-hidden viewBox="0 0 300 14" preserveAspectRatio="none" className="absolute -bottom-1 left-0 h-3 w-full text-red">
      <path d="M3 9 C 70 3, 140 12, 200 6 S 280 5, 297 8" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  </span>
);

const NoteTag = ({ icon: Icon, className, children }: { icon: LucideIcon; className: string; children: string }) => (
  <p className={cn("flex items-center gap-1.5 font-label text-label-caps uppercase", className)}>
    <Icon aria-hidden className="size-3.5" strokeWidth={1.75} />
    {children}
  </p>
);

// The odometer: one window per digit over a 0 to 9 strip. A digit rolls only when the value changes, and the
// reduced-motion rule stops the roll. Screen readers get the number.
function Odometer({ value }: { value: number }) {
  // Keyed by place value, so a number that grows a digit keeps its windows (and their rolls) in place.
  const digits = [...String(value).padStart(4, "0")].map((d, i, all) => ({ d: Number(d), place: all.length - i }));
  return (
    <span className="flex gap-1.5">
      <span className="sr-only">{value}</span>
      {digits.map(({ d, place }) => (
        <span key={place} aria-hidden className="h-20 w-14 overflow-hidden rounded-md border-2 border-ink bg-surface-sunken sm:h-[104px] sm:w-[72px]">
          <span className="flex flex-col transition-transform duration-700 ease-out" style={{ transform: `translateY(-${d * 10}%)` }}>
            {"0123456789".split("").map((x) => (
              <span key={x} className="grid h-20 place-items-center font-number text-[64px] text-odometer leading-none sm:h-[104px] sm:text-number-xl">
                {x}
              </span>
            ))}
          </span>
        </span>
      ))}
    </span>
  );
}

const Figure = ({ n, label, bad = false }: { n: number; label: string; bad?: boolean }) => (
  <div className="flex flex-col">
    <dt className="order-last text-body-sm text-muted">{label}</dt>
    <dd className={cn("font-number text-number-lg", bad && "text-red")}>{n}</dd>
  </div>
);

const Num = ({ n, small = false }: { n: number; small?: boolean }) => (
  <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-full border-2 border-ink bg-surface-card font-number", small ? "size-8 text-body-md" : "size-12 text-headline-sm")}>
    {n}
  </span>
);

function RoleCard({ no, title, strip, current, children }: { no: number; title: string; strip: string; current: boolean; children: React.ReactNode }) {
  return (
    <li className="relative flex flex-col gap-2 rounded-md border-2 border-ink bg-surface-card p-6 pt-7 text-muted shadow-hard">
      <span aria-hidden className={cn("absolute inset-x-0 top-0 h-1.5 rounded-t-[3px]", strip)} />
      <p className="font-hand text-hand-sm text-mustard">
        No. {no}
        {current && " · your mode now"}
      </p>
      <h3 className="font-headline text-headline-md text-ink">{title}</h3>
      {children}
    </li>
  );
}

// Into a console mode: the mode is set as the link is followed.
const Enter = ({ mode, to, children }: { mode: Mode; to: string; children: string }) => (
  <Button asChild variant="link" className="self-start px-0">
    <Link to={to} onClick={() => setMode(mode)}>
      {children} <span aria-hidden>→</span>
    </Link>
  </Button>
);
