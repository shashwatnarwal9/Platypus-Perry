CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"awb" text NOT NULL,
	"ndr_id" text,
	"phase" text DEFAULT 'awaiting_customer' NOT NULL,
	"control" text DEFAULT 'bot' NOT NULL,
	"control_version" integer DEFAULT 0 NOT NULL,
	"language" text,
	"pending_proposal" jsonb,
	"outcome" text,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ndrs" (
	"tenant_id" uuid NOT NULL,
	"ndr_id" text NOT NULL,
	"awb" text NOT NULL,
	"phone_hash" text NOT NULL,
	"data" jsonb NOT NULL,
	"first_seen_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ndrs_tenant_id_ndr_id_pk" PRIMARY KEY("tenant_id","ndr_id")
);
--> statement-breakpoint
CREATE TABLE "opt_outs" (
	"tenant_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"subject_hash" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "opt_outs_tenant_id_scope_subject_hash_pk" PRIMARY KEY("tenant_id","scope","subject_hash")
);
--> statement-breakpoint
CREATE TABLE "pincode_cache" (
	"pincode" text PRIMARY KEY NOT NULL,
	"valid" boolean NOT NULL,
	"serviceable" boolean NOT NULL,
	"checked_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shipments" (
	"tenant_id" uuid NOT NULL,
	"awb" text NOT NULL,
	"state" jsonb NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "shipments_tenant_id_awb_pk" PRIMARY KEY("tenant_id","awb")
);
--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"key_hash" text NOT NULL,
	"key_enc" text NOT NULL,
	"key_last4" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenants_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
CREATE TABLE "timeline_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "timeline_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"tenant_id" uuid NOT NULL,
	"awb" text NOT NULL,
	"conversation_id" uuid,
	"kind" text NOT NULL,
	"detail" jsonb NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tms_operations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"conversation_id" uuid,
	"proposal_id" uuid NOT NULL,
	"awb" text NOT NULL,
	"op_type" text NOT NULL,
	"body" jsonb NOT NULL,
	"idempotency_key" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"result" jsonb,
	"error" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "tms_operations_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "tms_operations_proposal_id_op_type_unique" UNIQUE("proposal_id","op_type")
);
--> statement-breakpoint
CREATE TABLE "tms_rate" (
	"key_hash" text NOT NULL,
	"minute" timestamp with time zone NOT NULL,
	"used" integer NOT NULL,
	CONSTRAINT "tms_rate_key_hash_minute_pk" PRIMARY KEY("key_hash","minute")
);
--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ndrs" ADD CONSTRAINT "ndrs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_operations" ADD CONSTRAINT "tms_operations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tms_operations" ADD CONSTRAINT "tms_operations_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ndrs_tenant_id_awb_index" ON "ndrs" USING btree ("tenant_id","awb");--> statement-breakpoint
CREATE INDEX "timeline_events_tenant_id_awb_at_index" ON "timeline_events" USING btree ("tenant_id","awb","at");--> statement-breakpoint
CREATE INDEX "tms_operations_status_index" ON "tms_operations" USING btree ("status");