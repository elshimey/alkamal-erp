// صرف الرواتب لكل موظف وقسيمة الراتب (طلب أحمد 2026-12-11): الصرف لموظف وحده بمبلغ أقل من رصيده فيبقى الباقي له،
// ثم صرف الباقي لعدة موظفين من التحديد، والقسيمة تُفتح وتُطبع وتُرسل، وإلغاء دفعة يعيدها باقياً.
import { expect, test } from "@playwright/test";
import { officeLogin, pick, sql, unbalancedEntries } from "./helpers";

test("صرف راتب موظف وحده بمبلغ جزئي ثم الباقي لعدة موظفين، والقسيمة، وإلغاء دفعة", async ({ page }) => {
  test.setTimeout(180_000);
  // إعادة المحاولة في CI تبدأ بموظفين ومسير غير ما تركته المحاولة الأولى (القيد المرحّل لا يُحذف)
  const retry = test.info().retry;
  const A = `موظف الصرف أ${retry ? ` ${retry}` : ""}`;
  const B = `موظف الصرف ب${retry ? ` ${retry}` : ""}`;
  const [monthName, month] = [["مايو", "2026-05-01"], ["أبريل", "2026-04-01"], ["مارس", "2026-03-01"]][Math.min(retry, 2)];
  await officeLogin(page);

  // موظفان من الإضافة الجماعية (يُفتح لكل واحد حساب راتبه)
  await page.goto("/employees?add=1");
  const grid = page.locator("table").filter({ has: page.getByRole("textbox", { name: "الاسم — صف 1" }) });
  await grid.getByRole("textbox", { name: "الاسم — صف 1" }).fill(A);
  await grid.getByRole("textbox", { name: "الجوال — صف 1" }).fill("0501234567");
  await grid.getByRole("textbox", { name: "الأساسي — صف 1" }).fill("300");
  await grid.getByRole("textbox", { name: "الاسم — صف 2" }).fill(B);
  await grid.getByRole("textbox", { name: "الأساسي — صف 2" }).fill("200");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "حفظ الكل" }).click();
  await expect.poll(async () => (await sql`select count(*)::int as n from employees where name_ar in (${A}, ${B}) and payable_account_id is not null`)[0].n).toBe(2);
  const emps = await sql`select id, name_ar, mobile from employees where name_ar in (${A}, ${B})`;
  const a = emps.find((e) => e.name_ar === A)!;
  const b = emps.find((e) => e.name_ar === B)!;
  expect(a.mobile).toBe("0501234567");

  // مسير شهر لا تمسه اختبارات أخرى، وفيه الموظفان فقط
  await page.goto("/payroll");
  await page.getByRole("button", { name: "الشهر" }).click();
  await page.getByRole("dialog", { name: "التقويم" }).getByRole("option", { name: monthName }).click();
  await page.getByRole("button", { name: "إنشاء المسير" }).click();
  await expect.poll(async () => (await sql`select count(*)::int as n from payroll_runs where month = ${month}`)[0].n).toBe(1);
  const [run] = await sql`select id from payroll_runs where month = ${month}`;
  await sql`delete from payroll_lines where run_id = ${run.id} and employee_id not in ${sql([a.id, b.id])}`;
  await sql`update payroll_runs set excluded_employee_ids = array(select id from employees where id not in ${sql([a.id, b.id])}) where id = ${run.id}`;
  const nets = await sql`select employee_id, net::float as net from payroll_lines where run_id = ${run.id}`;
  const netA = nets.find((n) => n.employee_id === a.id)!.net;
  const netB = nets.find((n) => n.employee_id === b.id)!.net;
  expect(netA).toBeGreaterThan(100);

  await page.goto(`/payroll/${run.id}`);
  await page.getByRole("button", { name: "اعتماد المسير" }).click();
  await expect.poll(async () => (await sql`select status from payroll_runs where id = ${run.id}`)[0].status).toBe("approved");

  // الصندوق أو البنك الذي فيه رصيد يكفي
  const [cash] = await sql`select a.code from accounts a join journal_lines l on l.account_id = a.id join journal_entries e on e.id = l.entry_id and e.status = 'posted'
    where a.code like '1101%' or a.code like '1102%' group by a.code order by sum(l.debit_base - l.credit_base) desc limit 1`;

  // صرف جزء لموظف واحد من سطره
  await page.reload();
  await page.locator("main tbody tr").filter({ hasText: A }).getByRole("button", { name: "صرف", exact: true }).click();
  const dlg = page.getByRole("dialog", { name: "صرف الرواتب" });
  await expect(dlg.getByRole("textbox", { name: `المبلغ المصروف لـ ${A}` })).toHaveValue(netA.toLocaleString("en", { minimumFractionDigits: 2 }));
  await pick(page, dlg, /يُصرف من/, cash.code);
  await dlg.getByRole("textbox", { name: `المبلغ المصروف لـ ${A}` }).fill("100");
  await dlg.getByRole("button", { name: /^صرف 100\.00/ }).click();
  await expect(dlg).toBeHidden();
  await expect.poll(async () => (await sql`select coalesce(sum(amount), 0)::float as s from payroll_payments where run_id = ${run.id} and employee_id = ${a.id}`)[0].s).toBe(100);
  await expect(page.locator("main tbody tr").filter({ hasText: A }).getByText("مصروف جزئياً")).toBeVisible();
  // عرض «كل الأعمدة» يُظهر حالة الصرف بالكلمة أيضاً
  await page.goto(`/payroll/${run.id}?cols=all`);
  await expect(page.locator("main tbody tr").filter({ hasText: A }).getByText("مصروف جزئياً")).toBeVisible();
  await page.goto(`/payroll/${run.id}`);

  // الباقي للاثنين معاً من التحديد: كل موظف معبأ بالباقي له
  for (const n of [A, B]) await page.locator("main tbody tr").filter({ hasText: n }).getByRole("checkbox", { name: "تحديد" }).check();
  await page.getByRole("button", { name: "صرف المحدد" }).click();
  await expect(dlg.getByRole("textbox", { name: `المبلغ المصروف لـ ${A}` })).toHaveValue((netA - 100).toLocaleString("en", { minimumFractionDigits: 2 }));
  await expect(dlg.getByRole("textbox", { name: `المبلغ المصروف لـ ${B}` })).toHaveValue(netB.toLocaleString("en", { minimumFractionDigits: 2 }));
  await pick(page, dlg, /يُصرف من/, cash.code);
  await dlg.getByRole("button", { name: /^صرف / }).click();
  await expect(dlg).toBeHidden();
  await expect.poll(async () => (await sql`select status from payroll_runs where id = ${run.id}`)[0].status).toBe("paid");
  expect((await sql`select coalesce(sum(amount), 0)::float as s from payroll_payments where run_id = ${run.id}`)[0].s).toBeCloseTo(netA + netB, 2);
  expect(await unbalancedEntries()).toHaveLength(0);

  // القسيمة: بنود الشهر والدفعتان، وأزرار الإرسال والتنزيل والطباعة
  await page.goto(`/payroll/${run.id}/slip/${a.id}`);
  const doc = page.locator("main");
  await expect(doc.getByText("قسيمة راتب").first()).toBeVisible();
  await expect(doc.getByText("100.00").first()).toBeVisible();
  await expect(doc.getByText((netA - 100).toLocaleString("en", { minimumFractionDigits: 2 })).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /إرسال للموظف/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "تنزيل PDF" })).toHaveAttribute("href", /\/print\/payslips\?ids=\d+&pdf=1/);

  // إلغاء آخر دفعة يعيدها باقياً والمسير «معتمد»
  await page.goto(`/payroll/${run.id}`);
  await page.getByRole("button", { name: "إلغاء الصرف" }).last().click();
  await page.getByRole("dialog").getByRole("button", { name: "إلغاء الصرف" }).click();
  await expect.poll(async () => (await sql`select status from payroll_runs where id = ${run.id}`)[0].status).toBe("approved");
  expect((await sql`select coalesce(sum(amount), 0)::float as s from payroll_payments where run_id = ${run.id}`)[0].s).toBe(100);
  expect(await unbalancedEntries()).toHaveLength(0);
});
