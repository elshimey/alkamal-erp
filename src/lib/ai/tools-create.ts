import "server-only";
import { z } from "zod";
import { db } from "@/db";
import { hasSpecial, type Entity } from "@/lib/permissions";
import { MAINTENANCE_TYPES } from "@/data/maintenance";
import { PRICING_METHODS } from "@/data/operations";
import { createManualEntry } from "@/lib/journal";
import { createReceipt } from "@/lib/receipts";
import { approvalHint, createWaybill } from "@/lib/waybills";
import { createDirectInvoice } from "@/lib/invoices";
import { lineVat, round2 } from "@/lib/invoice-posting";
import { requireTaxCode } from "@/lib/tax-codes";
import { createQuotation } from "@/lib/quotations";
import { addMaintenanceLines, createBreakdownRequest, createMaintenanceOrder, savePlan } from "@/lib/maintenance";
import { createPayrollRun } from "@/lib/payroll";
import { saveAttendance, saveEvaluation } from "@/lib/hr";
import { claimOpenItems, saveClaim } from "@/lib/claims";
import { createStatement } from "@/lib/fuel-cards";
import { insertVehicle } from "@/lib/records";
import { createProduct, createWarehouse } from "@/lib/inventory";
import { createCostCenter } from "@/lib/cost-centers";
import { createCashAccount } from "@/lib/banks";
import { createContract } from "@/lib/operations";
import { insertContractRate } from "@/lib/contract-rates";
import { createTransfer } from "@/lib/transfers";
import { createViolation } from "@/lib/violations";
import { createAsset, lifeMonthsFrom } from "@/lib/assets";
import { createInstallmentPlan } from "@/lib/installments";
import { aiError, defineTool, type AiTool } from "@/lib/ai/tool-kit";
import { done, id, isoDate, money, needs, salesInvoiceId } from "@/lib/ai/tools-write";

// أداة مباشرة لكل شاشة إنشاء في البرنامج (ملاحظة أحمد 2026-12-11: «انت بتهزر» حين لم يجد كلود القيد وسند القبض والشحنة).
// كل أداة تستدعي دالة الشاشة نفسها بصلاحيتها نفسها، والمستند المالي مسودة. ما يُرحَّل عند حفظه في الشاشة نفسها
// (التحويل بين الحسابات، المخالفة، الأصل بقيد اقتنائه، جدول الأقساط بتكلفة ما فات استحقاقه) يحتاج صلاحية «اعتماد»
// وموافقة المستخدم الصريحة (confirmed=true) كما في approve_document.

const text = (max: number) => z.string().trim().max(max);
const confirmed = z.literal(true).describe("true فقط بعد أن يوافق المستخدم صراحة: هذا الحفظ يُرحَّل قيده في الدفتر فوراً");

function needsPosting(user: Parameters<typeof needs>[0], entity: Entity, ok: boolean | undefined) {
  needs(user, entity, "create");
  needs(user, entity, "approve");
  if (ok !== true) throw aiError("هذا الحفظ يُرحَّل في الدفتر فوراً: اعرضه على المستخدم واحصل على موافقته الصريحة ثم أرسل confirmed=true");
}

const saved = (what: string, doc: { number?: string | null; id: number }, extra: Record<string, unknown> = {}) => ({ ok: true, saved: what, number: doc.number ?? null, id: doc.id, ...extra });
const posted = (what: string, doc: { number?: string | null; id: number }, extra: Record<string, unknown> = {}) => ({ ...saved(what, doc, extra), note: "حُفظ ورُحّل قيده باسم المستخدم كما في شاشته." });

/** صلاحية «إنشاء» التي تُظهر كل أداة (كما في WRITE_REQUIRES). */
export const CREATE_REQUIRES: Record<string, Entity[]> = {
  create_journal_entry: ["journal_entries"],
  create_receipt: ["receipts"],
  create_shipment: ["waybills"],
  create_sales_invoice: ["sales_invoices"],
  create_quotation: ["sales_invoices"],
  create_customer_claim: ["sales_invoices"],
  create_maintenance_order: ["maintenance"],
  create_breakdown_request: ["maintenance"],
  create_maintenance_plan: ["maintenance"],
  create_payroll_run: ["payroll"],
  create_evaluation: ["evaluations"],
  record_attendance: ["leaves"],
  create_fuel_statement: ["fuel_cards"],
  create_vehicle: ["vehicles"],
  create_product: ["inventory"],
  create_warehouse: ["inventory"],
  create_cost_center: ["cost_centers"],
  create_bank_account: ["accounts"],
  create_contract: ["contracts"],
  create_fixed_asset: ["fixed_assets"],
};

/** أدوات تُرحَّل عند الحفظ كما في شاشتها: تظهر لمن له «اعتماد»، وتفحص «إنشاء» أيضاً عند التشغيل. */
export const POSTING_REQUIRES: Record<string, Entity[]> = {
  create_transfer: ["payments"],
  create_violation: ["violations"],
  create_installment_plan: ["payments"],
};

