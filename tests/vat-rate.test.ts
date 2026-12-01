// الضريبة تُختار نوعاً ولا تُكتب مبلغاً (طلب أحمد 2026-12-01: 1000 بضريبة 15% = 1,150 لا 1,015).
import { describe, expect, it } from "vitest";
import { parseVatRate, rateOf, suggestedRate, vatInside, vatOn } from "@/lib/vat-rate";

describe("نوع الضريبة", () => {
  it("المبلغ قبل الضريبة × النسبة", () => {
    expect(vatOn(1000, 15)).toBe(150);
    expect(1000 + vatOn(1000, 15)).toBe(1150);
    expect(vatOn(1000, 0)).toBe(0);
  });
  it("الضريبة داخل إجمالي إيصال السائق", () => {
    expect(vatInside(1150, 15)).toBe(150);
    expect(vatInside(500, 0)).toBe(0);
  });
  it("يقرأ النوع من الخانة أو الملف بأي أرقام", () => {
    expect(parseVatRate("15%")).toBe(15);
    expect(parseVatRate("١٥")).toBe(15);
    expect(parseVatRate("بدون")).toBe(0);
    expect(parseVatRate("0")).toBe(0);
    expect(parseVatRate("", 0)).toBe(0);
    expect(parseVatRate(undefined)).toBe(15);
  });
  it("يرفض مبلغ ضريبة مكتوباً بدل نوعها", () => {
    expect(() => parseVatRate("150")).toThrow(/15%/);
    expect(() => parseVatRate("30.00")).toThrow();
  });
  it("يقترح صفراً للرسوم والرواتب، و15% لغيرها", () => {
    expect(suggestedRate("رسوم حكومية")).toBe(0);
    expect(suggestedRate("ديزل")).toBe(15);
    expect(rateOf(200, 30)).toBe("15");
    expect(rateOf(200, 0)).toBe("0");
  });
});
