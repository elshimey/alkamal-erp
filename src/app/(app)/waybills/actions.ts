"use server";

import { parseVatRate, vatOn } from "@/lib/vat-rate";
import { localPath } from "@/lib/safe-path";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { requirePermission, type CurrentUser } from "@/lib/auth";
import { can, hasSpecial, scopeFor, type Action } from "@/lib/permissions";
import { errorMessage } from "@/lib/errors";
import { setPhotoHidden } from "@/lib/attachments";
import { todayRiyadh } from "@/lib/dates";
import { cell, saveSheetRows, type SheetRow } from "@/lib/sheet-server";
import { createBulkWaybill, type BulkCharge } from "@/lib/waybill-bulk";
import {
  addFuel,
  approveWaybill,
  createWaybill,
  createWaybillTx,
  deleteWaybill,
  deleteWaybillItem,
  editWaybill,
  invoiceSelectedWaybills,
  approvalHint,
  invoiceWaybillsNow,
  patchWaybill,
  recordStage,
  setWaybillStatus,
  type WaybillInput,
  rejectWaybill,
  revertWaybill,
  saveTransportDoc,
  updateWaybill,
} from "@/lib/waybills";
import { EXPENSE_BILL_TO, EXPENSE_PAYERS, FUEL_SOURCES, TRIP_STAGES, WAYBILL_FLOW, WAYBILL_STATUS, type WaybillFlowStatus } from "@/data/waybills";
import { parseTransport } from "@/lib/transport-draft";
import type { PanelResult } from "@/components/record-panel";
import { removeWaybillsFromDrafts } from "@/lib/invoices";
import { addCustomerCharges, addWaybillCharge, parseChargeRows, readIds, removeWaybillCharge } from "@/lib/customer-charges";
import { billTripExpensesToCustomer } from "@/lib/purchases";
import { convertTripRequestTx, linkTripRequest, rejectTripRequest } from "@/lib/driver-trip-requests";
import { splitCustom } from "@/data/custom-lists";
import type { PriceComponentInput } from "@/lib/waybills";
import { bulkTrips, sendTrip, unsendTrip } from "@/lib/trip-dispatch";
import { autoSubmit } from "@/lib/zatca/service";
import type { FormState } from "@/components/action-form";
import type { DocSheetResult, SheetChange } from "@/components/doc-sheet";

/** صلاحية على شحنة محددة؛ صاحب النطاق «الخاص» (السائق) لا يصل إلا لشحناته. */
async function guard(action: Action, waybillId?: number): Promise<CurrentUser> {
  const user = await requirePermission("waybills", action);
  if (waybillId != null && scopeFor(user.perms, "waybills", action) === "own") {
    const [row] = await db
      .select({ userId: s.drivers.userId })
      .from(s.waybills)
      .innerJoin(s.drivers, eq(s.drivers.id, s.waybills.driverId))
      .where(eq(s.waybills.id, waybillId));
    if (row?.userId !== user.id) redirect("/?denied=1");
  }
  return user;
}

const refresh = (id?: number) => {
  revalidatePath("/waybills");
  if (id) revalidatePath(`/waybills/${id}`);
};

const optId = (v: string | undefined) => (v && v.trim() ? Number(v) : null);

/** مكونات السعر من خلايا الشيت (حتى ثلاثة). */
function sheetComponents(r: SheetRow) {
  return [1, 2, 3].flatMap((n) => {
    const kind = cell.text(r[`comp${n}`]);
    if (!kind) return [];
    const unitPrice = cell.number(r[`comp${n}Price`], `سعر المكون ${n}`);
    if (!unitPrice) throw new Error(`سعر المكون ${n} إلزامي`);
    const { base, classId } = splitCustom(kind);
    return [{ kind: base!, classId, quantity: cell.number(r[`comp${n}Qty`], `كمية المكون ${n}`) ?? 1, unitPrice }];
  });
}

/** مصاريف على العميل من خلايا الشيت: «دفعه» قيمة a:حساب أو b:مخلص. */
function sheetCharges(r: SheetRow): BulkCharge[] {
  return [1, 2, 3].flatMap((n): BulkCharge[] => {
    const type = cell.text(r[`charge${n}`]);
    const amount = cell.number(r[`charge${n}Amount`], `مبلغ المصروف ${n}`);
    const from = cell.text(r[`charge${n}From`]);
    if (!type && !amount && !from) return [];
    if (!type) throw new Error(`اختر نوع المصروف على العميل ${n}`);
    if (!amount) throw new Error(`مبلغ المصروف ${n} إلزامي`);
    const m = from?.match(/^([ab]):(\d+)$/);
    if (!m) throw new Error(`اختر من دفع المصروف ${n}: حساب الشركة أو المخلص`);
    return [m[1] === "b" ? { chargeTypeId: Number(type), amount, payer: "customs_broker", partyId: Number(m[2]) } : { chargeTypeId: Number(type), amount, payer: "cash", cashAccountId: Number(m[2]) }];
  });
}

