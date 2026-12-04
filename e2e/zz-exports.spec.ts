// بنود التأكيد اليدوي من ملف المختبر 2026-12-04 (22 إلى 24): تصدير Excel يصل ملفاً، وزر الطباعة يطبع
// الصفحة نفسها دون تبويب جديد، وتصدير PDF المضغوط من قائمة الشحنات ينزّل ملف zip.
// (اسم الملف لا يُفحص: متصفح الاختبار دون واجهة يسمّي تنزيلات blob «download» دائماً.)
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { officeLogin } from "./helpers";

test("تصدير Excel من تقرير ينزّل ملفاً فيه عمود «م» والسطور", async ({ page }) => {
  await officeLogin(page);
  await page.goto("/reports/trial-balance");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "تصدير Excel" }).first().click()]);
  const text = readFileSync((await download.path())!, "utf8");
  expect(text).toContain('"م"');
  expect(text.split("\r\n").length).toBeGreaterThan(3);
});

test("زر «طباعة» في ربحية المركبات يطبع الصفحة نفسها ولا يفتح تبويباً", async ({ page, context }) => {
  await officeLogin(page);
  await page.goto("/reports/fleet-profit");
  await page.evaluate(() => {
    (window as unknown as { printed: number }).printed = 0;
    window.print = () => void ((window as unknown as { printed: number }).printed += 1);
  });
  const pages = context.pages().length;
  await page.getByRole("button", { name: "طباعة" }).first().click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);
  expect(context.pages().length).toBe(pages);
});

test("تصدير PDF المضغوط من قائمة الشحنات ينزّل ملف zip", async ({ page, context }) => {
  await officeLogin(page);
  await page.goto("/waybills");
  const link = page.getByRole("link", { name: /تصدير PDF \(ملف مضغوط\)/ });
  await expect(link).toBeVisible();
  const [popup] = await Promise.all([context.waitForEvent("page"), link.click()]);
  const download = await popup.waitForEvent("download", { timeout: 60_000 });
  const bytes = readFileSync((await download.path())!);
  expect(bytes.subarray(0, 2).toString()).toBe("PK");
});
