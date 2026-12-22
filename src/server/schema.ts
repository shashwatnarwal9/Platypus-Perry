// Section 7 tables. Phase 1 holds what the TMS client, ledger and feed reader need; later phases add columns.
import { bigint, boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const tenants = pgTable("tenants", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind", { enum: ["live", "eval"] }).notNull(),
  keyHash: text("key_hash").notNull().unique(),
  keyEnc: text("key_enc").notNull(), // AES-256-GCM, see crypto.ts
  keyLast4: text("key_last4").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

// The feed as received.
export const ndrs = pgTable(
  "ndrs",
  {
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    ndrId: text("ndr_id").notNull(),
    awb: text("awb").notNull(),
    phoneHash: text("phone_hash").notNull(),
    data: jsonb("data").notNull(),
    firstSeenAt: ts("first_seen_at").notNull(),
    lastSeenAt: ts("last_seen_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.ndrId] }), index().on(t.tenantId, t.awb)],
);

// Last known TMS state, timeline included.
export const shipments = pgTable(
  "shipments",
  {
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    awb: text("awb").notNull(),
    state: jsonb("state").notNull(),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.awb] })],
);

export const conversations = pgTable("conversations", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
  awb: text("awb").notNull(),
  ndrId: text("ndr_id"),
  phase: text("phase").notNull().default("awaiting_customer"),
  control: text("control").notNull().default("bot"),
  controlVersion: integer("control_version").notNull().default(0),
  language: text("language"),
  pendingProposal: jsonb("pending_proposal"),
  outcome: text("outcome"),
  source: text("source").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

// The write ledger (section 8): one row per TMS write of one confirmed decision.
export const tmsOperations = pgTable(
  "tms_operations",
  {
    id: uuid("id").primaryKey(), // operation_id
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    conversationId: uuid("conversation_id").references(() => conversations.id),
    proposalId: uuid("proposal_id").notNull(),
    awb: text("awb").notNull(),
    opType: text("op_type").notNull(),
    body: jsonb("body").notNull(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    status: text("status").notNull().default("pending"), // pending | done | noop | reconciled | failed
    attempts: integer("attempts").notNull().default(0),
    result: jsonb("result"),
    error: text("error"),
    createdAt: ts("created_at").notNull(),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [unique().on(t.proposalId, t.opType), index().on(t.status)],
);

// Every event. A trigger (migration 0001) rejects UPDATE and DELETE.
export const timelineEvents = pgTable(
  "timeline_events",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    tenantId: uuid("tenant_id").notNull(),
    awb: text("awb").notNull(),
    conversationId: uuid("conversation_id"),
    kind: text("kind").notNull(),
    detail: jsonb("detail").notNull(),
    at: ts("at").notNull(),
  },
  (t) => [index().on(t.tenantId, t.awb, t.at)],
);

export const optOuts = pgTable(
  "opt_outs",
  {
    tenantId: uuid("tenant_id").notNull(),
    scope: text("scope", { enum: ["phone", "awb"] }).notNull(),
    subjectHash: text("subject_hash").notNull(),
    at: ts("at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.scope, t.subjectHash] })],
);

export const tmsRate = pgTable(
  "tms_rate",
  {
    keyHash: text("key_hash").notNull(),
    minute: ts("minute").notNull(),
    used: integer("used").notNull(),
  },
  (t) => [primaryKey({ columns: [t.keyHash, t.minute] })],
);

export const pincodeCache = pgTable("pincode_cache", {
  pincode: text("pincode").primaryKey(),
  valid: boolean("valid").notNull(),
  serviceable: boolean("serviceable").notNull(),
  checkedAt: ts("checked_at").notNull(),
});
