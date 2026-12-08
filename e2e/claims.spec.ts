// المطالبة المالية (ملف المختبر 2026-12-08، البند 6): العميل ← معاينة بالمسودات والشحنات غير المفوترة والرصيد ←
// حفظ برقم CLM دون أي قيد ← إرسال وطباعة. البيانات: شحنتا «عميل الشحنات المدمجة» من seed.ts (1,800 لكل شحنة + 15%).
import { expect, test } from "@playwright/test";
import { E2E } from "./data";
import { officeLogin, pick, sql } from "./helpers";

test("مطالبة مالية لعميل: معاينة ثم حفظ برقم CLM دون قيد، وإرسالها وطباعتها", async ({ page }) => {
  await officeLogin(page);
  await page.goto("/claims");
  const form = page.locator("main form").first();
  await pick(page, form, /^العميل/, E2E.mergeCustomer);
  await form.getByRole("button", { name: "عرض المطالبة" }).click();
  await expect(page.getByTestId("claim-summary")).toBeVisible();
  // شحنتان بـ 1,800 + ضريبة 15% = 4,140 (مسودة أو غير مفوترة حسب ترتيب الاختبارات)، ولا رصيد سابق
  await expect(page.getByTestId("claim-totals")).toContainText("4,140.00");
  const [{ n: before }] = await sql`select count(*)::int as n from journal_entries`;

  await page.getByRole("button", { name: "حفظ المطالبة برقم" }).click();
  await page.waitForURL(/\/claims\?open=\d+/);
  const id = Number(new URL(page.url()).searchParams.get("open"));
  const [c] = await sql`select number, total::numeric as total from customer_claims where id = ${id}`;
  expect(c.number).toMatch(/^CLM-/);
  expect(Number(c.total)).toBe(4140);
  await expect(page.locator("main article")).toContainText(c.number);
  const [{ n: after }] = await sql`select count(*)::int as n from journal_entries`;
  expect(after).toBe(before);

  // الإرسال (واتساب/بريد) وتنزيل PDF والطباعة، والمطالبة في القائمة
  await expect(page.getByRole("button", { name: "إرسال للعميل" })).toBeVisible();
  await expect(page.getByRole("link", { name: "تنزيل PDF" })).toHaveAttribute("href", `/print/claims?ids=${id}&pdf=1`);
  await expect(page.getByRole("button", { name: "طباعة" })).toBeVisible();
  await expect(page.locator("main table").last()).toContainText(c.number);
});
