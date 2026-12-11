import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Db, Tx } from "@/db";
import * as s from "@/db/schema";
import { accountPickOptions } from "@/lib/account-options";
import { receivePurchaseTx, removeMovesTx } from "@/lib/inventory";
import { createJournalEntryTx, deleteEntryTx, negMode, nextDocumentNumber, type LineInput } from "@/lib/ledger";
import { NEG_CONFIRM } from "@/lib/neg-confirm";
import { lineVat, round2 } from "@/lib/invoice-posting";
import { rateOn } from "@/lib/waybills";
import type { DocFilter } from "@/lib/doc-filters";
import { docOrder, docWhere } from "@/lib/doc-query";
import { PAYABLE_BY_ROLE, PURCHASE_ACCOUNTS, SUPPLIER_ROLES, isExpenseAccount, type SupplierRole } from "@/data/purchases";
import { notifyDriver } from "@/lib/driver-notify";
import { isPayFromCode, payFromAccountFor } from "@/lib/banks";
import { SALES_ACCOUNTS } from "@/data/sales";
import { WAYBILL_ACCOUNTS } from "@/data/waybills";
import { linkExpenseToWaybillTx, unlinkExpenseTx } from "@/lib/customer-charges";
import { requireTaxCode } from "@/lib/tax-codes";
import { custodyAccountFor } from "@/lib/hr";
import { can, type PermissionSet } from "@/lib/permissions";

// المشتريات والمصروفات وسندات الصرف. كل مستند يُرحّل قيده عند الاعتماد، وكل مدين يقابله دائن
// بالمبلغ نفسه فيبقى القيد متوازناً بالريال مع أي سعر صرف.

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

/** حساب ذمة الجهة: المختار في بطاقتها، وإلا حسب دورها (مورد، ناقل، محطة، ورشة، مخلص). */
export async function payableAccountFor(db: Db | Tx, partyId: number, asRole?: SupplierRole) {
  const [p] = await db.select({ code: s.parties.payableCode }).from(s.parties).where(eq(s.parties.id, partyId));
  if (p?.code && PAYABLE_BY_ROLE.some((r) => r.code === p.code)) return accountIdByCode(db, p.code);
  // المستند يحدد دور الجهة فيه: أمر الصيانة دين «ورشة» على 2104 ولو كانت الجهة مسجلة ناقلاً أو محطة
  // (ملاحظة المختبر 2026-12-04: فاتورة الورشة ذهبت لـ 2102 الناقلين). حساب الذمة المختار في بطاقة الجهة يبقى أولاً.
  if (asRole) return accountIdByCode(db, PAYABLE_BY_ROLE.find((r) => r.role === asRole)!.code);
  const roles = await db.select({ role: s.partyRoles.role }).from(s.partyRoles).where(eq(s.partyRoles.partyId, partyId));
  const hit = PAYABLE_BY_ROLE.find((p) => roles.some((r) => r.role === p.role));
  if (!hit) throw new Error("الجهة ليست مورداً ولا ناقلاً ولا محطة ولا ورشة ولا مخلصاً");
  return accountIdByCode(db, hit.code);
}

/** يتحقق أن الحساب تفصيلي ومن حسابات التكاليف أو المصروفات، ويرجعه. */
async function expenseAccount(db: Db | Tx, accountId: number) {
  const [a] = await db.select().from(s.accounts).where(eq(s.accounts.id, accountId));
  if (!a || !a.isPostable || !a.isActive) throw new Error("اختر حساباً تفصيلياً");
  if (!isExpenseAccount(a.code)) throw new Error(`الحساب ${a.code} ليس حساب تكلفة أو مصروف`);
  return a;
}

export async function vehicleCostCenter(db: Db | Tx, vehicleId: number | null | undefined) {
  if (!vehicleId) return null;
  const [v] = await db.select({ cc: s.vehicles.costCenterId }).from(s.vehicles).where(eq(s.vehicles.id, vehicleId));
  if (!v) throw new Error("المركبة غير موجودة");
  return v.cc;
}

/** أنواع ضريبة «الاحتساب العكسي» (الأساسي وما يتصرف مثله). */
async function reverseTaxIds(db: Db | Tx) {
  const rows = await db.select({ id: s.taxCodes.id }).from(s.taxCodes).where(eq(s.taxCodes.behavior, "reverse"));
  return new Set(rows.map((r) => r.id));
}

async function inputVatTaxCode(db: Db | Tx) {
  const [t] = await db.select().from(s.taxCodes).where(eq(s.taxCodes.code, "VAT15-IN"));
  return t ?? null;
}

// ───────────── فواتير الموردين ─────────────

export interface PurchaseLineInput {
  // يكفي الصنف: المخزني يُقيد على حساب المخزون ويدخل المستودع، والخدمة على حسابها
  accountId?: number | null;
  productId?: number | null;
  warehouseId?: number | null;
  quantity?: number | null;
  vehicleId?: number | null;
  costCenterId?: number | null;
  description: string;
  amount: number;
  // نوع الضريبة (من قائمة وافق)، أو النسبة القديمة 15 أو 0
  taxCodeId?: number | null;
  vatRate?: number;
}

export interface PurchaseInvoiceInput {
  supplierId: number;
  supplierInvoiceNo: string;
  invoiceDate: string;
  dueDate?: string | null;
  currencyCode?: string;
  exchangeRate?: number | null;
  notes?: string | null;
  lines: PurchaseLineInput[];
  post?: boolean;
  userId?: number;
}

/**
 * سطور قيد فاتورة المورد: مدين التكلفة وضريبة المدخلات، دائن ذمة المورد.
 * الاحتساب العكسي: المورد يُقيد له الصافي فقط، والضريبة مدين 1108 ودائن 2109 معاً.
 */
export function purchasePostingLines(
  inv: { number: string; supplierInvoiceNo: string; supplierId: number | null; currencyCode: string; exchangeRate: number; payableAccountId: number },
  lines: { accountId: number; costCenterId: number | null; description: string; amount: number; vatAmount: number; taxCodeId?: number | null; reverse?: boolean }[],
  inputVatAccountId: number,
  inputTaxCodeId: number | null,
  outputVatAccountId?: number,
): LineInput[] {
  const fx = { currencyCode: inv.currencyCode, exchangeRate: inv.exchangeRate };
  const credit = (amount: number, description: string): LineInput => ({ accountId: inv.payableAccountId, credit: amount, ...fx, partyId: inv.supplierId, description });
  const out: LineInput[] = [];
  for (const l of lines) {
    out.push({ accountId: l.accountId, debit: l.amount, ...fx, costCenterId: l.costCenterId, partyId: inv.supplierId, description: l.description }, credit(l.amount, `فاتورة ${inv.supplierInvoiceNo} – ${l.description}`));
    if (l.vatAmount > 0) {
      const taxCodeId = l.taxCodeId ?? inputTaxCodeId;
      out.push({ accountId: inputVatAccountId, debit: l.vatAmount, ...fx, partyId: inv.supplierId, taxCodeId, description: `ضريبة مدخلات – ${l.description}` });
      if (l.reverse) {
        if (!outputVatAccountId) throw new Error("حساب ضريبة المخرجات غير محدد للاحتساب العكسي");
        out.push({ accountId: outputVatAccountId, credit: l.vatAmount, ...fx, partyId: inv.supplierId, taxCodeId, description: `احتساب عكسي – ${l.description}` });
      } else out.push(credit(l.vatAmount, `ضريبة فاتورة ${inv.supplierInvoiceNo}`));
    }
  }
  return out;
}

/** سطور فاتورة المورد بعد الفحص (الصنف المخزني بمستودعه وكميته، والخدمة بحسابها، ومركز التكلفة والضريبة) ومجاميعها. */
async function buildPurchaseLines(tx: Tx, input: PurchaseLineInput[]) {
  const tax = await inputVatTaxCode(tx);
  const lines: (typeof s.purchaseInvoiceLines.$inferInsert)[] = [];
  const rows = input;
  for (const [i, l] of rows.entries()) {
    if (!(l.amount > 0)) throw new Error(`السطر ${i + 1}: المبلغ إلزامي`);
    const [product] = l.productId ? await tx.select().from(s.products).where(eq(s.products.id, l.productId)) : [];
    if (l.productId && !product) throw new Error(`السطر ${i + 1}: الصنف غير موجود`);
    const stock = product?.kind === "stock";
    if (stock && (!l.warehouseId || !((l.quantity ?? 0) > 0))) throw new Error(`السطر ${i + 1}: حدد المستودع والكمية للصنف ${product.nameAr}`);
    const accountId = stock ? product.accountId : (l.accountId ?? product?.accountId);
    if (!accountId) throw new Error(`السطر ${i + 1}: اختر الحساب أو الصنف`);
    const account = stock ? (await tx.select().from(s.accounts).where(eq(s.accounts.id, accountId)))[0] : await expenseAccount(tx, accountId);
    const costCenterId = l.costCenterId ?? (await vehicleCostCenter(tx, l.vehicleId));
    if (account.requiresCostCenter && !costCenterId) throw new Error(`السطر ${i + 1}: الحساب ${account.nameAr} يتطلب مركبة أو مركز تكلفة`);
    const code = l.taxCodeId ? await requireTaxCode(tx, l.taxCodeId, "purchases") : null;
    const vatRate = code ? Number(code.rate) : (l.vatRate ?? 0);
    if (!code && vatRate !== 0 && vatRate !== 15) throw new Error(`السطر ${i + 1}: الضريبة 15% أو بدون`);
    lines.push({
      invoiceId: 0,
      lineNo: i + 1,
      accountId: account.id,
      costCenterId,
      productId: product?.id ?? null,
      warehouseId: stock ? l.warehouseId! : null,
      quantity: l.quantity ? String(l.quantity) : null,
      description: l.description.trim() || product?.nameAr || account.nameAr,
      amount: String(round2(l.amount)),
      taxCodeId: code?.id ?? (vatRate ? (tax?.id ?? null) : null),
      vatRate: String(vatRate),
      vatAmount: String(lineVat(l.amount, vatRate)),
    });
  }
  const subtotal = round2(lines.reduce((a, l) => a + num(l.amount as string), 0));
  const reverseIds = await reverseTaxIds(tx);
  // الاحتساب العكسي لا يدخل إجمالي المورد
  const vat = round2(lines.reduce((a, l) => a + (l.taxCodeId && reverseIds.has(l.taxCodeId) ? 0 : num(l.vatAmount as string)), 0));
  return { lines, subtotal, vat };
}

