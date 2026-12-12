import "server-only";
import { asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import * as s from "@/db/schema";
import { can, hasSpecial, type Entity } from "@/lib/permissions";
import { todayRiyadh } from "@/lib/dates";
import {
  accountOptions,
  chargeTypeOptions,
  customerOptions,
  driverOptions,
  employeeOptions,
  locationOptions,
  partyOptions,
  payFromTreeRows,
  productOptions,
  routeOptions,
  vehicleOptions,
} from "@/lib/lookups";
import * as reports from "@/lib/reports";
import { cashFlow } from "@/lib/dashboard";
import { listCriteria } from "@/lib/hr";
import { payrollRunBalances } from "@/lib/payroll";
import { aiError, defineTool, type AiTool } from "@/lib/ai/tool-kit";

// أدوات القراءة: البحث عن السجلات بأسمائها، وقوائم المستندات، ومستند برقمه، والتقارير. كلها بصلاحية المستخدم.

const LOOKUPS = {
  customers: { entity: "parties", label: "العملاء", run: () => customerOptions() },
  suppliers: { entity: "parties", label: "الموردون", run: () => partyOptions("supplier") },
  carriers: { entity: "parties", label: "الناقلون", run: () => partyOptions("carrier") },
  workshops: { entity: "parties", label: "الورش", run: () => partyOptions("workshop") },
  fuel_stations: { entity: "parties", label: "محطات الوقود", run: () => partyOptions("fuel_station") },
  customs_brokers: { entity: "parties", label: "المخلصون", run: () => partyOptions("customs_broker") },
  vehicles: { entity: "vehicles", label: "المركبات (اللوحة)", run: () => vehicleOptions() },
  drivers: { entity: "drivers", label: "السائقون", run: () => driverOptions() },
  employees: { entity: "employees", label: "الموظفون", run: () => employeeOptions() },
  routes: { entity: "routes", label: "المسارات", run: () => routeOptions() },
  locations: { entity: "routes", label: "المدن والمواقع", run: () => locationOptions() },
  products: { entity: "inventory", label: "الأصناف والخدمات", run: () => productOptions() },
  charge_types: { entity: "expenses", label: "بنود المصاريف (على العميل أو الشركة)", run: () => chargeTypeOptions() },
  accounts: { entity: "accounts", label: "شجرة الحسابات (التفصيلية)", run: () => accountOptions() },
  pay_accounts: {
    entity: "accounts",
    label: "حسابات الدفع والقبض (صناديق وبنوك وعهد وأي أصل أو التزام)",
    run: async () => (await payFromTreeRows()).map((a) => ({ value: String(a.id), label: `${a.code} ${a.nameAr}` })),
  },
  expense_accounts: { entity: "expenses", label: "حسابات المصروفات (5 و6 و7)", run: () => accountOptions(["5", "6", "7"]) },
  revenue_accounts: { entity: "sales_invoices", label: "حسابات الإيراد (4)", run: () => accountOptions("4") },
  cost_centers: {
    entity: "cost_centers",
    label: "مراكز التكلفة",
    run: async () => (await db.select().from(s.costCenters).where(eq(s.costCenters.isActive, true)).orderBy(asc(s.costCenters.code))).map((c) => ({ value: String(c.id), label: `${c.code} ${c.nameAr}` })),
  },
  warehouses: {
    entity: "inventory",
    label: "المستودعات",
    run: async () => (await db.select().from(s.warehouses).where(eq(s.warehouses.isActive, true))).map((w) => ({ value: String(w.id), label: w.nameAr })),
  },
  tax_codes: {
    entity: "sales_invoices",
    label: "أنواع الضريبة (بأسماء وافق)",
    run: async () =>
      (await db.select().from(s.taxCodes).where(eq(s.taxCodes.isActive, true)).orderBy(asc(s.taxCodes.sort))).map((t) => ({ value: String(t.id), label: `${t.nameAr} (${Number(t.rate)}%)`, side: t.side })),
  },
  leave_types: {
    entity: "leaves",
    label: "أنواع الإجازات",
    run: async () => (await db.select().from(s.leaveTypes)).map((t) => ({ value: String(t.id), label: t.nameAr })),
  },
  evaluation_criteria: {
    entity: "evaluations",
    label: "معايير التقييم",
    run: async () => (await listCriteria(db, true)).map((c) => ({ value: String(c.id), label: `${c.nameAr} (الوزن ${c.weight})` })),
  },
} satisfies Record<string, { entity: Entity; label: string; run: () => Promise<{ value: string; label: string }[]> }>;

type LookupKind = keyof typeof LOOKUPS;
const lookupKinds = Object.keys(LOOKUPS) as [LookupKind, ...LookupKind[]];

const norm = (v: string) => v.toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/\s+/g, "");

