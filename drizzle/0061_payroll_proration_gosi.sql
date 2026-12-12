-- ملاحظات تجربة الرواتب (2026-12-12): من عُيّن خلال الشهر يُستحق له الأجر بنسبة أيام عمله،
-- ونظام التأمينات الجديد للسعودي المسجل لأول مرة بعد 3 يوليو 2024 (نسبة المعاشات ترتفع كل يوليو حتى 2028).
ALTER TABLE "public"."employees" ADD COLUMN IF NOT EXISTS "gosi_new_law" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "public"."payroll_lines" ADD COLUMN IF NOT EXISTS "work_days" numeric(5, 2) DEFAULT '30' NOT NULL;
--> statement-breakpoint
-- حد قسط السلفة (قرار أحمد 2026-12-12): دون موافقة خطية 10% من الأجر، وبها حتى نصف الأجر لكل الاستقطاعات.
-- مقدم العمولة وسلفة العهدة يطلبهما السائق بنفسه من تطبيقه، فطلبه موافقة منه.
ALTER TABLE "public"."employee_advances" ADD COLUMN IF NOT EXISTS "written_consent" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
UPDATE "public"."employee_advances" a SET "written_consent" = true
WHERE EXISTS (SELECT 1 FROM "public"."commission_advance_requests" r WHERE r."advance_id" = a."id");
