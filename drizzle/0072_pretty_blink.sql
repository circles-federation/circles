ALTER TABLE "event_series" ADD COLUMN "is_public" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "is_public" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "events_public_idx" ON "events" USING btree ("circle_id","date") WHERE "events"."is_public";