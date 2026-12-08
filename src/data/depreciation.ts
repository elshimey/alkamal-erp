/**
 * حسابات مصروف الإهلاك (IAS 16 للأصول الثابتة، وIFRS 16 لأصول حق الاستخدام): مصروف غير نقدي
 * يُستبعد من تقارير الربحية حين يُطفأ مفتاح «تضمين الإهلاك» فيظهر «الربح قبل الإهلاك».
 * بادئات: أي حساب فرعي يُضاف تحتها يُعد إهلاكاً أيضاً.
 */
export const DEPRECIATION_CODES = ["5110", "5111", "6110"] as const;

export const isDepreciationCode = (code: string) => DEPRECIATION_CODES.some((c) => code.startsWith(c));