/** قوائم المستندات: الجدول وصلاحيته. أسماء الجداول والأعمدة ثابتة هنا أو من القاعدة نفسها، لا من المستخدم. */
export const DOC_TYPES = {
  waybills: { table: "waybills", entity: "waybills", label: "الشحنات" },
  sales_invoices: { table: "sales_invoices", entity: "sales_invoices", label: "فواتير المبيعات" },
  receipts: { table: "receipts", entity: "receipts", label: "سندات القبض" },
  quotations: { table: "quotations", entity: "sales_invoices", label: "عروض الأسعار" },
  notes: { table: "adjustment_notes", entity: "sales_invoices", label: "الإشعارات الدائنة والمدينة" },
  claims: { table: "customer_claims", entity: "sales_invoices", label: "المطالبات المالية" },
  purchase_invoices: { table: "purchase_invoices", entity: "purchase_invoices", label: "فواتير الموردين" },
  expenses: { table: "expenses", entity: "expenses", label: "المصروفات" },
  payments: { table: "payments", entity: "payments", label: "سندات الصرف" },
  purchase_requests: { table: "purchase_requests", entity: "purchase_invoices", label: "طلبات الشراء" },
  purchase_orders: { table: "purchase_orders", entity: "purchase_invoices", label: "أوامر الشراء" },
  journal_entries: { table: "journal_entries", entity: "journal_entries", label: "القيود اليومية" },
  maintenance_orders: { table: "maintenance_orders", entity: "maintenance", label: "أوامر الصيانة" },
  breakdown_requests: { table: "breakdown_requests", entity: "maintenance", label: "بلاغات الأعطال" },
  violations: { table: "traffic_violations", entity: "violations", label: "المخالفات المرورية" },
  stock_docs: { table: "stock_docs", entity: "inventory", label: "مستندات المخزون" },
  hr_actions: { table: "hr_actions", entity: "hr_actions", label: "الإنذارات والجزاءات والحوافز" },
  leaves: { table: "leave_requests", entity: "leaves", label: "الإجازات" },
  custody: { table: "custody_docs", entity: "custody", label: "العهد" },
  advances: { table: "employee_advances", entity: "payroll", label: "السلف" },
  payroll_runs: { table: "payroll_runs", entity: "payroll", label: "مسيرات الرواتب" },
  fixed_assets: { table: "fixed_assets", entity: "fixed_assets", label: "الأصول الثابتة" },
  vehicles: { table: "vehicles", entity: "vehicles", label: "المركبات" },
  drivers: { table: "drivers", entity: "drivers", label: "السائقون" },
  parties: { table: "parties", entity: "parties", label: "جهات الاتصال" },
  employees: { table: "employees", entity: "employees", label: "الموظفون" },
  products: { table: "products", entity: "inventory", label: "الأصناف" },
} satisfies Record<string, { table: string; entity: Entity; label: string }>;
type DocType = keyof typeof DOC_TYPES;
const docTypes = Object.keys(DOC_TYPES) as [DocType, ...DocType[]];

// أعمدة لا تُرسل أبداً لبرنامج خارجي
const HIDDEN = new Set(["password_hash", "snapshot", "share_token", "qr", "xml", "zatca_xml", "signed_xml", "hash"]);
// اسم الجهة أو الموظف بجانب رقمه
const NAMED: Record<string, { table: string; col: string }> = {
  customer_id: { table: "parties", col: "name_ar" },
  supplier_id: { table: "parties", col: "name_ar" },
  party_id: { table: "parties", col: "name_ar" },
  employee_id: { table: "employees", col: "name_ar" },
  vehicle_id: { table: "vehicles", col: "plate" },
  account_id: { table: "accounts", col: "name_ar" },
  cash_account_id: { table: "accounts", col: "name_ar" },
};

async function tableColumns(table: string) {
  const rows = (await db.execute(sql`select column_name::text as c from information_schema.columns where table_schema = current_schema() and table_name = ${table}`)) as unknown as { c: string }[];
  return rows.map((r) => r.c);
}

const DATE_PREF = ["waybill_date", "invoice_date", "receipt_date", "expense_date", "payment_date", "entry_date", "note_date", "claim_date", "order_date", "request_date", "violation_date", "doc_date", "action_date", "from_date", "advance_date", "acquisition_date", "date", "created_at"];

