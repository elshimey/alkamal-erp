import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import * as s from "@/db/schema";
import { can, type Action, type Entity } from "@/lib/permissions";
import { IMPORT_SPECS } from "@/data/import-specs";
import { runImport, templateLists } from "@/lib/importers";
import { createExpense, createPayment, createPurchaseInvoice } from "@/lib/purchases";
import { createNote } from "@/lib/notes";
import { createInvoice } from "@/lib/invoices";
import { createPurchaseOrder, createPurchaseRequest } from "@/lib/purchasing";
import { createStockDoc } from "@/lib/inventory";
import { createCustody, createHrAction, createLeave } from "@/lib/hr";
import { advanceCapHint, createAdvance, createEmployee } from "@/lib/payroll";
import { createParty, createLocation, createRoute } from "@/lib/operations";
import { createDriver } from "@/lib/fleet";
import { suggestedRate, vatOn } from "@/lib/vat-rate";
import { aiError, defineTool, type AiTool } from "@/lib/ai/tool-kit";

// أدوات الكتابة (قرار أحمد 2026-12-11): كل مستند يُحفظ مسودة بنفس دوال الشاشات والاستيراد، فلا مسار موازٍ،
// والاعتماد والترحيل بأداة approve_document وحدها (tools-approve.ts)، ولا حذف ولا إرجاع أبداً. البيانات الأساسية بلا قيد تُضاف مباشرة.
// باقي شاشات الإنشاء في tools-create.ts.

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "التاريخ بصيغة YYYY-MM-DD");
export const id = z.number().int().positive();
export const money = z.number().positive();
export const vatRate = z.union([z.literal(15), z.literal(0)]).describe("نوع الضريبة: 15 أو 0 (بدون). لا يُكتب مبلغ الضريبة؛ يُحسب وحده");

export function needs(user: { perms: Parameters<typeof can>[0] }, entity: Entity, action: Action = "create") {
  if (!can(user.perms, entity, action)) throw aiError(`لا تملك صلاحية «${action === "create" ? "إنشاء" : action}» في «${entity}» في البرنامج`);
}


export async function waybillId(number?: string | null) {
  if (!number) return null;
  const [w] = await db.select({ id: s.waybills.id }).from(s.waybills).where(eq(s.waybills.number, number.trim()));
  if (!w) throw aiError(`لا توجد شحنة برقم ${number}`);
  return w.id;
}

export async function purchaseInvoiceId(number?: string | null) {
  if (!number) return null;
  const [p] = await db.select({ id: s.purchaseInvoices.id }).from(s.purchaseInvoices).where(eq(s.purchaseInvoices.number, number.trim()));
  if (!p) throw aiError(`لا توجد فاتورة مورد برقم ${number}`);
  return p.id;
}

export async function salesInvoiceId(number?: string | null) {
  if (!number) return null;
  const [p] = await db.select({ id: s.salesInvoices.id }).from(s.salesInvoices).where(eq(s.salesInvoices.number, number.trim()));
  if (!p) throw aiError(`لا توجد فاتورة برقم ${number}`);
  return p.id;
}

// الاستيراد يفتح كل أنواعه للمساعد إلا ما يُرحَّل عند الإنشاء (المخالفة تقيد التزامها، والأصل قيد اقتنائه)
const IMPORTABLE = Object.keys(IMPORT_SPECS).filter((k) => k !== "violations" && k !== "fixed-assets") as [string, ...string[]];

export const done = (what: string, doc: { number?: string | null; id: number }, extra: Record<string, unknown> = {}) => ({
  ok: true,
  saved: what,
  number: doc.number ?? null,
  id: doc.id,
  ...extra,
  note: "حُفظ مسودة باسم المستخدم؛ يراجعه ويعتمده من البرنامج.",
});

/** صلاحية «إنشاء» التي تحتاجها كل أداة (يكفي واحد منها): من لا يملكها لا تظهر له الأداة أصلاً، كما يخفي وافق ما لا يسمح به الدور. */
export const WRITE_REQUIRES: Record<string, Entity[]> = {
  create_invoice_from_shipments: ["sales_invoices"],
  create_expense: ["expenses"],
  create_payment: ["payments"],
  create_purchase_invoice: ["purchase_invoices"],
  create_note: ["sales_invoices", "purchase_invoices"],
  create_purchase_request: ["purchase_invoices"],
  create_purchase_order: ["purchase_invoices"],
  create_stock_document: ["inventory"],
  create_hr_action: ["hr_actions"],
  create_leave: ["leaves"],
  create_custody: ["custody"],
  create_advance: ["payroll"],
  create_contact: ["parties"],
  create_driver: ["drivers"],
  create_employee: ["employees"],
  create_location: ["routes"],
  create_route: ["routes"],
  import_records: [...new Set(IMPORTABLE.map((k) => IMPORT_SPECS[k].permission))],
};

