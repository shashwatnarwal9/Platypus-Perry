// Mock TMS (section 14.1). Reproduces docs/tms-contract.md: last-page appends, shifting pages, the 50 cap,
// clock-minute limits, tenant-wide idempotency keys with stale replays, 409 after opt-out, the 5-character line1,
// cloned sandbox NDRs. Switches: 500s on reads; a write that commits and then returns 500, hangs or drops.
import { randomBytes } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface NdrItem {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: string;
  courier_remark: string;
  attempt_no: number;
  attempted_at: string;
  payment_mode: string;
  cod_amount: number;
  customer: { name: string; phone: string; preferred_language: string | null };
  address: { line1: string; city: string; pincode: string };
  items: { sku: string; name: string; qty: number }[];
}
export interface Shipment {
  awb: string;
  brand: string;
  status: string;
  payment_mode: string;
  cod_amount: number;
  address: { line1: string; landmark: string | null; city: string; pincode: string };
  next_attempt: { date: string; slot: string } | null;
  opted_out: boolean;
  timeline: { at: string; event: string; detail: string }[];
  payment_link?: string;
}
export interface Tenant {
  id: string;
  key: string;
  ndrs: NdrItem[]; // creation order; closed ones stay here and leave `open`
  open: Set<string>; // ndr_ids
  shipments: Map<string, Shipment>;
  replays: Map<string, object>; // idempotency key -> stored 200 body, tenant-wide
  minute: number;
  used: number;
}
export interface MockTms {
  url: string;
  addTenant(): string; // api key
  tenant(apiKey: string): Tenant;
  // writes: commit, then fail as writeMode says. unwritten: fail with 500 before anything is written.
  fail: { reads: number; writes: number; writeMode: "500" | "hang" | "drop"; unwritten?: number };
  // The chaos suite (section 14.3): a share of reads fail with 500; a share of writes commit and then lose the
  // response (a 500 or a dropped connection).
  chaos?: { failReads: number; lose: number; rnd: () => number };
  addNdr(apiKey: string, overrides?: Partial<NdrItem>): NdrItem; // like POST /v1/sandbox/ndr, without using quota
  afterList?: (apiKey: string) => void;
  beforeWrite?: () => Promise<void>; // tests: hold a write before it commits
  requests: { at: Date; key: string; method: string; path: string; status: number }[];
  close(): Promise<void>;
}

const SLOTS = ["morning", "afternoon", "evening"];
const UNSERVICEABLE = new Set(["110001", "226001", "302001", "400001", "411001", "500001", "560001"]);
const CITIES = [
  ["Mumbai", "400", "hi"], ["Delhi", "110", "hi"], ["Jaipur", "302", "hi"], ["Lucknow", "226", "hi"], ["Patna", "800", "hi"],
  ["Pune", "411", "en"], ["Hyderabad", "500", "en"], ["Bengaluru", "560", "en"], ["Chennai", "600", "ta"], ["Coimbatore", "641", "ta"],
] as const;
const REASONS = [
  ["CUSTOMER_NOT_REACHABLE", ["Phone switched off, no answer at door"]],
  ["ADDRESS_ISSUE", ["Address incomplete, house number missing", "Could not locate, landmark needed", "Pincode mismatch"]],
  ["FUTURE_DELIVERY_REQUESTED", ["Customer asked to come later"]],
  ["CUSTOMER_REFUSED", ["Refused at door", "Customer says not ordered"]],
  ["COD_NOT_READY", ["Customer did not have cash"]],
] as const;
const BRANDS = ["The Souled Store", "Bombay Shaving Co", "boAt", "Lenskart Lite", "Sugar Cosmetics", "Snitch", "Wakefit", "Bewakoof", "Plum", "Mamaearth"];
const ITEMS = ["Trimmer", "Wireless earbuds", "Cotton T-shirt", "Face wash", "Pillow", "Kurta", "Lipstick"];
const FIRST = ["Asha", "Ravi", "Meena", "Arjun", "Divya", "Karthik", "Pooja", "Imran", "Sneha", "Vikram"];
const LAST = ["Verma", "Iyer", "Khan", "Patel", "Reddy", "Singh", "Nair", "Das", "Joshi", "Rao"];
const STREETS = ["MG Road", "Station Road", "Gandhi Nagar", "Civil Lines", "Nehru Street", "Lake View Colony"];

