import { Field, Input } from "@/components/ui";
import type * as s from "@/db/schema";
import { CategoryField, KindAccountFields } from "./kind-account";
import { toAccountOptions } from "@/lib/lookups";

type Product = typeof s.products.$inferSelect;
type Opt = { id: number; code: string; nameAr: string };

/** حقول نموذج الصنف (الإضافة والتعديل). */
export async function ProductFields({ p, stockAccounts, serviceAccounts, categories }: { p?: Product; stockAccounts: Opt[]; serviceAccounts: Opt[]; categories: string[] }) {
  const [stockOpts, serviceOpts] = await Promise.all([toAccountOptions(stockAccounts), toAccountOptions(serviceAccounts)]);
  return (
    <>
      <KindAccountFields kind={p?.kind} accountId={p?.accountId} stockAccounts={stockOpts} serviceAccounts={serviceOpts} />
      <Field label="اسم الصنف">
        <Input name="nameAr" required defaultValue={p?.nameAr} placeholder="مثل: فلتر زيت مرسيدس" />
      </Field>
      <Field label="الرمز (SKU)" hint="فارغ = يُولّد تلقائياً">
        <Input name="code" defaultValue={p?.code} dir="ltr" />
      </Field>
      <CategoryField value={p?.category ?? ""} categories={categories} />
      <Field label="الوحدة">
        <Input name="unit" defaultValue={p?.unit ?? "حبة"} />
      </Field>
      <Field label="سعر الشراء">
        <Input name="purchasePrice" inputMode="decimal" defaultValue={p ? Number(p.purchasePrice) || "" : ""} placeholder="0.00" />
      </Field>
      <Field label="سعر البيع">
        <Input name="salePrice" inputMode="decimal" defaultValue={p ? Number(p.salePrice) || "" : ""} placeholder="0.00" />
      </Field>
      <Field label="حد إعادة الطلب" hint="تنبيه عند نزول الرصيد إليه">
        <Input name="reorderLevel" inputMode="decimal" defaultValue={p ? Number(p.reorderLevel) || "" : ""} placeholder="0" />
      </Field>
      <Field label="الباركود">
        <Input name="barcode" defaultValue={p?.barcode ?? ""} dir="ltr" />
      </Field>
      <Field label="ملاحظات">
        <Input name="notes" defaultValue={p?.notes ?? ""} />
      </Field>
    </>
  );
}
