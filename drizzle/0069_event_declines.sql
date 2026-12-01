CREATE TABLE "event_declines" (
	"event_id" text NOT NULL,
	"member_id" integer NOT NULL,
	"message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_declines_event_id_member_id_pk" PRIMARY KEY("event_id","member_id")
);
--> statement-breakpoint
ALTER TABLE "event_guest_rsvps" ADD COLUMN "declined" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "event_guest_rsvps" ADD COLUMN "message" text;--> statement-breakpoint
ALTER TABLE "event_guest_rsvps" ADD COLUMN "pending_declined" boolean;--> statement-breakpoint
ALTER TABLE "event_guest_rsvps" ADD COLUMN "pending_message" text;--> statement-breakpoint
ALTER TABLE "event_declines" ADD CONSTRAINT "event_declines_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_declines" ADD CONSTRAINT "event_declines_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;