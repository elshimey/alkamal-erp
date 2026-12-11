// ملاحظات العميل التجريبي 2026-11-30 (اقتراح أحمد): الدفع الذي يجعل الصندوق أو البنك أو عهدة موظف بالسالب
// يُسأل عنه قبل الحفظ (والصندوق والبنك يُمنعان منذ 2026-12-01)، والرصيد يظهر بجانب كل حساب في القائمة، ورسائل المتصفح بالعربي.
import { expect, test } from "@playwright/test";
import { E2E } from "./data";
import { officeLogin, pick, sql, unbalancedEntries } from "./helpers";

test("سند صرف يجعل الصندوق بالسالب يُمنع برسالة واضحة ولا يُحفظ (قرار أحمد 2026-12-01)", async ({ page }) => {
  await officeLogin(page);
  await page.goto("/payments?new=1");
  const form = page.getByRole("dialog");
  // خانة مطلوبة فارغة: رسالة المتصفح بالعربي
  const msg = await form.locator("input[name=amount]").evaluate((el: HTMLInputElement) => {
    el.value = "";
    el.checkValidity();
    return el.validationMessage;
  });
  expect(msg).toMatch(/[؀-ۿ]/);

  await form.getByText("صرف عهدة لسائق أو موظف", { exact: true }).click();
  await pick(page, form, /^السائق/, E2E.driver.name);
  await form.locator("input[name=amount]").fill("9999999");
  await form.locator("input[name=reference]").fill("NEG-CONFIRM-1");
  await form.getByRole("button", { name: "حفظ وترحيل" }).click();
  await expect(form.getByRole("alert")).toContainText("لا يُحفظ دفع يجعل الصندوق أو البنك بالسالب");
  await expect(page.locator("[data-confirm-dialog]")).toHaveCount(0);
  expect((await sql`select count(*)::int as n from payments where reference = 'NEG-CONFIRM-1'`)[0].n).toBe(0);
  expect(await unbalancedEntries()).toEqual([]);

  // الرصيد بجانب الصندوق في القائمة
  await page.goto("/payments?new=1");
  await page.getByRole("dialog").getByRole("combobox", { name: /^يُسدد من/ }).click();
  await expect(page.getByRole("option").locator("[title='الرصيد الآن']").first()).toBeVisible();
});
