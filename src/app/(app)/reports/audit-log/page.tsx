import { asc } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import { todayRiyadh } from "@/lib/dates";
import { auditTrail } from "@/lib/reports";
import { TABLES } from "@/lib/export";
import { auditFieldLabel } from "@/lib/records";
import { WAYBILL_STATUS } from "@/data/waybills";
import { INVOICE_STATUS, NOTE_STATUS, RECEIPT_STATUS } from "@/data/sales";
import { CUSTODY_STATUS, EVALUATION_STATUS, HR_ACTION_STATUS, LEAVE_STATUS } from "@/data/hr";
import { ADVANCE_STATUS, PAYROLL_STATUS } from "@/data/payroll";
import { EXPENSE_STATUS, PURCHASE_STATUS } from "@/data/purchases";
import { BREAKDOWN_STATUS, MAINTENANCE_STATUS } from "@/data/maintenance";
import { ENTRY_STATUS } from "@/data/journal";
import { QUOTE_STATUS } from "@/lib/quotations-data";
import { PO_STATUS, PR_STATUS } from "@/lib/purchasing";
import { C, param, PeriodFilter, periodFrom, ReportHeader, RTable, type ReportParams } from "../report-ui";

const ACTION = { create: "إنشاء", update: "تعديل", delete: "حذف" } as Record<string, string>;
// جداول لا تُصدَّر لكنها تظهر في السجل؛ لا اسم إنجليزي في السجل (ملاحظة العميل التجريبي 15)
const TABLE = new Map<string, string>([
  ...TABLES,
  ["purchase_requests", "طلبات الشراء"], ["purchase_request_lines", "أصناف طلبات الشراء"], ["purchase_orders", "أوامر الشراء"],
  ["purchase_order_lines", "بنود أوامر الشراء"], ["quotations", "عروض الأسعار"], ["quotation_lines", "بنود عروض الأسعار"],
  ["bank_reconciliation_items", "بنود التسوية البنكية"], ["fuel_card_statements", "كشوف بطاقات الوقود"], ["maintenance_types", "أنواع الصيانة"],
  ["client_ops", "العمليات المحمية من التكرار"], ["daily_jobs", "المهام اليومية"], ["deletion_log", "سجل الحذف"],
]);
const LIMIT = 1000;

const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
// الوقت والتاريخ بصيغة الواجهة (يوم/شهر/سنة، توقيت الرياض) بدل «2026-12-01T08:28:35.815+00:00»
const when = (v: string) => {
  if (ISO_DATE.test(v)) return v.replace(ISO_DATE, "$3/$2/$1");
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleString("en-GB", { timeZone: "Asia/Riyadh", dateStyle: "short", timeStyle: "short" });
};
const show = (v: unknown) =>
  v == null || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v).slice(0, 60) : typeof v === "string" && (ISO_TS.test(v) || ISO_DATE.test(v)) ? when(v) : String(v).slice(0, 60);

// السجل للمدقق: الحالة باسمها العربي والمستخدم باسمه بدل «pending_approval» و«1» (ملاحظة العميل التجريبي 15، 2026-12-01)
const STATUS_MAPS: Record<string, Record<string, { label: string }>> = {
  waybills: WAYBILL_STATUS, sales_invoices: INVOICE_STATUS, receipts: RECEIPT_STATUS, adjustment_notes: NOTE_STATUS,
  custody_docs: CUSTODY_STATUS, hr_actions: HR_ACTION_STATUS, leave_requests: LEAVE_STATUS, evaluations: EVALUATION_STATUS, payroll_runs: PAYROLL_STATUS,
  employee_advances: ADVANCE_STATUS, purchase_invoices: PURCHASE_STATUS, expenses: EXPENSE_STATUS, maintenance_orders: MAINTENANCE_STATUS,
  breakdown_requests: BREAKDOWN_STATUS, journal_entries: ENTRY_STATUS, quotations: QUOTE_STATUS, purchase_requests: PR_STATUS, purchase_orders: PO_STATUS,
};
const ANY_STATUS = new Map<string, string>();
for (const m of Object.values(STATUS_MAPS)) for (const [k, v] of Object.entries(m)) if (!ANY_STATUS.has(k)) ANY_STATUS.set(k, v.label);
const BOOL: Record<string, string> = { true: "نعم", false: "لا" };
const USER_FIELD = /(_by|By|user_id|userId)$/;
function readable(entity: string, field: string, v: unknown, users: Map<number, string>) {
  if (v == null || v === "") return "—";
  if (field === "status" && typeof v === "string") return STATUS_MAPS[entity]?.[v]?.label ?? ANY_STATUS.get(v) ?? v;
  if (USER_FIELD.test(field) && (typeof v === "number" || /^\d+$/.test(String(v)))) return users.get(Number(v)) ?? `مستخدم ${v}`;
  if (typeof v === "boolean") return BOOL[String(v)];
  return show(v);
}

