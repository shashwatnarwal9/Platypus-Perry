CREATE TABLE "audit_log" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit_log_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"conversation_id" uuid,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "control_by" text;--> statement-breakpoint
CREATE INDEX "audit_log_conversation_id_at_index" ON "audit_log" USING btree ("conversation_id","at");--> statement-breakpoint
-- Section 11.2: the audit log is append-only, like the timeline.
CREATE FUNCTION audit_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END $$;
--> statement-breakpoint
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();
--> statement-breakpoint
-- Section 12: the console hears about changes through LISTEN/NOTIFY on channel "console". The payload is the
-- conversation id and nothing else; the page refetches what it shows. The argument names the id column.
CREATE FUNCTION notify_console() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  cid text := to_jsonb(NEW) ->> TG_ARGV[0];
BEGIN
  IF cid IS NOT NULL THEN
    PERFORM pg_notify('console', cid);
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- Not on lease or alarm updates: those change nothing the console shows.
CREATE TRIGGER conversations_notify AFTER INSERT OR UPDATE OF phase, control, control_version, control_by, needs_human, outcome, pending_proposal, reminder_sent_at, language, tags, ctx
  ON conversations FOR EACH ROW EXECUTE FUNCTION notify_console('id');
--> statement-breakpoint
CREATE TRIGGER messages_notify AFTER INSERT OR UPDATE ON messages FOR EACH ROW EXECUTE FUNCTION notify_console('conversation_id');
--> statement-breakpoint
CREATE TRIGGER timeline_events_notify AFTER INSERT ON timeline_events FOR EACH ROW EXECUTE FUNCTION notify_console('conversation_id');
--> statement-breakpoint
CREATE TRIGGER tms_operations_notify AFTER INSERT OR UPDATE ON tms_operations FOR EACH ROW EXECUTE FUNCTION notify_console('conversation_id');
