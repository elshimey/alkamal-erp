import { describe, expect, it } from "vitest";
import { pctChange, shareOf } from "@/lib/pct";

// ملاحظة المختبر 2026-12-08: إيراد سالب أعطى «292% من الإيراد» وانقلاب الربح لخسارة أعطى «▼ 231%»
describe("نسب لوحة القيادة وقائمة الدخل", () => {
  it("النسبة من الإيراد فارغة إن كان الإيراد صفراً أو سالباً", () => {
    expect(shareOf(-3800, -1300)).toBeNull();
    expect(shareOf(100, 0)).toBeNull();
    expect(shareOf(250, 1000)).toBe(25);
    expect(shareOf(1, 3, 1)).toBe(33.3);
  });
  it("التغير فارغ إن لم توجد فترة سابقة أو انقلبت الإشارة", () => {
    expect(pctChange(-3800, 2900)).toBeNull();
    expect(pctChange(500, -200)).toBeNull();
    expect(pctChange(500, 0)).toBeNull();
    expect(pctChange(500, null)).toBeNull();
    expect(pctChange(1500, 1000)).toBe(50);
    expect(pctChange(0, 1000)).toBe(-100);
    expect(pctChange(-150, -100)).toBe(-50);
  });
});
