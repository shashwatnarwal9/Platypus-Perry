// Routes (UI §7). Home, the customer chat, the tracking page and sign-in stand alone; the console needs no sign-in
// (the server makes a desk session on the first call) and shares the top bar and the live feed. Metrics (Recharts),
// Brands (the templates) and /ui load on demand to keep the first load small (UI §11).
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { ErrorState, Loading } from "./components/states";
import { TopBar } from "./components/top-bar";
import { api } from "./lib/api";
import { useLiveUpdates } from "./lib/live";
import { match, usePath } from "./lib/router";
import { CustomerChat } from "./pages/chat";
import { Conversation } from "./pages/conversation";
import { Home } from "./pages/home";
import { Live } from "./pages/live";
import { Queue } from "./pages/queue";
import { Report } from "./pages/report";
import { SignIn } from "./pages/signin";
import { Track } from "./pages/track";
import { TryIt } from "./pages/try";

const Metrics = lazy(() => import("./pages/metrics"));
const Brands = lazy(() => import("./pages/brands"));
const UiPreview = lazy(() => import("./pages/ui"));
export interface Me {
  email: string; // the work email, or "Desk 3FA2" with no sign-in
  open: boolean; // no sign-in: Reveal and the eval conversations need the ops password
  llm: "ok" | "degraded"; // section 9.2 rule 7
}

export function App() {
  const path = usePath();
  const chat = match("/chat/:token", path);
  if (chat) return <CustomerChat token={chat.token as string} />;
  const tracking = match("/track/:token", path);
  if (tracking) return <Track token={tracking.token as string} />;
  if (path === "/signin") return <SignIn />;
  if (path === "/") return <Home />;
  return <Console path={path} />;
}

function Console({ path }: { path: string }) {
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/api/console/me"), staleTime: 60_000, refetchInterval: 30_000 });
  const qc = useQueryClient();
  useLiveUpdates(qc, Boolean(me.data));
  if (me.isPending) return <Loading rows={6} label="Opening the console" />;
  if (me.isError) return <ErrorState error={me.error} retry={() => me.refetch()} />;
  const report = match("/c/:id/report", path);
  if (report) return <Report id={report.id as string} me={me.data} />;
  const conv = match("/c/:id", path);
  return (
    <div className="min-h-screen">
      <TopBar email={me.data.email} open={me.data.open} llm={me.data.llm} />
      <main className="mx-auto max-w-[1440px] px-6 pt-6 pb-12">
        <Suspense fallback={<Loading rows={6} />}>
          {conv ? (
            <Conversation id={conv.id as string} me={me.data} />
          ) : path === "/queue" ? (
            <Queue open={me.data.open} />
          ) : path === "/live" ? (
            <Live />
          ) : path === "/metrics" ? (
            <Metrics open={me.data.open} />
          ) : path === "/brands" ? (
            <Brands />
          ) : path === "/try" ? (
            <TryIt />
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
    </div>
  );
}
