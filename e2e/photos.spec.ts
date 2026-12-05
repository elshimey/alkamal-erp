import { expect, test } from "@playwright/test";
import { officeLogin, pick } from "./helpers";

// الهوية «الشكل ج» المرحلة 3 (قرار أحمد 2026-12-05): صورة الفئة افتراضياً، ورفع صورة المركبة يحل محلها في القائمة، والإزالة تعيدها
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAACAAAAASCAIAAAC1qksFAAAAIUlEQVR4nGPkj4tkoCVgoqnpoxaMWjBqwagFoxaMWgAFAMZ3AOojhESyAAAAAElFTkSuQmCC", "base64");

test("صورة المركبة: الفئة افتراضياً ثم المرفوعة ثم الإزالة", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await officeLogin(page);
  await page.goto("/vehicles");
  const firstThumb = page.locator("table tbody tr").first().locator("img").first();
  await expect(firstThumb).toHaveAttribute("src", /\/images\/vehicles\//);
  await page.locator("table tbody tr").first().click();
  const panel = page.getByRole("dialog").last();
  // مركبات البيانات التجريبية بلا حساب أصل (إلزامي عند الحفظ)
  await pick(page, panel, /حساب الأصل/, "1201");
  await panel.getByRole("button", { name: /صورة المركبة/ }).first().click();
  await panel.locator('input[type="file"][accept="image/*"]').setInputFiles({ name: "truck.png", mimeType: "image/png", buffer: PNG });
  await expect(panel.locator('input[name="photo"]')).toHaveValue(/^data:image\//);
  await panel.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect(page.getByText(/حُفظت المركبة/)).toBeVisible();
  await page.goto("/vehicles");
  await expect(page.locator("table tbody tr").first().locator("img").first()).toHaveAttribute("src", /^\/files\/\d+$/);
  // الصورة تُفتح لمن يرى المركبات
  const src = await page.locator("table tbody tr").first().locator("img").first().getAttribute("src");
  expect((await page.request.get(src!)).status()).toBe(200);

  await page.locator("table tbody tr").first().click();
  const again = page.getByRole("dialog").last();
  await again.getByRole("button", { name: /صورة المركبة/ }).first().click();
  await again.getByRole("button", { name: /إزالة الصورة/ }).click();
  await again.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect(page.getByText(/حُفظت المركبة/)).toBeVisible();
  await page.goto("/vehicles");
  await expect(page.locator("table tbody tr").first().locator("img").first()).toHaveAttribute("src", /\/images\/vehicles\//);
});
