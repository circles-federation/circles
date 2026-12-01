ALTER TABLE "event_guest_rsvps" ADD COLUMN "code_handle" text;--> statement-breakpoint
CREATE UNIQUE INDEX "event_guest_rsvps_code_handle" ON "event_guest_rsvps" USING btree ("code_handle");