export async function saveWaybills(rows: SheetRow[]) {
  const user = await guard("create");
  const prices = hasSpecial(user.perms, "view_prices");
  const hints: string[] = [];
  const result = await saveSheetRows(rows, async (r) => {
    const w = await createBulkWaybill(db, {
      // التاريخ الفارغ = اليوم، كما يظهر في الخلية
      waybillDate: cell.date(r.date, "التاريخ") ?? todayRiyadh(),
      customerId: Number(cell.required(r.customerId, "العميل")),
      routeId: Number(cell.required(r.routeId, "المسار")),
      shipper: cell.required(r.shipper, "المرسل"),
      consignee: cell.required(r.consignee, "المستلم"),
      vehicleId: optId(r.vehicleId),
      trailerId: optId(r.trailerId),
      driverId: optId(r.driverId),
      carrierId: optId(r.carrierId),
      carrierCost: cell.number(r.carrierCost, "تكلفة الناقل"),
      carrierPlate: cell.text(r.carrierPlate),
      // من لا يرى الأسعار لا يُدخلها؛ تؤخذ من العقد
      amount: prices ? cell.number(r.amount, "المبلغ") : null,
      driverCommission: cell.number(r.commission, "العمولة"),
      tripCustody: cell.number(r.tripCustody, "عهدة الرحلة"),
      carrierDriverName: cell.text(r.carrierDriver),
      deliveryAddress: cell.text(r.deliveryAddress),
      priceComponents: prices ? sheetComponents(r) : undefined,
      taxCodeId: optId(r.taxCodeId),
      weightTons: cell.number(r.weight, "الوزن"),
      containerNumber: cell.text(r.container),
      deliveryNoteNumber: cell.text(r.deliveryNote),
      customsDeclaration: cell.text(r.customs),
      charges: sheetCharges(r),
      notes: cell.text(r.notes),
      userId: user.id,
    });
    const hint = await approvalHint(db, w.id);
    if (hint) hints.push(hint);
  });
  refresh();
  return hints.length ? { ...result, notice: hints.join("\n") } : result;
}

const formNumber = (fd: FormData, key: string) => {
  const v = String(fd.get(key) ?? "").trim();
  if (!v) return null;
  const n = Number(v.replace(/,/g, ""));
  if (!Number.isFinite(n) || n < 0) throw new Error("رقم غير صالح");
  return n;
};

