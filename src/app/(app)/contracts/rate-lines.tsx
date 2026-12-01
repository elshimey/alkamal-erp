"use client";

import { LinesEditor } from "@/components/lines-editor";
import { PRICING_METHODS } from "@/data/operations";

type Opt = { value: string; label: string };
const ROUTE_METHODS = ["route_fixed", "specific_vehicle", "car_transport"];

/** بنود تسعير العقد داخل نافذة العقد: الخانة تظهر حسب طريقة التسعير. */
export function RateLines({ routes, types, vehicles }: { routes: Opt[]; types: Opt[]; vehicles: Opt[] }) {
  return (
    <LinesEditor
      layout="cards"
      minRows={1}
      addLabel="+ إضافة بند تسعير"
      columns={[
        { key: "method", label: "طريقة التسعير", type: "select", required: true, options: Object.entries(PRICING_METHODS).map(([value, label]) => ({ value, label })), defaultValue: "route_fixed", wide: true },
        { key: "routeId", label: "المسار", type: "select", options: routes, create: "route", wide: true, when: (r) => ROUTE_METHODS.includes(r.method) || r.method === "per_quantity" },
        { key: "vehicleTypeId", label: "فئة المركبة (للتسعير)", type: "select", options: types, when: (r) => r.method === "per_km_vehicle_type" },
        { key: "vehicleId", label: "المركبة", type: "select", options: vehicles, create: "vehicle", when: (r) => r.method === "specific_vehicle" },
        { key: "unit", label: "الوحدة", placeholder: "طن، كرتون…", when: (r) => r.method === "per_quantity" },
        { key: "price", label: "السعر", type: "number", required: true },
      ]}
    />
  );
}