// من لا يملك «رؤية الأسعار» لا تصله المبالغ، كما في شاشات البرنامج
const MONEY = /amount|total|price|cost|commission|subtotal|vat|salary|allowance|balance/;

function cleanRow(r: Record<string, unknown>, prices = true) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) {
    if (HIDDEN.has(k) || v === null || v === "" || (!prices && MONEY.test(k))) continue;
    out[k] = v instanceof Date ? v.toISOString() : v;
  }
  return out;
}

async function namedSelect(table: string, cols: string[]) {
  const extra = cols
    .filter((c) => NAMED[c])
    .map((c) => sql`, (select x.${sql.identifier(NAMED[c].col)} from ${sql.identifier(NAMED[c].table)} x where x.id = t.${sql.identifier(c)}) as ${sql.identifier(`${c.replace(/_id$/, "")}_name`)}`);
  return sql`select t.* ${sql.join(extra, sql``)} from ${sql.identifier(table)} t`;
}

const seesPrices = (user: { perms: Parameters<typeof can>[0] }) => user.perms.isAdmin || hasSpecial(user.perms, "view_prices");

function needs(user: { perms: Parameters<typeof can>[0] }, entity: Entity) {
  if (!can(user.perms, entity, "view")) throw aiError(`لا تملك صلاحية عرض «${entity}» في البرنامج`);
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "التاريخ بصيغة YYYY-MM-DD");

