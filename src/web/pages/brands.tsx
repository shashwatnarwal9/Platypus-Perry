// Brands (section 13, G2; UI §7): each brand's display name, tone, languages, allowed actions, delays and desk contact
// text. The policy code enforces them, not a prompt; a change applies to conversations that start after it and goes in
// the audit log. The opener previews render the real templates from the unsaved form. Loaded on demand, like Metrics.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, MapPin, Search, Undo2, Wallet } from "lucide-react";
import * as React from "react";
import { ACTIONS, type Action, type BrandRules, within } from "../../core/brand";
import { LANGS, type Lang } from "../../core/lang";
import { type Facts, opener } from "../../core/policy";
import { render } from "../../core/templates";
import { REASON_LABEL } from "../../core/view";
import { PinnedNote } from "../components/frames";
import { Empty, ErrorState, Loading } from "../components/states";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import { Switch } from "../components/ui/switch";
import { Textarea } from "../components/ui/textarea";
import { Toggle } from "../components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "../components/ui/toggle-group";
import { api, errorText } from "../lib/api";
import { Link, useSearch } from "../lib/router";
import { day, hm } from "../lib/time";
import { cn, useSessionState } from "../lib/utils";

interface Row {
  brand: string;
  custom: boolean;
  config: BrandRules;
  changedBy: string | null;
  changedAt: string | null;
}
type Change = { by: string; at: string; changes: Record<string, unknown> };

const NATIVE: Record<Lang, string> = { en: "English", hi: "हिंदी", hinglish: "Hinglish", ta: "தமிழ்" };
const HTML_LANG: Record<Lang, string> = { en: "en", hinglish: "en", hi: "hi", ta: "ta" };
const ACTION: Record<Action, { label: string; hint: string; icon: typeof Wallet; bar: string }> = {
  reattempt: { label: "New time", hint: "Book another delivery attempt", icon: CalendarClock, bar: "border-t-amber" },
  address: { label: "New address", hint: "Take a corrected address", icon: MapPin, bar: "border-t-red" },
  prepaid: { label: "Pay online", hint: "Switch cash on delivery to a payment link", icon: Wallet, bar: "border-t-green" },
  rto: { label: "Send it back", hint: "Return the parcel to the brand", icon: Undo2, bar: "border-t-purple" },
};
const MINUTES = [15, 30, 45, 60, 90, 120, 240];
const CAPS = "font-label text-label-caps text-muted uppercase"; // the Label's look, for a group's heading

// A sample customer, so each preview reads as a real opener does.
const sample = (b: BrandRules, reason: string): Facts => ({
  first: "Asha",
  brand: b.displayName,
  item: "Wireless earbuds",
  amount: 1299,
  reason,
  remark: "",
  address: { line1: "", landmark: null, city: "Mumbai", pincode: "400013" },
  paymentMode: "COD",
  paymentLink: null,
  status: "UNDELIVERED",
  nextAttempt: null,
  rtoAt: null,
});
// What a customer in each language gets: the brand's nearest language when it doesn't use theirs.
export function previews(b: BrandRules, reason: string) {
  const o = opener(sample(b, reason), b);
  return LANGS.map((lang) => {
    const gets = within(lang, b.languages);
    return { lang, gets, text: render(gets, o.pieces, b).text };
  });
}

const quote = (v: unknown) => (typeof v === "string" && v.trim() ? `“${v}”` : "the default");
const mins = (v: unknown) => `${v} min`;
const FIELDS: [keyof BrandRules, string, (v: unknown) => string][] = [
  ["displayName", "Display name", quote],
  ["tone", "Tone", (v) => (v === "formal" ? "Formal" : "Warm")],
  ["languages", "Languages", (v) => (v as Lang[]).map((l) => NATIVE[l]).join(", ")],
  ["actions", "", String],
  ["reminderAfterMin", "Reminder after", mins],
  ["handoffAfterMin", "Hand to desk after", mins],
  ["deskContact", "", String],
];
// An audit entry's changes ({field: [before, after]}) as sentences, in the editor's order.
export function changeLines(changes: Record<string, unknown>): string[] {
  return FIELDS.flatMap(([k, label, f]) => {
    if (!(k in changes)) return [];
    const [a, b] = changes[k] as [Record<string, unknown> | undefined, Record<string, unknown> | undefined];
    if (k === "actions") return ACTIONS.filter((x) => a?.[x] !== b?.[x]).map((x) => `${ACTION[x].label}: ${a?.[x] ? "on" : "off"} → ${b?.[x] ? "on" : "off"}`);
    if (k === "deskContact") return LANGS.filter((l) => (a?.[l] ?? "") !== (b?.[l] ?? "")).map((l) => `Desk contact, ${NATIVE[l]}: ${quote(a?.[l])} → ${quote(b?.[l])}`);
    return [`${label}: ${f(a)} → ${f(b)}`];
  });
}

