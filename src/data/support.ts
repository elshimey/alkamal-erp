// أرقام الدعم الفني للمنصة (واتساب واتصال). الأول هو الأساسي، والباقي أضافها أحمد 2026-12-08.
// الرقم بصيغة wa.me: رمز الدولة دون + ودون أصفار أو مسافات.
export const SUPPORT_NUMBERS = ["966535443598", "201025773707", "201001862970"] as const;
export const SUPPORT_PHONE = SUPPORT_NUMBERS[0];

/** للعرض: +966 53 544 3598 أو +20 10 2577 3707 */
export function supportLabel(n: string) {
  if (n.startsWith("966")) return `+966 ${n.slice(3, 5)} ${n.slice(5, 8)} ${n.slice(8)}`;
  if (n.startsWith("20")) return `+20 ${n.slice(2, 4)} ${n.slice(4, 8)} ${n.slice(8)}`;
  return `+${n}`;
}

export const waLink = (n: string, text: string) => `https://wa.me/${n}?text=${encodeURIComponent(text)}`;