export const READ_TOOLS: AiTool[] = [
  defineTool({
    name: "whoami",
    title: "من أنا",
    description: "Returns the connected Al Kamal ERP company, the user, today's date (Riyadh) and what the user may do. Call first. / يعرض الشركة والمستخدم وتاريخ اليوم والصلاحيات.",
    readOnly: true,
    input: z.object({}),
    run: async (_a, { user, company, tools }) => ({
      company,
      user: { name: user.name, login: user.login, roles: user.roles.map((r) => r.nameAr), isAdmin: user.perms.isAdmin },
      today: todayRiyadh(),
      rules: [
        "كل مستند تنشئه يُحفظ مسودة باسم المستخدم كأنه أدخله بنفسه. الاعتماد والترحيل والإصدار بأداة approve_document بصلاحيته وبعد موافقته الصريحة. لا تستطيع الحذف أو الإرجاع لمسودة.",
        "مرّر idempotency_key جديداً (UUID) مع كل إنشاء، وأعد استخدامه نفسه عند إعادة المحاولة بعد انقطاع، فلا يتكرر المستند.",
        "المركبة والسائق والجهة والصنف والمسار تُضاف مباشرة لأنها بلا قيد.",
        "استخدم lookup لمعرفة أرقام (id) العملاء والمركبات والحسابات قبل الإنشاء، أو import_records بالأسماء.",
        "المبالغ بالريال ما لم تُذكر العملة، والتواريخ YYYY-MM-DD.",
      ],
      tools,
      canView: Object.fromEntries(Object.entries(DOC_TYPES).map(([k, d]) => [k, can(user.perms, d.entity, "view")])),
    }),
  }),
  defineTool({
    name: "lookup",
    title: "بحث عن سجل",
    description:
      "Find ids by name in the ERP lists (customers, suppliers, vehicles by plate, drivers, accounts by code or name, pay_accounts for cash/bank, routes, products, tax codes...). Returns [{value: id, label}]. / يبحث بالاسم أو الرقم ويعيد المعرّف.",
    readOnly: true,
    input: z.object({
      kind: z.enum(lookupKinds).describe(Object.entries(LOOKUPS).map(([k, v]) => `${k}: ${v.label}`).join("؛ ")),
      query: z.string().optional().describe("جزء من الاسم أو اللوحة أو رقم الحساب؛ فارغ = أول النتائج"),
      limit: z.number().int().min(1).max(200).optional(),
    }),
    run: async ({ kind, query, limit }, { user }) => {
      const l = LOOKUPS[kind];
      needs(user, l.entity);
      const q = query ? norm(query) : "";
      // الحساب يُعرض ويُبحث برقمه واسمه معاً (110101 الصندوق الرئيسي)
      const all = (await l.run()).map(({ value, label, ...rest }) => ({
        value: Number(value),
        label: "code" in rest && rest.code && !label.startsWith(String(rest.code)) ? `${rest.code} ${label}` : label,
        ...("side" in rest ? { side: rest.side } : {}),
      }));
      const hits = q ? all.filter((r) => norm(r.label).includes(q)) : all;
      return { kind, total: hits.length, results: hits.slice(0, limit ?? 50) };
    },
  }),
  defineTool({
    name: "list_documents",
    title: "قائمة مستندات",
    description: "List documents or records of one type, newest first, filtered by status, date range or text. / قائمة مستندات بنوع وحالة وفترة وبحث.",
    readOnly: true,
    input: z.object({
      type: z.enum(docTypes).describe(Object.entries(DOC_TYPES).map(([k, v]) => `${k}: ${v.label}`).join("؛ ")),
      status: z.string().max(30).optional().describe("مثل draft أو approved أو posted أو issued"),
      from: isoDate.optional(),
      to: isoDate.optional(),
      search: z.string().max(100).optional().describe("رقم المستند أو جزء من الاسم أو البيان"),
      limit: z.number().int().min(1).max(200).optional(),
    }),
    run: async ({ type, status, from, to, search, limit }, { user }) => {
      const d = DOC_TYPES[type];
      needs(user, d.entity);
      const cols = await tableColumns(d.table);
      const dateCol = DATE_PREF.find((c) => cols.includes(c));
      const text = ["number", "name_ar", "plate", "description", "reason", "notes", "reference", "supplier_invoice_no"].filter((c) => cols.includes(c));
      const where = [
        status && cols.includes("status") ? sql`t.status::text = ${status}` : undefined,
        from && dateCol ? sql`t.${sql.identifier(dateCol)} >= ${from}` : undefined,
        to && dateCol ? sql`t.${sql.identifier(dateCol)} <= ${to}` : undefined,
        search && text.length ? sql`(${sql.join(text.map((c) => sql`t.${sql.identifier(c)}::text ilike ${`%${search}%`}`), sql` or `)})` : undefined,
      ].filter(Boolean);
      const q = sql`${await namedSelect(d.table, cols)} ${where.length ? sql`where ${sql.join(where as ReturnType<typeof sql>[], sql` and `)}` : sql``} order by t.id desc limit ${limit ?? 50}`;
      const rows = (await db.execute(q)) as unknown as Record<string, unknown>[];
      const prices = seesPrices(user);
      return { type, count: rows.length, rows: rows.map((r) => cleanRow(r, prices)) };
    },
  }),
  defineTool({
    name: "get_document",
    title: "مستند برقمه",
    description: "Get one document by its number (WB-…, INV-…, DRF-…, RC-…, PI-…, EX-…, PV-…, JE-…, QT-…, MO-…, PR-… payroll run with a line per employee, ADV-…) with its lines. / مستند برقمه مع سطوره.",
    readOnly: true,
    input: z.object({ number: z.string().min(2).max(40) }),
    run: async ({ number }, { user }) => {
      const n = number.trim();
      for (const [type, d] of Object.entries(DOC_TYPES)) {
        const cols = await tableColumns(d.table);
        if (!cols.includes("number")) continue;
        const rows = (await db.execute(sql`${await namedSelect(d.table, cols)} where t.number = ${n} limit 1`)) as unknown as Record<string, unknown>[];
        if (!rows.length) continue;
        needs(user, d.entity);
        const prices = seesPrices(user);
        const doc = cleanRow(rows[0], prices);
        const lines = await documentLines(d.table, Number(rows[0].id), prices);
        // المسير المعتمد: المستحق والمصروف والباقي لكل موظف من الدفتر (تجربة 2026-12-12: لم تظهر في الربط)
        const payments =
          d.table === "payroll_runs" && ["approved", "paid"].includes(String(rows[0].status))
            ? [...(await payrollRunBalances(db, Number(rows[0].id))).values()].map((b) => ({ employee_id: b.employeeId, name: b.name, net: b.net, previous_balance: b.prev, due: b.due, paid: b.paid, left: b.left, carried_to_run_id: b.carriedTo?.id ?? null, payments: b.payments.map((p) => ({ amount: p.amount, date: p.date, account: p.account, entry: p.entry })) }))
            : null;
        return { type, document: doc, ...(lines ? { lines } : {}), ...(payments ? { payments } : {}) };
      }
      throw aiError(`لا يوجد مستند برقم ${n}`);
    },
  }),
  defineTool({
    name: "run_report",
    title: "تقرير",
    description:
      "Run an ERP report from posted journal lines: income_statement, balance_sheet, trial_balance, account_ledger (account_id), general_ledger, cost_center_profit, fleet_profit (by vehicle or driver), vat_return, party_balances / aging (side customer|supplier), sales_by_customer, purchases_by_supplier, stock_movement, cash_flow. / تشغيل أي تقرير من مركز التقارير.",
    readOnly: true,
    input: z.object({
      report: z.enum([
        "income_statement",
        "balance_sheet",
        "trial_balance",
        "account_ledger",
        "general_ledger",
        "cost_center_profit",
        "fleet_profit",
        "vat_return",
        "party_balances",
        "aging",
        "sales_by_customer",
        "purchases_by_supplier",
        "stock_movement",
        "cash_flow",
      ]),
      from: isoDate.optional().describe("فارغ = أول السنة الحالية"),
      to: isoDate.optional().describe("فارغ = اليوم"),
      as_of: isoDate.optional().describe("للمركز المالي وأعمار الديون؛ فارغ = اليوم"),
      side: z.enum(["customer", "supplier"]).optional(),
      account_id: z.number().int().optional(),
      by: z.enum(["vehicle", "driver"]).optional(),
      ids: z.array(z.number().int()).max(200).optional().describe("مركبات أو سائقون محددون لربحية الأسطول"),
      include_depreciation: z.boolean().optional(),
      cost_center_id: z.number().int().optional(),
      warehouse_id: z.number().int().optional(),
    }),
    run: async (a, { user }) => {
      const today = todayRiyadh();
      const from = a.from ?? `${today.slice(0, 4)}-01-01`;
      const to = a.to ?? today;
      if (from > to) throw aiError("بداية الفترة بعد نهايتها");
      const fin = () => needs(user, "financial_reports");
      switch (a.report) {
        case "income_statement":
          fin();
          return reports.incomeStatement(db, { from, to });
        case "balance_sheet":
          fin();
          return reports.balanceSheet(db, a.as_of ?? today);
        case "trial_balance":
          fin();
          return reports.trialBalance(db, { from, to, costCenterId: a.cost_center_id });
        case "account_ledger":
          fin();
          if (!a.account_id) throw aiError("account_id مطلوب (ابحث عنه بـ lookup kind=accounts)");
          return reports.accountLedger(db, { accountId: a.account_id, from, to, costCenterId: a.cost_center_id });
        case "general_ledger":
          fin();
          return reports.generalLedger(db, { from, to, costCenterId: a.cost_center_id });
        case "cost_center_profit":
          fin();
          return reports.costCenterProfit(db, from, to, { depreciation: a.include_depreciation ?? true });
        case "fleet_profit":
          fin();
          return reports.fleetProfitability(db, { from, to, by: a.by ?? "vehicle", ids: a.ids, depreciation: a.include_depreciation ?? true });
        case "vat_return":
          fin();
          return reports.vatReturn(db, from, to);
        case "party_balances":
          fin();
          return reports.partyBalances(db, { side: a.side ?? "customer", from, to });
        case "aging":
          fin();
          return reports.partyAging(db, { side: a.side ?? "customer", asOf: a.as_of ?? today });
        case "sales_by_customer":
          fin();
          return reports.salesByCustomer(db, from, to);
        case "purchases_by_supplier":
          fin();
          return reports.purchasesBySupplier(db, from, to);
        case "stock_movement":
          needs(user, "inventory");
          return reports.stockMovement(db, { from, to, warehouseId: a.warehouse_id });
        case "cash_flow":
          fin();
          return cashFlow(db, from, to);
      }
    },
  }),
];

