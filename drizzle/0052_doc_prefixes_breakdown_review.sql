-- ملاحظات العميل التجريبي (2026-12-01)
-- 1) بادئة لكل نوع مستند: التسويات البنكية كانت BR مثل بلاغات الأعطال، وطلبات الشراء PR مثل مسيرات الرواتب.
--    التسويات تصير REC والطلبات PRQ، والرقم القديم يبقى في legacy_number فيفتحه /go/ بالرقم القديم أيضاً.
ALTER TABLE "bank_reconciliations" ADD COLUMN IF NOT EXISTS "legacy_number" varchar(30);
--> statement-breakpoint
UPDATE "bank_reconciliations" SET "legacy_number" = "number", "number" = 'REC' || substr("number", 3) WHERE "number" LIKE 'BR-%';
--> statement-breakpoint
UPDATE "number_sequences" SET "prefix" = 'REC' WHERE "doc_type" = 'bank_reconciliation';
--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD COLUMN IF NOT EXISTS "legacy_number" varchar(30);
--> statement-breakpoint
UPDATE "purchase_requests" SET "legacy_number" = "number", "number" = 'PRQ' || substr("number", 3) WHERE "number" LIKE 'PR-%';
--> statement-breakpoint
UPDATE "number_sequences" SET "prefix" = 'PRQ' WHERE "doc_type" = 'purchase_request';
--> statement-breakpoint
-- 2) بلاغ العطل: المراجعة والاعتماد بوقتين وملاحظتين منفصلين
ALTER TABLE "breakdown_requests" ADD COLUMN IF NOT EXISTS "reviewed_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "breakdown_requests" ADD COLUMN IF NOT EXISTS "approved_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "breakdown_requests" ADD COLUMN IF NOT EXISTS "review_note" text;
--> statement-breakpoint
ALTER TABLE "breakdown_requests" ADD COLUMN IF NOT EXISTS "approval_note" text;
--> statement-breakpoint
-- 3) مسير الرواتب: عمولات أشهر سابقة لم يصرفها أي مسير تدخل المسير التالي وتظهر منفصلة
ALTER TABLE "payroll_lines" ADD COLUMN IF NOT EXISTS "carried_commissions" numeric(18, 3) DEFAULT '0' NOT NULL;
--> statement-breakpoint
-- 4) حساب ذمة الجهة يُختار في بطاقتها (فارغ = حسب الدور): ورشة أو مورد مسجل محطة وقود لا تختلط ذمته بالديزل على 2103
ALTER TABLE "parties" ADD COLUMN IF NOT EXISTS "payable_code" varchar(4);
--> statement-breakpoint
-- 5) الصيانة الدورية بالكيلومتر (ملاحظة العميل التجريبي 14): الخطة بالأيام أو بالكيلومتر أو بهما، والعداد يكتبه المكتب عند اعتماد الشحنة
ALTER TABLE "maintenance_plans" ADD COLUMN IF NOT EXISTS "interval_km" integer;
--> statement-breakpoint
ALTER TABLE "maintenance_plans" ADD COLUMN IF NOT EXISTS "last_done_km" integer;
--> statement-breakpoint
ALTER TABLE "maintenance_plans" ALTER COLUMN "interval_days" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "maintenance_plans" DROP CONSTRAINT IF EXISTS "maintenance_plans_interval";
--> statement-breakpoint
ALTER TABLE "maintenance_plans" ADD CONSTRAINT "maintenance_plans_interval" CHECK ("maintenance_plans"."interval_days" is null or "maintenance_plans"."interval_days" between 1 and 3650);
--> statement-breakpoint
ALTER TABLE "maintenance_plans" ADD CONSTRAINT "maintenance_plans_interval_km" CHECK ("maintenance_plans"."interval_km" is null or "maintenance_plans"."interval_km" between 100 and 1000000);
--> statement-breakpoint
ALTER TABLE "maintenance_plans" ADD CONSTRAINT "maintenance_plans_has_interval" CHECK ("maintenance_plans"."interval_days" is not null or "maintenance_plans"."interval_km" is not null);
