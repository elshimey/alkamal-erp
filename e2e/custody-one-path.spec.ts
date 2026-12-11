// صرف العهدة النقدية طريق واحد (قرار أحمد 2026-12-11): سند صرف «صرف عهدة» للسائق أو لموظف المكتب،
// وصفحة العهد في الموارد البشرية لا تصرف نقداً بل توجّه لسند الصرف.
import { expect, test } from "@playwright/test";
import { E2E } from "./data";
import { officeLogin, pick, sql, unbalancedEntries } from "./helpers";

const NAME = "موظف عهدة السند";

test("صرف عهدة لموظف المكتب من سند الصرف، والعهد النقدية في الموارد البشرية توجّه إليه", async ({ page }) => {
  await sql`insert into employees (name_ar) select ${NAME} where not exists (select 1 from employees where name_ar = ${NAME})`;
  await officeLogin(page);

  // الطريق الوحيد: سند صرف «صرف عهدة» يفتح على النوع من رابط التوجيه
  await page.goto("/payments?new=1&kind=custody");
  const form = page.getByRole("dialog");
  await expect(form.locator("#pay-custody")).toBeChecked();
  await pick(page, form, /^أو موظف المكتب/, NAME);
  await form.locator("input[name=amount]").fill("400");
  await form.locator("input[name=reference]").fill("CUST-EMP-1");
  await form.getByRole("button", { name: "حفظ وترحيل" }).click();
  await expect.poll(async () => (await sql`select count(*)::int as n from payments where reference = 'CUST-EMP-1'`)[0].n).toBe(1);
  const [p] = await sql`select p.status, p.driver_id, p.employee_id, p.debit_account_id, e.custody_account_id, a.code
    from payments p join employees e on e.id = p.employee_id join accounts a on a.id = p.debit_account_id where p.reference = 'CUST-EMP-1'`;
  expect(p).toMatchObject({ status: "posted", driver_id: null });
  expect(p.debit_account_id).toBe(p.custody_account_id);
  expect(p.code.startsWith("1105")).toBe(true);
  await page.goto("/payments");
  await expect(page.locator("main tbody tr").filter({ hasText: NAME }).first()).toBeVisible();

  // صفحة العهد: النقدية الجديدة مرفوضة برابط سند الصرف
  await page.goto("/hr/custody?new=1");
  const panel = page.getByRole("dialog");
  await panel.locator("summary").filter({ hasText: "اختر الموظفين" }).click();
  await panel.getByRole("searchbox").fill(NAME);
  await panel.getByRole("button", { name: "تحديد الظاهر" }).click();
  await panel.locator("select[name=kind]").selectOption("cash");
  await panel.locator("input[name=description]").fill("نقدية جديدة");
  await panel.locator("input[name=amount]").fill("100");
  await panel.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect(panel.getByRole("link", { name: /سند صرف «صرف عهدة»/ })).toBeVisible();
  expect((await sql`select count(*)::int as n from custody_docs where description = 'نقدية جديدة'`)[0].n).toBe(0);
  expect(await unbalancedEntries()).toEqual([]);
});

test("من يملك صلاحية سندات الصرف دون العهد لا يصرف عهدة (قرار أحمد 2026-12-11)", async ({ page }) => {
  await officeLogin(page, { company: E2E.company, login: E2E.payOnly.login, password: E2E.payOnly.password });
  await page.goto("/payments?new=1&kind=custody");
  const form = page.getByRole("dialog");
  await expect(form.locator("#pay-supplier")).toBeChecked();
  await expect(form.locator("#pay-custody")).toHaveCount(0);
  await expect(form.getByText("صرف العهدة يحتاج صلاحية «العُهد النقدية والعينية» أيضاً")).toBeVisible();
});
