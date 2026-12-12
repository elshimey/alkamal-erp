import "server-only";
import { baseSql, db } from "@/db";
import * as s from "@/db/schema";
import { runInTenant } from "@/db/tenant";
import { withConfirmMode } from "@/lib/ledger";
import { getCurrentUser, runAsUser, type CurrentUser } from "@/lib/auth";
import { isDriverOnly } from "@/lib/driver-app";
import { errorMessage } from "@/lib/errors";
import { companyCode } from "@/lib/platform";
import { recordError } from "@/lib/error-log";
import { can } from "@/lib/permissions";
import { AiError, inputSchema, type AiTool, type ToolContext } from "@/lib/ai/tool-kit";
import { READ_TOOLS } from "@/lib/ai/tools-read";
import { WRITE_REQUIRES, WRITE_TOOLS } from "@/lib/ai/tools-write";
import { APPROVE_REQUIRES, APPROVE_TOOLS } from "@/lib/ai/tools-approve";
import { CREATE_REQUIRES, CREATE_TOOLS, POSTING_REQUIRES } from "@/lib/ai/tools-create";
import { claimRequest, releaseRequest, saveRequest, type Grant } from "@/lib/ai/oauth";

// خادم MCP (بروتوكول ربط كلود وChatGPT) مكتوب يدوياً دون مكتبة: JSON-RPC 2.0 فوق HTTP، رد JSON واحد لكل طلب.
// كل أداة تعمل داخل شركة صاحب الربط وباسمه وبصلاحياته فقط (runInTenant ثم runAsUser).

export const TOOLS: AiTool[] = [...READ_TOOLS, ...WRITE_TOOLS, ...CREATE_TOOLS, ...APPROVE_TOOLS];
const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER_INFO = { name: "alkamal-erp", title: "الكمال ERP للنقليات", version: "1.0.0" };

export const INSTRUCTIONS = [
  "Al Kamal transport ERP (Arabic, Saudi Arabia, SAR). You act as the signed-in user with his permissions only.",
  "Start with whoami. Use lookup to turn names into ids before creating records; never invent ids.",
  "Write tools accept idempotency_key: pass a new UUID on every create and reuse it when retrying after a timeout, so nothing is created twice.",
  "A failed call returns isError with structuredContent.error {code, retryable, message}: retry only when retryable is true; otherwise explain the Arabic message to the user.",
  "Tools the user's role cannot use are not listed; whoami shows hidden tools and the missing permission.",
  "Every financial or HR document you create is saved as a DRAFT (or pending approval) in the user's name, exactly as if he entered it himself. If the user wants it final, approve_document approves/posts/issues it with his own approve permission, like the button in the app.",
  "approve_document posts to the ledger (an issued sales invoice gets its official number and cannot be deleted): show the user the document and get his explicit yes before calling it. You cannot revert or delete anything; that is done in the app.",
  "There is a direct create tool for every entry screen of the app: shipments, direct sales invoices, invoices from shipments, quotations, receipts, payments, expenses, supplier invoices, notes, manual journal entries, maintenance orders, breakdowns, maintenance plans, purchase requests/orders, stock documents, payroll runs, fuel statements, claims, contracts, HR documents, transfers, violations, fixed assets and installment plans. Use them before import_records.",
  "Master data (contacts, drivers, employees, vehicles, products, warehouses, cost centers, banks/cash boxes, locations, routes) is saved directly.",
  "Tools that post to the ledger on save, exactly like their screen (create_transfer, create_violation, create_installment_plan, create_fixed_asset with offset_account_id), need the user's approve permission and confirmed=true only after his explicit yes.",
  "Amounts are before VAT; choose the VAT type (15 or 0) and the ERP computes VAT. Dates are YYYY-MM-DD (Riyadh).",
  "For bulk entry by names (many shipments, invoices, receipts…) call import_template then import_records with dry_run first.",
  "Reports come only from posted journal lines (run_report). Reply to the user in his language (usually Arabic).",
].join("\n");

