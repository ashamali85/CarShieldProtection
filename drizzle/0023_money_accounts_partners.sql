CREATE TYPE "public"."money_kind" AS ENUM('bank', 'cash', 'petty_cash', 'prepaid_card', 'credit_card', 'clearing');--> statement-breakpoint
CREATE TABLE "cash_entry_shares" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cash_entry_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"amount_fils" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "partners" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"name_ar" text NOT NULL,
	"ownership_bp" integer NOT NULL,
	"capital_account_id" uuid NOT NULL,
	"current_account_id" uuid NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payment_method_accounts" (
	"method" "payment_method" PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cash_entries" ADD COLUMN "account_id" uuid;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "account_id" uuid;--> statement-breakpoint
ALTER TABLE "gl_accounts" ADD COLUMN "money_kind" "money_kind";--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "account_id" uuid;--> statement-breakpoint
ALTER TABLE "cash_entry_shares" ADD CONSTRAINT "cash_entry_shares_cash_entry_id_cash_entries_id_fk" FOREIGN KEY ("cash_entry_id") REFERENCES "public"."cash_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_entry_shares" ADD CONSTRAINT "cash_entry_shares_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partners" ADD CONSTRAINT "partners_capital_account_id_gl_accounts_id_fk" FOREIGN KEY ("capital_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partners" ADD CONSTRAINT "partners_current_account_id_gl_accounts_id_fk" FOREIGN KEY ("current_account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_method_accounts" ADD CONSTRAINT "payment_method_accounts_account_id_gl_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_entry_shares_entry_partner_uq" ON "cash_entry_shares" USING btree ("cash_entry_id","partner_id");--> statement-breakpoint
ALTER TABLE "cash_entries" ADD CONSTRAINT "cash_entries_account_id_gl_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_account_id_gl_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_account_id_gl_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."gl_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- Money accounts every shop needs. Bank accounts, petty cash and cards are added by the owner.
INSERT INTO gl_accounts (code, name_en, name_ar, type, system_key, money_kind) VALUES
  ('1050', 'Cash in shop', 'النقد في المحل', 'asset', 'cash_on_hand', 'cash'),
  ('1150', 'Customer payments on the way to the bank', 'مدفوعات العملاء في الطريق إلى البنك', 'asset', 'clearing', 'clearing');
--> statement-breakpoint
-- Holds amounts whose proper account the owner has not decided yet, so nothing is left out of the books meanwhile.
INSERT INTO gl_accounts (code, name_en, name_ar, type, system_key) VALUES
  ('1990', 'To be classified', 'بانتظار التصنيف', 'asset', 'unclassified');
