import { and, asc, desc, eq, gte, ilike, inArray, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Db, Tx } from "@/db";
import * as s from "@/db/schema";
import { averageCost, issueForMaintenanceTx, onHand, removeMovesTx } from "@/lib/inventory";
import { createJournalEntryTx, deleteEntryTx, nextDocumentNumber } from "@/lib/ledger";
import { lineVat, round2 } from "@/lib/invoice-posting";
import { approveExpenseWith, payableAccountFor, purchasePostingLines } from "@/lib/purchases";
import { rateOn } from "@/lib/waybills";
import { PURCHASE_ACCOUNTS } from "@/data/purchases";
import { BREAKDOWN_APPROVAL_LIMIT, maintenanceAccountCode, PLAN_ALERT_DAYS, PLAN_ALERT_KM, type MaintenanceType } from "@/data/maintenance";
import { notifyDriver } from "@/lib/driver-notify";
import { notifyOffice } from "@/lib/office-notify";
import { cashAccountFor } from "@/lib/banks";
import { checkCustomValue } from "@/lib/custom-lists";

// الصيانة: طلب العطل ← أمر الصيانة ببنوده ← قيد على مركز تكلفة المركبة عند الاعتماد.
// القطع تُشترى على الأمر (دائنة للورشة الخارجية أو للصندوق)، أو تُصرف من المستودع بمتوسط التكلفة.

const num = (v: string | null | undefined) => (v == null ? 0 : Number(v));

async function accountIdByCode(db: Db | Tx, code: string) {
  const [row] = await db.select({ id: s.accounts.id }).from(s.accounts).where(eq(s.accounts.code, code));
  if (!row) throw new Error(`الحساب ${code} غير موجود في الشجرة`);
  return row.id;
}

const addDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

// ───────────── طلبات العطل ─────────────

export interface BreakdownInput {
  vehicleId: number;
  driverId?: number | null;
  reportDate: string;
  description: string;
  priority?: "low" | "normal" | "urgent";
  estimatedCost?: number | null;
  maintenanceTypeId?: number | null;
  userId?: number;
}

export async function createBreakdownRequest(db: Db | Tx, input: BreakdownInput) {
  if (!input.description.trim()) throw new Error("اكتب وصف العطل");
  return db.transaction(async (tx) => {
    const number = await nextDocumentNumber(tx, "breakdown_request", "BR", Number(input.reportDate.slice(0, 4)));
    const [r] = await tx
      .insert(s.breakdownRequests)
      .values({
        number,
        vehicleId: input.vehicleId,
        driverId: input.driverId ?? null,
        reportDate: input.reportDate,
        description: input.description.trim(),
        priority: input.priority ?? "normal",
        estimatedCost: input.estimatedCost != null ? String(input.estimatedCost) : null,
        maintenanceTypeId: input.maintenanceTypeId ?? null,
        createdBy: input.userId,
      })
      .returning();
    return r;
  });
}

async function lockRequest(tx: Tx, id: number) {
  const [r] = await tx.select().from(s.breakdownRequests).where(eq(s.breakdownRequests.id, id)).for("update");
  if (!r) throw new Error("طلب العطل غير موجود");
  return r;
}

/** مراجعة المشرف: يعتمده مباشرة إن كانت التكلفة ضمن الحد، وإلا يحوّله لاعتماد المدير. */
export async function reviewBreakdownRequest(db: Db | Tx, id: number, opts: { estimatedCost?: number | null; userId?: number; limit?: number; note?: string | null } = {}) {
  return db.transaction(async (tx) => {
    const r = await lockRequest(tx, id);
    if (r.status !== "pending_supervisor") throw new Error("الطلب ليس بانتظار المشرف");
    const cost = opts.estimatedCost ?? (r.estimatedCost != null ? num(r.estimatedCost) : null);
    if (cost == null) throw new Error("حدد التكلفة التقديرية قبل المراجعة");
    const status = cost > (opts.limit ?? BREAKDOWN_APPROVAL_LIMIT) ? "pending_approval" : "approved";
    const [row] = await tx
      .update(s.breakdownRequests)
      .set({
        status,
        estimatedCost: String(cost),
        reviewedBy: opts.userId ?? null,
        reviewedAt: new Date(),
        reviewNote: opts.note?.trim() || null,
        // ضمن حد المشرف: المراجعة نفسها اعتماد، فيُسجَّل وقتها للاعتماد أيضاً
        approvedBy: status === "approved" ? (opts.userId ?? null) : null,
        approvedAt: status === "approved" ? new Date() : null,
      })
      .where(eq(s.breakdownRequests.id, id))
      .returning();
    if (status === "approved") await notifyDriver(tx, r.driverId, { kind: "maint_approved", body: r.number, href: "/driver/breakdown" });
    else await notifyOffice(tx, { kind: "breakdown_escalated", text: `طلب العطل ${r.number} يحتاج اعتماد المدير (تكلفة تقديرية ${Math.round(cost).toLocaleString("en")})`, href: "/maintenance/requests" });
    return row;
  });
}

export async function approveBreakdownRequest(db: Db | Tx, id: number, userId?: number, note?: string | null) {
  return db.transaction(async (tx) => {
    const r = await lockRequest(tx, id);
    if (r.status !== "pending_approval") throw new Error("الطلب ليس بانتظار الاعتماد");
    await tx
      .update(s.breakdownRequests)
      .set({ status: "approved", approvedBy: userId ?? null, approvedAt: new Date(), approvalNote: note?.trim() || null })
      .where(eq(s.breakdownRequests.id, id));
    await notifyDriver(tx, r.driverId, { kind: "maint_approved", body: r.number, href: "/driver/breakdown" });
  });
}

export async function rejectBreakdownRequest(db: Db | Tx, id: number, reason: string) {
  if (!reason.trim()) throw new Error("اكتب سبب الرفض");
  return db.transaction(async (tx) => {
    const r = await lockRequest(tx, id);
    if (!["pending_supervisor", "pending_approval", "approved"].includes(r.status)) throw new Error("لا يمكن رفض طلب تحت التنفيذ أو مكتمل");
    await tx.update(s.breakdownRequests).set({ status: "rejected", rejectReason: reason.trim() }).where(eq(s.breakdownRequests.id, id));
    await notifyDriver(tx, r.driverId, { kind: "maint_rejected", body: `${r.number}: ${reason.trim()}`, href: "/driver/breakdown" });
  });
}

// ───────────── أوامر الصيانة ─────────────