export default function Brands() {
  const q = useQuery({ queryKey: ["brands"], queryFn: () => api<{ canEdit: boolean; brands: Row[] }>("/api/console/brands") });
  const asked = useSearch().get("b");
  const [find, setFind] = useSessionState("brands:find", "");
  React.useEffect(() => {
    document.title = "Brands · Dellivery NDR Rescue";
  }, []);
  if (q.isPending) return <Loading rows={8} label="Loading the brands" />;
  if (q.isError) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const { brands, canEdit } = q.data;
  const picked = brands.find((b) => b.brand === asked) ?? brands[0];
  const shown = brands.filter((b) => b.brand.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
      <Card className="overflow-hidden">
        <div className="flex flex-col gap-4 p-5">
          <h1 className="font-display text-headline-md">Brands</h1>
          <div className="relative">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
            <Input aria-label="Search brands" placeholder="Search brands" className="pl-9" value={find} onChange={(e) => setFind(e.target.value)} />
          </div>
        </div>
        <nav aria-label="Brands">
          <ul className="divide-y divide-hairline border-hairline border-t">
            {shown.map((b) => (
              <li key={b.brand}>
                <Link
                  to={`/brands?b=${encodeURIComponent(b.brand)}`}
                  aria-current={b === picked ? "page" : undefined}
                  className={cn("flex items-center justify-between gap-2 px-5 py-3 text-body-md", b === picked ? "bg-ink font-semibold text-on-ink" : "hover:bg-note-butter")}
                >
                  {b.brand}
                  {b.custom && (
                    <Badge tone="butter" case="keep">
                      Edited
                    </Badge>
                  )}
                </Link>
              </li>
            ))}
          </ul>
          {shown.length === 0 && <Empty title="No brand by that name" />}
        </nav>
      </Card>
      {picked ? <Editor key={picked.brand} row={picked} canEdit={canEdit} /> : <Empty title="No brands yet">A brand shows here once the TMS sends a failed delivery for it.</Empty>}
    </div>
  );
}

