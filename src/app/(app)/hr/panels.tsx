import Link from "next/link";
import { MonthInput } from "@/components/date-input";
import { db } from "@/db";
import { listCriteria, listLeaveTypes } from "@/lib/hr";
import { employeeOptions } from "@/lib/lookups";
import { todayRiyadh } from "@/lib/dates";
import { ATTENDANCE_STATUS, CUSTODY_KIND, HR_ACTION_KIND } from "@/data/hr";
import { MultiCheck } from "@/components/multi-check";
import { PanelField, PanelSection } from "@/components/panel-ui";
import { RecordPanel } from "@/components/record-panel";
import { AddMenu } from "@/components/add-menu";
import { Input, Select } from "@/components/ui";
import { saveAttendancePanel, saveCustodyPanel, saveEvaluationPanel, saveHrActionPanel, saveLeavePanel } from "./actions";
import { saveAdvancePanel } from "../payroll/actions";

/*
 * نوافذ الإضافة في الموارد البشرية والرواتب (طلب أحمد 2026-11-30) بالنمط الموحد (الفهرس الجانبي):
 * أول قسم «الموظفون» يُختار فيه موظف أو عدة موظفين، فيُسجَّل المستند نفسه لكل منهم في عملية واحدة.
 */

type Opt = { value: string; label: string };

function Employees({ options, hint }: { options: Opt[]; hint?: string }) {
  return (
    <PanelSection title="الموظفون" hint={hint ?? "موظف أو أكثر؛ يُسجَّل المستند نفسه لكل منهم"}>
      <PanelField label="الموظفون" required hint="ابحث وحدد، أو «تحديد الكل»">
        <MultiCheck name="employeeIds" options={options} allLabel="اختر الموظفين…" noun="موظف" />
      </PanelField>
    </PanelSection>
  );
}

const num = (name: string, extra: { min?: number; max?: number; step?: string; placeholder?: string; required?: boolean } = {}) => (
  <Input name={name} type="number" min={extra.min ?? 0} max={extra.max} step={extra.step ?? "0.01"} placeholder={extra.placeholder} required={extra.required} dir="ltr" className="w-full" />
);

export async function LeavePanel({ closeHref }: { closeHref: string }) {
  const [employees, types] = await Promise.all([employeeOptions(), listLeaveTypes(db, true)]);
  return (
    <RecordPanel title="طلب إجازة" subtitle="يُحفظ بانتظار الاعتماد؛ والإجازة بدون راتب تُخصم في المسير وحدها" closeHref={closeHref} action={saveLeavePanel} creating>
      <Employees options={employees} />
      <PanelSection title="الإجازة">
        <PanelField label="النوع" required hint="الأنواع وأرصدتها من إعدادات الموارد البشرية">
          <Select name="typeId" required className="w-full" defaultValue="">
            <option value="" disabled>
              اختر النوع
            </option>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.nameAr}
                {t.paid ? "" : " (بدون راتب)"}
              </option>
            ))}
          </Select>
        </PanelField>
        <PanelField label="من" required>
          <Input name="fromDate" type="date" required defaultValue={todayRiyadh()} className="w-full" />
        </PanelField>
        <PanelField label="إلى" required hint="شامل اليومين">
          <Input name="toDate" type="date" required defaultValue={todayRiyadh()} className="w-full" />
        </PanelField>
        <PanelField label="السبب">
          <Input name="reason" className="w-full" />
        </PanelField>
      </PanelSection>
    </RecordPanel>
  );
}

