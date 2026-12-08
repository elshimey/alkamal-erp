import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canManageSupport, listSupport } from "@/lib/support";
import { ROUTING_LABELS, SUPPORT_PHONE, WEEK_DAYS, isAgentAvailable, supportLabel } from "@/data/support";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Card, Input, PageHeader, Select } from "@/components/ui";
import { deleteSupportAction, saveAgentAction, saveCategoryAction } from "./actions";

const check = "size-4 accent-brand-600";

// إعدادات > الدعم والتواصل (ملف المختبر 2026-12-08، البند 11): فئات طلب الدعم وموظفوه وأرقامهم،
// يراها مستخدمو كل الشركات في قائمة «المساعدة». لفريق المنصة فقط (شركة البداية).
export default async function SupportSettingsPage() {
  const user = await requireUser();
  if (!(await canManageSupport(user))) redirect("/settings?denied=1");
  const { categories, agents } = await listSupport();
  const now = new Date();
  const active = new Set(agents.filter((a) => a.isActive).map((a) => a.id));
  const orphan = categories.filter((c) => c.isActive && !c.agentIds.some((id) => active.has(id)));

  return (
    <>
      <PageHeader
        title="الدعم والتواصل"
        description="فئات طلب الدعم وموظفوه وأرقام واتساب لكل منهم. يختار المستخدم الفئة من قائمة «المساعدة» فتُفتح محادثة واتساب مع موظفها، برسالة جاهزة فيها الفئة واسم الشركة والمستخدم والشاشة فقط."
      />

      {orphan.length > 0 && (
        <p role="alert" data-testid="support-orphans" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          فئات بلا موظف فعّال: {orphan.map((c) => `«${c.name}»`).join("، ")}. يصل مستخدموها رقم الدعم العام <span className="ltr-nums" dir="ltr">{supportLabel(SUPPORT_PHONE)}</span> حتى تربطها بموظف.
        </p>
      )}

      <Card title="موظفو الدعم" className="mb-4">
        <div className="space-y-3">
          {[...agents, null].map((a) => (
            <div key={a?.id ?? "new"} className="rounded-xl border border-gray-200 p-3" data-testid={a ? `agent-${a.id}` : "agent-new"}>
              <ActionForm action={saveAgentAction} resetOnSuccess={!a} className="grid items-end gap-2 lg:grid-cols-[1fr_12rem_auto_6rem]">
                <input type="hidden" name="id" value={a?.id ?? ""} />
                <label className="text-sm">
                  <span className="mb-1 block text-gray-600">اسم الموظف</span>
                  <Input name="name" required defaultValue={a?.name ?? ""} placeholder="موظف دعم جديد" />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-gray-600">رقم واتساب (برمز الدولة)</span>
                  <Input name="phone" required defaultValue={a?.phone ?? ""} placeholder="+9665…" dir="ltr" inputMode="tel" />
                </label>
                <label className="flex items-center gap-1 pb-2 text-sm text-gray-700">
                  <input type="checkbox" name="isActive" defaultChecked={a?.isActive ?? true} className={check} />
                  فعّال
                  {a && (
                    <span className={`ms-2 rounded-full px-2 py-0.5 text-xs ${isAgentAvailable(a, now) ? "bg-green-50 text-green-800" : "bg-gray-100 text-gray-600"}`}>
                      {isAgentAvailable(a, now) ? "متاح الآن" : a.isActive ? "خارج ساعات العمل" : "معطّل"}
                    </span>
                  )}
                </label>
                <SubmitButton variant={a ? "secondary" : "primary"}>{a ? "حفظ" : "إضافة"}</SubmitButton>
                <fieldset className="text-xs text-gray-600 lg:col-span-4">
                  <legend className="mb-1">أيام وساعات العمل بتوقيت الرياض (اختياري، الفارغ = دائماً)</legend>
                  <div className="flex flex-wrap items-center gap-3">
                    {WEEK_DAYS.map((d, i) => (
                      <label key={d} className="flex items-center gap-1">
                        <input type="checkbox" name="workDays" value={i} defaultChecked={!!a?.workDays?.split(",").includes(String(i))} className={check} />
                        {d}
                      </label>
                    ))}
                    <label className="flex items-center gap-1">
                      من <Input type="time" name="fromTime" defaultValue={a?.fromTime ?? ""} className="w-28" aria-label="من الساعة" />
                    </label>
                    <label className="flex items-center gap-1">
                      إلى <Input type="time" name="toTime" defaultValue={a?.toTime ?? ""} className="w-28" aria-label="إلى الساعة" />
                    </label>
                  </div>
                </fieldset>
              </ActionForm>
              {a && (
                <ActionForm action={deleteSupportAction} confirm={{ text: `حذف الموظف «${a.name}» وفكّه من فئاته؟`, yes: "نعم، احذف" }} className="mt-2">
                  <input type="hidden" name="kind" value="agent" />
                  <input type="hidden" name="id" value={a.id} />
                  <button className="text-xs text-red-700 hover:underline">حذف الموظف</button>
                </ActionForm>
              )}
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-gray-500">الرقم يُحفظ بالصيغة الدولية (+ ثم رمز الدولة). لا حد لعدد الموظفين.</p>
      </Card>

      <Card title="فئات الدعم">
        <div className="space-y-3">
          {[...categories, null].map((c) => (
            <div key={c?.id ?? "new"} className="rounded-xl border border-gray-200 p-3" data-testid={c ? `category-${c.id}` : "category-new"}>
              <ActionForm action={saveCategoryAction} resetOnSuccess={!c} className="grid items-end gap-2 lg:grid-cols-[1fr_1.5fr_10rem_5rem_auto_6rem]">
                <input type="hidden" name="id" value={c?.id ?? ""} />
                <label className="text-sm">
                  <span className="mb-1 block text-gray-600">اسم الفئة</span>
                  <Input name="name" required defaultValue={c?.name ?? ""} placeholder="فئة جديدة" />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-gray-600">نص الرسالة الجاهزة</span>
                  <Input name="message" defaultValue={c?.message ?? ""} placeholder="أحتاج مساعدة في…" />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-gray-600">التوزيع</span>
                  <Select name="routing" defaultValue={c?.routing ?? "first"}>
                    {Object.entries(ROUTING_LABELS).map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </Select>
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-gray-600">الترتيب</span>
                  <Input type="number" name="sort" defaultValue={c?.sort ?? categories.length + 1} />
                </label>
                <label className="flex items-center gap-1 pb-2 text-sm text-gray-700">
                  <input type="checkbox" name="isActive" defaultChecked={c?.isActive ?? true} className={check} />
                  فعّالة
                </label>
                <SubmitButton variant={c ? "secondary" : "primary"}>{c ? "حفظ" : "إضافة"}</SubmitButton>
                <fieldset className="text-xs text-gray-600 lg:col-span-6">
                  <legend className="mb-1">موظفو الفئة</legend>
                  {agents.length === 0 ? (
                    <span className="text-gray-400">أضف موظفاً أولاً</span>
                  ) : (
                    <div className="flex flex-wrap gap-3">
                      {agents.map((a) => (
                        <label key={a.id} className={`flex items-center gap-1 ${a.isActive ? "" : "text-gray-400"}`}>
                          <input type="checkbox" name="agentIds" value={a.id} defaultChecked={!!c?.agentIds.includes(a.id)} className={check} />
                          {a.name}
                          {!a.isActive && " (معطّل)"}
                        </label>
                      ))}
                    </div>
                  )}
                </fieldset>
              </ActionForm>
              {c && (
                <div className="mt-2 flex gap-4 text-xs">
                  <a href={`/support/go/${c.id}`} target="_blank" rel="noopener noreferrer" className="text-brand-700 hover:underline">
                    جرّب رابط الفئة
                  </a>
                  <ActionForm action={deleteSupportAction} confirm={{ text: `حذف الفئة «${c.name}»؟ لن تظهر في قائمة المساعدة.`, yes: "نعم، احذف" }}>
                    <input type="hidden" name="kind" value="category" />
                    <input type="hidden" name="id" value={c.id} />
                    <button className="text-red-700 hover:underline">حذف الفئة</button>
                  </ActionForm>
                </div>
              )}
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-gray-500">
          «أول موظف متاح»: أول موظف فعّال في ساعات عمله. «بالتناوب»: دوراً على المتاحين مع كل طلب. «يختار المستخدم»: تظهر له أسماء الموظفين. الفئة بلا موظف فعّال تذهب لرقم الدعم العام.
        </p>
      </Card>
    </>
  );
}
