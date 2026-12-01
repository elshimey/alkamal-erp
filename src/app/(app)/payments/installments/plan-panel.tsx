import { asc } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { toAccountOptions, vehicleOptions } from "@/lib/lookups";
import { creditorAccounts } from "@/lib/installments";
import { todayRiyadh } from "@/lib/dates";
import { FormCombo } from "@/components/form-combo";
import { PanelField, PanelSection } from "@/components/panel-ui";
import { RecordPanel } from "@/components/record-panel";
import { Input } from "@/components/ui";
import { savePlanAction } from "./actions";
import { ScheduleEditor } from "./schedule-editor";
import { CreditorFields } from "./creditor-fields";
import { PAYABLE_BY_ROLE } from "@/data/purchases";

/**
 * نافذة «جدول أقساط جديد» (ملاحظة التشغيل 16): حساب الدائن من الشجرة (قرض بنكي 2114/2201، أقساط سيارات،
 * دائن شخصي، مورد) والجهة والمركبة إن وُجدت، ثم الأقساط مولّدة أو ملصوقة من جدول البنك.
 */
export async function PlanPanel({ closeHref, paste }: { closeHref: string; paste: boolean }) {
  const [accounts, parties, vehicles, roles] = await Promise.all([
    creditorAccounts(db),
    db.select({ id: s.parties.id, nameAr: s.parties.nameAr, payableCode: s.parties.payableCode }).from(s.parties).orderBy(asc(s.parties.nameAr)),
    vehicleOptions(),
    db.select({ partyId: s.partyRoles.partyId, role: s.partyRoles.role }).from(s.partyRoles),
  ]);
  // حساب ذمة كل جهة حسب دورها، والافتراضي الذمم الدائنة التجارية 2101
  const idOf = (code: string) => accounts.find((a) => a.code === code)?.id;
  const suggested: Record<string, string> = {};
  // المختار في بطاقة الجهة أولاً (ملاحظة العميل التجريبي 6)
  for (const p of parties) {
    const id = p.payableCode ? idOf(p.payableCode) : undefined;
    if (id) suggested[p.id] = String(id);
  }
  for (const p of PAYABLE_BY_ROLE) {
    const id = idOf(p.code);
    if (!id) continue;
    for (const r of roles) if (r.role === p.role && !suggested[r.partyId]) suggested[r.partyId] = String(id);
  }
  return (
    <RecordPanel title="جدول أقساط جديد" subtitle="خطة سداد لدين مقيد في الشجرة؛ لا قيد عند الحفظ إلا تكلفة أقساط فات استحقاقها" closeHref={closeHref} action={savePlanAction} creating={false} savedHref="/payments/installments/{id}" wide>
      <PanelSection title="الدائن">
        <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900">
          الجدول خطة سداد فقط ولا يسجل الدين نفسه. إن لم يكن القرض مسجلاً بعد في الدفاتر، سجّل استلامه بقيد يومية (مدين البنك أو الأصل المشترى، دائن حساب القرض أو الدائن)، أو بفاتورة المورد إن كان شراءً
          بالتقسيط، وإلا ظهر «الفرق مع الدفتر» بالسالب. للقرض البنكي اختر حساب القروض (2114 قصير الأجل أو 2201 طويل الأجل) بدل الذمم الدائنة.
        </p>
        <PanelField label="اسم الجدول" required hint="اسم تعرفه به في القائمة، مثل: قرض البنك الأهلي، أقساط الشاحنة">
          <Input name="name" required className="w-full" />
        </PanelField>
        <CreditorFields
          parties={parties.map((p) => ({ value: String(p.id), label: p.nameAr }))}
          accounts={await toAccountOptions(accounts)}
          suggested={suggested}
          fallback={String(idOf("2101") ?? "")}
        />
        <PanelField label="المركبة" hint="اختيارية: إن كان الدين لشراء مركبة، تُحمَّل تكلفة التمويل على ربحيتها">
          <FormCombo name="vehicleId" options={vehicles} create="vehicle" />
        </PanelField>
        <PanelField label="ملاحظات">
          <Input name="notes" className="w-full" />
        </PanelField>
      </PanelSection>
      <PanelSection title="الأقساط">
        <ScheduleEditor paste={paste} today={todayRiyadh()} />
      </PanelSection>
    </RecordPanel>
  );
}
