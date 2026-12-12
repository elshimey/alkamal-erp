-- صرف راتب كل موظف وحده (قرار أحمد 2026-12-11): بعد اعتماد المسير يُصرف لموظف أو أكثر بمبلغ يُكتب افتراضياً برصيده كله
-- ويمكن تقليله فيبقى الباقي في حسابه. كل دفعة قيد واحد. المسيرات المصروفة سابقاً بقيد واحد تُنقل دفعاتها كما هي.
ALTER TABLE "public"."employees" ADD COLUMN IF NOT EXISTS "mobile" varchar(20);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "public"."payroll_payments" (
  "id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  "run_id" bigint NOT NULL REFERENCES "public"."payroll_runs"("id"),
  "employee_id" bigint NOT NULL REFERENCES "public"."employees"("id"),
  "amount" numeric(18, 3) NOT NULL,
  "account_id" bigint NOT NULL REFERENCES "public"."accounts"("id"),
  "payment_date" date NOT NULL,
  "entry_id" bigint REFERENCES "public"."journal_entries"("id"),
  "created_by" bigint REFERENCES "public"."users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "payroll_payments_amount" CHECK ("amount" > 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payroll_payments_run_idx" ON "public"."payroll_payments" ("run_id", "employee_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payroll_payments_employee_idx" ON "public"."payroll_payments" ("employee_id", "payment_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payroll_payments_entry_idx" ON "public"."payroll_payments" ("entry_id");
--> statement-breakpoint
INSERT INTO "public"."payroll_payments" ("run_id", "employee_id", "amount", "account_id", "payment_date", "entry_id", "created_by")
SELECT r."id", l."employee_id", l."net", r."bank_account_id", r."payment_date", r."payment_entry_id", r."approved_by"
FROM "public"."payroll_runs" r
JOIN "public"."payroll_lines" l ON l."run_id" = r."id"
WHERE r."status" = 'paid' AND r."payment_entry_id" IS NOT NULL AND r."bank_account_id" IS NOT NULL AND r."payment_date" IS NOT NULL AND l."net" > 0
  AND NOT EXISTS (SELECT 1 FROM "public"."payroll_payments" p WHERE p."run_id" = r."id");
