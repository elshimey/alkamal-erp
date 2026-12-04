-- ملاحظة المختبر (2026-12-04): ربط أمر الصيانة بفاتورة مورد مرحّلة لنفس الورشة.
-- الأمر المربوط لا يقيد ذمة ثانية للورشة لأن الفاتورة قيدتها (قرار أحمد: «الربط يلغي دين الأمر»).
ALTER TABLE "maintenance_orders" ADD COLUMN IF NOT EXISTS "purchase_invoice_id" integer REFERENCES "public"."purchase_invoices"("id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "maintenance_orders_purchase_invoice_uq" ON "public"."maintenance_orders" ("purchase_invoice_id") WHERE "purchase_invoice_id" is not null;
