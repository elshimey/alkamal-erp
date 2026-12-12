// تحذير الرصيد السالب (اقتراح أحمد 2026-11-30): الدفع الذي يجعل صندوقاً أو بنكاً أو عهدة موظف بالسالب
// لا يُحفظ من النافذة قبل تأكيد المستخدم. الخادم يرفض برسالة تبدأ بـ NEG_CONFIRM، والنافذة تسأل ثم تعيد الإرسال
// بالموافقة. الوضع يصل الخادم في ملف قصير العمر (alk_neg) يضعه النموذج قبل الإرسال ويمسحه بعده؛ ربط Claude
// والشيتات والاستيراد تعمل بوضع «yes» (withConfirmMode)، وتطبيق السائق والمهام الآلية لا تضعه فلا يتغير سلوكها.
export const NEG_CONFIRM = "⟦تأكيد-رصيد⟧";
export const NEG_COOKIE = "alk_neg";
export type NegMode = "ask" | "yes";

export const isNegConfirm = (m: string | undefined | null): m is string => !!m && m.startsWith(NEG_CONFIRM);
/** النص الظاهر للمستخدم دون العلامة. */
export const stripNeg = (m: string) => m.split(NEG_CONFIRM).join("");

/** في المتصفح: يضع وضع التحذير قبل إرسال النموذج، وnull يمسحه بعد الرد. */
export function setNegMode(mode: NegMode | null) {
  if (typeof document === "undefined") return;
  document.cookie = mode ? `${NEG_COOKIE}=${mode}; path=/; max-age=120; samesite=lax` : `${NEG_COOKIE}=; path=/; max-age=0; samesite=lax`;
}
