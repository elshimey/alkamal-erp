import "server-only";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { can, hasSpecial, type Entity } from "@/lib/permissions";
import type { CurrentUser } from "@/lib/auth";
import { NOTE_SIDES } from "@/data/sales";
import { approveWaybill } from "@/lib/waybills";
import { issueInvoice } from "@/lib/invoices";
import { postReceipt } from "@/lib/receipts";
import { approveExpense, postPayment, postPurchaseInvoice } from "@/lib/purchases";
import { postNote } from "@/lib/notes";
import { postManualEntry } from "@/lib/journal";
import { postStockDoc } from "@/lib/inventory";
import { approveCustody, approveHrAction, approveLeave } from "@/lib/hr";
import { approveMaintenanceOrder } from "@/lib/maintenance";
import { approvePayrollRun, payAdvance, payPayrollEmployees, payrollRunBalances } from "@/lib/payroll";
import { todayRiyadh } from "@/lib/dates";
import { aiError, defineTool, type AiTool } from "@/lib/ai/tool-kit";

// الاعتماد والترحيل والإصدار من كلود أو ChatGPT بصلاحية «اعتماد» للمستخدم نفسه (قرار أحمد 2026-12-11: «مثل وافق بصلاحياته»).
// كل نوع يستدعي الدالة نفسها التي يستدعيها زر الشاشة، بفحوصها كلها (الفترة المقفلة، الوثيقة الحاجبة، الصندوق السالب…).
// لا حذف ولا إرجاع لمسودة من هنا.

type Opts = { odometer_end?: number; override_reason?: string; cash_account_id?: number };
interface Finalizer {
  table: string;
  label: string;
  /** صلاحية الاعتماد في شاشته */
  entity: (row: Record<string, unknown>) => Entity;
  ready: (row: Record<string, unknown>) => boolean;
  run: (id: number, user: CurrentUser, o: Opts) => Promise<unknown>;
  done: string;
}

const isDraft = (r: Record<string, unknown>) => r.status === "draft";
const noteEntity = (r: Record<string, unknown>): Entity =>
  (String(r.kind).startsWith("purchase") ? NOTE_SIDES.purchase.entity : NOTE_SIDES.sales.entity) as Entity;

