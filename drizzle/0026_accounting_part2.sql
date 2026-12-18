CREATE TABLE "bill_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bill_id" uuid NOT NULL,
	"date" date NOT NULL,
	"amount_fils" integer NOT NULL,
	"method" "payment_method" NOT NULL,
	"account_id" uuid NOT NULL,
	"reference" text,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"supplier_id" uuid NOT NULL,
	"date" date NOT NULL,
	"due_date" date NOT NULL,
	"description" text NOT NULL,
	"amount_fils" integer NOT NULL,
	"category_id" uuid,
	"account_id" uuid,
	"reference" text,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bills_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "fixed_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"acquired_on" date NOT NULL,
	"cost_fils" integer NOT NULL,
	"life_months" integer NOT NULL,
	"expense_id" uuid,
	"bill_id" uuid,
	"disposed_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fixed_assets_expense_id_unique" UNIQUE("expense_id"),
	CONSTRAINT "fixed_assets_bill_id_unique" UNIQUE("bill_id")
);
--> statement-breakpoint
CREATE TABLE "ledger_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"ref_id" uuid NOT NULL,
	"month" text NOT NULL,
	"amount_fils" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reconciled_lines" (
	"line_id" uuid PRIMARY KEY NOT NULL,
	"reconciliation_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reconciliations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"statement_date" date NOT NULL,
	"statement_balance_fils" integer NOT NULL,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"notes" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppliers_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "year_closings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"year" integer NOT NULL,
	"profit_fils" integer NOT NULL,
	"allocated" boolean DEFAULT false NOT NULL,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "year_closings_year_unique" UNIQUE("year")
);
--> statement-breakpoint
ALTER TABLE "finance_settings" ADD COLUMN "locked_through" date;--> statement-breakpoint
ALTER TABLE "finance_settings" ADD COLUMN "schedules_through" date;--> statement-breakpoint
ALTER TABLE "finance_settings" ADD COLUMN "asset_life_months" integer DEFAULT 12 NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD COLUMN "account_id" uuid;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD COLUMN "bill_id" uuid;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD COLUMN "adjust_reason" text;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD COLUMN "paid_account_id" uuid;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD COLUMN "eos_liability_fils" integer;--> statement-breakpoint
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_bill_id_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."bills"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_account_id_gl_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_category_id_expense_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."expense_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_account_id_gl_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_expense_id_expenses_id_fk" FOREIGN KEY ("expense_id") REFERENCES "public"."expenses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_bill_id_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."bills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciled_lines" ADD CONSTRAINT "reconciled_lines_line_id_journal_lines_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."journal_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciled_lines" ADD CONSTRAINT "reconciled_lines_reconciliation_id_reconciliations_id_fk" FOREIGN KEY ("reconciliation_id") REFERENCES "public"."reconciliations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliations" ADD CONSTRAINT "reconciliations_account_id_gl_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliations" ADD CONSTRAINT "reconciliations_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "year_closings" ADD CONSTRAINT "year_closings_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bill_payments_bill_idx" ON "bill_payments" USING btree ("bill_id");--> statement-breakpoint
CREATE INDEX "bills_supplier_idx" ON "bills" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "bills_due_idx" ON "bills" USING btree ("due_date");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_schedules_uq" ON "ledger_schedules" USING btree ("kind","ref_id","month");--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_account_id_gl_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_bill_id_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."bills"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_paid_account_id_gl_accounts_id_fk" FOREIGN KEY ("paid_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- Closed periods: nothing can be posted on or before the lock date.
CREATE FUNCTION gl_check_period_open() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  locked date;
BEGIN
  -- Closing a year and sharing its profit are what closing is; they are dated inside the closed period.
  IF NEW.source_type IN ('closing', 'allocation') THEN
    RETURN NEW;
  END IF;
  SELECT locked_through INTO locked FROM finance_settings LIMIT 1;
  IF locked IS NOT NULL AND NEW.date <= locked THEN
    RAISE EXCEPTION 'The books are closed up to %; an entry dated % cannot be posted', locked, NEW.date USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER journal_entries_period_open BEFORE INSERT ON journal_entries FOR EACH ROW EXECUTE FUNCTION gl_check_period_open();
--> statement-breakpoint
-- Two ready-made finance roles. "Finance entry" records daily transactions; "Accountant" can also
-- use the accounting tools (chart of accounts, manual entries, reconciliation, closing).
INSERT INTO roles (key, name_en, name_ar, permissions, system) VALUES
  ('finance_entry', 'Finance entry', 'إدخال مالي', ARRAY['finance.view', 'finance.manage', 'invoices.view', 'invoices.manage', 'inventory.view', 'inventory.receive'], false),
  ('accountant', 'Accountant', 'محاسب', ARRAY['finance.view', 'finance.manage', 'finance.accounting', 'invoices.view', 'invoices.manage', 'inventory.view', 'inventory.receive', 'hr.view', 'audit.view'], false)
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
-- Paying PIFSS or an end-of-service amount settles what payroll built up, so these two categories
-- post to the amounts owed instead of to a cost.
INSERT INTO expense_categories (code, name_en, name_ar, kind, sort_order, account_id)
SELECT v.code, v.name_en, v.name_ar, 'operating', 90, (SELECT id FROM gl_accounts WHERE system_key = v.key)
FROM (VALUES
  ('pifss_payment', 'PIFSS payment', 'سداد التأمينات الاجتماعية', 'pifss_payable'),
  ('eos_payment', 'End-of-service payment', 'صرف مكافأة نهاية الخدمة', 'eos_provision')
) AS v(code, name_en, name_ar, key)
WHERE NOT EXISTS (SELECT 1 FROM expense_categories c WHERE c.code = v.code);
