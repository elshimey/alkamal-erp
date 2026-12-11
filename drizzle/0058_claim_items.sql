-- المطالبة المالية حسب العميل (قرار أحمد 2026-12-11): يختار بنوداً مفتوحة (فواتير صادرة غير مسددة، مسودات، شحنات
-- معتمدة غير مفوترة) فتُحفظ بنوداً للمطالبة، ولكل مطالبة حالة: أُرسلت، مستبدلة بنسخة جديدة، ملغاة. البند يتبع شحناته
-- (waybill_ids) فالشحنة المطالب بها تبقى معلّمة بعد أن تصير مسودة ثم فاتورة. لا مفاتيح أجنبية للفاتورة والشحنة لأن
-- المسودة أو الشحنة قد تُحذف ويبقى السجل. المطالبات القديمة بالتواريخ تبقى كما هي «أُرسلت» بلا بنود.
ALTER TABLE "public"."customer_claims" ADD COLUMN IF NOT EXISTS "status" varchar(20) NOT NULL DEFAULT 'sent';
--> statement-breakpoint
ALTER TABLE "public"."customer_claims" ADD COLUMN IF NOT EXISTS "replaced_by_id" bigint REFERENCES "public"."customer_claims"("id");
--> statement-breakpoint
ALTER TABLE "public"."customer_claims" ADD COLUMN IF NOT EXISTS "cancelled_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "public"."customer_claims" ADD COLUMN IF NOT EXISTS "cancelled_by" bigint REFERENCES "public"."users"("id");
--> statement-breakpoint
ALTER TABLE "public"."customer_claims" DROP CONSTRAINT IF EXISTS "customer_claims_status";
--> statement-breakpoint
ALTER TABLE "public"."customer_claims" ADD CONSTRAINT "customer_claims_status" CHECK ("status" in ('sent', 'replaced', 'cancelled'));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "public"."customer_claim_items" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
	"claim_id" bigint NOT NULL REFERENCES "public"."customer_claims"("id") ON DELETE CASCADE,
	"kind" varchar(10) NOT NULL,
	"invoice_id" bigint,
	"waybill_ids" bigint[] NOT NULL DEFAULT '{}',
	"number" varchar(30) NOT NULL,
	"doc_date" date NOT NULL,
	"amount" numeric(18, 3) NOT NULL,
	"rejected_at" timestamp with time zone,
	"reject_reason" text,
	"rejected_by" bigint REFERENCES "public"."users"("id"),
	CONSTRAINT "customer_claim_items_kind" CHECK ("kind" in ('invoice', 'draft', 'waybill'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customer_claim_items_claim_idx" ON "public"."customer_claim_items" ("claim_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customer_claim_items_invoice_idx" ON "public"."customer_claim_items" ("invoice_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customer_claim_items_waybills_idx" ON "public"."customer_claim_items" USING gin ("waybill_ids");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customer_claims_status_idx" ON "public"."customer_claims" ("customer_id", "status");
