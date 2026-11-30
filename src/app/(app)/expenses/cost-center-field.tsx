"use client";

import { useEffect, useRef, useState } from "react";
import { PanelField } from "@/components/panel-ui";
import { Select } from "@/components/ui";

/**
 * مركز التكلفة اليدوي: للمصروف الذي ليس على مركبة فقط. المركبة هي مركز تكلفتها تلقائياً،
 * فإذا اختيرت مركبة تختفي القائمة ويظهر أن المركز من المركبة. الفارغ دون مركبة = مصروف عام.
 */
export function CostCenterField({ centers, defaultValue }: { centers: { id: number; code: string; nameAr: string }[]; defaultValue: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hasVehicle, setHasVehicle] = useState(false);
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const read = () => setHasVehicle(!!(form.elements.namedItem("vehicleId") as HTMLInputElement | null)?.value);
    read();
    form.addEventListener("change", read);
    form.addEventListener("input", read);
    return () => {
      form.removeEventListener("change", read);
      form.removeEventListener("input", read);
    };
  }, []);
  return (
    <div ref={ref}>
      {hasVehicle ? (
        <PanelField label="مركز التكلفة" hint="المركبة هي مركز التكلفة، فلا حاجة لاختيار غيره">
          <div className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-600">من المركبة المختارة</div>
        </PanelField>
      ) : (
        <PanelField label="مركز التكلفة" hint="للمصروف الذي ليس على مركبة (الإدارة، الورشة، المقطورات). فارغ = مصروف عام لا يدخل ربحية أي مركبة">
          <Select name="costCenterId" defaultValue={defaultValue} className="w-full">
            <option value="">— مصروف عام —</option>
            {centers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nameAr} ({c.code})
              </option>
            ))}
          </Select>
        </PanelField>
      )}
    </div>
  );
}
