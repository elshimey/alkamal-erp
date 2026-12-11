import { and, eq, or, sql } from "drizzle-orm";
import Link from "next/link";
import { db } from "@/db";
import * as s from "@/db/schema";
import { driverOptions, officeEmployeeOptions, payFromTree, toAccountOptions } from "@/lib/lookups";
import { payFromAccounts } from "@/lib/invoices";
import { supplierOptions } from "@/lib/purchases";
import { todayRiyadh } from "@/lib/dates";
import { fmt } from "@/lib/format";
import { PAYMENT_KINDS } from "@/data/purchases";
import { PAYMENT_METHODS } from "@/data/sales";
import { AccountField } from "@/components/account-field";
import { PayMethodFollows } from "@/components/pay-from-method";
import { FormCombo } from "@/components/form-combo";
import { PanelField, PanelSection } from "@/components/panel-ui";
import { RecordPanel } from "@/components/record-panel";
import { Input, Select } from "@/components/ui";
import { savePaymentPanel } from "./actions";

const radio = "flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50";

/**
 * نافذة سند صرف واحد (جديد أو تعديل، طلب أحمد 2026-11-24): لمن (مورد أو عهدة سائق)، المبلغ ومن أي حساب،
 * وعلى أي فاتورة مورد. المرحّل يُعاد ترحيله عند الحفظ. سند سداد القسط أو المصروف المستحق يُعدَّل
 * تاريخه وحسابه وطريقته ومرجعه فقط لأن مبلغه وجهته مربوطان بما سدده.
 */
