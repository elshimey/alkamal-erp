// الموارد البشرية والرواتب والوقود (طلب أحمد 2026-11-30): نافذة إجازة لعدة موظفين معاً، وتعديل سطر موظف في المسير
// وحذفه من المسير ثم إرجاعه، وإدخال سطور كشف الوقود من الورقة.
import { expect, test } from "@playwright/test";
import { officeLogin, sql } from "./helpers";

test("نافذة الإجازة لموظفين معاً، وتعديل سطر المسير وحذفه وإرجاعه", async ({ page }) => {
  const emps = await sql`insert into employees (name_ar, basic_salary) values ('موظف الإجازة أ', 4000), ('موظف الإجازة ب', 3000) returning id`;
  await officeLogin(page);

  await page.goto("/hr/leaves?new=1");
  const dlg = page.getByRole("dialog");
  await dlg.locator("summary").filter({ hasText: "اختر الموظفين" }).click();
  await dlg.getByRole("searchbox").fill("موظف الإجازة");
  await dlg.getByRole("button", { name: "تحديد الظاهر" }).click();
  await dlg.locator("select[name=typeId]").selectOption({ index: 1 });
  await dlg.locator("input[name=reason]").fill("إجازة اختبار جماعية");
  await dlg.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect(dlg).toBeHidden();
  const ids = emps.map((e) => e.id);
  expect((await sql`select count(*)::int as n from leave_requests where reason = 'إجازة اختبار جماعية' and employee_id in ${sql(ids)}`)[0].n).toBe(2);

  // مسير شهر لا تمسه اختبارات أخرى
  await page.goto("/payroll");
  // خانة الشهر بالعربي (MonthInput): يُختار الشهر من التقويم
  await page.getByRole("button", { name: "الشهر" }).click();
  const cal = page.getByRole("dialog", { name: "التقويم" });
  await cal.getByRole("option", { name: "يوليو" }).click();
  await expect(page.locator("input[name=month]")).toHaveValue("2026-07");
  await page.getByRole("button", { name: "إنشاء المسير" }).click();
  await expect.poll(async () => (await sql`select count(*)::int as n from payroll_runs where month = '2026-07-01'`)[0].n).toBe(1);
  const [run] = await sql`select id from payroll_runs where month = '2026-07-01'`;
  await page.goto(`/payroll/${run.id}`);

  const row = page.locator("main tbody tr").filter({ hasText: "موظف الإجازة أ" });
  await row.getByRole("link", { name: "تعديل" }).click();
  const line = page.getByRole("dialog");
  await line.locator("input[name=additions]").fill("250");
  await line.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect(line).toBeHidden();
  await expect
    .poll(async () => (await sql`select additions::float as a from payroll_lines where run_id = ${run.id} and employee_id = ${ids[0]}`)[0].a)
    .toBe(250);

  await page.locator("main tbody tr").filter({ hasText: "موظف الإجازة أ" }).getByRole("button", { name: "حذف من المسير" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "حذف من المسير" }).click();
  await expect.poll(async () => (await sql`select count(*)::int as n from payroll_lines where run_id = ${run.id} and employee_id = ${ids[0]}`)[0].n).toBe(0);
  await page.getByRole("button", { name: "إرجاع" }).first().click();
  await expect.poll(async () => (await sql`select count(*)::int as n from payroll_lines where run_id = ${run.id} and employee_id = ${ids[0]}`)[0].n).toBe(1);
});

test("كشف وقود فارغ ← سطور من الورقة ← حذف سطر", async ({ page }) => {
  const [st] = await sql`insert into fuel_card_statements (number, period_from, period_to) values ('FS-E2E-SHEET', '2026-10-01', '2026-10-31') returning id`;
  await officeLogin(page);
  await page.goto(`/fuel-cards/${st.id}`);
  const grid = page.locator("table").filter({ has: page.getByRole("textbox", { name: "المرجع — صف 1" }) });
  await grid.getByRole("textbox", { name: "التاريخ — صف 1" }).fill("05/10/2026");
  await grid.getByRole("textbox", { name: "المرجع — صف 1" }).fill("REF-E2E-1");
  await grid.getByRole("textbox", { name: "المبلغ شامل الضريبة — صف 1" }).fill("180");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "حفظ الكل" }).click();
  await expect.poll(async () => (await sql`select count(*)::int as n from fuel_card_lines where statement_id = ${st.id}`)[0].n).toBe(1);

  await page.reload();
  await page.locator("main tbody tr").filter({ hasText: "REF-E2E-1" }).getByRole("button", { name: "حذف السطر" }).click();
  const confirm = page.getByRole("dialog");
  if (await confirm.isVisible().catch(() => false)) await confirm.getByRole("button", { name: /حذف/ }).last().click();
  await expect.poll(async () => (await sql`select count(*)::int as n from fuel_card_lines where statement_id = ${st.id}`)[0].n).toBe(0);
});
