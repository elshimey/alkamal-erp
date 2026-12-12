// لا خط منقط تحت الأرقام والأسماء التي تُفتح (قرار أحمد 2026-12-12، الطريقة ج): الرقم القابل للنقر
// بأخضر البرنامج دون خط، والخط العادي بالمرور فقط (.drill في globals.css). هذا الفحص يمنع عودة الخط المنقط.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : /\.(tsx|css)$/.test(e.name) ? [p] : [];
  });
}

const BANNED = [/decoration-dotted/, /underline\s+dotted/, /text-decoration-style:\s*dotted/];

describe("لا خط منقط تحت الروابط", () => {
  it("لا decoration-dotted أو underline dotted في الشاشات", () => {
    const bad: string[] = [];
    for (const f of walk("src")) {
      fs.readFileSync(f, "utf8")
        .split("\n")
        .forEach((l, i) => {
          if (BANNED.some((re) => re.test(l))) bad.push(`${f}:${i + 1}`);
        });
    }
    expect(bad).toEqual([]);
  });

  it("الرقم القابل للنقر أخضر دون خط، والسالب والأبيض بلونه", () => {
    const css = fs.readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/\.ltr-nums \.drill,\s*\.drill\.ltr-nums \{\s*color: var\(--color-brand-600\)/);
    expect(css).toMatch(/\.drill \{[^}]*text-decoration: none/);
    expect(css).toMatch(/text-red-600[^{]*\.drill[^{]*\{\s*color: inherit/);
  });
});
