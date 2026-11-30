// ملاحظات العميل التجريبي 2026-11-30 (اقتراح أحمد): الدفع الذي يجعل الصندوق أو البنك أو عهدة موظف بالسالب
// يُسأل عنه قبل الحفظ، والرصيد يظهر بجانب كل حساب في القائمة، ورسائل المتصفح بالعربي.
import { expect, test } from "@playwright/test";
import { E2E } from "./data";
import { officeLogin, pick, sql, unbalancedEntries } from "./helpers";

test("سند صرف يجعل الصندوق بالسالب: تأكيد، و«تغيير» لا يحفظ، و«نعم، احفظ» يحفظ", async ({ page }) => {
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

  await form.getByText("صرف عهدة لسائق", { exact: true }).click();
  await pick(page, form, /^السائق/, E2E.driver.name);
  await form.locator("input[name=amount]").fill("9999999");
  await form.locator("input[name=reference]").fill("NEG-CONFIRM-1");
  await form.getByRole("button", { name: "حفظ وترحيل" }).click();
  const ask = page.locator("[data-confirm-dialog]");
  await expect(ask).toContainText("سيصبح");
  await expect(ask).toContainText("هل تريد الحفظ رغم ذلك");
  await ask.getByRole("button", { name: "تغيير الحساب أو المبلغ" }).click();
  await expect(form.getByRole("alert")).toContainText("الرصيد لا يكفي");
  expect((await sql`select count(*)::int as n from payments where reference = 'NEG-CONFIRM-1'`)[0].n).toBe(0);

  await form.getByRole("button", { name: "حفظ وترحيل" }).click();
  await page.locator("[data-confirm-dialog]").getByRole("button", { name: "نعم، احفظ" }).click();
  await expect.poll(async () => (await sql`select count(*)::int as n from payments where reference = 'NEG-CONFIRM-1' and status = 'posted'`)[0].n).toBe(1);
  expect(await unbalancedEntries()).toEqual([]);

  // الرصيد بجانب الصندوق في القائمة، بالأحمر لأنه سالب (الملف يعمل آخر الاختبارات لأن الصندوق يبقى سالباً)
  await page.goto("/payments?new=1");
  await page.getByRole("dialog").getByRole("combobox", { name: /^يُسدد من/ }).click();
  await expect(page.getByRole("option").locator("[title='الرصيد الآن'].text-red-600").first()).toBeVisible();
});
