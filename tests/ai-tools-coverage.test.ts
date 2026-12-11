// كل شاشة إنشاء في البرنامج لها أداة في موصل Claude وChatGPT (ملاحظة أحمد 2026-12-11: لم يجد كلود القيد وسند القبض والشحنة).
// أي صلاحية «إنشاء» جديدة في الشاشات دون أداة تُفشل هذا الاختبار، إلا ما استُثني هنا بسببه.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// مستثنى عن قصد: المستخدمون والأدوار (لا ينشئ المساعد حسابات دخول أو صلاحيات)، وقفل الفترات (ليس مستنداً)،
// ووثائق الأسطول (تحتاج رفع ملف الوثيقة نفسه).
const EXCLUDED = new Set(["users", "roles", "fiscal_periods", "fleet_documents"]);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
  });
}

describe("أدوات الإنشاء في الموصل", () => {
  it("كل صلاحية «إنشاء» في الشاشات لها أداة", () => {
    const screens = new Set(files("src/app").flatMap((f) => [...readFileSync(f, "utf8").matchAll(/requirePermission\("([a-z_]+)", "create"\)/g)].map((m) => m[1])));
    const tools = ["src/lib/ai/tools-write.ts", "src/lib/ai/tools-create.ts"].map((f) => readFileSync(f, "utf8")).join("\n");
    const covered = new Set([...tools.matchAll(/^\s+[a-z_]+: \[([^\]]+)\],?$/gm)].flatMap((m) => [...m[1].matchAll(/"([a-z_]+)"/g)].map((x) => x[1])));
    const missing = [...screens].filter((e) => !EXCLUDED.has(e) && !covered.has(e));
    expect(missing).toEqual([]);
  });
});