export interface OrderInput {
  vehicleId: number;
  orderDate: string;
  type: MaintenanceType;
  /** نوع أضافه المستخدم (يتصرف مثل type) */
  typeClassId?: number | null;
  provider: "internal" | "external";
  supplierId?: number | null;
  supplierInvoiceNo?: string | null;
  /** فاتورة مورد مرحّلة لنفس الورشة: تحمل الذمة، فلا يقيد الأمر ذمة ثانية */
  purchaseInvoiceId?: number | null;
  cashAccountId?: number | null;
  odometer?: number | null;
  breakdownRequestId?: number | null;
  planId?: number | null;
  currencyCode?: string;
  notes?: string | null;
  userId?: number;
}

export async function createMaintenanceOrder(db: Db | Tx, input: OrderInput) {
  return db.transaction(async (tx) => {
    const [vehicle] = await tx.select().from(s.vehicles).where(eq(s.vehicles.id, input.vehicleId));
    if (!vehicle) throw new Error("المركبة غير موجودة");
    if (input.provider === "external" && !input.supplierId) throw new Error("اختر الورشة الخارجية أو المورد");
    // الورشة الداخلية قد تشتري القطع من مورد آجل بدل الصندوق
    if (input.supplierId) await payableAccountFor(tx, input.supplierId, "workshop");
    await checkCustomValue(tx, "maintenance_kind", input.type, input.typeClassId ?? null);
    const linkedId = input.purchaseInvoiceId ?? null;
    if (linkedId) await checkLinkedPurchaseInvoice(tx, linkedId, input.supplierId ?? null);
    // رقم الورشة الخارجي يبقى في الفاتورة المربوطة نفسها
    const invoiceNo = linkedId ? null : input.supplierInvoiceNo?.trim() || null;
    if (invoiceNo && input.supplierId) await checkWorkshopInvoiceNo(tx, input.supplierId, invoiceNo);
    if (input.breakdownRequestId) {
      const r = await lockRequest(tx, input.breakdownRequestId);
      if (r.status !== "approved") throw new Error(`طلب العطل ${r.number} غير معتمد`);
      if (r.vehicleId !== input.vehicleId) throw new Error("طلب العطل لمركبة أخرى");
      await tx.update(s.breakdownRequests).set({ status: "in_progress" }).where(eq(s.breakdownRequests.id, r.id));
    }
    if (input.planId) {
      const [plan] = await tx.select().from(s.maintenancePlans).where(eq(s.maintenancePlans.id, input.planId));
      if (!plan || plan.vehicleId !== input.vehicleId) throw new Error("الخطة الدورية لمركبة أخرى");
    }
    const currency = input.currencyCode ?? "SAR";
    const number = await nextDocumentNumber(tx, "maintenance_order", "MO", Number(input.orderDate.slice(0, 4)));
    const [o] = await tx
      .insert(s.maintenanceOrders)
      .values({
        number,
        vehicleId: input.vehicleId,
        orderDate: input.orderDate,
        type: input.type,
        typeClassId: input.typeClassId ?? null,
        provider: input.provider,
        supplierId: input.supplierId ?? null,
        supplierInvoiceNo: input.supplierId ? invoiceNo : null,
        purchaseInvoiceId: linkedId,
        cashAccountId: input.supplierId ? null : (input.cashAccountId ?? null),
        odometer: input.odometer ?? null,
        breakdownRequestId: input.breakdownRequestId ?? null,
        planId: input.planId ?? null,
        currencyCode: currency,
        exchangeRate: String(await rateOn(tx, currency, input.orderDate)),
        notes: input.notes || null,
        createdBy: input.userId,
      })
      .returning();
    return o;
  });
}

async function lockOrder(tx: Tx, id: number) {
  const [o] = await tx.select().from(s.maintenanceOrders).where(eq(s.maintenanceOrders.id, id)).for("update");
  if (!o) throw new Error("أمر الصيانة غير موجود");
  return o;
}

async function recomputeTotals(tx: Tx, orderId: number) {
  const [t] = await tx
    .select({ subtotal: sql<string>`coalesce(sum(${s.maintenanceLines.amount}), 0)`, vat: sql<string>`coalesce(sum(${s.maintenanceLines.vatAmount}), 0)` })
    .from(s.maintenanceLines)
    .where(eq(s.maintenanceLines.orderId, orderId));
  const subtotal = round2(num(t.subtotal));
  const vat = round2(num(t.vat));
  await tx
    .update(s.maintenanceOrders)
    .set({ subtotal: String(subtotal), vatTotal: String(vat), total: String(round2(subtotal + vat)) })
    .where(eq(s.maintenanceOrders.id, orderId));
}

export interface MaintenanceLineInput {
  kind: "part" | "labor";
  // قطعة من المستودع: تُصرف بمتوسط التكلفة عند الاعتماد ولا تدخل في ذمة الورشة
  productId?: number | null;
  warehouseId?: number | null;
  description: string;
  quantity?: number;
  /** فارغ مسموح لقطعة تُصرف من المخزون فقط (تُحمّل بمتوسط تكلفتها) */
  unitPrice: number | null;
  vatRate?: number;
}

export async function addMaintenanceLines(db: Db | Tx, orderId: number, lines: MaintenanceLineInput[]) {
  return db.transaction(async (tx) => {
    const o = await lockOrder(tx, orderId);
    if (o.status !== "draft") throw new Error("الأمر معتمد؛ أرجعه لمسودة لتعديل البنود");
    const [{ max }] = await tx
      .select({ max: sql<number>`coalesce(max(${s.maintenanceLines.lineNo}), 0)::int` })
      .from(s.maintenanceLines)
      .where(eq(s.maintenanceLines.orderId, orderId));
    const rows = [];
    for (const [i, l] of lines.entries()) {
      const [product] = l.productId ? await tx.select().from(s.products).where(eq(s.products.id, l.productId)) : [];
      if (l.productId && !product) throw new Error("الصنف غير موجود");
      const fromStock = product?.kind === "stock";
      if (fromStock && !l.warehouseId) throw new Error(`حدد المستودع الذي تُصرف منه ${product.nameAr}`);
      const description = l.description.trim() || product?.nameAr || "";
      if (!description) throw new Error("وصف البند إلزامي");
      const qty = l.quantity ?? 1;
      if (!(qty > 0)) throw new Error("الكمية يجب أن تكون أكبر من صفر");
      if (fromStock) {
        const have = await onHand(tx, product.id, l.warehouseId!);
        if (have < qty) throw new Error(`رصيد ${product.nameAr} في المستودع ${have} ${product.unit} فقط`);
        const unit = await averageCost(tx, product.id);
        rows.push({ orderId, lineNo: max + i + 1, kind: "part" as const, productId: product.id, warehouseId: l.warehouseId!, description, quantity: String(qty), unitPrice: String(unit), amount: String(round2(qty * unit)), vatRate: "0", vatAmount: "0" });
        continue;
      }
      if (l.unitPrice == null) throw new Error(`سعر «${description}» إلزامي؛ الصرف بمتوسط التكلفة لأصناف المخزون فقط`);
      const vatRate = l.vatRate ?? 15;
      if (vatRate !== 0 && vatRate !== 15) throw new Error("الضريبة 15% أو بدون");
      const amount = round2(qty * l.unitPrice);
      rows.push({
        orderId,
        lineNo: max + i + 1,
        kind: l.kind,
        productId: product?.id ?? null,
        warehouseId: null,
        description,
        quantity: String(qty),
        unitPrice: String(l.unitPrice),
        amount: String(amount),
        vatRate: String(vatRate),
        vatAmount: String(lineVat(amount, vatRate)),
      });
    }
    if (rows.length) await tx.insert(s.maintenanceLines).values(rows);
    await recomputeTotals(tx, orderId);
  });
}

