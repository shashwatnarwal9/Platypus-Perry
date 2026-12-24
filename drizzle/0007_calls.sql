CREATE TABLE "calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"ndr_id" text NOT NULL,
	"awb" text NOT NULL,
	"conversation_id" uuid NOT NULL,
	"test_person" boolean DEFAULT false NOT NULL,
	"status" text NOT NULL,
	"due_at" timestamp with time zone,
	"blocked" text,
	"provider_sid" text,
	"dialled_at" timestamp with time zone,
	"answered_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"duration_s" integer,
	"step" integer DEFAULT 0 NOT NULL,
	"misses" integer DEFAULT 0 NOT NULL,
	"keys" text[] DEFAULT '{}' NOT NULL,
	"offered" jsonb,
	"choice" jsonb,
	"outcome" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calls_tenant_id_ndr_id_unique" UNIQUE("tenant_id","ndr_id")
);
--> statement-breakpoint
CREATE INDEX "calls_status_due_at_index" ON "calls" USING btree ("status","due_at");--> statement-breakpoint
CREATE INDEX "calls_conversation_id_index" ON "calls" USING btree ("conversation_id");--> statement-breakpoint
-- The console hears every change to a call, like the conversations it belongs to (migration 0004).
CREATE TRIGGER calls_notify AFTER INSERT OR UPDATE ON calls FOR EACH ROW EXECUTE FUNCTION notify_console('conversation_id');