export const FINALIZERS: Record<string, Finalizer> = {
  waybills: {
    table: "waybills",
    label: "شحنة",
    entity: () => "waybills",
    ready: (r) => ["draft", "in_transit", "delivered"].includes(String(r.status)),
    run: (id, user, o) =>
      approveWaybill(db, id, { userId: user.id, canOverride: hasSpecial(user.perms, "override_controls"), overrideReason: o.override_reason ?? "", odometerEnd: o.odometer_end ?? null }),
    done: "اعتُمدت الشحنة وقُيدت تكلفتها",
  },
  sales_invoices: { table: "sales_invoices", label: "فاتورة مبيعات", entity: () => "sales_invoices", ready: isDraft, run: (id, u) => issueInvoice(db, id, u.id), done: "صدرت الفاتورة برقمها الرسمي ورُحّل قيدها" },
  receipts: { table: "receipts", label: "سند قبض", entity: () => "receipts", ready: isDraft, run: (id, u) => postReceipt(db, id, { userId: u.id }), done: "رُحّل سند القبض" },
  purchase_invoices: { table: "purchase_invoices", label: "فاتورة مورد", entity: () => "purchase_invoices", ready: isDraft, run: (id, u) => postPurchaseInvoice(db, id, u.id), done: "رُحّلت فاتورة المورد" },
  expenses: { table: "expenses", label: "مصروف", entity: () => "expenses", ready: (r) => r.status === "pending" || r.status === "draft", run: (id, u) => approveExpense(db, id, u.id), done: "اعتُمد المصروف ورُحّل قيده" },
  payments: { table: "payments", label: "سند صرف", entity: () => "payments", ready: isDraft, run: (id, u) => postPayment(db, id, { userId: u.id }), done: "رُحّل سند الصرف" },
  notes: { table: "adjustment_notes", label: "إشعار", entity: noteEntity, ready: isDraft, run: (id, u) => postNote(db, id, u.id), done: "رُحّل الإشعار" },
  journal_entries: { table: "journal_entries", label: "قيد يومية", entity: () => "journal_entries", ready: (r) => isDraft(r) && !r.source_type, run: (id, u) => postManualEntry(db, id, u.id), done: "رُحّل القيد" },
  stock_docs: { table: "stock_docs", label: "مستند مخزون", entity: () => "inventory", ready: isDraft, run: (id, u) => postStockDoc(db, id, u.id), done: "رُحّل مستند المخزون" },
  maintenance_orders: { table: "maintenance_orders", label: "أمر صيانة", entity: () => "maintenance", ready: isDraft, run: (id, u) => approveMaintenanceOrder(db, id, { userId: u.id }), done: "اعتُمد أمر الصيانة ورُحّل قيده" },
  leaves: { table: "leave_requests", label: "إجازة", entity: () => "leaves", ready: (r) => r.status === "pending", run: (id, u) => approveLeave(db, id, { userId: u.id }), done: "اعتُمدت الإجازة" },
  custody: { table: "custody_docs", label: "عهدة", entity: () => "custody", ready: isDraft, run: (id, u) => approveCustody(db, id, u.id), done: "اعتُمدت العهدة" },
  hr_actions: { table: "hr_actions", label: "إنذار أو جزاء أو حافز", entity: () => "hr_actions", ready: isDraft, run: (id, u) => approveHrAction(db, id, u.id), done: "اعتُمد" },
  payroll_runs: { table: "payroll_runs", label: "مسير رواتب", entity: () => "payroll", ready: isDraft, run: (id, u) => approvePayrollRun(db, id, { userId: u.id }), done: "اعتُمد المسير ورُحّل قيد الاستحقاق؛ اصرف الرواتب بـ pay_payroll" },
  employee_advances: {
    table: "employee_advances",
    label: "سلفة",
    entity: () => "payroll",
    ready: (r) => r.status === "pending",
    run: (id, u, o) => {
      if (!o.cash_account_id) throw aiError("صرف السلفة يحتاج cash_account_id: الصندوق أو البنك الذي تُصرف منه (lookup cash_accounts)", "invalid_input");
      return payAdvance(db, id, { cashAccountId: o.cash_account_id, userId: u.id });
    },
    done: "صُرفت السلفة ورُحّل قيدها، ويُستقطع قسطها من المسير",
  },
};

/** الشاشات التي يُعتمد منها؛ تظهر الأداة لمن له «اعتماد» في واحدة منها على الأقل */
export const APPROVE_REQUIRES: Record<string, Entity[]> = {
  approve_document: [...new Set(["waybills", "sales_invoices", "receipts", "purchase_invoices", "expenses", "payments", "journal_entries", "inventory", "maintenance", "leaves", "custody", "hr_actions", "payroll"] as Entity[])],
  pay_payroll: ["payroll"],
};

async function findByNumber(number: string) {
  for (const [type, f] of Object.entries(FINALIZERS)) {
    const rows = (await db.execute(sql`select * from ${sql.identifier(f.table)} where number = ${number} limit 1`)) as unknown as Record<string, unknown>[];
    if (rows[0]) return { type, f, row: rows[0] };
  }
  return null;
}