export async function removeMaintenanceLine(db: Db | Tx, orderId: number, lineId: number) {
  return db.transaction(async (tx) => {
    const o = await lockOrder(tx, orderId);
    if (o.status !== "draft") throw new Error("الأمر معتمد؛ أرجعه لمسودة لتعديل البنود");
    await tx.delete(s.maintenanceLines).where(and(eq(s.maintenanceLines.id, lineId), eq(s.maintenanceLines.orderId, orderId)));
    await recomputeTotals(tx, orderId);
  });
}

/** الاعتماد: قيد الصيانة على مركز تكلفة المركبة، والمركبة تصبح «في الصيانة». */
export async function approveMaintenanceOrder(db: Db | Tx, orderId: number, opts: { cashAccountId?: number | null; userId?: number } = {}) {
  return db.transaction(async (tx) => {
    const o = await lockOrder(tx, orderId);
    if (o.status !== "draft") throw new Error(`الأمر ${o.number} معتمد مسبقاً`);
    const lines = await tx.select().from(s.maintenanceLines).where(eq(s.maintenanceLines.orderId, orderId)).orderBy(asc(s.maintenanceLines.lineNo));
    // الأمر المربوط بفاتورة مورد: الفاتورة قيدت الذمة والتكلفة، فلا تُقيد بنوده المشتراة مرة ثانية
    if (o.purchaseInvoiceId) await checkLinkedPurchaseInvoice(tx, o.purchaseInvoiceId, o.supplierId, o.id);
    if (!lines.length && !o.purchaseInvoiceId) throw new Error("أضف بنداً واحداً على الأقل (قطعة غيار أو شغل يد)");
    const [vehicle] = await tx.select().from(s.vehicles).where(eq(s.vehicles.id, o.vehicleId));
    const stockLines = lines.filter((l) => l.warehouseId);
    const bought = o.purchaseInvoiceId ? [] : lines.filter((l) => !l.warehouseId);
    let creditAccountId = 0;
    const cashAccountId = opts.cashAccountId ?? o.cashAccountId;
    if (!bought.length) {
      // كل البنود من المستودع: لا ذمة ولا صندوق
    } else if (o.supplierId) {
      creditAccountId = await payableAccountFor(tx, o.supplierId, "workshop");
    } else {
      const cash = await cashAccountFor(tx, cashAccountId, "اختر الصندوق أو البنك الذي اشتُريت منه القطع");
      creditAccountId = cash.id;
    }
    const costAccountId = await accountIdByCode(tx, maintenanceAccountCode(o.type));
    const [tax] = await tx.select().from(s.taxCodes).where(eq(s.taxCodes.code, "VAT15-IN"));
    const issued = await issueForMaintenanceTx(tx, o, stockLines, { accountId: costAccountId, costCenterId: vehicle.costCenterId, plate: vehicle.plate });
    if (stockLines.length) await recomputeTotals(tx, orderId);
    const purchased = bought.length
      ? purchasePostingLines(
        {
          number: o.number,
          supplierInvoiceNo: o.supplierInvoiceNo ?? o.number,
          supplierId: o.supplierId,
          currencyCode: o.currencyCode,
          exchangeRate: num(o.exchangeRate),
          payableAccountId: creditAccountId,
        },
          bought.map((l) => ({ accountId: costAccountId, costCenterId: vehicle.costCenterId, description: `${l.description} – ${vehicle.plate}`, amount: num(l.amount), vatAmount: num(l.vatAmount) })),
          await accountIdByCode(tx, PURCHASE_ACCOUNTS.inputVat),
          tax?.id ?? null,
        )
      : [];
    if (!issued.length && !purchased.length && !o.purchaseInvoiceId) throw new Error("قيمة الأمر صفر");
    // المربوط بفاتورة دون قطع من المستودع: لا قيد على الأمر (التكلفة في الفاتورة)
    const entry = issued.length || purchased.length
      ? await createJournalEntryTx(tx, {
        entryDate: o.orderDate,
        description: `أمر صيانة ${o.number} – ${vehicle.plate}`,
        source: { type: "maintenance_order", id: o.id },
        post: true,
        userId: opts.userId,
        lines: [...purchased, ...issued],
      })
      : null;
    await tx
      .update(s.maintenanceOrders)
      .set({ status: "approved", journalEntryId: entry?.id ?? null, approvedBy: opts.userId ?? null, cashAccountId: o.supplierId ? null : cashAccountId })
      .where(eq(s.maintenanceOrders.id, orderId));
    if (vehicle.status === "active") await tx.update(s.vehicles).set({ status: "maintenance", updatedAt: new Date() }).where(eq(s.vehicles.id, vehicle.id));
    return entry;
  });
}

/** الإكمال: المركبة تعود «تعمل»، ويُحدَّث العداد وآخر تنفيذ للخطة الدورية وطلب العطل. */
export async function completeMaintenanceOrder(db: Db | Tx, orderId: number, opts: { completedDate: string; odometer?: number | null }) {
  return db.transaction(async (tx) => {
    const o = await lockOrder(tx, orderId);
    if (o.status !== "approved") throw new Error("الأمر غير معتمد أو مكتمل مسبقاً");
    if (opts.completedDate < o.orderDate) throw new Error("تاريخ الإكمال قبل تاريخ الأمر");
    const odometer = opts.odometer ?? o.odometer;
    await tx.update(s.maintenanceOrders).set({ status: "completed", completedDate: opts.completedDate, odometer }).where(eq(s.maintenanceOrders.id, orderId));
    // تعود المركبة للعمل إن لم يبقَ لها أمر آخر تحت التنفيذ
    const [{ open }] = await tx
      .select({ open: sql<number>`count(*)::int` })
      .from(s.maintenanceOrders)
      .where(and(eq(s.maintenanceOrders.vehicleId, o.vehicleId), eq(s.maintenanceOrders.status, "approved")));
    const [vehicle] = await tx.select().from(s.vehicles).where(eq(s.vehicles.id, o.vehicleId));
    await tx
      .update(s.vehicles)
      .set({
        status: open === 0 && vehicle.status === "maintenance" ? "active" : vehicle.status,
        odometer: odometer && odometer > vehicle.odometer ? odometer : vehicle.odometer,
        updatedAt: new Date(),
      })
      .where(eq(s.vehicles.id, o.vehicleId));
    // آخر تنفيذ بالتاريخ والعداد (عداد الأمر، أو عداد المركبة إن لم يُكتب)
    const doneKm = odometer ?? vehicle.odometer;
    if (o.planId) await tx.update(s.maintenancePlans).set({ lastDoneDate: opts.completedDate, lastDoneKm: doneKm }).where(eq(s.maintenancePlans.id, o.planId));
    if (o.breakdownRequestId) await tx.update(s.breakdownRequests).set({ status: "completed" }).where(eq(s.breakdownRequests.id, o.breakdownRequestId));
  });
}

