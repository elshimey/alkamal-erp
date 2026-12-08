-- المطالبة المالية (ملف المختبر 2026-12-08، البند 6): مستند معلوماتي للعميل بما عليه قبل الفاتورة الرسمية:
-- مسودات الفواتير، والشحنات المعتمدة غير المفوترة، ورصيده في الدفتر ودفعاته (قرار أحمد).
-- لا قيد ولا تغيير في حالة أي فاتورة. تُحفظ نسخة مجمّدة برقم CLM وتاريخ، فتُطبع وتُرسل كما كانت.
CREATE TABLE IF NOT EXISTS "customer_claims" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY NOT NULL,
	"number" varchar(30) NOT NULL UNIQUE,
	"claim_date" date NOT NULL,
	"customer_id" bigint NOT NULL REFERENCES "parties"("id"),
	"from_date" date,
	"to_date" date NOT NULL,
	"total" numeric(18, 3) NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_by" bigint REFERENCES "users"("id"),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customer_claims_customer_idx" ON "customer_claims" ("customer_id", "claim_date");