/** سجل التدقيق: من أنشأ أو عدّل أو حذف ماذا ومتى، وما الذي تغيّر (للمحاسب والمراجع). */
export default async function AuditLogPage({ searchParams }: { searchParams: Promise<ReportParams> }) {
  await requirePermission("financial_reports", "view");
  const sp = await searchParams;
  const today = todayRiyadh();
  const { from, to } = periodFrom(sp, today);
  const userId = Number(param(sp, "user")) || null;
  const entity = param(sp, "entity") || null;
  const [rows, users] = await Promise.all([auditTrail(db, { from, to, userId, entity, limit: LIMIT }), db.select({ id: s.users.id, name: s.users.name }).from(s.users).orderBy(asc(s.users.name))]);
  const userNames = new Map(users.map((u) => [u.id, u.name]));
  return (
    <>
      <ReportHeader title="سجل التدقيق" period={`من ${from} إلى ${to}`} filename={`سجل-التدقيق-${from}-${to}`} wide note="كل إنشاء وتعديل وحذف مع المستخدم والوقت">
        <PeriodFilter from={from} to={to} today={today}>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-gray-700">المستخدم</span>
            <select name="user" defaultValue={userId ?? ""} className="rounded-lg border border-gray-300 px-3 py-2 text-sm">
              <option value="">الكل</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-gray-700">النوع</span>
            <select name="entity" defaultValue={entity ?? ""} className="rounded-lg border border-gray-300 px-3 py-2 text-sm">
              <option value="">الكل</option>
              {[...TABLE].filter(([t]) => t !== "audit_log" && t !== "client_ops" && t !== "daily_jobs").map(([t, label]) => (
                <option key={t} value={t}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </PeriodFilter>
      </ReportHeader>
      <RTable name="سجل التدقيق" head={["الوقت", "المستخدم", "العملية", "النوع", "الرقم", "ما تغيّر"]}>
        {rows.length === 0 && (
          <tr>
            <C colSpan={6} className="py-8 text-center text-gray-500">
              لا عمليات في هذه الفترة
            </C>
          </tr>
        )}
        {rows.map((r) => {
          const changes = r.action === "update" && r.changes && typeof r.changes === "object" ? Object.entries(r.changes as Record<string, [unknown, unknown]>) : [];
          return (
            <tr key={r.id}>
              <C className="ltr-nums text-xs whitespace-nowrap">{r.at.toLocaleString("en-GB", { timeZone: "Asia/Riyadh", dateStyle: "short", timeStyle: "short" })}</C>
              <C className="whitespace-nowrap">{r.user ?? "النظام"}</C>
              <C className={r.action === "delete" ? "text-red-700" : ""}>{ACTION[r.action] ?? r.action}</C>
              <C className="text-xs">{TABLE.get(r.entity) ?? r.entity}</C>
              <C className="ltr-nums text-xs">{r.entityId}</C>
              <C className="text-xs text-gray-600">
                {changes.slice(0, 6).map(([k, [before, after]]) => (
                  <div key={k}>
                    {auditFieldLabel(k)}: <span className="text-gray-400 line-through">{readable(r.entity, k, before, userNames)}</span> ← {readable(r.entity, k, after, userNames)}
                  </div>
                ))}
                {changes.length > 6 && <div>و{changes.length - 6} خانات أخرى</div>}
              </C>
            </tr>
          );
        })}
      </RTable>
      {rows.length === LIMIT && <p className="mt-2 text-xs text-amber-700">يُعرض آخر {LIMIT} عملية؛ ضيّق الفترة أو اختر مستخدماً أو نوعاً لرؤية الباقي.</p>}
    </>
  );
}
