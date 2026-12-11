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
import { aiError, defineTool, type AiTool } from "@/lib/ai/tool-kit";

// الاعتماد والترحيل والإصدار من كلود أو ChatGPT بصلاحية «اعتماد» للمستخدم نفسه (قرار أحمد 2026-12-11: «مثل وافق بصلاحياته»).
// كل نوع يستدعي الدالة نفسها التي يستدعيها زر الشاشة، بفحوصها كلها (الفترة المقفلة، الوثيقة الحاجبة، الصندوق السالب…).
// لا حذف ولا إرجاع لمسودة من هنا.

type Opts = { odometer_end?: number; override_reason?: string };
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
};

/** الشاشات التي يُعتمد منها؛ تظهر الأداة لمن له «اعتماد» في واحدة منها على الأقل */
export const APPROVE_REQUIRES: Record<string, Entity[]> = {
  approve_document: [...new Set(["waybills", "sales_invoices", "receipts", "purchase_invoices", "expenses", "payments", "journal_entries", "inventory", "maintenance", "leaves", "custody", "hr_actions"] as Entity[])],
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
      "Approve / post / issue one document by its number with the user's own approve permission, exactly like its button in the app: shipment approval (cost entry), sales invoice issue (official number, VAT, e-invoice), receipt, supplier invoice, expense, payment voucher, credit/debit note, manual journal, stock document, maintenance order, leave, custody, HR action. This posts to the ledger and an issued sales invoice cannot be deleted: ALWAYS show the user the document (get_document) and get an explicit yes first. / يعتمد أو يرحّل مستنداً برقمه بصلاحية المستخدم؛ اسأله أولاً.",
    readOnly: false,
    input: z.object({
      number: z.string().min(2).max(40).describe("رقم المستند مثل WB-2026-0001 أو EX-…"),
      odometer_end: z.number().nonnegative().optional().describe("للشحنة: عداد المركبة عند الوصول (اختياري)"),
      override_reason: z.string().max(300).optional().describe("للشحنة: سبب تجاوز وثيقة منتهية حاجبة، لمن له صلاحية التجاوز"),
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
];
