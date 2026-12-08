-- ملف المختبر 2026-12-08 (البند 10): بنود الديزل المكررة («مصاريف ديزيل»، «تكلفة الديزيل») بجانب «ديزل» على 5101.
-- الدمج = إيقاف المكرر فلا يظهر في قائمة البنود، ويبقى «ديزل» وحده. المصاريف المسجلة عليها وقيودها لا تتغير.
UPDATE "public"."charge_types" c SET "is_active" = false
FROM "public"."accounts" a
WHERE a."id" = c."cost_account_id" AND a."code" = '5101'
  AND c."is_active" = true
  AND c."name_ar" <> 'ديزل'
  AND (c."name_ar" LIKE '%ديزل%' OR c."name_ar" LIKE '%ديزيل%')
  AND EXISTS (SELECT 1 FROM "public"."charge_types" d WHERE d."name_ar" = 'ديزل' AND d."is_active" = true AND d."cost_account_id" = a."id");
