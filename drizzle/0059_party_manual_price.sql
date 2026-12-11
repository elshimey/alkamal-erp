-- «يُسمح بالسعر اليدوي دون عقد» في بطاقة العميل (قرار أحمد 2026-12-11): العميل الذي يُسعَّر يدوياً كل مرة لا تُمنع
-- شحنته بـ«لا يوجد عقد ساري» ولا يُطلب سبب تجاوز. يغيّرها فقط من له صلاحية «تجاوز الضوابط». الافتراضي لا.
ALTER TABLE "public"."parties" ADD COLUMN IF NOT EXISTS "allow_manual_price" boolean NOT NULL DEFAULT false;
