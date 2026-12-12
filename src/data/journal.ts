// مصادر القيود الآلية: اسم المستند ورابط فتحه
export const ENTRY_SOURCES: Record<string, { label: string; href?: (id: number) => string }> = {
  sales_invoice: { label: "فاتورة مبيعات", href: (id) => `/invoices?open=${id}` },
  receipt: { label: "سند قبض", href: (id) => `/receipts?open=${id}` },
  adjustment_note: { label: "إشعار دائن/مدين" },
  purchase_invoice: { label: "فاتورة مورد", href: (id) => `/purchases?open=${id}` },
  expense: { label: "مصروف", href: () => "/expenses" },
  payment: { label: "سند صرف", href: () => "/payments" },
  waybill: { label: "شحنة", href: (id) => `/waybills/${id}` },
  waybill_charge: { label: "مصروف على شحنة" },
  maintenance_order: { label: "أمر صيانة", href: (id) => `/maintenance/${id}` },
  payroll_run: { label: "مسير رواتب", href: (id) => `/payroll/${id}` },
  payroll_payment: { label: "صرف رواتب", href: (id) => `/payroll/${id}` },
  payroll_pay: { label: "صرف رواتب", href: (id) => `/go/src/payroll_pay/${id}` },
  employee_advance: { label: "سلفة موظف", href: () => "/payroll/advances" },
  traffic_violation: { label: "مخالفة مرورية", href: (id) => `/violations?open=${id}` },
  violation_payment: { label: "سداد مخالفة", href: () => "/violations" },
  fixed_asset: { label: "اقتناء أصل", href: (id) => `/fixed-assets?open=${id}` },
  depreciation: { label: "إهلاك أصول", href: () => "/fixed-assets" },
  custody: { label: "عهدة موظف", href: (id) => `/hr/custody?open=${id}` },
  custody_close: { label: "تسوية عهدة", href: (id) => `/hr/custody?open=${id}` },
  asset_disposal: { label: "استبعاد أصل", href: (id) => `/fixed-assets?open=${id}` },
  invoice_charge: { label: "مصروف على فاتورة", href: (id) => `/invoices/${id}` },
  stock_doc: { label: "مستند مخزني", href: (id) => `/inventory/docs?open=${id}` },
  cash_transfer: { label: "تحويل بين الحسابات", href: () => "/transfers" },
  installment_cost: { label: "تكلفة تمويل قسط", href: () => "/payments/installments" },
  installment_payoff: { label: "سداد مبكر للأقساط", href: () => "/payments/installments" },
  installment_reclass: { label: "إعادة تصنيف قرض", href: () => "/payments/installments" },
  installment_reclass_reversal: { label: "عكس إعادة تصنيف قرض", href: () => "/payments/installments" },
  revenue_accrual: { label: "إيراد مستحق غير مفوتر", href: () => "/periods" },
  revenue_accrual_reversal: { label: "عكس إيراد مستحق", href: () => "/periods" },
  year_close: { label: "إقفال السنة", href: () => "/periods" },
  ecl: { label: "مخصص ديون مشكوك فيها", href: () => "/ecl" },
  opening_balance: { label: "رصيد افتتاحي", href: () => "/bank-accounts" },
  fuel_card_line: { label: "ديزل بطاقة وقود", href: () => "/fuel-cards" },
  bank_reconciliation_item: { label: "تسوية بنكية" },
  advance_apply: { label: "تطبيق دفعة مقدمة" },
};

/** اسم مصدر القيد بالعربي دائماً (لا يظهر رمز إنجليزي لمستخدم). */
export const sourceLabel = (type: string | null | undefined) => (!type ? "يدوي" : (ENTRY_SOURCES[type]?.label ?? "مستند آلي"));

/** تبويبات القيود حسب المصدر (ملاحظة العميل التجريبي): كل مصدر في مجموعة واحدة، واختبار يمنع مصدراً بلا مجموعة. */
export const ENTRY_SOURCE_GROUPS: Record<string, { label: string; sources: string[] }> = {
  sales: { label: "المبيعات والتحصيل", sources: ["sales_invoice", "receipt", "adjustment_note", "invoice_charge", "advance_apply", "revenue_accrual", "revenue_accrual_reversal", "ecl"] },
  purchases: { label: "المشتريات والمصروفات", sources: ["purchase_invoice", "expense", "payment", "waybill_charge", "fuel_card_line", "installment_cost", "installment_payoff", "installment_reclass", "installment_reclass_reversal"] },
  fleet: { label: "الشحنات والأسطول", sources: ["waybill", "maintenance_order", "traffic_violation", "violation_payment"] },
  payroll: { label: "الرواتب والعهد", sources: ["payroll_run", "payroll_payment", "payroll_pay", "employee_advance", "custody", "custody_close"] },
  assets: { label: "الأصول والمخزون", sources: ["fixed_asset", "depreciation", "asset_disposal", "stock_doc"] },
  banks: { label: "البنوك والإقفال", sources: ["cash_transfer", "bank_reconciliation_item", "opening_balance", "year_close"] },
};

export const ENTRY_KINDS = { manual: "قيود يدوية", auto: "قيود آلية من المستندات", draft: "مسودات" } as const;
export const ENTRY_STATUS = {
  draft: { label: "مسودة", tone: "gray" },
  pending: { label: "بانتظار الاعتماد", tone: "amber" },
  posted: { label: "مرحّل", tone: "green" },
} as const;