// Synthetic NDRs shaped like ndr_events.jsonl (no real names or phones). The first one is the sandbox clone source.
function seed(prefix: string, count: number, at: Date): NdrItem[] {
  let s = 42; // mulberry32: every tenant gets the same data, like the real sandbox
  const rnd = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)] as T;
  return Array.from({ length: count }, (_, i) => {
    const [city, pin, lang] = i === 0 ? CITIES[0] : pick(CITIES);
    const [reason, remarks] = i === 0 ? REASONS[0] : pick(REASONS);
    return {
      ndr_id: `NDR${prefix}${String(i + 1).padStart(5, "0")}`,
      awb: `DLV${prefix}${100000 + i}`,
      brand: i === 0 ? "Wakefit" : pick(BRANDS),
      reason_code: reason,
      courier_remark: pick(remarks),
      attempt_no: i === 0 ? 2 : 1 + Math.floor(rnd() * 2),
      attempted_at: new Date(at.getTime() - (count - i) * 60_000).toISOString(),
      payment_mode: "COD",
      cod_amount: i === 0 ? 399 : 199 + 50 * Math.floor(rnd() * 30),
      customer: { name: `${pick(FIRST)} ${pick(LAST)}`, phone: String(9_000_000_000 + i * 7919), preferred_language: i === 0 || rnd() < 0.3 ? null : lang },
      address: { line1: `${1 + Math.floor(rnd() * 400)}, ${pick(STREETS)}`, city, pincode: i === 0 ? "400013" : `${pin}0${10 + Math.floor(rnd() * 89)}` },
      items: [{ sku: `SKU${1000 + Math.floor(rnd() * 9000)}`, name: i === 0 ? "Kurta" : pick(ITEMS), qty: 1 }],
    };
  });
}

const shipmentOf = (n: NdrItem): Shipment => ({
  awb: n.awb,
  brand: n.brand,
  status: "NDR",
  payment_mode: n.payment_mode,
  cod_amount: n.cod_amount,
  address: { ...n.address, landmark: null },
  next_attempt: null,
  opted_out: false,
  timeline: [{ at: n.attempted_at, event: "DELIVERY_FAILED", detail: n.reason_code }],
});
const istDay = (now: Date, plus: number) => new Date(now.getTime() + 330 * 60_000 + plus * 86_400_000).toISOString().slice(0, 10);
const hex = () => randomBytes(4).toString("hex").toUpperCase();

// Validates and applies one write. Returns [code, message] for a 422.
function apply(t: Tenant, s: Shipment, op: string, b: Record<string, unknown>, now: Date): [string, string] | undefined {
  const ndr = t.ndrs.find((n) => n.awb === s.awb);
  const event = (name: string, detail: string) => s.timeline.push({ at: now.toISOString(), event: name, detail });
  if (op === "reattempt") {
    const [first, last, date] = [istDay(now, 0), istDay(now, 3), String(b.date ?? "")];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < first || date > last) return ["BAD_DATE", `date must be between ${first} and ${last}`];
    // Probed 24 Dec: a Sunday inside the window. Which check the TMS runs first for a Sunday outside it is unknown.
    if (new Date(`${date}T00:00:00Z`).getUTCDay() === 0) return ["SUNDAY", "No deliveries on Sunday"];
    if (typeof b.slot !== "string" || !SLOTS.includes(b.slot)) return ["BAD_SLOT", "slot must be morning, afternoon or evening"];
    s.status = "REATTEMPT_SCHEDULED";
    s.next_attempt = { date, slot: b.slot };
    if (ndr) t.open.delete(ndr.ndr_id);
    event("REATTEMPT_SCHEDULED", `${date} ${b.slot}${b.note ? `: ${b.note}` : ""}`);
  } else if (op === "address") {
    const line1 = typeof b.line1 === "string" ? b.line1 : "";
    const pincode = typeof b.pincode === "string" ? b.pincode : String(b.pincode ?? "");
    if (line1.length < 5) return ["BAD_ADDRESS", "line1 is required"];
    if (!/^\d{6}$/.test(pincode)) return ["BAD_PINCODE", "pincode must be 6 digits"];
    if (UNSERVICEABLE.has(pincode)) return ["NOT_SERVICEABLE", "We do not deliver to this pincode"];
    s.address = { line1, landmark: typeof b.landmark === "string" ? b.landmark : null, city: typeof b.city === "string" ? b.city : s.address.city, pincode };
    event("ADDRESS_UPDATED", pincode);
  } else if (op === "payment-mode") {
    if (b.mode !== "prepaid") return ["BAD_MODE", "Only prepaid is supported"];
    s.payment_mode = "PREPAID_PENDING";
    s.payment_link = `https://pay.dellivery.example/${s.awb}`;
    event("PAYMENT_LINK_SENT", s.payment_link);
  } else if (op === "rto") {
    s.status = "RTO_CONFIRMED";
    if (ndr) t.open.delete(ndr.ndr_id);
    event("RTO_CONFIRMED", String(b.reason ?? ""));
  } else {
    s.opted_out = true;
    event("CUSTOMER_OPTED_OUT", "");
  }
}

