import { customerOptions, routeOptions, vehicleOptions, vehicleTypeOptions } from "@/lib/lookups";
import { todayRiyadh } from "@/lib/dates";
import { FormCombo } from "@/components/form-combo";
import { PanelField, PanelSection } from "@/components/panel-ui";
import { RecordPanel } from "@/components/record-panel";
import { Input } from "@/components/ui";
import { RateLines } from "./rate-lines";
import { saveContractPanel } from "./actions";

const nextYear = (iso: string) => `${Number(iso.slice(0, 4)) + 1}${iso.slice(4)}`;

/**
 * نافذة «+ عقد جديد» (ملاحظة العميل التجريبي 24): العقد وبنود تسعيره وتفعيله في نافذة واحدة بأقسام مرقمة
 * مثل الشحنة، بدل الإضافة الجماعية ثم البنود ثم التفعيل في صفحتين.
 */
export async function ContractPanel({ closeHref, customerId }: { closeHref: string; customerId?: string }) {
  const [customers, routes, types, vehicles] = await Promise.all([customerOptions(), routeOptions(), vehicleTypeOptions(), vehicleOptions("head")]);
  const today = todayRiyadh();
  return (
    <RecordPanel title="عقد جديد" subtitle="العقد وبنود تسعيره؛ الشحنة تأخذ سعرها من العقد الساري تلقائياً" closeHref={closeHref} action={saveContractPanel} creating>
      <PanelSection title="العقد">
        <PanelField label="العميل" required>
          <FormCombo name="customerId" options={customers} create="customer" required placeholder="ابحث عن العميل…" defaultValue={customerId && /^\d+$/.test(customerId) ? customerId : ""} />
        </PanelField>
        <PanelField label="رقم العقد" required hint="رقم العقد الورقي أو أي رقم تختاره؛ لا يتكرر">
          <Input name="number" required dir="ltr" className="w-full" />
        </PanelField>
        <PanelField label="من تاريخ" required>
          <Input name="fromDate" type="date" required defaultValue={today} />
        </PanelField>
        <PanelField label="إلى تاريخ" required>
          <Input name="toDate" type="date" required defaultValue={nextYear(today)} />
        </PanelField>
        <PanelField label="العملة">
          <select name="currency" defaultValue="SAR" className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
            <option value="SAR">ريال سعودي</option>
            <option value="KWD">دينار كويتي</option>
          </select>
        </PanelField>
        <PanelField label="الحد الائتماني" hint="اختياري؛ فارغ = بلا حد">
          <Input name="creditLimit" inputMode="decimal" dir="ltr" className="w-full" />
        </PanelField>
        <PanelField label="أيام السداد">
          <Input name="paymentTermsDays" inputMode="numeric" dir="ltr" defaultValue="30" className="w-full" />
        </PanelField>
      </PanelSection>

      <PanelSection title="بنود التسعير" hint="كل بند طريقة تسعير وسعرها. المسار لطريقة «مسار بسعر ثابت» و«مركبة محددة» و«نقل سيارة».">
        <RateLines routes={routes} types={types} vehicles={vehicles} />
      </PanelSection>

      <PanelSection title="التفعيل">
        <PanelField label="الحالة" hint="«ساري» يعني أن الشحنات الجديدة لهذا العميل تأخذ سعرها منه فوراً">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="activate" value="1" defaultChecked className="size-4 accent-brand-600" />
            فعّل العقد بعد الحفظ
          </label>
        </PanelField>
      </PanelSection>
    </RecordPanel>
  );
}
