// أوامر الشراء بشكل الشحنات (طلب أحمد 2026-11-30): الطلب المعتمد يظهر في «طلبات تنتظر أمراً» ويتحول لأمر من نافذته،
// والأمر يُعتمد من زر «الخطوة التالية»، ثم «أدخل فاتورته» يفتح نافذة فاتورة المورد ببنود الأمر فيُكتب رقمها ويُحفظ.
import { expect, test } from "@playwright/test";
import { E2E } from "./data";
import { officeLogin, pick, sql } from "./helpers";

test("طلب معتمد ← أمر شراء ← اعتماده ← فاتورة المورد من الأمر", async ({ page }) => {
  const [p] = await sql`insert into parties (name_ar) values ('مورد أوامر الاختبار') returning id`;
  await sql`insert into party_roles (party_id, role) values (${p.id}, 'supplier')`;
  const [v] = await sql`select id from vehicles where plate = ${E2E.plate}`;
  const [pr] = await sql`insert into purchase_requests (number, request_date, vehicle_id, status) values ('PR-E2E-PO', '2026-11-20', ${v.id}, 'approved') returning id`;
  await sql`insert into purchase_request_lines (request_id, line_no, description, quantity, estimated_price) values (${pr.id}, 1, 'فلتر زيت اختبار الأمر', 2, 500)`;

  await officeLogin(page);
  await page.goto("/purchase-orders");
  await page.getByRole("navigation", { name: "حالة أوامر الشراء" }).getByRole("link", { name: /طلبات تنتظر أمراً/ }).click();
  const row = page.locator("main tbody tr").filter({ hasText: "فلتر زيت اختبار الأمر" });
  await row.getByRole("link", { name: "حوّله لأمر شراء" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toContainText("أمر شراء من الطلب PR-E2E-PO");
  await pick(page, dlg, /^المورد/, "مورد أوامر الاختبار");
  const card = dlg.locator("[data-line-card]").first();
  await expect(card.getByRole("textbox", { name: /^الوصف/ })).toHaveValue("فلتر زيت اختبار الأمر");
  await pick(page, card, /^أو حساب المصروف/, "5107");
  await dlg.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect(dlg).toBeHidden();
  const [po] = await sql`select id, number, status from purchase_orders where request_id = ${pr.id}`;
  expect(po.status).toBe("draft");
  expect((await sql`select status from purchase_requests where id = ${pr.id}`)[0].status).toBe("ordered");

  // اعتماد الأمر من زر «الخطوة التالية» بتأكيد البرنامج
  await page.goto("/purchase-orders?status=draft");
  const poRow = page.locator("main tbody tr").filter({ hasText: po.number });
  await poRow.getByRole("button", { name: "اعتمده" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "اعتماد" }).click();
  await expect.poll(async () => (await sql`select status from purchase_orders where id = ${po.id}`)[0].status).toBe("approved");

  // «أدخل فاتورته»: نافذة فاتورة المورد ببنود الأمر
  await page.goto("/purchase-orders?status=approved");
  await page.locator("main tbody tr").filter({ hasText: po.number }).getByRole("link", { name: "أدخل فاتورته" }).click();
  const inv = page.getByRole("dialog");
  await expect(inv).toContainText(`فاتورة المورد من أمر الشراء ${po.number}`);
  await expect(inv.locator("[data-line-card]").first().getByRole("textbox", { name: /^البيان/ })).toHaveValue("فلتر زيت اختبار الأمر");
  await inv.locator("input[name=supplierInvoiceNo]").fill("SUP-PO-E2E");
  await expect(inv.getByText("1,150.00")).toBeVisible();
  await inv.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect.poll(async () => (await sql`select count(*)::int as n from purchase_invoices where supplier_invoice_no = 'SUP-PO-E2E'`)[0].n).toBe(1);
  const [pi] = await sql`select id, status, total::float as total from purchase_invoices where supplier_invoice_no = 'SUP-PO-E2E'`;
  expect(pi).toMatchObject({ status: "draft", total: 1150 });
  expect((await sql`select status, purchase_invoice_id from purchase_orders where id = ${po.id}`)[0]).toMatchObject({ status: "invoiced", purchase_invoice_id: pi.id });

  // تعديل المسودة بنافذتها (ملاحظة العميل التجريبي، الجولة 5): الرقم والربط بالأمر يبقيان
  await page.goto(`/purchases?edit=${pi.id}`);
  const ed = page.getByRole("dialog");
  await expect(ed).toContainText("تعديل فاتورة المورد");
  await expect(ed.locator("input[name=supplierInvoiceNo]")).toHaveValue("SUP-PO-E2E");
  await ed.locator("input[name=supplierInvoiceNo]").fill("SUP-PO-E2E-B");
  await ed.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect.poll(async () => (await sql`select supplier_invoice_no from purchase_invoices where id = ${pi.id}`)[0].supplier_invoice_no).toBe("SUP-PO-E2E-B");
  expect((await sql`select count(*)::int as n from purchase_invoices where supplier_invoice_no like 'SUP-PO-E2E%'`)[0].n).toBe(1);
  expect((await sql`select purchase_invoice_id from purchase_orders where id = ${po.id}`)[0].purchase_invoice_id).toBe(pi.id);
});