/** الإرجاع لمسودة: يلغي القيد؛ المركبة تعود «تعمل» إن لم يبقَ لها أمر آخر. */
export async function revertMaintenanceOrder(db: Db | Tx, orderId: number) {
  return db.transaction(async (tx) => {
    const o = await lockOrder(tx, orderId);
    if (o.status !== "approved") throw new Error("الإرجاع متاح للأمر المعتمد غير المكتمل");
    await removeMovesTx(tx, "maintenance_order", orderId);
    await tx.update(s.maintenanceOrders).set({ status: "draft", journalEntryId: null, approvedBy: null }).where(eq(s.maintenanceOrders.id, orderId));
    if (o.journalEntryId) await deleteEntryTx(tx, o.journalEntryId);
    const [{ open }] = await tx
      .select({ open: sql<number>`count(*)::int` })
      .from(s.maintenanceOrders)
      .where(and(eq(s.maintenanceOrders.vehicleId, o.vehicleId), eq(s.maintenanceOrders.status, "approved")));
    if (open === 0) await tx.update(s.vehicles).set({ status: "active", updatedAt: new Date() }).where(and(eq(s.vehicles.id, o.vehicleId), eq(s.vehicles.status, "maintenance")));
  });
}

export async function deleteMaintenanceOrder(db: Db | Tx, orderId: number, opts: { reason: string; userId?: number }) {
  if (!opts.reason.trim()) throw new Error("اكتب سبب الحذف");
  return db.transaction(async (tx) => {
    const o = await lockOrder(tx, orderId);
    if (o.status !== "draft") throw new Error("الحذف متاح للمسودة فقط");
    const lines = await tx.select().from(s.maintenanceLines).where(eq(s.maintenanceLines.orderId, orderId));
    await tx.insert(s.deletionLog).values({ entity: "maintenance_order", entityId: String(orderId), snapshot: { order: o, lines }, reason: opts.reason.trim(), userId: opts.userId });
    await tx.delete(s.maintenanceOrders).where(eq(s.maintenanceOrders.id, orderId));
    // طلب العطل يعود معتمداً بانتظار أمر جديد
    if (o.breakdownRequestId) await tx.update(s.breakdownRequests).set({ status: "approved" }).where(eq(s.breakdownRequests.id, o.breakdownRequestId));
  });
}

// ───────────── الخطة الدورية ─────────────

export interface PlanInput {
  vehicleId: number;
  type: MaintenanceType;
  typeClassId?: number | null;
  title: string;
  intervalDays?: number | null;
  intervalKm?: number | null;
  lastDoneDate?: string | null;
  lastDoneKm?: number | null;
}

/** الخطة بالأيام أو بالكيلومتر أو بهما معاً (أيهما يأتي أولاً). */
function checkPlan(input: PlanInput) {
  const title = input.title.trim();
  if (!title) throw new Error("اسم الصيانة إلزامي");
  const days = input.intervalDays ?? null;
  const km = input.intervalKm ?? null;
  if (days == null && km == null) throw new Error("اكتب المدة بالأيام أو المسافة بالكيلومتر (أو الاثنين)");
  if (days != null && (!Number.isInteger(days) || days < 1 || days > 3650)) throw new Error("المدة بالأيام بين 1 و 3650");
  if (km != null && (!Number.isInteger(km) || km < 100 || km > 1_000_000)) throw new Error("المسافة بالكيلومتر بين 100 و 1,000,000");
  const lastKm = input.lastDoneKm ?? null;
  if (lastKm != null && (!Number.isInteger(lastKm) || lastKm < 0)) throw new Error("عداد آخر تنفيذ رقم صحيح بالكيلومتر");
  return { title, intervalDays: days, intervalKm: km, lastDoneDate: input.lastDoneDate ?? null, lastDoneKm: lastKm };
}

export async function savePlan(db: Db | Tx, input: PlanInput) {
  const v = checkPlan(input);
  const typeClassId = await checkCustomValue(db, "maintenance_kind", input.type, input.typeClassId ?? null);
  const [row] = await db
    .insert(s.maintenancePlans)
    .values({ vehicleId: input.vehicleId, type: input.type, typeClassId, ...v })
    .onConflictDoUpdate({
      target: [s.maintenancePlans.vehicleId, s.maintenancePlans.title],
      set: {
        type: input.type,
        typeClassId,
        intervalDays: v.intervalDays,
        intervalKm: v.intervalKm,
        lastDoneDate: v.lastDoneDate ?? sql`${s.maintenancePlans.lastDoneDate}`,
        lastDoneKm: v.lastDoneKm ?? sql`${s.maintenancePlans.lastDoneKm}`,
        isActive: true,
      },
    })
    .returning();
  return row;
}

/** تعديل خطة بعينها (المركبة والاسم قابلان للتغيير)، مع إيقافها أو إعادة تفعيلها. */
export async function updatePlan(db: Db | Tx, id: number, input: PlanInput & { isActive: boolean }) {
  const v = checkPlan(input);
  const typeClassId = await checkCustomValue(db, "maintenance_kind", input.type, input.typeClassId ?? null);
  const [clash] = await db
    .select({ id: s.maintenancePlans.id })
    .from(s.maintenancePlans)
    .where(and(eq(s.maintenancePlans.vehicleId, input.vehicleId), eq(s.maintenancePlans.title, v.title), sql`${s.maintenancePlans.id} <> ${id}`));
  if (clash) throw new Error("للمركبة خطة أخرى بنفس الاسم");
  const [row] = await db
    .update(s.maintenancePlans)
    .set({ vehicleId: input.vehicleId, type: input.type, typeClassId, ...v, isActive: input.isActive })
    .where(eq(s.maintenancePlans.id, id))
    .returning();
  if (!row) throw new Error("الخطة غير موجودة");
  return row;
}

