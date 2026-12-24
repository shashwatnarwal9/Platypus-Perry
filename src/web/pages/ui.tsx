// /ui: every component, in every state, for the desk team and the ops head. Sample values are made up for this page.
import { CalendarDays, Plus } from "lucide-react";
import * as React from "react";
import { DESK_RULE, RULE, type Step, type Why } from "../../core/view";
import { type Bubble, Chips, Composer, DateDivider, DeskBanner, Thread } from "../components/chat";
import { CorkBoard, Logo, PhoneFrame, PinnedNote } from "../components/frames";
import { Empty, ErrorState, Loading } from "../components/states";
import { AlertTag, CategoryTag, LangTag, PhaseTag, ReplayedChip } from "../components/tags";
import { type Note, Stamp, Timeline, WhyPanel } from "../components/timeline";
import { Tracker } from "../components/tracker";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Kbd } from "../components/ui/kbd";
import { Label } from "../components/ui/label";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import { Progress } from "../components/ui/progress";
import { Switch } from "../components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { Toggle } from "../components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "../components/ui/toggle-group";
import { ApiError } from "../lib/api";

const T = (min: number) => new Date(Date.parse("2026-12-21T05:12:00Z") + min * 60_000).toISOString();
const STEPS: Step[] = [
  { key: "failed", label: "Failed", state: "done", at: T(0) },
  { key: "contacted", label: "Contacted", state: "done", at: T(1) },
  { key: "reminder", label: "Reminder", state: "skipped", at: null },
  { key: "replied", label: "Replied", state: "done", at: T(9) },
  { key: "confirmed", label: "Confirmed", state: "done", at: T(10) },
  { key: "tms", label: "In TMS", state: "done", at: T(10), replayed: true },
  { key: "out", label: "Out", state: "current", at: null },
  { key: "end", label: "Delivered", state: "todo", at: null },
];
const PROBLEM: Step[] = STEPS.map((s) => (s.key === "tms" ? { ...s, state: "problem", at: null, replayed: false } : s.key === "out" ? { ...s, state: "todo" } : s));
const WHY: Why = {
  proposalId: "p1",
  ops: [{ id: "o1", proposalId: "p1", opType: "reattempt", body: { date: "2026-12-23", slot: "evening" }, key: "DLVS00C0FFEE:reattempt:7f3e0c", status: "done", attempts: 2, error: null, createdAt: T(10), updatedAt: T(10) }],
  by: "customer",
  deskBy: null,
  understood: { text: "kal shaam", gloss: "Tomorrow evening", reader: "rules" },
  rule: RULE.reattempt,
  proposal: "Theek hai. Delivery Wednesday, 23 Dec ko shaam mein hogi. Sahi hai?",
  yes: { text: "haan sahi hai", gloss: "Yes, correct", at: T(10) },
  attempts: [
    { op: "reattempt", status: "lost", ms: 180, replayed: false, at: T(10) },
    { op: "reattempt", status: 200, ms: 140, replayed: true, at: T(10) },
  ],
  replayed: true,
};
const NOTES: Note[] = [
  { id: "1", at: T(0), tone: "tms", who: "TMS", title: "Delivery failed · Not reachable", detail: 'Attempt 2, "Phone switched off"' },
  { id: "2", at: T(1), tone: "bot", who: "Bot", title: "Opener sent in Hinglish" },
  { id: "3", at: T(9), tone: "customer", who: "Customer", title: "Customer replied" },
  { id: "4", at: T(10), tone: "problem", who: "TMS", title: "Booking attempt 1 · response lost (simulated)", detail: "Simulated network loss: the TMS did the write, the answer never arrived" },
  { id: "5", at: T(10), tone: "tms", who: "TMS", title: "Booking attempt 2 · same key", detail: "HTTP 200 in 140 ms", replayed: true },
  { id: "6", at: T(10), tone: "done", who: "TMS", title: "Re-attempt booked for Wed 23 Dec, evening", why: WHY },
  { id: "7", at: T(30), tone: "desk", who: "Desk", title: "desk@example.com took over" },
  { id: "8", at: T(40), tone: "muted", who: "Customer", title: "Customer opted out" },
];
const THREAD: Bubble[] = [
  { author: "bot", text: "Namaste Meera ji, yeh aapke Plum order (Kurta) ke baare mein hai. Hum dobara kab aayein?", at: T(1) },
  { author: "customer", text: "kal shaam", at: T(9), gloss: "Tomorrow evening" },
  { author: "bot", text: "नमस्ते मीरा जी, यह आपके Plum ऑर्डर (कुर्ता) के बारे में है।", at: T(12) },
  { author: "customer", text: "நாளை மாலை", at: T(1450), gloss: "Tomorrow evening" },
  { author: "desk", text: "Hi Meera, this is the delivery desk. The courier will call before coming.", at: T(1460) },
];

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-t-2 border-ink pt-4">
      <h2 className="font-headline text-headline-md">{title}</h2>
      {children}
    </section>
  );
}

