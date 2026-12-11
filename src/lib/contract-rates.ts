import "server-only";
import type { Db, Tx } from "@/db";
import * as s from "@/db/schema";
import { cell } from "@/lib/sheet-server";
import { PRICING_METHODS } from "@/data/operations";

export type RateRow = Record<string, string | undefined>;

/** بند تسعير واحد: الخانات المطلوبة حسب الطريقة (من شيت البنود ونافذة العقد وموصل Claude وChatGPT). */
export async function insertContractRate(tx: Pick<Db | Tx, "insert">, contractId: number, r: RateRow) {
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
