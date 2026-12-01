ALTER TYPE "public"."circle_type" ADD VALUE 'federation';--> statement-breakpoint
CREATE TABLE "circle_proposal_deciders" (
	"proposal_id" text NOT NULL,
	"circle_id" text NOT NULL,
	"stage" integer NOT NULL,
	"released_at" timestamp with time zone,
	"closes_at" timestamp with time zone,
	"passed_at" timestamp with time zone,
	CONSTRAINT "circle_proposal_deciders_proposal_id_circle_id_pk" PRIMARY KEY("proposal_id","circle_id"),
	CONSTRAINT "circle_proposal_deciders_stage" CHECK ("circle_proposal_deciders"."stage" in (1, 2))
);
--> statement-breakpoint
ALTER TABLE "circle_proposal_deciders" ADD CONSTRAINT "circle_proposal_deciders_proposal_id_circle_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."circle_proposals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "circle_proposal_deciders" ADD CONSTRAINT "circle_proposal_deciders_circle_id_circles_id_fk" FOREIGN KEY ("circle_id") REFERENCES "public"."circles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "circle_proposal_deciders_circle_idx" ON "circle_proposal_deciders" USING btree ("circle_id");