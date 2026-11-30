-- قواعد السرعة: فهرس على أعمدة التصفية والترتيب في طلبات وأوامر الشراء (تبويبات الحالات والصفحات من 100 سطر).
CREATE INDEX IF NOT EXISTS "purchase_requests_status_idx" ON "purchase_requests" ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_requests_date_idx" ON "purchase_requests" ("request_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_orders_status_idx" ON "purchase_orders" ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_orders_date_idx" ON "purchase_orders" ("order_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_orders_supplier_idx" ON "purchase_orders" ("supplier_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_orders_invoice_idx" ON "purchase_orders" ("purchase_invoice_id");