export async function startMockTms(opts: { now?: () => Date; ndrs?: number } = {}): Promise<MockTms> {
  const now = opts.now ?? (() => new Date());
  const count = opts.ndrs ?? 2000;
  const tenants = new Map<string, Tenant>();
  const hung = new Set<ServerResponse>();

  // A sandbox NDR: a copy of the first seeded one with new ids, appended to the last page.
  const clone = (t: Tenant, overrides: Partial<NdrItem> = {}): NdrItem => {
    const n: NdrItem = { ...structuredClone(t.ndrs[0] as NdrItem), ndr_id: `NDRS${hex()}`, awb: `DLVS${hex()}`, attempted_at: now().toISOString(), ...overrides };
    t.ndrs.push(n);
    t.open.add(n.ndr_id);
    t.shipments.set(n.awb, shipmentOf(n));
    return n;
  };

  const addTenant = () => {
    const prefix = randomBytes(2).toString("hex").toUpperCase();
    const key = `mock_${randomBytes(12).toString("hex")}`;
    const ndrs = seed(prefix, count, now());
    tenants.set(key, {
      id: `tnt_${prefix}`,
      key,
      ndrs,
      open: new Set(ndrs.map((n) => n.ndr_id)),
      shipments: new Map(ndrs.map((n) => [n.awb, shipmentOf(n)])),
      replays: new Map(),
      minute: 0,
      used: 0,
    });
    return key;
  };

  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const url = new URL(req.url ?? "/", "http://mock");
    const path = url.pathname;
    const key = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "";
    const log = (status: number) => mock.requests.push({ at: now(), key, method: req.method ?? "", path: path + url.search, status });
    const send = (status: number, json: unknown, headers: Record<string, string> = {}) => {
      log(status);
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(json));
    };
    const err = (status: number, code: string, message: string, headers?: Record<string, string>) => send(status, { error: { code, message } }, headers);
    const raw = Buffer.concat(chunks).toString("utf8");
    let body: Record<string, unknown> | null = {};
    if (raw.trim()) {
      try {
        const parsed = JSON.parse(raw);
        body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
      } catch {
        body = null;
      }
    }

    if (req.method === "POST" && path === "/v1/sandbox/tenants") {
      const apiKey = addTenant();
      return send(201, { tenant_id: tenants.get(apiKey)?.id, api_key: apiKey, ndr_events: count });
    }
    const t = tenants.get(key);
    if (!t) return err(401, "UNAUTHORIZED", "Missing or invalid API key");

    // 30 per key per clock minute; every answered request counts, 500s included.
    const minute = Math.floor(now().getTime() / 60_000);
    if (t.minute !== minute) [t.minute, t.used] = [minute, 0];
    if (t.used >= 30) return err(429, "RATE_LIMITED", "Too many requests", { "retry-after": String(Math.ceil(((minute + 1) * 60_000 - now().getTime()) / 1000)) });
    t.used++;

    if (req.method === "GET") {
      if (mock.fail.reads > 0 || (mock.chaos && mock.chaos.rnd() < mock.chaos.failReads)) {
        if (mock.fail.reads > 0) mock.fail.reads--;
        return err(500, "INTERNAL", "Upstream timeout");
      }
      if (path === "/v1/ndr") {
        const awb = url.searchParams.get("awb");
        if (awb !== null) {
          const n = t.ndrs.find((x) => x.awb === awb);
          return send(200, { data: n ? [{ ...n, status: t.open.has(n.ndr_id) ? "open" : "closed" }] : [], page: 1, per_page: 50, total: n ? 1 : 0, next_page: null });
        }
        const closed = url.searchParams.get("status") === "closed";
        const list = t.ndrs.filter((n) => t.open.has(n.ndr_id) !== closed);
        const perPage = Math.min(50, Math.max(1, Number(url.searchParams.get("per_page")) || 50));
        const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
        send(200, { data: list.slice((page - 1) * perPage, page * perPage), page, per_page: perPage, total: list.length, next_page: page * perPage < list.length ? page + 1 : null });
        mock.afterList?.(key);
        return;
      }
      const ship = /^\/v1\/shipments\/([^/]+)$/.exec(path)?.[1];
      if (ship) {
        const s = t.shipments.get(decodeURIComponent(ship));
        return s ? send(200, s) : err(404, "NOT_FOUND", "No such shipment");
      }
      const pin = /^\/v1\/pincodes\/(\d+)$/.exec(path)?.[1];
      if (pin) return send(200, { pincode: pin, valid: /^\d{6}$/.test(pin), serviceable: /^\d{6}$/.test(pin) && !UNSERVICEABLE.has(pin) });
      return err(404, "NOT_FOUND", "No such route");
    }

    if (req.method === "POST" && path === "/v1/sandbox/ndr") {
      if (!body) return err(400, "BAD_JSON", "Body is not JSON");
      const src = t.ndrs[0] as NdrItem;
      const n = clone(t, {
        reason_code: String(body.reason_code ?? src.reason_code),
        customer: { ...src.customer, name: String(body.customer_name ?? src.customer.name), preferred_language: typeof body.language === "string" ? body.language : null },
      });
      return send(201, n);
    }

    const write = /^\/v1\/shipments\/([^/]+)\/(reattempt|address|payment-mode|rto|opt-out)$/.exec(path);
    if (req.method !== "POST" || !write) return err(404, "NOT_FOUND", "No such route");
    if (!body) return err(400, "BAD_JSON", "Body is not JSON");
    if (mock.beforeWrite) await mock.beforeWrite();
    if (mock.fail.unwritten) {
      mock.fail.unwritten--;
      return err(500, "INTERNAL", "Upstream timeout");
    }
    // A switched-on failure happens after the commit, replays included: the caller can't tell whether it landed.
    const answer = (result: object, replay: boolean) => {
      const c = mock.chaos;
      let mode: "500" | "hang" | "drop" | null = c && c.rnd() < c.lose ? (c.rnd() < 0.5 ? "500" : "drop") : null;
      if (mock.fail.writes > 0) {
        mock.fail.writes--;
        mode = mock.fail.writeMode;
      }
      if (mode) {
        if (mode === "500") return err(500, "INTERNAL", "Upstream timeout");
        log(0);
        if (mode === "hang") return void hung.add(res);
        return void req.socket.destroy();
      }
      send(200, result, replay ? { "idempotent-replay": "true" } : {});
    };
    const idem = req.headers["idempotency-key"];
    const idemKey = typeof idem === "string" ? idem : undefined;
    const stored = idemKey ? t.replays.get(idemKey) : undefined;
    if (stored) return answer(stored, true);
    const s = t.shipments.get(decodeURIComponent(write[1] as string));
    if (!s) return err(404, "NOT_FOUND", "No such shipment");
    const op = write[2] as string;
    if (s.opted_out && op !== "opt-out") return err(409, "OPTED_OUT", "Customer opted out of messages");
    const problem = apply(t, s, op, body, now());
    if (problem) return err(422, ...problem);
    const result = structuredClone({ awb: s.awb, status: s.status, next_attempt: s.next_attempt, address: s.address, payment_mode: s.payment_mode, payment_link: s.payment_link ?? null, opted_out: s.opted_out });
    if (idemKey) t.replays.set(idemKey, result);
    answer(result, false);
  });

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const mock: MockTms = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    addTenant,
    addNdr: (apiKey, overrides) => clone(mock.tenant(apiKey), overrides),
    tenant: (apiKey) => {
      const t = tenants.get(apiKey);
      if (!t) throw new Error("mock: no such tenant");
      return t;
    },
    fail: { reads: 0, writes: 0, writeMode: "500" },
    requests: [],
    close: () =>
      new Promise((r) => {
        for (const res of hung) res.destroy();
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
  return mock;
}