export const WRITE_TOOLS: AiTool[] = [
  defineTool({
    name: "import_template",
    title: "أعمدة الإدخال بالأسماء",
    description:
      "Columns (keys, labels, rules, required) of a bulk-entry type used by import_records, which accepts names instead of ids: " +
      IMPORTABLE.join(", ") +
      ". / أعمدة القالب لكل نوع، كما في الاستيراد من Excel.",
    readOnly: true,
    input: z.object({ type: z.enum(IMPORTABLE) }),
    run: async ({ type }) => {
      const spec = IMPORT_SPECS[type];
      return {
        type,
        title: spec.title,
        intro: spec.intro,
        groupBy: spec.groupBy ?? null,
        fields: spec.fields.map((f) => ({ key: f.key, label: f.label, required: !!f.required, rule: f.rule ?? null })),
        // المثال أسماء وهمية للتوضيح؛ الأسماء الصحيحة من قوائم الشركة نفسها (العملاء، المدن، أنواع المصاريف…)
        sample: spec.samples[0] ?? null,
        sampleNote: "المثال للتوضيح فقط وأسماؤه غير موجودة؛ استخدم القيم من lists",
        lists: (await templateLists(db, spec)).map((l) => ({ title: l.title, field: l.field ?? null, values: l.values.slice(0, 40), more: Math.max(0, l.values.length - 40) })),
      };
    },
  }),
  defineTool({
    name: "import_records",
    title: "إدخال سجلات بالأسماء",
    description:
      "Create records by names exactly like the ERP's Excel import (same validation): shipments (waybills), sales invoices (direct or from shipment numbers, saved as draft), quotations, receipts, journal entries, maintenance orders, breakdown requests, maintenance plans, vehicles, customers, products. " +
      "Each row is an object keyed by the field keys from import_template. Use dry_run first to see all errors by row and column. Documents are saved as drafts. / إدخال بالأسماء كالاستيراد من Excel، والمستندات مسودات.",
    readOnly: false,
    input: z.object({
      type: z.enum(IMPORTABLE),
      rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()]))).min(1).max(200),
      dry_run: z.boolean().optional().describe("true = فحص فقط دون حفظ"),
    }),
    run: async ({ type, rows, dry_run }, { user }) => {
      const spec = IMPORT_SPECS[type];
      needs(user, spec.permission, "create");
      const keys = new Set(spec.fields.map((f) => f.key));
      const unknown = [...new Set(rows.flatMap((r) => Object.keys(r).filter((k) => !keys.has(k))))];
      if (unknown.length) throw aiError(`أعمدة غير معروفة: ${unknown.join("، ")}. الأعمدة: ${[...keys].join("، ")}`);
      const report = await runImport(
        db,
        spec,
        rows.map((r, i) => ({ row: i + 1, values: Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v == null ? "" : String(v)])) })),
        { dryRun: !!dry_run, userId: user.id, post: false },
      );
      return { ...report, note: dry_run ? "فحص فقط، لم يُحفظ شيء." : "المستندات حُفظت مسودات باسم المستخدم." };
    },
  }),
  defineTool({
    name: "create_invoice_from_shipments",
    title: "فاتورة من الشحنات",
    description: "Draft sales invoice from a customer's approved, uninvoiced shipments (all of them up to the date, or the given numbers). / مسودة فاتورة من شحنات العميل المعتمدة.",
    readOnly: false,
    input: z.object({ customer_id: id, invoice_date: isoDate, shipment_numbers: z.array(z.string()).max(200).optional(), currency: z.string().length(3).optional(), notes: z.string().max(500).optional() }),
    run: async (a, { user }) => {
      needs(user, "sales_invoices");
      const ids = a.shipment_numbers?.length ? await Promise.all(a.shipment_numbers.map((n) => waybillId(n) as Promise<number>)) : undefined;
      const inv = await createInvoice(db, { customerId: a.customer_id, invoiceDate: a.invoice_date, waybillIds: ids, currencyCode: a.currency, notes: a.notes, userId: user.id });
      return done("مسودة فاتورة", inv, { total: inv.total });
    },
  }),
  defineTool({
    name: "create_expense",
    title: "مصروف",
    description:
      "Record an expense as pending (not approved). amount is BEFORE VAT; choose vat_rate 15 or 0 (empty = suggested by the expense account). payer: company (pay_account_id = cash/bank/employee custody), driver_custody (driver_id), unpaid (optional beneficiary party_id). / مصروف ينتظر الاعتماد.",
    readOnly: false,
    input: z.object({
      date: isoDate,
      account_id: id.describe("حساب المصروف (lookup kind=expense_accounts)"),
      amount: money.describe("قبل الضريبة"),
      vat_rate: vatRate.optional(),
      description: z.string().max(300),
      payer: z.enum(["company", "driver_custody", "unpaid"]),
      pay_account_id: id.optional().describe("مع company: الصندوق أو البنك أو عهدة الموظف (lookup kind=pay_accounts)"),
      driver_id: id.optional(),
      vehicle_id: id.optional(),
      shipment_number: z.string().optional(),
      cost_center_id: id.optional().describe("للمصروف دون مركبة فقط"),
      party_id: id.optional().describe("المستفيد مع unpaid"),
      bill_to_customer: z.boolean().optional().describe("يُفوتر للعميل مع الشحنة"),
      vendor: z.string().max(120).optional(),
      reference: z.string().max(60).optional(),
    }),
    run: async (a, { user }) => {
      needs(user, "expenses");
      const [acc] = await db.select({ name: s.accounts.nameAr }).from(s.accounts).where(eq(s.accounts.id, a.account_id));
      const rate = a.vat_rate ?? suggestedRate(acc?.name);
      const e = await createExpense(db, {
        expenseDate: a.date,
        payer: a.payer === "company" ? "cash" : a.payer,
        cashAccountId: a.pay_account_id ?? null,
        driverId: a.driver_id ?? null,
        partyId: a.party_id ?? null,
        accountId: a.account_id,
        vehicleId: a.vehicle_id ?? null,
        waybillId: await waybillId(a.shipment_number),
        costCenterId: a.cost_center_id ?? null,
        description: a.description,
        amount: a.amount,
        vatAmount: vatOn(a.amount, rate),
        vendorName: a.vendor ?? null,
        reference: a.reference ?? null,
        billToCustomer: !!a.bill_to_customer,
        userId: user.id,
      });
      return done("مصروف ينتظر الاعتماد", e, { amount: a.amount, vat: vatOn(a.amount, rate) });
    },
  }),
  defineTool({
    name: "create_payment",
    title: "سند صرف",
    description: "Draft payment voucher: to a supplier (party_id, optional invoice number to allocate) or a cash custody disbursement to a driver (driver_id) or an office employee (employee_id). This is the only way to disburse cash custody. / سند صرف مسودة لمورد، أو صرف عهدة نقدية لسائق أو موظف (الطريق الوحيد لصرف العهدة النقدية).",
    readOnly: false,
    input: z.object({
      date: isoDate,
      kind: z.enum(["supplier", "custody"]),
      party_id: id.optional(),
      driver_id: id.optional(),
      employee_id: id.optional(),
      purchase_invoice_number: z.string().optional(),
      amount: money,
      currency: z.string().length(3).optional(),
      method: z.enum(["cash", "transfer", "cheque", "card"]),
      pay_account_id: id.describe("الحساب الذي يُصرف منه (lookup kind=pay_accounts)"),
      reference: z.string().max(60).optional(),
      notes: z.string().max(500).optional(),
    }),
    run: async (a, { user }) => {
      needs(user, "payments");
      const p = await createPayment(db, {
        paymentDate: a.date,
        kind: a.kind,
        partyId: a.party_id ?? null,
        driverId: a.driver_id ?? null,
        employeeId: a.employee_id ?? null,
        invoiceId: await purchaseInvoiceId(a.purchase_invoice_number),
        amount: a.amount,
        currencyCode: a.currency,
        method: a.method,
        cashAccountId: a.pay_account_id,
        reference: a.reference ?? null,
        notes: a.notes ?? null,
        userId: user.id,
      });
      return done("سند صرف مسودة", p);
    },
  }),
  defineTool({
    name: "create_purchase_invoice",
    title: "فاتورة مورد",
    description:
      "Draft supplier invoice. Each line: description, amount BEFORE VAT, and either product_id (stock item with warehouse_id and quantity, or service) or account_id; vehicle_id for fleet costs; tax_code_id (lookup tax_codes) or vat_rate. / فاتورة مورد مسودة.",
    readOnly: false,
    input: z.object({
      supplier_id: id,
      supplier_invoice_no: z.string().min(1).max(60),
      invoice_date: isoDate,
      due_date: isoDate.optional(),
      currency: z.string().length(3).optional(),
      notes: z.string().max(500).optional(),
      lines: z
        .array(
          z.object({
            description: z.string().max(300),
            amount: money,
            product_id: id.optional(),
            warehouse_id: id.optional(),
            quantity: z.number().positive().optional(),
            account_id: id.optional(),
            vehicle_id: id.optional(),
            cost_center_id: id.optional(),
            tax_code_id: id.optional(),
            vat_rate: vatRate.optional(),
          }),
        )
        .min(1)
        .max(100),
    }),
    run: async (a, { user }) => {
      needs(user, "purchase_invoices");
      const inv = await createPurchaseInvoice(db, {
        supplierId: a.supplier_id,
        supplierInvoiceNo: a.supplier_invoice_no,
        invoiceDate: a.invoice_date,
        dueDate: a.due_date ?? null,
        currencyCode: a.currency,
        notes: a.notes ?? null,
        userId: user.id,
        lines: a.lines.map((l) => ({
          description: l.description,
          amount: l.amount,
          productId: l.product_id ?? null,
          warehouseId: l.warehouse_id ?? null,
          quantity: l.quantity ?? null,
          accountId: l.account_id ?? null,
          vehicleId: l.vehicle_id ?? null,
          costCenterId: l.cost_center_id ?? null,
          taxCodeId: l.tax_code_id ?? null,
          vatRate: l.vat_rate ?? (l.tax_code_id ? undefined : 15),
        })),
      });
      return done("فاتورة مورد مسودة", inv, { total: inv.total });
    },
  }),
  defineTool({
    name: "create_note",
    title: "إشعار دائن أو مدين",
    description:
      "Draft credit/debit note: sales_credit (reduces customer), sales_debit, purchase_debit (reduces what we owe a supplier), purchase_credit. Optional invoice number links it. / إشعار مسودة.",
    readOnly: false,
    input: z.object({
      kind: z.enum(["sales_credit", "sales_debit", "purchase_debit", "purchase_credit"]),
      date: isoDate,
      party_id: id,
      invoice_number: z.string().optional().describe("فاتورة مبيعات أو مورد"),
      currency: z.string().length(3).optional(),
      reason: z.string().min(1).max(300),
      lines: z.array(z.object({ description: z.string().max(300), account_id: id, amount: money, vat_rate: vatRate, tax_code_id: id.optional(), cost_center_id: id.optional() })).min(1).max(50),
    }),
    run: async (a, { user }) => {
      needs(user, a.kind.startsWith("sales") ? "sales_invoices" : "purchase_invoices");
      const invoiceId = a.kind.startsWith("sales") ? await salesInvoiceId(a.invoice_number) : await purchaseInvoiceId(a.invoice_number);
      const n = await createNote(db, {
        kind: a.kind,
        noteDate: a.date,
        partyId: a.party_id,
        invoiceId,
        currencyCode: a.currency,
        reason: a.reason,
        userId: user.id,
        lines: a.lines.map((l) => ({ description: l.description, accountId: l.account_id, amount: l.amount, vatRate: l.vat_rate, taxCodeId: l.tax_code_id ?? null, costCenterId: l.cost_center_id ?? null })),
      });
      return done("إشعار مسودة", n);
    },
  }),
  defineTool({
    name: "create_purchase_request",
    title: "طلب شراء",
    description: "Purchase request awaiting approval. / طلب شراء ينتظر الاعتماد.",
    readOnly: false,
    input: z.object({
      date: isoDate,
      needed_by: isoDate.optional(),
      vehicle_id: id.optional(),
      notes: z.string().max(500).optional(),
      lines: z.array(z.object({ description: z.string().max(300), quantity: z.number().positive(), product_id: id.optional(), estimated_price: z.number().min(0).optional() })).min(1).max(100),
    }),
    run: async (a, { user }) => {
      needs(user, "purchase_invoices");
      const r = await createPurchaseRequest(db, {
        date: a.date,
        neededBy: a.needed_by ?? null,
        vehicleId: a.vehicle_id ?? null,
        notes: a.notes ?? null,
        userId: user.id,
        lines: a.lines.map((l) => ({ description: l.description, quantity: l.quantity, productId: l.product_id ?? null, estimatedPrice: l.estimated_price ?? null })),
      });
      return done("طلب شراء", r);
    },
  }),
  defineTool({
    name: "create_purchase_order",
    title: "أمر شراء",
    description: "Draft purchase order to a supplier. Each line needs product_id or account_id. / أمر شراء مسودة.",
    readOnly: false,
    input: z.object({
      date: isoDate,
      supplier_id: id,
      expected_date: isoDate.optional(),
      vehicle_id: id.optional(),
      currency: z.string().length(3).optional(),
      notes: z.string().max(500).optional(),
      lines: z
        .array(z.object({ description: z.string().max(300), quantity: z.number().positive(), unit_price: z.number().min(0), product_id: id.optional(), account_id: id.optional(), vat_rate: vatRate.optional() }))
        .min(1)
        .max(100),
    }),
    run: async (a, { user }) => {
      needs(user, "purchase_invoices");
      const o = await createPurchaseOrder(db, {
        date: a.date,
        supplierId: a.supplier_id,
        expectedDate: a.expected_date ?? null,
        vehicleId: a.vehicle_id ?? null,
        currencyCode: a.currency,
        notes: a.notes ?? null,
        userId: user.id,
        lines: a.lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: l.unit_price, productId: l.product_id ?? null, accountId: l.account_id ?? null, vatRate: l.vat_rate ?? 15 })),
      });
      return done("أمر شراء مسودة", o);
    },
  }),
  defineTool({
    name: "create_stock_document",
    title: "مستند مخزون",
    description: "Draft inventory document: adjustment (quantity +/- with unit_cost and offset_account_id), transfer (to_warehouse_id), or count. / مستند مخزون مسودة.",
    readOnly: false,
    input: z.object({
      kind: z.enum(["adjustment", "transfer", "count"]),
      date: isoDate,
      warehouse_id: id,
      to_warehouse_id: id.optional(),
      offset_account_id: id.optional(),
      cost_center_id: id.optional(),
      reason: z.string().max(300).optional(),
      lines: z.array(z.object({ product_id: id, quantity: z.number().optional(), unit_cost: z.number().min(0).optional(), counted_qty: z.number().min(0).optional() })).min(1).max(200),
    }),
    run: async (a, { user }) => {
      needs(user, "inventory");
      const d = await createStockDoc(db, {
        kind: a.kind,
        docDate: a.date,
        warehouseId: a.warehouse_id,
        toWarehouseId: a.to_warehouse_id ?? null,
        offsetAccountId: a.offset_account_id ?? null,
        costCenterId: a.cost_center_id ?? null,
        reason: a.reason ?? null,
        userId: user.id,
        lines: a.lines.map((l) => ({ productId: l.product_id, quantity: l.quantity, unitCost: l.unit_cost ?? null, countedQty: l.counted_qty ?? null })),
      });
      return done("مستند مخزون مسودة", d);
    },
  }),
  defineTool({
    name: "create_hr_action",
    title: "إنذار أو جزاء أو حافز",
    description: "Warning (points), penalty or incentive (amount) for an employee, awaiting approval. / ينتظر الاعتماد.",
    readOnly: false,
    input: z.object({ kind: z.enum(["warning", "penalty", "incentive"]), employee_id: id, date: isoDate, amount: z.number().positive().optional(), points: z.number().int().min(0).max(100).optional(), reason: z.string().min(1).max(500) }),
    run: async (a, { user }) => {
      needs(user, "hr_actions");
      const r = await createHrAction(db, { kind: a.kind, employeeId: a.employee_id, actionDate: a.date, amount: a.amount ?? null, points: a.points ?? null, reason: a.reason, userId: user.id });
      return done("حركة موظف تنتظر الاعتماد", r);
    },
  }),
  defineTool({
    name: "create_leave",
    title: "إجازة",
    description: "Leave request awaiting approval (type from lookup leave_types). / إجازة تنتظر الاعتماد.",
    readOnly: false,
    input: z.object({ employee_id: id, leave_type_id: id, from: isoDate, to: isoDate, reason: z.string().max(500).optional() }),
    run: async (a, { user }) => {
      needs(user, "leaves");
      const r = await createLeave(db, { employeeId: a.employee_id, typeId: a.leave_type_id, fromDate: a.from, toDate: a.to, reason: a.reason ?? null, userId: user.id });
      return done("طلب إجازة", r);
    },
  }),
  defineTool({
    name: "create_custody",
    title: "عهدة",
    description: "Draft in-kind custody document for an employee (description, quantity, serial). New cash custody is NOT created here: use create_payment kind=custody. / عهدة عينية مسودة؛ العهدة النقدية بسند صرف.",
    readOnly: false,
    input: z.object({ kind: z.enum(["in_kind"]), employee_id: id, date: isoDate, description: z.string().min(1).max(300), amount: z.number().positive().optional(), quantity: z.number().positive().optional(), serial_no: z.string().max(60).optional(), notes: z.string().max(500).optional() }),
    run: async (a, { user }) => {
      needs(user, "custody");
      const r = await createCustody(db, { kind: a.kind, employeeId: a.employee_id, docDate: a.date, description: a.description, amount: a.amount ?? null, quantity: a.quantity ?? null, serialNo: a.serial_no ?? null, notes: a.notes ?? null, userId: user.id });
      return done("عهدة مسودة", r);
    },
  }),
  defineTool({
    name: "create_advance",
    title: "سلفة",
    description:
      "Employee advance awaiting approval, deducted from payroll by the monthly installment. Saudi Labor Law cap: without the employee's written consent at most 10% of the month's wage is deducted; with it, all deductions together at most half the wage (the rest waits for next month). Set written_consent=true only if the user confirms the employee signed. / سلفة تنتظر الاعتماد.",
    readOnly: false,
    input: z.object({ employee_id: id, date: isoDate, amount: money, monthly_installment: z.number().positive().optional(), written_consent: z.boolean().optional(), notes: z.string().max(500).optional() }),
    run: async (a, { user }) => {
      needs(user, "payroll");
      const r = await createAdvance(db, { employeeId: a.employee_id, advanceDate: a.date, amount: a.amount, installment: a.monthly_installment ?? null, writtenConsent: a.written_consent ?? false, notes: a.notes ?? null, userId: user.id });
      const hint = await advanceCapHint(db, r.id);
      return done(hint ? `سلفة تنتظر الاعتماد. ${hint}` : "سلفة تنتظر الاعتماد", r);
    },
  }),
  defineTool({
    name: "create_contact",
    title: "جهة اتصال",
    description: "Add a contact (customer, supplier, carrier, workshop, fuel_station, customs_broker). Saved directly (no journal effect). Saudi VAT number is 15 digits starting and ending with 3. / إضافة جهة.",
    readOnly: false,
    input: z.object({
      name_ar: z.string().min(1).max(200),
      name_en: z.string().max(200).optional(),
      roles: z.array(z.enum(["customer", "supplier", "carrier", "workshop", "fuel_station", "customs_broker"])).min(1),
      kind: z.enum(["individual", "company"]).optional(),
      vat_number: z.string().max(20).optional(),
      cr_number: z.string().max(20).optional(),
      mobile: z.string().max(20).optional(),
      email: z.string().max(120).optional(),
      country: z.string().length(2).optional(),
      currency: z.string().length(3).optional(),
      city: z.string().max(80).optional(),
    }),
    run: async (a, { user }) => {
      needs(user, "parties");
      const p = await createParty(db, {
        nameAr: a.name_ar,
        nameEn: a.name_en ?? null,
        roles: a.roles,
        kind: a.kind,
        vatNumber: a.vat_number ?? null,
        crNumber: a.cr_number ?? null,
        mobile: a.mobile ?? null,
        email: a.email ?? null,
        country: a.country,
        defaultCurrency: a.currency,
        address: a.city ? { city: a.city } : undefined,
      });
      return { ok: true, saved: "جهة اتصال", id: p.id, name: a.name_ar };
    },
  }),
  defineTool({
    name: "create_driver",
    title: "سائق",
    description: "Add a driver (also creates the employee record and custody account like the app). / إضافة سائق.",
    readOnly: false,
    input: z.object({
      name_ar: z.string().min(1).max(200),
      mobile: z.string().max(20).optional(),
      nationality: z.string().max(60).optional(),
      residency_number: z.string().max(30).optional(),
      license_number: z.string().max(30).optional(),
      app_language: z.enum(["ar", "ur", "hi", "en"]).optional(),
      commission_class: z.enum(["domestic", "international"]).optional(),
      hire_date: isoDate.optional(),
      basic_salary: z.number().min(0).optional(),
    }),
    run: async (a, { user }) => {
      needs(user, "drivers");
      const d = await createDriver(db, {
        nameAr: a.name_ar,
        mobile: a.mobile ?? null,
        nationality: a.nationality ?? null,
        residencyNumber: a.residency_number ?? null,
        licenseNumber: a.license_number ?? null,
        appLanguage: a.app_language,
        commissionClass: a.commission_class,
        hireDate: a.hire_date ?? null,
        basicSalary: a.basic_salary,
      });
      return { ok: true, saved: "سائق", id: (d as { id: number }).id, name: a.name_ar };
    },
  }),
  defineTool({
    name: "create_employee",
    title: "موظف",
    description: "Add an office employee. / إضافة موظف.",
    readOnly: false,
    input: z.object({
      name_ar: z.string().min(1).max(200),
      job_title: z.string().max(80).optional(),
      mobile: z.string().max(20).optional(),
      national_id: z.string().max(30).optional(),
      hire_date: isoDate.optional(),
      basic_salary: z.number().min(0).optional(),
      housing_allowance: z.number().min(0).optional(),
      allowances: z.number().min(0).optional(),
      is_saudi: z.boolean().optional(),
      gosi_subject: z.boolean().optional().describe("مسجل بالتأمينات الاجتماعية (الافتراضي نعم)"),
      gosi_new_law: z.boolean().optional().describe("سعودي سُجّل بالتأمينات لأول مرة بعد 3 يوليو 2024 (نسب النظام الجديد)"),
      bank_name: z.string().max(80).optional(),
      iban: z.string().max(34).optional(),
    }),
    run: async (a, { user }) => {
      needs(user, "employees");
      const e = await createEmployee(db, {
        nameAr: a.name_ar,
        jobTitle: a.job_title ?? null,
        mobile: a.mobile ?? null,
        nationalId: a.national_id ?? null,
        hireDate: a.hire_date ?? null,
        basicSalary: a.basic_salary,
        housingAllowance: a.housing_allowance,
        allowances: a.allowances,
        isSaudi: a.is_saudi,
        gosiSubject: a.gosi_subject,
        gosiNewLaw: a.gosi_new_law,
        bankName: a.bank_name ?? null,
        iban: a.iban ?? null,
      });
      return { ok: true, saved: "موظف", id: (e as { id: number }).id, name: a.name_ar };
    },
  }),
  defineTool({
    name: "create_location",
    title: "مدينة أو موقع",
    description: "Add a city under a country (parent_id from lookup locations, or country_code for a new country). / إضافة مدينة.",
    readOnly: false,
    input: z.object({ name_ar: z.string().min(1).max(120), parent_id: id.optional(), country_code: z.string().length(2).optional(), is_border_crossing: z.boolean().optional() }),
    run: async (a, { user }) => {
      needs(user, "routes");
      const l = await createLocation(db, { nameAr: a.name_ar, parentId: a.parent_id ?? null, countryCode: a.country_code, isBorderCrossing: a.is_border_crossing });
      return { ok: true, saved: "موقع", id: (l as { id: number }).id, name: a.name_ar };
    },
  }),
  defineTool({
    name: "create_route",
    title: "مسار",
    description: "Add a route between two locations (ids from lookup locations). / إضافة مسار.",
    readOnly: false,
    input: z.object({ from_location_id: id, to_location_id: id, distance_km: z.number().positive().optional(), driver_commission: z.number().min(0).optional(), estimated_diesel_liters: z.number().positive().optional() }),
    run: async (a, { user }) => {
      needs(user, "routes");
      const r = await createRoute(db, {
        fromLocationId: a.from_location_id,
        toLocationId: a.to_location_id,
        distanceKm: a.distance_km ?? null,
        driverCommission: a.driver_commission,
        estimatedDieselLiters: a.estimated_diesel_liters ?? null,
      });
      return { ok: true, saved: "مسار", id: (r as { id: number }).id };
    },
  }),
];

