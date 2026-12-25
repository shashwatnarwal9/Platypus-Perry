CREATE INDEX "conversations_tenant_id_ndr_id_index" ON "conversations" USING btree ("tenant_id","ndr_id");--> statement-breakpoint
CREATE INDEX "timeline_events_conversation_id_index" ON "timeline_events" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "tms_operations_conversation_id_index" ON "tms_operations" USING btree ("conversation_id");