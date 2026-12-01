import { eq } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { productOptions } from "@/lib/inventory";
import { vehicleOptions } from "@/lib/lookups";
import { expenseAccountOptions, supplierOptions } from "@/lib/purchases";
import { orderDoc } from "@/lib/purchasing";
import { purchaseInvoiceDoc } from "@/lib/purchases";
import { taxCodeOptions } from "@/lib/tax-codes";
import { todayRiyadh } from "@/lib/dates";
import { DocumentFileInput } from "@/components/document-file-input";
import { FormCombo } from "@/components/form-combo";
import { PanelField, PanelSection } from "@/components/panel-ui";
import { RecordPanel } from "@/components/record-panel";
import { Input, Select } from "@/components/ui";
import { savePurchaseAction } from "./actions";
import { PurchaseDates, PurchaseLines } from "./purchase-lines";

/**
 * نافذة فاتورة مورد واحدة على نمط فاتورة المبيعات (قرار أحمد 2026-11-22): المورد ورقم فاتورته والتواريخ من التقويم،
 * والبنود بطاقات. تحفظ بنفس createPurchaseInvoice الذي يستخدمه الشيت، فلا يختلف القيد بين الطريقتين.
 */
export async function PurchasePanel({ closeHref, canPost, fromOrder, editId }: { closeHref: string; canPost: boolean; fromOrder?: number | null; editId?: number | null }) {
  const [suppliers, accounts, vehicles, products, warehouses, taxes, order, draft] = await Promise.all([
    supplierOptions(db),
    expenseAccountOptions(db),
    vehicleOptions(),
    productOptions(db).then((r) =>
      r.map((p) => ({
        value: String(p.id),
        label: `${p.code} ${p.nameAr}${p.kind === "service" ? " (خدمة)" : ""}`,
        fill: { description: p.nameAr },
        // نوع الصنف وحسابه يتبعان الصنف: المخزني يأخذ المستودع والكمية وحساب المخزون وحده، والخدمة حساب مصروفها
        set: { accountId: p.kind === "service" ? String(p.accountId) : "", _kind: p.kind },
      })),
    ),
    db
      .select({ id: s.warehouses.id, nameAr: s.warehouses.nameAr })
      .from(s.warehouses)
      .where(eq(s.warehouses.isActive, true))
      .then((r) => r.map((w) => ({ value: String(w.id), label: w.nameAr }))),
    taxCodeOptions(db, "purchases"),
    fromOrder ? orderDoc(db, fromOrder) : Promise.resolve(null),
    editId ? purchaseInvoiceDoc(db, editId) : Promise.resolve(null),
  ]);
  // تعديل مسودة (ملاحظة العميل التجريبي، الجولة 5): النافذة نفسها معبأة بالمسودة وتُحفظ برقمها
  const ed = draft && draft.i.status === "draft" ? draft : null;
  // من أمر شراء معتمد: المورد والبنود والأسعار جاهزة، ويُدخل رقم فاتورة المورد وصورتها ويعدّل ما اختلف
  const po = order && order.o.status === "approved" ? order : null;
  const kinds = po || ed ? new Map((await db.select({ id: s.products.id, kind: s.products.kind, accountId: s.products.accountId }).from(s.products)).map((p) => [p.id, p])) : new Map();
  const baseTax = taxes.find((t) => t.rate === 15 && !t.reverse) ?? taxes[0];
  const taxFor = (rate: number) => (rate === 15 ? baseTax : taxes.find((t) => t.rate === rate && !t.reverse)) ?? baseTax;
  // السطر يحفظ مركز التكلفة؛ مركز المركبة يعود مركبتها في النافذة، والمركز اليدوي يبقى كما هو
  const byCc = ed ? new Map((await db.select({ id: s.vehicles.id, cc: s.vehicles.costCenterId }).from(s.vehicles)).filter((v) => v.cc).map((v) => [v.cc, v.id])) : new Map();
  const fromDraft = ed?.lines.map(({ l }) => {
    const p = l.productId ? kinds.get(l.productId) : undefined;
    const vehicle = l.costCenterId ? byCc.get(l.costCenterId) : undefined;
    return {
      productId: l.productId ? String(l.productId) : "",
      _kind: p?.kind ?? "",
      warehouseId: l.warehouseId ? String(l.warehouseId) : "",
      quantity: l.quantity ? String(Number(l.quantity)) : "",
      accountId: p?.kind === "stock" ? "" : String(l.accountId),
      vehicleId: vehicle ? String(vehicle) : "",
      costCenterId: !vehicle && l.costCenterId ? String(l.costCenterId) : "",
      description: l.description ?? "",
      amount: Number(l.amount).toFixed(2),
      vat: l.taxCodeId ? String(l.taxCodeId) : (taxes.find((t) => t.rate === 0 && !t.reverse)?.value ?? ""),
    };
  });
  const initial = fromDraft ?? po?.lines.map((l) => {
    const p = l.productId ? kinds.get(l.productId) : undefined;
    const stock = p?.kind === "stock";
    return {
      productId: l.productId ? String(l.productId) : "",
      _kind: p?.kind ?? "",
      warehouseId: stock ? (warehouses[0]?.value ?? "") : "",
      quantity: stock ? String(Number(l.quantity)) : "",
      accountId: stock ? "" : String(l.accountId ?? p?.accountId ?? ""),
      vehicleId: po.o.vehicleId ? String(po.o.vehicleId) : "",
      description: l.description ?? "",
      amount: (Math.round(Number(l.quantity) * Number(l.unitPrice) * 100) / 100).toFixed(2),
      vat: taxFor(Number(l.vatRate))?.value ?? "",
    };
  });
  return (
    <RecordPanel
      title={ed ? `تعديل فاتورة المورد ${ed.i.number}` : po ? `فاتورة المورد من أمر الشراء ${po.o.number}` : "فاتورة مورد جديدة"}
      subtitle={ed ? "مسودة: عدّل ما تريد ثم احفظ برقمها نفسه، أو احفظ ورحّل" : po ? "البنود من الأمر: أدخل رقم فاتورة المورد وصورتها، وعدّل ما اختلف ثم احفظ" : "تُحفظ مسودة، وتأخذ قيدها عند الترحيل"}
      closeHref={closeHref}
      action={savePurchaseAction}
      creating={!ed}
      altSubmit={canPost ? { label: "حفظ وترحيل", name: "postNow" } : undefined}
    >
      <PanelSection title="بيانات الفاتورة">
        {po && !ed && <input type="hidden" name="orderId" value={po.o.id} />}
        {ed && <input type="hidden" name="id" value={ed.i.id} />}
        <PanelField label="المورد" required>
          <FormCombo name="supplierId" options={suppliers} create="supplier" required placeholder="ابحث عن المورد…" keepOnReset defaultValue={ed ? String(ed.i.supplierId) : po ? String(po.o.supplierId) : ""} />
        </PanelField>
        <PanelField label="رقم فاتورة المورد" required>
          <Input name="supplierInvoiceNo" required dir="ltr" className="w-full" defaultValue={ed?.i.supplierInvoiceNo ?? ""} />
        </PanelField>
        <PurchaseDates today={ed?.i.invoiceDate ?? todayRiyadh()} initialDue={ed?.i.dueDate} />
        <PanelField label="العملة">
          <Select name="currency" defaultValue={ed?.i.currencyCode ?? po?.o.currencyCode ?? "SAR"} className="w-full">
            <option value="SAR">ريال سعودي SAR</option>
            <option value="KWD">دينار كويتي KWD</option>
          </Select>
        </PanelField>
      </PanelSection>

      <PanelSection title="البنود" hint="كل بند على حسابه ومركبته، وضريبة المدخلات تُسترد تلقائياً">
        <PurchaseLines initial={initial} products={products} warehouses={warehouses} accounts={accounts} vehicles={vehicles} taxes={taxes} />
      </PanelSection>

      <PanelSection title="ملاحظات وصورة الفاتورة" optional open={!!po || !!ed}>
        <PanelField label="ملاحظات">
          <Input name="notes" className="w-full" placeholder="ملاحظات داخلية" defaultValue={ed ? (ed.i.notes ?? "") : po ? `من أمر الشراء ${po.o.number}` : ""} />
        </PanelField>
        <PanelField label="صورة فاتورة المورد">
          <DocumentFileInput label="إرفاق صورة فاتورة المورد" />
        </PanelField>
      </PanelSection>
    </RecordPanel>
  );
}