export default function UiPreview() {
  const [on, setOn] = React.useState(true);
  React.useEffect(() => {
    document.title = "Components · Dellivery NDR Rescue";
  }, []);
  return (
    <div className="flex flex-col gap-10">
      <div>
        <h1 className="font-display text-display-lg">Components</h1>
        <p className="text-muted">Every component, in every state. Sample values are made up.</p>
      </div>
      <Block title="Buttons">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary">Primary</Button>
          <Button>Secondary</Button>
          <Button variant="danger">Danger</Button>
          <Button variant="link">Link</Button>
          <Button variant="ghost">Ghost</Button>
          <Button size="icon" aria-label="Add">
            <Plus aria-hidden />
          </Button>
          <Button size="sm">
            <CalendarDays aria-hidden /> Small
          </Button>
          <Button variant="primary" disabled>
            Disabled
          </Button>
          <Button variant="primary" className="justify-between gap-6">
            Take over <Kbd className="bg-on-ink/20 text-on-ink">T</Kbd>
          </Button>
        </div>
      </Block>
      <Block title="Inputs">
        <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ui-text">Text</Label>
            <Input id="ui-text" placeholder="House and street" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ui-disabled">Disabled</Label>
            <Input id="ui-disabled" disabled value="Can't change this" readOnly />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ui-select">Select</Label>
            <NativeSelect id="ui-select" className="w-full">
              <NativeSelectOption>Phase: All</NativeSelectOption>
              <NativeSelectOption>Phase: Needs a person</NativeSelectOption>
            </NativeSelect>
          </div>
          <div className="flex items-center gap-6">
            <span className="flex items-center gap-2">
              <Switch id="ui-sw" checked={on} onCheckedChange={setOn} />
              <label htmlFor="ui-sw">Switch</label>
            </span>
            <span className="flex items-center gap-2">
              <Switch id="ui-sw-off" disabled />
              <label htmlFor="ui-sw-off">Disabled</label>
            </span>
          </div>
          <ToggleGroup type="single" defaultValue="live" aria-label="Segmented control">
            <ToggleGroupItem value="live">Live</ToggleGroupItem>
            <ToggleGroupItem value="demo">Demo</ToggleGroupItem>
            <ToggleGroupItem value="simulated">Simulated</ToggleGroupItem>
          </ToggleGroup>
          <div className="flex gap-2">
            <Toggle variant="chip" defaultPressed>
              Toggle chip
            </Toggle>
            <Toggle variant="chip">Off</Toggle>
          </div>
        </div>
      </Block>
      <Block title="Tags">
        <div className="flex flex-wrap items-center gap-2">
          {(["needs_person", "new", "waiting", "booked", "returned", "stopped", "closed"] as const).map((p) => (
            <PhaseTag key={p} phase={p} />
          ))}
          {(["en", "hi", "hinglish", "ta"] as const).map((l) => (
            <LangTag key={l} lang={l} />
          ))}
          <AlertTag kind="late30" />
          <AlertTag kind="open2h" />
          <CategoryTag>boAt</CategoryTag>
          <CategoryTag>Mamaearth</CategoryTag>
          <Badge tone="sunken">demo</Badge>
          <ReplayedChip />
        </div>
      </Block>
      <Block title="Status tracker">
        <Card>
          <CardContent className="overflow-x-auto py-5">
            <Tracker steps={STEPS} className="min-w-[720px]" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="overflow-x-auto py-5">
            <Tracker steps={PROBLEM} className="min-w-[720px]" />
          </CardContent>
        </Card>
        <Card className="max-w-xs">
          <CardContent className="py-5">
            <Tracker steps={STEPS} orientation="vertical" />
          </CardContent>
        </Card>
      </Block>
      <Block title="Timeline notes, Why panel, stamp">
        <div className="grid gap-6 lg:grid-cols-2">
          <Timeline notes={NOTES} />
          <div className="flex flex-col gap-6">
            <Card>
              <CardContent className="py-4">
                <WhyPanel why={{ ...WHY, by: "desk", deskBy: "desk@example.com", understood: null, rule: DESK_RULE.reattempt, proposal: null, yes: null, replayed: false, attempts: [{ op: "reattempt", status: 201, ms: 120, replayed: false, at: T(10) }] }} />
              </CardContent>
            </Card>
            <div className="flex gap-6">
              <Stamp>TMS confirmed</Stamp>
              <Stamp>One booking</Stamp>
            </div>
          </div>
        </div>
      </Block>
      <Block title="Data table">
        <div className="overflow-x-auto rounded-md border-2 border-ink bg-surface-card shadow-hard">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead>Phase</TableHead>
                <TableHead>Age</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow className="bg-red/5">
                <TableCell className="border-l-4 border-red font-semibold">Meera P.</TableCell>
                <TableCell>
                  <PhaseTag phase="needs_person" />
                </TableCell>
                <TableCell>14 min</TableCell>
              </TableRow>
              <TableRow className="animate-flash">
                <TableCell className="font-semibold">Ravi S. (just changed)</TableCell>
                <TableCell>
                  <PhaseTag phase="booked" />
                </TableCell>
                <TableCell>
                  <span className="flex gap-2">
                    41 min <AlertTag kind="late30" />
                  </span>
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      </Block>
      <Block title="Chat">
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="overflow-hidden">
            <DeskBanner by="Desk 3FA2" mine onHandBack={() => {}} />
            <Thread messages={THREAD} lang="hinglish" className="max-h-[420px]" />
            <div className="flex flex-col gap-3 border-t border-hairline p-3">
              <Chips chips={["kal subah", "kal shaam", "STOP"]} onPick={() => {}} lang="hinglish" />
              <Composer placeholder="Message likhiye" sendLabel="Bhejiye" onSend={() => {}} lang="hinglish" />
            </div>
          </Card>
          <div className="flex flex-col gap-4">
            <DateDivider label="22 Dec" />
            <DeskBanner by="Desk 0B7C" mine={false} onHandBack={() => {}} />
            <Composer placeholder="The bot is handling this. Take over to type." sendLabel="Send" disabled onSend={() => {}} />
            <Chips chips={["Yes", "No", "STOP"]} onPick={() => {}} disabled lang="en" />
          </div>
        </div>
      </Block>
      <Block title="Frames">
        <div className="grid items-start gap-6 lg:grid-cols-3">
          <CorkBoard label="Set up a test">
            <Card>
              <CardHeader>
                <CardTitle>Card</CardTitle>
              </CardHeader>
              <CardContent>A card on the cork board.</CardContent>
            </Card>
          </CorkBoard>
          <div className="flex flex-col gap-6 pt-3">
            <PinnedNote>Pinned note, butter</PinnedNote>
            <PinnedNote tone="sky">Pinned note, sky</PinnedNote>
            <PinnedNote tone="mint">Pinned note, mint</PinnedNote>
            <span className="flex items-center gap-3">
              <Logo /> Logo
            </span>
          </div>
          <PhoneFrame className="h-[360px]">
            <div className="grid h-full place-items-center text-muted">Phone frame</div>
          </PhoneFrame>
        </div>
      </Block>
      <Block title="Progress against a goal">
        <div className="grid max-w-xl gap-4">
          <Progress value={27} goal={24} barClassName="bg-amber" aria-label="Over the goal" />
          <Progress value={60} goal={100} barClassName="bg-green" aria-label="Under the goal" />
        </div>
      </Block>
      <Block title="Dialog">
        <Dialog>
          <DialogTrigger asChild>
            <Button>Open a dialog</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Confirm the return</DialogTitle>
              <DialogDescription>Sends the parcel back to the brand.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="danger">Confirm return</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </Block>
      <Block title="Loading, empty, error">
        <div className="grid gap-6 lg:grid-cols-3">
          <Card>
            <Loading rows={3} />
          </Card>
          <Card>
            <Empty title="Nothing in the queue">New failed deliveries show up here.</Empty>
          </Card>
          <Card>
            <ErrorState error={new ApiError(503, "TMS_DOWN", "The TMS isn't answering. Try again in a minute.")} retry={() => {}} />
          </Card>
        </div>
      </Block>
    </div>
  );
}
