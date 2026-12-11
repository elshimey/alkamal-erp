// ربط البرنامج بكلود وChatGPT (قرار أحمد 2026-12-11): الدخول بـ OAuth وPKCE، وكل أداة داخل شركة صاحب الربط وبصلاحياته،
// والمستند يُحفظ مسودة باسم المستخدم كأنه أدخله بنفسه (دون أي علامة، قرار أحمد 2026-12-11) ودون أي قيد، والفصل يوقف الوصول فوراً.
// اختبار تكامل على قاعدة PostgreSQL حقيقية (TEST_DATABASE_URL) تُمسح في البداية مثل tenant-isolation.test.ts.
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const jar = new Map<string, string>();
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    has: (name: string) => jar.has(name),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (o: string | { name: string }) => void jar.delete(typeof o === "string" ? o : o.name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq } from "drizzle-orm";
import postgres from "postgres";
import * as s from "@/db/schema";
import type { Db } from "@/db";
import { runInTenant, tenantClient } from "@/db/tenant";
import { seedReferenceData } from "@/lib/seed";
import * as platform from "@/lib/platform";

const url = process.env.TEST_DATABASE_URL;
const YEAR = 2026;
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const verifier = "v".repeat(20) + "-verifier-for-pkce-test-0123456789";
const challenge = createHash("sha256").update(verifier).digest("base64url");

