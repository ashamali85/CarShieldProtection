CREATE TYPE "public"."gl_account_type" AS ENUM('asset', 'liability', 'equity', 'revenue', 'expense');--> statement-breakpoint
CREATE TABLE "gl_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name_en" text NOT NULL,
	"name_ar" text NOT NULL,
	"type" "gl_account_type" NOT NULL,
	"system_key" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gl_accounts_code_unique" UNIQUE("code"),
	CONSTRAINT "gl_accounts_system_key_unique" UNIQUE("system_key")
);
--> statement-breakpoint
CREATE TABLE "journal_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"date" date NOT NULL,
	"memo" text,
	"source_type" text DEFAULT 'manual' NOT NULL,
	"source_id" uuid,
	"reverses_id" uuid,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_entries_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "journal_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"account_id" uuid NOT NULL,
	"debit_fils" integer DEFAULT 0 NOT NULL,
	"credit_fils" integer DEFAULT 0 NOT NULL,
	"memo" text,
	CONSTRAINT "journal_lines_one_side" CHECK ("journal_lines"."debit_fils" >= 0 and "journal_lines"."credit_fils" >= 0 and ("journal_lines"."debit_fils" > 0) <> ("journal_lines"."credit_fils" > 0))
);
--> statement-breakpoint
ALTER TABLE "expense_categories" ADD COLUMN "account_id" uuid;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_entry_id_journal_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_account_id_gl_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "journal_entries_date_idx" ON "journal_entries" USING btree ("date");--> statement-breakpoint
CREATE INDEX "journal_entries_source_idx" ON "journal_entries" USING btree ("source_type","source_id");--> statement-breakpoint
CREATE INDEX "journal_lines_entry_idx" ON "journal_lines" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "journal_lines_account_idx" ON "journal_lines" USING btree ("account_id");--> statement-breakpoint
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_account_id_gl_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- An entry's debits must equal its credits. Checked when the statement or transaction that wrote the lines finishes.
CREATE FUNCTION gl_check_entry_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  eid uuid;
  d bigint;
  c bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN eid := OLD.entry_id; ELSE eid := NEW.entry_id; END IF;
  SELECT coalesce(sum(debit_fils), 0), coalesce(sum(credit_fils), 0) INTO d, c FROM journal_lines WHERE entry_id = eid;
  IF d <> c THEN
    RAISE EXCEPTION 'Journal entry % is not balanced: debits % fils, credits % fils', eid, d, c USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_lines_balanced AFTER INSERT ON journal_lines DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gl_check_entry_balanced();
--> statement-breakpoint
-- Posted lines are permanent: a correction is a reversing entry, never an edit.
CREATE FUNCTION gl_lines_are_permanent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Journal lines cannot be changed or deleted; post a reversing entry instead' USING ERRCODE = '23514';
END $$;
--> statement-breakpoint
CREATE TRIGGER journal_lines_permanent BEFORE UPDATE OR DELETE ON journal_lines FOR EACH ROW EXECUTE FUNCTION gl_lines_are_permanent();
--> statement-breakpoint
-- The standard chart of accounts. Bank and cash accounts (10xx–11xx) are created by the owner.
INSERT INTO gl_accounts (code, name_en, name_ar, type, system_key) VALUES
  ('1200', 'Accounts receivable (customers)', 'ذمم مدينة (العملاء)', 'asset', 'receivable'),
  ('1300', 'Inventory', 'المخزون', 'asset', 'inventory'),
  ('1400', 'Prepaid expenses', 'مصروفات مدفوعة مقدماً', 'asset', 'prepaid'),
  ('1450', 'Security deposits paid', 'تأمينات مدفوعة', 'asset', 'deposits'),
  ('1500', 'Equipment & tools', 'معدات وأدوات', 'asset', 'fixed_assets'),
  ('1590', 'Accumulated depreciation', 'مجمع الاستهلاك', 'asset', 'accumulated_depreciation'),
  ('2000', 'Accounts payable (suppliers)', 'ذمم دائنة (الموردون)', 'liability', 'payable'),
  ('2100', 'Accrued expenses', 'مصروفات مستحقة', 'liability', 'accrued_expenses'),
  ('2200', 'Accrued salaries', 'رواتب مستحقة', 'liability', 'accrued_salaries'),
  ('2210', 'PIFSS payable', 'اشتراكات التأمينات المستحقة', 'liability', 'pifss_payable'),
  ('2300', 'End-of-service provision', 'مخصص مكافأة نهاية الخدمة', 'liability', 'eos_provision'),
  ('2500', 'Loans payable', 'قروض', 'liability', 'loans'),
  ('3000', 'Partners'' capital', 'رأس مال الشركاء', 'equity', 'capital'),
  ('3100', 'Partners'' current accounts', 'الحسابات الجارية للشركاء', 'equity', 'partner_current'),
  ('3900', 'Retained earnings', 'أرباح مرحّلة', 'equity', 'retained_earnings'),
  ('3950', 'Opening balances', 'أرصدة افتتاحية', 'equity', 'opening_balances'),
  ('4000', 'Service revenue', 'إيرادات الخدمات', 'revenue', 'sales'),
  ('4050', 'Discounts given', 'خصومات ممنوحة', 'revenue', 'discounts'),
  ('4900', 'Other income', 'إيرادات أخرى', 'revenue', 'other_income'),
  ('5000', 'Cost of materials used', 'تكلفة المواد المستخدمة', 'expense', 'cogs'),
  ('5100', 'Stock loss & wastage', 'فاقد وتالف المخزون', 'expense', 'stock_loss'),
  ('6000', 'Salaries & wages', 'الرواتب والأجور', 'expense', 'salaries'),
  ('6010', 'Employer PIFSS', 'حصة صاحب العمل في التأمينات', 'expense', 'pifss_expense'),
  ('6020', 'End-of-service expense', 'مصروف مكافأة نهاية الخدمة', 'expense', 'eos_expense'),
  ('6900', 'Depreciation', 'الاستهلاك', 'expense', 'depreciation');
--> statement-breakpoint
-- Every running-cost category becomes an expense account (6100, 6110, …). Petty cash and the prepaid
-- Visa are money accounts, not expenses, so they get no expense account here.
WITH numbered AS (
  SELECT id, name_en, name_ar, row_number() OVER (ORDER BY sort_order, name_en, id) AS rn
  FROM expense_categories
  WHERE kind = 'operating' AND code NOT LIKE 'petty_cash%' AND code NOT LIKE 'visa_payment%'
), made AS (
  INSERT INTO gl_accounts (code, name_en, name_ar, type)
  SELECT (6090 + rn * 10)::text, name_en, name_ar, 'expense' FROM numbered
  RETURNING id, code
)
UPDATE expense_categories c SET account_id = made.id
FROM numbered JOIN made ON made.code = (6090 + numbered.rn * 10)::text
WHERE c.id = numbered.id;
--> statement-breakpoint
-- Equipment is a fixed asset and film rolls are inventory. Other asset-type categories wait for the owner's decision.
UPDATE expense_categories SET account_id = (SELECT id FROM gl_accounts WHERE system_key = 'fixed_assets') WHERE code = 'equipment';
--> statement-breakpoint
UPDATE expense_categories SET account_id = (SELECT id FROM gl_accounts WHERE system_key = 'inventory') WHERE code LIKE 'rolls%';