export async function createPurchaseInvoice(db: Db | Tx, input: PurchaseInvoiceInput) {
  return db.transaction(async (tx) => {
    const supplierInvoiceNo = input.supplierInvoiceNo.trim();
    if (!supplierInvoiceNo) throw new Error("رقم فاتورة المورد إلزامي");
    if (!input.lines.length) throw new Error("الفاتورة تحتاج سطراً واحداً على الأقل");
    const [dup] = await tx
      .select({ number: s.purchaseInvoices.number })
      .from(s.purchaseInvoices)
      .where(and(eq(s.purchaseInvoices.supplierId, input.supplierId), eq(s.purchaseInvoices.supplierInvoiceNo, supplierInvoiceNo)));
    if (dup) throw new Error(`فاتورة المورد ${supplierInvoiceNo} مسجلة مسبقاً (${dup.number})`);
    const [onOrder] = await tx
      .select({ number: s.maintenanceOrders.number })
      .from(s.maintenanceOrders)
      .where(and(eq(s.maintenanceOrders.supplierId, input.supplierId), eq(s.maintenanceOrders.supplierInvoiceNo, supplierInvoiceNo)));
    if (onOrder) throw new Error(`فاتورة المورد ${supplierInvoiceNo} مسجلة على أمر الصيانة ${onOrder.number}`);
    const payableAccountId = await payableAccountFor(tx, input.supplierId);
    const currency = input.currencyCode ?? "SAR";
    const rate = input.exchangeRate ?? (await rateOn(tx, currency, input.invoiceDate));
    const { lines, subtotal, vat } = await buildPurchaseLines(tx, input.lines);
    const dueDate = input.dueDate || addDays(input.invoiceDate, 30);
    if (dueDate < input.invoiceDate) throw new Error("تاريخ الاستحقاق قبل تاريخ الفاتورة");
    const number = await nextDocumentNumber(tx, "purchase_invoice", "PI", Number(input.invoiceDate.slice(0, 4)));
    const [inv] = await tx
      .insert(s.purchaseInvoices)
      .values({
        number,
        supplierId: input.supplierId,
        supplierInvoiceNo,
        invoiceDate: input.invoiceDate,
        dueDate,
        currencyCode: currency,
        exchangeRate: String(rate),
        payableAccountId,
        subtotal: String(subtotal),
        vatTotal: String(vat),
        total: String(round2(subtotal + vat)),
        notes: input.notes || null,
        createdBy: input.userId,
      })
      .returning();
    await tx.insert(s.purchaseInvoiceLines).values(lines.map((l) => ({ ...l, invoiceId: inv.id })));
    if (input.post) await postPurchaseInvoiceTx(tx, inv.id, input.userId);
    return inv;
  });
}

async function lockPurchase(tx: Tx, id: number) {
  const [inv] = await tx.select().from(s.purchaseInvoices).where(eq(s.purchaseInvoices.id, id)).for("update");
  if (!inv) throw new Error("الفاتورة غير موجودة");
  return inv;
}

async function postPurchaseInvoiceTx(tx: Tx, id: number, userId?: number) {
  const inv = await lockPurchase(tx, id);
  if (inv.status !== "draft") throw new Error(`الفاتورة ${inv.number} مرحّلة مسبقاً`);
  const lines = await tx.select().from(s.purchaseInvoiceLines).where(eq(s.purchaseInvoiceLines.invoiceId, id)).orderBy(asc(s.purchaseInvoiceLines.lineNo));
  const tax = await inputVatTaxCode(tx);
  const reverseIds = await reverseTaxIds(tx);
  const entry = await createJournalEntryTx(tx, {
    entryDate: inv.invoiceDate,
    description: `فاتورة مورد ${inv.number} (${inv.supplierInvoiceNo})`,
    source: { type: "purchase_invoice", id: inv.id },
    post: true,
    userId,
    lines: purchasePostingLines(
      { ...inv, exchangeRate: num(inv.exchangeRate) },
      lines.map((l) => ({ accountId: l.accountId, costCenterId: l.costCenterId, description: l.description, amount: num(l.amount), vatAmount: num(l.vatAmount), taxCodeId: l.taxCodeId, reverse: !!l.taxCodeId && reverseIds.has(l.taxCodeId) })),
      await accountIdByCode(tx, PURCHASE_ACCOUNTS.inputVat),
      tax?.id ?? null,
      await accountIdByCode(tx, SALES_ACCOUNTS.outputVat),
    ),
  });
  await receivePurchaseTx(tx, inv);
  await tx.update(s.purchaseInvoices).set({ status: "posted", journalEntryId: entry.id, postedBy: userId ?? null, updatedAt: new Date() }).where(eq(s.purchaseInvoices.id, id));
  return entry;
}

export async function postPurchaseInvoice(db: Db, id: number, userId?: number) {
  return db.transaction((tx) => postPurchaseInvoiceTx(tx, id, userId));
}

/**
 * فاتورة المورد المربوطة بأمر صيانة تحمل تكلفته وذمته: لا تُرجع ما دام الأمر معتمداً أو مكتملاً
 * (وإلا يبقى الأمر بلا تكلفة)، ولا تُحذف ما دام الأمر مربوطاً بها.
 */
async function assertNoLinkedOrder(tx: Tx, invoiceId: number, revert: boolean) {
  const [o] = await tx
    .select({ number: s.maintenanceOrders.number, status: s.maintenanceOrders.status })
    .from(s.maintenanceOrders)
    .where(eq(s.maintenanceOrders.purchaseInvoiceId, invoiceId));
  if (!o) return;
  if (!revert) throw new Error(`الفاتورة مربوطة بأمر الصيانة ${o.number}؛ افصلها من الأمر أولاً`);
  if (o.status !== "draft") throw new Error(`الفاتورة تحمل تكلفة أمر الصيانة ${o.number}؛ أرجع الأمر لمسودة أولاً`);
}

export async function revertPurchaseInvoice(db: Db, id: number) {
  return db.transaction(async (tx) => {
    const inv = await lockPurchase(tx, id);
    if (inv.status !== "posted") throw new Error("الفاتورة ليست مرحّلة");
    if (num(inv.paidAmount) > 0) throw new Error("على الفاتورة سندات صرف مخصصة؛ أرجع السندات أولاً");
    await assertNoLinkedOrder(tx, id, true);
    await removeMovesTx(tx, "purchase_invoice", id);
    await tx.update(s.purchaseInvoices).set({ status: "draft", journalEntryId: null, postedBy: null, updatedAt: new Date() }).where(eq(s.purchaseInvoices.id, id));
    if (inv.journalEntryId) await deleteEntryTx(tx, inv.journalEntryId);
  });
}

export async function deletePurchaseInvoice(db: Db, id: number, opts: { reason: string; userId?: number }) {
  if (!opts.reason.trim()) throw new Error("اكتب سبب الحذف");
  return db.transaction(async (tx) => {
    const inv = await lockPurchase(tx, id);
    if (inv.status !== "draft") throw new Error("الحذف متاح للمسودة فقط");
    await assertNoLinkedOrder(tx, id, false);
    const lines = await tx.select().from(s.purchaseInvoiceLines).where(eq(s.purchaseInvoiceLines.invoiceId, id));
    await tx.insert(s.deletionLog).values({ entity: "purchase_invoice", entityId: String(id), snapshot: { invoice: inv, lines }, reason: opts.reason.trim(), userId: opts.userId });
    await tx.delete(s.attachments).where(and(eq(s.attachments.entity, "purchase_invoices"), eq(s.attachments.entityId, id)));
    // أمر الشراء الذي فُوتر بها يعود معتمداً لتُدخل فاتورته من جديد
    await tx.update(s.purchaseOrders).set({ status: "approved", purchaseInvoiceId: null }).where(eq(s.purchaseOrders.purchaseInvoiceId, id));
    await tx.delete(s.purchaseInvoices).where(eq(s.purchaseInvoices.id, id));
  });
}

