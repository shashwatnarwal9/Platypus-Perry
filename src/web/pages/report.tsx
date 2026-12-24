// The shipment report (UI §7): what happened, from stored records only. Printing hides the bars and buttons. The
// customer's name, phone and address show as it opens (the user's ask, 24 Dec): a reveal, so the audit log records
// who looked. "Copy as text" copies what the page shows. Opening it makes no TMS or AI call.
import { useQuery } from "@tanstack/react-query";
import * as React from "react";
import { LANG_LABEL, type ConversationView, type OpView } from "../../core/view";
import { ErrorState, Loading } from "../components/states";
import { ReplayedChip } from "../components/tags";
import { buildNotes, landedText, type Note, Stamp } from "../components/timeline";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { api, errorText } from "../lib/api";
import type { Mode } from "../lib/mode";
import { Link, lastUrl } from "../lib/router";
import { date, hm, rupees, when } from "../lib/time";
import { useConversation } from "./conversation";

const WHY_FAILED: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: "the customer couldn't be reached",
  ADDRESS_ISSUE: "the courier couldn't find the address",
  FUTURE_DELIVERY_REQUESTED: "the customer asked for a later delivery",
  CUSTOMER_REFUSED: "the customer refused the parcel",
  COD_NOT_READY: "the cash wasn't ready",
};
const LANDED = new Set(["done", "noop", "reconciled"]);
const lcFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const WHO_TONE = { TMS: "sky", Bot: "butter", Customer: "mint", Desk: "blue" } as const;

export function summary(v: ConversationView) {
  const landed = v.ops.filter((o) => LANDED.has(o.status) && o.opType !== "opt-out");
  const parts = [`Delivery failed on ${date(v.failedAt)} because ${WHY_FAILED[v.reason] ?? "of the courier's reason"}.`];
  const byDesk = (o: OpView) => v.timeline.some((e) => e.kind === "desk_write" && e.detail.proposal_id === o.proposalId);
  const replied = v.thread.some((m) => m.author === "customer");
  if (v.thread.length > 0) parts.push(`We wrote to the customer in ${LANG_LABEL[v.language]}${replied ? ", and they replied" : ", with no reply yet"}.`);
  for (const o of landed) parts.push(`${byDesk(o) ? "The desk" : "After the customer's yes, the bot"} wrote it to the TMS, which confirmed: ${lcFirst(landedText(o))}.`);
  if (v.timeline.some((e) => e.kind === "tms_attempt" && e.detail.replayed === true && v.ops.some((o) => o.id === e.detail.operation_id))) parts.push("The TMS replayed the first result for the same key, so there is one write, not two.");
  if (v.phase === "opted_out") parts.push("The customer opted out: no more messages about this parcel.");
  if (landed.length === 0 && v.phase !== "opted_out") parts.push(v.needsHuman ? "It is with the desk now." : "Nothing is written to the TMS yet.");
  return parts.join(" ");
}

function stampFor(v: ConversationView) {
  const n = (op: string) => v.ops.filter((o) => o.opType === op && LANDED.has(o.status)).length;
  if (n("rto") > 0) return "Returned";
  if (n("reattempt") === 1) return "One booking";
  if (v.phase === "opted_out") return "Opted out";
  return null;
}

function wentWrong(notes: Note[]) {
  const lost = notes.some((n) => n.title.includes("response lost"));
  const replayed = notes.some((n) => n.replayed);
  const out: string[] = [];
  if (lost) out.push(`The TMS response to the write was lost (simulated network loss). We retried with the same key${replayed ? ", the TMS replayed the first result," : ""} and only one write exists.`);
  for (const n of notes.filter((x) => x.tone === "problem" && !x.title.includes("response lost"))) out.push(`${n.title}${n.detail ? `: ${n.detail}` : ""}.`);
  return out;
}