export async function HrActionPanel({ closeHref, kind }: { closeHref: string; kind?: string }) {
  const employees = await employeeOptions();
  return (
    <RecordPanel title="إنذار أو جزاء أو حافز" subtitle="يُحفظ مسودة، وبعد اعتماده يخصم المسير الجزاء ويضيف الحافز، ويخصم التقييم نقاط الإنذار" closeHref={closeHref} action={saveHrActionPanel} creating>
      <Employees options={employees} />
      <PanelSection title="المستند">
        <PanelField label="النوع" required>
          <Select name="kind" required defaultValue={kind && kind in HR_ACTION_KIND ? kind : ""} className="w-full">
            <option value="" disabled>
              اختر النوع
            </option>
            {Object.entries(HR_ACTION_KIND).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </Select>
        </PanelField>
        <PanelField label="التاريخ" required hint="يدخل مسير شهره">
          <Input name="actionDate" type="date" required defaultValue={todayRiyadh()} className="w-full" />
        </PanelField>
        <PanelField label="المبلغ" hint="للجزاء والحافز؛ فارغ = المبلغ الافتراضي من الإعدادات">
          {num("amount")}
        </PanelField>
        <PanelField label="النقاط" hint="للإنذار؛ تُخصم من درجة التقييم الشهرية">
          {num("points", { step: "1" })}
        </PanelField>
        <PanelField label="السبب" required>
          <Input name="reason" required className="w-full" />
        </PanelField>
      </PanelSection>
    </RecordPanel>
  );
}

export async function CustodyPanel({ closeHref }: { closeHref: string }) {
  const employees = await employeeOptions();
  return (
    <RecordPanel title="عهدة جديدة" subtitle="العينية سجل رقابي بقيمتها دون قيد. العهدة النقدية تُصرف من «سندات الصرف»، وهنا الافتتاحية فقط" closeHref={closeHref} action={saveCustodyPanel} creating>
      <Employees options={employees} />
      <PanelSection title="العهدة">
        <PanelField label="النوع" required hint="النقدية هنا للعهدة الافتتاحية فقط؛ الجديدة تُصرف بسند صرف «صرف عهدة»">
          <Select name="kind" required defaultValue="in_kind" className="w-full">
            {Object.entries(CUSTODY_KIND).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </PanelField>
        <PanelField label="التاريخ" required>
          <Input name="docDate" type="date" required defaultValue={todayRiyadh()} className="w-full" />
        </PanelField>
        <PanelField label="الوصف" required hint="عهدة نقدية للمصاريف، جوال، عدة، بطاقة وقود…">
          <Input name="description" required className="w-full" />
        </PanelField>
        <PanelField label="المبلغ أو القيمة" hint="العينية: قيمة تقديرية؛ النقدية الافتتاحية: رصيدها قبل البرنامج">
          {num("amount")}
        </PanelField>
        <PanelField label="الكمية" hint="للعينية">
          {num("quantity", { step: "1" })}
        </PanelField>
        <PanelField label="الرقم التسلسلي" hint="للعينية (رقم الجهاز أو البطاقة)">
          <Input name="serialNo" dir="ltr" className="w-full" />
        </PanelField>
      </PanelSection>
      <PanelSection title="إضافات" optional>
        <PanelField label="عهدة افتتاحية" hint="قائمة قبل البرنامج: تُسجل مسلّمة دون قيد لأن رصيدها في القيد الافتتاحي">
          <input type="checkbox" name="isOpening" className="size-4 accent-brand-600" />
        </PanelField>
        <PanelField label="ملاحظات">
          <Input name="notes" className="w-full" />
        </PanelField>
      </PanelSection>
    </RecordPanel>
  );
}

export function AttendancePanel({ closeHref, day, staff }: { closeHref: string; day: string; staff: Opt[] }) {
  return (
    <RecordPanel title="تسجيل حضور" subtitle="حالة واحدة لعدة موظفين في يوم واحد، مثل تسجيل غياب أو تأخير مجموعة" closeHref={closeHref} action={saveAttendancePanel} creating>
      <Employees options={staff} hint="الإداريون فقط؛ حضور السائق رحلاته" />
      <PanelSection title="الحضور">
        <PanelField label="اليوم" required>
          <Input name="day" type="date" required defaultValue={day} className="w-full" />
        </PanelField>
        <PanelField label="الحالة" required hint="الغائب يُخصم يومه في المسير">
          <Select name="status" required defaultValue="" className="w-full">
            <option value="" disabled>
              اختر الحالة
            </option>
            {Object.entries(ATTENDANCE_STATUS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </Select>
        </PanelField>
        <PanelField label="دقائق التأخير" hint="للمتأخر فقط">
          {num("lateMinutes", { step: "1" })}
        </PanelField>
        <PanelField label="ملاحظة">
          <Input name="notes" className="w-full" />
        </PanelField>
      </PanelSection>
    </RecordPanel>
  );
}

export async function EvaluationPanel({ closeHref, month }: { closeHref: string; month: string }) {
  const [employees, criteria] = await Promise.all([employeeOptions(), listCriteria(db, true)]);
  return (
    <RecordPanel title="تقييم شهري" subtitle="الدرجات نفسها لكل موظف مختار؛ وتُعدَّل لكل موظف من جدول التقييم" closeHref={closeHref} action={saveEvaluationPanel} creating>
      <Employees options={employees} />
      <PanelSection title="الشهر والدرجات" hint="كل معيار من 0 إلى 10 بوزنه">
        <PanelField label="الشهر" required>
          <MonthInput name="month" required defaultValue={month} className="w-full" />
        </PanelField>
        {criteria.map((c) => (
          <PanelField key={c.id} label={c.nameAr} hint={`الوزن ${c.weight}`}>
            <input type="hidden" name="criterion" value={c.id} />
            {num(`c_${c.id}`, { max: 10, step: "0.5" })}
          </PanelField>
        ))}
        <PanelField label="ملاحظات">
          <Input name="notes" className="w-full" />
        </PanelField>
      </PanelSection>
    </RecordPanel>
  );
}

export async function AdvancePanel({ closeHref }: { closeHref: string }) {
  const employees = await employeeOptions();
  return (
    <RecordPanel title="سلفة جديدة" subtitle="تُحفظ مسودة ثم تُصرف من صندوق أو بنك، ويُستقطع قسطها في مسير كل شهر حتى تُسدد" closeHref={closeHref} action={saveAdvancePanel} creating>
      <Employees options={employees} hint="المبلغ والقسط نفسه لكل موظف مختار" />
      <PanelSection title="السلفة">
        <PanelField label="التاريخ" required>
          <Input name="date" type="date" required defaultValue={todayRiyadh()} className="w-full" />
        </PanelField>
        <PanelField label="المبلغ" required>
          {num("amount", { required: true })}
        </PanelField>
        <PanelField label="القسط الشهري" hint="فارغ = يُخصم كاملاً في أول مسير، بحد نظام العمل">
          {num("installment")}
        </PanelField>
        <PanelField label="موافقة خطية من الموظف على الاستقطاع" hint="دونها لا يُستقطع في الشهر أكثر من 10% من الأجر؛ وبها حتى نصف الأجر مع باقي الاستقطاعات">
          <input type="checkbox" name="writtenConsent" className="size-4 accent-brand-600" />
        </PanelField>
        <PanelField label="ملاحظة" hint="مثل: مقدم عمولة">
          <Input name="notes" className="w-full" />
        </PanelField>
      </PanelSection>
    </RecordPanel>
  );
}

/** زر الإضافة المقسوم وأزرار العرض: «+ X» يفتح النافذة، والسهم والورقة للإدخال الجماعي لصقاً من Excel. */
/** «الجدول / الورقة» (الورقة تعدّل ما لم يُعتمد وتضيف سطوراً، طلب أحمد 2026-12-11) و«+ …» بسهم للإدخال الجماعي من Excel. */
export function HrAddBar({ base, label, view, canCreate, canEdit = canCreate, keep = "" }: { base: string; label: string; view: "table" | "sheet"; canCreate: boolean; canEdit?: boolean; keep?: string }) {
  const tab = (v: "table" | "sheet", text: string) => (
    <Link
      href={v === "sheet" ? `${base}?view=sheet${keep}` : `${base}${keep ? `?${keep.slice(1)}` : ""}`}
      className={`px-3 py-1.5 text-sm transition ${view === v ? "bg-asphalt-900 font-semibold text-brand-300" : "bg-white text-gray-600 hover:bg-gray-50"}`}
    >
      {text}
    </Link>
  );
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <div className="flex overflow-hidden rounded-lg border border-gray-200 shadow-sm" role="group" aria-label="طريقة العرض">
        {tab("table", "الجدول")}
        {canEdit && tab("sheet", "الورقة")}
      </div>
      {canCreate && <AddMenu main={{ href: `${base}?new=1${keep}`, label }} more={[{ href: `${base}?add=1${keep}`, label: "إدخال جماعي (لصق من Excel أو ملف)" }]} />}
    </div>
  );
}
