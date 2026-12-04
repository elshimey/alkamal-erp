import { describe, expect, it } from "vitest";
import { periodRange, resolvePeriod } from "@/lib/dashboard";

describe("فترات اللوحة الرئيسية", () => {
  it("الشهر الحالي يقارن بنفس الأيام من الشهر السابق", () => {
    expect(periodRange("month", "2026-10-17")).toEqual({ from: "2026-10-01", to: "2026-10-17", prevFrom: "2026-09-01", prevTo: "2026-09-17" });
  });
  it("لا تتجاوز المقارنة نهاية الشهر السابق القصير", () => {
    expect(periodRange("month", "2026-03-31")).toMatchObject({ prevFrom: "2026-02-01", prevTo: "2026-02-28" });
  });
  it("الشهر الماضي كاملاً ويقارن بالشهر الذي قبله (يوم 1 ديسمبر يعرض نوفمبر)", () => {
    expect(periodRange("last_month", "2026-12-01")).toEqual({ from: "2026-11-01", to: "2026-11-30", prevFrom: "2026-10-01", prevTo: "2026-10-31" });
    expect(periodRange("last_month", "2026-01-15")).toEqual({ from: "2025-12-01", to: "2025-12-31", prevFrom: "2025-11-01", prevTo: "2025-11-30" });
    expect(periodRange("last_month", "2026-03-31")).toMatchObject({ from: "2026-02-01", to: "2026-02-28" });
    expect(resolvePeriod({ p: "last_month" }, "2026-12-01")).toMatchObject({ key: "last_month", label: "الشهر الماضي", from: "2026-11-01" });
  });
  it("الربع والسنة", () => {
    expect(periodRange("quarter", "2026-11-05")).toEqual({ from: "2026-10-01", to: "2026-11-05", prevFrom: "2026-07-01", prevTo: "2026-08-05" });
    expect(periodRange("year", "2026-10-17")).toMatchObject({ from: "2026-01-01", prevFrom: "2025-01-01", prevTo: "2025-10-17" });
  });
  it("الأسبوع يبدأ الأحد ويقارن بنفس الأيام من الأسبوع الماضي", () => {
    // 2026-10-20 يوم ثلاثاء
    expect(periodRange("week", "2026-10-20")).toEqual({ from: "2026-10-18", to: "2026-10-20", prevFrom: "2026-10-11", prevTo: "2026-10-13" });
  });
  it("الفترة المخصصة تقارن بنفس عدد الأيام قبلها، وتصحح الترتيب والقيم الخاطئة", () => {
    expect(resolvePeriod({ p: "custom", from: "2026-10-11", to: "2026-10-20" }, "2026-10-20")).toMatchObject({ key: "custom", from: "2026-10-11", to: "2026-10-20", prevFrom: "2026-10-01", prevTo: "2026-10-10" });
    // «من» بعد «إلى»: لا تُقلب بصمت، بل تُرفض بتحذير ويُعرض الشهر الحالي
    const rev = resolvePeriod({ p: "custom", from: "2026-10-20", to: "2026-10-11" }, "2026-10-20");
    expect(rev).toMatchObject({ key: "month", from: "2026-10-01", to: "2026-10-20" });
    expect("warning" in rev && rev.warning).toContain("بعد تاريخ «إلى»");
    expect("warning" in resolvePeriod({ p: "custom", from: "2026-10-11", to: "2026-10-20" }, "2026-10-20")).toBe(false);
    expect(resolvePeriod({ p: "custom", from: "bad" }, "2026-10-20")).toMatchObject({ key: "month", from: "2026-10-01" });
    expect(resolvePeriod({}, "2026-10-20")).toMatchObject({ key: "month", label: "هذا الشهر" });
  });
});
