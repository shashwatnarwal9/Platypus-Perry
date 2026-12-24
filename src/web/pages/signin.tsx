// Ops sign-in (section 11.5): a work email and the ops password. The console works without it (the user's ask, 24 Dec);
// the password adds Reveal and the eval conversations.
import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { Logo } from "../components/frames";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { api, errorText } from "../lib/api";
import { Link, navigate, useSearch } from "../lib/router";

// Signs in, then goes to `?next=` when it is one of our paths, else to the queue.
function useSignIn({ replace = false } = {}) {
  const qc = useQueryClient();
  const asked = useSearch().get("next");
  const next = asked?.startsWith("/") && !asked.startsWith("//") ? asked : null;
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<{ what: string; text: string } | null>(null); // which step failed, and why
  const run = async (what: string, step: () => Promise<string>) => {
    setBusy(what);
    setError(null);
    try {
      const to = await step();
      qc.clear();
      navigate(next ?? to, { replace });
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
  return { busy, error, ops, back: next ?? "/queue" };
}

export function SignIn() {
  const { busy, error, ops, back } = useSignIn({ replace: true });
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
        <p className="mt-5 border-hairline border-t pt-4 text-body-sm text-muted">
          The console works without signing in. The ops password adds Reveal and the eval conversations.{" "}
          <Link to={back} className="font-semibold text-blue underline underline-offset-4">
            Back to the console
          </Link>
        </p>
      </div>
    </main>
  );
}
