// One conversation (section 12; UI §7): tracker, thread, shipment and actions, timeline with the Why panel. Two
// states: the bot in control, and the desk in control (banner, live composer, Hand back). The desk's actions go
// through the same write path and checks as the bot's.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CalendarDays, FileText, MapPin, Wallet } from "lucide-react";
import * as React from "react";
import { LANG_LABEL, type ConversationView, REASON_LABEL, RTO_REASONS, SOURCE_LABEL, trackerSteps } from "../../core/view";
import type { Me } from "../App";
import { Composer, DeskBanner, Thread } from "../components/chat";
import { ErrorState, Loading } from "../components/states";
import { CategoryTag, LangTag, PhaseTag } from "../components/tags";
import { buildNotes, Timeline } from "../components/timeline";
import { Tracker } from "../components/tracker";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Kbd } from "../components/ui/kbd";
import { Label } from "../components/ui/label";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import { ApiError, api, errorText } from "../lib/api";
import { Link, lastUrl } from "../lib/router";
import { day, rupees } from "../lib/time";

export const useConversation = (id: string) => useQuery({ queryKey: ["conv", id], queryFn: () => api<ConversationView>(`/api/console/conversations/${id}`), enabled: id !== "" });

export function Conversation({ id, me }: { id: string; me: Me }) {
  const q = useConversation(id);
  React.useEffect(() => {
    if (q.data) document.title = `${q.data.customer} · ${q.data.awb}`;
  }, [q.data]);
  if (q.isPending) return <Loading rows={10} label="Loading the conversation" />;
  if (q.isError) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  return <ConversationBody v={q.data} me={me} />;
}

function ConversationBody({ v, me }: { v: ConversationView; me: Me }) {
  const qc = useQueryClient();
  const [notice, setNotice] = React.useState<string | null>(null);
  const [dialog, setDialog] = React.useState<null | DeskDialog>(null);
  const mine = v.control === "human" && v.controlBy === me.email;
  const someoneElse = v.control === "human" && !mine;
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["conv", v.id] }), qc.invalidateQueries({ queryKey: ["queue"] })]);
  const call = async (path: string, body: unknown = {}) => {
    setNotice(null);
    try {
      return await api(`/api/console/conversations/${v.id}/${path}`, body);
    } catch (e) {
      setNotice(errorText(e));
      throw e;
    } finally {
      await refresh();
    }
  };
  const takeOver = () => call("takeover").catch(() => {});
  const handBack = () => call("handback").catch(() => {});
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if ((e.key === "t" || e.key === "T") && !mine && !someoneElse && !["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) && !t.isContentEditable && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        void takeOver();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const steps = trackerSteps(v);
  const notes = buildNotes(v);
  const closed = v.phase === "opted_out" || v.display === "closed";

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-3">
        <Button asChild size="sm">
          <Link to={lastUrl("/queue")}>
            <ArrowLeft aria-hidden />
            Back to queue
          </Link>
        </Button>
        <span className="font-mono text-mono-sm text-muted">{v.awb}</span>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-display text-headline-md">{v.customer}</h1>
        <LangTag lang={v.language} />
        <PhaseTag phase={v.display} />
        <CategoryTag>{v.brand}</CategoryTag>
        {v.source !== "live" && <Badge tone="sunken">{SOURCE_LABEL[v.source]}</Badge>}
        <Button asChild className="ml-auto">
          <Link to={`/c/${v.id}/report`}>
            <FileText aria-hidden />
            Report
          </Link>
        </Button>
      </div>
      <section aria-label="Progress" className="rounded-md border-2 border-ink bg-surface-card px-6 py-5 shadow-hard">
        <Tracker steps={steps} orientation="auto" />
      </section>
      {notice && (
        <p role="status" className="rounded-md border-l-4 border-red bg-note-butter px-4 py-2 text-body-sm">
          {notice}
        </p>
      )}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,0.95fr)]">
        <section aria-label="Chat" className="flex h-[680px] flex-col overflow-hidden rounded-md border-2 border-ink bg-surface-card shadow-hard lg:row-span-2 xl:row-span-1">
          <div className="flex items-center justify-between border-b border-hairline px-4 py-3">
            <h2 className="font-label font-semibold">Chat · {LANG_LABEL[v.language]}</h2>
            {v.control === "bot" ? <Badge tone="mint">Bot in control</Badge> : <Badge tone="butter">Desk in control</Badge>}
          </div>
          {v.control === "human" && <DeskBanner by={v.controlBy ?? "The desk"} mine={mine} onHandBack={handBack} />}
          <Thread messages={v.thread} lang={v.language} className="flex-1" live />
          <div className="border-t border-hairline p-3">
            <Composer
              placeholder={mine ? "Type to the customer" : someoneElse ? `${v.controlBy} is typing here` : closed ? "This conversation is closed" : "The bot is handling this. Take over to type."}
              sendLabel="Send"
              disabled={!mine || closed}
              onSend={(text) => call("messages", { text }).catch(() => {})}
              draftKey={`desk:${v.id}`}
            />
          </div>
        </section>
        <div className="flex flex-col gap-6">
          <Shipment v={v} />
          <div className="flex flex-col gap-3">
            {mine ? (
              <Button variant="secondary" onClick={handBack}>
                Hand back to the bot
              </Button>
            ) : (
              <Button variant="primary" className="justify-between" onClick={takeOver} disabled={someoneElse || closed}>
                {someoneElse ? `${v.controlBy} has it` : "Take over"}
                <Kbd className="bg-on-ink/20 text-on-ink">T</Kbd>
              </Button>
            )}
            <DeskActions v={v} mine={mine} closed={closed} open={setDialog} />
          </div>
        </div>
        <section aria-label="Timeline" className="flex flex-col gap-3 lg:col-start-2 xl:col-start-3 xl:row-start-1 xl:h-[680px]">
          <h2 className="font-hand text-hand-md">Timeline</h2>
          <Timeline notes={notes} className="xl:max-h-none" />
        </section>
      </div>
      <Actions v={v} open={dialog} onClose={() => setDialog(null)} act={(body) => api(`/api/console/conversations/${v.id}/actions`, body).finally(refresh)} />
    </div>
  );
}