/** الاستحقاق التالي بالتاريخ = آخر تنفيذ + المدة؛ بلا تنفيذ سابق تُعد مستحقة الآن؛ null = الخطة بالكيلومتر فقط. */
export function nextDue(plan: { lastDoneDate: string | null; intervalDays: number | null }, today: string) {
  if (plan.intervalDays == null) return null;
  return plan.lastDoneDate ? addDays(plan.lastDoneDate, plan.intervalDays) : today;
}

/** الاستحقاق بالكيلومتر: عداد آخر تنفيذ + المسافة (بلا تنفيذ سابق = مستحقة الآن)، والباقي = الاستحقاق − عداد المركبة. */
export function kmDue(plan: { lastDoneKm: number | null; intervalKm: number | null }, odometer: number) {
  if (plan.intervalKm == null) return { dueKm: null, kmLeft: null };
  const dueKm = plan.lastDoneKm != null ? plan.lastDoneKm + plan.intervalKm : odometer;
  return { dueKm, kmLeft: dueKm - odometer };
}

/** حالة الخطة: متأخرة إن تجاوزت التاريخ أو الكيلومتر، وقريبة إن بقي أسبوع أو 1,000 كم، وإلا في موعدها. */
export function planState(days: number | null, kmLeft: number | null): "overdue" | "soon" | "ok" {
  if ((days != null && days < 0) || (kmLeft != null && kmLeft < 0)) return "overdue";
  if ((days != null && days <= PLAN_ALERT_DAYS) || (kmLeft != null && kmLeft <= PLAN_ALERT_KM)) return "soon";
  return "ok";
}

/** الخطط النشطة مع استحقاقها، الأقرب أولاً. */
export async function planSchedule(db: Db | Tx, today: string) {
  const rows = await db
    .select({ p: s.maintenancePlans, plate: s.vehicles.plate, odometer: s.vehicles.odometer, typeLabel: s.lookupValues.label })
    .from(s.maintenancePlans)
    .innerJoin(s.vehicles, eq(s.vehicles.id, s.maintenancePlans.vehicleId))
    .leftJoin(s.lookupValues, eq(s.lookupValues.id, s.maintenancePlans.typeClassId))
    .where(and(eq(s.maintenancePlans.isActive, true), sql`${s.vehicles.status} <> 'sold'`));
  const rank = { overdue: 0, soon: 1, ok: 2 } as const;
  return rows
    .map(({ p, plate, odometer, typeLabel }) => {
      const due = nextDue(p, today);
      const days = due ? Math.round((Date.parse(due) - Date.parse(today)) / 86_400_000) : null;
      const { dueKm, kmLeft } = kmDue(p, odometer);
      return { ...p, plate, odometer, typeLabel, due, days, dueKm, kmLeft, state: planState(days, kmLeft) };
    })
    .sort((a, b) => rank[a.state] - rank[b.state] || (a.days ?? 99_999) - (b.days ?? 99_999) || (a.kmLeft ?? 9e9) - (b.kmLeft ?? 9e9));
}

// ───────────── القوائم والمعاينة (بآلية الفواتير) ─────────────

const like = (q: string) => `%${q.replace(/[%_\\]/g, "\\$&")}%`;

export const ORDER_SORTS = {
  date_desc: "الأحدث أولاً",
  date_asc: "الأقدم أولاً",
  amount_desc: "الأعلى مبلغاً",
  amount_asc: "الأقل مبلغاً",
  vehicle: "حسب المركبة",
} as const;

export interface OrderFilter {
  q?: string;
  status?: "draft" | "approved" | "completed";
  from?: string;
  to?: string;
  vehicleId?: number;
  type?: MaintenanceType;
  provider?: "internal" | "external";
  sort?: keyof typeof ORDER_SORTS;
}

