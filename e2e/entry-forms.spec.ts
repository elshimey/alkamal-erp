// نوافذ الإضافة الموحدة (قرار أحمد 2026-11-24، «الفهرس الجانبي»): فهرس بالأقسام وعلامات ✓، وEnter للخانة التالية،
// وقسم «المصاريف» في الشحنة: مصروف «على الشركة» «لم تُدفع بعد» يُحفظ تكلفةً على الرحلة لا على العميل.
import { expect, test } from "@playwright/test";
import { E2E } from "./data";
import { expectToast, officeLogin, openId, pick, sql } from "./helpers";

test.use({ viewport: { width: 1600, height: 1000 } });

test("نافذة الشحنة: الفهرس الجانبي و✓ وEnter، ومصروف على الشركة لم يُدفع بعد", async ({ page }) => {
  await officeLogin(page);
  await page.goto("/waybills?new=1");
  const form = page.getByRole("dialog");
  const rail = form.getByRole("navigation", { name: "فهرس الأقسام" });
  await expect(rail).toBeVisible();
  await expect(rail.getByRole("button", { name: /بيانات الشحنة/ })).toBeVisible();

  await pick(page, form, "العميل*", E2E.customer);
  // ✓ بجانب الخانة المعبأة
  await expect(form.locator('[data-pf][data-ok="1"]').filter({ hasText: "العميل" })).toBeVisible();
  await pick(page, form, /^المسار/, "مدينة الاختبار أ");
  await form.getByRole("combobox", { name: "المرسل*" }).fill("مرسل الفهرس");
  await page.keyboard.press("Tab");
  await form.getByRole("combobox", { name: "المستلم*" }).fill("مستلم الفهرس");
  await page.keyboard.press("Tab");
  await pick(page, form, "المركبة*", "1234");
  await expect(form.getByText(/^تعديلات لم تُحفظ$/)).toBeVisible();

  // Enter ينقل للخانة التالية بدل الحفظ
  await rail.getByRole("button", { name: /الحمولة والمستندات/ }).click();
  const weight = form.getByRole("textbox", { name: /^الوزن/ });
  await weight.fill("12");
  await weight.press("Enter");
  await expect(weight).not.toBeFocused();
  await expect(page).toHaveURL(/new=1/);

  // مصروف على الشركة لم يُدفع بعد
  await rail.getByRole("button", { name: /المصاريف/ }).click();
  await form.getByRole("button", { name: "+ إضافة مصروف" }).click();
  const type = form.getByPlaceholder("النوع: ديزل، تخليص، رسوم ميناء، مبيت…");
  await type.click();
  await type.fill("رسوم جمركية");
  await page.getByRole("option", { name: /رسوم جمركية/ }).first().click();
  await form.getByRole("textbox", { name: "المبلغ" }).fill("75");
  await form.getByRole("radiogroup", { name: "على من" }).getByRole("radio", { name: "الشركة" }).click();
  await form.getByRole("radiogroup", { name: "الدفع" }).getByRole("radio", { name: "لم تُدفع بعد" }).click();
  await expect(form.getByText(/تكلفة على الرحلة، تُعتمد وتُسدد/)).toBeVisible();

  await form.getByRole("button", { name: "حفظ", exact: true }).click();
  await expectToast(page, /أُنشئت الشحنة WB-/);
  await page.waitForURL(/[?&]open=\d+/);
  const [e] = await sql`select bill_to, payer, amount::float, journal_entry_id from waybill_expenses where waybill_id = ${openId(page)}`;
  expect(e).toMatchObject({ bill_to: "company", payer: "unpaid", amount: 75, journal_entry_id: null });
});

