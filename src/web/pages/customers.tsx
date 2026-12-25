// The Customers page: customer mode picks anyone the bot has written to and replies as them.
// It is that customer's own web chat, through the same engine as the bot's link, so the desk and the ops head see
// each message as it lands (the timeline, the queue, live tracking). Beside it are the customer's tracking page and
// the Telegram start link, to go on there instead. A test parcel, any reason and language, for when nobody suits (it
// replaced the Try it page). Known limit: anyone can act as any customer here, like every mode; the queue only lists the
// live tenant's, the test parcels and the simulated ones, never eval.
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search, Send } from "lucide-react";
import * as React from "react";
import { LANG_LABEL, type QueueRow, REASON_LABEL, SOURCE_LABEL } from "../../core/view";
import { PhoneFrame } from "../components/frames";
import { Qr } from "../components/qr";
import { Empty, ErrorState, Loading } from "../components/states";
import { PhaseTag } from "../components/tags";
import { Button } from "../components/ui/button";
import { Label } from "../components/ui/label";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import { api, errorText } from "../lib/api";
import { Link, navigate, useSearch } from "../lib/router";
import { cn, useSessionState } from "../lib/utils";
import { CustomerChat, HTML_LANG } from "./chat";
import { useConversation } from "./conversation";
import { TrackSummary, useTrack } from "./track";

export function Customers() {
  const id = useSearch().get("c");
  React.useEffect(() => {
    document.title = "Customers · Dellivery NDR Rescue";
  }, []);
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-display text-display-lg">Customers</h1>
        <p className="text-muted">Pick a customer and reply as them, here or on Telegram. The desk team and the ops head see each message as it lands.</p>
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[300px_380px_minmax(0,1fr)]">
        <Picker selected={id} />
        <section aria-label="The customer's chat">
          <Phone id={id} />
        </section>
        <div className="flex flex-col gap-6">
          {id ? (
            <>
              <Tracking id={id} />
              <Telegram id={id} />
            </>
          ) : (
            <Empty title="Nobody picked yet">Their parcel's tracking and the Telegram link show here.</Empty>
          )}
        </div>
      </div>
    </div>
  );
}

// Everyone in the queue the bot has written to (a new failed delivery has no chat until then), with a search. The
// Queue's own query, so the two share what they fetched. A test parcel, any reason and language, for when nobody suits.
function Picker({ selected }: { selected: string | null }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["queue", ""], queryFn: () => api<{ rows: QueueRow[] }>("/api/console/queue?"), placeholderData: keepPreviousData });
  const [find, setFind] = useSessionState("customers:find", "");
  const [reason, setReason] = useSessionState("customers:reason", "CUSTOMER_NOT_REACHABLE");
  const [language, setLanguage] = useSessionState("customers:language", "hinglish");
  const [made, setMade] = React.useState<{ busy: boolean; error?: string }>({ busy: false });
  const needle = find.trim().toLowerCase();
  const rows = (q.data?.rows ?? []).filter((r) => r.id && (!needle || r.customer.toLowerCase().includes(needle) || r.awb.toLowerCase().includes(needle)));
  const make = async () => {
    setMade({ busy: true });
    try {
      const r = await api<{ id: string }>("/api/console/try", { reason, language });
      void qc.invalidateQueries({ queryKey: ["queue"] });
      setMade({ busy: false });
      navigate(`/customers?c=${r.id}`);
    } catch (e) {
      setMade({ busy: false, error: errorText(e) });
    }
  };
  return (
    <section aria-labelledby="pick-h" className="flex flex-col gap-3 rounded-md border-2 border-ink bg-surface-card p-4 shadow-hard">
      <h2 id="pick-h" className="font-headline text-headline-sm">
        Customers in the queue
      </h2>
      <label className="flex h-10 items-center gap-2 rounded-md border-2 border-ink bg-surface-card px-3">
        <Search className="size-4 text-muted" strokeWidth={1.75} aria-hidden />
        <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Name or AWB" aria-label="Find a customer" className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted" />
      </label>
      {q.isPending ? (
        <Loading rows={4} label="Loading the queue" />
      ) : q.isError ? (
        <ErrorState error={q.error} retry={() => q.refetch()} />
      ) : rows.length === 0 ? (
        <p className="text-body-sm text-muted">{needle ? "Nobody matches." : "The bot hasn't written to anyone yet."}</p>
      ) : (
        <ul className="-mx-1 flex max-h-[280px] flex-col gap-1 overflow-y-auto px-1 py-1 lg:max-h-[360px]">
          {rows.map((r) => {
            const on = r.id === selected;
            return (
              <li key={r.ndrId}>
                <Link to={`/customers?c=${r.id}`} aria-current={on ? "true" : undefined} className={cn("flex flex-col gap-1 rounded-md border-2 px-3 py-2", on ? "border-ink bg-note-sky" : "border-transparent hover:bg-surface-sunken")}>
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{r.customer}</span>
                    <span className="flex shrink-0 items-center gap-2 text-body-sm text-muted">
                      {r.source !== "live" && SOURCE_LABEL[r.source]}
                      {r.channel === "telegram" && <Send className="size-4 text-blue" strokeWidth={1.75} aria-label="On Telegram" />}
                    </span>
                  </span>
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-mono text-mono-sm text-muted">{r.awb}</span>
                    <PhaseTag phase={r.phase} />
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex flex-col gap-3 border-hairline border-t pt-3">
        <h3 className="font-label font-semibold">Or a test parcel</h3>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="test-reason">Reason</Label>
            <NativeSelect id="test-reason" value={reason} onChange={(e) => setReason(e.target.value)} className="w-full">
              {Object.entries(REASON_LABEL).map(([v, l]) => (
                <NativeSelectOption key={v} value={v}>
                  {l}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="test-language">Language</Label>
            <NativeSelect id="test-language" value={language} onChange={(e) => setLanguage(e.target.value)} className="w-full">
              {Object.entries(LANG_LABEL).map(([v, l]) => (
                <NativeSelectOption key={v} value={v}>
                  {l}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        </div>
        <Button onClick={make} disabled={made.busy}>
          {made.busy ? "Making a test parcel" : "Make a test parcel"}
        </Button>
        {made.error && (
          <p role="alert" className="text-body-sm text-red">
            {made.error}
          </p>
        )}
      </div>
    </section>
  );
}

// The customer's chat in a phone, from the conversation's signed token.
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

// The customer's own tracking page, in their language, beside their chat.
function Tracking({ id }: { id: string }) {
  const token = useConversation(id).data?.token;
  return token ? <TrackingCard token={token} /> : null;
}
function TrackingCard({ token }: { token: string }) {
  const q = useTrack(token);
  if (q.isError) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  if (!q.data) return <Loading rows={3} />;
  return (
    <section aria-labelledby="track-h" lang={HTML_LANG[q.data.language]} className="flex flex-col gap-5 rounded-md border-2 border-ink bg-surface-card p-5 shadow-hard">
      <TrackSummary v={q.data} level={2} id="track-h" />
    </section>
  );
}

// The same customer on Telegram. Scanning the QR opens the bot; Start links that chat to this conversation.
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
      <p className="text-body-sm">{t.linked ? "Linked: the customer is on Telegram now. Replies go there too." : "Scan it with a phone, then press Start in Telegram. The chat here keeps working too."}</p>
    </section>
  );
}
