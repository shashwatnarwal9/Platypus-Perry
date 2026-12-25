// The database tables. The first migration holds what the TMS client, ledger and feed reader need; later ones add columns.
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
    contactedAt: ts("contacted_at"), // outreach claimed it, or a conversation started: at most one opener per ndr_id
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

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    awb: text("awb").notNull(),
    ndrId: text("ndr_id"),
    phase: text("phase").notNull().default("awaiting_customer"),
    control: text("control").notNull().default("bot"),
    controlVersion: integer("control_version").notNull().default(0),
    controlBy: text("control_by"), // the desk agent holding control: two can't hold one conversation
    language: text("language"),
    pendingProposal: jsonb("pending_proposal"),
    outcome: text("outcome"),
    source: text("source").notNull(),
    ctx: jsonb("ctx").notNull().default({}), // facts from the TMS, what we last asked, details collected so far
    needsHuman: boolean("needs_human").notNull().default(false),
    needsHumanReason: text("needs_human_reason"),
    tags: text("tags").array().notNull().default([]),
    reminderSentAt: ts("reminder_sent_at"),
    nextActionAt: ts("next_action_at"), // the due job's alarm: reminder, then hand-off
    leaseOwner: text("lease_owner"), // the turn lease: one turn at a time per conversation
    leaseUntil: ts("lease_until"),
    // The Telegram chat this conversation continues in once the customer pressed Start there, and the last
    // message sent to it: the outbox job sends each later bot and desk message, in order. Columns, not ctx: a turn
    // writes ctx whole and would put an older count back.
    telegramChatId: text("telegram_chat_id"),
    telegramSentSeq: integer("telegram_sent_seq").notNull().default(0),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index().on(t.tenantId, t.awb), index().on(t.tenantId, t.ndrId), index().on(t.nextActionAt), index().on(t.telegramChatId)],
);

export const messages = pgTable(
  "messages",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    conversationId: uuid("conversation_id").notNull().references(() => conversations.id),
    seq: integer("seq").notNull(),
    author: text("author", { enum: ["customer", "bot", "desk"] }).notNull(),
    text: text("text").notNull(),
    templateIds: text("template_ids").array(),
    understood: jsonb("understood"), // the reading behind a customer message: intents, gloss_en, which reader
    deliveredAt: ts("delivered_at"), // when a bot message went out (hook response, chat)
    at: ts("at").notNull(),
  },
  (t) => [unique().on(t.conversationId, t.seq)],
);

// One row per LLM request: model, outcome, latency, tokens. Never the text.
export const llmCalls = pgTable("llm_calls", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  conversationId: uuid("conversation_id"),
  model: text("model").notNull(),
  outcome: text("outcome").notNull(), // ok | timeout | 429 | 410 | 5xx | invalid | no_budget | error
  ms: integer("ms").notNull(),
  promptTokens: integer("prompt_tokens"),
  completionTokens: integer("completion_tokens"),
  at: ts("at").notNull(),
});

// A job runs on one Machine at a time.
export const jobLeases = pgTable("job_leases", {
  name: text("name").primaryKey(),
  owner: text("owner").notNull(),
  until: ts("until").notNull(),
});

// The write ledger: one row per TMS write of one confirmed decision.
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
  (t) => [unique().on(t.proposalId, t.opType), index().on(t.status), index().on(t.conversationId)],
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
  (t) => [index().on(t.tenantId, t.awb, t.at), index().on(t.conversationId)],
);

// Ring Rescue: one call per NDR, queued when the reminder goes, for a conversation still silent
// N minutes later. The test person's number is never stored: test_person says to read VOICE_TEST_TO at call time.
// `step` is the prompt the next keypress answers, so a webhook Twilio retries for an older step changes nothing.
export const calls = pgTable(
  "calls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    ndrId: text("ndr_id").notNull(),
    awb: text("awb").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    testPerson: boolean("test_person").notNull().default(false),
    status: text("status").notNull(), // waiting (the test person, before its reminder), queued, dialling, ringing, answered, ended, cancelled
    dueAt: ts("due_at"),
    blocked: text("blocked"), // why a due call isn't dialled: "Sandbox: not dialled"
    providerSid: text("provider_sid"),
    dialledAt: ts("dialled_at"),
    answeredAt: ts("answered_at"),
    endedAt: ts("ended_at"),
    durationS: integer("duration_s"),
    step: integer("step").notNull().default(0),
    misses: integer("misses").notNull().default(0),
    keys: text("keys").array().notNull().default([]),
    offered: jsonb("offered"), // the slots the menu read out: [{ key, date, slot }]
    choice: jsonb("choice"), // the slot picked, waiting for 1 to confirm: { key, date, slot, proposalId }
    outcome: text("outcome"),
    error: text("error"),
    // A number the tester typed: sealed, and wiped by a trigger when the call ends or is
    // cancelled; its keyed hash stays, for the daily caps.
    toSealed: text("to_sealed"),
    toHash: text("to_hash"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [unique().on(t.tenantId, t.ndrId), index().on(t.status, t.dueAt), index().on(t.conversationId)],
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

// Who looked at what. Reveals, takeovers, hand-backs, the desk's messages and writes.
export const auditLog = pgTable(
  "audit_log",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    actor: text("actor").notNull(), // a desk's name ("Desk 3FA2"); rows from before 24 Dec hold an ops email or "demo"
    action: text("action").notNull(),
    conversationId: uuid("conversation_id"),
    detail: jsonb("detail").notNull().default({}),
    at: ts("at").notNull(),
  },
  (t) => [index().on(t.conversationId, t.at)],
);

// A brand's config, per TMS account and the brand string the TMS sends. A brand without a row gets the
// defaults (core/brand.ts). Changes are in audit_log ("brand_config").
export const brandConfigs = pgTable(
  "brand_configs",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    brand: text("brand").notNull(),
    config: jsonb("config").notNull(),
    updatedBy: text("updated_by").notNull(),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.brand] })],
);

export const pincodeCache = pgTable("pincode_cache", {
  pincode: text("pincode").primaryKey(),
  valid: boolean("valid").notNull(),
  serviceable: boolean("serviceable").notNull(),
  checkedAt: ts("checked_at").notNull(),
});