export async function saveWaybillDetails(id: number, _: FormState, fd: FormData): Promise<FormState> {
  const user = await guard("update", id);
  try {
    await updateWaybill(db, id, {
      amount: hasSpecial(user.perms, "view_prices") && fd.has("amount") ? (formNumber(fd, "amount") ?? 0) : undefined,
      driverCommission: fd.has("driverCommission") ? (formNumber(fd, "driverCommission") ?? 0) : undefined,
      carrierCost: fd.has("carrierCost") ? (formNumber(fd, "carrierCost") ?? 0) : undefined,
      trailerId: fd.has("trailerId") ? optId(String(fd.get("trailerId"))) : undefined,
      odometerStart: formNumber(fd, "odometerStart"),
      odometerEnd: formNumber(fd, "odometerEnd"),
      deliveryNoteNumber: String(fd.get("deliveryNoteNumber") ?? ""),
      customsDeclaration: String(fd.get("customsDeclaration") ?? ""),
      notes: String(fd.get("notes") ?? ""),
    });
    refresh(id);
    return { ok: "تم حفظ التعديلات" };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function addStage(id: number, _: FormState, fd: FormData): Promise<FormState> {
  const user = await guard("update", id);
  const stage = String(fd.get("stage")) as keyof typeof TRIP_STAGES;
  if (!(stage in TRIP_STAGES)) return { error: "اختر المرحلة" };
  try {
    await recordStage(db, id, stage, { odometer: formNumber(fd, "odometer"), note: String(fd.get("note") ?? ""), userId: user.id });
    refresh(id);
    return { ok: `تم تسجيل مرحلة «${TRIP_STAGES[stage]}»` };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function approveOne(id: number, _: FormState, fd: FormData): Promise<FormState> {
  const user = await guard("approve", id);
  try {
    const { entry } = await approveWaybill(db, id, {
      userId: user.id,
      canOverride: hasSpecial(user.perms, "override_controls"),
      overrideReason: String(fd.get("overrideReason") ?? ""),
      odometerEnd: formNumber(fd, "odometerEnd"),
    });
    refresh(id);
    return { ok: entry ? `اعتُمدت الشحنة ورُحّل القيد ${entry.number}` : "اعتُمدت الشحنة (بلا تكاليف تُقيد)" };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function rejectOne(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await guard("approve", id);
  try {
    await rejectWaybill(db, id, String(fd.get("reason") ?? ""));
    refresh(id);
    return { ok: "رُفضت الشحنة وأُعيدت مع السبب" };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function revertOne(id: number): Promise<FormState> {
  await guard("revert", id);
  try {
    await revertWaybill(db, id);
    refresh(id);
    return { ok: "أُرجعت الشحنة وأُلغي قيدها" };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function deleteOne(id: number, _: FormState, fd: FormData): Promise<FormState> {
  const user = await guard("delete", id);
  try {
    await deleteWaybill(db, id, { reason: String(fd.get("reason") ?? ""), userId: user.id, canRevert: can(user.perms, "waybills", "revert") });
  } catch (err) {
    return { error: errorMessage(err) };
  }
  refresh();
  redirect("/waybills");
}

const pick = <T extends Record<string, string>>(map: T, v: string | undefined, label: string) => {
  const key = cell.required(v, label);
  if (!(key in map)) throw new Error(`${label} غير معروف`);
  return key as keyof T & string;
};

export async function saveFuel(id: number, rows: SheetRow[]) {
  await guard("update", id);
  const result = await saveSheetRows(rows, async (r) => {
    const amount = cell.number(r.amount, "المبلغ");
    if (!amount) throw new Error("المبلغ إلزامي");
    await addFuel(db, id, {
      source: pick(FUEL_SOURCES, r.source, "المصدر"),
      partyId: optId(r.partyId),
      liters: cell.number(r.liters, "اللترات"),
      amount,
      vatAmount: vatOn(amount, parseVatRate(r.vat)),
      currencyCode: r.currency === "KWD" ? "KWD" : "SAR",
      exchangeRate: cell.number(r.rate, "سعر الصرف"),
      odometer: cell.number(r.odometer, "العداد"),
      invoiceNumber: cell.text(r.invoice),
    });
  });
  refresh(id);
  return result;
}

export async function saveExpenses(id: number, rows: SheetRow[]) {
  const user = await guard("update", id);
  const result = await saveSheetRows(rows, async (r) => {
    const amount = cell.number(r.amount, "المبلغ");
    if (!amount) throw new Error("المبلغ إلزامي");
    await addWaybillCharge(db, id, {
      chargeTypeId: Number(cell.required(r.chargeTypeId, "النوع")),
      amount,
      currencyCode: r.currency === "KWD" ? "KWD" : "SAR",
      exchangeRate: cell.number(r.rate, "سعر الصرف"),
      billTo: r.billTo ? pick(EXPENSE_BILL_TO, r.billTo, "على من") : undefined,
      payer: r.payer ? pick(EXPENSE_PAYERS, r.payer, "الدافع") : undefined,
      partyId: optId(r.partyId),
      cashAccountId: optId(r.cashAccountId),
      note: cell.text(r.note),
      // فارغ = افتراضي النوع (الديزل 15%)
      vatRate: r.vat ? parseVatRate(r.vat) : null,
    }, user.id);
  });
  refresh(id);
  revalidatePath("/invoices");
  return result;
}

export async function removeItem(id: number, kind: "fuel" | "expense", itemId: number) {
  if (kind === "expense") {
    await guard("update", id);
    await removeWaybillCharge(db, id, itemId);
    revalidatePath("/invoices");
  } else {
    await guard("update", id);
    await deleteWaybillItem(db, id, kind, itemId);
  }
  refresh(id);
}

/** إخفاء صورة رحلة عن العميل (مستند الشحنة والفاتورة ورابطهما) أو إظهارها. لا يمس القيود، فيُسمح به في أي حالة. */
export async function togglePhotoHidden(id: number, photoId: number, hidden: boolean) {
  await guard("update", id);
  await setPhotoHidden(db, id, photoId, hidden);
  refresh(id);
  revalidatePath("/invoices");
}

/** حفظ ورقة الشحنات: الشحنات غير المعتمدة فقط، وكل خلية تمر على قواعد تعديل الشحنة نفسها. */
export async function saveWaybillSheet(payload: string): Promise<DocSheetResult> {
  const changes = JSON.parse(payload) as SheetChange[];
  const errors: Record<number, string> = {};
  let saved = 0;
  for (const { id, values: v } of changes) {
    try {
      const user = await guard("update", id);
      const n = (key: string, label: string) => (v[key] === undefined ? undefined : (cell.number(v[key].replace(/[,\s]/g, ""), label) ?? null));
      const ref = (key: string) => (v[key] === undefined ? undefined : optId(v[key]));
      const patch: Partial<Omit<WaybillInput, "userId">> = {
        waybillDate: v.date !== undefined ? (cell.date(v.date, "التاريخ") ?? undefined) : undefined,
        customerId: v.customerId !== undefined ? Number(cell.required(v.customerId, "العميل")) : undefined,
        routeId: v.routeId !== undefined ? Number(cell.required(v.routeId, "المسار")) : undefined,
        vehicleId: ref("vehicleId"),
        driverId: ref("driverId"),
        shipper: v.shipper,
        consignee: v.consignee,
        amount: hasSpecial(user.perms, "view_prices") && v.amount !== undefined ? n("amount", "المبلغ") : undefined,
        driverCommission: n("commission", "العمولة"),
        carrierCost: n("carrierCost", "تكلفة الناقل"),
        weightTons: n("weight", "الوزن"),
        containerNumber: v.container,
        notes: v.notes,
      };
      const core = ["waybillDate", "customerId", "routeId", "vehicleId", "driverId"].some((k) => patch[k as keyof typeof patch] !== undefined);
      if (core) await patchWaybill(db, id, Object.fromEntries(Object.entries(patch).filter(([, x]) => x !== undefined)));
      else
        await updateWaybill(db, id, {
          amount: patch.amount === undefined ? undefined : (patch.amount ?? 0),
          driverCommission: patch.driverCommission === undefined ? undefined : (patch.driverCommission ?? 0),
          carrierCost: patch.carrierCost === undefined ? undefined : (patch.carrierCost ?? 0),
          shipper: patch.shipper,
          consignee: patch.consignee,
          weightTons: patch.weightTons,
          containerNumber: patch.containerNumber,
          notes: patch.notes,
        });
      if (v.deliveryNote !== undefined) await updateWaybill(db, id, { deliveryNoteNumber: v.deliveryNote });
      saved++;
    } catch (err) {
      errors[id] = errorMessage(err);
    }
  }
  revalidatePath("/waybills");
  return { ok: saved ? `حُفظت تعديلات ${saved} شحنة` : undefined, errors };
}

// ───────────── نافذة الإنشاء والتعديل وقائمة العمليات ─────────────

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const numOrNull = (fd: FormData, k: string, label: string) => {
  const v = str(fd, k).replace(/[,\s]/g, "");
  if (!v) return null;
  const x = Number(v);
  if (!Number.isFinite(x) || x < 0) throw new Error(`${label}: رقم غير صالح`);
  return x;
};

/** مكونات السعر من النموذج (JSON): النوع «الأساسي~رقم»، والكمية، وسعر الوحدة. */
function readComponents(raw: string): PriceComponentInput[] {
  let rows: { kind?: string; label?: string; quantity?: string; unitPrice?: string }[] = [];
  try {
    rows = JSON.parse(raw || "[]");
  } catch {
    throw new Error("مكونات السعر غير صالحة");
  }
  return rows
    .filter((r) => r.kind || r.unitPrice)
    .map((r, i) => {
      const { base, classId } = splitCustom(r.kind);
      return {
        kind: base ?? "",
        classId,
        label: r.label ?? null,
        quantity: cell.number(r.quantity, `مكون السعر ${i + 1}: الكمية`) ?? 1,
        unitPrice: cell.number(r.unitPrice, `مكون السعر ${i + 1}: السعر`) ?? 0,
      };
    });
}

function readWaybillForm(fd: FormData, prices: boolean) {
  const carrier = str(fd, "execution") === "carrier";
  return {
    waybillDate: cell.date(str(fd, "date"), "التاريخ") ?? todayRiyadh(),
    customerId: Number(cell.required(str(fd, "customerId"), "العميل")),
    routeId: Number(cell.required(str(fd, "routeId"), "المسار")),
    shipper: str(fd, "shipper"),
    consignee: str(fd, "consignee"),
    vehicleId: carrier ? null : optId(str(fd, "vehicleId")),
    trailerId: carrier ? null : optId(str(fd, "trailerId")),
    driverId: carrier ? null : optId(str(fd, "driverId")),
    carrierId: carrier ? optId(str(fd, "carrierId")) : null,
    carrierCost: carrier ? numOrNull(fd, "carrierCost", "تكلفة الناقل") : null,
    carrierPlate: carrier ? str(fd, "carrierPlate") : null,
    carrierDriverName: carrier ? str(fd, "carrierDriverName") : null,
    // من لا يرى الأسعار لا يُدخلها؛ الفارغ يُحسب من العقد
    amount: prices ? numOrNull(fd, "amount", "المبلغ") : undefined,
    priceComponents: prices && fd.has("components") ? readComponents(str(fd, "components")) : undefined,
    taxCodeId: fd.has("taxCodeId") ? optId(str(fd, "taxCodeId")) : undefined,
    driverCommission: carrier ? null : numOrNull(fd, "commission", "العمولة"),
    tripCustody: carrier ? 0 : (numOrNull(fd, "tripCustody", "عهدة الرحلة") ?? 0),
    weightTons: numOrNull(fd, "weight", "الوزن"),
    containerNumber: str(fd, "container"),
    deliveryNoteNumber: str(fd, "deliveryNote"),
    customsDeclaration: str(fd, "customs"),
    notes: str(fd, "notes"),
  };
}

/** حفظ نافذة الشحنة: إنشاء جديدة أو تعديل كامل قبل الاعتماد. */
export async function saveWaybillPanel(id: number | null, fd: FormData): Promise<PanelResult> {
  const user = await guard(id ? "update" : "create", id ?? undefined);
  const prices = hasSpecial(user.perms, "view_prices");
  try {
    const transport = parseTransport(str(fd, "transport"));
    const input = { ...readWaybillForm(fd, prices), deliveryAddress: transport?.deliveryAddress ?? null };
    // مصاريف على العميل من النافذة: تُفحص قبل أي حفظ، وتُحفظ كلها أو لا شيء
    const charges = prices ? parseChargeRows(str(fd, "charges"), id ?? -1) : [];
    let row;
    if (id) {
      const [cur] = await db.select({ amount: s.waybills.amount }).from(s.waybills).where(eq(s.waybills.id, id));
      // من لا يرى الأسعار يبقى سعر الشحنة كما هو
      row = await editWaybill(db, id, { ...input, amount: prices ? input.amount : Number(cur?.amount ?? 0) });
      if (transport) row = await saveTransportDoc(db, id, transport);
      const billIds = readIds(str(fd, "billExpenses"));
      if (charges.length || billIds.length) {
        // إيصالات الرحلة المعلَّمة ومصاريفها الجديدة معاً: كلها أو لا شيء
        await db.transaction(async (tx) => {
          await billTripExpensesToCustomer(tx, billIds, [id], user.id);
          await addCustomerCharges(tx, charges, user.id);
        });
        revalidatePath("/invoices");
        revalidatePath("/expenses");
      }
    } else {
      // الشحنة ووثيقة نقلها معاً: خطأ في البضاعة لا يترك شحنة ناقصة
      // ومن رحلة بدأها السائق: التحويل في نفس المعاملة، فلا تبقى شحنة دون طلبها أو طلب دون شحنته
      const requestId = optId(str(fd, "driverRequestId"));
      row = await db.transaction(async (tx) => {
        const created = await createWaybillTx(tx, { ...input, amount: input.amount ?? null, userId: user.id });
        if (input.deliveryNoteNumber || input.customsDeclaration)
          await tx.update(s.waybills).set({ deliveryNoteNumber: input.deliveryNoteNumber || null, customsDeclaration: input.customsDeclaration || null }).where(eq(s.waybills.id, created.id));
        if (requestId) await convertTripRequestTx(tx, requestId, created.id, user.id);
        if (charges.length) await addCustomerCharges(tx, charges.map((c) => ({ ...c, waybillId: created.id })), user.id);
        return transport ? saveTransportDoc(tx, created.id, transport) : created;
      });
      if (requestId) {
        revalidatePath("/waybills/driver-requests");
        // «حفظ واعتماد وإصدار فاتورة فوراً»: الاعتماد (قيد التكلفة) ثم فاتورة الشحنة وحدها (قيد الإيراد)
        if (str(fd, "finishNow") === "1") {
          const done = await approveOne(row.id, undefined, new FormData());
          const issued = done?.ok ? await issueWaybills([row.id], todayRiyadh()) : done;
          refresh(row.id);
          const msg = `حُوّلت الرحلة إلى الشحنة ${row.number}`;
          return { ok: issued?.error ? `${msg}، ولم تكتمل الفوترة:\n${issued.error}` : `${msg}. ${issued?.ok ?? ""}`, id: row.id, label: row.number };
        }
      }
    }
    refresh(row.id);
    const hint = await approvalHint(db, row.id);
    return { ok: [id ? `حُفظت الشحنة ${row.number}` : `أُنشئت الشحنة ${row.number}`, hint].filter(Boolean).join("\n"), id: row.id, label: row.number };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

/** حفظ بيانات وثيقة النقل وحدها (لأي شحنة غير مرفوضة، حتى المعتمدة والمفوترة). */
export async function saveTransportPanel(id: number, fd: FormData): Promise<PanelResult> {
  await guard("update", id);
  try {
    const transport = parseTransport(str(fd, "transport"));
    if (!transport) throw new Error("لا توجد بيانات للحفظ");
    const row = await saveTransportDoc(db, id, transport);
    refresh(id);
    return { ok: `حُفظت وثيقة النقل للشحنة ${row.number}`, id: row.id, label: row.number };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

/** إرسال الشحنة لتطبيق السائق مع صرف عهدة رحلتها. */
export async function sendToDriverAction(id: number, fd?: FormData): Promise<FormState> {
  const user = await guard("update", id);
  try {
    const defer = fd?.get("deferCustody") === "1";
    const r = await sendTrip(db, id, { cashAccountId: fd ? optId(str(fd, "cashAccountId")) : null, deferCustody: defer, userId: user.id });
    refresh(id);
    revalidatePath("/invoices");
    revalidatePath("/payments/review");
    const custody = r.custody > 0 ? `، وصُرفت له عهدة الرحلة ${r.custody.toLocaleString("en")} بالسند ${r.paymentNumber}` : defer ? "، وعهدتها في «سندات صرف تحت المراجعة» حتى تُصرف" : "";
    return { ok: `أُرسلت الشحنة ${r.number} إلى ${r.driver ?? "السائق"}${custody}` };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

/** إلغاء الإرسال: تُسحب من تطبيق السائق وتُعكس عهدتها. */
export async function unsendFromDriverAction(id: number): Promise<FormState> {
  const user = await guard("update", id);
  try {
    const r = await unsendTrip(db, id, user.id);
    refresh(id);
    revalidatePath("/invoices");
    return { ok: `أُلغي إرسال ${r.number}؛ سُحبت من تطبيق السائق وعُكست عهدتها، ويمكن تعديلها الآن` };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

const isFlow = (v: string): v is WaybillFlowStatus => (WAYBILL_FLOW as readonly string[]).includes(v);

/** نقل شحنة واحدة لحالة (من قائمة العمليات). */
export async function waybillToStatus(id: number, target: WaybillFlowStatus, fd?: FormData): Promise<FormState> {
  const user = await guard(target === "approved" ? "approve" : "update", id);
  try {
    await setWaybillStatus(db, id, target, {
      userId: user.id,
      canOverride: hasSpecial(user.perms, "override_controls"),
      overrideReason: fd ? str(fd, "overrideReason") : undefined,
      odometerEnd: fd && target === "approved" ? formNumber(fd, "odometerEnd") : undefined,
    });
  } catch (err) {
    return { error: errorMessage(err) };
  }
  refresh(id);
  return { ok: `أصبحت الشحنة «${WAYBILL_STATUS[target].label}»` };
}

export async function rejectWaybillAction(id: number, fd: FormData): Promise<FormState> {
  return rejectOne(id, {}, fd);
}

export async function removeWaybillAction(id: number, back: string, fd: FormData): Promise<FormState> {
  const user = await guard("delete", id);
  try {
    await deleteWaybill(db, id, { reason: str(fd, "reason"), userId: user.id, canRevert: can(user.perms, "waybills", "revert") });
  } catch (err) {
    return { error: errorMessage(err) };
  }
  refresh();
  redirect(localPath(back, "/waybills"));
}

/** نسخ الشحنة: شحنة جديدة مسودة بتاريخ اليوم وبنفس العميل والمسار والتنفيذ، والسعر من العقد. */
export async function copyWaybill(id: number, back: string): Promise<FormState> {
  const user = await guard("create");
  let newId: number;
  try {
    const [w] = await db.select().from(s.waybills).where(eq(s.waybills.id, id));
    if (!w) throw new Error("الشحنة غير موجودة");
    const row = await createWaybill(db, {
      waybillDate: todayRiyadh(),
      customerId: w.customerId,
      routeId: w.routeId,
      shipper: w.shipper,
      consignee: w.consignee,
      deliveryAddress: w.deliveryAddress,
      vehicleId: w.vehicleId,
      trailerId: w.trailerId,
      driverId: null,
      carrierId: w.carrierId,
      carrierCost: w.carrierCost != null ? Number(w.carrierCost) : null,
      carrierPlate: w.carrierPlate,
      carrierDriverName: w.carrierDriverName,
      amount: w.priceNote && /يدوي/.test(w.priceNote) ? Number(w.amount) : null,
      weightTons: w.weightTons != null ? Number(w.weightTons) : null,
      notes: w.notes,
      userId: user.id,
    });
    newId = row.id;
  } catch (err) {
    return { error: errorMessage(err) };
  }
  refresh();
  const to = localPath(back, "/waybills");
  redirect(`${to}${to.includes("?") ? "&" : "?"}edit=${newId}`);
}

const idsOf = (fd: FormData) => [...new Set(fd.getAll("ids").map(Number).filter((x) => Number.isInteger(x) && x > 0))];

/** دمج شحنة واحدة أو المحدد: فاتورة مسودة لكل عميل. */
export async function invoiceWaybills(ids: number[], invoiceDate: string) {
  const user = await requirePermission("sales_invoices", "create");
  const res = await invoiceSelectedWaybills(db, ids, { invoiceDate, userId: user.id });
  revalidatePath("/waybills");
  revalidatePath("/invoices");
  return res;
}

/** فوترة: إصدار فاتورة الشحنات وترحيل قيدها (والإرسال للهيئة إن كان الربط مفعّلاً). */
async function issueWaybills(ids: number[], invoiceDate: string): Promise<FormState> {
  const user = await requirePermission("sales_invoices", "approve");
  try {
    const res = await invoiceWaybillsNow(db, ids, { invoiceDate, userId: user.id });
    const notes: string[] = [];
    for (const inv of res.issued) {
      const zatca = await autoSubmit(db, { invoiceId: inv.id }, user.id);
      if (zatca && !zatca.startsWith("واعتمد")) notes.push(`${inv.number} ${zatca}`);
    }
    revalidatePath("/waybills");
    revalidatePath("/invoices");
    revalidatePath("/");
    const msg = res.issued.length ? `صدرت ${res.issued.length === 1 ? "الفاتورة" : `${res.issued.length} فواتير`} ورُحّل القيد: ${res.issued.map((i) => i.number).join("، ")}${notes.length ? `\nملاحظة: ${notes.join("\n")}` : ""}` : "";
    if (!res.issued.length) return { error: res.skipped.join("\n") || "لم تصدر فاتورة" };
    return res.skipped.length ? { ok: msg, error: `ولم يُنفذ:\n${res.skipped.join("\n")}` } : { ok: msg };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

/** فك الدمج: إخراج الشحنات من مسوداتها فتعود «بانتظار الفوترة». */
async function unmergeWaybills(ids: number[]): Promise<FormState> {
  await requirePermission("sales_invoices", "update");
  const res = await removeWaybillsFromDrafts(db, ids);
  revalidatePath("/waybills");
  revalidatePath("/invoices");
  const msg = res.done.length ? `فُك دمج ${res.done.length} شحنة وعادت «بانتظار الفوترة»` : "";
  if (!res.done.length) return { error: res.skipped.join("\n") || "لا توجد شحنات مدمجة في المحدد" };
  return res.skipped.length ? { ok: msg, error: `ولم يُنفذ:\n${res.skipped.join("\n")}` } : { ok: msg };
}

export async function issueOne(id: number, fd: FormData): Promise<FormState> {
  return issueWaybills([id], cell.date(str(fd, "invoiceDate"), "تاريخ الفاتورة") ?? todayRiyadh());
}

export async function unmergeOne(id: number): Promise<FormState> {
  return unmergeWaybills([id]);
}

export async function invoiceOne(id: number, fd: FormData): Promise<FormState> {
  let invoiceId: number | undefined;
  try {
    const res = await invoiceWaybills([id], cell.date(str(fd, "invoiceDate"), "تاريخ الفاتورة") ?? todayRiyadh());
    if (!res.created.length) return { error: res.skipped.join("\n") || "لم تُنشأ فاتورة" };
    invoiceId = res.created[0].id;
  } catch (err) {
    return { error: errorMessage(err) };
  }
  redirect(`/invoices?open=${invoiceId}`);
}

/** العمليات على الشحنات المحددة: تغيير الحالة، أو الدمج في مسودة، أو الفوترة، أو فك الدمج. */
export async function bulkWaybillOps(_: FormState, fd: FormData): Promise<FormState> {
  const op = str(fd, "op");
  const ids = idsOf(fd).slice(0, 500);
  if (!ids.length) return { error: "حدد شحنة واحدة على الأقل من الجدول" };
  if (op === "invoice") return issueWaybills(ids, cell.date(str(fd, "invoiceDate"), "تاريخ الفاتورة") ?? todayRiyadh());
  if (op === "unmerge") return unmergeWaybills(ids);
  if (op === "merge") {
    try {
      const res = await invoiceWaybills(ids, cell.date(str(fd, "invoiceDate"), "تاريخ الفاتورة") ?? todayRiyadh());
      const made = res.created.map((c) => `${c.number} (${c.count} شحنة)`).join("، ");
      const msg = made ? `دُمجت في ${res.created.length === 1 ? "الفاتورة المسودة" : "الفواتير المسودة"}: ${made}` : "";
      if (!res.created.length) return { error: res.skipped.join("\n") || "لم تُنشأ فاتورة" };
      return res.skipped.length ? { ok: msg, error: `ولم تُدمج:\n${res.skipped.join("\n")}` } : { ok: `${msg}. الخطوة التالية: «فوترة المحدد» أو اعتمادها من الفواتير` };
    } catch (err) {
      return { error: errorMessage(err) };
    }
  }
  if (op === "send_driver" || op === "unsend_driver") {
    const user = await guard("update");
    for (const id of ids) await guard("update", id);
    const res = await bulkTrips(db, ids, op === "send_driver" ? "send" : "unsend", { cashAccountId: optId(str(fd, "cashAccountId")), deferCustody: fd.get("deferCustody") === "1", userId: user.id });
    refresh();
    revalidatePath("/invoices");
    revalidatePath("/payments/review");
    const what = op === "send_driver" ? `أُرسلت ${res.done.length} شحنة للسائقين؛ تظهر في تطبيقاتهم` : `أُلغي إرسال ${res.done.length} شحنة وسُحبت من تطبيق السائق`;
    if (!res.done.length) return { error: res.skipped.join("\n") };
    return res.skipped.length ? { ok: what, error: `ولم يُنفذ على ${res.skipped.length}:\n${res.skipped.join("\n")}` } : { ok: what };
  }
  if (!isFlow(op)) return { error: "اختر العملية" };
  const user = await guard(op === "approved" ? "approve" : "update");
  const canOverride = hasSpecial(user.perms, "override_controls");
  const reason = str(fd, "overrideReason");
  let ok = 0;
  const failed: string[] = [];
  for (const id of ids) {
    try {
      await guard(op === "approved" ? "approve" : "update", id);
      await setWaybillStatus(db, id, op, { userId: user.id, canOverride, overrideReason: reason });
      ok++;
    } catch (err) {
      failed.push(errorMessage(err));
    }
  }
  refresh();
  const what = `أصبحت «${WAYBILL_STATUS[op].label}» ${ok} شحنة`;
  if (!ok) return { error: failed.join("\n") };
  return failed.length ? { ok: what, error: `ولم يُنفذ على ${failed.length}:\n${failed.join("\n")}` } : { ok: what };
}

// ───────────── رحلات بدأها السائقون ─────────────

/** ربط رحلة بدأها السائق بشحنة موجودة له (أنشأها المكتب للرحلة نفسها). */
export async function linkRequestAction(requestId: number, _: FormState, fd: FormData): Promise<FormState> {
  const user = await guard("create");
  try {
    const waybillId = Number(cell.required(str(fd, "waybillId"), "الشحنة"));
    const w = await linkTripRequest(db, requestId, waybillId, user.id);
    refresh(waybillId);
    revalidatePath("/waybills/driver-requests");
    return { ok: `رُبطت الرحلة بالشحنة ${w.number}، وانتقلت إليها المراحل والصور` };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function rejectRequestAction(requestId: number, _: FormState, fd: FormData): Promise<FormState> {
  const user = await guard("create");
  try {
    await rejectTripRequest(db, requestId, str(fd, "reason"), user.id);
    revalidatePath("/waybills/driver-requests");
    return { ok: "رُفض الطلب ووصل السبب للسائق" };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}