function Editor({ row, canEdit }: { row: Row; canEdit: boolean }) {
  const qc = useQueryClient();
  // Unsaved edits outlive a page switch, but only on top of the rules they were made to: once those change, they go.
  const base = JSON.stringify(row.config);
  const [draft, setDraft] = useSessionState<{ base: string; form: BrandRules } | null>(`brands:draft:${row.brand}`, null);
  const form = draft?.base === base ? draft.form : row.config;
  const setForm = (f: BrandRules | null) => setDraft(f && { base, form: f });
  const [reason, setReason] = useSessionState("brands:preview", "CUSTOMER_NOT_REACHABLE");
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [history, setHistory] = React.useState(false);
  const set = <K extends keyof BrandRules>(k: K, v: BrandRules[K]) => {
    setForm({ ...form, [k]: v });
    setNote(null);
  };
  // The form keeps the server's shape and order (languages in LANGS order, an emptied desk contact removed), so this
  // compares values.
  const dirty = JSON.stringify(form) !== JSON.stringify(row.config);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNote(null);
    try {
      const r = await api<Omit<Row, "custom">>(`/api/console/brands/${encodeURIComponent(row.brand)}`, form);
      setForm(null);
      qc.setQueryData<{ canEdit: boolean; brands: Row[] }>(["brands"], (d) => d && { ...d, brands: d.brands.map((b) => (b.brand === row.brand ? { ...b, ...r, custom: true } : b)) });
      void qc.invalidateQueries({ queryKey: ["brand-history", row.brand] });
      setNote({ ok: true, text: "Saved. Conversations that start from now on use it." });
    } catch (x) {
      setNote({ ok: false, text: errorText(x) });
    } finally {
      setBusy(false);
    }
  };
  const id = (s: string) => `brand-${s}`;
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Card className="p-6">
        <form onSubmit={save} className="flex flex-col gap-6">
          <div className="flex flex-col gap-1 border-hairline border-b pb-4">
            <h2 className="font-display text-headline-md">{row.brand}</h2>
            <p className="text-body-sm text-muted">
              Changes apply to new conversations.{" "}
              {row.changedBy && row.changedAt ? (
                <Button variant="link" size="sm" className="h-auto whitespace-normal px-0 text-left" onClick={() => setHistory(true)}>
                  Last changed by {row.changedBy} at {day(row.changedAt)}, {hm(row.changedAt)}
                </Button>
              ) : (
                "This brand uses the defaults."
              )}
            </p>
            {!canEdit && <p className="text-body-sm text-muted">Demo access can look but not change a brand.</p>}
          </div>
          <fieldset disabled={!canEdit} className="flex min-w-0 flex-col gap-6">
            <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_auto]">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={id("name")}>Display name</Label>
                <Input id={id("name")} value={form.displayName} maxLength={40} required onChange={(e) => set("displayName", e.target.value)} />
              </div>
              <div className="flex flex-col gap-1.5">
                <span id={id("tone")} className={CAPS}>
                  Tone
                </span>
                <ToggleGroup type="single" aria-labelledby={id("tone")} value={form.tone} onValueChange={(v) => v && set("tone", v as BrandRules["tone"])}>
                  <ToggleGroupItem value="warm">Warm</ToggleGroupItem>
                  <ToggleGroupItem value="formal">Formal</ToggleGroupItem>
                </ToggleGroup>
              </div>
            </div>
            <fieldset className="flex min-w-0 flex-col gap-2">
              <legend className={cn(CAPS, "mb-2")}>Languages</legend>
              <div className="flex flex-wrap gap-2">
                {LANGS.map((l) => (
                  <Toggle
                    key={l}
                    lang={HTML_LANG[l]}
                    pressed={form.languages.includes(l)}
                    onPressedChange={(on) => set("languages", on ? LANGS.filter((x) => x === l || form.languages.includes(x)) : form.languages.filter((x) => x !== l))}
                  >
                    {NATIVE[l]}
                  </Toggle>
                ))}
              </div>
              {form.languages.length === 0 && <p className="text-body-sm text-red">Pick at least one language.</p>}
            </fieldset>
            <fieldset className="flex min-w-0 flex-col gap-2">
              <legend className={cn(CAPS, "mb-2")}>Allowed actions</legend>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {ACTIONS.map((a) => {
                  const A = ACTION[a];
                  return (
                    <div key={a} className={cn("flex items-center justify-between gap-3 rounded-md border-2 border-ink border-t-4 bg-surface-card px-3 py-3", A.bar)}>
                      <label htmlFor={id(a)} className="flex min-w-0 cursor-pointer flex-col gap-0.5">
                        <span className="flex items-center gap-1.5 font-label font-semibold">
                          <A.icon aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
                          {A.label}
                        </span>
                        <span className="text-body-sm text-muted">{A.hint}</span>
                      </label>
                      <Switch id={id(a)} checked={form.actions[a]} onCheckedChange={(on) => set("actions", { ...form.actions, [a]: on })} />
                    </div>
                  );
                })}
              </div>
              <p className="text-body-sm text-muted">Opting out is always allowed. An action that's off is off for the desk too.</p>
            </fieldset>
            <div className="grid gap-6 sm:grid-cols-2">
              {(
                [
                  ["reminderAfterMin", "Reminder after", "No reply to the opener: one reminder after this long."],
                  ["handoffAfterMin", "Hand to desk after", "Still no reply after the reminder: the desk gets it after this long."],
                ] as const
              ).map(([k, label, hint]) => (
                <div key={k} className="flex flex-col gap-1.5">
                  <Label htmlFor={id(k)}>{label}</Label>
                  <NativeSelect id={id(k)} className="w-full" value={form[k]} onChange={(e) => set(k, Number(e.target.value))} aria-describedby={id(`${k}-hint`)}>
                    {[...new Set([...MINUTES, form[k]])]
                      .sort((x, y) => x - y)
                      .map((m) => (
                        <NativeSelectOption key={m} value={m}>
                          {m} min
                        </NativeSelectOption>
                      ))}
                  </NativeSelect>
                  <p id={id(`${k}-hint`)} className="text-body-sm text-muted">
                    {hint}
                  </p>
                </div>
              ))}
            </div>
            <fieldset className="flex min-w-0 flex-col gap-2">
              <legend className={cn(CAPS, "mb-2")}>Desk contact text</legend>
              <p className="text-body-sm text-muted">Ends the polite close after abuse. Empty: the default shown. Never a phone number you haven't checked.</p>
              <div className="grid gap-3 md:grid-cols-2">
                {LANGS.map((l) => (
                  <div key={l} className="flex flex-col gap-1.5">
                    <Label htmlFor={id(`desk-${l}`)} lang={HTML_LANG[l]}>
                      {NATIVE[l]}
                    </Label>
                    {/* A text box so the default shows in full; one line all the same, as the server requires. */}
                    <Textarea
                      id={id(`desk-${l}`)}
                      lang={HTML_LANG[l]}
                      maxLength={200}
                      value={form.deskContact[l] ?? ""}
                      placeholder={render(l, ["desk.contact"]).text}
                      onChange={(e) => {
                        const { [l]: _, ...rest } = form.deskContact;
                        const text = e.target.value.replace(/[\r\n]+/gu, " ");
                        set("deskContact", text ? { ...rest, [l]: text } : rest);
                      }}
                    />
                  </div>
                ))}
              </div>
            </fieldset>
          </fieldset>
          <div className="flex flex-wrap items-center justify-end gap-3">
            {note && (
              <p role={note.ok ? "status" : "alert"} className={cn("mr-auto text-body-sm", note.ok ? "text-green" : "text-red")}>
                {note.text}
              </p>
            )}
            <Button disabled={!dirty || busy} onClick={() => setForm(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!canEdit || !dirty || busy || form.languages.length === 0}>
              {busy ? "Saving" : "Save changes"}
            </Button>
          </div>
        </form>
      </Card>
      <section aria-labelledby={id("preview")} className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id={id("preview")} className="font-hand text-hand-md">
            Opener preview
          </h2>
          <NativeSelect aria-label="Reason for the preview" value={reason} onChange={(e) => setReason(e.target.value)} className="sm:ml-auto">
            {Object.entries(REASON_LABEL).map(([code, label]) => (
              <NativeSelectOption key={code} value={code}>
                {label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <p className="text-body-sm text-muted">The first message a sample customer gets, from the form as it is now: saved or not.</p>
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-4">
          {previews(form, reason).map((p) => (
            <PinnedNote key={p.lang} className="flex flex-col gap-2">
              <p className="flex flex-wrap items-baseline gap-x-2 font-label text-label-caps uppercase">
                <span lang={HTML_LANG[p.lang]}>{NATIVE[p.lang]}</span>
                {p.gets !== p.lang && (
                  <span className="font-normal text-muted normal-case tracking-normal">
                    gets <span lang={HTML_LANG[p.gets]}>{NATIVE[p.gets]}</span>
                  </span>
                )}
              </p>
              <p data-preview={p.lang} lang={HTML_LANG[p.gets]} className={cn("text-body-sm", p.gets === "hi" && "text-hindi-md", p.gets === "ta" && "text-tamil-md")}>
                {p.text}
              </p>
            </PinnedNote>
          ))}
        </div>
      </section>
      <History brand={row.brand} open={history} onClose={() => setHistory(false)} />
    </div>
  );
}

function History({ brand, open, onClose }: { brand: string; open: boolean; onClose: () => void }) {
  const q = useQuery({ queryKey: ["brand-history", brand], queryFn: () => api<{ history: Change[] }>(`/api/console/brands/${encodeURIComponent(brand)}/history`), enabled: open });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Changes to {brand}</DialogTitle>
          <DialogDescription>From the audit log, newest first.</DialogDescription>
        </DialogHeader>
        {q.isPending ? (
          <Loading rows={3} label={null} />
        ) : q.isError ? (
          <ErrorState error={q.error} retry={() => q.refetch()} />
        ) : (
          <ol className="flex max-h-[60vh] flex-col divide-y divide-hairline overflow-y-auto">
            {q.data.history.map((h) => (
              <li key={`${h.at}-${h.by}`} className="flex flex-col gap-1 py-3">
                <p className="text-body-sm text-muted">
                  {h.by} · {day(h.at)}, {hm(h.at)}
                </p>
                <ul className="flex flex-col gap-0.5 text-body-sm">
                  {changeLines(h.changes).map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        )}
      </DialogContent>
    </Dialog>
  );
}
