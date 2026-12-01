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
