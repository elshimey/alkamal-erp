// ملاحظات المختبر 2026-12-04 (طلب أحمد، إصلاحات في الكود فقط):
// 4) المعاينة الجانبية لمسودة فاتورة إجماليها صفر تقول «سعّرها» مثل القائمة، لا «اعتماد وإصدار».
// 6) الفترة المخصصة في الرئيسية: «من» بعد «إلى» تُمنع قبل الإرسال برسالة، والرابط المعكوس يعرض تحذيراً لا فترة معكوسة.
// 7) قوائم الموارد البشرية (العهد، الإنذارات والجزاءات، الإجازات، مقدم العمولة، السلف) تبويبات حالة بعددها.
import { expect, test } from "@playwright/test";
import { officeLogin, sql } from "./helpers";
import { E2E } from "./data";

test.use({ viewport: { width: 1366, height: 860 } });

test("مسودة الفاتورة الصفرية: المعاينة الجانبية «سعّرها» دون «اعتماد وإصدار»", async ({ page }) => {
  const [c] = await sql`select p.id from parties p where p.name_ar = ${E2E.customer} limit 1`;
  const [inv] = await sql`insert into sales_invoices (number, draft_number, invoice_date, due_date, customer_id) values ('INV-E2E-ZERO', 'INV-E2E-ZERO', current_date, current_date, ${c.id}) returning id`;
  await officeLogin(page);
  await page.goto(`/invoices?open=${inv.id}`);
  const drawer = page.getByRole("complementary", { name: /معاينة الفاتورة/ });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("link", { name: "سعّرها" })).toBeVisible();
  await expect(drawer.getByRole("button", { name: "اعتماد وإصدار" })).toHaveCount(0);
  await sql`delete from sales_invoices where id = ${inv.id}`;
});

test("الفترة المخصصة المعكوسة تُمنع برسالة، والرابط المعكوس يعرض تحذيراً", async ({ page }) => {
  await officeLogin(page);
  await page.goto("/?p=custom&from=2026-05-20&to=2026-05-01");
  await expect(page.getByRole("alert").filter({ hasText: "بعد تاريخ «إلى»" })).toBeVisible();

  await page.goto("/");
  const custom = page.locator("details[data-dropdown]").filter({ has: page.locator("input[name=p][value=custom]") });
  await custom.locator("summary").click();
  // الخانة الظاهرة تُكتب أرقاماً فقط (يوم شهر سنة) وتُضاف الشرطات وحدها
  const shown = custom.locator("input[inputmode=numeric]");
  for (const [i, digits] of [[0, "20052026"], [1, "01052026"]] as const) {
    await shown.nth(i).fill("");
    await shown.nth(i).pressSequentially(digits);
    await shown.nth(i).press("Tab");
  }
  await expect(custom.locator("input[name=from]")).toHaveValue("2026-05-20");
  await expect(custom.locator("input[name=to]")).toHaveValue("2026-05-01");
  await custom.getByRole("button", { name: "عرض الفترة" }).click();
  await expect(custom.locator("[data-period-error]")).toBeVisible();
  await expect(page).not.toHaveURL(/p=custom/);
});

test("قوائم الموارد البشرية بتبويبات حالة بعددها", async ({ page }) => {
  await officeLogin(page);
  for (const [path, nav] of [
    ["/hr/custody", "حالة العهد"],
    ["/hr/discipline", "حالة المستند"],
    ["/hr/leaves", "حالة الإجازة"],
    ["/hr/advances", "حالة الطلب"],
    ["/payroll/advances", "حالة السلف"],
  ] as const) {
    await page.goto(path);
    const tabs = page.getByRole("navigation", { name: nav });
    await expect(tabs, path).toBeVisible();
    await expect(tabs.getByRole("link", { name: /الكل/ }), path).toContainText(/\d/);
  }
});
