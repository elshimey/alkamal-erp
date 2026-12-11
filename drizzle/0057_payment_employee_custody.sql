-- صرف العهدة النقدية طريق واحد (قرار أحمد 2026-12-11): سند صرف «صرف عهدة» للسائق أو لموظف المكتب،
-- بدل مستند «عهدة نقدية» في الموارد البشرية الذي كان يقيد القيد نفسه بكود منفصل. السندات والقيود القديمة لا تتغير.
ALTER TABLE "public"."payments" ADD COLUMN IF NOT EXISTS "employee_id" bigint REFERENCES "public"."employees"("id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payments_employee_idx" ON "public"."payments" ("employee_id", "payment_date");
--> statement-breakpoint
ALTER TABLE "public"."payments" DROP CONSTRAINT IF EXISTS "payments_kind_refs";
--> statement-breakpoint
ALTER TABLE "public"."payments" ADD CONSTRAINT "payments_kind_refs" CHECK (case "kind" when 'supplier' then "party_id" is not null when 'custody' then ("driver_id" is not null) <> ("employee_id" is not null) end);
