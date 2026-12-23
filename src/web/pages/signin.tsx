// Sign-in (section 11.5): the desk's email and password, or one-click Demo access limited to sandbox data.
import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { Logo } from "../components/frames";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { api, errorText } from "../lib/api";
import { navigate, useSearch } from "../lib/router";

// Signs in, then goes to `?next=` when it is one of our paths, else where the step says. Home uses it too.
export function useSignIn({ replace = false } = {}) {
  const qc = useQueryClient();
  const next = useSearch().get("next");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<{ what: string; text: string } | null>(null); // which step failed, and why
  const run = async (what: string, step: () => Promise<string>) => {
    setBusy(what);
    setError(null);
    try {
      const to = await step();
      qc.clear();
      navigate(next?.startsWith("/") && !next.startsWith("//") ? next : to, { replace });
    } catch (e) {
      setError({ what, text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };
  const ops = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void run("ops", async () => {
      await api("/api/auth/signin", { email: String(f.get("email") ?? ""), password: String(f.get("password") ?? "") });
      return "/queue";
    });
  };
  // Demo access, then Try it, or wherever `then` leads (Home's customer chat makes a test parcel first).
  const demo = (what = "demo", then: () => Promise<string> = async () => "/try") =>
    void run(what, async () => {
      await api("/api/auth/demo", {});
      return then();
    });
  return { busy, error, ops, demo };
}

export function SignIn() {
  const { busy, error, ops, demo } = useSignIn({ replace: true });
  React.useEffect(() => {
    document.title = "Sign in · Dellivery NDR Rescue";
  }, []);
  return (
    <main className="grid min-h-screen place-items-center px-4 py-10">
      <div className="w-full max-w-[400px] rounded-md border-2 border-ink bg-surface-card p-8 shadow-hard-lg">
        <div className="mb-6 flex items-center gap-3">
          <Logo />
          <div className="leading-none">
            <h1 className="font-headline text-headline-sm">Dellivery NDR Rescue</h1>
            <p className="font-hand text-hand-sm text-red">har parcel ko dusra mauka</p>
          </div>
        </div>
        <form onSubmit={ops} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="email">Work email</Label>
            <Input id="email" name="email" type="email" autoComplete="username" required />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="password">Password</Label>
            <Input id="password" name="password" type="password" autoComplete="current-password" required />
          </div>
          {error && (
            <p role="alert" className="text-body-sm text-red">
              {error.text}
            </p>
          )}
          <Button type="submit" variant="primary" disabled={busy !== null}>
            {busy === "ops" ? "Signing in" : "Sign in"}
          </Button>
        </form>
        <div className="my-5 flex items-center gap-3 text-body-sm text-muted">
          <span className="h-px flex-1 bg-hairline" />
          or
          <span className="h-px flex-1 bg-hairline" />
        </div>
        <Button className="w-full" onClick={() => demo()} disabled={busy !== null}>
          {busy === "demo" ? "Opening the demo" : "Demo access"}
        </Button>
        <p className="mt-2 text-center text-body-sm text-muted">Sandbox data only: test parcels, no real customers.</p>
      </div>
    </main>
  );
}
