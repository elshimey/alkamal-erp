import { PanelField, PanelSection } from "@/components/panel-ui";
import { RecordPanel } from "@/components/record-panel";
import { Input } from "@/components/ui";
import { fmt } from "@/lib/format";
import { saveLinePanel } from "../actions";

type Line = { absenceDays: string; additions: string; deductions: string; advanceDeduction: string; leaveDays: string; incentives: string; penalties: string; net: string; notes: string | null };

const v = (x: string) => (Number(x) ? String(Number(x)) : "");

/**
 * نافذة «تعديل» سطر موظف في مسودة المسير (طلب أحمد 2026-11-30) بالنمط الموحد.
 * ما يأتي من الموارد البشرية (إجازات بدون راتب، غياب الحضور، الحوافز والجزاءات) يُعدَّل من صفحته لا هنا.
 */
export function LinePanel({ runId, employeeId, name, line, closeHref }: { runId: number; employeeId: number; name: string; line: Line; closeHref: string }) {
  return (
    <RecordPanel title={`تعديل سطر ${name}`} subtitle={`الصافي الحالي ${fmt(line.net)}، ويُعاد حسابه عند الحفظ`} closeHref={closeHref} action={saveLinePanel.bind(null, runId, employeeId)} creating={false}>
      <PanelSection title="الغياب">
        <PanelField label="أيام الغياب" hint={`خصم الغياب = (الأساسي + السكن + البدلات) ÷ 30 × الأيام.${Number(line.leaveDays) ? ` ويُضاف إليها ${Number(line.leaveDays)} يوم من الإجازات بدون راتب والحضور.` : ""}`}>
          <Input name="absenceDays" type="number" min={0} max={30} step="0.5" defaultValue={v(line.absenceDays)} dir="ltr" className="w-full" />
        </PanelField>
      </PanelSection>
      <PanelSection title="الإضافات والخصومات">
        <PanelField label="إضافات" hint={`عمل إضافي أو مكافأة لهذا الشهر فقط.${Number(line.incentives) ? ` الحوافز المعتمدة (${fmt(line.incentives)}) تُضاف وحدها.` : ""}`}>
          <Input name="additions" type="number" min={0} step="0.01" defaultValue={v(line.additions)} dir="ltr" className="w-full" />
        </PanelField>
        <PanelField label="خصومات" hint={`خصم لهذا الشهر فقط.${Number(line.penalties) ? ` الجزاءات المعتمدة (${fmt(line.penalties)}) تُخصم وحدها.` : ""}`}>
          <Input name="deductions" type="number" min={0} step="0.01" defaultValue={v(line.deductions)} dir="ltr" className="w-full" />
        </PanelField>
        <PanelField label="قسط السلفة" hint="لا يتجاوز المتبقي من سلفه؛ صفر = لا خصم هذا الشهر">
          <Input name="advanceDeduction" type="number" min={0} step="0.01" defaultValue={v(line.advanceDeduction)} dir="ltr" className="w-full" />
        </PanelField>
        <PanelField label="ملاحظة" hint="تظهر تحت اسمه في المسير">
          <Input name="notes" defaultValue={line.notes ?? ""} className="w-full" />
        </PanelField>
      </PanelSection>
    </RecordPanel>
  );
}
