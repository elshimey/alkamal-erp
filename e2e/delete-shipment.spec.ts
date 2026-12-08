// حذف الشحنات والفواتير (شكوى عميل، قرار أحمد 2026-12-08): حذف مسودة فاتورة جاءت من شحنة يذكر رقم الشحنة
// التي عادت «معتمدة · بانتظار الفوترة»، ثم الشحنة المعتمدة تُحذف بخطوة واحدة ويُلغى قيد تكلفتها.
import { expect, test } from "@playwright/test";
import { E2E } from "./data";
import { expectToast, officeLogin, openId, sql } from "./helpers";

test("حذف مسودة الفاتورة يذكر شحنتها، ثم حذف الشحنة المعتمدة بخطوة واحدة", async ({ page }) => {
  await officeLogin(page);
  const [w] = await sql`select w.id, w.number, w.journal_entry_id from waybills w join parties p on p.id = w.customer_id where p.name_ar = ${E2E.deleteCustomer}`;
  expect(w.journal_entry_id).not.toBeNull();

  // فاتورة مسودة من الشحنة
  await page.goto(`/waybills?open=${w.id}`);
  await page.getByRole("button", { name: "العمليات ▼" }).click();
  await page.getByRole("menuitem", { name: /إنشاء فاتورة مسودة/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "إنشاء المسودة" }).click();
  await page.waitForURL(/\/invoices\?open=\d+/);
  const invoiceId = openId(page);

  // تأكيد الحذف يذكر رقم الشحنة، والرسالة بعد الحذف تذكره برابط
  await page.getByRole("button", { name: "العمليات ▼" }).click();
  await page.getByRole("menuitem", { name: /حذف المسودة/ }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toContainText(w.number);
  await expect(dlg).toContainText("لا تُحذف معها");
  await dlg.locator("input[name=reason]").fill("أُنشئت بالخطأ");
  await dlg.getByRole("button", { name: "حذف المسودة" }).click();
  await expectToast(page, w.number);
  await expect(page.locator("[data-msg-link]", { hasText: w.number }).first()).toBeVisible();
  expect(await sql`select 1 from sales_invoices where id = ${invoiceId}`).toHaveLength(0);
  expect((await sql`select status from waybills where id = ${w.id}`)[0].status).toBe("approved");

  // الشحنة المعتمدة: «حذف» مباشرة يلغي قيدها ويحذفها (الرسالة برابط تبقى حتى تُغلق، فتُغلق أولاً)
  await page.getByRole("status").filter({ hasText: w.number }).getByRole("button", { name: "إغلاق" }).click();
  await page.goto(`/waybills?open=${w.id}`);
  await page.getByRole("button", { name: "العمليات ▼" }).click();
  await page.getByRole("menuitem", { name: /^حذف/ }).click();
  const del = page.getByRole("dialog");
  await expect(del).toContainText("يُلغى قيد تكلفتها");
  await del.locator("input[name=reason]").fill("أُنشئت بالخطأ");
  await del.getByRole("button", { name: "حذف نهائياً" }).click();
  await expect.poll(async () => (await sql`select 1 from waybills where id = ${w.id}`).length).toBe(0);
  expect(await sql`select 1 from journal_entries where id = ${w.journal_entry_id}`).toHaveLength(0);
});