export async function listOrders(db: Db | Tx, f: OrderFilter = {}, limit = 300, offset = 0) {
  const where: SQL[] = [];
  const o = s.maintenanceOrders;
  if (f.status) where.push(eq(o.status, f.status));
  if (f.from) where.push(gte(o.orderDate, f.from));
  if (f.to) where.push(lte(o.orderDate, f.to));
  if (f.vehicleId) where.push(eq(o.vehicleId, f.vehicleId));
  if (f.type) where.push(eq(o.type, f.type));
  if (f.provider) where.push(eq(o.provider, f.provider));
  if (f.q) {
    const q = like(f.q);
    const any = or(ilike(o.number, q), ilike(s.vehicles.plate, q), ilike(s.parties.nameAr, q), ilike(o.supplierInvoiceNo, q), ilike(o.notes, q), ilike(s.breakdownRequests.number, q));
    if (any) where.push(any);
  }
  const order =
    f.sort === "date_asc"
      ? [asc(o.orderDate), asc(o.id)]
      : f.sort === "amount_desc"
        ? [desc(o.total), desc(o.id)]
        : f.sort === "amount_asc"
          ? [asc(o.total), asc(o.id)]
          : f.sort === "vehicle"
            ? [asc(s.vehicles.plate), desc(o.orderDate)]
            : [desc(o.orderDate), desc(o.id)];
  return db
    .select({
      // عدد السطور ومجاميعها في كل الصفحات (للعدادات والإجمالي) دون استعلام ثانٍ
      n: sql<number>`count(*) over()`.mapWith(Number),
      nDraft: sql<number>`count(*) filter (where ${o.status} = 'draft') over()`.mapWith(Number),
      nApproved: sql<number>`count(*) filter (where ${o.status} = 'approved') over()`.mapWith(Number),
      nCompleted: sql<number>`count(*) filter (where ${o.status} = 'completed') over()`.mapWith(Number),
      sumSar: sql<number>`coalesce(sum(${o.total} * ${o.exchangeRate}) over(), 0)`.mapWith(Number),
      o,
      plate: s.vehicles.plate,
      supplier: s.parties.nameAr,
      request: s.breakdownRequests.number,
      plan: s.maintenancePlans.title,
      typeLabel: s.lookupValues.label,
      lines: sql<number>`(select count(*)::int from maintenance_lines ml where ml.order_id = maintenance_orders.id)`,
    })
    .from(o)
    .innerJoin(s.vehicles, eq(s.vehicles.id, o.vehicleId))
    .leftJoin(s.parties, eq(s.parties.id, o.supplierId))
    .leftJoin(s.breakdownRequests, eq(s.breakdownRequests.id, o.breakdownRequestId))
    .leftJoin(s.maintenancePlans, eq(s.maintenancePlans.id, o.planId))
    .leftJoin(s.lookupValues, eq(s.lookupValues.id, o.typeClassId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(...order)
    .limit(limit)
    .offset(offset);
}

/** أمر الصيانة كاملاً للمعاينة والطباعة. */
export async function orderDoc(db: Db | Tx, id: number) {
  const cash = alias(s.accounts, "cash");
  const [row] = await db
    .select({
      o: s.maintenanceOrders,
      plate: s.vehicles.plate,
      supplier: s.parties.nameAr,
      cash: cash.nameAr,
      request: s.breakdownRequests,
      plan: s.maintenancePlans.title,
      entry: s.journalEntries.number,
      typeLabel: s.lookupValues.label,
      linkedInvoice: s.purchaseInvoices.number,
    })
    .from(s.maintenanceOrders)
    .innerJoin(s.vehicles, eq(s.vehicles.id, s.maintenanceOrders.vehicleId))
    .leftJoin(s.parties, eq(s.parties.id, s.maintenanceOrders.supplierId))
    .leftJoin(cash, eq(cash.id, s.maintenanceOrders.cashAccountId))
    .leftJoin(s.breakdownRequests, eq(s.breakdownRequests.id, s.maintenanceOrders.breakdownRequestId))
    .leftJoin(s.maintenancePlans, eq(s.maintenancePlans.id, s.maintenanceOrders.planId))
    .leftJoin(s.journalEntries, eq(s.journalEntries.id, s.maintenanceOrders.journalEntryId))
    .leftJoin(s.lookupValues, eq(s.lookupValues.id, s.maintenanceOrders.typeClassId))
    .leftJoin(s.purchaseInvoices, eq(s.purchaseInvoices.id, s.maintenanceOrders.purchaseInvoiceId))
    .where(eq(s.maintenanceOrders.id, id));
  if (!row) return null;
  const lines = await db
    .select({ l: s.maintenanceLines, product: s.products.code, warehouse: s.warehouses.nameAr })
    .from(s.maintenanceLines)
    .leftJoin(s.products, eq(s.products.id, s.maintenanceLines.productId))
    .leftJoin(s.warehouses, eq(s.warehouses.id, s.maintenanceLines.warehouseId))
    .where(eq(s.maintenanceLines.orderId, id))
    .orderBy(asc(s.maintenanceLines.lineNo));
  return { ...row, lines };
}

/**
 * رقم فاتورة الورشة رقم خارجي من ورقة المورد: لا يتكرر لنفس المورد في فواتير الموردين ولا في أمر صيانة آخر،
 * فلا تُسجَّل فاتورة الورشة مرتين (مرة على الأمر ومرة فاتورة مورد).
 */
export async function checkWorkshopInvoiceNo(tx: Db | Tx, supplierId: number, invoiceNo: string, exceptOrderId?: number) {
  const [dup] = await tx
    .select({ number: s.purchaseInvoices.number })
    .from(s.purchaseInvoices)
    .where(and(eq(s.purchaseInvoices.supplierId, supplierId), eq(s.purchaseInvoices.supplierInvoiceNo, invoiceNo)));
  if (dup) throw new Error(`فاتورة المورد ${invoiceNo} مسجلة مسبقاً في فواتير الموردين (${dup.number})`);
  const [order] = await tx
    .select({ number: s.maintenanceOrders.number })
    .from(s.maintenanceOrders)
    .where(and(eq(s.maintenanceOrders.supplierId, supplierId), eq(s.maintenanceOrders.supplierInvoiceNo, invoiceNo), exceptOrderId ? ne(s.maintenanceOrders.id, exceptOrderId) : undefined));
  if (order) throw new Error(`فاتورة الورشة ${invoiceNo} مسجلة مسبقاً على أمر الصيانة ${order.number}`);
}

/**
 * فاتورة المورد التي يُربط بها أمر الصيانة (قرار أحمد 2026-12-04: «الربط يلغي دين الأمر»):
 * مرحّلة، ولنفس ورشة الأمر، وغير مربوطة بأمر آخر. الفاتورة تحمل الذمة والتكلفة والرقم الخارجي.
 */
export async function checkLinkedPurchaseInvoice(tx: Db | Tx, invoiceId: number, supplierId: number | null, exceptOrderId?: number) {
  const [inv] = await tx.select().from(s.purchaseInvoices).where(eq(s.purchaseInvoices.id, invoiceId));
  if (!inv) throw new Error("فاتورة المورد غير موجودة");
  if (!supplierId) throw new Error("اختر الورشة أو المورد قبل ربط فاتورته");
  if (inv.supplierId !== supplierId) throw new Error(`فاتورة المورد ${inv.number} لمورد آخر غير ورشة الأمر`);
  if (inv.status !== "posted") throw new Error(`فاتورة المورد ${inv.number} غير مرحّلة؛ رحّلها أولاً من «فواتير الموردين»`);
  const [other] = await tx
    .select({ number: s.maintenanceOrders.number })
    .from(s.maintenanceOrders)
    .where(and(eq(s.maintenanceOrders.purchaseInvoiceId, invoiceId), exceptOrderId ? ne(s.maintenanceOrders.id, exceptOrderId) : undefined));
  if (other) throw new Error(`فاتورة المورد ${inv.number} مربوطة مسبقاً بأمر الصيانة ${other.number}`);
  return inv;
}

/** فواتير الموردين المرحّلة التي يمكن ربطها بأمر صيانة (غير مربوطة بأمر آخر). */
export async function linkablePurchaseInvoices(db: Db | Tx, includeId?: number | null) {
  const rows = await db
    .select({ id: s.purchaseInvoices.id, number: s.purchaseInvoices.number, supplierInvoiceNo: s.purchaseInvoices.supplierInvoiceNo, total: s.purchaseInvoices.total, supplier: s.parties.nameAr, linked: s.maintenanceOrders.id })
    .from(s.purchaseInvoices)
    .innerJoin(s.parties, eq(s.parties.id, s.purchaseInvoices.supplierId))
    .leftJoin(s.maintenanceOrders, eq(s.maintenanceOrders.purchaseInvoiceId, s.purchaseInvoices.id))
    .where(eq(s.purchaseInvoices.status, "posted"))
    .orderBy(desc(s.purchaseInvoices.invoiceDate), desc(s.purchaseInvoices.id))
    .limit(500);
  return rows
    .filter((r) => !r.linked || r.id === includeId)
    .map((r) => ({ value: String(r.id), label: `${r.number} · ${r.supplier}${r.supplierInvoiceNo ? ` · ${r.supplierInvoiceNo}` : ""} · ${Number(r.total).toFixed(2)}` }));
}

/** ربط مسودة أمر صيانة بفاتورة مورد مرحّلة أو فكّه (null). */
export async function linkOrderPurchaseInvoice(db: Db | Tx, orderId: number, invoiceId: number | null) {
  return db.transaction(async (tx) => {
    const o = await lockOrder(tx, orderId);
    if (o.status !== "draft") throw new Error(`الأمر ${o.number} معتمد؛ أرجعه لمسودة لتغيير فاتورة المورد`);
    if (invoiceId) await checkLinkedPurchaseInvoice(tx, invoiceId, o.supplierId, o.id);
    await tx
      .update(s.maintenanceOrders)
      .set({ purchaseInvoiceId: invoiceId, ...(invoiceId ? { supplierInvoiceNo: null } : {}) })
      .where(eq(s.maintenanceOrders.id, orderId));
  });
}

/** تعديل بيانات رأس المسودة من الشيت. */
export async function updateDraftOrder(db: Db | Tx, id: number, patch: { orderDate?: string; supplierInvoiceNo?: string; odometer?: string; notes?: string }) {
  return db.transaction(async (tx) => {
    const o = await lockOrder(tx, id);
    if (o.status !== "draft") throw new Error(`الأمر ${o.number} معتمد؛ أرجعه لمسودة لتعديله`);
    const set: Partial<typeof s.maintenanceOrders.$inferInsert> = {};
    if (patch.orderDate !== undefined) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(patch.orderDate)) throw new Error("التاريخ غير صحيح");
      set.orderDate = patch.orderDate;
    }
    if (patch.supplierInvoiceNo !== undefined) {
      set.supplierInvoiceNo = o.supplierId ? patch.supplierInvoiceNo.trim() || null : null;
      if (set.supplierInvoiceNo && o.supplierId) await checkWorkshopInvoiceNo(tx, o.supplierId, set.supplierInvoiceNo, id);
    }
    if (patch.odometer !== undefined) {
      const n = patch.odometer.trim() ? Number(patch.odometer) : null;
      if (n != null && !(Number.isInteger(n) && n >= 0)) throw new Error("قراءة العداد رقم صحيح");
      set.odometer = n;
    }
    if (patch.notes !== undefined) set.notes = patch.notes.trim() || null;
    if (Object.keys(set).length) await tx.update(s.maintenanceOrders).set(set).where(eq(s.maintenanceOrders.id, id));
  });
}

