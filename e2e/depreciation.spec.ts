// الإهلاك الشهري (ملف المختبر 2026-12-08، البند 5): العمر بالسنوات أو النسبة يُحسب أحدهما من الآخر، والمعاينة تعرض القيد
// قبل ترحيله ومعها الأشهر المتأخرة، والشهر الذي لم ينتهِ يُسأل عنه، وقيد واحد لكل شهر متوازن.
import { expect, test } from "@playwright/test";
import { officeLogin, pick, sql } from "./helpers";

const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

test("أصل بالنسبة 25% ← معاينة إهلاك الشهر الماضي والمتأخر ← ترحيل قيد لكل شهر", async ({ page }) => {
  await officeLogin(page);
  const now = new Date();
  const twoAgo = new Date(now.getFullYear(), now.getMonth() - 2, 1);
  const last = ym(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  await page.goto("/fixed-assets");
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "إضافة الأصل" }) });
  await form.locator("input[name=nameAr]").fill("حاسب إهلاك E2E");
  await pick(page, form, /^الفئة/, "120105");
  // تاريخ الاقتناء قبل شهرين: شهره متأخر والشهر الماضي مستحق
  const acq = form.locator("input[name=acquisitionDate]").locator("xpath=..").locator("input[inputmode=numeric]");
  await acq.fill(`01${String(twoAgo.getMonth() + 1).padStart(2, "0")}${twoAgo.getFullYear()}`);
  await acq.blur();
  await form.locator("input[name=cost]").fill("4800");
  await form.locator("input[name=ratePct]").fill("25");
  await expect(form.locator("input[name=lifeYears]")).toHaveValue("4");
  await form.getByRole("button", { name: "إضافة الأصل" }).click();
  await expect(form.getByRole("status")).toContainText("أُضيف الأصل");
  const [a] = await sql`select id, useful_life_months from fixed_assets where name_ar = 'حاسب إهلاك E2E'`;
  expect(a.useful_life_months).toBe(48);

  await page.goto(`/fixed-assets?month=${last}`);
  const preview = page.getByTestId("depreciation-preview");
  await expect(preview).toBeVisible();
  const btn = page.getByRole("button", { name: /^إهلاك شهر/ });
  await expect(btn).toContainText("متأخر");
  await btn.click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("قيد لكل شهر");
  await ask.getByRole("button", { name: "نعم، رحّل" }).click();
  await expect(page.getByText(/لا إهلاك مستحق حتى نهاية/)).toBeVisible();

  const rows = await sql`select d.period_end::text as p, d.amount::numeric as amount, d.entry_id from asset_depreciation d where d.asset_id = ${a.id} order by d.period_end`;
  expect(rows.map((r) => Number(r.amount))).toEqual([100, 100]);
  // قيد واحد لكل شهر، والمدين = الدائن
  for (const r of rows) {
    const [b] = await sql`select sum(debit)::numeric as d, sum(credit)::numeric as c from journal_lines where entry_id = ${r.entry_id}`;
    expect(Number(b.d)).toBe(Number(b.c));
    const [n] = await sql`select count(distinct entry_id)::int as n from asset_depreciation where period_end = ${r.p}::date`;
    expect(n.n).toBe(1);
  }

  // الشهر الحالي لم ينتهِ: النافذة تنبّه قبل الترحيل
  await page.goto(`/fixed-assets?month=${ym(now)}`);
  await expect(page.getByText(/لم ينتهِ بعد/).first()).toBeVisible();
  await page.getByRole("button", { name: /^إهلاك شهر/ }).click();
  await expect(page.getByRole("alertdialog")).toContainText("لم ينتهِ بعد");
  await page.getByRole("alertdialog").getByRole("button", { name: "إلغاء" }).click();
});

test("أرقام الدعم الفني الثلاثة في صفحة المساعدة وروابطها على واتساب", async ({ page }) => {
  await officeLogin(page);
  await page.goto("/help");
  const box = page.getByTestId("support-numbers");
  for (const n of ["966535443598", "201025773707", "201001862970"]) await expect(box.locator(`a[href^="https://wa.me/${n}?"]`)).toHaveCount(1);
  await expect(box).toContainText("+20 10 2577 3707");
});
