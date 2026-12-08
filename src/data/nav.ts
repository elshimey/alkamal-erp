import type { IconName } from "@/components/icons";
import type { Entity } from "@/lib/permissions";
import { REPORT_GROUPS } from "@/data/reports";

// أقسام القائمة الجانبية، ويستخدمها البحث الشامل أيضاً (ترتيب أحمد 2026-11-22: التقارير ثانياً، الصيانة قسم مستقل،
// جهات الاتصال في المحاسبة، إشعارات العملاء في المبيعات وإشعارات الموردين في المشتريات).
// sec: عنوان صغير داخل القسم يبدأ عنده هذا البند وما بعده حتى عنوان آخر.
export type NavItem = { href: string; label: string; icon: IconName; entity?: Entity; sec?: string };
export const NAV: { title: string; icon: IconName; items: NavItem[] }[] = [
  { title: "الرئيسية",
    icon: "home", items: [{ href: "/", label: "لوحة القيادة", icon: "home" }] },
  {
    title: "التقارير",
    icon: "chart",
    items: [
      { href: "/reports/income", label: "قائمة الدخل", icon: "chart", entity: "financial_reports", sec: "الأهم" },
      { href: "/reports/balance-sheet", label: "المركز المالي", icon: "tree", entity: "financial_reports", sec: "الأهم" },
      { href: "/reports/fleet-profit", label: "ربحية المركبات والسائقين", icon: "truck", entity: "financial_reports", sec: "الأهم" },
      { href: "/reports/party-balances", label: "أرصدة العملاء والموردين", icon: "people", entity: "financial_reports", sec: "الأهم" },
      { href: "/reports/aging", label: "أعمار الديون", icon: "calendar", entity: "financial_reports", sec: "الأهم" },
      { href: "/reports/trial-balance", label: "ميزان المراجعة", icon: "ledger", entity: "financial_reports", sec: "الأهم" },
      { href: "/reports/ledger", label: "كشف حساب", icon: "document", entity: "financial_reports", sec: "الأهم" },
      { href: "/reports/vat", label: "إقرار الضريبة", icon: "invoice", entity: "financial_reports", sec: "الأهم" },
      { href: "/reports", label: "كل التقارير", icon: "grid", entity: "financial_reports", sec: "باقي التقارير" },
    ],
  },
  {
    title: "المبيعات والتشغيل",
    icon: "waybill",
    items: [
      { href: "/quotations", label: "عروض الأسعار", icon: "contract", entity: "sales_invoices", sec: "المستندات" },
      { href: "/waybills", label: "الشحنات", icon: "waybill", entity: "waybills", sec: "المستندات" },
      { href: "/invoices", label: "الفواتير", icon: "invoice", entity: "sales_invoices", sec: "المستندات" },
      { href: "/claims", label: "المطالبة المالية", icon: "invoice", entity: "sales_invoices", sec: "المستندات" },
      { href: "/receipts", label: "سندات العملاء", icon: "cash", entity: "receipts", sec: "المستندات" },
      { href: "/notes/sales", label: "إشعارات العملاء", icon: "document", entity: "sales_invoices", sec: "المستندات" },
      { href: "/customers", label: "العملاء", icon: "people", entity: "parties", sec: "البيانات" },
      { href: "/contracts", label: "العقود والأسعار", icon: "contract", entity: "contracts", sec: "البيانات" },
      { href: "/routes", label: "المواقع والمسارات", icon: "route", entity: "routes", sec: "البيانات" },
    ],
  },
  {
    title: "المشتريات والمصروفات",
    icon: "invoice",
    items: [
      { href: "/purchase-requests", label: "طلبات الشراء", icon: "list", entity: "purchase_invoices", sec: "المستندات" },
      { href: "/purchase-orders", label: "أوامر الشراء", icon: "document", entity: "purchase_invoices", sec: "المستندات" },
      { href: "/purchases", label: "فواتير الموردين", icon: "invoice", entity: "purchase_invoices", sec: "المستندات" },
      { href: "/expenses", label: "المصروفات", icon: "fuel", entity: "expenses", sec: "المستندات" },
      { href: "/payments", label: "سندات الصرف", icon: "cash", entity: "payments", sec: "المستندات" },
      { href: "/payments/installments", label: "الأقساط", icon: "cash", entity: "payments", sec: "المستندات" },
      { href: "/notes/purchase", label: "إشعارات الموردين", icon: "document", entity: "purchase_invoices", sec: "المستندات" },
      { href: "/fuel-cards", label: "مطابقة بطاقات الوقود", icon: "fuel", entity: "fuel_cards", sec: "المطابقة" },
    ],
  },
  {
    title: "الأسطول",
    icon: "truck",
    items: [
      { href: "/vehicles", label: "المركبات", icon: "truck", entity: "vehicles" },
      { href: "/drivers", label: "السائقون", icon: "driver", entity: "drivers" },
      { href: "/assignments", label: "الإسناد والتسليم", icon: "handover", entity: "vehicles" },
      { href: "/fleet-documents", label: "سجل الوثائق", icon: "document", entity: "fleet_documents" },
      { href: "/violations", label: "المخالفات المرورية", icon: "ticket", entity: "violations" },
    ],
  },
  {
    title: "الصيانة",
    icon: "wrench",
    items: [
      { href: "/maintenance", label: "أوامر الصيانة", icon: "wrench", entity: "maintenance" },
      { href: "/maintenance/requests", label: "طلبات العطل", icon: "alert", entity: "maintenance" },
      { href: "/maintenance/driver-requests", label: "طلبات صيانة السائقين", icon: "driver", entity: "maintenance" },
      { href: "/maintenance/plans", label: "الصيانة الدورية", icon: "calendar", entity: "maintenance" },
    ],
  },
  {
    title: "الموظفون والرواتب",
    icon: "people",
    items: [
      { href: "/payroll", label: "مسيرات الرواتب", icon: "cash", entity: "payroll", sec: "الرواتب" },
      { href: "/payroll/advances", label: "السلف ومقدم العمولة", icon: "handover", entity: "payroll", sec: "الرواتب" },
      { href: "/hr", label: "لوحة الموارد البشرية", icon: "chart", entity: "employees", sec: "الموظفون" },
      { href: "/employees", label: "الموظفون", icon: "people", entity: "employees", sec: "الموظفون" },
      { href: "/hr/custody", label: "العُهد", icon: "handover", entity: "custody", sec: "الموظفون" },
      { href: "/hr/leaves", label: "الإجازات والحضور", icon: "calendar", entity: "leaves", sec: "الموظفون" },
      { href: "/hr/discipline", label: "الإنذارات والجزاءات والحوافز", icon: "alert", entity: "hr_actions", sec: "الموظفون" },
      { href: "/hr/evaluations", label: "التقييم والترقية", icon: "target", entity: "evaluations", sec: "الموظفون" },
    ],
  },
  {
    title: "المخزون",
    icon: "list",
    items: [
      { href: "/products", label: "الأصناف والخدمات", icon: "list", entity: "inventory" },
      { href: "/inventory", label: "المخزون والمستودعات", icon: "building", entity: "inventory" },
      { href: "/inventory/docs", label: "التسويات والتحويل والجرد", icon: "exchange", entity: "inventory" },
    ],
  },
  {
    title: "المحاسبة",
    icon: "ledger",
    items: [
      { href: "/journal", label: "القيود اليومية", icon: "ledger", entity: "journal_entries", sec: "اليومي" },
      { href: "/parties", label: "جهات الاتصال", icon: "people", entity: "parties", sec: "اليومي" },
      { href: "/bank-accounts", label: "البنوك والصناديق", icon: "cash", entity: "accounts", sec: "البنوك والنقد" },
      { href: "/transfers", label: "التحويل بين الحسابات", icon: "exchange", entity: "payments", sec: "البنوك والنقد" },
      { href: "/bank-accounts/reconcile", label: "التسوية البنكية", icon: "check", entity: "accounts", sec: "البنوك والنقد" },
      { href: "/fixed-assets", label: "الأصول الثابتة", icon: "building", entity: "fixed_assets", sec: "نهاية الفترة" },
      { href: "/ecl", label: "مخصص الديون المشكوك فيها", icon: "shield", entity: "journal_entries", sec: "نهاية الفترة" },
      { href: "/journal/reclassify", label: "إعادة التصنيف", icon: "exchange", entity: "journal_entries", sec: "نهاية الفترة" },
      { href: "/periods", label: "الفترات والإقفال", icon: "calendar", entity: "fiscal_periods", sec: "نهاية الفترة" },
      { href: "/accounts", label: "شجرة الحسابات", icon: "tree", entity: "accounts", sec: "الإعداد" },
      { href: "/cost-centers", label: "مراكز التكلفة", icon: "target", entity: "cost_centers", sec: "الإعداد" },
      { href: "/exchange-rates", label: "أسعار الصرف", icon: "exchange", entity: "accounts", sec: "الإعداد" },
    ],
  },
];