export interface RequestFilter {
  q?: string;
  status?: BreakdownStatusKey;
  from?: string;
  to?: string;
  vehicleId?: number;
  priority?: "low" | "normal" | "urgent";
}
type BreakdownStatusKey = (typeof s.breakdownRequests.$inferSelect)["status"];

export async function listRequests(db: Db | Tx, f: RequestFilter = {}, limit = 300) {
  const r = s.breakdownRequests;
  const where: SQL[] = [];
  if (f.status) where.push(eq(r.status, f.status));
  if (f.from) where.push(gte(r.reportDate, f.from));
  if (f.to) where.push(lte(r.reportDate, f.to));
  if (f.vehicleId) where.push(eq(r.vehicleId, f.vehicleId));
  if (f.priority) where.push(eq(r.priority, f.priority));
  if (f.q) {
    const q = like(f.q);
    const any = or(ilike(r.number, q), ilike(r.description, q), ilike(s.vehicles.plate, q), ilike(s.employees.nameAr, q));
    if (any) where.push(any);
  }
  return db
    .select({ r, plate: s.vehicles.plate, driver: s.employees.nameAr, order: { id: s.maintenanceOrders.id, number: s.maintenanceOrders.number, status: s.maintenanceOrders.status } })
    .from(r)
    .innerJoin(s.vehicles, eq(s.vehicles.id, r.vehicleId))
    .leftJoin(s.drivers, eq(s.drivers.id, r.driverId))
    .leftJoin(s.employees, eq(s.employees.id, s.drivers.employeeId))
    .leftJoin(s.maintenanceOrders, eq(s.maintenanceOrders.breakdownRequestId, r.id))
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(r.reportDate), desc(r.id))
    .limit(limit);
}

export async function requestDoc(db: Db | Tx, id: number) {
  const reviewer = alias(s.users, "reviewer");
  const approver = alias(s.users, "approver");
  const [row] = await db
    .select({
      r: s.breakdownRequests,
      plate: s.vehicles.plate,
      driver: s.employees.nameAr,
      reviewer: reviewer.name,
      approver: approver.name,
      order: { id: s.maintenanceOrders.id, number: s.maintenanceOrders.number, status: s.maintenanceOrders.status, total: s.maintenanceOrders.total },
    })
    .from(s.breakdownRequests)
    .innerJoin(s.vehicles, eq(s.vehicles.id, s.breakdownRequests.vehicleId))
    .leftJoin(s.drivers, eq(s.drivers.id, s.breakdownRequests.driverId))
    .leftJoin(s.employees, eq(s.employees.id, s.drivers.employeeId))
    .leftJoin(reviewer, eq(reviewer.id, s.breakdownRequests.reviewedBy))
    .leftJoin(approver, eq(approver.id, s.breakdownRequests.approvedBy))
    .leftJoin(s.maintenanceOrders, eq(s.maintenanceOrders.breakdownRequestId, s.breakdownRequests.id))
    .where(eq(s.breakdownRequests.id, id));
  return row ?? null;
}

/** أمر صيانة (مسودة، ورشة داخلية) لكل طلب عطل معتمد أو خطة دورية محددة. */
export async function createOrdersFrom(db: Db | Tx, source: { requests?: number[]; plans?: number[] }, opts: { orderDate: string; userId?: number }) {
  const created: string[] = [];
  for (const id of source.requests ?? []) {
    const [r] = await db.select().from(s.breakdownRequests).where(eq(s.breakdownRequests.id, id));
    if (!r) continue;
    const o = await createMaintenanceOrder(db, { vehicleId: r.vehicleId, orderDate: opts.orderDate, type: "mechanical", provider: "internal", breakdownRequestId: r.id, notes: r.description, userId: opts.userId });
    created.push(o.number);
  }
  for (const id of source.plans ?? []) {
    const [p] = await db.select().from(s.maintenancePlans).where(eq(s.maintenancePlans.id, id));
    if (!p) continue;
    const [open] = await db
      .select({ number: s.maintenanceOrders.number })
      .from(s.maintenanceOrders)
      .where(and(eq(s.maintenanceOrders.planId, p.id), sql`${s.maintenanceOrders.status} <> 'completed'`));
    if (open) throw new Error(`للخطة «${p.title}» أمر مفتوح ${open.number}`);
    const o = await createMaintenanceOrder(db, { vehicleId: p.vehicleId, orderDate: opts.orderDate, type: p.type, typeClassId: p.typeClassId, provider: "internal", planId: p.id, notes: p.title, userId: opts.userId });
    created.push(o.number);
  }
  return created;
}

