// ملاحظات المختبر 2026-12-04 (البندان 10 و11): «الشهر الماضي» في شريط فترات الرئيسية،
// و«فترة مخصصة» تبقى مفتوحة بعد اختيار كل تاريخ من التقويم حتى «عرض الفترة»، ولا يظهر سؤال الخروج.
import { expect, test } from "@playwright/test";
import { officeLogin } from "./helpers";

test("فترة مخصصة لا تنطوي بعد اختيار التاريخ، و«الشهر الماضي» يعرض الشهر المنقضي كاملاً", async ({ page }) => {
  await officeLogin(page);
  await page.goto("/");

  const custom = page.locator("details[data-dropdown]").filter({ has: page.locator("input[name=p][value=custom]") });
  await custom.locator("summary").click();
  await expect(custom).toHaveAttribute("open", "");

  for (const [i, day] of [[0, "1"], [1, "5"]] as const) {
    await custom.getByRole("button", { name: "اختر من التقويم" }).nth(i).click();
    const calendar = page.getByRole("dialog", { name: "التقويم" });
    await expect(calendar).toBeVisible();
    await calendar.getByRole("button", { name: new RegExp(`^${day} `) }).first().click();
    await expect(calendar).toBeHidden();
    // اللوحة ما زالت مفتوحة وزرها ظاهر
    await expect(custom).toHaveAttribute("open", "");
    await expect(custom.getByRole("button", { name: "عرض الفترة" })).toBeVisible();
  }
  await expect(page.getByRole("heading", { name: "تسجيل الخروج" })).toBeHidden();

  await custom.getByRole("button", { name: "عرض الفترة" }).click();
  await expect(page).toHaveURL(/p=custom/);

  await page.getByRole("link", { name: "الشهر الماضي", exact: true }).click();
  await expect(page).toHaveURL(/p=last_month/);
  await expect(page.getByRole("link", { name: "الشهر الماضي", exact: true })).toHaveAttribute("aria-current", "page");
});