function Shipment({ v }: { v: ConversationView }) {
  const [shown, setShown] = React.useState<{ name: string; phone: string; address: string } | null>(null);
  const [err, setErr] = React.useState<React.ReactNode>(null);
  const reveal = async () => {
    try {
      setShown(await api(`/api/console/conversations/${v.id}/reveal`, {}));
    } catch (e) {
      // The console needs no sign-in, but a customer's details do: offer it, and come back here after.
      const signIn = e instanceof ApiError && e.code === "OPS_PASSWORD";
      setErr(
        signIn ? (
          <>
            {e.message}{" "}
            <Link to={`/signin?next=${encodeURIComponent(location.pathname)}`} className="font-semibold text-blue underline underline-offset-4">
              Sign in
            </Link>
          </>
        ) : (
          errorText(e)
        ),
      );
    }
  };
  const rows: [string, React.ReactNode][] = [
    ["AWB", <span key="awb" className="font-mono text-mono-sm">{v.awb}</span>],
    ["Brand", <span key="brand" className="font-semibold">{v.brand}</span>],
    ["Item", v.item],
    ["Payment", v.paymentMode === "COD" ? `COD ${rupees(v.cod)}` : "Prepaid"],
    ["Phone", shown ? shown.phone : <span key="phone" className="font-mono text-mono-sm">{v.phone}</span>],
    ["Address", shown ? shown.address : `${v.address.masked}`],
    ["Attempt", v.attempt],
    ["Reason", REASON_LABEL[v.reason] ?? v.reason],
  ];
  return (
    <section aria-label="Shipment" className="rounded-md border-2 border-ink bg-surface-card p-6 shadow-hard">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-headline text-headline-md">Shipment</h2>
        {!shown && (
          <Button variant="link" size="sm" onClick={reveal} title="Shows the phone and address; the audit log records it">
            Reveal
          </Button>
        )}
      </div>
      {shown && <p className="mb-2 text-body-sm text-muted">Revealed for {shown.name}. This is in the audit log.</p>}
      {err && (
        <p role="alert" className="mb-2 text-body-sm text-red">
          {err}
        </p>
      )}
      <dl className="divide-y divide-hairline">
        {rows.map(([k, val]) => (
          <div key={k} className="flex items-center justify-between gap-4 py-2">
            <dt className="text-body-sm text-muted">{k}</dt>
            <dd className="text-right">{val}</dd>
          </div>
        ))}
        {v.remark && (
          <div className="py-2">
            <dt className="text-body-sm text-muted">Courier remark</dt>
            <dd>{v.remark}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

type DeskDialog = "book" | "address" | "prepaid" | "rto" | "optout";
// Section 13: the brand's allowed actions bind the desk too; the server refuses them anyway (NOT_ALLOWED).
export function DeskActions({ v, mine, closed, open }: { v: ConversationView; mine: boolean; closed: boolean; open: (d: DeskDialog) => void }) {
  const off = (a: keyof ConversationView["actions"]) => (v.actions[a] ? {} : { disabled: true, title: `${v.brand} doesn't allow this. Its settings are on the Brands page.` });
  const can = mine && !closed;
  return (
    <>
      <Button className="justify-start" disabled={!can} onClick={() => open("book")} {...off("reattempt")}>
        <CalendarDays aria-hidden /> Book slot
      </Button>
      <Button className="justify-start" disabled={!can} onClick={() => open("address")} {...off("address")}>
        <MapPin aria-hidden /> Fix address
      </Button>
      <Button className="justify-start" disabled={!can || v.paymentMode !== "COD"} onClick={() => open("prepaid")} {...off("prepaid")}>
        <Wallet aria-hidden /> Switch to prepaid
      </Button>
      <Button variant="danger" className="justify-start" disabled={!can} onClick={() => open("rto")} {...off("rto")}>
        Confirm RTO
      </Button>
      <Button variant="danger" className="justify-start" disabled={!can} onClick={() => open("optout")}>
        Opt out
      </Button>
    </>
  );
}

// The days the TMS takes (today to +3, IST), from the server's clock. The server checks again.
function bookableDays(now: string) {
  return [0, 1, 2, 3].map((n) => {
    const iso = new Date(Date.parse(now) + 330 * 60_000 + n * 86_400_000).toISOString().slice(0, 10);
    return { iso, label: day(`${iso}T06:30:00Z`), sunday: new Date(`${iso}T00:00:00Z`).getUTCDay() === 0 };
  });
}

type Act = (body: Record<string, unknown>) => Promise<unknown>;
function Actions({ v, open, onClose, act }: { v: ConversationView; open: string | null; onClose: () => void; act: Act }) {
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: clear the last dialog's error when another one opens
  React.useEffect(() => {
    setErr(null);
  }, [open]);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const body =
      open === "book"
        ? { action: "book", date: f.date, slot: f.slot }
        : open === "address"
          ? { action: "address", line1: f.line1, landmark: f.landmark?.trim() ? f.landmark.trim() : null, pincode: f.pincode }
          : open === "prepaid"
            ? { action: "prepaid" }
            : open === "rto"
              ? { action: "rto", reason: f.reason }
              : { action: "optout" };
    setBusy(true);
    setErr(null);
    try {
      await act(body);
      onClose();
    } catch (x) {
      setErr(errorText(x));
    } finally {
      setBusy(false);
    }
  };
  const TITLE: Record<string, [string, string, string]> = {
    book: ["Book a slot", "Writes one re-attempt to the TMS, with the same checks as the bot: no Sunday, no slot that's already over.", "Book"],
    address: ["Fix the address", "The pincode is checked with the TMS first. An address fix alone doesn't book a re-attempt.", "Save address"],
    prepaid: ["Switch to prepaid", "Switches the order to prepaid in the TMS and sends its payment link. Nothing here says a payment was received.", "Switch"],
    rto: ["Confirm the return", "Sends the parcel back to the brand. Only after the customer clearly said so.", "Confirm return"],
    optout: ["Opt the customer out", "No more messages to this customer about this parcel. Recorded here first, then in the TMS.", "Opt out"],
  };
  const t = open ? TITLE[open] : null;
  return (
    <Dialog open={open !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {t && (
          <form onSubmit={submit} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>{t[0]}</DialogTitle>
              <DialogDescription>{t[1]}</DialogDescription>
            </DialogHeader>
            {open === "book" && (
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="date">Day</Label>
                  <NativeSelect id="date" name="date" className="w-full">
                    {bookableDays(v.now).map((d) => (
                      <NativeSelectOption key={d.iso} value={d.iso} disabled={d.sunday}>
                        {d.label}
                        {d.sunday ? " (no deliveries)" : ""}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="slot">Slot</Label>
                  <NativeSelect id="slot" name="slot" className="w-full">
                    <NativeSelectOption value="morning">Morning</NativeSelectOption>
                    <NativeSelectOption value="afternoon">Afternoon</NativeSelectOption>
                    <NativeSelectOption value="evening">Evening</NativeSelectOption>
                  </NativeSelect>
                </div>
              </div>
            )}
            {open === "address" && (
              <>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="line1">House and street</Label>
                  <Input id="line1" name="line1" required minLength={5} maxLength={200} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="landmark">Landmark</Label>
                    <Input id="landmark" name="landmark" maxLength={120} />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="pincode">Pincode</Label>
                    <Input id="pincode" name="pincode" required inputMode="numeric" pattern="\d{6}" maxLength={6} />
                  </div>
                </div>
              </>
            )}
            {open === "rto" && (
              // A fixed reason, never typed text: it goes to the TMS (section 8: no PII in reason).
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="reason">Reason sent to the TMS</Label>
                <NativeSelect id="reason" name="reason" className="w-full">
                  {RTO_REASONS.map((r) => (
                    <NativeSelectOption key={r} value={r}>
                      {r}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
            )}
            {err && (
              <p role="alert" className="text-body-sm text-red">
                {err}
              </p>
            )}
            <DialogFooter>
              <Button onClick={onClose}>Cancel</Button>
              <Button type="submit" variant={open === "rto" || open === "optout" ? "danger" : "primary"} disabled={busy}>
                {busy ? "Writing to the TMS" : t[2]}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