type Id = string | number | null;
interface RpcRequest {
  jsonrpc?: string;
  id?: Id;
  method?: string;
  params?: Record<string, unknown>;
}
const ok = (id: Id, result: unknown) => ({ jsonrpc: "2.0", id, result });
const fail = (id: Id, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });

/** ما يتاح لهذا المستخدم من أدوات، وما يُخفى وسببه: أداة الإنشاء تظهر فقط لمن له صلاحية «إنشاء» في شاشتها (كما يخفي وافق ما لا يسمح به الدور). */
export function toolsFor(user: CurrentUser): ToolContext["tools"] {
  const available: string[] = [];
  const hidden: { name: string; missingPermission: string }[] = [];
  for (const t of TOOLS) {
    // ما يُرحَّل عند حفظه (اعتماد أو تحويل أو مخالفة) يظهر لمن له «اعتماد»، وباقي الإنشاء لمن له «إنشاء»
    const approveNeed = APPROVE_REQUIRES[t.name] ?? POSTING_REQUIRES[t.name];
    const [need, action] = approveNeed ? [approveNeed, "approve" as const] : [WRITE_REQUIRES[t.name] ?? CREATE_REQUIRES[t.name], "create" as const];
    if (!need || need.some((e) => can(user.perms, e, action))) available.push(t.name);
    else hidden.push({ name: t.name, missingPermission: `${action}:${need.join("|")}` });
  }
  return { available, hidden };
}

const IDEMPOTENCY = {
  type: "string",
  minLength: 1,
  maxLength: 255,
  description: "Unique key such as a UUID; a retry with the same key returns the original result instead of creating again. / مفتاح فريد يمنع التكرار عند إعادة المحاولة",
};

function toolList(available: string[]) {
  return TOOLS.filter((t) => available.includes(t.name)).map((t) => {
    const schema = inputSchema(t);
    if (!t.readOnly) schema.properties = { ...(schema.properties as object), idempotency_key: IDEMPOTENCY };
    return {
      name: t.name,
      title: t.title,
      description: t.description,
      inputSchema: schema,
      annotations: { title: t.title, readOnlyHint: t.readOnly, destructiveHint: false, idempotentHint: t.readOnly, openWorldHint: false },
    };
  });
}

const textResult = (result: unknown) => {
  const structured = result && typeof result === "object" && !Array.isArray(result) ? (result as Record<string, unknown>) : { result };
  return { content: [{ type: "text", text: JSON.stringify(result, null, 1) }], structuredContent: structured };
};

/** خطأ مفهوم للمساعد: رسالة عربية ورمز، وهل تفيد إعادة المحاولة كما هي (مثل أخطاء وافق). */
const errorResult = (message: string, code: string, retryable = false) => ({
  content: [{ type: "text", text: message }],
  structuredContent: { error: { code, retryable, message } },
  isError: true,
});

