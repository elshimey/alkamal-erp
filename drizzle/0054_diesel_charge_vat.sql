-- طلب أحمد (2026-12-08): الديزل من قسم «المصاريف» في الشحنة والفاتورة يُقيد على تكلفة الديزل 5101
-- فيظهر في ربحية المركبة والسائق، مع فصل ضريبة المدخلات (1108) بدل تحميلها على التكلفة.
ALTER TABLE "public"."waybill_expenses" ADD COLUMN IF NOT EXISTS "vat_amount" numeric(18, 3) DEFAULT '0' NOT NULL;
--> statement-breakpoint
-- نوع الضريبة الافتراضي لكل بند مصروف (15 أو 0)، ويُغيَّر في السطر نفسه
ALTER TABLE "public"."charge_types" ADD COLUMN IF NOT EXISTS "vat_rate" numeric(5, 2) DEFAULT '0' NOT NULL;
--> statement-breakpoint
INSERT INTO "public"."charge_types" ("name_ar", "revenue_account_id", "cost_account_id", "vat_rate")
SELECT 'ديزل', (SELECT "id" FROM "public"."accounts" WHERE "code" = '4103'), a."id", 15
FROM "public"."accounts" a WHERE a."code" = '5101'
ON CONFLICT ("name_ar") DO UPDATE SET "cost_account_id" = EXCLUDED."cost_account_id", "vat_rate" = 15, "is_active" = true;
--> statement-breakpoint
-- بنود الديزل التي أضافها العملاء بأنفسهم («مصاريف ديزيل»، «تكلفة الديزيل») كانت على 5104 فلا تظهر في عمود الديزل:
-- تُوجَّه إلى 5101 من الآن. القيود المرحّلة سابقاً لا تتغير (تُصحح بإعادة التصنيف إن أراد المستخدم).
UPDATE "public"."charge_types" SET "cost_account_id" = a."id", "vat_rate" = 15
FROM "public"."accounts" a
WHERE a."code" = '5101' AND ("charge_types"."name_ar" LIKE '%ديزل%' OR "charge_types"."name_ar" LIKE '%ديزيل%')
  AND "charge_types"."cost_account_id" IS DISTINCT FROM a."id";
