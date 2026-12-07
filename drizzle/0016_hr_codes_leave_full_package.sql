ALTER TYPE "public"."service_category" ADD VALUE 'full_package' BEFORE 'other';--> statement-breakpoint
ALTER TABLE "employees" ALTER COLUMN "leave_opening_days" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "employees" ALTER COLUMN "leave_opening_days" DROP NOT NULL;--> statement-breakpoint
-- Annual leave counts from the hire date unless an opening balance was really entered.
UPDATE "employees" SET "leave_opening_days" = NULL WHERE "leave_opening_days" = 0;--> statement-breakpoint
-- Employee numbers start at 101.
ALTER SEQUENCE "employees_code_seq" MINVALUE 101 START WITH 101 RESTART WITH 101;--> statement-breakpoint
SELECT setval('"employees_code_seq"', greatest((SELECT coalesce(max("code"), 0) FROM "employees") + 1, 101), false);
