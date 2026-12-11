// المطالبة المالية حسب العميل (قرار أحمد 2026-12-11): العميل ← بنوده المفتوحة دون تواريخ ← تحديد ← حفظ برقم CLM دون قيد ←
// «طولب بها» على البند وصفحة المستند ← تعديل = نسخة جديدة تحل محلها ← رفض العميل لبند ← إلغاء.
// البيانات: شحنتا «عميل الشحنات المدمجة» من seed.ts (1,800 لكل شحنة + 15%)، مسودة أو غير مفوترة حسب ترتيب الاختبارات.
import { expect, test } from "@playwright/test";
import { E2E } from "./data";
import { officeLogin, pick, sql } from "./helpers";

test("مطالبة لعميل ببنوده المفتوحة: حفظ دون قيد، وعلامة البند، والتعديل نسخة جديدة، والرفض، والإلغاء", async ({ page }) => {
  await officeLogin(page);
  await page.goto("/claims");
  await pick(page, page.locator("main"), /^العميل/, E2E.mergeCustomer);
  await page.waitForURL(/\/claims\?customer=\d+/);
  const customerId = Number(new URL(page.url()).searchParams.get("customer"));
  const items = page.locator("[data-claim-item]");
  await expect(items.first()).toBeVisible();
  const count = await items.count();

  // لا بند قبل التحديد: زر الحفظ معطل
  await expect(page.getByRole("button", { name: "حدّد بنداً للمطالبة" })).toBeDisabled();
  for (const g of await page.locator("[data-group]").all()) await g.check();
  await expect(page.getByTestId("claim-due")).toContainText("4,140.00");
  const [{ n: before }] = await sql`select count(*)::int as n from journal_entries`;

  await page.getByRole("button", { name: "حفظ المطالبة" }).click();
  await page.waitForURL(/\/claims\?open=\d+/);
  const id = Number(new URL(page.url()).searchParams.get("open"));
  const [c] = await sql`select number, status, total::numeric as total from customer_claims where id = ${id}`;
  expect(c.number).toMatch(/^CLM-/);
  expect(c.status).toBe("sent");
  expect(Number(c.total)).toBe(4140);
  const [{ n: itemsSaved }] = await sql`select count(*)::int as n from customer_claim_items where claim_id = ${id}`;
  expect(itemsSaved).toBe(count);
  const [{ n: after }] = await sql`select count(*)::int as n from journal_entries`;
  expect(after).toBe(before);
  await expect(page.getByTestId("claim-totals")).toContainText("4,140.00");
  await expect(page.getByRole("button", { name: "إرسال للعميل" })).toBeVisible();
  await expect(page.getByRole("link", { name: "تنزيل PDF" })).toHaveAttribute("href", `/print/claims?ids=${id}&pdf=1`);

  // البند مطالب به: معلَّم ولا يُحدد، والعلامة على صفحة المستند نفسه
  await page.goto(`/claims?customer=${customerId}`);
  await expect(items.first()).toContainText(`طولب بها في ${c.number}`);
  await expect(items.first().locator("input")).toBeDisabled();
  const [it] = await sql`select kind, invoice_id, waybill_ids from customer_claim_items where claim_id = ${id} order by id limit 1`;
  await page.goto(it.kind === "waybill" ? `/waybills/${it.waybill_ids[0]}` : `/invoices/${it.invoice_id}`);
  await expect(page.getByTestId("claim-marks")).toContainText(`طولب بها في ${c.number}`);

  // التعديل = نسخة جديدة برقم جديد، والقديمة «مستبدلة»
  await page.goto(`/claims?customer=${customerId}&edit=${id}`);
  await page.getByRole("button", { name: "حفظ النسخة الجديدة" }).click();
  await page.waitForURL(/\/claims\?open=\d+/);
  const id2 = Number(new URL(page.url()).searchParams.get("open"));
  expect(id2).not.toBe(id);
  const [old] = await sql`select status, replaced_by_id from customer_claims where id = ${id}`;
  expect(old.status).toBe("replaced");
  expect(Number(old.replaced_by_id)).toBe(id2);
  const [c2] = await sql`select number from customer_claims where id = ${id2}`;

  // رفض العميل لبند بسببه: يعود متاحاً ويبقى السبب
  await page.goto(`/claims?customer=${customerId}`);
  const card = page.locator(`[data-claim="${c2.number}"]`);
  await card.getByRole("button", { name: "رفضه العميل" }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("السبب").fill("السعر غير متفق عليه");
  await dlg.getByRole("button", { name: "تسجيل الرفض" }).click();
  await expect(card).toContainText("السعر غير متفق عليه");
  await page.reload();
  await expect(items.first()).toContainText("رفضها العميل");
  await expect(items.first().locator("input")).toBeEnabled();

  // الإلغاء يحرر كل البنود
  await card.getByRole("button", { name: "إلغاء" }).click();
  await page.getByRole("button", { name: "نعم، ألغها" }).click();
  await expect(card).toContainText("ملغاة");
  const [c2s] = await sql`select status from customer_claims where id = ${id2}`;
  expect(c2s.status).toBe("cancelled");
  for (const x of await items.all()) await expect(x.locator("input")).toBeEnabled();
});
