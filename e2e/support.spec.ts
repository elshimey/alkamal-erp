// البند 11 من ملف المختبر 2026-12-08: الدعم الفني على واتساب بفئات وموظفين (wa.me فقط، دون تكلفة).
// مدير المنصة (شركة الكمال) يضيف الموظفين والفئات، وأي تعديل يغيّر الرقم الذي يفتحه الرابط فوراً،
// ومدير شركة مشتركة لا يصل إلى صفحة الإدارة.
import { expect, test, type Page } from "@playwright/test";
import { expectToast, officeLogin, sql } from "./helpers";
import { E2E } from "./data";

test.use({ viewport: { width: 1366, height: 860 } });

async function goTarget(page: Page, id: number) {
  const r = await page.request.get(`/support/go/${id}?from=/invoices`, { maxRedirects: 0 });
  expect(r.status()).toBeGreaterThanOrEqual(300);
  return r.headers()["location"] ?? "";
}

test("موظفان وفئة بالتناوب: الرابط يتبع التعديل، والمعطّل لا يُختار", async ({ page }) => {
  await officeLogin(page);
  await page.goto("/settings/support");
  const add = page.getByTestId("agent-new");

  // رقم دون رمز الدولة يُرفض برسالة تشرح الناقص
  await add.locator("input[name=name]").fill("دعم أ");
  await add.locator("input[name=phone]").fill("0500000001");
  await add.getByRole("button", { name: "إضافة" }).click();
  await expect(page.getByText(/ينقص رمز الدولة/).first()).toBeVisible();

  await add.locator("input[name=phone]").fill("+966 50 000 0001");
  await add.getByRole("button", { name: "إضافة" }).click();
  await expectToast(page, /\+966500000001/);
  await add.locator("input[name=name]").fill("دعم ب");
  await add.locator("input[name=phone]").fill("00201000000002");
  await add.getByRole("button", { name: "إضافة" }).click();
  await expectToast(page, /\+201000000002/);
  const [a] = await sql`select id from platform.support_agents where phone = '+966500000001'`;
  const [b] = await sql`select id from platform.support_agents where phone = '+201000000002'`;
  expect(a && b).toBeTruthy();

  const cat = page.getByTestId("category-new");
  await cat.locator("input[name=name]").fill("فئة التناوب");
  await cat.locator("select[name=routing]").selectOption("rotate");
  await cat.getByLabel("دعم أ").check();
  await cat.getByLabel("دعم ب").check();
  await cat.getByRole("button", { name: "إضافة" }).click();
  await expectToast(page, /فئة التناوب/);
  const [c] = await sql`select id from platform.support_categories where name = 'فئة التناوب'`;

  // بالتناوب: موظف ثم الآخر، والرسالة فيها الفئة والشاشة دون الاستعلام
  const first = await goTarget(page, c.id);
  const second = await goTarget(page, c.id);
  expect(first).toMatch(/^https:\/\/wa\.me\/(966500000001|201000000002)\?text=/);
  expect([first, second].map((u) => u.match(/wa\.me\/(\d+)/)?.[1]).sort()).toEqual(["201000000002", "966500000001"]);
  expect(decodeURIComponent(first)).toContain("الفئة: فئة التناوب");
  expect(decodeURIComponent(first)).toContain("الشاشة: /invoices");

  // تعطيل «دعم ب» من صفّه: كل الروابط تذهب لـ«دعم أ»
  const rowB = page.getByTestId(`agent-${b.id}`);
  await rowB.locator("input[name=isActive]").uncheck();
  await rowB.getByRole("button", { name: "حفظ" }).click();
  await expect.poll(async () => (await sql`select is_active from platform.support_agents where id = ${b.id}`)[0].is_active).toBe(false);
  for (let i = 0; i < 3; i++) expect(await goTarget(page, c.id)).toContain("wa.me/966500000001");

  // «يختار المستخدم» بموظفين فعّالين: صفحة بالأسماء، وكل اسم رابط واتساب
  await sql`update platform.support_agents set is_active = true where id = ${b.id}`;
  await sql`update platform.support_categories set routing = 'choose' where id = ${c.id}`;
  expect(await goTarget(page, c.id)).toContain(`/support/choose/${c.id}`);
  await page.goto(`/support/choose/${c.id}?from=/invoices`);
  await expect(page.getByRole("link", { name: "دعم ب" })).toHaveAttribute("href", /wa\.me\/201000000002/);
  await expect(page.getByRole("link", { name: "دعم أ" })).toHaveAttribute("href", /wa\.me\/966500000001/);
  await page.goto("/settings/support");

  // إعادة تسمية الفئة تظهر في المساعدة فوراً
  const rowC = page.getByTestId(`category-${c.id}`);
  await rowC.locator("input[name=name]").fill("فئة التناوب المعدلة");
  await rowC.getByRole("button", { name: "حفظ" }).click();
  await expectToast(page, /فئة التناوب المعدلة/);
  await page.goto("/help");
  await expect(page.getByTestId("support-categories").getByRole("link", { name: "فئة التناوب المعدلة" })).toHaveAttribute("href", new RegExp(`/support/go/${c.id}`));
});

test("مدير شركة مشتركة لا يدير أرقام الدعم", async ({ page }) => {
  await officeLogin(page, { company: E2E.beta.code, login: E2E.beta.login, password: E2E.beta.password });
  await page.goto("/settings/support");
  await expect(page).not.toHaveURL(/\/settings\/support/);
  await page.goto("/settings");
  await expect(page.getByRole("link", { name: /أرقام وفئات الدعم/ })).toHaveCount(0);
});
