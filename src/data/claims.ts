// المطالبة المالية: شكل النسخة المجمّدة المحفوظة مع رقم CLM (ملف المختبر 2026-12-08، البند 6).
// كل المبالغ بالريال (العملة الأجنبية بسعر صرف المستند)، والمبلغ قبل الضريبة وضريبته وإجماليه منفصلة.
export type ClaimCharge = { description: string; amount: number; vat: number; total: number };
export type ClaimItem = { id: number; number: string; date: string; detail: string; amount: number; vat: number; total: number; charges: ClaimCharge[] };
export type ClaimSnapshot = {
  customer: { id: number; name: string; vatNumber: string | null; mobile: string | null; email: string | null };
  from: string | null;
  to: string;
  /** مسودات الفواتير (المصاريف المحمّلة على العميل سطور مستقلة تحت كل فاتورة) */
  drafts: ClaimItem[];
  /** الشحنات المعتمدة التي لم تدخل أي فاتورة (ومصاريفها على العميل) */
  waybills: ClaimItem[];
  /** مستند بلا سعر: لا يدخل الإجمالي ويظهر تحذيراً */
  unpriced: { kind: "draft" | "waybill"; id: number; number: string; date: string }[];
  /** الرصيد في الدفتر (1103) حتى نهاية الفترة، والدفعات المستلمة خلالها */
  ledger: { balance: number; payments: number };
  totals: { drafts: number; waybills: number; pending: number; due: number };
};

// ───── المطالبة حسب العميل (قرار أحمد 2026-12-11، الترحيل 0058) ─────
// يختار المستخدم بنوداً مفتوحة للعميل دون تواريخ: فواتير صادرة غير مسددة (بالباقي)، ومسودات فواتير، وشحنات معتمدة
// لم تدخل أي فاتورة. المبالغ بالريال شاملة الضريبة.
export type ClaimKind = "invoice" | "draft" | "waybill";
export const CLAIM_KIND_LABEL: Record<ClaimKind, string> = { invoice: "فواتير صادرة غير مسددة", draft: "مسودات فواتير", waybill: "شحنات معتمدة لم تُفوتر" };
/** مفتاح البند في الشاشة والنموذج: i<رقم الفاتورة> أو w<رقم الشحنة> */
export type ClaimKey = `i${number}` | `w${number}`;
export type ClaimOpenItem = {
  key: ClaimKey;
  kind: ClaimKind;
  id: number;
  number: string;
  date: string;
  detail: string;
  /** للفاتورة الصادرة: إجماليها والمحصل منها (تحصيل وإشعارات) */
  invoiceTotal?: number;
  paid?: number;
  amount: number;
  vat: number;
  /** المطالب به = الباقي للفاتورة الصادرة، والإجمالي مع المصاريف للمسودة والشحنة */
  total: number;
  charges: ClaimCharge[];
  waybillIds: number[];
};
export type ClaimSnapshotV2 = {
  v: 2;
  customer: ClaimSnapshot["customer"];
  items: ClaimOpenItem[];
  /** دفعات وإشعارات دائنة غير مطبقة على فواتير (من الدفتر 1103)، ودفعات مقدمة (2112) */
  credits: { unapplied: number; advances: number };
  totals: { invoice: number; draft: number; waybill: number; gross: number; credits: number; due: number };
  /** نسخة جديدة من مطالبة سابقة */
  replaces?: string | null;
};
export type AnyClaimSnapshot = ClaimSnapshot | ClaimSnapshotV2;
export const isClaimV2 = (s: AnyClaimSnapshot): s is ClaimSnapshotV2 => (s as ClaimSnapshotV2).v === 2;