// mode: the Desk team goes back to the conversation, the Ops head to Live tracking, where it opened the report.
export function Report({ id, mode }: { id: string; mode: Mode }) {
  const q = useConversation(id);
  // staleTime: one reveal per visit, not one per refetch.
  const details = useQuery({ queryKey: ["reveal", id], queryFn: () => api<{ name: string; phone: string; address: string }>(`/api/console/conversations/${id}/reveal`, {}), staleTime: Number.POSITIVE_INFINITY });
  const [msg, setMsg] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (q.data) document.title = `Report · ${q.data.awb}`;
  }, [q.data]);
  if (q.isPending) return <Loading rows={10} label="Loading the report" />;
  if (q.isError) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const v = q.data;
  const notes = buildNotes(v);
  const glossOf = new Map(v.thread.filter((m) => m.author === "customer").map((m) => [m.at, m.gloss ?? m.text]));
  const quote = (n: Note) => (n.who === "Customer" ? glossOf.get(n.at) : undefined);
  const stamp = stampFor(v);
  const wrong = wentWrong(notes);
  const generated = new Date().toISOString();
  // Masked until the details arrive, and if they can't.
  const shown = {
    customer: details.data?.name ?? v.customer,
    phone: details.data?.phone ?? v.phone,
    address: details.data?.address ?? v.address.masked,
  };
  const copy = async () => {
    const lines = [
      `What happened: AWB ${v.awb} · ${v.brand} · ${LANG_LABEL[v.language]}`,
      summary(v),
      `Customer: ${shown.customer} · Phone: ${shown.phone} · Address: ${shown.address} · COD: ${v.paymentMode === "COD" ? rupees(v.cod) : "prepaid"}`,
      "",
      ...notes.map((n) => [when(n.at), n.who, n.title, n.detail, quote(n)].filter(Boolean).join(" · ")),
      ...(wrong.length ? ["", "What went wrong and how it was fixed:", ...wrong] : []),
    ];
    await navigator.clipboard.writeText(lines.join("\n"));
    setMsg("Copied.");
  };
  return (
    <div className="min-h-screen">
      <div className="no-print sticky top-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-hairline bg-canvas px-6 py-3">
        <Link to={mode === "ops" ? lastUrl("/live") : `/c/${v.id}`} className="font-label font-semibold text-blue underline underline-offset-4">
          {mode === "ops" ? "← Back to live tracking" : "← Back to conversation"}
        </Link>
        <Button onClick={copy} className="ml-auto">
          Copy as text
        </Button>
        <Button variant="primary" onClick={() => window.print()}>
          Print / Save as PDF
        </Button>
      </div>
      {(msg || details.isError) && (
        <p role="status" className="no-print mx-auto mt-4 max-w-[800px] rounded-md bg-note-butter px-4 py-2 text-body-sm">
          {msg ?? `The customer's details didn't load, so they stay masked. ${errorText(details.error)}`}
        </p>
      )}
      <article className="mx-auto my-8 max-w-[800px] rounded-md border-2 border-ink bg-surface-card px-6 py-10 shadow-hard-lg sm:px-12 print:my-0 print:border-0 print:shadow-none">
        <header className="flex items-start justify-between gap-6">
          <div>
            <h1 className="font-display text-display-lg">What happened</h1>
            <p className="font-mono text-mono-sm text-muted">
              AWB {v.awb} · {v.brand} · {LANG_LABEL[v.language]} · generated {date(generated)}, {hm(generated)} IST
            </p>
          </div>
          {stamp && <Stamp className="mt-2 text-body-sm">{stamp}</Stamp>}
        </header>
        <p className="mt-6 text-body-lg">{summary(v)}</p>
        <dl className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4 rounded-md border border-hairline bg-surface-sunken px-6 py-4">
          {(
            [
              ["Customer", shown.customer],
              ["Phone", shown.phone],
              ["Address", shown.address],
              ["COD", v.paymentMode === "COD" ? rupees(v.cod) : "Prepaid"],
            ] as const
          ).map(([k, val]) => (
            <div key={k}>
              <dt className="font-label text-label-caps text-muted uppercase">{k}</dt>
              <dd className="font-semibold">{val}</dd>
            </div>
          ))}
        </dl>
        {/* The box carries the border, and on a phone the table scrolls inside it rather than past the sheet. */}
        <div className="mt-6 overflow-x-auto rounded-md border-2 border-ink">
          <table className="w-full min-w-[640px] border-collapse text-table">
            <thead className="bg-surface-sunken">
              <tr className="h-10 border-b-2 border-ink">
                {["Time (IST)", "Who", "What happened", "Detail"].map((h) => (
                  <th key={h} scope="col" className="whitespace-nowrap px-3 text-left font-label text-label-caps text-muted uppercase">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {notes.map((n) => (
                <tr key={n.id} className="h-10 border-b border-hairline last:border-0">
                  <td className="whitespace-nowrap px-3 font-mono text-mono-sm">{when(n.at)}</td>
                  <td className="px-3">
                    <Badge tone={WHO_TONE[n.who]}>{n.who}</Badge>
                  </td>
                  <td className="whitespace-nowrap px-3 font-semibold">{n.title}</td>
                  <td className="px-3 py-1 text-muted">
                    {quote(n) ? `"${quote(n)}"` : n.detail}
                    {n.replayed && (
                      <span className="ml-2">
                        <ReplayedChip />
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {wrong.length > 0 && (
          <section className="mt-6 rounded-md border-2 border-l-8 border-ink border-l-red px-6 py-4">
            <h2 className="font-headline text-headline-sm">What went wrong and how it was fixed</h2>
            {wrong.map((w) => (
              <p key={w}>{w}</p>
            ))}
          </section>
        )}
        <footer className="mt-8 border-t border-hairline pt-4 text-body-sm text-muted">Built from stored records. Opening this page made no TMS or AI call.</footer>
      </article>
    </div>
  );
}
