// Routes (UI §7). Home, the customer chat and the tracking page stand alone; the console needs no sign-in (the server
// makes a desk session on the first call) and shares the top bar and the live feed. Each console page belongs to a
// mode picked on Home (lib/mode.ts); another mode's page offers the switch. Metrics (Recharts), Brands (the templates),
// Ring Rescue and /ui load on demand to keep the first load small (UI §11).
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect } from "react";
import { ErrorState, Loading } from "./components/states";
import { TopBar } from "./components/top-bar";
import { Button } from "./components/ui/button";
import { api } from "./lib/api";
import { useLiveUpdates } from "./lib/live";
import { MODES, type Mode, modesFor, setMode, startOf, useMode } from "./lib/mode";
import { Link, match, usePath } from "./lib/router";
import { CustomerChat } from "./pages/chat";
import { Conversation } from "./pages/conversation";
import { Customers } from "./pages/customers";
import { Home } from "./pages/home";
import { Live } from "./pages/live";
import { Queue } from "./pages/queue";
import { Report } from "./pages/report";
import { Track } from "./pages/track";

const Metrics = lazy(() => import("./pages/metrics"));
const Brands = lazy(() => import("./pages/brands"));
const RingRescue = lazy(() => import("./pages/ring-rescue"));
const UiPreview = lazy(() => import("./pages/ui"));
export interface Me {
  email: string; // the desk's name: "Desk 3FA2"
  llm: "ok" | "degraded"; // section 9.2 rule 7
}

export function App() {
  const path = usePath();
  const chat = match("/chat/:token", path);
  if (chat) return <CustomerChat token={chat.token as string} />;
  const tracking = match("/track/:token", path);
  if (tracking) return <Track token={tracking.token as string} />;
  if (path === "/") return <Home />;
  return <Console path={path} />;
}

function Console({ path }: { path: string }) {
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/api/console/me"), staleTime: 60_000, refetchInterval: 30_000 });
  const qc = useQueryClient();
  useLiveUpdates(qc, Boolean(me.data));
  const allowed = modesFor(path);
  const picked = useMode();
  const mode = picked ?? (allowed[0] as Mode); // no mode yet: a page opened by its address takes its own
  useEffect(() => {
    if (!picked) setMode(mode);
  }, [picked, mode]);
  if (me.isPending) return <Loading rows={6} label="Opening the console" />;
  if (me.isError) return <ErrorState error={me.error} retry={() => me.refetch()} />;
  const report = match("/c/:id/report", path);
  const conv = match("/c/:id", path);
  const mine = allowed.includes(mode);
  return (
    <div className="min-h-screen">
      <TopBar email={me.data.email} mode={mode} llm={me.data.llm} />
      {report && mine ? (
        <Report id={report.id as string} mode={mode} />
      ) : (
        <main className="mx-auto max-w-[1440px] px-6 pt-6 pb-12">
          <Suspense fallback={<Loading rows={6} />}>
            {!mine ? (
              <OtherMode mode={mode} want={allowed[0] as Mode} />
            ) : conv ? (
              <Conversation id={conv.id as string} me={me.data} />
            ) : path === "/customers" ? (
              <Customers />
            ) : path === "/queue" ? (
              <Queue />
            ) : path === "/calls" ? (
              <RingRescue />
            ) : path === "/live" ? (
              <Live />
            ) : path === "/metrics" ? (
              <Metrics />
            ) : path === "/brands" ? (
              <Brands />
            ) : path === "/ui" ? (
              <UiPreview />
            ) : (
              <div className="py-20 text-center">
                <h1 className="font-display text-display-lg">Not here</h1>
                <p className="text-muted">That page doesn't exist.</p>
              </div>
            )}
          </Suspense>
        </main>
      )}
    </div>
  );
}

// A page of another mode, opened by its address: whose it is, the switch, and the way back.
function OtherMode({ mode, want }: { mode: Mode; want: Mode }) {
  const back = startOf(mode);
  useEffect(() => {
    document.title = `${MODES[want].label} · Dellivery NDR Rescue`;
  }, [want]);
  return (
    <div className="mx-auto flex max-w-[560px] flex-col items-center gap-4 py-16 text-center">
      <h1 className="font-display text-display-lg">This page is for {want === "customer" ? "customers" : `the ${MODES[want].label}`}</h1>
      <p className="text-muted">You're working as {mode === "customer" ? "a customer" : `the ${MODES[mode].label}`}, and each mode sees only its own pages.</p>
      <div className="flex flex-wrap justify-center gap-3">
        <Button variant="primary" onClick={() => setMode(want)}>
          Switch to {MODES[want].label}
        </Button>
        <Button asChild>
          <Link to={back}>{mode === "customer" ? "Back to Customers" : `Back to ${MODES[mode].label}`}</Link>
        </Button>
      </div>
    </div>
  );
}
