// رأس كل عمود فوق أرقامه مباشرة (ملاحظة المختبر 2026-12-08: في ربحية المركبات ظهر عدد الرحلات تحت «الإيرادات»
// ). الفحص بالمحاذاة الفعلية على الشاشة (يمين أو يسار)، لا بالقيمة المكتوبة start/end التي تنقلب مع اتجاه الخانة.
import { expect, test, type Page } from "@playwright/test";
import { REPORT_GROUPS } from "../src/data/reports";
import { officeLogin } from "./helpers";

const LISTS = ["/", "/?tab=income", "/waybills", "/invoices", "/receipts", "/purchases", "/expenses", "/payments", "/vehicles", "/drivers", "/fixed-assets", "/payroll"];

/** لكل جدول: الأعمدة التي تختلف فيها محاذاة الرأس عن أول خانة غير فارغة تحته (في سطر بلا colspan). */
async function mismatches(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("main table")].flatMap((t) => {
      const ths = [...t.querySelectorAll(":scope > thead > tr:last-child > th")] as HTMLElement[];
      const rows = [...t.querySelectorAll(":scope > tbody > tr")].filter((tr) => tr.children.length === ths.length && !tr.querySelector("[colspan]"));
      return ths
        .map((th, i) => {
          // أول خانة غير فارغة في العمود (سطر عنوان القسم خانته الرقمية فارغة)
          const td = rows.map((tr) => tr.children[i] as HTMLElement).find((c) => c.textContent?.trim());
          if (!td) return "";
          // المحاذاة الفعلية على الشاشة: «end» في خانة رقم اتجاهها ltr = يمين، وفي رأس rtl = يسار
          const side = (el: HTMLElement) => {
            const cs = getComputedStyle(el);
            const rtl = cs.direction === "rtl";
            const a = cs.textAlign;
            return a === "start" ? (rtl ? "right" : "left") : a === "end" ? (rtl ? "left" : "right") : a;
          };
          const a = side(th);
          const b = side(td);
          return a === b ? "" : `${th.textContent?.trim()}: ${a}/${b}`;
        })
        .filter(Boolean);
    }),
  );
}

test("محاذاة رأس العمود = محاذاة أرقامه في كل التقارير والقوائم", async ({ page }) => {
  test.setTimeout(240_000);
  await officeLogin(page);
  const routes = [...new Set([...REPORT_GROUPS.flatMap((g) => g.reports.map((r) => r.href)), ...LISTS])];
  const bad: string[] = [];
  for (const r of routes) {
    await page.goto(r);
    for (const m of await mismatches(page)) bad.push(`${r} ← ${m}`);
  }
  expect(bad).toEqual([]);

  // بالعين: رقم الرحلات في ربحية المركبات يقع داخل حدود عموده تحت عنوانه
  await page.goto("/reports/fleet-profit");
  // الخانة في العمود نفسه بموضعه الفعلي (لا بترتيب نصوص الرأس): أول سطر بيانات بعدد خانات الرأس ودون colspan
  const edges = await page.evaluate(() => {
    const t = document.querySelector("table[data-report]");
    const ths = [...(t?.querySelectorAll(":scope > thead > tr:last-child > th") ?? [])] as HTMLElement[];
    const th = ths.find((h) => h.textContent?.trim() === "الإيرادات");
    if (!t || !th) return null;
    const i = ths.indexOf(th);
    const row = [...t.querySelectorAll(":scope > tbody > tr")].find((tr) => tr.children.length === ths.length && !tr.querySelector("[colspan]"));
    const td = row?.children[i] as HTMLElement | undefined;
    if (!td) return null;
    const a = th.getBoundingClientRect(), b = td.getBoundingClientRect();
    return { th: Math.round(a.right), td: Math.round(b.right) };
  });
  expect(edges, "لا يوجد سطر بيانات في ربحية المركبات").not.toBeNull();
  expect(Math.abs(edges!.th - edges!.td), JSON.stringify(edges)).toBeLessThan(2);
});

test("خانة الشهر بالعربي بدل «December 2026» وتُرسل YYYY-MM", async ({ page }) => {
  await officeLogin(page);
  await page.goto("/fixed-assets");
  await expect(page.locator('main input[type="month"]')).toHaveCount(0);
  const btn = page.getByRole("button", { name: "الشهر" }).first();
  await expect(btn).toContainText(/يناير|فبراير|مارس|أبريل|مايو|يونيو|يوليو|أغسطس|سبتمبر|أكتوبر|نوفمبر|ديسمبر/);
  await btn.click();
  const cal = page.getByRole("dialog", { name: "التقويم" });
  await cal.getByRole("option", { name: "مارس" }).click();
  await expect(cal).toHaveCount(0);
  await expect(btn).toContainText("مارس");
  await expect(page.locator('input[name="month"]')).toHaveValue(/^\d{4}-03$/);
});
