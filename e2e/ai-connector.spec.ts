// ربط البرنامج بكلود أو ChatGPT (قرار أحمد 2026-12-11): الدورة كما يمر بها المستخدم من كلود:
// كلود يطلب الأداة فيرفض البرنامج دون دخول ويشير لصفحة الاكتشاف، يسجّل نفسه، يفتح صفحة دخول الكمال مرة واحدة،
// المستخدم يدخل ويسمح، ثم يعمل كلود بالرمز، والمستخدم يرى ربطه في الإعدادات ويفصله فيتوقف فوراً. والرفض يعيد access_denied.
import { createHash, randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { E2E } from "./data";
import { officeLogin, sql } from "./helpers";

const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const verifier = randomBytes(40).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");

async function authorize(page: Page, clientId: string, state: string) {
  // صفحة كلود نفسها لا تُفتح في الاختبار: نلتقط التحويل إليها
  let landed = "";
  await page.route("https://claude.ai/**", (r) => {
    landed = r.request().url();
    return r.fulfill({ status: 200, body: "ok" });
  });
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: CALLBACK, code_challenge: challenge, code_challenge_method: "S256", state, scope: "erp" });
  await page.goto(`/oauth/authorize?${q}`);
  return () => landed;
}

test("كلود يتصل: دخول مرة واحدة ثم سماح، يعمل بالرمز، والفصل يوقفه فوراً", async ({ page, request }) => {
  // دون رمز: 401 مع رابط اكتشاف طريقة الدخول
  const anon = await request.post("/mcp", { data: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} } });
  expect(anon.status()).toBe(401);
  expect(anon.headers()["www-authenticate"]).toContain("resource_metadata=");
  const meta = await (await request.get("/.well-known/oauth-authorization-server")).json();
  expect(meta.code_challenge_methods_supported).toContain("S256");

  const reg = await request.post("/oauth/register", { data: { client_name: "Claude", redirect_uris: [CALLBACK] } });
  expect(reg.status()).toBe(201);
  const clientId = (await reg.json()).client_id as string;

  const landed = await authorize(page, clientId, "st-1");
  await page.getByRole("textbox", { name: /رمز الشركة/ }).fill(E2E.company);
  await page.getByRole("textbox", { name: /اسم الدخول/ }).fill(E2E.admin.login);
  await page.getByRole("textbox", { name: /كلمة المرور/ }).fill(E2E.admin.password);
  await page.getByRole("button", { name: "دخول" }).click();
  await expect(page.getByTestId("ai-can")).toBeVisible();
  await page.getByRole("button", { name: "سماح" }).click();
  await expect.poll(landed).toContain("code=");
  const back = new URL(landed());
  expect(back.searchParams.get("state")).toBe("st-1");

  const tok = await request.post("/oauth/token", {
    form: { grant_type: "authorization_code", code: back.searchParams.get("code")!, client_id: clientId, redirect_uri: CALLBACK, code_verifier: verifier },
  });
  expect(tok.status()).toBe(200);
  const access = (await tok.json()).access_token as string;
  const auth = { Authorization: `Bearer ${access}` };
  const who = await request.post("/mcp", { headers: auth, data: { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "whoami", arguments: {} } } });
  expect(who.status()).toBe(200);
  expect(JSON.stringify(await who.json())).not.toContain('"isError":true');

  // الإعدادات: الربط ظاهر للمستخدم، والفصل بتأكيد يوقفه فوراً
  await page.unroute("https://claude.ai/**");
  await page.goto("/settings/ai");
  await expect(page.getByTestId("mcp-url")).toContainText("/mcp");
  const before = await page.getByTestId("ai-grant").count();
  const row = page.getByTestId("ai-grant").first(); // الأحدث أولاً
  await expect(row).toContainText("Claude");
  await row.getByRole("button", { name: "فصل" }).click();
  await page.getByRole("button", { name: "نعم، افصل" }).click();
  await expect(page.getByTestId("ai-grant")).toHaveCount(before - 1);
  const after = await request.post("/mcp", { headers: auth, data: { jsonrpc: "2.0", id: 3, method: "tools/list" } });
  expect(after.status()).toBe(401);
});

test("الرفض يعيد كلود دون رمز", async ({ page, request }) => {
  const reg = await request.post("/oauth/register", { data: { client_name: "ChatGPT", redirect_uris: [CALLBACK] } });
  const clientId = (await reg.json()).client_id as string;
  const landed = await authorize(page, clientId, "st-2");
  await page.getByRole("textbox", { name: /رمز الشركة/ }).fill(E2E.company);
  await page.getByRole("textbox", { name: /اسم الدخول/ }).fill(E2E.admin.login);
  await page.getByRole("textbox", { name: /كلمة المرور/ }).fill(E2E.admin.password);
  await page.getByRole("button", { name: "دخول" }).click();
  await page.getByRole("button", { name: "رفض" }).click();
  await expect.poll(landed).toContain("error=access_denied");
  expect(landed()).not.toContain("code=");
});

test("شريط الربط أعلى الرئيسية: «كيف أربط؟» يفتح خطوات Claude وChatGPT، و× يخفيه", async ({ page }) => {
  await sql`delete from platform.ai_grants`; // دون ربط سابق يظهر الشريط
  await officeLogin(page);
  await page.goto("/");
  const tip = page.getByTestId("ai-tip");
  await expect(tip).toContainText("Claude");
  await tip.getByRole("link", { name: "كيف أربط؟" }).click();
  await expect(page).toHaveURL(/\/settings\/ai/);
  await expect(page.getByTestId("ai-steps")).toContainText("Add custom connector");
  await page.getByTestId("ai-apps").getByRole("link", { name: /ChatGPT/ }).click();
  await expect(page.getByTestId("ai-steps")).toContainText("Developer mode");
  await page.goto("/");
  await page.getByTestId("ai-tip").getByRole("button", { name: "إغلاق" }).click();
  await expect(page.getByTestId("ai-tip")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("ai-tip")).toHaveCount(0);
});