const NAV_HREFS = new Set(NAV.flatMap((g) => g.items.map((x) => x.href)));

// صفحات لا تظهر في القائمة الجانبية لكن يصل لها البحث الشامل
export const EXTRA_PAGES: { href: string; label: string; group: string; entity?: Entity; admin?: boolean; keywords?: string }[] = [
  { href: "/notifications", label: "كل التنبيهات", group: "الرئيسية", keywords: "جرس إشعارات" },
  { href: "/reports/source", label: "مصدر الرقم", group: "التقارير", entity: "financial_reports", keywords: "من أين جاء الرقم تتبع قيود" },
  // صفحات صارت تبويباً داخل صفحة في القائمة
  { href: "/payments/review", label: "سندات صرف تحت المراجعة", group: "المشتريات والمصروفات", entity: "payments", keywords: "لم يدفع مستحق غير مسدد عهدة لم تصرف مراجعة اعتماد" },
  { href: "/hr/advances", label: "مقدم العمولة", group: "الموظفون والرواتب", entity: "payroll", keywords: "سلفة عمولة سائق" },
  { href: "/hr/attendance", label: "الحضور", group: "الموظفون والرواتب", entity: "leaves", keywords: "غياب تأخير دوام" },
  { href: "/waybills", label: "إضافة شحنة جديدة", group: "إنشاء", entity: "waybills", keywords: "بوليصة رحلة" },
  { href: "/waybills/driver-requests", label: "رحلات بدأها السائقون", group: "إنشاء", entity: "waybills", keywords: "طلب رحلة سائق تحويل لشحنة فاتورة الطرف الأول" },
  { href: "/invoices", label: "فاتورة مبيعات جديدة", group: "إنشاء", entity: "sales_invoices", keywords: "فوترة" },
  { href: "/receipts/new", label: "سند قبض جديد", group: "إنشاء", entity: "receipts", keywords: "تحصيل" },
  { href: "/notes/sales/new", label: "إشعار دائن أو مدين لعميل", group: "إنشاء", entity: "sales_invoices", keywords: "مرتجع خصم" },
  { href: "/notes/purchase/new", label: "إشعار مورد جديد", group: "إنشاء", entity: "purchase_invoices" },
  { href: "/journal/new", label: "قيد يومية جديد", group: "إنشاء", entity: "journal_entries", keywords: "قيد يدوي" },
  { href: "/inventory/docs/new", label: "تسوية أو تحويل أو جرد مخزني", group: "إنشاء", entity: "inventory" },
  { href: "/fleet-documents/submissions", label: "وثائق رفعها السائقون للاعتماد", group: "الوثائق", entity: "fleet_documents", keywords: "تجديد صورة طلب" },
  { href: "/fleet-documents/summary", label: "الملخص اليومي للوثائق", group: "الوثائق", entity: "fleet_documents", keywords: "واتساب تنبيه انتهاء" },
  { href: "/fleet-documents/reports", label: "تقارير الوثائق", group: "الوثائق", entity: "fleet_documents", keywords: "منتهية ناقصة رسوم" },
  { href: "/settings", label: "مركز الإعدادات", group: "الإعدادات" },
  { href: "/setup", label: "معالج إعداد الشركة", group: "الإعدادات", admin: true, keywords: "بداية تجهيز خطوات" },
  { href: "/settings/export", label: "تصدير كل البيانات إلى Excel", group: "الإعدادات", admin: true, keywords: "نسخة احتياطية تنزيل" },
  { href: "/settings/company", label: "بيانات الشركة (الرقم الضريبي والسجل والشعار)", group: "الإعدادات", admin: true, keywords: "منشأة لوجو" },
  { href: "/settings/invoice-template", label: "تصميم قالب الفاتورة", group: "الإعدادات", admin: true, keywords: "طباعة شكل" },
  { href: "/settings/zatca", label: "الفوترة الإلكترونية (الربط مع فاتورة)", group: "الإعدادات", admin: true, keywords: "زاتكا هيئة الزكاة اعتماد المرحلة الثانية فاتورة إلكترونية" },
  { href: "/settings/taxes", label: "أنواع الضريبة (أسماء وافق)", group: "الإعدادات", entity: "settings", keywords: "ضريبة القيمة المضافة صفر معفى صادرات احتساب عكسي جمارك" },
  { href: "/settings/driver-app", label: "رابط تطبيق السائق", group: "الإعدادات", keywords: "جوال واتساب" },
  { href: "/settings/hr", label: "إعدادات الموارد البشرية", group: "الإعدادات", entity: "employees", keywords: "إجازات تقييم" },
  { href: "/settings/subscription", label: "الاشتراك والبيانات", group: "الإعدادات", admin: true },
  { href: "/users", label: "المستخدمون وكلمات المرور", group: "الإعدادات", entity: "users", keywords: "حسابات دخول" },
  { href: "/roles", label: "الأدوار والصلاحيات", group: "الإعدادات", entity: "roles" },
  { href: "/account", label: "حسابي وتغيير كلمة المرور", group: "الإعدادات" },
  { href: "/owner", label: "الشركات المشتركة", group: "الإعدادات", admin: true },
  { href: "/settings/support", label: "أرقام وفئات الدعم الفني (واتساب)", group: "الإعدادات", admin: true, keywords: "دعم واتساب تواصل موظفين أوقات العمل" },
  { href: "/help", label: "دليل الاستخدام والجولات التفاعلية", group: "المساعدة", keywords: "شرح مساعدة" },
  { href: "/import/vehicles", label: "استيراد المركبات من Excel", group: "استيراد", entity: "vehicles" },
  { href: "/import/sales-invoices", label: "استيراد فواتير المبيعات من Excel", group: "استيراد", entity: "sales_invoices" },
  { href: "/import/receipts", label: "استيراد سندات القبض من Excel", group: "استيراد", entity: "receipts" },
  { href: "/import/journal-entries", label: "استيراد القيود من Excel", group: "استيراد", entity: "journal_entries" },
  { href: "/import/violations", label: "استيراد المخالفات من Excel", group: "استيراد", entity: "violations" },
  { href: "/import/maintenance-orders", label: "استيراد أوامر الصيانة من Excel", group: "استيراد", entity: "maintenance" },
  { href: "/import/maintenance-plans", label: "استيراد خطط الصيانة من Excel", group: "استيراد", entity: "maintenance" },
  { href: "/import/breakdown-requests", label: "استيراد طلبات العطل من Excel", group: "استيراد", entity: "maintenance" },
  // تقارير مركز التقارير غير الموجودة في القائمة الجانبية
  ...REPORT_GROUPS.flatMap((g) =>
    g.reports.map((r) => ({ href: r.href, label: r.title, group: `التقارير · ${g.title}`, entity: r.entity ?? ("financial_reports" as Entity), keywords: r.keywords })),
  ).filter((r) => !NAV_HREFS.has(r.href)),
];

