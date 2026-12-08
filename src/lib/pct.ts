// نسب لوحة القيادة وقائمة الدخل في مكان واحد (ملاحظة المختبر 2026-12-08: إيراد سالب أعطى «292% من الإيراد»،
// وربح تحوّل من +2,900 إلى −3,800 أعطى «▼ 231%»). النسبة لا معنى لها إن كان المقام صفراً أو سالباً، ولا التغير إن انقلبت الإشارة.

/** نسبة الجزء من الإيراد؛ null إن كان الإيراد صفراً أو سالباً. */
export function shareOf(part: number, revenue: number, digits = 0): number | null {
  if (!(revenue > 0)) return null;
  const f = 10 ** digits;
  return Math.round((part / revenue) * 100 * f) / f;
}

/** نسبة التغير عن الفترة السابقة؛ null إن لم توجد فترة سابقة أو كانت صفراً، أو انقلبت الإشارة (ربح صار خسارة أو العكس). */
export function pctChange(cur: number, prev: number | null | undefined): number | null {
  if (prev == null || prev === 0) return null;
  if (cur !== 0 && Math.sign(cur) !== Math.sign(prev)) return null;
  return Math.round(((cur - prev) / Math.abs(prev)) * 100);
}
