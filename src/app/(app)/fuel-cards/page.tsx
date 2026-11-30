import { FormCombo } from "@/components/form-combo";
import { db } from "@/db";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { listStatements } from "@/lib/fuel-cards";
import { partyOptions } from "@/lib/lookups";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Card, EmptyRow, Field, Input, PageHeader, Table, Td } from "@/components/ui";
import { ClickRow } from "@/components/click-row";
import { EdgeCell, NumDateCell, StatusCell, StatusTabs, Sub } from "@/components/desk-list";
import { newStatement } from "./actions";
import { fmt, fmtDate } from "@/lib/format";

export default async function FuelCardsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const sp = await searchParams;
  const user = await requirePermission("fuel_cards", "view");
  const [all, stations] = await Promise.all([listStatements(db), partyOptions("fuel_station")]);
  const canCreate = can(user.perms, "fuel_cards", "create");
  const rows = all.filter(({ st }) => !sp.status || st.status === sp.status);
  const nOpen = all.filter(({ st }) => st.status !== "reconciled").length;

  return (
    <>
      <PageHeader title="مطابقة بطاقات الوقود" description="ارفع كشف مزود البطاقات من Excel (الدريس، ساسكو…) فيطابقه النظام مع تعبئات «بطاقة وقود» المسجلة في الشحنات، ويظهر ما خُصم ولم يُسجل وما سُجل ولم يظهر في الكشف." />

      <StatusTabs
        label="حالة كشوف الوقود"
        tabs={[
          { key: "", label: "الكل", count: all.length },
          { key: "open", label: "مفتوح", count: nOpen, attn: true },
          { key: "reconciled", label: "مُطابق", count: all.length - nOpen },
        ].map((x) => ({ ...x, href: x.key ? `/fuel-cards?status=${x.key}` : "/fuel-cards", active: (sp.status ?? "") === x.key }))}
      />
      <div className="mb-8">
        <Table head={["الكشف", "المزود والفترة", "السطور", "الإجمالي", "غير مطابق", "الحالة", ""]}>
          {rows.length === 0 && <EmptyRow cols={7}>لا توجد كشوف بعد</EmptyRow>}
          {rows.map(({ st, provider, lines, total, open }) => {
            const tone = st.status === "reconciled" ? ("green" as const) : ("amber" as const);
            return (
              <ClickRow key={st.id} href={`/fuel-cards/${st.id}`} className="transition hover:bg-brand-50/40">
                <NumDateCell number={st.number} date={st.periodTo} href={`/fuel-cards/${st.id}`} />
                <Td>
                  <span className="text-gray-800">{provider ?? "—"}</span>
                  <Sub>
                    <span className="ltr-nums">
                      {fmtDate(st.periodFrom)} ← {fmtDate(st.periodTo)}
                    </span>
                  </Sub>
                </Td>
                <Td className="ltr-nums">{lines}</Td>
                <Td className="ltr-nums font-display font-semibold text-asphalt-900">{fmt(total)}</Td>
                <Td className="ltr-nums">{open ? <span className="font-semibold text-amber-700">{open}</span> : "—"}</Td>
                <StatusCell status={{ label: st.status === "reconciled" ? "مُطابق" : "مفتوح", tone }} />
                <EdgeCell tone={tone} />
              </ClickRow>
            );
          })}
        </Table>
      </div>

      {canCreate && (
        <Card title="كشف جديد">
          <ActionForm action={newStatement} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="المزود" hint="شركة بطاقات الوقود التي أصدرت الكشف (الدريس، بترومين…). «+ إضافة» يضيفها جهةً بدور محطة وقود">
              <FormCombo name="providerId" options={stations} create="fuel_station" placeholder="اختر أو أضف المزود…" />
            </Field>
            <Field label="من تاريخ">
              <Input name="periodFrom" type="date" required />
            </Field>
            <Field label="إلى تاريخ">
              <Input name="periodTo" type="date" required />
            </Field>
            <Field label="الرصيد الختامي في الكشف" hint="اختياري؛ يُقارن برصيد 1106">
              <Input name="closingBalance" inputMode="decimal" dir="ltr" />
            </Field>
            <Field label="ملاحظات">
              <Input name="notes" />
            </Field>
            <div className="col-span-full">
              <SubmitButton>حفظ ثم إدخال سطور الكشف</SubmitButton>
              <p className="mt-2 text-xs text-gray-500">بعد الحفظ تفتح صفحة الكشف وفيها شيت السطور: نزّل القالب، وارفع ملف Excel أو الصق منه، وراجع السطور وعدّلها قبل الحفظ، ثم تُطابق تلقائياً.</p>
            </div>
          </ActionForm>
        </Card>
      )}
    </>
  );
}
