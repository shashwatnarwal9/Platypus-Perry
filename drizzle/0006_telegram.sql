ALTER TABLE "conversations" ADD COLUMN "telegram_chat_id" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "telegram_sent_seq" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "conversations_telegram_chat_id_index" ON "conversations" USING btree ("telegram_chat_id");