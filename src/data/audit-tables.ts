// أسماء الجداول في سجل التدقيق: كل جدول باسم عربي، فلا يظهر «purchase_requests» للمستخدم (ملاحظة المختبر 5، 2026-12-04).
// الجداول المصدّرة تأخذ اسم ورقتها من TABLES، والباقي هنا؛ اختبار tests/audit-labels.test.ts يمنع جدولاً جديداً بلا اسم.
export const AUDIT_EXTRA_TABLES: [string, string][] = [
  ["purchase_requests", "طلبات الشراء"], ["purchase_request_lines", "أصناف طلبات الشراء"], ["purchase_orders", "أوامر الشراء"],
  ["purchase_order_lines", "بنود أوامر الشراء"], ["quotations", "عروض الأسعار"], ["quotation_lines", "بنود عروض الأسعار"],
  ["bank_reconciliation_items", "بنود التسوية البنكية"], ["fuel_card_statements", "كشوف بطاقات الوقود"], ["fuel_card_lines", "سطور كشوف الوقود"],
  ["maintenance_types", "أنواع الصيانة"], ["client_ops", "العمليات المحمية من التكرار"], ["daily_jobs", "المهام اليومية"], ["deletion_log", "سجل الحذف"],
  ["cash_transfers", "التحويل بين الحسابات"], ["document_submissions", "وثائق رفعها السائقون"], ["document_types", "أنواع الوثائق"],
  ["invoice_template", "قالب الفاتورة"], ["user_roles", "أدوار المستخدمين"], ["role_permissions", "صلاحيات الأدوار"], ["sessions", "جلسات الدخول"],
  ["party_contacts", "أشخاص الجهات"], ["number_sequences", "تسلسل الأرقام"], ["lookup_values", "القوائم القابلة للإضافة"],
  ["customer_claims", "المطالبات المالية"], ["customer_claim_items", "بنود المطالبات المالية"], ["vehicle_handovers", "محاضر الاستلام والتسليم"], ["vehicle_handover_items", "أدوات المحاضر"], ["waybill_goods", "بضائع الشحنات"],
  ["driver_trip_requests", "رحلات بدأها السائقون"], ["driver_trip_request_stages", "مراحل رحلات السائقين"], ["waybill_price_components", "مكونات سعر الشحنة"],
  ["installment_plans", "جداول الأقساط"], ["installments", "الأقساط"], ["installment_payments", "سداد الأقساط"], ["installment_alert_sends", "تنبيهات الأقساط"],
  ["zatca_settings", "إعدادات الفوترة الإلكترونية"], ["zatca_documents", "مستندات الفوترة الإلكترونية"], ["hr_settings", "إعدادات الموارد البشرية"],
  ["evaluation_criteria", "معايير التقييم"], ["attachments", "المرفقات"], ["user_alert_reads", "قراءة التنبيهات"], ["driver_notifications", "إشعارات السائقين"],
  ["push_subscriptions", "اشتراكات الإشعار الفوري"], ["office_notifications", "إشعارات المكتب"], ["document_alert_sends", "تنبيهات الوثائق المرسلة"],
];
