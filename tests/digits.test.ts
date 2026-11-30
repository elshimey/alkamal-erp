import { describe, expect, it } from "vitest";
import { hasEasternDigits, toLatinDigits } from "@/lib/digits";

describe("صيغة الأرقام الموحدة", () => {
  it("تحوّل الأرقام العربية والفارسية حتى الملايين", () => {
    expect(toLatinDigits("٩٣")).toBe("93");
    expect(toLatinDigits("١٬٢٥٠٬٠٠٠٫٥٠")).toBe("1,250,000.50");
    expect(toLatinDigits("۱۲۳۴")).toBe("1234");
    expect(toLatinDigits("لوحة ا ب ج ١٢٣٤")).toBe("لوحة ا ب ج 1234");
  });
  it("لا تغيّر النص الإنجليزي", () => {
    expect(toLatinDigits("26/11/2026")).toBe("26/11/2026");
    expect(hasEasternDigits("93")).toBe(false);
    expect(hasEasternDigits("٩3")).toBe(true);
  });
});