// ───────────── أنواع الصيانة (قائمة يختار منها السائق ويُفلتر بها لاحقاً) ─────────────

export async function saveMaintenanceType(db: Db | Tx, input: { id?: number | null; nameAr: string; nameEn?: string | null; sortOrder?: number | null; isActive: boolean }) {
  const nameAr = input.nameAr.trim();
  if (!nameAr) throw new Error("اكتب اسم نوع الصيانة");
  const values = { nameAr, nameEn: input.nameEn?.trim() || null, sortOrder: input.sortOrder ?? 50, isActive: input.isActive };
  if (input.id) {
    const [row] = await db.update(s.maintenanceTypes).set(values).where(eq(s.maintenanceTypes.id, input.id)).returning();
    if (!row) throw new Error("النوع غير موجود");
    return row;
  }
  const [row] = await db.insert(s.maintenanceTypes).values(values).returning();
  return row;
}

// ───────────── طلبات صيانة السائقين (من تطبيق السائق) ─────────────

// ما يرفعه السائق في الطريق: صيانة أو إطارات، بصورة الفاتورة والمبلغ
const DRIVER_MAINTENANCE_KINDS = ["maintenance", "tires"];
export type DriverRequestStatus = "pending" | "approved" | "rejected" | "voided";

export async function driverMaintenanceRequests(db: Db | Tx, f: { status?: DriverRequestStatus } = {}, limit = 300) {
  const e = s.expenses;
  return db
    .select({
      e,
      plate: s.vehicles.plate,
      driver: s.employees.nameAr,
      kind: s.maintenanceTypes.nameAr,
      order: s.maintenanceOrders.number,
      entry: s.journalEntries.number,
    })
    .from(e)
    .leftJoin(s.vehicles, eq(s.vehicles.id, e.vehicleId))
    .leftJoin(s.drivers, eq(s.drivers.id, e.driverId))
    .leftJoin(s.employees, eq(s.employees.id, s.drivers.employeeId))
    .leftJoin(s.maintenanceTypes, eq(s.maintenanceTypes.id, e.maintenanceTypeId))
    .leftJoin(s.maintenanceOrders, eq(s.maintenanceOrders.id, e.maintenanceOrderId))
    .leftJoin(s.journalEntries, eq(s.journalEntries.id, e.journalEntryId))
    .where(and(inArray(e.driverKind, DRIVER_MAINTENANCE_KINDS), f.status ? eq(e.status, f.status) : undefined))
    .orderBy(desc(e.expenseDate), desc(e.id))
    .limit(limit);
}

export interface DriverRequestApproval {
  /** custody: دفعه السائق من عهدته · cash: دفعته الشركة من صندوق أو بنك · supplier: دين على الورشة */
  payer: "custody" | "cash" | "supplier";
  type: MaintenanceType;
  typeClassId?: number | null;
  cashAccountId?: number | null;
  supplierId?: number | null;
  supplierInvoiceNo?: string | null;
  vatAmount?: number;
  /** نسبة الضريبة المختارة (15 أو 0) تُفصل من إجمالي الطلب. */
  vatRate?: number;
  userId?: number;
}

/**
 * اعتماد طلب صيانة السائق. نوع الصيانة يحدد حساب التكلفة على المركبة.
 * العهدة أو الصندوق: يُعتمد المصروف ويُقيد كما هو.
 * دين على الورشة: يُنشأ أمر صيانة خارجي مكتمل بقيده (الورشة دائنة)، ولا يُقيد المصروف نفسه.
 */
export async function approveDriverMaintenance(db: Db, expenseId: number, a: DriverRequestApproval) {
  return db.transaction(async (tx) => {
    const [e] = await tx.select().from(s.expenses).where(eq(s.expenses.id, expenseId)).for("update");
    if (!e || !e.driverKind || !DRIVER_MAINTENANCE_KINDS.includes(e.driverKind)) throw new Error("طلب الصيانة غير موجود");
    if (e.status !== "pending") throw new Error(`الطلب ${e.number} ليس بانتظار الاعتماد`);
    await checkCustomValue(tx, "maintenance_kind", a.type, a.typeClassId ?? null);
    const total = round2(num(e.amount) + num(e.vatAmount));
    const vat = a.vatRate !== undefined ? round2((total * a.vatRate) / (100 + a.vatRate)) : round2(a.vatAmount ?? num(e.vatAmount));
    if (vat < 0 || vat > round2((total * 15) / 115) + 0.01) throw new Error("الضريبة أكبر من 15% من المبلغ قبلها");
    const accountId = await accountIdByCode(tx, maintenanceAccountCode(a.type));
    if (a.payer !== "supplier") {
      return approveExpenseWith(tx, expenseId, { payer: a.payer === "cash" ? "cash" : "driver_custody", cashAccountId: a.cashAccountId, accountId, vatAmount: vat, userId: a.userId });
    }
    if (!a.supplierId) throw new Error("اختر الورشة أو المورد");
    if (!e.vehicleId) throw new Error("الطلب بلا مركبة؛ لا يُنشأ له أمر صيانة");
    const o = await createMaintenanceOrder(tx, {
      vehicleId: e.vehicleId,
      orderDate: e.expenseDate,
      type: a.type,
      typeClassId: a.typeClassId ?? null,
      provider: "external",
      supplierId: a.supplierId,
      supplierInvoiceNo: a.supplierInvoiceNo || null,
      notes: `طلب السائق ${e.number}`,
      userId: a.userId,
    });
    const net = round2(total - vat);
    await addMaintenanceLines(tx, o.id, [{ kind: "labor", description: e.description, unitPrice: net, vatRate: vat > 0 ? 15 : 0 }]);
    // ضريبة الفاتورة كما هي في صورتها (قد تختلف عن 15% من الصافي بالتقريب)
    await tx.update(s.maintenanceLines).set({ vatAmount: String(vat) }).where(eq(s.maintenanceLines.orderId, o.id));
    await recomputeTotals(tx, o.id);
    const entry = await approveMaintenanceOrder(tx, o.id, { userId: a.userId });
    if (!entry) throw new Error("قيمة الطلب صفر");
    await completeMaintenanceOrder(tx, o.id, { completedDate: e.expenseDate });
    await tx
      .update(s.expenses)
      .set({ status: "approved", rejectReason: null, maintenanceOrderId: o.id, accountId, approvedBy: a.userId ?? null })
      .where(eq(s.expenses.id, expenseId));
    await notifyDriver(tx, e.driverId, { kind: "expense_approved", body: `${e.number} · ${total}`, href: "/driver/expenses" });
    return entry;
  });
}
