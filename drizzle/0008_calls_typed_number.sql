ALTER TABLE "calls" ADD COLUMN "to_sealed" text;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "to_hash" text;--> statement-breakpoint
-- A number the tester typed is kept only until its call is over: ending or cancelling the call wipes it, on every path.
CREATE FUNCTION calls_forget_number() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('ended', 'cancelled') THEN
    NEW.to_sealed := NULL;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER calls_forget_number BEFORE INSERT OR UPDATE ON calls FOR EACH ROW EXECUTE FUNCTION calls_forget_number();