export const APPROVE_TOOLS: AiTool[] = [
  defineTool({
    name: "approve_document",
    title: "اعتماد أو ترحيل أو إصدار مستند",
    description:
      "Approve / post / issue one document by its number with the user's own approve permission, exactly like its button in the app: shipment approval (cost entry), sales invoice issue (official number, VAT, e-invoice), receipt, supplier invoice, expense, payment voucher, credit/debit note, manual journal, stock document, maintenance order, leave, custody, HR action, payroll run (PR-…: accrual entry), employee advance (ADV-…: pays it from cash_account_id). This posts to the ledger and an issued sales invoice cannot be deleted: ALWAYS show the user the document (get_document) and get an explicit yes first. / يعتمد أو يرحّل مستنداً برقمه بصلاحية المستخدم؛ اسأله أولاً.",
    readOnly: false,
    input: z.object({
      number: z.string().min(2).max(40).describe("رقم المستند مثل WB-2026-0001 أو EX-…"),
      odometer_end: z.number().nonnegative().optional().describe("للشحنة: عداد المركبة عند الوصول (اختياري)"),
      override_reason: z.string().max(300).optional().describe("للشحنة: سبب تجاوز وثيقة منتهية حاجبة، لمن له صلاحية التجاوز"),
      cash_account_id: z.number().int().positive().optional().describe("للسلفة: الصندوق أو البنك الذي تُصرف منه"),
    }),
    run: async (a, { user }) => {
      const n = a.number.trim();
      const hit = await findByNumber(n);
      if (!hit) throw aiError(`لا يوجد مستند يُعتمد بالرقم ${n}`, "not_found");
      const { f, row } = hit;
      const entity = f.entity(row);
      if (!can(user.perms, entity, "approve")) throw aiError(`لا تملك صلاحية اعتماد ${f.label} في البرنامج`, "permission_denied");
      if (!f.ready(row)) throw aiError(`${f.label} ${n} حالتها «${String(row.status)}» ولا تحتاج اعتماداً الآن`, "conflict");
      await f.run(Number(row.id), user, a);
      const [after] = (await db.execute(sql`select number, status from ${sql.identifier(f.table)} where id = ${Number(row.id)}`)) as unknown as { number: string; status: string }[];
      return { ok: true, type: hit.type, number: after?.number ?? n, status: after?.status, note: f.done };
    },
  }),
  defineTool({
    name: "pay_payroll",
    title: "صرف رواتب مسير معتمد",
    description:
      "Pay salaries of an APPROVED payroll run (PR-…) to one, several or all employees, exactly like «صرف» on the run page: one posted entry (Dr each employee's salary payable / Cr the cash or bank account). amount omitted = his whole remaining balance; a smaller amount leaves the rest for later; more than the remaining is refused. payment_date on or after the month start. Posts to the ledger: show the user the employees and amounts (get_document on the run) and send confirmed=true only after his explicit yes. / صرف رواتب مسير معتمد لموظف أو أكثر.",
    readOnly: false,
    input: z.object({
      run_number: z.string().min(2).max(40).describe("رقم المسير مثل PR-2026-0001"),
      account_id: z.number().int().positive().describe("الصندوق أو البنك الذي يُصرف منه"),
      payment_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("فارغ = اليوم"),
      employees: z
        .array(z.object({ employee_id: z.number().int().positive(), amount: z.number().positive().optional() }))
        .max(500)
        .optional()
        .describe("فارغ = كل من بقي له شيء"),
      confirmed: z.literal(true).describe("true فقط بعد موافقة المستخدم الصريحة: الصرف يُرحَّل في الدفتر فوراً"),
    }),
    run: async (a, { user }) => {
      if (!can(user.perms, "payroll", "approve")) throw aiError("لا تملك صلاحية صرف الرواتب (اعتماد مسيرات الرواتب)", "permission_denied");
      const n = a.run_number.trim();
      const [run] = (await db.execute(sql`select id, status from payroll_runs where number = ${n} limit 1`)) as unknown as { id: number; status: string }[];
      if (!run) throw aiError(`لا يوجد مسير بالرقم ${n}`, "not_found");
      const balances = await payrollRunBalances(db, Number(run.id));
      const pick = a.employees?.length ? a.employees : [...balances.entries()].filter(([, b]) => b.left > 0 && !b.carriedTo).map(([employee_id]) => ({ employee_id, amount: undefined }));
      const rows = pick.map((e) => ({ employeeId: e.employee_id, amount: e.amount ?? balances.get(e.employee_id)?.left ?? 0 })).filter((r) => r.amount > 0);
      if (!rows.length) throw aiError("لا يبقى لأحد شيء يُصرف في هذا المسير", "conflict");
      await payPayrollEmployees(db, Number(run.id), { accountId: a.account_id, paymentDate: a.payment_date ?? todayRiyadh(), rows, userId: user.id });
      const total = Math.round(rows.reduce((t, r) => t + r.amount, 0) * 100) / 100;
      return { ok: true, number: n, paid: rows.length, total, note: "صُرفت الرواتب ورُحّل قيد الصرف" };
    },
  }),
];
