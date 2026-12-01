"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import { createContract, setContractStatus } from "@/lib/operations";
import { errorMessage } from "@/lib/errors";
import { cell, saveSheetRows, type SheetRow } from "@/lib/sheet-server";
import { PRICING_METHODS } from "@/data/operations";
import type { FormState } from "@/components/action-form";
import type { PanelResult } from "@/components/record-panel";
import { can } from "@/lib/permissions";

export async function saveContracts(rows: SheetRow[]) {
  await requirePermission("contracts", "create");
  const result = await saveSheetRows(rows, async (r) => {
    await createContract(db, {
      customerId: Number(cell.required(r.customerId, "العميل")),
      number: cell.required(r.number, "رقم العقد"),
      fromDate: cell.date(r.fromDate, "من تاريخ") ?? cell.required("", "من تاريخ"),
      toDate: cell.date(r.toDate, "إلى تاريخ") ?? cell.required("", "إلى تاريخ"),
      currencyCode: r.currency === "KWD" ? "KWD" : "SAR",
      creditLimit: cell.number(r.creditLimit, "الحد الائتماني"),
      paymentTermsDays: cell.number(r.paymentTermsDays, "أيام السداد") ?? 30,
    });
  });
  revalidatePath("/contracts");
  return result;
}

export async function saveRates(contractId: number, rows: SheetRow[]) {
  await requirePermission("contracts", "update");
  const [contract] = await db.select().from(s.contracts).where(eq(s.contracts.id, contractId));
  if (!contract) return { saved: 0, error: "العقد غير موجود" };
  const result = await saveSheetRows(rows, async (r) => {
    await insertRate(db, contractId, r);
  });
  revalidatePath(`/contracts/${contractId}`);
  return result;
}

type RateRow = Record<string, string | undefined>;

/** بند تسعير واحد: الخانات المطلوبة حسب الطريقة (من شيت البنود ومن نافذة العقد). */
async function insertRate(tx: Pick<typeof db, "insert">, contractId: number, r: RateRow) {
  const method = cell.required(r.method, "طريقة التسعير") as keyof typeof PRICING_METHODS;
  if (!(method in PRICING_METHODS)) throw new Error("طريقة التسعير غير معروفة");
  const price = cell.number(r.price, "السعر");
  if (!price) throw new Error("السعر إلزامي");
  const need = (v: string | undefined, label: string) => Number(cell.required(v, label));
  await tx.insert(s.contractRates).values({
    contractId,
    method,
    routeId: ["route_fixed", "specific_vehicle", "car_transport"].includes(method) ? need(r.routeId, "المسار") : r.routeId ? Number(r.routeId) : null,
    vehicleTypeId: method === "per_km_vehicle_type" ? need(r.vehicleTypeId, "فئة المركبة") : null,
    vehicleId: method === "specific_vehicle" ? need(r.vehicleId, "المركبة") : null,
    price: String(price),
    unit: method === "per_quantity" ? cell.required(r.unit, "الوحدة") : null,
  });
}

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const optNum = (v: string) => (v ? Number(v.replace(/[,\s]/g, "")) : null);

/** نافذة «+ عقد جديد»: العقد وبنوده معاً أو لا شيء، ثم التفعيل إن طُلب. */
export async function saveContractPanel(fd: FormData): Promise<PanelResult> {
  await requirePermission("contracts", "create");
  try {
    const rates = (JSON.parse(str(fd, "lines") || "[]") as RateRow[]).filter((r) => r.price || r.routeId || r.vehicleTypeId || r.vehicleId);
    if (!Number(str(fd, "customerId"))) throw new Error("اختر العميل");
    if (!rates.length) throw new Error("أضف بند تسعير واحداً على الأقل");
    const credit = optNum(str(fd, "creditLimit"));
    const days = optNum(str(fd, "paymentTermsDays"));
    if (credit != null && !(Number.isFinite(credit) && credit >= 0)) throw new Error("الحد الائتماني رقم موجب");
    if (days != null && !(Number.isInteger(days) && days >= 0)) throw new Error("أيام السداد رقم صحيح");
    const contract = await db.transaction(async (tx) => {
      const c = await createContract(tx, {
        customerId: Number(str(fd, "customerId")),
        number: str(fd, "number"),
        fromDate: str(fd, "fromDate"),
        toDate: str(fd, "toDate"),
        currencyCode: str(fd, "currency") === "KWD" ? "KWD" : "SAR",
        creditLimit: credit,
        paymentTermsDays: days ?? 30,
      });
      for (const [i, r] of rates.entries()) {
        try {
          await insertRate(tx, c.id, r);
        } catch (err) {
          throw new Error(`البند ${i + 1}: ${errorMessage(err)}`);
        }
      }
      return c;
    });
    revalidatePath("/contracts");
    let msg = `حُفظ العقد ${contract.number}`;
    if (str(fd, "activate") === "1") {
      const user = await requirePermission("contracts", "view");
      if (!can(user.perms, "contracts", "approve")) msg += "، ويبقى مسودة حتى يفعّله من له صلاحية الاعتماد";
      else {
        try {
          await setContractStatus(db, contract.id, "active");
          msg += " وأصبح سارياً";
        } catch (err) {
          msg += `، ولم يُفعَّل: ${errorMessage(err)}`;
        }
      }
    }
    return { ok: msg, id: contract.id, label: contract.number };
  } catch (err) {
    const m = errorMessage(err);
    return { error: /contracts_number|duplicate key/.test(m) ? `رقم العقد ${str(fd, "number")} مستخدم في عقد آخر` : m };
  }
}

export async function deleteRate(contractId: number, rateId: number) {
  await requirePermission("contracts", "update");
  await db.delete(s.contractRates).where(eq(s.contractRates.id, rateId));
  revalidatePath(`/contracts/${contractId}`);
}

export async function changeStatus(contractId: number, status: "active" | "suspended" | "draft"): Promise<FormState> {
  await requirePermission("contracts", "approve");
  try {
    await setContractStatus(db, contractId, status);
    revalidatePath(`/contracts/${contractId}`);
    return { ok: status === "active" ? "أصبح العقد سارياً" : "تم تغيير حالة العقد" };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}
