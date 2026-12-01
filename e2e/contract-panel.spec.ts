// نافذة «+ عقد جديد» (ملاحظة العميل التجريبي 24): العقد وبند تسعيره وتفعيله من نافذة واحدة.
import { expect, test } from "@playwright/test";
import { officeLogin, pick, sql } from "./helpers";

test("عقد جديد ببند تسعير يُحفظ سارياً من نافذة واحدة", async ({ page }) => {
  const [p] = await sql`insert into parties (name_ar) values ('عميل نافذة العقد') returning id`;
  await sql`insert into party_roles (party_id, role) values (${p.id}, 'customer')`;
  const [r] = await sql`select l1.name_ar as a from routes r join locations l1 on l1.id = r.from_location_id where r.is_active limit 1`;

  await officeLogin(page);
  await page.goto("/contracts");
  await page.getByRole("link", { name: "+ عقد جديد" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toContainText("عقد جديد");
  await pick(page, dlg, /^العميل/, "عميل نافذة العقد");
  await dlg.locator("input[name=number]").fill("CT-E2E-PANEL");
  const card = dlg.locator("[data-line-card]").first();
  await pick(page, card, /^المسار/, r.a);
  await card.getByRole("textbox", { name: /^السعر/ }).fill("3200");
  await dlg.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect(dlg).toBeHidden();
  const [c] = await sql`select id, status from contracts where number = 'CT-E2E-PANEL'`;
  expect(c.status).toBe("active");
  const rates = await sql`select method, price::float as price from contract_rates where contract_id = ${c.id}`;
  expect(rates).toEqual([{ method: "route_fixed", price: 3200 }]);
});