async function callTool(name: string, args: unknown, ctx: ToolContext, grantId: number) {
  const tool = BY_NAME.get(name);
  if (!tool) return errorResult(`لا توجد أداة باسم ${name}`, "not_found");
  if (!ctx.tools.available.includes(name)) return errorResult(`لا تملك صلاحية «إنشاء» لهذه الأداة في البرنامج (${name}). اطلب من مدير النظام إضافتها لدورك.`, "permission_denied");
  const raw = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  const parsed = tool.input.safeParse(raw);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".") || "(المدخلات)"}: ${i.message}`).join("\n");
    return errorResult(`مدخلات غير صحيحة:\n${msg}`, "invalid_input");
  }
  // مفتاح عدم التكرار: إعادة الطلب نفسه بعد انقطاع تعيد المستند الأول ولا تنشئ ثانياً
  const key = !tool.readOnly && typeof raw.idempotency_key === "string" && raw.idempotency_key.trim() ? raw.idempotency_key.trim().slice(0, 255) : null;
  if (key) {
    const prior = await claimRequest(grantId, key, name);
    if (prior === "pending") return errorResult("الطلب نفسه ما زال يُنفَّذ؛ انتظر قليلاً ثم أعد المحاولة بالمفتاح نفسه.", "conflict", true);
    if (prior) return textResult({ ...(prior.result as object), replayed: true });
  }
  try {
    const result = await (tool.run as (a: unknown, c: ToolContext) => Promise<unknown>)(parsed.data, ctx);
    // المستند حُفظ؛ فشل حفظ النتيجة للمفتاح لا يجعل الطلب فاشلاً
    if (key) await saveRequest(grantId, key, result).catch((e) => recordError(e, { path: `/mcp:${name}:idempotency` }).catch(() => {}));
    return textResult(result);
  } catch (err) {
    if (key) await releaseRequest(grantId, key).catch(() => {});
    if (err instanceof AiError) return errorResult(err.message, err.code);
    await recordError(err, { path: `/mcp:${name}` }).catch(() => {});
    const msg = errorMessage(err);
    // رسائل البرنامج العربية (الفترة مقفلة، الحساب غير صالح…) تُعاد كما هي؛ والخطأ غير المتوقع قد يفيد معه إعادة المحاولة
    return errorResult(msg, /[\u0600-\u06FF]/.test(msg) ? "invalid_input" : "internal_error", !/[\u0600-\u06FF]/.test(msg));
  }
}

/** المستخدم الذي يعمل باسمه الربط داخل شركته؛ null إن أوقف أو صار حساب سائق فقط. */
export async function grantUser(): Promise<CurrentUser | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  if (isDriverOnly(user.roles)) return null;
  return user;
}

async function companyInfo(schema: string) {
  const [c] = await db.select({ name: s.companyProfile.nameAr }).from(s.companyProfile).limit(1);
  return { name: c?.name ?? "", code: (await companyCode(baseSql, schema)) ?? "" };
}

async function handleOne(req: RpcRequest, grant: Grant): Promise<object | null> {
  const id = req.id ?? null;
  const isNotification = req.id === undefined;
  if (req.jsonrpc !== "2.0" || typeof req.method !== "string") return isNotification ? null : fail(id, -32600, "Invalid Request");
  const method = req.method;
  if (method.startsWith("notifications/")) return null;
  switch (method) {
    case "initialize": {
      const asked = String(req.params?.protocolVersion ?? "");
      return ok(id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return ok(id, {});
    case "tools/list":
      return runInTenant(grant.schema, () =>
        runAsUser(grant.userId, async () => {
          const user = await grantUser();
          return ok(id, { tools: user ? toolList(toolsFor(user).available) : [] });
        }),
      );
    case "resources/list":
      return ok(id, { resources: [] });
    case "prompts/list":
      return ok(id, { prompts: [] });
    case "tools/call": {
      const name = String(req.params?.name ?? "");
      return runInTenant(grant.schema, () =>
        runAsUser(grant.userId, async () => {
          const user = await grantUser();
          if (!user) return ok(id, { content: [{ type: "text", text: "الحساب موقوف أو ليس له صلاحية المكتب؛ أعد الربط بحساب نشط." }], isError: true });
          const ctx: ToolContext = { user, company: await companyInfo(grant.schema), clientName: grant.clientName, tools: toolsFor(user) };
          // فحوص الحفظ نفسها التي في النوافذ: الربط لا يجعل الصندوق أو البنك بالسالب (تجربة 2026-12-12: سند 9,999,999 رُحّل)
          return ok(id, await withConfirmMode("yes", () => callTool(name, req.params?.arguments, ctx, grant.id)));
        }),
      );
    }
    default:
      return isNotification ? null : fail(id, -32601, `Method not found: ${method}`);
  }
}

/** يعالج جسم طلب MCP (طلب واحد أو دفعة) ويعيد الرد، أو null حين لا رد (إشعارات فقط). */
export async function handleMcp(body: unknown, grant: Grant): Promise<object | null> {
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((b) => handleOne(b as RpcRequest, grant)))).filter((x): x is object => x !== null);
    return out.length ? out : null;
  }
  if (!body || typeof body !== "object") return fail(null, -32700, "Parse error");
  return handleOne(body as RpcRequest, grant);
}