// سطور المستند حيث توجد (البنود، أو سطور القيد)
const LINE_TABLES: Record<string, { table: string; fk: string }> = {
  sales_invoices: { table: "sales_invoice_lines", fk: "invoice_id" },
  purchase_invoices: { table: "purchase_invoice_lines", fk: "invoice_id" },
  journal_entries: { table: "journal_lines", fk: "entry_id" },
  quotations: { table: "quotation_lines", fk: "quotation_id" },
  adjustment_notes: { table: "adjustment_note_lines", fk: "note_id" },
  maintenance_orders: { table: "maintenance_lines", fk: "order_id" },
  purchase_orders: { table: "purchase_order_lines", fk: "order_id" },
  purchase_requests: { table: "purchase_request_lines", fk: "request_id" },
  stock_docs: { table: "stock_doc_lines", fk: "doc_id" },
  payroll_runs: { table: "payroll_lines", fk: "run_id" },
  customer_claims: { table: "customer_claim_items", fk: "claim_id" },
};

async function documentLines(table: string, id: number, prices: boolean) {
  const lt = LINE_TABLES[table];
  if (!lt) return null;
  const cols = await tableColumns(lt.table);
  if (!cols.includes(lt.fk)) return null;
  const rows = (await db.execute(sql`${await namedSelect(lt.table, cols)} where t.${sql.identifier(lt.fk)} = ${id} order by t.id`)) as unknown as Record<string, unknown>[];
  return rows.map((r) => cleanRow(r, prices));
}