// طلب أحمد (2026-12-08): ديزل من قسم «المصاريف» على الشركة = تكلفة الديزل 5101 على المركبة، والضريبة 15% منفصلة
test("نافذة الشحنة: مصروف ديزل على الشركة بضريبته يُقيد على 5101 و1108", async ({ page }) => {
  await officeLogin(page);
  await page.goto("/waybills?new=1");
  const form = page.getByRole("dialog");
  await pick(page, form, "العميل*", E2E.customer);
  await pick(page, form, /^المسار/, "مدينة الاختبار أ");
  await form.getByRole("combobox", { name: "المرسل*" }).fill("مرسل الديزل");
  await page.keyboard.press("Tab");
  await form.getByRole("combobox", { name: "المستلم*" }).fill("مستلم الديزل");
  await page.keyboard.press("Tab");
  await pick(page, form, "المركبة*", "1234");

  await form.getByRole("navigation", { name: "فهرس الأقسام" }).getByRole("button", { name: /المصاريف/ }).click();
  await form.getByRole("button", { name: "+ إضافة مصروف" }).click();
  const type = form.getByPlaceholder("النوع: ديزل، تخليص، رسوم ميناء، مبيت…");
  await type.click();
  await type.fill("ديزل");
  await page.getByRole("option", { name: /^ديزل/ }).first().click();
  await form.getByRole("textbox", { name: "المبلغ" }).fill("1000");
  await form.getByRole("radiogroup", { name: "على من" }).getByRole("radio", { name: "الشركة" }).click();
  // الديزل يأخذ 15% وحده، ويظهر حسابه والإجمالي
  await expect(form.getByRole("radiogroup", { name: "نوع الضريبة" }).getByRole("radio", { name: "15%" })).toBeChecked();
  await expect(form.getByText(/على الشركة: 5101/)).toBeVisible();
  await expect(form.getByText(/1,150\.00/)).toBeVisible();
  const cash = form.getByPlaceholder("دُفعت من أي حساب؟ صندوق، بنك، عهدة…");
  await cash.click();
  await page.getByRole("option").filter({ hasText: "110101" }).first().click();

  await form.getByRole("button", { name: "حفظ", exact: true }).click();
  await expectToast(page, /أُنشئت الشحنة WB-/);
  await page.waitForURL(/[?&]open=\d+/);
  const [e] = await sql`select e.bill_to, e.amount::float, e.vat_amount::float, a.code from waybill_expenses e join charge_types c on c.id = e.charge_type_id join accounts a on a.id = c.cost_account_id where e.waybill_id = ${openId(page)}`;
  expect(e).toMatchObject({ bill_to: "company", amount: 1000, vat_amount: 150, code: "5101" });
});

// ملف المختبر 2026-12-08 (البند 10): «يُقيد على الشركة في حساب» مجمّع بالبحث دون حسابات النظام، و«+ إضافة» يفتح حساباً
// جديداً تحت التكاليف ويختاره فوراً في نافذة البند، ثم يُستخدم البند في مصروف الشحنة.
test("بند مصروف جديد: حساب تكلفة جديد من النافذة نفسها دون حسابات النظام", async ({ page }) => {
  await officeLogin(page);
  await page.goto("/waybills?new=1");
  const form = page.getByRole("dialog").first();
  await form.getByRole("navigation", { name: "فهرس الأقسام" }).getByRole("button", { name: /المصاريف/ }).click();
  await form.getByRole("button", { name: "+ إضافة مصروف" }).click();
  const type = form.getByPlaceholder("النوع: ديزل، تخليص، رسوم ميناء، مبيت…");
  await type.click();
  await type.fill("رسوم ميناء التجربة");
  await page.getByRole("option", { name: /\+ إضافة «رسوم ميناء التجربة»/ }).click();
  const quick = page.getByRole("dialog", { name: "بند مصروف جديد" });
  await expect(quick).toBeVisible();

  const acc = quick.getByRole("combobox", { name: /يُقيد على الشركة في حساب/ });
  await acc.click();
  const list = page.getByRole("listbox");
  await expect(list.getByRole("option").filter({ hasText: "5101" })).toBeVisible();
  // حسابات النظام لا تظهر
  for (const code of ["5102", "5103", "5110", "5111", "5113"]) await expect(list.getByRole("option").filter({ hasText: code })).toHaveCount(0);
  // الحساب الجديد يُضاف تحت «تكاليف التشغيل المباشرة»
  await acc.fill("رسوم ميناء جديدة");
  await page.getByRole("option", { name: /\+ إضافة «رسوم ميناء جديدة»/ }).click();
  const addAcc = page.getByRole("dialog", { name: "حساب جديد في شجرة الحسابات" });
  await addAcc.getByRole("radio", { name: /تكاليف التشغيل المباشرة/ }).click();
  await addAcc.getByRole("button", { name: "إضافة واختيار" }).click();
  await expect(addAcc).toBeHidden();
  await expect(acc).toHaveValue(/رسوم ميناء جديدة/);
  await quick.getByRole("button", { name: "إضافة واختيار" }).click();
  await expect(quick).toBeHidden();

  const [row] = await sql`select a.code, a.name_ar from charge_types c join accounts a on a.id = c.cost_account_id where c.name_ar = 'رسوم ميناء التجربة'`;
  expect(row.name_ar).toBe("رسوم ميناء جديدة");
  expect(row.code).toMatch(/^51\d\d$/);
});
