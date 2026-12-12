// طلب أحمد 2026-12-08: على الجوال كان شريط الفترات في الرئيسية يخرج عن حافة الشاشة، وبطاقات الأرقام تغطي زر «مصدر الرقم».
// هذا الاختبار يفتح كل صفحة في القائمة الجانبية والصفحات الإضافية بمقاس جوال، ويتأكد أن لا شيء يخرج عن الشاشة ولا زر يغطيه عنصر آخر.
import { expect, test } from "@playwright/test";
import { EXTRA_PAGES, NAV } from "@/data/nav";
import { officeLogin, sql } from "./helpers";
import { overlapProblems } from "./mobile-overlap";

const PAGES = Array.from(new Set([...NAV.flatMap((g) => g.items.map((i) => i.href)), ...EXTRA_PAGES.map((p) => p.href)])).filter((h) => !h.includes("[") && !h.startsWith("/owner"));
// تبويبات الرئيسية
PAGES.push("/?tab=income", "/?tab=cash");
// نوافذ الإضافة الكاملة
PAGES.push("/waybills?new=1", "/invoices?new=1", "/expenses?new=1", "/payments?new=1", "/purchases?new=1", "/purchase-requests?new=1", "/contracts?new=1", "/assignments?new=1", "/hr/leaves?new=1");

test("لا تداخل ولا خروج عن الشاشة في أي صفحة على الجوال", async ({ browser }) => {
  test.setTimeout(900_000);
  const ctx = await browser.newContext({ locale: "ar", timezoneId: "Asia/Riyadh", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await officeLogin(page);
  // مسير الرواتب وقسيمة موظف فيه (طلب أحمد 2026-12-11: لا تداخل للأرقام ولا جدول يخرج عن الشاشة)
  const [line] = await sql`select run_id, employee_id from payroll_lines order by id desc limit 1`;
  if (line) PAGES.push(`/payroll/${line.run_id}`, `/payroll/${line.run_id}?cols=all`, `/payroll/${line.run_id}/slip/${line.employee_id}`);
  const found: string[] = [];
  for (const href of PAGES) {
    const res = await page.goto(href, { waitUntil: "networkidle" }).catch(() => null);
    if (!res || res.status() >= 400 || !page.url().includes(href.split("?")[0])) continue;
    await page.waitForTimeout(400);
    for (const p of await overlapProblems(page)) found.push(`${href}: ${p}`);
  }
  console.log(found.join("\n"));
  expect(found).toEqual([]);
  await ctx.close();
});
