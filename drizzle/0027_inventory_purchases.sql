ALTER TYPE "public"."expense_kind" ADD VALUE 'inventory';--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD COLUMN "expense_id" uuid;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_expense_id_expenses_id_fk" FOREIGN KEY ("expense_id") REFERENCES "public"."expenses"("id") ON DELETE set null ON UPDATE no action;