// ───────────── قائمة فواتير الموردين والتعديل من الشيت ─────────────

const purchaseCols = {
  id: s.purchaseInvoices.id,
  number: s.purchaseInvoices.number,
  date: s.purchaseInvoices.invoiceDate,
  due: s.purchaseInvoices.dueDate,
  total: s.purchaseInvoices.total,
  paid: s.purchaseInvoices.paidAmount,
  status: s.purchaseInvoices.status,
  party: s.parties.nameAr,
  search: [s.purchaseInvoices.supplierInvoiceNo, s.purchaseInvoices.notes],
};

export async function listPurchaseInvoices(db: Db | Tx, f: DocFilter, limit = 500, offset = 0) {
  return db
    .select({
      n: sql<number>`count(*) over()`.mapWith(Number),
      i: s.purchaseInvoices,
      supplier: s.parties.nameAr,
      lines: sql<number>`(select count(*) from purchase_invoice_lines l where l.invoice_id = ${s.purchaseInvoices.id})::int`,
      firstLine: sql<string | null>`(select l.description from purchase_invoice_lines l where l.invoice_id = ${s.purchaseInvoices.id} order by l.line_no limit 1)`,
    })
    .from(s.purchaseInvoices)
    .innerJoin(s.parties, eq(s.parties.id, s.purchaseInvoices.supplierId))
    .where(docWhere(purchaseCols, f, "posted"))
    .orderBy(...docOrder(purchaseCols, f.sort))
    .limit(limit)
    .offset(offset);
}

/** عدد فواتير الموردين ومجموعها ومتبقيها بالريال لكل الصفحات (لتبويبات الحالات). */
export async function summarizePurchaseInvoices(db: Db | Tx, f: DocFilter) {
  const [r] = await db
    .select({
      n: sql<number>`count(*)::int`,
      total: sql<string>`coalesce(sum(${s.purchaseInvoices.total} * ${s.purchaseInvoices.exchangeRate}), 0)`,
      due: sql<string>`coalesce(sum((${s.purchaseInvoices.total} - ${s.purchaseInvoices.paidAmount}) * ${s.purchaseInvoices.exchangeRate}), 0)`,
    })
    .from(s.purchaseInvoices)
    .innerJoin(s.parties, eq(s.parties.id, s.purchaseInvoices.supplierId))
    .where(docWhere(purchaseCols, f, "posted"));
  return { n: r.n, total: Number(r.total), due: Number(r.due) };
}

/** فاتورة المورد بجهتها وسطورها وحساباتها، للمعاينة والصفحة. */
export async function purchaseInvoiceDoc(db: Db | Tx, id: number) {
  const [row] = await db
    .select({ i: s.purchaseInvoices, supplier: s.parties, payable: s.accounts.nameAr, payableCode: s.accounts.code, entry: s.journalEntries.number })
    .from(s.purchaseInvoices)
    .innerJoin(s.parties, eq(s.parties.id, s.purchaseInvoices.supplierId))
    .innerJoin(s.accounts, eq(s.accounts.id, s.purchaseInvoices.payableAccountId))
    .leftJoin(s.journalEntries, eq(s.journalEntries.id, s.purchaseInvoices.journalEntryId))
    .where(eq(s.purchaseInvoices.id, id));
  if (!row) return null;
  const lines = await db
    .select({ l: s.purchaseInvoiceLines, code: s.accounts.code, account: s.accounts.nameAr, cc: s.costCenters.nameAr })
    .from(s.purchaseInvoiceLines)
    .innerJoin(s.accounts, eq(s.accounts.id, s.purchaseInvoiceLines.accountId))
    .leftJoin(s.costCenters, eq(s.costCenters.id, s.purchaseInvoiceLines.costCenterId))
    .where(eq(s.purchaseInvoiceLines.invoiceId, id))
    .orderBy(asc(s.purchaseInvoiceLines.lineNo));
  return { ...row, lines };
}

/**
 * تعديل فاتورة مورد مسودة كاملة من نافذتها (ملاحظة العميل التجريبي، الجولة 5): المورد ورقم فاتورته والتواريخ والعملة
 * والبنود، برقمها نفسه. المسودة من أمر شراء تبقى على مورد الأمر.
 */
export async function updatePurchaseInvoiceDraft(db: Db | Tx, id: number, input: PurchaseInvoiceInput) {
  return db.transaction(async (tx) => {
    const inv = await lockPurchase(tx, id);
    if (inv.status !== "draft") throw new Error(`الفاتورة ${inv.number} مرحّلة؛ أرجعها لمسودة لتعديلها`);
    const supplierInvoiceNo = input.supplierInvoiceNo.trim();
    if (!supplierInvoiceNo) throw new Error("رقم فاتورة المورد إلزامي");
    if (!input.lines.length) throw new Error("الفاتورة تحتاج سطراً واحداً على الأقل");
    const [order] = await tx.select({ number: s.purchaseOrders.number, supplierId: s.purchaseOrders.supplierId }).from(s.purchaseOrders).where(eq(s.purchaseOrders.purchaseInvoiceId, id));
    if (order && order.supplierId !== input.supplierId) throw new Error(`الفاتورة من أمر الشراء ${order.number}؛ المورد يبقى مورد الأمر`);
    const [dup] = await tx
      .select({ number: s.purchaseInvoices.number })
      .from(s.purchaseInvoices)
      .where(and(eq(s.purchaseInvoices.supplierId, input.supplierId), eq(s.purchaseInvoices.supplierInvoiceNo, supplierInvoiceNo), sql`${s.purchaseInvoices.id} <> ${id}`));
    if (dup) throw new Error(`فاتورة المورد ${supplierInvoiceNo} مسجلة مسبقاً (${dup.number})`);
    if (input.invoiceDate.slice(0, 4) !== inv.invoiceDate.slice(0, 4)) throw new Error("لا تُنقل الفاتورة لسنة أخرى؛ احذفها وأدخلها بالتاريخ الجديد");
    const payableAccountId = await payableAccountFor(tx, input.supplierId);
    const currency = input.currencyCode ?? "SAR";
    const rate = input.exchangeRate ?? (await rateOn(tx, currency, input.invoiceDate));
    const { lines, subtotal, vat } = await buildPurchaseLines(tx, input.lines);
    const dueDate = input.dueDate || addDays(input.invoiceDate, 30);
    if (dueDate < input.invoiceDate) throw new Error("تاريخ الاستحقاق قبل تاريخ الفاتورة");
    await tx.delete(s.purchaseInvoiceLines).where(eq(s.purchaseInvoiceLines.invoiceId, id));
    await tx.insert(s.purchaseInvoiceLines).values(lines.map((l) => ({ ...l, invoiceId: id })));
    const [row] = await tx
      .update(s.purchaseInvoices)
      .set({
        supplierId: input.supplierId,
        supplierInvoiceNo,
        invoiceDate: input.invoiceDate,
        dueDate,
        currencyCode: currency,
        exchangeRate: String(rate),
        payableAccountId,
        subtotal: String(subtotal),
        vatTotal: String(vat),
        total: String(round2(subtotal + vat)),
        notes: input.notes || null,
        updatedAt: new Date(),
      })
      .where(eq(s.purchaseInvoices.id, id))
      .returning();
    if (input.post) await postPurchaseInvoiceTx(tx, id, input.userId);
    return row;
  });
}

export interface DraftPurchasePatch {
  supplierInvoiceNo?: string;
  invoiceDate?: string;
  dueDate?: string;
  notes?: string | null;
}

