// ملف المختبر 2026-12-08: البند 1 (زر الرجوع في كل صفحة، وصفحات الإنشاء بـ× وإلغاء)، والبند 7 (الروابط أزرار)،
// والبند 4 (ربحية المركبات: بطاقات ملخص، والاسم ثابت عند السحب).
import { expect, test } from "@playwright/test";
import { officeLogin } from "./helpers";

// كل صفحة ذكرها المختبر بلا رجوع: لا بد أن فيها زر رجوع أو × أو إلغاء.
// المستثنى: /settings/subscription لأنها في شركة الاختبار (home) تحوّل إلى /settings نفسها.
const PAGES = [
  "/hr/advances",
  "/hr/attendance",
  "/hr/custody",
  "/hr/evaluations",
  "/hr/leaves",
  "/hr/discipline",
  "/maintenance/plans",
  "/maintenance/requests",
  "/maintenance/driver-requests",
  "/inventory/docs",
  "/payroll/advances",
  "/journal/reclassify",
  "/reports/income",
  "/reports/fleet-profit",
  "/reports/balance-sheet",
  "/reports/trial-balance",
  "/settings/driver-app",
  "/settings/export",
  "/settings/hr",
  "/settings/company",
  "/settings/taxes",
  "/fleet-documents/summary",
  "/fleet-documents/submissions",
  "/journal/new",
  "/receipts/new",
  "/inventory/docs/new?kind=count",
];

test("كل صفحة فرعية فيها زر رجوع أو × أو إلغاء", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await officeLogin(page);
  const missing: string[] = [];
  for (const url of PAGES) {
    await page.goto(url);
    const back = page.locator("[data-back-button]");
    const close = page.getByRole("link", { name: "إغلاق" }).or(page.getByRole("button", { name: "إغلاق" }));
    const cancel = page.getByRole("button", { name: "إلغاء", exact: true });
    try {
      await expect(back.or(close).or(cancel).first()).toBeVisible({ timeout: 8_000 });
    } catch {
      missing.push(url);
    }
  }
  expect(missing).toEqual([]);
});

test("زر الرجوع يعود للصفحة التي جاء منها المستخدم وإلا للقائمة الأم", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await officeLogin(page);
  await page.goto("/");
  await page.goto("/reports/fleet-profit");
  const back = page.locator("[data-back-button]");
  await expect(back).toContainText("رجوع إلى لوحة القيادة");
  await back.click();
  await expect(page).toHaveURL(/\/$/);

  // فتح الصفحة مباشرة (دون صفحة سابقة في البرنامج): يعود للقائمة الأم في المسار
  await page.evaluate(() => sessionStorage.removeItem("alk_nav_hist"));
  await page.goto("/settings/taxes");
  await expect(page.locator("[data-back-button]")).toContainText("رجوع إلى الإعدادات");

  // صفحات القائمة الجانبية نفسها بلا زر (البيت في المسار يكفي)
  await page.goto("/waybills");
  await expect(page.locator("[data-back-button]")).toHaveCount(0);
});

test("صفحة الجرد الجديدة: × وإلغاء، وإلغاء بعد الكتابة يسأل أولاً", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await officeLogin(page);
  await page.goto("/inventory/docs/new?kind=count");
  await expect(page.getByRole("link", { name: "إغلاق" })).toBeVisible();
  const notes = page.getByRole("textbox", { name: "ملاحظات" });
  await notes.fill("ملاحظة تجربة");
  await page.getByRole("button", { name: "إلغاء", exact: true }).click();
  await expect(page.getByRole("button", { name: "تجاهل التعديلات" })).toBeVisible();
  await page.getByRole("button", { name: "متابعة التعديل" }).click();
  await expect(page).toHaveURL(/inventory\/docs\/new/);
  await page.getByRole("button", { name: "إلغاء", exact: true }).click();
  await page.getByRole("button", { name: "تجاهل التعديلات" }).click();
  await expect(page).toHaveURL(/\/inventory\/docs$/);
});

test("الروابط التي كان بجانبها سهم صارت أزراراً، ولا «←» في نصها", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await officeLogin(page);
  await page.goto("/");
  const buttons = page.locator("main [data-link-button]");
  await expect(buttons.first()).toBeVisible();
  const texts = await buttons.allInnerTexts();
  expect(texts.filter((t) => t.includes("←"))).toEqual([]);
});

test("ربحية المركبات: بطاقات الملخص، والاسم ثابت عند السحب", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await officeLogin(page);
  await page.goto("/reports/fleet-profit?p=year");
  const cards = page.locator("[data-summary-card]");
  if ((await page.locator("table[data-report] tbody tr").count()) > 1) {
    await expect(cards).toHaveCount(4);
    await expect(cards.nth(0)).toContainText("الإيراد");
  }
  const scroller = page.locator(".scroll-table").filter({ has: page.locator("table.sticky-name") }).first();
  const name = page.locator("table.sticky-name > thead > tr > th").first();
  const before = await name.boundingBox();
  await scroller.evaluate((el) => (el.scrollLeft = -2000));
  await page.waitForTimeout(150);
  const after = await name.boundingBox();
  // دون التثبيت يتحرك العمود مئات البكسلات؛ فرق بكسلات قليلة = حدّ عمود «م» فقط
  expect(Math.abs((after?.x ?? 0) - (before?.x ?? 0))).toBeLessThan(10);
  const box = await scroller.boundingBox();
  expect((after?.x ?? 0) + (after?.width ?? 0)).toBeLessThanOrEqual((box?.x ?? 0) + (box?.width ?? 0) + 1);
});
