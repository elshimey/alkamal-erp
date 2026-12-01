import { describe, expect, it } from "vitest";
import { printTaxName } from "@/components/tax-invoice";

// الفاتورة الدولية لا تُطبع «توريدات داخل المملكة…» (ملاحظة العميل التجريبي 42، 2026-12-01)
describe("اسم الضريبة على الفاتورة المطبوعة", () => {
  it("النسبة الصفرية للنقل الدولي تُطبع بسببها", () => {
    expect(printTaxName("توريدات داخل المملكة خاضعة للضريبة بنسبة صفر")).toBe("نسبة صفرية: نقل دولي للبضائع (VATEX-SA-34-1)");
    expect(printTaxName("توريدات داخل المملكة خاضعة للضريبة بنسبة صفر (0.00%)")).toContain("نقل دولي");
    expect(printTaxName("ضريبة القيمة المضافة على الإيرادات")).toBe("ضريبة القيمة المضافة على الإيرادات");
    expect(printTaxName(null)).toBe(null);
  });
});