export async function PaymentPanel({ closeHref, canPost, canCustody = true, payment, forInvoice, startKind }: { closeHref: string; canPost: boolean; canCustody?: boolean; payment?: typeof s.payments.$inferSelect | null; forInvoice?: number | null; startKind?: "custody" }) {
  const p = payment ?? null;
  const allocated = p ? await db.select({ invoiceId: s.paymentAllocations.invoiceId }).from(s.paymentAllocations).where(eq(s.paymentAllocations.paymentId, p.id)) : [];
  const currentInvoice = allocated.length === 1 ? allocated[0].invoiceId : null;
  const [suppliers, drivers, staff, cashes, tree, invoices] = await Promise.all([
    supplierOptions(db),
    driverOptions(),
    officeEmployeeOptions(),
    payFromAccounts(db),
    payFromTree(),
    db
      .select({ id: s.purchaseInvoices.id, number: s.purchaseInvoices.number, supplierId: s.purchaseInvoices.supplierId, supplier: s.parties.nameAr, total: s.purchaseInvoices.total, paid: s.purchaseInvoices.paidAmount, currency: s.purchaseInvoices.currencyCode })
      .from(s.purchaseInvoices)
      .innerJoin(s.parties, eq(s.parties.id, s.purchaseInvoices.supplierId))
      .where(
        and(
          eq(s.purchaseInvoices.status, "posted"),
          // فاتورة السند المعدَّل تظهر ولو سددها هو نفسه
          currentInvoice ? or(sql`${s.purchaseInvoices.paidAmount} < ${s.purchaseInvoices.total}`, eq(s.purchaseInvoices.id, currentInvoice)) : sql`${s.purchaseInvoices.paidAmount} < ${s.purchaseInvoices.total}`,
        ),
      )
      .orderBy(s.purchaseInvoices.dueDate),
  ]);
  const cashOpts = await toAccountOptions(cashes);
  const firstCash = cashes.find((a) => a.code.startsWith("1101")) ?? cashes[0];
  const locked = p?.kind === "expense" || p?.kind === "installment";
  const kind = p?.kind ?? (canCustody ? startKind : undefined) ?? "supplier";
  const val = (v: string | number | null | undefined) => (v == null ? "" : String(v));
  // «سدّدها» من فاتورة المورد: الجهة والمبلغ المتبقي والفاتورة جاهزة
  const inv = !p && forInvoice ? invoices.find((i) => i.id === forInvoice) : undefined;
  const invoiceDefault = currentInvoice ?? inv?.id ?? null;
  return (
    <RecordPanel
      key={p ? `edit-${p.id}` : "new"}
      title={p ? `تعديل سند الصرف ${p.number}` : "سند صرف جديد"}
      subtitle={
        p
          ? p.status === "posted"
            ? "مرحّل: «حفظ» يلغي قيده ويرحّل قيداً جديداً ويعيد تخصيصه على الفواتير"
            : "مسودة"
          : canPost
            ? "«حفظ» مسودة، و«حفظ وترحيل» يرحّل القيد فوراً"
            : "يُحفظ مسودة حتى يرحّله المحاسب"
      }
      closeHref={closeHref}
      action={savePaymentPanel.bind(null, p?.id ?? null)}
      creating={!p}
      altSubmit={!p && canPost ? { label: "حفظ وترحيل", name: "post" } : undefined}
    >
      <PanelSection title="لمن">
        {locked ? (
          <>
            <input type="hidden" name="kind" value={kind} />
            <p className="rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">
              {PAYMENT_KINDS[kind]}: المبلغ والجهة مربوطان بما سدده السند، فيُعدَّل التاريخ والحساب والطريقة والمرجع فقط.
            </p>
          </>
        ) : (
          <div className="group/kind flex flex-col gap-3">
            <span className="flex flex-wrap gap-2">
              <label className={radio}>
                <input id="pay-supplier" type="radio" name="kind" value="supplier" defaultChecked={kind === "supplier"} required className="accent-brand-600" />
                سداد لمورد أو ناقل
              </label>
              {(canCustody || kind === "custody") && (
              <label className={radio}>
                <input id="pay-custody" type="radio" name="kind" value="custody" defaultChecked={kind === "custody"} className="accent-brand-600" />
                صرف عهدة لسائق أو موظف
              </label>
              )}
            </span>
            {!canCustody && kind !== "custody" && <p className="text-xs text-gray-500">صرف العهدة يحتاج صلاحية «العُهد النقدية والعينية» أيضاً.</p>}
            <div className="group-has-[#pay-supplier:checked]/kind:block hidden">
              <PanelField label="المورد / الناقل / الورشة">
                <FormCombo name="partyId" defaultValue={val(p?.partyId ?? inv?.supplierId)} options={suppliers} create="supplier" placeholder="اكتب اسم الجهة…" />
              </PanelField>
            </div>
            <div className="group-has-[#pay-custody:checked]/kind:block hidden">
              <p className="mb-2 rounded-lg bg-sky-50 px-3 py-2 text-xs leading-5 text-sky-900">
                هنا وحده تُصرف العهدة النقدية: تسلّم السائق أو الموظف نقداً يبقى عليه حتى يقدّم إيصالاته (ليس مصروفاً). عهدة الرحلة تُصرف أيضاً بهذا السند من «أرسلها للسائق» في الشحنة أو الفاتورة. ما دُفع من العهدة لمصروف يُسجَّل في{" "}
                <Link href="/expenses?new=1" className="font-medium underline">
                  المصروفات
                </Link>
                ، لا هنا.
              </p>
              <PanelField label="السائق" hint="أو اختر الموظف تحته">
                <FormCombo name="driverId" defaultValue={val(p?.driverId)} options={drivers} create="driver" placeholder="اكتب اسم السائق…" />
              </PanelField>
              <PanelField label="أو موظف المكتب" hint="يُفتح له حساب عهدة تحت 1105 إن لم يكن له">
                <FormCombo name="employeeId" defaultValue={val(p?.employeeId)} options={staff} placeholder="اكتب اسم الموظف…" />
              </PanelField>
            </div>
          </div>
        )}
        <PanelField label="التاريخ" required>
          <Input type="date" name="date" defaultValue={p?.paymentDate ?? todayRiyadh()} required className="w-full" />
        </PanelField>
      </PanelSection>

      <PanelSection title="المبلغ والحساب">
        <PanelField label="المبلغ" required>
          <Input name="amount" type="number" min={0.01} step="0.01" required dir="ltr" defaultValue={val(p?.amount ?? (inv ? (Number(inv.total) - Number(inv.paid)).toFixed(2) : null))} readOnly={locked} className="w-full" />
        </PanelField>
        <PanelField label="العملة">
          {locked ? (
            <Input name="currency" value={p!.currencyCode} readOnly dir="ltr" className="w-full" />
          ) : (
            <Select name="currency" defaultValue={p?.currencyCode ?? inv?.currency ?? "SAR"} className="w-full">
              <option value="SAR">SAR</option>
              <option value="KWD">KWD</option>
            </Select>
          )}
        </PanelField>
        <PanelField label="يُسدد من" required hint="صندوق أو بنك، أو عهدة موظف سلّم منها (رصيدها بجانب اسمها)، أو «عرض كل الشجرة»">
          <AccountField name="cashAccountId" options={cashOpts} moreOptions={tree} defaultValue={p?.cashAccountId ?? firstCash?.id} scope="1101,1102,1105" required />
        </PanelField>
        <PanelField label="الطريقة" required>
          <Select name="method" defaultValue={p?.method ?? (firstCash?.code.startsWith("1102") ? "transfer" : "cash")} required className="w-full">
            {Object.entries(PAYMENT_METHODS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </PanelField>
        <PayMethodFollows account="cashAccountId" method="method" bankIds={cashes.filter((a) => a.code.startsWith("1102")).map((a) => a.id)} />
      </PanelSection>

      {!locked && (
        <PanelSection title="على أي فاتورة" optional open={!!invoiceDefault}>
          <PanelField label="فاتورة المورد" hint="فارغ = يُخصص على أقدم فواتير المورد استحقاقاً، والباقي رصيد للجهة">
            <Select name="invoiceId" defaultValue={val(invoiceDefault)} className="w-full">
              <option value="">الأقدم استحقاقاً</option>
              {invoices.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.number} · {i.supplier} · متبقي {fmt(Number(i.total) - Number(i.paid))}
                </option>
              ))}
            </Select>
          </PanelField>
        </PanelSection>
      )}

      <PanelSection title="المرجع" optional open={!p || !!p.reference || !!p.notes}>
        <PanelField label="المرجع / رقم الشيك">
          <Input name="reference" dir="ltr" defaultValue={p?.reference ?? ""} className="w-full" />
        </PanelField>
        <PanelField label="ملاحظات">
          <Input name="notes" defaultValue={p?.notes ?? ""} className="w-full" />
        </PanelField>
      </PanelSection>
    </RecordPanel>
  );
}
