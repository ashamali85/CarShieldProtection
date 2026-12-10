CREATE TYPE "public"."material_note_kind" AS ENUM('wastage', 'sample');--> statement-breakpoint
CREATE TABLE "job_material_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"kind" "material_note_kind" NOT NULL,
	"item_id" uuid,
	"quantity_milli" integer,
	"note" text,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "job_material_notes" ADD CONSTRAINT "job_material_notes_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_material_notes" ADD CONSTRAINT "job_material_notes_item_id_inventory_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inventory_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_material_notes" ADD CONSTRAINT "job_material_notes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_material_notes_job_idx" ON "job_material_notes" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "job_material_notes_created_idx" ON "job_material_notes" USING btree ("created_at");