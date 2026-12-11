// قوائم الموارد البشرية على طريقة وافق (طلب أحمد 2026-12-11): «الورقة» تعدّل ما لم يُعتمد في مكانه،
// والمعتمد مقفل، وسطر «الإجمالي» تحت الجدول، والإدخال الجماعي من Excel بقي خلف سهم «+».
import { expect, test } from "@playwright/test";
import { officeLogin, sql } from "./helpers";

test("ورقة الإنذارات والجزاءات: تعديل المسودة في مكانها، والمعتمد مقفل، والإجمالي تحت الجدول", async ({ page }) => {
  const [emp] = await sql`insert into employees (name_ar, basic_salary) values ('موظف ورقة الجزاءات', 4000) returning id`;
  await sql`insert into hr_actions (number, kind, employee_id, action_date, amount, reason, status) values
    ('HRA-E2E-1', 'penalty', ${emp.id}, '2026-07-05', 100, 'تأخر عن الدوام', 'draft'),
    ('HRA-E2E-2', 'incentive', ${emp.id}, '2026-07-06', 250, 'إنجاز مميز', 'approved')`;
  await officeLogin(page);

  // الجدول: سطر الإجمالي بالجزاءات والحوافز لكل القائمة المعروضة
  await page.goto("/hr/discipline?q=HRA-E2E");
  const total = page.locator("main tbody tr").filter({ hasText: "الإجمالي" });
  await expect(total).toContainText("100.00");
  await expect(total).toContainText("250.00");

  // سهم «+» يفتح الإدخال الجماعي (لصق أو ملف) لا الورقة
  await page.goto("/hr/discipline?add=1");
  await expect(page.getByText("إدخال جماعي: إنذارات وجزاءات وحوافز")).toBeVisible();

  await page.goto("/hr/discipline?view=sheet&q=HRA-E2E");
  const sheet = page.locator("table[data-report='الورقة']");
  const draft = sheet.locator("tbody tr").filter({ hasText: "HRA-E2E-1" });
  const approved = sheet.locator("tbody tr").filter({ hasText: "HRA-E2E-2" });
  const cell = (row: typeof draft, i: number) => row.locator("td").nth(i + 1);
  await expect(approved.getByRole("link", { name: "عرضه في الجدول" }).locator("svg")).toBeVisible();

  // السبب والمبلغ في المسودة
  await cell(draft, 5).click();
  await page.keyboard.type("تأخر متكرر عن الدوام");
  await page.keyboard.press("Enter");
  await cell(draft, 6).click();
  await page.keyboard.type("175");
  await page.keyboard.press("Enter");
  // المعتمد لا يدخل وضع الكتابة
  await cell(approved, 5).dblclick();
  await expect(approved.locator("input")).toHaveCount(0);

  await page.getByRole("button", { name: /حفظ التعديلات/ }).click();
  await expect.poll(async () => (await sql`select reason, amount::float as amount, status from hr_actions where number = 'HRA-E2E-1'`)[0]).toEqual({ reason: "تأخر متكرر عن الدوام", amount: 175, status: "draft" });
  expect((await sql`select reason, amount::float as amount from hr_actions where number = 'HRA-E2E-2'`)[0]).toEqual({ reason: "إنجاز مميز", amount: 250 });
});
