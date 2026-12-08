// مركز التقارير (الخطوة 4ب): كل تقرير في المركز يفتح بلا خطأ، ويطبع بترقيم الصفحات والاتجاه المناسب.
import { expect, test } from "@playwright/test";
import { REPORT_GROUPS } from "../src/data/reports";
import { officeLogin } from "./helpers";

test("مركز التقارير: كل تقرير يفتح بلا خطأ وجاهز للطباعة", async ({ page }) => {
  test.setTimeout(180_000);
  await officeLogin(page);
  await page.goto("/reports");
  for (const g of REPORT_GROUPS) await expect(page.getByRole("heading", { name: g.title })).toBeVisible();

  for (const r of REPORT_GROUPS.flatMap((g) => g.reports)) {
    const res = await page.goto(r.href);
    expect(res?.status(), r.href).toBeLessThan(400);
    await expect(page.getByText("Application error"), r.href).toHaveCount(0);
    await expect(page.locator("main"), r.href).toContainText(r.title.split(" ")[0]);
  }

  // ربحية السائقين: تبويب «حسب السائق» يفتح ويعرض عمود المسارات والعملاء
  await page.goto("/reports/fleet-profit");
  await page.getByRole("link", { name: "حسب السائق" }).click();
  await expect(page).toHaveURL(/by=driver/);
  await expect(page.getByRole("columnheader", { name: "المسارات والعملاء" })).toBeVisible();

  // مفتاح «تضمين الإهلاك» (طلب أحمد 2026-12-08): مُشغَّل افتراضياً، وإطفاؤه = الربح قبل الإهلاك، ويبقى مع تغيير الفترة والتبويب
  for (const url of ["/reports/fleet-profit", "/reports/cost-centers"]) {
    await page.goto(url);
    const sw = page.getByRole("switch", { name: /تضمين الإهلاك/ });
    await expect(sw).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("columnheader", { name: "صافي الربح" })).toBeVisible();
    await sw.click();
    await expect(page).toHaveURL(/dep=0/);
    await expect(page.getByRole("switch", { name: /تضمين الإهلاك/ })).toHaveAttribute("aria-checked", "false");
    await expect(page.getByRole("columnheader", { name: "الربح قبل الإهلاك" })).toBeVisible();
    await expect(page.locator("main")).toContainText("مستبعدة");
    await page.getByRole("switch", { name: /تضمين الإهلاك/ }).click();
    await expect(page).not.toHaveURL(/dep=0/);
  }
  await page.goto("/reports/fleet-profit?dep=0");
  await page.getByRole("link", { name: "حسب السائق" }).click();
  await expect(page).toHaveURL(/dep=0/);

  // التقارير العريضة تُطبع بالعرض مع ترقيم الصفحات
  await page.goto("/reports/aging?side=supplier");
  const css = await page.evaluate(() => [...document.querySelectorAll("style")].map((s) => s.textContent).join("\n"));
  expect(css).toContain("landscape");
  expect(css).toContain("counter(pages)");
});