export const CREATE_TOOLS: AiTool[] = [
  defineTool({
    name: "create_journal_entry",
    title: "قيد يومية يدوي",
    description:
      "Draft manual journal entry (debits must equal credits). Each line: account_id (postable; lookup kind=accounts), debit or credit, optional description, cost_center_id (required for 5xxx/vehicle accounts), party_id. / قيد يومية يدوي مسودة.",
    readOnly: false,
    input: z.object({
      date: isoDate,
      description: text(300).min(1),
      reference: text(60).optional(),
      lines: z
        .array(z.object({ account_id: id, debit: z.number().nonnegative().optional(), credit: z.number().nonnegative().optional(), description: text(200).optional(), cost_center_id: id.optional(), party_id: id.optional() }))
        .min(2)
        .max(200),
    }),
    run: async (a, { user }) => {
      needs(user, "journal_entries");
      const e = await createManualEntry(db, {
        entryDate: a.date,
        description: a.description,
        reference: a.reference ?? null,
        lines: a.lines.map((l) => ({ accountId: l.account_id, debit: l.debit ?? 0, credit: l.credit ?? 0, description: l.description ?? null, costCenterId: l.cost_center_id ?? null, partyId: l.party_id ?? null })),
        post: false,
        userId: user.id,
      });
      return done("قيد يومية مسودة", e);
    },
  }),
  defineTool({
    name: "create_receipt",
    title: "سند قبض",
    description:
      "Draft receipt voucher from a customer. kind: invoice_payment (optional allocations by invoice number; none = oldest due first), advance, or refund. pay_account_id = cash box, bank or office-employee custody that received the money (lookup kind=pay_accounts). / سند قبض مسودة.",
    readOnly: false,
    input: z.object({
      date: isoDate,
      customer_id: id,
      kind: z.enum(["invoice_payment", "advance", "refund"]).optional(),
      amount: money,
      currency: z.string().length(3).optional(),
      exchange_rate: z.number().positive().optional(),
      method: z.enum(["cash", "transfer", "cheque", "card"]),
      pay_account_id: id,
      allocations: z.array(z.object({ invoice_number: z.string().min(1), amount: money })).max(100).optional(),
      collector: text(120).optional(),
      reference: text(60).optional(),
      notes: text(500).optional(),
    }),
    run: async (a, { user }) => {
      needs(user, "receipts");
      const allocations = a.allocations?.length
        ? await Promise.all(a.allocations.map(async (x) => ({ invoiceId: (await salesInvoiceId(x.invoice_number)) as number, amount: x.amount })))
        : undefined;
      const r = await createReceipt(db, {
        kind: a.kind,
        receiptDate: a.date,
        customerId: a.customer_id,
        amount: a.amount,
        currencyCode: a.currency,
        exchangeRate: a.exchange_rate ?? null,
        method: a.method,
        cashAccountId: a.pay_account_id,
        collector: a.collector ?? null,
        reference: a.reference ?? null,
        notes: a.notes ?? null,
        allocations,
        post: false,
        userId: user.id,
      });
      return done("سند قبض مسودة", r);
    },
  }),
  defineTool({
    name: "create_shipment",
    title: "شحنة",
    description:
      "New shipment (waybill) as draft, exactly like the shipment window. route_id from lookup kind=routes; vehicle_id OR carrier_id is required; vehicle_id fills its assigned driver when driver_id is empty; or an external carrier (carrier_id, carrier_cost, carrier_plate, carrier_driver_name). amount empty = price from the customer's active contract; price_components add extras (kind: extra_weight, extra_km, waiting, handling, other, discount). / شحنة جديدة مسودة، ثم «اعتمدها» بـ approve_document.",
    readOnly: false,
    input: z.object({
      date: isoDate,
      customer_id: id,
      route_id: id,
      shipper: text(200).min(1).describe("المرسل"),
      consignee: text(200).min(1).describe("المستلم"),
      vehicle_id: id.optional(),
      trailer_id: id.optional(),
      driver_id: id.optional(),
      carrier_id: id.optional(),
      carrier_cost: z.number().nonnegative().optional(),
      carrier_plate: text(40).optional(),
      carrier_driver_name: text(120).optional(),
      amount: z.number().nonnegative().optional().describe("السعر الأساسي قبل الضريبة؛ فارغ = من العقد"),
      price_components: z.array(z.object({ kind: z.enum(["extra_weight", "extra_km", "waiting", "handling", "other", "discount"]), label: text(120).optional(), quantity: z.number().positive().optional(), unit_price: z.number().nonnegative() })).max(20).optional(),
      tax_code_id: id.optional().describe("فارغ = تلقائي: الدولية نسبة صفر والداخلية 15%"),
      driver_commission: z.number().nonnegative().optional(),
      trip_custody: z.number().nonnegative().optional().describe("عهدة الرحلة للسائق، تُصرف عند الإرسال"),
      weight_tons: z.number().nonnegative().optional(),
      container_number: text(60).optional(),
      delivery_address: text(300).optional(),
      notes: text(500).optional(),
    }),
    run: async (a, { user }) => {
      needs(user, "waybills");
      // من لا يرى الأسعار في البرنامج لا يكتبها من المساعد أيضاً: السعر من العقد
      const prices = hasSpecial(user.perms, "view_prices");
      if (!prices && (a.amount != null || a.price_components?.length)) throw aiError("لا تملك صلاحية «رؤية الأسعار»: اترك السعر ومكوناته فارغة فتؤخذ من العقد", "permission_denied");
      const w = await createWaybill(db, {
        waybillDate: a.date,
        customerId: a.customer_id,
        routeId: a.route_id,
        shipper: a.shipper,
        consignee: a.consignee,
        vehicleId: a.vehicle_id ?? null,
        trailerId: a.trailer_id ?? null,
        driverId: a.driver_id ?? null,
        carrierId: a.carrier_id ?? null,
        carrierCost: a.carrier_cost ?? null,
        carrierPlate: a.carrier_plate ?? null,
        carrierDriverName: a.carrier_driver_name ?? null,
        amount: a.amount ?? null,
        priceComponents: (a.price_components ?? []).map((c) => ({ kind: c.kind, label: c.label ?? null, quantity: c.quantity ?? null, unitPrice: c.unit_price })),
        taxCodeId: a.tax_code_id ?? null,
        driverCommission: a.driver_commission ?? null,
        tripCustody: a.trip_custody ?? null,
        weightTons: a.weight_tons ?? null,
        containerNumber: a.container_number ?? null,
        deliveryAddress: a.delivery_address ?? null,
        notes: a.notes ?? null,
        userId: user.id,
      });
      // موانع الاعتماد وتنبيه المركبة المشغولة وقت الحفظ كما في النافذة (approvalHint)
      const hint = await approvalHint(db, w.id);
      return done(hint ? `شحنة مسودة. ${hint}` : "شحنة مسودة", w, { ...(prices ? { amount: Number(w.amount) } : {}), ...(hint ? { warnings: hint.split("\n") } : {}) });
    },
  }),
  defineTool({
    name: "create_sales_invoice",
    title: "فاتورة مبيعات مباشرة",
    description:
      "Draft direct sales invoice with free lines (for shipments use create_invoice_from_shipments). Each line: description, quantity, unit_price BEFORE VAT, optional discount_percent, account_id (revenue account; lookup kind=revenue_accounts), tax_code_id (lookup kind=tax_codes, sales), cost_center_id (required if the account needs a vehicle). due_date empty = 30 days. / فاتورة مباشرة مسودة.",
    readOnly: false,
    input: z.object({
      customer_id: id,
      invoice_date: isoDate,
      due_date: isoDate.optional(),
      currency: z.string().length(3).optional(),
      reference: text(60).optional(),
      notes: text(500).optional(),
      lines: z
        .array(z.object({ description: text(300).min(1), quantity: z.number().positive(), unit_price: z.number().nonnegative(), discount_percent: z.number().min(0).max(100).optional(), account_id: id, tax_code_id: id, cost_center_id: id.optional() }))
        .min(1)
        .max(100),
    }),
    run: async (a, { user }) => {
      needs(user, "sales_invoices");
      const lines = await Promise.all(
        a.lines.map(async (l) => {
          const tax = await requireTaxCode(db, l.tax_code_id, "sales");
          const rate = Number(tax.rate);
          const discount = l.discount_percent ?? 0;
          const amount = round2(l.quantity * l.unit_price * (1 - discount / 100));
          return { description: l.description, quantity: l.quantity, unitPrice: l.unit_price, discountPercent: discount, amount, vatAmount: lineVat(amount, rate), vatRate: rate, taxCodeId: tax.id, accountId: l.account_id, costCenterId: l.cost_center_id ?? null };
        }),
      );
      const due = a.due_date ?? new Date(Date.parse(a.invoice_date) + 30 * 86_400_000).toISOString().slice(0, 10);
      const inv = await createDirectInvoice(db, { customerId: a.customer_id, invoiceDate: a.invoice_date, dueDate: due, currencyCode: a.currency ?? "SAR", reference: a.reference ?? null, notes: a.notes ?? null, lines, userId: user.id });
      return done("مسودة فاتورة مباشرة", inv);
    },
  }),
  defineTool({
    name: "create_quotation",
    title: "عرض سعر",
    description: "Quotation to a customer (no ledger effect). Lines: optional route_id, description, quantity, unit_price; vat_rate empty = by shipping type (international 0, domestic 15). / عرض سعر.",
    readOnly: false,
    input: z.object({
      customer_id: id,
      date: isoDate,
      valid_until: isoDate,
      shipping_type: z.enum(["international", "domestic"]).optional(),
      currency: z.string().length(3).optional(),
      reference: text(60).optional(),
      notes: text(500).optional(),
      terms: text(2000).optional(),
      lines: z.array(z.object({ route_id: id.optional(), description: text(300).min(1), quantity: z.number().positive(), unit_price: z.number().nonnegative(), vat_rate: z.union([z.literal(15), z.literal(0)]).optional() })).min(1).max(100),
    }),
    run: async (a, { user }) => {
      needs(user, "sales_invoices");
      const q = await createQuotation(db, {
        date: a.date,
        validUntil: a.valid_until,
        customerId: a.customer_id,
        currencyCode: a.currency,
        shippingType: a.shipping_type,
        reference: a.reference ?? null,
        notes: a.notes ?? null,
        terms: a.terms ?? null,
        lines: a.lines.map((l) => ({ routeId: l.route_id ?? null, description: l.description, quantity: l.quantity, unitPrice: l.unit_price, vatRate: l.vat_rate ?? null })),
        userId: user.id,
      });
      return saved("عرض سعر", q);
    },
  }),
  defineTool({
    name: "create_customer_claim",
    title: "مطالبة مالية للعميل",
    description:
      "Customer financial claim (CLM, no ledger entry) by customer, no dates: open items = issued invoices not fully paid (remaining), draft invoices, approved shipments not in any invoice. item_numbers = document numbers (INV-…, WB-…) to claim; omit to claim every open item not already in an open claim and not rejected by the customer. replace_claim_id = a sent claim to replace by a new version. / مطالبة مالية بلا قيد ببنود العميل المفتوحة.",
    readOnly: false,
    input: z.object({ customer_id: id, claim_date: isoDate, item_numbers: z.array(z.string()).optional(), replace_claim_id: id.optional() }),
    run: async (a, { user }) => {
      needs(user, "sales_invoices");
      const open = await claimOpenItems(db, a.customer_id, { excludeClaimId: a.replace_claim_id ?? null });
      let keys: string[];
      if (a.item_numbers?.length) {
        const want = a.item_numbers.map((n) => n.trim());
        const missing = want.filter((n) => !open.items.some((i) => i.number === n));
        if (missing.length) throw new Error(`ليست بنوداً مفتوحة لهذا العميل: ${missing.join("، ")}. المتاح: ${open.items.map((i) => i.number).join("، ") || "لا شيء"}`);
        keys = open.items.filter((i) => want.includes(i.number)).map((i) => i.key);
      } else {
        keys = open.items.filter((i) => !i.inClaim && !i.rejected).map((i) => i.key);
      }
      if (!keys.length) throw new Error("لا بنود مفتوحة للمطالبة لهذا العميل");
      const c = await saveClaim(db, { customerId: a.customer_id, keys, claimDate: a.claim_date, userId: user.id, replaceId: a.replace_claim_id ?? null });
      return saved("مطالبة مالية", c);
    },
  }),
  defineTool({
    name: "create_maintenance_order",
    title: "أمر صيانة",
    description:
      "Draft maintenance order with its lines. provider internal (own workshop; parts from warehouse with product_id+warehouse_id, or bought) or external (supplier_id = workshop, optional supplier_invoice_no, or cash_account_id if paid cash). type: " +
      Object.keys(MAINTENANCE_TYPES).join(", ") +
      ". Lines: kind part|labor, description, quantity, unit_price BEFORE VAT (empty only for a warehouse part), vat_rate 15|0. / أمر صيانة مسودة ببنوده.",
    readOnly: false,
    input: z.object({
      vehicle_id: id,
      date: isoDate,
      type: z.enum(Object.keys(MAINTENANCE_TYPES) as [keyof typeof MAINTENANCE_TYPES, ...(keyof typeof MAINTENANCE_TYPES)[]]),
      provider: z.enum(["internal", "external"]),
      supplier_id: id.optional(),
      supplier_invoice_no: text(60).optional(),
      cash_account_id: id.optional(),
      odometer: z.number().int().nonnegative().optional(),
      notes: text(500).optional(),
      lines: z
        .array(z.object({ kind: z.enum(["part", "labor"]), description: text(300).min(1), quantity: z.number().positive().optional(), unit_price: z.number().nonnegative().optional(), vat_rate: z.union([z.literal(15), z.literal(0)]).optional(), product_id: id.optional(), warehouse_id: id.optional() }))
        .max(100)
        .optional(),
    }),
    run: async (a, { user }) => {
      needs(user, "maintenance");
      // الأمر وبنوده معاً أو لا شيء
      const o = await db.transaction(async (tx) => {
        const order = await createMaintenanceOrder(tx, {
          vehicleId: a.vehicle_id,
          orderDate: a.date,
          type: a.type,
          provider: a.provider,
          supplierId: a.supplier_id ?? null,
          supplierInvoiceNo: a.supplier_invoice_no ?? null,
          cashAccountId: a.cash_account_id ?? null,
          odometer: a.odometer ?? null,
          notes: a.notes ?? null,
          userId: user.id,
        });
        if (a.lines?.length)
          await addMaintenanceLines(
            tx,
            order.id,
            a.lines.map((l) => ({ kind: l.kind, description: l.description, quantity: l.quantity, unitPrice: l.unit_price ?? null, vatRate: l.vat_rate, productId: l.product_id ?? null, warehouseId: l.warehouse_id ?? null })),
          );
        return order;
      });
      return done("أمر صيانة مسودة", o);
    },
  }),
  defineTool({
    name: "create_breakdown_request",
    title: "بلاغ عطل",
    description: "Breakdown request for a vehicle (pending review, no ledger effect). / بلاغ عطل ينتظر المراجعة.",
    readOnly: false,
    input: z.object({ vehicle_id: id, driver_id: id.optional(), date: isoDate, description: text(1000).min(1), priority: z.enum(["low", "normal", "urgent"]).optional(), estimated_cost: z.number().nonnegative().optional() }),
    run: async (a, { user }) => {
      needs(user, "maintenance");
      const r = await createBreakdownRequest(db, { vehicleId: a.vehicle_id, driverId: a.driver_id ?? null, reportDate: a.date, description: a.description, priority: a.priority, estimatedCost: a.estimated_cost ?? null, userId: user.id });
      return saved("بلاغ عطل ينتظر المراجعة", r);
    },
  }),
  defineTool({
    name: "create_maintenance_plan",
    title: "خطة صيانة دورية",
    description: "Periodic maintenance plan for a vehicle: every interval_days and/or interval_km (whichever comes first). / خطة صيانة دورية.",
    readOnly: false,
    input: z.object({
      vehicle_id: id,
      type: z.enum(Object.keys(MAINTENANCE_TYPES) as [keyof typeof MAINTENANCE_TYPES, ...(keyof typeof MAINTENANCE_TYPES)[]]),
      title: text(120).min(1),
      interval_days: z.number().int().positive().optional(),
      interval_km: z.number().int().positive().optional(),
      last_done_date: isoDate.optional(),
      last_done_km: z.number().int().nonnegative().optional(),
    }),
    run: async (a, { user }) => {
      needs(user, "maintenance");
      const p = await savePlan(db, { vehicleId: a.vehicle_id, type: a.type, title: a.title, intervalDays: a.interval_days ?? null, intervalKm: a.interval_km ?? null, lastDoneDate: a.last_done_date ?? null, lastDoneKm: a.last_done_km ?? null });
      return saved("خطة صيانة", { id: p.id });
    },
  }),
  defineTool({
    name: "create_payroll_run",
    title: "مسير رواتب",
    description: "Draft payroll run for a month (YYYY-MM): salaries, commissions, deductions and advances computed like the payroll screen. / مسير رواتب مسودة.",
    readOnly: false,
    input: z.object({ month: z.string().regex(/^\d{4}-\d{2}$/, "الشهر بصيغة YYYY-MM"), notes: text(500).optional() }),
    run: async (a, { user }) => {
      needs(user, "payroll");
      const r = await createPayrollRun(db, { month: a.month, notes: a.notes ?? null, userId: user.id });
      return done("مسير رواتب مسودة", r);
    },
  }),
  defineTool({
    name: "create_evaluation",
    title: "تقييم شهري",
    description: "Monthly evaluation for one or more employees: score 0-10 per criterion (lookup kind=evaluation_criteria); warnings and violations are deducted automatically. / تقييم شهري.",
    readOnly: false,
    input: z.object({
      employee_ids: z.array(id).min(1).max(200),
      month: z.string().regex(/^\d{4}-\d{2}$/, "الشهر بصيغة YYYY-MM"),
      scores: z.array(z.object({ criterion_id: id, score: z.number().min(0).max(10) })).min(1).max(50),
      notes: text(500).optional(),
    }),
    run: async (a, { user }) => {
      needs(user, "evaluations");
      const scores = Object.fromEntries(a.scores.map((x) => [String(x.criterion_id), x.score]));
      // كل الموظفين أو لا أحد، كما في نافذة التقييم لعدة موظفين
      await db.transaction(async (tx) => {
        for (const employeeId of a.employee_ids) await saveEvaluation(tx, { employeeId, month: a.month, scores, notes: a.notes ?? null, userId: user.id });
      });
      return { ok: true, saved: "تقييم", employees: a.employee_ids.length, note: "يعتمده المستخدم من شاشة التقييم." };
    },
  }),
  defineTool({
    name: "record_attendance",
    title: "حضور يوم",
    description: "Attendance for one day: status present, absent, late (late_minutes) or leave for each employee. / تسجيل حضور يوم.",
    readOnly: false,
    input: z.object({
      date: isoDate,
      marks: z.array(z.object({ employee_id: id, status: z.enum(["present", "absent", "late", "leave"]), late_minutes: z.number().int().nonnegative().optional(), notes: text(200).optional() })).min(1).max(500),
    }),
    run: async (a, { user }) => {
      // الشاشة تحفظ الحضور بصلاحية «تعديل» الإجازات
      needs(user, "leaves", "update");
      await saveAttendance(db, a.date, a.marks.map((m) => ({ employeeId: m.employee_id, status: m.status, lateMinutes: m.late_minutes ?? null, notes: m.notes ?? null })), user.id);
      return { ok: true, saved: "حضور", date: a.date, employees: a.marks.length };
    },
  }),
  defineTool({
    name: "create_fuel_statement",
    title: "كشف بطاقة وقود",
    description: "Fuel-card statement with its lines; plates are matched to vehicles automatically. provider_id = fuel card provider (lookup kind=fuel_stations). / كشف وقود بسطوره.",
    readOnly: false,
    input: z.object({
      provider_id: id.optional(),
      period_from: isoDate,
      period_to: isoDate,
      closing_balance: z.number().optional(),
      notes: text(500).optional(),
      lines: z.array(z.object({ date: isoDate, plate: text(40).optional(), station: text(120).optional(), reference: text(60).optional(), liters: z.number().nonnegative().optional(), amount: money })).max(2000),
    }),
    run: async (a, { user }) => {
      needs(user, "fuel_cards");
      const st = await createStatement(db, {
        providerId: a.provider_id ?? null,
        periodFrom: a.period_from,
        periodTo: a.period_to,
        closingBalance: a.closing_balance ?? null,
        notes: a.notes ?? null,
        lines: a.lines.map((l) => ({ date: l.date, plate: l.plate ?? null, station: l.station ?? null, reference: l.reference ?? null, liters: l.liters ?? null, amount: l.amount })),
        userId: user.id,
      });
      return saved("كشف وقود", st, { note: "يطابق المستخدم السطور ويرحّلها من شاشة كشف الوقود." });
    },
  }),
  defineTool({
    name: "create_vehicle",
    title: "مركبة",
    description: "Add a vehicle (head or trailer) with its cost center. plate as written (letters and digits); asset_account_id under 1201 (lookup kind=accounts). / مركبة جديدة.",
    readOnly: false,
    input: z.object({
      plate: text(40).min(1),
      asset_kind: z.enum(["head", "trailer"]).optional(),
      asset_account_id: id,
      vehicle_type_id: id.optional().describe("فئة المركبة للتسعير"),
      chassis: text(60).optional(),
      make: text(60).optional(),
      model: text(60).optional(),
      year: z.number().int().min(1980).max(2100).optional(),
      color: text(40).optional(),
      ownership: z.enum(["owned", "leased"]).optional(),
      odometer: z.number().int().nonnegative().optional(),
    }),
    run: async (a, { user }) => {
      needs(user, "vehicles");
      const vid = await db.transaction((tx) =>
        insertVehicle(tx, {
          plate: a.plate,
          assetKind: a.asset_kind ?? "head",
          assetAccountId: a.asset_account_id,
          vehicleTypeId: a.vehicle_type_id ?? null,
          chassis: a.chassis ?? null,
          make: a.make ?? null,
          model: a.model ?? null,
          year: a.year ?? null,
          color: a.color ?? null,
          ownership: a.ownership ?? "owned",
          odometer: a.odometer ?? 0,
        }),
      );
      return saved("مركبة", { id: vid });
    },
  }),
  defineTool({
    name: "create_product",
    title: "صنف أو خدمة",
    description: "Inventory item: kind stock (warehouse quantity, account 1110) or service (expensed; account default 5107). / صنف مخزني أو خدمة.",
    readOnly: false,
    input: z.object({
      name: text(200).min(1),
      kind: z.enum(["stock", "service"]),
      code: text(40).optional(),
      name_en: text(200).optional(),
      category: text(80).optional(),
      unit: text(30).optional(),
      purchase_price: z.number().nonnegative().optional(),
      sale_price: z.number().nonnegative().optional(),
      reorder_level: z.number().nonnegative().optional(),
      account_id: id.optional(),
    }),
    run: async (a, { user }) => {
      needs(user, "inventory");
      const p = await createProduct(db, {
        nameAr: a.name,
        kind: a.kind,
        code: a.code ?? null,
        nameEn: a.name_en ?? null,
        category: a.category ?? null,
        unit: a.unit ?? null,
        purchasePrice: a.purchase_price,
        salePrice: a.sale_price,
        reorderLevel: a.reorder_level,
        accountId: a.account_id ?? null,
      });
      return saved("صنف", p);
    },
  }),
  defineTool({
    name: "create_warehouse",
    title: "مستودع",
    description: "New warehouse. / مستودع جديد.",
    readOnly: false,
    input: z.object({ name: text(120).min(1), code: text(30).optional(), location: text(200).optional() }),
    run: async (a, { user }) => {
      needs(user, "inventory");
      const w = await createWarehouse(db, { nameAr: a.name, code: a.code ?? null, location: a.location ?? null });
      return saved("مستودع", w);
    },
  }),
  defineTool({
    name: "create_cost_center",
    title: "مركز تكلفة يدوي",
    description: "Manual cost center for what is not a vehicle (admin, workshop, trailers…). A vehicle's center is created with the vehicle. / مركز تكلفة يدوي.",
    readOnly: false,
    input: z.object({ name: text(120).min(1), code: text(30).optional(), type: z.enum(["admin", "workshop", "other"]).optional() }),
    run: async (a, { user }) => {
      needs(user, "cost_centers");
      const c = await createCostCenter(db, { nameAr: a.name, code: a.code ?? null, type: a.type ?? null });
      return saved("مركز تكلفة", c);
    },
  }),
  defineTool({
    name: "create_bank_account",
    title: "بنك أو صندوق",
    description: "New bank account or cash box under the chart of accounts (no opening balance from here; enter it as a journal entry). / بنك أو صندوق جديد.",
    readOnly: false,
    input: z.object({ kind: z.enum(["bank", "cash"]), name: text(120).min(1), currency: z.string().length(3).optional(), bank_name: text(120).optional(), account_number: text(60).optional(), iban: text(40).optional(), swift: text(20).optional(), branch: text(120).optional() }),
    run: async (a, { user }) => {
      needs(user, "accounts");
      const b = await createCashAccount(db, {
        kind: a.kind,
        nameAr: a.name,
        currencyCode: a.currency ?? null,
        bankName: a.bank_name ?? null,
        accountNumber: a.account_number ?? null,
        iban: a.iban ?? null,
        swift: a.swift ?? null,
        branch: a.branch ?? null,
        userId: user.id,
      });
      return saved(a.kind === "bank" ? "بنك" : "صندوق", b);
    },
  }),
  defineTool({
    name: "create_contract",
    title: "عقد عميل",
    description:
      "Customer contract (saved as draft, activated from the app) with its pricing lines. method: " +
      Object.keys(PRICING_METHODS).join(", ") +
      " (route_fixed/specific_vehicle/car_transport need route_id; per_km_vehicle_type needs vehicle_type_id; specific_vehicle needs vehicle_id; per_quantity needs unit). / عقد مسودة ببنود تسعيره.",
    readOnly: false,
    input: z.object({
      customer_id: id,
      number: text(40).min(1),
      from_date: isoDate,
      to_date: isoDate,
      currency: z.enum(["SAR", "KWD"]).optional(),
      credit_limit: z.number().nonnegative().optional(),
      payment_terms_days: z.number().int().nonnegative().optional(),
      notes: text(500).optional(),
      rates: z
        .array(z.object({ method: z.enum(Object.keys(PRICING_METHODS) as [keyof typeof PRICING_METHODS, ...(keyof typeof PRICING_METHODS)[]]), price: money, route_id: id.optional(), vehicle_type_id: id.optional(), vehicle_id: id.optional(), unit: text(30).optional() }))
        .min(1)
        .max(200),
    }),
    run: async (a, { user }) => {
      needs(user, "contracts");
      const c = await db.transaction(async (tx) => {
        const row = await createContract(tx, { customerId: a.customer_id, number: a.number, fromDate: a.from_date, toDate: a.to_date, currencyCode: a.currency ?? "SAR", creditLimit: a.credit_limit ?? null, paymentTermsDays: a.payment_terms_days ?? 30, notes: a.notes ?? null });
        const str = (v: number | string | undefined) => (v == null ? undefined : String(v));
        for (const r of a.rates) await insertContractRate(tx, row.id, { method: r.method, price: str(r.price), routeId: str(r.route_id), vehicleTypeId: str(r.vehicle_type_id), vehicleId: str(r.vehicle_id), unit: r.unit });
        return row;
      });
      return saved("عقد مسودة", c, { note: "يُفعَّل من شاشة العقود." });
    },
  }),
  defineTool({
    name: "create_fixed_asset",
    title: "أصل ثابت",
    description:
      "Fixed asset (straight-line depreciation). life_years or depreciation_rate_pct. If offset_account_id is given the acquisition entry (Dr asset / Cr that account) is POSTED immediately like the screen: that needs the user's approve permission and confirmed=true. / أصل ثابت.",
    readOnly: false,
    input: z.object({
      name: text(200).min(1),
      asset_account_id: id,
      vehicle_id: id.optional(),
      cost_center_id: id.optional(),
      acquisition_date: isoDate,
      depreciation_start: isoDate.optional(),
      cost: money,
      salvage_value: z.number().nonnegative().optional(),
      life_years: z.number().positive().optional(),
      depreciation_rate_pct: z.number().positive().max(100).optional(),
      opening_depreciation: z.number().nonnegative().optional(),
      offset_account_id: id.optional(),
      notes: text(500).optional(),
      confirmed: confirmed.optional(),
    }),
    run: async (a, { user }) => {
      if (a.offset_account_id) needsPosting(user, "fixed_assets", a.confirmed);
      else needs(user, "fixed_assets");
      const asset = await createAsset(db, {
        nameAr: a.name,
        assetAccountId: a.asset_account_id,
        vehicleId: a.vehicle_id ?? null,
        costCenterId: a.cost_center_id ?? null,
        acquisitionDate: a.acquisition_date,
        depreciationStart: a.depreciation_start ?? null,
        cost: a.cost,
        salvageValue: a.salvage_value,
        usefulLifeMonths: lifeMonthsFrom({ years: a.life_years, ratePct: a.depreciation_rate_pct }),
        openingDepreciation: a.opening_depreciation,
        offsetAccountId: a.offset_account_id ?? null,
        notes: a.notes ?? null,
        userId: user.id,
      });
      return a.offset_account_id ? posted("أصل ثابت بقيد اقتنائه", asset) : saved("أصل ثابت (دون قيد اقتناء)", asset);
    },
  }),
  defineTool({
    name: "create_transfer",
    title: "تحويل بين الحسابات",
    description: "Transfer between banks/cash boxes/fuel cards. POSTED immediately like the screen: show it to the user, get an explicit yes, then send confirmed=true. received_amount only when currencies differ. / تحويل يُرحَّل فوراً.",
    readOnly: false,
    input: z.object({ date: isoDate, from_account_id: id, to_account_id: id, amount: money, received_amount: money.optional(), fee: z.number().nonnegative().optional(), reference: text(60).optional(), notes: text(500).optional(), confirmed }),
    run: async (a, { user }) => {
      needsPosting(user, "payments", a.confirmed);
      const t = await createTransfer(db, { date: a.date, fromAccountId: a.from_account_id, toAccountId: a.to_account_id, amount: a.amount, receivedAmount: a.received_amount ?? null, fee: a.fee, reference: a.reference ?? null, notes: a.notes ?? null, userId: user.id });
      return posted("تحويل", { id: t.id, number: t.entryNumber });
    },
  }),
  defineTool({
    name: "create_violation",
    title: "مخالفة مرورية",
    description: "Traffic violation: its liability is POSTED immediately like the screen (show it and get an explicit yes, then confirmed=true). charge_to driver (deducted from salary) or company. driver empty = the assigned driver on that date. / مخالفة تُرحَّل فوراً.",
    readOnly: false,
    input: z.object({ date: isoDate, vehicle_id: id, driver_id: id.optional(), violation_type: text(120).min(1), amount: money, charge_to: z.enum(["driver", "company"]), reference: text(60).optional(), location: text(200).optional(), notes: text(500).optional(), confirmed }),
    run: async (a, { user }) => {
      needsPosting(user, "violations", a.confirmed);
      const v = await createViolation(db, { violationDate: a.date, vehicleId: a.vehicle_id, driverId: a.driver_id ?? null, violationType: a.violation_type, amount: a.amount, chargeTo: a.charge_to, reference: a.reference ?? null, location: a.location ?? null, notes: a.notes ?? null, userId: user.id });
      return posted("مخالفة", v);
    },
  }),
  defineTool({
    name: "create_installment_plan",
    title: "جدول أقساط",
    description:
      "Repayment schedule on an existing creditor account 2xxx (the debt itself is already recorded). rows: due_date, principal, cost (financing cost). Financing cost of rows already due is POSTED now (7101) like the screen, so confirmed=true is required after the user agrees. / جدول أقساط.",
    readOnly: false,
    input: z.object({ name: text(120).min(1), account_id: id, party_id: id.optional(), vehicle_id: id.optional(), notes: text(500).optional(), rows: z.array(z.object({ due_date: isoDate, principal: z.number().nonnegative(), cost: z.number().nonnegative() })).min(1).max(600), confirmed }),
    run: async (a, { user }) => {
      needsPosting(user, "payments", a.confirmed);
      const p = await createInstallmentPlan(db, { name: a.name, accountId: a.account_id, partyId: a.party_id ?? null, vehicleId: a.vehicle_id ?? null, notes: a.notes ?? null, rows: a.rows.map((r) => ({ dueDate: r.due_date, principal: r.principal, cost: r.cost })), userId: user.id });
      return posted("جدول أقساط", { id: p.id });
    },
  }),
];
