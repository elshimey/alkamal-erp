import { describe, expect, it } from "vitest";
import { readFileSync, statSync } from "node:fs";

// الهوية «الشكل ج» المرحلة 2: صورة شريط الرئيسية ملف خفيف يُقدَّم من public (لا صورة مضمّنة نصاً في صفحة تتكرر)
describe("صورة شريط الرئيسية", () => {
  it("موجودة وخفيفة ومستخدمة في الرئيسية", () => {
    const size = statSync("public/images/home-hero.webp").size;
    expect(size).toBeGreaterThan(1000);
    expect(size).toBeLessThan(200_000);
    expect(readFileSync("src/lib/photos.ts", "utf8")).toContain('"/images/home-hero.webp"');
    const page = readFileSync("src/app/(app)/page.tsx", "utf8");
    expect(page).toContain("HOME_BANNER_DEFAULT");
    expect(page).not.toMatch(/data:image\/webp;base64/);
  });
});
