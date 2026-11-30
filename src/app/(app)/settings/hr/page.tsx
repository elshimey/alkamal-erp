import { db } from "@/db";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { getHrSettings, listCriteria, listLeaveTypes } from "@/lib/hr";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Badge, Card, Field, Input, PageHeader, Table, Td } from "@/components/ui";
import { EdgeCell } from "@/components/desk-list";
import { saveCriterionAction, saveHrSettingsAction, saveLeaveTypeAction } from "../../hr/actions";

const check = "size-4 accent-brand-600";

export default async function HrSettingsPage() {
  const user = await requirePermission("settings", "view");
  const [st, criteria, types] = await Promise.all([getHrSettings(db), listCriteria(db), listLeaveTypes(db)]);
  const edit = can(user.perms, "settings", "update");
  const totalWeight = criteria.filter((c) => c.active).reduce((t, c) => t + c.weight, 0);

  return (
    <>
      <PageHeader title="إعدادات الموارد البشرية" description="نقاط الإنذار، والترقية، ونافذة مقدم العمولة وسقفه، ومعايير التقييم، وأنواع الإجازات." />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="التقييم والانضباط ومقدم العمولة" className="lg:col-span-2">
          <p className="mb-4 rounded-lg bg-brand-50/60 px-3 py-2 text-xs text-gray-700">مقدم العمولة: مبلغ يطلبه السائق من تطبيقه قبل نهاية الشهر من عمولات رحلاته، فيُعتمد ويُصرف، ثم يُخصم كاملاً من مسير الشهر نفسه. يُطلب في «نافذة الطلب» فقط وبحد «السقف الشهري» لفئته.</p>
          <ActionForm action={saveHrSettingsAction} resetOnSuccess={false} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="نقاط الإنذار الافتراضية" hint="تُخصم من تقييم الشهر عن كل إنذار">
              <Input type="number" name="warningPoints" min={0} max={50} defaultValue={st.warningPoints} disabled={!edit} />
            </Field>
            <Field label="درجة الترقية" hint="أقل درجة شهرية (من 100) تُحسب للترقية">
              <Input type="number" name="promotionScore" min={50} max={100} defaultValue={st.promotionScore} disabled={!edit} />
            </Field>
            <Field label="أشهر متتالية للترقية" hint="كم شهراً متتالياً بهذه الدرجة ليظهر الموظف مرشحاً للترقية">
              <Input type="number" name="promotionMonths" min={1} max={12} defaultValue={st.promotionMonths} disabled={!edit} />
            </Field>
            <label className="flex items-center gap-2 self-end pb-2 text-sm">
              <input type="checkbox" name="violationsAsWarnings" defaultChecked={st.violationsAsWarnings} disabled={!edit} className={check} />
              المخالفة المرورية تُحسب إنذاراً
            </label>
            <Field label="يوم فتح طلب مقدم العمولة" hint="من هذا اليوم في الشهر يستطيع السائق طلب مقدم من عمولاته من تطبيقه">
              <Input type="number" name="advanceOpenDay" min={1} max={31} defaultValue={st.advanceOpenDay} disabled={!edit} />
            </Field>
            <Field label="يوم الإغلاق" hint="بعد هذا اليوم يُغلق الطلب حتى الشهر التالي (الفترة بين اليومين = «نافذة الطلب»)">
              <Input type="number" name="advanceCloseDay" min={1} max={31} defaultValue={st.advanceCloseDay} disabled={!edit} />
            </Field>
            <Field label="السقف الشهري – سائق داخلي" hint="أقصى مبلغ يطلبه السائق الداخلي مقدماً في الشهر الواحد">
              <Input type="number" name="advanceCapDomestic" min={0} step="0.01" defaultValue={Number(st.advanceCapDomestic)} disabled={!edit} />
            </Field>
            <Field label="السقف الشهري – سائق دولي" hint="أقصى مبلغ للسائق الدولي في الشهر (عمولاته أكبر عادة)">
              <Input type="number" name="advanceCapInternational" min={0} step="0.01" defaultValue={Number(st.advanceCapInternational)} disabled={!edit} />
            </Field>
            {edit && (
              <div className="sm:col-span-2 lg:col-span-4">
                <SubmitButton>حفظ الإعدادات</SubmitButton>
              </div>
            )}
          </ActionForm>
        </Card>

        <Card title={`معايير التقييم (مجموع الأوزان ${totalWeight})`}>
          <Table head={["المعيار", "الوزن", "الحالة", "", ""]}>
            {[...criteria, null].map((c) => {
              if (!c && !edit) return null;
              const f = `crit-${c?.id ?? "new"}`;
              return (
                <tr key={c?.id ?? "new"}>
                  <Td>
                    <Input form={f} name="nameAr" required defaultValue={c?.nameAr ?? ""} placeholder="+ معيار جديد" disabled={!edit} className="w-full min-w-40" />
                  </Td>
                  <Td>
                    <Input form={f} type="number" name="weight" min={1} max={10} required defaultValue={c?.weight ?? 5} disabled={!edit} className="w-20" title="الوزن من 1 إلى 10" />
                  </Td>
                  <Td>
                    <label className="flex items-center gap-1.5 text-xs whitespace-nowrap text-gray-600">
                      <input form={f} type="checkbox" name="active" defaultChecked={c?.active ?? true} disabled={!edit} className={check} />
                      {c ? <Badge tone={c.active ? "green" : "gray"}>{c.active ? "فعّال" : "موقوف"}</Badge> : "فعّال"}
                    </label>
                  </Td>
                  <Td>
                    {edit && (
                      <ActionForm id={f} action={saveCriterionAction} resetOnSuccess={!c}>
                        <input type="hidden" name="id" value={c?.id ?? ""} />
                        <SubmitButton variant={c ? "secondary" : "primary"}>{c ? "حفظ" : "إضافة"}</SubmitButton>
                      </ActionForm>
                    )}
                  </Td>
                  <EdgeCell tone={!c ? "amber" : c.active ? "green" : "gray"} />
                </tr>
              );
            })}
          </Table>
          <p className="mt-3 text-xs text-gray-500">كل شهر يُقيَّم الموظف في كل معيار، ودرجته النهائية من 100 = متوسط المعايير مرجّحاً بأوزانها (الوزن من 1 إلى 10: الأكبر أهم)، ثم تُخصم نقاط الإنذارات. من يبلغ «درجة الترقية» عدد «الأشهر المتتالية» يظهر مرشحاً للترقية.</p>
        </Card>

        <Card title="أنواع الإجازات">
          <Table head={["النوع", "الرصيد السنوي", "مدفوعة", "الحالة", "", ""]}>
            {[...types, null].map((lt) => {
              if (!lt && !edit) return null;
              const f = `leave-${lt?.id ?? "new"}`;
              return (
                <tr key={lt?.id ?? "new"}>
                  <Td>
                    <Input form={f} name="nameAr" required defaultValue={lt?.nameAr ?? ""} placeholder="+ نوع جديد" disabled={!edit} className="w-full min-w-36" />
                  </Td>
                  <Td>
                    {lt?.isAnnual ? (
                      <span className="text-xs whitespace-nowrap text-gray-500">21 / 30 يوماً</span>
                    ) : (
                      <Input form={f} type="number" name="yearlyDays" min={1} max={365} defaultValue={lt?.yearlyDays ?? ""} placeholder="بلا رصيد" disabled={!edit} className="w-24" title="الرصيد السنوي بالأيام" />
                    )}
                  </Td>
                  <Td>
                    <input form={f} type="checkbox" name="paid" defaultChecked={lt?.paid ?? true} disabled={!edit} className={check} aria-label="مدفوعة" />
                  </Td>
                  <Td>
                    <label className="flex items-center gap-1.5 text-xs whitespace-nowrap text-gray-600">
                      <input form={f} type="checkbox" name="active" defaultChecked={lt?.active ?? true} disabled={!edit} className={check} />
                      {lt ? <Badge tone={lt.active ? "green" : "gray"}>{lt.active ? "فعّال" : "موقوف"}</Badge> : "فعّال"}
                    </label>
                  </Td>
                  <Td>
                    {edit && (
                      <ActionForm id={f} action={saveLeaveTypeAction} resetOnSuccess={!lt}>
                        <input type="hidden" name="id" value={lt?.id ?? ""} />
                        <SubmitButton variant={lt ? "secondary" : "primary"}>{lt ? "حفظ" : "إضافة"}</SubmitButton>
                      </ActionForm>
                    )}
                  </Td>
                  <EdgeCell tone={!lt ? "amber" : lt.active ? "green" : "gray"} />
                </tr>
              );
            })}
          </Table>
          <p className="mt-3 text-xs text-gray-500">السنوية حسب نظام العمل: 21 يوماً، و30 بعد خمس سنوات. غير المدفوعة تُخصم من الراتب في المسير.</p>
        </Card>
      </div>
    </>
  );
}