// كلمات إضافية يجد بها البحث شاشات القائمة (المفرد والعامية)
export const NAV_KEYWORDS: Record<string, string> = {
  "/invoices": "فاتورة مبيعات فوترة",
  "/purchases": "فاتورة مورد مشتريات",
  "/waybills": "شحنة بوليصة رحلة نقلة",
  "/receipts": "سند قبض تحصيل",
  "/payments": "سند صرف دفع سداد",
  "/payments/installments": "قسط أقساط قرض بنك تمويل دائن جدول سداد مبكر مرابحة سيارة 2201 2114 7101",
  "/journal": "قيد يومية",
  "/transfers": "تحويل بنك صندوق شحن بطاقة",
  "/ecl": "مخصص خسائر ائتمانية ديون معدومة 1104",
  "/fuel-cards": "كشف بطاقة وقود ديزل مطابقة",
  "/quotations": "عرض سعر تسعيرة",
  "/purchase-requests": "طلب شراء قطع غيار",
  "/purchase-orders": "أمر شراء مورد",
  "/vehicles": "مركبة شاحنة سيارة تريلا",
  "/drivers": "سائق",
  "/employees": "موظف",
  "/customers": "عميل",
  "/parties": "عميل مورد ورشة ناقل جهات اتصال",
  "/notes/sales": "إشعار دائن مدين عميل مرتجع خصم",
  "/notes/purchase": "إشعار مدين دائن مورد مرتجع خصم",
  "/payroll/advances": "سلفة سلف مقدم عمولة",
  "/hr/leaves": "إجازة حضور غياب",
  "/products": "صنف قطع غيار",
  "/reports/ledger": "كشف حساب",
  "/expenses": "مصروف",
  "/violations": "مخالفة ساهر",
  "/fleet-documents": "وثائق وثيقة استمارة رخصة تأمين إقامة سجل تجاري مقطورة سطحة ناقصة منتهية",
  "/accounts": "دليل الحسابات شجرة",
  "/maintenance": "صيانة ورشة",
  // ترحيل استحقاق الإيراد غير المفوتر في صفحة الفترات؛ البحث عن «استحقاق» لم يكن يجدها (ملاحظة المختبر 20)
  "/periods": "استحقاق إيراد غير مفوتر 1112 قفل فتح شهر إقفال سنة",
};
