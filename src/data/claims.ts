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