describe.skipIf(!url)("ربط كلود وChatGPT (MCP)", () => {
  let client: ReturnType<typeof postgres>;
  let db: Db;
  let oauth: typeof import("@/lib/ai/oauth");
  let mcp: typeof import("@/lib/ai/mcp-server");
  let betaAdmin = 0;
  let betaClerk = 0;
  let homeSecretExpense = "";

  type Call = { result?: { content: { text: string }[]; isError?: boolean; structuredContent?: Record<string, unknown>; tools?: { name: string; annotations: { readOnlyHint: boolean } }[] } };
  const call = async (grant: import("@/lib/ai/oauth").Grant, name: string, args: Record<string, unknown> = {}) => {
    jar.clear();
    return ((await mcp.handleMcp({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, grant)) as Call).result!;
  };

  async function connect(userId: number, schema = "t_beta") {
    const c = await oauth.registerClient({ name: "Claude", redirectUris: [CALLBACK] });
    const code = await oauth.createCode({ clientId: c.id, redirectUri: CALLBACK, codeChallenge: challenge, schema, userId });
    const tokens = (await oauth.exchangeCode({ code, clientId: c.id, redirectUri: CALLBACK, verifier }))!;
    return { client: c, tokens, grant: (await oauth.grantForToken(tokens.access_token))! };
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    client = postgres(url!, { max: 2, onnotice: () => {} });
    await client`drop schema if exists public cascade`;
    await client`drop schema if exists drizzle cascade`;
    await client`drop schema if exists platform cascade`;
    for (const r of await client`select nspname from pg_namespace where nspname like 't\\_%'`) await client.unsafe(`drop schema "${r.nspname}" cascade`);
    await client`create schema public`;
    const plain = drizzle(client, { schema: s }) as unknown as Db;
    await migrate(plain, { migrationsFolder: "drizzle" });
    await seedReferenceData(plain, YEAR);
    await platform.ensurePlatform(client);
    const { ensureAdminUser } = await import("@/lib/seed");
    await ensureAdminUser(plain, "admin", "home-pass-2026");
    await platform.createTenant(client, drizzle(tenantClient(client), { schema: s }) as unknown as Db, {
      name: "شركة بيتا",
      slug: "beta",
      trialDays: 15,
      adminName: "مدير بيتا",
      adminLogin: "beta_admin",
      adminPassword: "beta-pass-2026",
    });
    ({ db } = await import("@/db"));
    oauth = await import("@/lib/ai/oauth");
    mcp = await import("@/lib/ai/mcp-server");

    const { createExpense } = await import("@/lib/purchases");
    await runInTenant("public", async () => {
      const [office] = await db.select().from(s.accounts).where(eq(s.accounts.code, "6109"));
      const [cash] = await db.select().from(s.accounts).where(eq(s.accounts.code, "110101"));
      homeSecretExpense = (await createExpense(db, { expenseDate: `${YEAR}-09-04`, payer: "cash", cashAccountId: cash.id, accountId: office.id, description: "مصروف سري للكمال", amount: 70 })).number;
    });
    await runInTenant("t_beta", async () => {
      betaAdmin = (await db.select().from(s.users).where(eq(s.users.login, "beta_admin")))[0].id;
      // موظف بلا أي دور: يدخل لكن لا صلاحية له
      betaClerk = (await db.insert(s.users).values({ name: "موظف بلا صلاحية", login: "clerk", passwordHash: "x" }).returning())[0].id;
    });
  }, 120_000);

  afterAll(async () => {
    await client?.end();
    const { baseSql } = await import("@/db");
    await baseSql.end({ timeout: 1 });
  });

  it("تسجيل التطبيق يقبل https وجهاز المستخدم فقط", async () => {
    await expect(oauth.registerClient({ name: "x", redirectUris: ["http://evil.example/cb"] })).rejects.toThrow();
    await expect(oauth.registerClient({ name: "x", redirectUris: [] })).rejects.toThrow();
    const c = await oauth.registerClient({ name: "Claude", redirectUris: [CALLBACK, "http://localhost:33418/callback"] });
    expect(oauth.redirectMatches(c.redirect_uris, "http://localhost:51000/callback")).toBe(true);
    expect(oauth.redirectMatches(c.redirect_uris, "https://claude.ai/other")).toBe(false);
  });

  it("رمز الموافقة: PKCE إلزامي، ويُستخدم مرة واحدة، ورمز التجديد يتغير", async () => {
    const c = await oauth.registerClient({ name: "ChatGPT", redirectUris: [CALLBACK] });
    const code = await oauth.createCode({ clientId: c.id, redirectUri: CALLBACK, codeChallenge: challenge, schema: "t_beta", userId: betaAdmin });
    expect(await oauth.exchangeCode({ code, clientId: c.id, redirectUri: CALLBACK, verifier: "wrong-verifier-wrong-verifier-wrong-verifier" })).toBeNull();
    // الرمز حُذف بعد المحاولة الأولى: لا يُعاد استخدامه حتى بالمفتاح الصحيح
    expect(await oauth.exchangeCode({ code, clientId: c.id, redirectUri: CALLBACK, verifier })).toBeNull();

    const { tokens, client: app } = await connect(betaAdmin);
    expect(tokens).toMatchObject({ token_type: "Bearer", expires_in: oauth.ACCESS_SECONDS });
    const g = await oauth.grantForToken(tokens.access_token);
    expect(g).toMatchObject({ schema: "t_beta", userId: betaAdmin, clientName: "Claude" });
    const next = (await oauth.refreshGrant({ refreshToken: tokens.refresh_token, clientId: app.id }))!;
    expect(next.refresh_token).not.toBe(tokens.refresh_token);
    expect(await oauth.grantForToken(tokens.access_token)).toBeNull();
    expect(await oauth.refreshGrant({ refreshToken: tokens.refresh_token, clientId: app.id })).toBeNull();
    expect(await oauth.grantForToken(next.access_token)).toMatchObject({ userId: betaAdmin });
  });

  it("قائمة الأدوات: لا حذف ولا إرجاع، والاعتماد أداة واحدة، وأدوات القراءة معلّمة للقراءة فقط", async () => {
    const { grant } = await connect(betaAdmin);
    const init = (await mcp.handleMcp({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18" } }, grant)) as { result: { protocolVersion: string; capabilities: object } };
    expect(init.result.protocolVersion).toBe("2025-06-18");
    expect(init.result.capabilities).toHaveProperty("tools");
    expect(await mcp.handleMcp({ jsonrpc: "2.0", method: "notifications/initialized" }, grant)).toBeNull();
    const list = ((await mcp.handleMcp({ jsonrpc: "2.0", id: 2, method: "tools/list" }, grant)) as Call).result!.tools!;
    const names = list.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["whoami", "lookup", "list_documents", "get_document", "run_report", "create_expense", "import_records"]));
    expect(names.filter((n) => /approve|post|delete|revert|unapprove|issue|void/.test(n))).toEqual(["approve_document"]);
    expect(list.find((t) => t.name === "run_report")!.annotations.readOnlyHint).toBe(true);
    expect(list.find((t) => t.name === "create_expense")!.annotations.readOnlyHint).toBe(false);
    // كل مخطط مدخلات يُبنى دون خطأ
    for (const t of mcp.TOOLS) expect(t.name).toMatch(/^[a-z_]+$/);
  });

  it("مصروف من كلود: مسودة تنتظر الاعتماد باسم المستخدم ودون أي قيد، في شركة صاحب الربط فقط", async () => {
    const { grant } = await connect(betaAdmin);
    const who = await call(grant, "whoami");
    expect(who.isError).toBeFalsy();
    expect(JSON.stringify(who.structuredContent)).toContain("beta");

    const accounts = await call(grant, "lookup", { kind: "expense_accounts", query: "6109" });
    const office = (accounts.structuredContent!.results as { value: number; label: string }[])[0];
    expect(office, accounts.content[0].text).toBeTruthy();
    const cashes = await call(grant, "lookup", { kind: "pay_accounts", query: "110101" });
    expect(cashes.isError, cashes.content[0].text).toBeFalsy();
    const cash = (cashes.structuredContent!.results as { value: number; label: string }[])[0];
    const res = await call(grant, "create_expense", {
      date: `${YEAR}-09-05`,
      account_id: Number(office.value),
      amount: 1000,
      vat_rate: 15,
      description: "قرطاسية من كلود",
      payer: "company",
      pay_account_id: Number(cash.value),
    });
    expect(res.isError, res.content[0].text).toBeFalsy();
    expect(res.structuredContent).toMatchObject({ ok: true, vat: 150 });
    // مثل وافق: إعادة الطلب نفسه بمفتاحه بعد انقطاع تعيد النتيجة الأولى ولا تنشئ مصروفاً ثانياً
    const keyed = { date: `${YEAR}-09-07`, account_id: Number(office.value), amount: 50, vat_rate: 0, description: "بمفتاح عدم التكرار", payer: "company", pay_account_id: Number(cash.value), idempotency_key: "11111111-2222-3333-4444-555555555555" };
    const first = await call(grant, "create_expense", keyed);
    expect(first.isError, first.content[0].text).toBeFalsy();
    const again = await call(grant, "create_expense", keyed);
    expect(again.isError, again.content[0].text).toBeFalsy();
    expect(again.structuredContent).toMatchObject({ replayed: true, id: (first.structuredContent as { id: number }).id });

    await runInTenant("t_beta", async () => {
      const [e] = await db.select().from(s.expenses).where(eq(s.expenses.description, "قرطاسية من كلود"));
      expect(e.status).toBe("pending");
      expect(Number(e.amount)).toBe(1000);
      expect(Number(e.vatAmount)).toBe(150);
      expect(e.journalEntryId).toBeNull();
      // باسم المستخدم نفسه في سجل التعديلات، كأنه أدخله من الشاشة
      const log = (await db.select().from(s.auditLog).where(eq(s.auditLog.entityId, String(e.id)))).find((l) => l.entity === "expenses");
      expect(log).toMatchObject({ entity: "expenses", action: "create", userId: betaAdmin });
    });
    // بطلب المستخدم وبصلاحيته (قرار أحمد: «مثل وافق بصلاحياته»): يعتمده كلود فيُرحّل قيده باسم المستخدم، ولا يُعتمد مرتين
    const number = (res.structuredContent as { number: string }).number;
    const approved = await call(grant, "approve_document", { number });
    expect(approved.isError, approved.content[0].text).toBeFalsy();
    expect(approved.structuredContent).toMatchObject({ ok: true, type: "expenses", status: "approved" });
    const twice = await call(grant, "approve_document", { number });
    expect(twice.structuredContent).toMatchObject({ error: { code: "conflict" } });
    await runInTenant("t_beta", async () => {
      const [e] = await db.select().from(s.expenses).where(eq(s.expenses.number, number));
      expect(e.journalEntryId).not.toBeNull();
      const [je] = await db.select().from(s.journalEntries).where(eq(s.journalEntries.id, e.journalEntryId!));
      expect(je.status).toBe("posted");
    });
    // لم يُكتب شيء في شركة الكمال
    await runInTenant("public", async () => {
      expect(await db.select().from(s.expenses).where(eq(s.expenses.description, "قرطاسية من كلود"))).toHaveLength(0);
    });

    // ولا يقرأ مصروف شركة أخرى بقائمتها أو برقمها
    const listed = await call(grant, "list_documents", { type: "expenses" });
    expect(JSON.stringify(listed.structuredContent)).not.toContain("مصروف سري للكمال");
    const other = await call(grant, "get_document", { number: homeSecretExpense });
    expect(JSON.stringify(other)).not.toContain("مصروف سري للكمال");
  });

  it("فاتورة مورد من كلود مسودة، وتُقرأ برقمها مع بنودها", async () => {
    const { grant } = await connect(betaAdmin);
    const sup = await call(grant, "create_contact", { name_ar: "مورد قطع من كلود", roles: ["supplier"] });
    const acc = ((await call(grant, "lookup", { kind: "expense_accounts", query: "5107" })).structuredContent!.results as { value: number }[])[0];
    const vehicleFree = ((await call(grant, "lookup", { kind: "expense_accounts", query: "6109" })).structuredContent!.results as { value: number }[])[0];
    expect(acc && vehicleFree).toBeTruthy();
    const inv = await call(grant, "create_purchase_invoice", {
      supplier_id: (sup.structuredContent as { id: number }).id,
      supplier_invoice_no: "S-77",
      invoice_date: `${YEAR}-09-06`,
      lines: [{ description: "أدوات مكتبية", amount: 200, account_id: vehicleFree.value, vat_rate: 15 }],
    });
    expect(inv.isError, inv.content[0].text).toBeFalsy();
    const number = (inv.structuredContent as { number: string }).number;
    const doc = await call(grant, "get_document", { number });
    expect(doc.isError, doc.content[0].text).toBeFalsy();
    expect(JSON.stringify(doc.structuredContent)).toContain("أدوات مكتبية");
    expect(JSON.stringify(doc.structuredContent)).toContain('"status":"draft"');
  });

  it("البيانات الأساسية تُضاف مباشرة، والإدخال بالأسماء يفحص أولاً دون حفظ", async () => {
    const { grant } = await connect(betaAdmin);
    const party = await call(grant, "create_contact", { name_ar: "عميل من ChatGPT", roles: ["customer"] });
    expect(party.isError, party.content[0].text).toBeFalsy();
    const tpl = await call(grant, "import_template", { type: "customers" });
    expect(tpl.isError).toBeFalsy();
    const dry = await call(grant, "import_records", { type: "customers", rows: [{ bad_column: "x" }], dry_run: true });
    expect(dry.isError).toBe(true);
    await runInTenant("t_beta", async () => {
      expect(await db.select().from(s.parties).where(eq(s.parties.nameAr, "عميل من ChatGPT"))).toHaveLength(1);
    });
  });

  it("التقرير من القيود المرحّلة، والموظف بلا صلاحية يُرفض بنفس صلاحيات البرنامج", async () => {
    const admin = (await connect(betaAdmin)).grant;
    const tb = await call(admin, "run_report", { report: "trial_balance", from: `${YEAR}-01-01`, to: `${YEAR}-12-31` });
    expect(tb.isError, tb.content[0].text).toBeFalsy();
    expect((await call(admin, "whoami")).structuredContent).toMatchObject({ tools: { hidden: [] } });

    const clerk = (await connect(betaClerk)).grant;
    // الأداة التي لا يسمح بها دوره لا تظهر له أصلاً، و«من أنا» تذكرها مع الصلاحية الناقصة
    jar.clear();
    const clerkList = ((await mcp.handleMcp({ jsonrpc: "2.0", id: 3, method: "tools/list" }, clerk)) as Call).result!.tools!.map((t) => t.name);
    expect(clerkList).toContain("whoami");
    expect(clerkList).not.toContain("create_expense");
    const clerkWho = JSON.stringify((await call(clerk, "whoami")).structuredContent);
    expect(clerkWho).toContain("create_expense");
    expect(clerkWho).toContain("missingPermission");
    const denied = await call(clerk, "create_expense", { date: `${YEAR}-09-05`, account_id: 1, amount: 10, description: "x", payer: "unpaid" });
    expect(denied.isError).toBe(true);
    expect(denied.content[0].text).toContain("صلاحية");
    expect(denied.structuredContent).toMatchObject({ error: { code: "permission_denied", retryable: false } });
    expect(clerkList).not.toContain("approve_document");
    const noApprove = await call(clerk, "approve_document", { number: "EX-1" });
    expect(noApprove.structuredContent).toMatchObject({ error: { code: "permission_denied" } });
    const noReport = await call(clerk, "run_report", { report: "trial_balance" });
    expect(noReport.isError).toBe(true);
  });

  it("الفصل يوقف الربط فوراً، والمستخدم يفصل ربطه هو فقط", async () => {
    const mine = await connect(betaAdmin);
    const theirs = await connect(betaClerk);
    expect(await oauth.revokeGrant("t_beta", theirs.grant.id, betaAdmin)).toBe(false);
    expect(await oauth.revokeGrant("public", mine.grant.id)).toBe(false);
    expect(await oauth.revokeGrant("t_beta", mine.grant.id, betaAdmin)).toBe(true);
    expect(await oauth.grantForToken(mine.tokens.access_token)).toBeNull();
    expect(await oauth.refreshGrant({ refreshToken: mine.tokens.refresh_token, clientId: mine.client.id })).toBeNull();
    // المدير يفصل ربط أي مستخدم في شركته
    expect(await oauth.revokeGrant("t_beta", theirs.grant.id)).toBe(true);
    expect((await oauth.listGrants("t_beta", betaClerk)).map((g) => g.id)).not.toContain(theirs.grant.id);
  });
});
