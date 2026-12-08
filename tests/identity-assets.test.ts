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

// الهوية «الشكل ج» المرحلة 4: صور ثابتة لصفحتي الدخول والصفحات الفارغة، دون أسفلت داكن في رأس تطبيق السائق
describe("صور الدخول والصفحات الفارغة وتطبيق السائق", () => {
  it("صفحتا الدخول بصورة الشاحنة", () => {
    for (const f of ["src/app/login/page.tsx", "src/app/driver/login/page.tsx"]) {
      const src = readFileSync(f, "utf8");
      expect(src).toContain("LOGIN_PHOTO");
      expect(src).not.toMatch(/data:image\//);
    }
  });
  it("صورة الصفحة الفارغة خفيفة وفي الجداول والبطاقات وتطبيق السائق، ولا تُطبع", () => {
    const size = statSync("public/images/empty-road.webp").size;
    expect(size).toBeGreaterThan(1000);
    expect(size).toBeLessThan(60_000);
    expect(readFileSync("src/components/empty-art.tsx", "utf8")).toContain("print:hidden");
    for (const f of ["src/components/ui.tsx", "src/components/doc-card.tsx", "src/app/driver/(app)/page.tsx"]) expect(readFileSync(f, "utf8")).toContain("<EmptyArt");
  });
  it("رأس تطبيق السائق وشريطه السفلي فاتحان، وصور المنصة تعمل دون إنترنت", () => {
    expect(readFileSync("src/app/driver/(app)/layout.tsx", "utf8")).not.toContain("bg-asphalt-900");
    expect(readFileSync("src/app/driver/tab-bar.tsx", "utf8")).not.toContain("bg-asphalt-900");
    expect(readFileSync("public/driver-sw.js", "utf8")).toContain('"/images/"');
  });
});

// أيقونة التثبيت واسمها (قرار أحمد 2026-12-08): «AL KAMAL» تحت الأيقونة دائماً، والأيقونة صورة ثابتة
describe("أيقونة التطبيق واسمه عند التثبيت", () => {
  it("الصور موجودة بمقاساتها", () => {
    for (const f of ["public/images/app-icon/icon-180.png", "public/images/app-icon/icon-192.png", "public/images/app-icon/icon-512.png", "public/images/app-icon/maskable-512.png", "src/app/icon.png", "src/app/apple-icon.png"]) {
      expect(statSync(f).size).toBeGreaterThan(1000);
      expect(statSync(f).size).toBeLessThan(300_000);
    }
  });
  it("المكتب والسائق باسم AL KAMAL لا باسم الشركة", async () => {
    const { APP_NAME } = await import("../src/data/app-icon");
    expect(APP_NAME).toBe("AL KAMAL");
    for (const f of ["src/app/manifest.ts", "src/app/driver/manifest.webmanifest/route.ts"]) {
      const src = readFileSync(f, "utf8");
      expect(src).toContain("short_name: APP_NAME");
      expect(src).not.toContain("getBrand");
    }
    expect(readFileSync("src/app/layout.tsx", "utf8")).toContain("title: APP_NAME");
    expect(readFileSync("src/app/driver/layout.tsx", "utf8")).toContain("title: APP_NAME");
  });
});
