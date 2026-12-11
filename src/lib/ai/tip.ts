// شريط «اربط البرنامج بـ Claude أو ChatGPT» أعلى الرئيسية (قرار أحمد 2026-12-11 بعد المعاينة):
// يظهر لمستخدم المكتب حتى يغلقه بـ× أو يربط حسابه. الإغلاق يُحفظ على الجهاز في ملف قصير لا يحمل سراً
// (أرقام المستخدمين الذين أغلقوه على هذا الجهاز فقط).
export const AI_TIP_COOKIE = "alk_ai_tip";

export function dismissedIds(raw: string | undefined): number[] {
  return (raw ?? "")
    .split(".")
    .map((x) => Number(x))
    .filter((n) => Number.isInteger(n) && n > 0)
    .slice(-20);
}

export function withDismissed(raw: string | undefined, userId: number): string {
  const ids = dismissedIds(raw).filter((i) => i !== userId);
  return [...ids, userId].slice(-20).join(".");
}