/** تعديل مسودة فاتورة مورد من الشيت؛ تغيير التاريخ يعيد سعر الصرف لغير الريال. */
export async function updateDraftPurchase(db: Db, id: number, patch: DraftPurchasePatch) {
  return db.transaction(async (tx) => {
    const inv = await lockPurchase(tx, id);
    if (inv.status !== "draft") throw new Error(`الفاتورة ${inv.number} مرحّلة؛ أرجعها لمسودة لتعديلها`);
    for (const d of [patch.invoiceDate, patch.dueDate]) if (d !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error(`تاريخ غير صحيح: ${d}`);
    const invoiceDate = patch.invoiceDate ?? inv.invoiceDate;
    const dateChanged = invoiceDate !== inv.invoiceDate;
    if (dateChanged && invoiceDate.slice(0, 4) !== inv.invoiceDate.slice(0, 4)) throw new Error("لا تُنقل الفاتورة لسنة أخرى؛ احذفها وأدخلها بالتاريخ الجديد");
    const dueDate = patch.dueDate ?? (dateChanged ? addDays(invoiceDate, Math.round((Date.parse(inv.dueDate) - Date.parse(inv.invoiceDate)) / 86_400_000)) : inv.dueDate);
    if (dueDate < invoiceDate) throw new Error("تاريخ الاستحقاق قبل تاريخ الفاتورة");
    const supplierInvoiceNo = patch.supplierInvoiceNo === undefined ? inv.supplierInvoiceNo : patch.supplierInvoiceNo.trim();
    if (!supplierInvoiceNo) throw new Error("رقم فاتورة المورد إلزامي");
    if (supplierInvoiceNo !== inv.supplierInvoiceNo) {
      const [dup] = await tx
        .select({ number: s.purchaseInvoices.number })
        .from(s.purchaseInvoices)
        .where(and(eq(s.purchaseInvoices.supplierId, inv.supplierId), eq(s.purchaseInvoices.supplierInvoiceNo, supplierInvoiceNo)));
      if (dup) throw new Error(`فاتورة المورد ${supplierInvoiceNo} مسجلة مسبقاً (${dup.number})`);
    }
    const exchangeRate = dateChanged ? String(await rateOn(tx, inv.currencyCode, invoiceDate)) : inv.exchangeRate;
    await tx
      .update(s.purchaseInvoices)
      .set({ supplierInvoiceNo, invoiceDate, dueDate, exchangeRate, notes: patch.notes === undefined ? inv.notes : patch.notes?.trim() || null, updatedAt: new Date() })
      .where(eq(s.purchaseInvoices.id, id));
  });
}

// ───────────── المصروفات المباشرة ─────────────

export interface ExpenseInput {
  expenseDate: string;
  // لم يُدفع بعد: يُقيد عند الاعتماد على ذمة المستفيد (partyId) أو 2106، ويُسدد من «سندات صرف تحت المراجعة»
  payer: "driver_custody" | "cash" | "unpaid";
  driverId?: number | null;
  cashAccountId?: number | null;
  partyId?: number | null;
  accountId: number;
  vehicleId?: number | null;
  // مركز تكلفة يدوي للمصروف غير المرتبط بمركبة (إدارة، ورشة…)؛ المركبة تحدد مركزها دائماً
  costCenterId?: number | null;
  waybillId?: number | null;
  description: string;
  amount: number;
  vatAmount?: number;
  currencyCode?: string;
  exchangeRate?: number | null;
  vendorName?: string | null;
  reference?: string | null;
  approve?: boolean;
  userId?: number;
  // ما رفعه السائق من تطبيقه
  driverKind?: string | null;
  reportedPayer?: "custody" | "company" | null;
  maintenanceTypeId?: number | null;
  // مصروف رحلة على العميل: يُقيد على 1114 ويظهر في فاتورة الشحنة
  billToCustomer?: boolean;
}

/** يتحقق من خانات المصروف ويحسب مركبته وسائقه ومركز تكلفته؛ نفسه للإضافة والتعديل فلا يختلف القيد. */
async function expenseFields(tx: Tx, input: ExpenseInput) {
  if (!(input.amount > 0)) throw new Error("المبلغ إلزامي");
  const account = await expenseAccount(tx, input.accountId);
  let driverId = input.driverId ?? null;
  let vehicleId = input.vehicleId ?? null;
  if (input.waybillId) {
    const [w] = await tx.select().from(s.waybills).where(eq(s.waybills.id, input.waybillId));
    if (!w) throw new Error("الشحنة غير موجودة");
    vehicleId ??= w.vehicleId;
    driverId ??= w.driverId;
  }
  if (input.payer === "driver_custody" && !driverId) throw new Error("اختر السائق صاحب العهدة");
  if (input.billToCustomer && !input.waybillId) throw new Error("المصروف على العميل يحتاج الشحنة التي يُفوتر معها");
  if (input.payer === "cash") {
    await payFromAccountFor(tx, input.cashAccountId, "اختر صندوقاً أو بنكاً أو عهدة موظف");
  }
  if (input.payer === "unpaid" && input.partyId) await payableAccountFor(tx, input.partyId);
  const vehicleCc = await vehicleCostCenter(tx, vehicleId);
  if (account.requiresCostCenter && !vehicleCc) throw new Error(`الحساب ${account.nameAr} يتطلب المركبة`);
  let costCenterId = vehicleCc;
  if (!vehicleId && input.costCenterId) {
    const [cc] = await tx.select().from(s.costCenters).where(eq(s.costCenters.id, input.costCenterId));
    if (!cc || !cc.isActive) throw new Error("مركز التكلفة غير موجود أو موقوف");
    if (cc.type === "vehicle") throw new Error("مركز تكلفة المركبة يُختار باختيار المركبة نفسها");
    costCenterId = cc.id;
  }
  const vat = round2(input.vatAmount ?? 0);
  if (vat < 0 || vat > round2(input.amount * 0.15) + 0.01) throw new Error("الضريبة أكبر من 15% من المبلغ");
  const currency = input.currencyCode ?? "SAR";
  return {
    expenseDate: input.expenseDate,
    payer: input.payer,
    // السائق يُحفظ مع أي دافع لتحليل التكلفة؛ عهدته تُخصم فقط إن كان الدافع «عهدة السائق»
    driverId,
    cashAccountId: input.payer === "cash" ? input.cashAccountId! : null,
    partyId: input.payer === "unpaid" ? (input.partyId ?? null) : null,
    accountId: account.id,
    vehicleId,
    costCenterId,
    waybillId: input.waybillId ?? null,
    description: input.description.trim() || account.nameAr,
    amount: String(round2(input.amount)),
    vatAmount: String(vat),
    currencyCode: currency,
    exchangeRate: String(input.exchangeRate ?? (await rateOn(tx, currency, input.expenseDate))),
    vendorName: input.vendorName || null,
    reference: input.reference || null,
    billToCustomer: !!input.billToCustomer,
  };
}

export async function createExpense(db: Db | Tx, input: ExpenseInput) {
  return db.transaction(async (tx) => {
    const fields = await expenseFields(tx, input);
    const number = await nextDocumentNumber(tx, "expense", "EX", Number(input.expenseDate.slice(0, 4)));
    const [e] = await tx
      .insert(s.expenses)
      .values({
        number,
        ...fields,
        driverKind: input.driverKind ?? null,
        reportedPayer: input.reportedPayer ?? null,
        maintenanceTypeId: input.maintenanceTypeId ?? null,
        createdBy: input.userId,
      })
      .returning();
    if (input.approve) await approveExpenseTx(tx, e.id, input.userId);
    return e;
  });
}

/** خانات المصروف الحالية بصيغة الإدخال، لتعديل بعضها (الشيت) مع بقاء الباقي. */
export function expenseToInput(e: typeof s.expenses.$inferSelect): ExpenseInput {
  return {
    expenseDate: e.expenseDate,
    payer: e.payer,
    driverId: e.driverId,
    cashAccountId: e.cashAccountId,
    partyId: e.partyId,
    accountId: e.accountId,
    vehicleId: e.vehicleId,
    costCenterId: e.vehicleId ? null : e.costCenterId,
    waybillId: e.waybillId,
    description: e.description,
    amount: num(e.amount),
    vatAmount: num(e.vatAmount),
    currencyCode: e.currencyCode,
    vendorName: e.vendorName,
    reference: e.reference,
    billToCustomer: e.billToCustomer,
  };
}

/**
 * تعديل مصروف (طلب أحمد 2026-11-24): المعلّق والمرفوض يُعدَّلان مباشرة (والمرفوض يعود بانتظار الاعتماد)،
 * والمعتمد يُلغى قيده ويُعدَّل ويُرحَّل قيد جديد في عملية واحدة، فتبقى قاعدة «المرحّل لا يُعدَّل» داخل القاعدة نفسها
 * (والفترة المقفلة تمنع). لا يُعدَّل ما سُدد بسند صرف (يُرجع السند أولاً)، ولا طلب صيانة اعتُمد ديناً على ورشة.
 */
export async function updateExpense(db: Db | Tx, id: number, input: ExpenseInput) {
  return db.transaction(async (tx) => {
    const e = await lockExpense(tx, id);
    if (e.status === "voided") throw new Error(`المصروف ${e.number} ألغاه السائق لأنه رُفع بالخطأ`);
    if (e.paymentId) throw new Error(`المصروف ${e.number} سُدد بسند صرف؛ أرجع السند من «سندات الصرف» أولاً ثم عدّله`);
    if (e.maintenanceOrderId) throw new Error(`المصروف ${e.number} طلب صيانة اعتُمد ديناً على ورشة؛ عدّل أمر الصيانة أو أرجع الطلب`);
    const wasApproved = e.status === "approved";
    if (wasApproved) await revertExpense(tx, id);
    const fields = await expenseFields(tx, input);
    await tx
      .update(s.expenses)
      .set({
        ...fields,
        // ما دام المكتب حدد الدافع فقرار السائق لم يعد يمنع الاعتماد
        reportedPayer: e.driverKind ? (fields.payer === "driver_custody" ? "custody" : "company") : e.reportedPayer,
        status: "pending",
        rejectReason: null,
      })
      .where(eq(s.expenses.id, id));
    if (wasApproved) await approveExpenseTx(tx, id, input.userId);
    const [row] = await tx.select().from(s.expenses).where(eq(s.expenses.id, id));
    return row;
  });
}

async function lockExpense(tx: Tx, id: number) {
  const [e] = await tx.select().from(s.expenses).where(eq(s.expenses.id, id)).for("update");
  if (!e) throw new Error("المصروف غير موجود");
  return e;
}

async function approveExpenseTx(tx: Tx, id: number, userId?: number) {
  const e = await lockExpense(tx, id);
  if (e.status === "approved") throw new Error(`المصروف ${e.number} معتمد مسبقاً`);
  if (e.status === "voided") throw new Error(`المصروف ${e.number} ألغاه السائق (رُفع بالخطأ)`);
  if (e.payer === "driver_custody" && e.reportedPayer === "company")
    throw new Error(`المصروف ${e.number}: قال السائق إن الشركة دفعته؛ اعتمده منفرداً واختر الدافع والحساب`);
  let creditAccountId = e.cashAccountId;
  // لم يُدفع بعد: التزام على المستفيد أو «مصروفات مستحقة» حتى يُسدد بسند صرف
  if (e.payer === "unpaid") creditAccountId = e.partyId ? await payableAccountFor(tx, e.partyId) : await accountIdByCode(tx, WAYBILL_ACCOUNTS.accrued);
  if (e.payer === "driver_custody") {
    const [d] = await tx.select({ custody: s.drivers.custodyAccountId }).from(s.drivers).where(eq(s.drivers.id, e.driverId!));
    creditAccountId = d?.custody ?? null;
  }
  if (!creditAccountId) throw new Error("لا يوجد حساب عهدة لهذا السائق");
  const fx = { currencyCode: e.currencyCode, exchangeRate: num(e.exchangeRate) };
  const credit = (amount: number): LineInput => ({ accountId: creditAccountId, credit: amount, ...fx, partyId: e.partyId, driverId: e.driverId, waybillId: e.waybillId, description: `${e.number} – ${e.description}` });
  const amount = num(e.amount);
  const vat = num(e.vatAmount);
  // على العميل: ذمة مستردة 1114 بلا مركز تكلفة، تُقفل عند الفوترة
  const debitAccount = e.billToCustomer ? await accountIdByCode(tx, SALES_ACCOUNTS.rechargeable) : e.accountId;
  const lines: LineInput[] = [
    { accountId: debitAccount, debit: amount, ...fx, costCenterId: e.billToCustomer ? null : e.costCenterId, driverId: e.driverId, waybillId: e.waybillId, description: e.billToCustomer ? `على العميل: ${e.description}` : e.description },
    credit(amount),
  ];
  if (vat > 0) {
    const tax = await inputVatTaxCode(tx);
    lines.push({ accountId: await accountIdByCode(tx, PURCHASE_ACCOUNTS.inputVat), debit: vat, ...fx, taxCodeId: tax?.id ?? null, description: `ضريبة مدخلات ${e.number}` }, credit(vat));
  }
  const entry = await createJournalEntryTx(tx, { entryDate: e.expenseDate, description: `مصروف ${e.number}`, source: { type: "expense", id: e.id }, post: true, userId, lines });
  await tx.update(s.expenses).set({ status: "approved", rejectReason: null, journalEntryId: entry.id, approvedBy: userId ?? null }).where(eq(s.expenses.id, id));
  if (e.billToCustomer) await linkExpenseToWaybillTx(tx, e, entry.id);
  if (e.driverKind) await notifyDriver(tx, e.driverId, { kind: "expense_approved", body: `${e.number} · ${round2(amount + vat)}`, href: "/driver/expenses" });
  return entry;
}

export async function approveExpense(db: Db, id: number, userId?: number) {
  return db.transaction((tx) => approveExpenseTx(tx, id, userId));
}

export interface ExpenseReview {
  payer: "driver_custody" | "cash";
  billToCustomer?: boolean;
  cashAccountId?: number | null;
  accountId?: number | null;
  vatAmount?: number;
  /** نسبة الضريبة المختارة (15 أو 0): تُفصل من إجمالي إيصال السائق، ولا تُكتب مبلغاً. */
  vatRate?: number;
  vendorName?: string | null;
  userId?: number;
}

/**
 * اعتماد مصروف السائق بعد مراجعته: يحدد المعتمد من دفع فعلاً (عهدة السائق أو صندوق / بنك الشركة)،
 * ونوع المصروف، ويفصل الضريبة من المبلغ الإجمالي الذي أدخله السائق، والمورد إن أراد.
 */
export async function approveExpenseWith(db: Db | Tx, id: number, r: ExpenseReview) {
  return db.transaction(async (tx) => {
    const e = await lockExpense(tx, id);
    if (e.status !== "pending") throw new Error(`المصروف ${e.number} ليس بانتظار الاعتماد`);
    const total = round2(num(e.amount) + num(e.vatAmount));
    const vat = r.vatRate !== undefined ? round2((total * r.vatRate) / (100 + r.vatRate)) : round2(r.vatAmount ?? num(e.vatAmount));
    if (vat < 0 || vat > round2((total * 15) / 115) + 0.01) throw new Error("الضريبة أكبر من 15% من المبلغ قبلها");
    const account = await expenseAccount(tx, r.accountId ?? e.accountId);
    if (account.requiresCostCenter && !e.costCenterId) throw new Error(`الحساب ${account.nameAr} يتطلب المركبة`);
    let cashAccountId: number | null = null;
    if (r.payer === "cash") {
      const cash = await payFromAccountFor(tx, r.cashAccountId, "اختر الصندوق أو البنك أو عهدة الموظف التي دُفع منها");
      cashAccountId = cash.id;
    } else if (!e.driverId) throw new Error("لا يوجد سائق لهذا المصروف؛ اختر صندوقاً أو بنكاً");
    await tx
      .update(s.expenses)
      .set({
        payer: r.payer,
        cashAccountId,
        accountId: account.id,
        amount: String(round2(total - vat)),
        vatAmount: String(vat),
        vendorName: r.vendorName === undefined ? e.vendorName : r.vendorName?.trim() || null,
        // ما دام المعتمد حدد الدافع فقرار السائق لم يعد يمنع الاعتماد
        reportedPayer: r.payer === "cash" ? "company" : "custody",
        billToCustomer: r.billToCustomer === undefined ? e.billToCustomer : r.billToCustomer,
      })
      .where(eq(s.expenses.id, id));
    return approveExpenseTx(tx, id, r.userId);
  });
}

export async function rejectExpense(db: Db, id: number, reason: string) {
  if (!reason.trim()) throw new Error("اكتب سبب الرفض");
  return db.transaction(async (tx) => {
    const e = await lockExpense(tx, id);
    if (e.status !== "pending") throw new Error("الرفض متاح للمصروف المعلّق فقط");
    await tx.update(s.expenses).set({ status: "rejected", rejectReason: reason.trim() }).where(eq(s.expenses.id, id));
    if (e.driverKind) await notifyDriver(tx, e.driverId, { kind: "expense_rejected", body: `${e.number}: ${reason.trim()}`, href: "/driver/expenses" });
  });
}

/** يعيد المصروف المعتمد أو المرفوض إلى «بانتظار الاعتماد»، ويلغي قيده. */
export async function revertExpense(db: Db | Tx, id: number) {
  return db.transaction(async (tx) => {
    const e = await lockExpense(tx, id);
    if (e.status === "pending") throw new Error("المصروف معلّق أصلاً");
    if (e.status === "voided") throw new Error("ألغاه السائق لأنه رُفع بالخطأ");
    if (e.paymentId) throw new Error(`المصروف ${e.number} سُدد بسند صرف؛ احذف السند أو أرجعه أولاً`);
    await unlinkExpenseTx(tx, id);
    await tx.update(s.expenses).set({ status: "pending", rejectReason: null, journalEntryId: null, maintenanceOrderId: null, approvedBy: null }).where(eq(s.expenses.id, id));
    if (e.journalEntryId) await deleteEntryTx(tx, e.journalEntryId);
    // طلب صيانة اعتُمد ديناً على ورشة: يُحذف أمر الصيانة الذي أُنشئ له وقيده
    if (e.maintenanceOrderId) {
      const [o] = await tx.select().from(s.maintenanceOrders).where(eq(s.maintenanceOrders.id, e.maintenanceOrderId)).for("update");
      if (o) {
        await tx.insert(s.deletionLog).values({ entity: "maintenance_order", entityId: String(o.id), snapshot: { order: o }, reason: `إرجاع طلب السائق ${e.number}` });
        await tx.delete(s.maintenanceOrders).where(eq(s.maintenanceOrders.id, o.id));
        if (o.journalEntryId) await deleteEntryTx(tx, o.journalEntryId);
      }
    }
  });
}

export async function deleteExpense(db: Db, id: number, opts: { reason: string; userId?: number }) {
  if (!opts.reason.trim()) throw new Error("اكتب سبب الحذف");
  return db.transaction(async (tx) => {
    const e = await lockExpense(tx, id);
    if (e.status === "approved") throw new Error("المصروف معتمد؛ أرجعه أولاً");
    if (e.driverKind) throw new Error("رفعه السائق من تطبيقه؛ لا يُحذف، ارفضه مع ذكر السبب");
    await tx.insert(s.deletionLog).values({ entity: "expense", entityId: String(id), snapshot: e, reason: opts.reason.trim(), userId: opts.userId });
    await tx.delete(s.expenses).where(eq(s.expenses.id, id));
  });
}

// ───────────── سندات الصرف ─────────────

export interface PaymentInput {
  paymentDate: string;
  // expense: سداد مصروف «لم يُدفع بعد» المعتمد؛ الحساب المدين هو ما قُيد عليه الالتزام
  // installment: سداد قسط من جدول أقساط الدائنين؛ الحساب المدين هو حساب الدائن
  kind: "supplier" | "custody" | "expense" | "installment";
  debitAccountId?: number | null;
  partyId?: number | null;
  driverId?: number | null;
  /** صرف عهدة لموظف مكتب (ليس سائقاً): يُقيد على حساب عهدته (يُفتح له إن لم يكن). */
  employeeId?: number | null;
  amount: number;
  currencyCode?: string;
  exchangeRate?: number | null;
  method: "cash" | "transfer" | "cheque" | "card";
  cashAccountId: number;
  reference?: string | null;
  notes?: string | null;
  // فارغ = يُخصص على أقدم فواتير المورد استحقاقاً
  invoiceId?: number | null;
  post?: boolean;
  userId?: number;
}

/** يتحقق من خانات سند الصرف ويحدد الحساب المدين؛ نفسه للإضافة والتعديل. */
/**
 * صرف العهدة النقدية يحتاج صلاحية «العُهد» مع صلاحية السند (قرار أحمد 2026-12-11): الحفظ = إضافة عهدة، والترحيل = اعتمادها،
 * من سند الصرف أو إرسال الشحنة للسائق أو صرف «عهد لم تُصرف» أو المساعد. دون مستخدم في الطلب (اختبارات، مهام آلية) لا فحص.
 */
export async function assertCustodyPermission(action: "create" | "approve") {
  let user: Awaited<ReturnType<typeof import("@/lib/auth").getCurrentUser>> = null;
  try {
    user = await (await import("@/lib/auth")).getCurrentUser();
  } catch {
    return;
  }
  if (!user) return;
  const msg = custodyPermissionError(user.perms, action);
  if (msg) throw new Error(msg);
}

/** رسالة المنع إن لم يملك المستخدم صلاحية العهد للإجراء، وإلا null. */
export function custodyPermissionError(perms: PermissionSet, action: "create" | "approve") {
  return can(perms, "custody", action) ? null : `صرف العهدة يحتاج صلاحية «العُهد النقدية والعينية» (${action === "approve" ? "اعتماد" : "إضافة"}) مع صلاحية سندات الصرف؛ اطلبها من مدير النظام`;
}

async function paymentFields(tx: Tx, input: PaymentInput) {
  if (input.kind === "custody") await assertCustodyPermission("create");
  if (!(input.amount > 0)) throw new Error("المبلغ إلزامي");
  const [cash] = await tx.select().from(s.accounts).where(eq(s.accounts.id, input.cashAccountId));
  // يُسدد من أي حساب تفصيلي نشط في الأصول أو الالتزامات (قرار أحمد 2026-11-23، نفس الآلية في كل الأقسام)
  if (!cash || !cash.isPostable || !cash.isActive || !isPayFromCode(cash.code)) throw new Error("اختر الحساب الذي يُسدد منه (حساباً تفصيلياً نشطاً)");
  const currency = input.currencyCode ?? "SAR";
  if (cash.currencyCode && cash.currencyCode !== currency) throw new Error(`الحساب ${cash.nameAr} بعملة ${cash.currencyCode}`);
  let debitAccountId: number;
  let driverId = input.kind === "custody" ? (input.driverId ?? null) : null;
  let employeeId = input.kind === "custody" && !driverId ? (input.employeeId ?? null) : null;
  if (employeeId) {
    // الموظف المسجل سائقاً تُصرف عهدته على سجل السائق نفسه
    const [d] = await tx.select({ id: s.drivers.id }).from(s.drivers).where(eq(s.drivers.employeeId, employeeId));
    if (d) [driverId, employeeId] = [d.id, null];
  }
  if (input.kind === "expense" || input.kind === "installment") {
    if (!input.debitAccountId) throw new Error("حساب الالتزام مطلوب");
    debitAccountId = input.debitAccountId;
  } else if (input.kind === "supplier") {
    if (!input.partyId) throw new Error("اختر المورد");
    debitAccountId = await payableAccountFor(tx, input.partyId);
    if (input.invoiceId) {
      const [inv] = await tx.select().from(s.purchaseInvoices).where(eq(s.purchaseInvoices.id, input.invoiceId));
      if (!inv || inv.supplierId !== input.partyId) throw new Error("الفاتورة المختارة ليست لهذا المورد");
      debitAccountId = inv.payableAccountId;
    }
  } else if (driverId) {
    if (input.driverId && input.employeeId) throw new Error("اختر السائق أو الموظف، لا الاثنين");
    const [d] = await tx.select({ custody: s.drivers.custodyAccountId }).from(s.drivers).where(eq(s.drivers.id, driverId));
    if (!d?.custody) throw new Error("لا يوجد حساب عهدة لهذا السائق");
    debitAccountId = d.custody;
  } else if (employeeId) {
    // صرف عهدة لموظف المكتب: الطريق الوحيد لصرف العهدة النقدية (قرار أحمد 2026-12-11)
    debitAccountId = await custodyAccountFor(tx, employeeId);
  } else throw new Error("اختر السائق أو الموظف الذي تُصرف له العهدة");
  if (debitAccountId === cash.id) throw new Error("لا يُسدد الحساب من نفسه؛ اختر حساباً آخر");
  return {
    paymentDate: input.paymentDate,
    kind: input.kind,
    partyId: input.kind === "custody" ? null : (input.partyId ?? null),
    driverId,
    employeeId,
    debitAccountId,
    amount: String(round2(input.amount)),
    currencyCode: currency,
    exchangeRate: String(input.exchangeRate ?? (await rateOn(tx, currency, input.paymentDate))),
    method: input.method,
    cashAccountId: cash.id,
    reference: input.reference || null,
    notes: input.notes || null,
  };
}


const fmtMoney = (n: number) => (n < 0 ? "-" : "") + Math.abs(n).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** المستحق للمورد الآن بالريال: رصيده الدائن في ذمم الموردين 2101 إلى 2105 من القيود المرحّلة. */
export async function supplierOwedSar(db: Db | Tx, partyId: number) {
  const [r] = (await db.execute(sql`
    select coalesce(sum(l.credit_base - l.debit_base), 0)::float8 as owed
    from journal_lines l
    join accounts a on a.id = l.account_id and a.code ~ '^210[1-5]'
    where l.party_id = ${partyId} and exists (select 1 from journal_entries je where je.id = l.entry_id and je.status = 'posted')`)) as unknown as { owed: number }[];
  return round2(Number(r?.owed ?? 0));
}

/**
 * سند صرف لمورد بأكثر من المستحق له يسأل قبل الحفظ من النافذة (طلب أحمد 2026-12-04): الزيادة تصير رصيداً
 * مديناً على المورد (دفعة مقدمة) فيصبح رصيده بالسالب. نفس آلية NEG_CONFIRM؛ الشيتات والاستيراد لا تسأل.
 */
async function confirmSupplierOverpay(tx: Tx, p: { kind: string; partyId: number | null; amount: number; exchangeRate: number }): Promise<() => Promise<void>> {
  const none = async () => {};
  if (p.kind !== "supplier" || !p.partyId) return none;
  if ((await negMode()) !== "ask") return none;
  // المستحق قبل السند؛ الفحص نفسه بعد القيد، فمنع الصندوق أو البنك السالب يظهر أولاً لأنه لا يُتجاوز
  const owed = await supplierOwedSar(tx, p.partyId);
  const partyId = p.partyId;
  return async () => overpayCheck(tx, { ...p, partyId }, owed);
}

async function overpayCheck(tx: Tx, p: { partyId: number; amount: number; exchangeRate: number }, owed: number) {
  const paid = round2(p.amount * (p.exchangeRate || 1));
  if (paid <= owed + 0.005) return;
  const [party] = await tx.select({ name: s.parties.nameAr }).from(s.parties).where(eq(s.parties.id, p.partyId));
  const after = round2(owed - paid);
  throw new Error(
    `${NEG_CONFIRM}المستحق للمورد «${party?.name ?? ""}» الآن ${fmtMoney(owed)} ر.س، والسند ${fmtMoney(paid)} ر.س.\n` +
      `الفرق ${fmtMoney(round2(paid - owed))} ر.س زيادة على المستحق، فيصبح رصيد المورد ${fmtMoney(after)} (مديناً عليه كدفعة مقدمة).\nهل تريد الحفظ رغم ذلك؟`,
  );
}

export async function createPayment(db: Db, input: PaymentInput) {
  return db.transaction(async (tx) => {
    const fields = await paymentFields(tx, input);
    const overpay = await confirmSupplierOverpay(tx, { kind: fields.kind, partyId: fields.partyId, amount: Number(fields.amount), exchangeRate: Number(fields.exchangeRate) });
    const number = await nextDocumentNumber(tx, "payment", "PV", Number(input.paymentDate.slice(0, 4)));
    const [p] = await tx
      .insert(s.payments)
      .values({ number, ...fields, createdBy: input.userId })
      .returning();
    if (input.post) await postPaymentTx(tx, p.id, { invoiceId: input.invoiceId, userId: input.userId });
    await overpay();
    return p;
  });
}

/** خانات السند الحالية بصيغة الإدخال، مع الفاتورة التي خُصص عليها إن كانت واحدة. */
export async function paymentToInput(db: Db | Tx, p: typeof s.payments.$inferSelect): Promise<PaymentInput> {
  const allocs = await db.select({ invoiceId: s.paymentAllocations.invoiceId }).from(s.paymentAllocations).where(eq(s.paymentAllocations.paymentId, p.id));
  return {
    paymentDate: p.paymentDate,
    kind: p.kind,
    debitAccountId: p.debitAccountId,
    partyId: p.partyId,
    driverId: p.driverId,
    employeeId: p.employeeId,
    amount: num(p.amount),
    currencyCode: p.currencyCode,
    method: p.method,
    cashAccountId: p.cashAccountId,
    reference: p.reference,
    notes: p.notes,
    invoiceId: allocs.length === 1 ? allocs[0].invoiceId : null,
  };
}

/**
 * تعديل سند الصرف (طلب أحمد 2026-11-24): المسودة تُعدَّل مباشرة، والمرحّل يُرجع ويُعدَّل ويُرحَّل ويُعاد تخصيصه
 * في عملية واحدة. سند سداد القسط أو المصروف المستحق مربوط بمبلغه وجهته، فيُعدَّل تاريخه وحسابه وطريقته ومرجعه فقط.
 */
export async function updatePayment(db: Db, id: number, input: PaymentInput) {
  return db.transaction(async (tx) => {
    const [p] = await tx.select().from(s.payments).where(eq(s.payments.id, id)).for("update");
    if (!p) throw new Error("السند غير موجود");
    let patch = input;
    if (p.kind === "expense" || p.kind === "installment") {
      const [payoff] = await tx.select({ name: s.installmentPlans.name }).from(s.installmentPlans).where(eq(s.installmentPlans.payoffPaymentId, id));
      if (payoff) throw new Error(`هذا سند سداد مبكر لجدول «${payoff.name}»؛ عدّله من صفحة الأقساط`);
      if (round2(input.amount) !== round2(num(p.amount)) || input.kind !== p.kind) throw new Error(`مبلغ السند ${p.number} مربوط ب${p.kind === "expense" ? "المصروف المستحق" : "القسط"}؛ يُعدَّل تاريخه وحسابه وطريقته ومرجعه فقط`);
      patch = { ...input, kind: p.kind, debitAccountId: p.debitAccountId, partyId: p.partyId, driverId: p.driverId, currencyCode: p.currencyCode, invoiceId: null };
    } else if (input.kind === "expense" || input.kind === "installment") throw new Error("هذا النوع يُنشأ من «تحت المراجعة» أو «الأقساط»");
    const wasPosted = p.status === "posted";
    if (wasPosted) await revertPaymentTx(tx, id);
    const fields = await paymentFields(tx, patch);
    const overpay = await confirmSupplierOverpay(tx, { kind: fields.kind, partyId: fields.partyId, amount: Number(fields.amount), exchangeRate: Number(fields.exchangeRate) });
    await tx.update(s.payments).set(fields).where(eq(s.payments.id, id));
    if (wasPosted) await postPaymentTx(tx, id, { invoiceId: patch.invoiceId, userId: input.userId });
    await overpay();
    const [row] = await tx.select().from(s.payments).where(eq(s.payments.id, id));
    return row;
  });
}

async function postPaymentTx(tx: Tx, id: number, opts: { invoiceId?: number | null; userId?: number }) {
  const [p] = await tx.select().from(s.payments).where(eq(s.payments.id, id)).for("update");
  if (!p) throw new Error("السند غير موجود");
  if (p.status === "posted") throw new Error(`السند ${p.number} مرحّل مسبقاً`);
  if (p.kind === "custody") await assertCustodyPermission("approve");
  const amount = num(p.amount);
  const fx = { currencyCode: p.currencyCode, exchangeRate: num(p.exchangeRate) };
  const label = `صرف ${p.number}`;
  let left = amount;
  // فرق السعر بين يوم الفاتورة ويوم السداد بالريال (موجب: دفعنا أكثر مما قُيد للمورد)
  let fxDiff = 0;
  if (p.kind === "supplier" && p.partyId) {
    const open = await tx
      .select()
      .from(s.purchaseInvoices)
      .where(
        and(
          eq(s.purchaseInvoices.supplierId, p.partyId),
          eq(s.purchaseInvoices.status, "posted"),
          eq(s.purchaseInvoices.currencyCode, p.currencyCode),
          eq(s.purchaseInvoices.payableAccountId, p.debitAccountId),
          sql`${s.purchaseInvoices.paidAmount} < ${s.purchaseInvoices.total}`,
          opts.invoiceId ? eq(s.purchaseInvoices.id, opts.invoiceId) : undefined,
        ),
      )
      .orderBy(asc(s.purchaseInvoices.dueDate), asc(s.purchaseInvoices.id))
      .for("update");
    if (opts.invoiceId && !open.length) throw new Error("الفاتورة المختارة مسددة أو غير مرحّلة أو بعملة أخرى");
    for (const inv of open) {
      if (left <= 0) break;
      const take = round2(Math.min(left, num(inv.total) - num(inv.paidAmount)));
      await tx.insert(s.paymentAllocations).values({ paymentId: p.id, invoiceId: inv.id, amount: String(take) });
      fxDiff = round2(fxDiff + round2(take * num(p.exchangeRate)) - round2(take * num(inv.exchangeRate)));
      await tx.update(s.purchaseInvoices).set({ paidAmount: String(round2(num(inv.paidAmount) + take)), updatedAt: new Date() }).where(eq(s.purchaseInvoices.id, inv.id));
      left = round2(left - take);
    }
  }
  const lines: LineInput[] = [
    { accountId: p.debitAccountId, debit: amount, ...fx, partyId: p.partyId, driverId: p.driverId, description: label },
    { accountId: p.cashAccountId, credit: amount, ...fx, partyId: p.partyId, driverId: p.driverId, description: label },
  ];
  // فروق العملة المحققة (IAS 21): يُقفل رصيد المورد بالريال بسعر فاتورته، والفرق على 7103
  if (Math.abs(fxDiff) >= 0.005) {
    const fxAccount = await accountIdByCode(tx, PURCHASE_ACCOUNTS.fxDifferences);
    const sar = { currencyCode: "SAR", exchangeRate: 1, partyId: p.partyId };
    const description = `فروق عملة محققة – ${p.number}`;
    const amt = Math.abs(fxDiff);
    lines.push(
      ...(fxDiff > 0
        ? [
            { accountId: fxAccount, debit: amt, description },
            { accountId: p.debitAccountId, credit: amt, ...sar, description },
          ]
        : [
            { accountId: p.debitAccountId, debit: amt, ...sar, description },
            { accountId: fxAccount, credit: amt, description },
          ]),
    );
  }
  const entry = await createJournalEntryTx(tx, {
    entryDate: p.paymentDate,
    description: p.kind === "custody" ? `صرف عهدة ${p.number}` : `سند صرف ${p.number}`,
    source: { type: "payment", id: p.id },
    post: true,
    userId: opts.userId,
    lines,
  });
  await tx.update(s.payments).set({ status: "posted", journalEntryId: entry.id }).where(eq(s.payments.id, id));
  // الباقي يسدد أرصدة الجهة المسجلة من الشحنات (ناقل، محطة) أو يبقى دفعة مقدمة
  return { entry, unallocated: p.kind === "supplier" ? left : 0 };
}

export async function postPayment(db: Db, id: number, opts: { invoiceId?: number | null; userId?: number } = {}) {
  return db.transaction(async (tx) => {
    const [p] = await tx.select().from(s.payments).where(eq(s.payments.id, id));
    const overpay = p && p.status !== "posted" ? await confirmSupplierOverpay(tx, { kind: p.kind, partyId: p.partyId, amount: num(p.amount), exchangeRate: num(p.exchangeRate) }) : async () => {};
    const res = await postPaymentTx(tx, id, opts);
    await overpay();
    return res;
  });
}

export async function revertPayment(db: Db, id: number) {
  return db.transaction(async (tx) => {
    const [payoff] = await tx.select({ name: s.installmentPlans.name }).from(s.installmentPlans).where(eq(s.installmentPlans.payoffPaymentId, id));
    if (payoff) throw new Error(`هذا سند سداد مبكر لجدول «${payoff.name}»؛ ألغِ السداد المبكر من صفحة الأقساط`);
    return revertPaymentTx(tx, id);
  });
}

/** يرجع سند الصرف لمسودة ويحذف قيده (سداد القسط العادي يعود مستحقاً لأن المسدد من السندات المرحّلة فقط). */
export async function revertPaymentTx(tx: Tx, id: number) {
  {
    const [p] = await tx.select().from(s.payments).where(eq(s.payments.id, id)).for("update");
    if (!p) throw new Error("السند غير موجود");
    if (p.status !== "posted") throw new Error("السند ليس مرحّلاً");
    const allocs = await tx.select().from(s.paymentAllocations).where(eq(s.paymentAllocations.paymentId, id));
    for (const a of allocs) {
      await tx
        .update(s.purchaseInvoices)
        .set({ paidAmount: sql`${s.purchaseInvoices.paidAmount} - ${a.amount}`, updatedAt: new Date() })
        .where(eq(s.purchaseInvoices.id, a.invoiceId));
    }
    await tx.delete(s.paymentAllocations).where(eq(s.paymentAllocations.paymentId, id));
    await tx.update(s.payments).set({ status: "draft", journalEntryId: null }).where(eq(s.payments.id, id));
    if (p.journalEntryId) await deleteEntryTx(tx, p.journalEntryId);
  }
}

export async function deletePayment(db: Db, id: number, opts: { reason: string; userId?: number }) {
  if (!opts.reason.trim()) throw new Error("اكتب سبب الحذف");
  return db.transaction(async (tx) => {
    const [p] = await tx.select().from(s.payments).where(eq(s.payments.id, id)).for("update");
    if (!p) throw new Error("السند غير موجود");
    if (p.status !== "draft") throw new Error("الحذف متاح للمسودة فقط");
    await tx.insert(s.deletionLog).values({ entity: "payment", entityId: String(id), snapshot: p, reason: opts.reason.trim(), userId: opts.userId });
    await tx.delete(s.payments).where(eq(s.payments.id, id));
  });
}

// ───────────── قوائم الاختيار والأرصدة ─────────────

/** الجهات التي يُشترى منها (مورد، ناقل، محطة، ورشة، مخلص). */
export async function supplierOptions(db: Db | Tx) {
  const rows = await db
    .selectDistinct({ id: s.parties.id, nameAr: s.parties.nameAr })
    .from(s.parties)
    .innerJoin(s.partyRoles, eq(s.partyRoles.partyId, s.parties.id))
    .where(inArray(s.partyRoles.role, SUPPLIER_ROLES))
    .orderBy(asc(s.parties.nameAr));
  return rows.map((r) => ({ value: String(r.id), label: r.nameAr }));
}

/** حسابات التكاليف والمصروفات التفصيلية لقائمة الاختيار. */
export async function expenseAccountOptions(db: Db | Tx) {
  const rows = await db
    .select({ id: s.accounts.id, code: s.accounts.code, nameAr: s.accounts.nameAr })
    .from(s.accounts)
    .where(and(eq(s.accounts.isPostable, true), eq(s.accounts.isActive, true)))
    .orderBy(asc(s.accounts.code));
  return accountPickOptions(db, rows.filter((a) => isExpenseAccount(a.code)));
}

/** رصيد كل جهة دائنة (ما نستحقه لها) من القيود المرحّلة على حسابات الذمم الدائنة، بالريال. */
export async function supplierBalances(db: Db | Tx) {
  const rows = (await db.execute(sql`
    select p.id, p.name_ar, sum(l.credit_base - l.debit_base) as balance
    from journal_lines l
    join journal_entries e on e.id = l.entry_id and e.status = 'posted'
    join accounts a on a.id = l.account_id
    join parties p on p.id = l.party_id
    where a.code ~ '^210[1-5]'
    group by p.id, p.name_ar
    having abs(sum(l.credit_base - l.debit_base)) > 0.005
    order by balance desc`)) as unknown as { id: number; name_ar: string; balance: string }[];
  return rows.map((r) => ({ id: Number(r.id), name: r.name_ar, balance: Number(r.balance) }));
}

/** رصيد عهدة كل سائق: موجب = عنده نقد للشركة، سالب = صرف من جيبه ويستحق تعويضاً. */
export async function custodyBalances(db: Db | Tx) {
  const rows = (await db.execute(sql`
    select d.id, e.name_ar, coalesce(sum(l.debit_base - l.credit_base), 0) as balance
    from drivers d
    join employees e on e.id = d.employee_id
    left join journal_lines l on l.account_id = d.custody_account_id
      and exists (select 1 from journal_entries je where je.id = l.entry_id and je.status = 'posted')
    group by d.id, e.name_ar
    order by e.name_ar`)) as unknown as { id: number; name_ar: string; balance: string }[];
  return rows.map((r) => ({ id: Number(r.id), name: r.name_ar, balance: Number(r.balance) }));
}

/**
 * مصروفات الرحلة المسجلة (من تطبيق السائق أو شاشة المصروفات) التي لم تُحمَّل على العميل بعد:
 * تظهر في نافذة الشحنة ومسودة الفاتورة برقمها، فيُحمَّل الإيصال نفسه على العميل بدل إعادة كتابة مبلغه.
 */
export async function tripExpensesForBilling(db: Db | Tx, waybillIds: number[]) {
  if (!waybillIds.length) return [];
  return db
    .select({ e: s.expenses, waybill: s.waybills.number })
    .from(s.expenses)
    .innerJoin(s.waybills, eq(s.waybills.id, s.expenses.waybillId))
    .where(and(inArray(s.expenses.waybillId, waybillIds), inArray(s.expenses.status, ["pending", "approved"]), eq(s.expenses.billToCustomer, false), sql`${s.expenses.maintenanceOrderId} is null`))
    .orderBy(asc(s.expenses.id));
}

/**
 * يحمّل مصروفات رحلة مسجلة على العميل (رابطها رقم الإيصال، فلا يتكرر المبلغ ولا يُخصم من العهدة مرتين):
 * المعلّق يُعلَّم ويدخل الشحنة وفاتورتها عند اعتماده، والمعتمد يُعاد قيده على 1114 ويدخلها فوراً.
 */
export async function billTripExpensesToCustomer(db: Db | Tx, ids: number[], allowedWaybillIds: number[], userId?: number) {
  if (!ids.length) return [];
  return db.transaction(async (tx) => {
    const done: string[] = [];
    for (const id of ids) {
      const e = await lockExpense(tx, id);
      if (!e.waybillId || !allowedWaybillIds.includes(e.waybillId)) throw new Error(`المصروف ${e.number} ليس من هذه الشحنات`);
      if (e.billToCustomer) continue;
      if (e.maintenanceOrderId) throw new Error(`المصروف ${e.number} طلب صيانة؛ لا يُحمَّل على العميل`);
      if (e.payer === "unpaid") throw new Error(`المصروف ${e.number} «لم يُدفع بعد»؛ حمّله على العميل من شاشة المصروفات`);
      if (e.status === "pending") {
        await tx.update(s.expenses).set({ billToCustomer: true }).where(eq(s.expenses.id, id));
      } else if (e.status === "approved") {
        // يُرجَع ويُعتمد من جديد بنفس الدافع والحساب والضريبة، فيتحول قيده إلى 1114 ويدخل الشحنة
        await revertExpense(tx, id);
        await approveExpenseWith(tx, id, { payer: e.payer, billToCustomer: true, cashAccountId: e.cashAccountId, accountId: e.accountId, vatAmount: num(e.vatAmount), userId });
      } else throw new Error(`المصروف ${e.number} ليس معلّقاً ولا معتمداً`);
      done.push(e.number);
    }
    return done;
  });
}

/** شكل إيصال الرحلة في نافذة الشحنة والفاتورة. */
export function toTripExpense({ e, waybill }: Awaited<ReturnType<typeof tripExpensesForBilling>>[number]) {
  return {
    id: e.id,
    number: e.number,
    label: e.description,
    amount: String(round2(num(e.amount) + num(e.vatAmount))),
    status: e.status as "pending" | "approved",
    payer: e.payer === "driver_custody" ? "من عهدة السائق" : "دفعته الشركة",
    waybill,
  };
}

/**
 * رصيد كل حساب عهدة تحت 1105 (ملاحظة العميل التجريبي 2026-11-30): السائقون والموظفون ومنهم من انتهت خدمته،
 * والحسابات المفتوحة من الشجرة دون ربط بأحد. مجموعها = رصيد 1105 في ميزان المراجعة، فلا يبقى رصيد مخفي.
 */
export async function custodyAccountBalances(db: Db | Tx) {
  const rows = (await db.execute(sql`
    select a.id, a.code, a.name_ar,
      coalesce((select sum(l.debit_base - l.credit_base) from journal_lines l
        where l.account_id = a.id and exists (select 1 from journal_entries je where je.id = l.entry_id and je.status = 'posted')), 0)::float8 as balance,
      (select e.name_ar from drivers d join employees e on e.id = d.employee_id where d.custody_account_id = a.id) as driver,
      (select d.status::text from drivers d where d.custody_account_id = a.id) as driver_status,
      (select e.name_ar from employees e where e.custody_account_id = a.id) as employee,
      (select e.status::text from employees e where e.custody_account_id = a.id) as employee_status
    from accounts a
    where a.code like '1105%' and a.is_postable
    order by a.code`)) as unknown as { id: number; code: string; name_ar: string; balance: number; driver: string | null; driver_status: string | null; employee: string | null; employee_status: string | null }[];
  return rows
    .map((r) => ({
      id: Number(r.id),
      code: r.code,
      name: r.driver ?? r.employee ?? r.name_ar,
      who: r.driver ? ("driver" as const) : r.employee ? ("employee" as const) : ("none" as const),
      inactive: (r.driver_status ?? r.employee_status ?? "active") === "terminated",
      balance: Math.round(Number(r.balance) * 100) / 100,
    }))
    .filter((r) => Math.abs(r.balance) > 0.005 || r.who === "none");
}
