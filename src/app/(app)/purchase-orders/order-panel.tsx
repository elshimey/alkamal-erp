import { db } from "@/db";
import { requestToOrderLines } from "@/lib/purchasing";
import { expenseAccountOptions, supplierOptions } from "@/lib/purchases";
import { productOptions, vehicleOptions } from "@/lib/lookups";
import { todayRiyadh } from "@/lib/dates";
import { FormCombo } from "@/components/form-combo";
import { LinesEditor } from "@/components/lines-editor";
import { PanelField, PanelSection } from "@/components/panel-ui";
import { RecordPanel } from "@/components/record-panel";
import { Input, Select } from "@/components/ui";
import { saveOrderPanel } from "../purchase-requests/actions";

/**
 * نافذة «+ أمر شراء» بالنمط الموحد (طلب أحمد 2026-11-30): المورد والتاريخ والتوريد، والبنود بطاقات بأسعارها وضريبتها.
 * من طلب شراء معتمد تأتي أصنافه وكمياته وأسعاره التقديرية جاهزة، والطلب يصبح «صدر له أمر شراء» عند الحفظ.
 */
export async function OrderPanel({ closeHref, requestId, requestNumber }: { closeHref: string; requestId?: number | null; requestNumber?: string | null }) {
  const [suppliers, accounts, products, vehicles, prefill] = await Promise.all([
    supplierOptions(db),
    expenseAccountOptions(db),
    productOptions(),
    vehicleOptions(),
    requestId ? requestToOrderLines(db, requestId) : Promise.resolve(null),
  ]);
  const initial = prefill?.map((l) => ({ productId: l.productId ? String(l.productId) : "", accountId: "", description: l.description, quantity: String(l.quantity), price: l.unitPrice ? String(l.unitPrice) : "", vatRate: "15" }));
  return (
    <RecordPanel
      title={requestNumber ? `أمر شراء من الطلب ${requestNumber}` : "أمر شراء جديد"}
      subtitle="يُحفظ مسودة، ثم يُعتمد ويُرسل للمورد، وعند وصول فاتورته تُدخل منه"
      closeHref={closeHref}
      action={saveOrderPanel}
      creating
    >
      <PanelSection title="المورد والتاريخ">
        {requestId && <input type="hidden" name="requestId" value={requestId} />}
        <PanelField label="المورد" required>
          <FormCombo name="supplierId" options={suppliers} create="supplier" required placeholder="ابحث عن المورد…" />
        </PanelField>
        <PanelField label="التاريخ" required>
          <Input name="date" type="date" required defaultValue={todayRiyadh()} className="w-full" />
        </PanelField>
        <PanelField label="التوريد قبل" hint="اختياري">
          <Input name="expectedDate" type="date" className="w-full" />
        </PanelField>
        {!requestId && (
          <PanelField label="للمركبة" hint="اختياري؛ تُحمّل عليها التكلفة في الفاتورة">
            <FormCombo name="vehicleId" options={vehicles} create="vehicle" placeholder="ابحث باللوحة…" />
          </PanelField>
        )}
        <PanelField label="العملة">
          <Select name="currencyCode" defaultValue="SAR" className="w-full">
            <option value="SAR">ريال سعودي SAR</option>
            <option value="KWD">دينار كويتي KWD</option>
          </Select>
        </PanelField>
      </PanelSection>

      <PanelSection title="البنود" hint="صنف من المخزون، أو حساب المصروف للخدمة">
        <LinesEditor
          layout="cards"
          minRows={1}
          initial={initial}
          addLabel="+ إضافة بند"
          totals={{ qty: "quantity", price: "price", vat: "vatRate" }}
          columns={[
            { key: "productId", label: "الصنف", type: "select", options: products, placeholder: "صنف من المخزون", create: "product", wide: true, defaultValue: "" },
            { key: "accountId", label: "أو حساب المصروف", type: "select", options: accounts, placeholder: "للخدمة دون صنف", create: "account", wide: true, defaultValue: "" },
            { key: "description", label: "الوصف", wide: true },
            { key: "quantity", label: "الكمية", type: "number", required: true, defaultValue: "1" },
            { key: "price", label: "سعر الوحدة", type: "number", required: true },
            { key: "vatRate", label: "الضريبة %", type: "number", defaultValue: "15" },
          ]}
        />
      </PanelSection>

      <PanelSection title="ملاحظات" optional>
        <PanelField label="ملاحظات للمورد">
          <Input name="notes" className="w-full" placeholder="شروط التوريد أو مكان التسليم" />
        </PanelField>
      </PanelSection>
    </RecordPanel>
  );
}
