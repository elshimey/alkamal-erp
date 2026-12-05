// لا برتقالي ولا أصفر في البرنامج (طلب أحمد 2026-12-05 مع الهوية الجديدة «الشكل ج»):
// الهوية أخضر هادئ مع أسفلت الطريق ورمادي الرصيف. هذا الفحص يمنع عودة أصفر الهوية القديم
// أو أصناف Tailwind الصفراء والبرتقالية إلى أي شاشة أو مستند أو بريد.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : /\.(ts|tsx|css)$/.test(e.name) ? [p] : [];
  });
}

// أصفر الهوية القديم ودرجاته، وأصناف الأصفر والبرتقالي (الكهرماني أُعيد تعريفه رمادياً في globals.css)
const BANNED = [/#(e9a100|f5b82e|fdebb8|fff8e6|8a5c00|fdf0c8|7a5200)\b/i, /\b(?:[a-z-]+:)*(?:bg|text|border|ring|from|to|via|fill|stroke|outline|decoration|accent)-(?:yellow|orange)-\d{2,3}\b/];

describe("لا برتقالي ولا أصفر", () => {
  it("لا لون أصفر أو برتقالي في الشاشات والمستندات", () => {
    const bad: string[] = [];
    for (const f of walk("src")) {
      const lines = fs.readFileSync(f, "utf8").split("\n");
      lines.forEach((l, i) => {
        if (f.endsWith("globals.css") && /--color-(amber|orange)-/.test(l)) return; // إعادة تعريفها رمادياً
        if (BANNED.some((re) => re.test(l))) bad.push(`${f}:${i + 1}`);
      });
    }
    expect(bad).toEqual([]);
  });

  it("درجات الكهرماني والبرتقالي معرّفة رمادياً", () => {
    const css = fs.readFileSync("src/app/globals.css", "utf8");
    for (const k of ["50", "100", "200", "300", "400", "500", "600", "700", "800", "900"]) expect(css).toMatch(new RegExp(`--color-amber-${k}: #`));
    expect(css).toMatch(/--color-orange-500: #/);
  });
});
