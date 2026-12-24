// Try it (section 12; UI §7): pick a reason and a language, create a fresh sandbox NDR, play the customer in a phone
// beside the live timeline. "Skip ahead" fires the reminder; "Lose the TMS response" drops the first answer to a write.
import { useQueryClient } from "@tanstack/react-query";
import { Send } from "lucide-react";
import * as React from "react";
import { LANG_LABEL, REASON_LABEL, trackerSteps } from "../../core/view";
import { CorkBoard, PhoneFrame, PinnedNote } from "../components/frames";
import { Qr } from "../components/qr";
import { Empty, ErrorState, Loading } from "../components/states";
import { buildNotes, Timeline } from "../components/timeline";
import { Tracker } from "../components/tracker";
import { Button } from "../components/ui/button";
import { Label } from "../components/ui/label";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import { Switch } from "../components/ui/switch";
import { api, errorText } from "../lib/api";
import { navigate, useSearch } from "../lib/router";
import { useSessionState } from "../lib/utils";
import { CustomerChat } from "./chat";
import { useConversation } from "./conversation";

export function TryIt() {
  const id = useSearch().get("c");
  const qc = useQueryClient();
  const [reason, setReason] = useSessionState("try:reason", "CUSTOMER_NOT_REACHABLE");
  const [language, setLanguage] = useSessionState("try:language", "hinglish");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [msg, setMsg] = React.useState<string | null>(null);
  React.useEffect(() => {
    document.title = "Try it · Dellivery NDR Rescue";
  }, []);
  const run = async (what: string, f: () => Promise<unknown>) => {
    setBusy(what);
    setMsg(null);
    try {
      await f();
    } catch (e) {
      setMsg(errorText(e));
    } finally {
      setBusy(null);
      if (id) void qc.invalidateQueries({ queryKey: ["conv", id] });
    }
  };
  const create = () =>
    run("create", async () => {
      const r = await api<{ id: string; token: string }>("/api/console/try", { reason, language });
      navigate(`/try?c=${r.id}`);
    });
  return (
    <div className="flex flex-col gap-6">
      <h1 className="sr-only">Try it</h1>
      {id ? <TrackerCard id={id} /> : null}
      <div className="grid items-start gap-6 lg:grid-cols-[300px_380px_minmax(0,1fr)]">
        <div className="flex flex-col gap-6">
          <CorkBoard label="Set up a test">
            <div className="flex flex-col gap-4 rounded-md border-2 border-ink bg-surface-card p-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="reason">Reason</Label>
                <NativeSelect id="reason" value={reason} onChange={(e) => setReason(e.target.value)} className="w-full">
                  {Object.entries(REASON_LABEL).map(([v, l]) => (
                    <NativeSelectOption key={v} value={v}>
                      {l}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="language">Language</Label>
                <NativeSelect id="language" value={language} onChange={(e) => setLanguage(e.target.value)} className="w-full">
                  {Object.entries(LANG_LABEL).map(([v, l]) => (
                    <NativeSelectOption key={v} value={v}>
                      {l}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
              <Button variant="primary" onClick={create} disabled={busy !== null}>
                {busy === "create" ? "Creating the test parcel" : "Create a fresh sandbox NDR"}
              </Button>
              {id && <Controls id={id} busy={busy} run={run} />}
              {msg && (
                <p role="alert" className="text-body-sm text-red">
                  {msg}
                </p>
              )}
            </div>
            {id && <Telegram id={id} />}
          </CorkBoard>
          <PinnedNote>
            <h2 className="font-hand text-hand-md text-mustard">What to try</h2>
            <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-5 text-body-sm">
              <li>Give a new address: the pincode is checked live</li>
              <li>Reply in Hindi or Tamil script</li>
              <li>Say yes, with "Lose the TMS response" on: one booking, not two</li>
              <li>Type STOP: no more messages</li>
            </ul>
          </PinnedNote>
        </div>
        <Phone id={id} />
        <section aria-label="This test, live" className="flex flex-col gap-3 lg:h-[720px]">
          <h2 className="font-hand text-hand-md">This test, live</h2>
          {id ? <LiveTimeline id={id} /> : <Empty title="No test yet">Create a fresh sandbox NDR to start.</Empty>}
        </section>
      </div>
    </div>
  );
}

function Controls({ id, busy, run }: { id: string; busy: string | null; run: (what: string, f: () => Promise<unknown>) => Promise<void> }) {
  const q = useConversation(id);
  const lose = q.data?.simulateLoss ?? false;
  return (
    <>
      <div className="flex items-center justify-between gap-3 border-y border-hairline py-3">
        <div>
          <label htmlFor="lose" className="font-label font-semibold">
            Lose the TMS response
          </label>
          <p className="text-body-sm text-muted">simulated network loss</p>
        </div>
        <Switch id="lose" checked={lose} disabled={busy !== null || !q.data} onCheckedChange={(on) => run("lose", () => api(`/api/console/conversations/${id}/simulate-loss`, { on }))} />
      </div>
      <Button onClick={() => run("skip", () => api(`/api/console/try/${id}/skip`, {}))} disabled={busy !== null || !q.data?.nextActionAt}>
        {busy === "skip" ? "Skipping ahead" : "Skip ahead to the reminder"}
      </Button>
    </>
  );
}

// UI §6: the same test on Telegram. Scanning the QR opens the bot; Start links that chat to this conversation.
function Telegram({ id }: { id: string }) {
  const t = useConversation(id).data?.telegram;
  return t ? <TelegramCard t={t} /> : null;
}
export function TelegramCard({ t }: { t: { link: string; linked: boolean } }) {
  const bot = t.link.replace(/^https:\/\//u, "").split("?")[0] ?? "";
  return (
    <section aria-labelledby="tg-title" className="relative flex flex-col items-center gap-3 rounded-md border-2 border-ink bg-surface-card p-4 pt-7 text-center">
      <span aria-hidden="true" className="absolute top-2.5 left-1/2 size-3 -translate-x-1/2 rounded-full border border-ink bg-red" />
      <h2 id="tg-title" className="flex items-center gap-2 font-label font-semibold">
        <Send className="size-4 text-blue" strokeWidth={1.75} aria-hidden="true" />
        Continue on Telegram
      </h2>
      <a href={t.link} target="_blank" rel="noreferrer" className="rounded-sm border border-hairline p-1">
        <Qr text={t.link} label={`QR code: ${bot}`} className="size-40" />
      </a>
      <a href={t.link} target="_blank" rel="noreferrer" className="font-mono text-body-sm underline underline-offset-2">
        {bot}
      </a>
      <p className="text-body-sm">{t.linked ? "Linked: the customer is on Telegram now. Replies go there too." : "Scan it with a phone, then press Start in Telegram."}</p>
      <p className="text-body-sm text-muted">Demo only. Please don't use real personal details.</p>
    </section>
  );
}

function Phone({ id }: { id: string | null }) {
  const q = useConversation(id ?? "");
  return (
    <PhoneFrame>
      {!id ? (
        <div className="grid h-full place-items-center px-6 text-center text-muted">The customer's chat opens here.</div>
      ) : q.isPending ? (
        <Loading rows={4} />
      ) : q.isError ? (
        <ErrorState error={q.error} />
      ) : (
        <CustomerChat token={q.data.token} embedded />
      )}
    </PhoneFrame>
  );
}

function TrackerCard({ id }: { id: string }) {
  const q = useConversation(id);
  if (!q.data) return null;
  return (
    <section aria-label="Progress" className="rounded-md border-2 border-ink bg-surface-card px-6 py-5 shadow-hard">
      <Tracker steps={trackerSteps(q.data)} orientation="auto" />
    </section>
  );
}

function LiveTimeline({ id }: { id: string }) {
  const q = useConversation(id);
  if (q.isPending) return <Loading rows={5} />;
  if (q.isError) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  return <Timeline notes={buildNotes(q.data)} className="lg:max-h-none" />;
}
