import Link from "next/link";
import { AddModeBar, ListActions } from "@/components/list-actions";
import { and, asc, eq, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { entityPhotos } from "@/lib/photos";
import * as s from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { SheetEditor } from "@/components/sheet-editor";
import { Card, EmptyRow, Field, Input, PageHeader, Select, Table, Td } from "@/components/ui";
import { ClickRow } from "@/components/click-row";
import { EdgeCell, StatusCell, StatusTabs, Sub } from "@/components/desk-list";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { MIN_PASSWORD_LENGTH } from "@/lib/password";
import { createDriverLoginAction, saveDrivers } from "./actions";
import { DriverPanel } from "./driver-panel";
import { DocCards, Plate, sheetBtn, sheetPrimary } from "@/components/doc-card";
import { Facts, RecordCardFace, TapCard } from "@/components/list-card";

const LANG = { ar: "عربي", ur: "أوردو", hi: "هندي", en: "إنجليزي" } as const;
const STATUS = {
  active: { label: "نشط", tone: "green" },
  on_leave: { label: "إجازة", tone: "amber" },
  terminated: { label: "منتهية خدمته", tone: "gray" },
} as const;

export default async function DriversPage({ searchParams }: { searchParams: Promise<{ deleted?: string; add?: string; new?: string; edit?: string; embed?: string; q?: string; status?: string }> }) {
  const sp = await searchParams;
  const { deleted, add } = sp;
  const user = await requirePermission("drivers", "view");
  const canCreate = can(user.perms, "drivers", "create");
  const canEdit = can(user.perms, "drivers", "update");
  const adding = add === "1" && canCreate;
  const editId = Number(sp.edit) || null;
  const panel =
    (sp.new === "1" && canCreate) || (editId && canEdit) ? <DriverPanel id={editId} embed={sp.embed === "1"} initial={sp.q} canLogin={can(user.perms, "users", "create")} /> : null;
  if (panel && sp.embed === "1") return panel;
  const custody = alias(s.accounts, "custody");
  const allRows = await db
    .select({
      d: s.drivers,
      name: s.employees.nameAr,
      custodyCode: custody.code,
      plate: s.vehicles.plate,
      login: s.users.login,
    })
    .from(s.drivers)
    .innerJoin(s.employees, eq(s.employees.id, s.drivers.employeeId))
    .innerJoin(custody, eq(custody.id, s.drivers.custodyAccountId))
    .leftJoin(s.vehicleAssignments, and(eq(s.vehicleAssignments.driverId, s.drivers.id), isNull(s.vehicleAssignments.toDate)))
    .leftJoin(s.vehicles, eq(s.vehicles.id, s.vehicleAssignments.vehicleId))
    .leftJoin(s.users, eq(s.users.id, s.drivers.userId))
    .orderBy(asc(s.employees.nameAr));
  const rows = allRows.filter(({ d }) => !sp.status || d.status === sp.status);
  const photos = await entityPhotos(db, "drivers", allRows.map(({ d }) => d.id));
  const avatar = (id: number, name: string) => {
    const src = photos.get(id);
    // eslint-disable-next-line @next/next/no-img-element -- صورة السائق المرفوعة
    return src ? <img src={src} alt="" loading="lazy" decoding="async" className="size-full object-cover" /> : name.slice(0, 1);
  };

  return (
    <>
      <PageHeader
        title="السائقون"
        description="كل سائق يُنشأ معه موظفه، وحساب عهدته تحت 1105، وحساب رواتبه المستحقة تحت 2107 تلقائياً."
      >
        {!adding && <ListActions bulkHref={canEdit && "/records/drivers/bulk"} newHref={canCreate && "/drivers?new=1"} newLabel="إضافة سائق" addHref={canCreate && "/drivers?add=1"} />}
      </PageHeader>
      {adding && <AddModeBar backHref="/drivers" backLabel="السائقون" title="إضافة جماعية" />}
      {deleted && <p className="mb-4 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">حُذف السائق «{deleted}» نهائياً</p>}
      {adding && (
        <Card title="إدخال سائقين" className="mb-6">
          <SheetEditor
            templateName="السائقون"
            action={saveDrivers}
            columns={[
              { key: "nameAr", label: "الاسم", required: true, width: "12rem" },
              { key: "mobile", label: "الجوال", ltr: true },
              { key: "nationality", label: "الجنسية" },
              { key: "appLanguage", label: "لغة التطبيق", type: "select", options: Object.entries(LANG).map(([value, label]) => ({ value, label })) },
              { key: "nationalId", label: "الهوية", ltr: true },
              { key: "residencyNumber", label: "الإقامة", ltr: true },
              { key: "licenseNumber", label: "الرخصة", ltr: true },
              { key: "transportCardNumber", label: "بطاقة هيئة النقل", ltr: true },
              { key: "commissionClass", label: "فئة العمولة", type: "select", options: [{ value: "domestic", label: "داخلي" }, { value: "international", label: "خارجي" }] },
              { key: "hireDate", label: "تاريخ التعيين", type: "date" },
              { key: "basicSalary", label: "الراتب الأساسي", type: "number" },
              { key: "custodyLimit", label: "سقف العهدة", type: "number" },
            ]}
          />
        </Card>
      )}
      {!adding && can(user.perms, "users", "create") && allRows.some((r) => !r.login) && (
        <Card title="حساب دخول لتطبيق السائق" className="mb-6">
          <p className="mb-4 text-sm text-gray-500">
            يدخل السائق بهذا الحساب من جواله على الرابط <a href="/driver" dir="ltr" className="font-medium text-brand-700 hover:underline" style={{ unicodeBidi: "isolate" }}>/driver</a>، ويرى رحلاته ومصاريفه وعهدته بلغته فقط. رابط الإرسال ورمز التطبيق في <a href="/settings/driver-app" className="font-medium text-brand-700 hover:underline">الإعدادات ← تطبيق السائق</a>.
          </p>
          <ActionForm action={createDriverLoginAction} className="grid items-end gap-4 sm:grid-cols-4">
            <Field label="السائق">
              <Select name="driverId" required defaultValue="">
                <option value="" disabled>
                  اختر السائق
                </option>
                {allRows
                  .filter((r) => !r.login)
                  .map(({ d, name }) => (
                    <option key={d.id} value={d.id}>
                      {name}
                      {d.mobile ? ` (${d.mobile})` : ""}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label="اسم الدخول" hint="الجوال مثلاً">
              <Input name="login" required dir="ltr" />
            </Field>
            <Field label="كلمة المرور" hint={`${MIN_PASSWORD_LENGTH} أحرف على الأقل`}>
              <Input name="password" type="text" required minLength={MIN_PASSWORD_LENGTH} dir="ltr" autoComplete="off" />
            </Field>
            <SubmitButton>إنشاء الحساب</SubmitButton>
          </ActionForm>
        </Card>
      )}
      {!adding && (
      <>
      <StatusTabs
        label="حالة السائقين"
        tabs={[
          { key: "", label: "الكل", count: allRows.length },
          ...(Object.keys(STATUS) as (keyof typeof STATUS)[]).map((k) => ({ key: k, label: STATUS[k].label, count: allRows.filter(({ d }) => d.status === k).length })),
        ].map((x) => ({ ...x, href: x.key ? `/drivers?status=${x.key}` : "/drivers", active: (sp.status ?? "") === x.key }))}
        summary={
          <>
            {allRows.filter(({ d, plate }) => d.status === "active" && !plate).length} نشط بلا مركبة
          </>
        }
      />
      <DocCards empty={allRows.length ? "لا يوجد سائقون بهذه الحالة" : "لا يوجد سائقون بعد"}>
        {rows.map(({ d, name, custodyCode, plate, login }) => {
          const facts: [string, React.ReactNode][] = [
            ["المركبة الحالية", plate ? <Plate>{plate}</Plate> : "بلا مركبة"],
            ["العمولة", d.commissionClass === "domestic" ? "داخلي" : "خارجي"],
            ["لغة التطبيق", LANG[d.appLanguage]],
            ["دخول التطبيق", login ?? "غير مفعّل"],
          ];
          return (
            <TapCard
              key={d.id}
              tone={STATUS[d.status].tone}
              label={`السائق ${name}`}
              face={<RecordCardFace avatar={avatar(d.id, name)} name={name} sub={[d.mobile, d.nationality].filter(Boolean).join(" · ")} status={STATUS[d.status]} facts={facts} />}
              header={<RecordCardFace avatar={avatar(d.id, name)} name={name} sub={[d.mobile, d.nationality].filter(Boolean).join(" · ")} status={STATUS[d.status]} />}
              details={<Facts items={[...facts, ["حساب العهدة", <span key="c" className="ltr-nums">{custodyCode}</span>]]} />}
              footer={
                <>
                  {canEdit && (
                    <Link href={`/drivers?edit=${d.id}`} scroll={false} className={sheetPrimary}>
                      تعديل البيانات
                    </Link>
                  )}
                  <Link href={`/fleet-documents/owner/driver-${d.id}`} className={sheetBtn}>
                    الوثائق
                  </Link>
                  <Link href={`/drivers/${d.id}`} className={sheetBtn}>
                    فتح كاملة
                  </Link>
                </>
              }
            />
          );
        })}
      </DocCards>
      <div className="max-md:hidden">
      <Table head={["السائق", "اللغة والعمولة", "المركبة الحالية", "حساب العهدة", "دخول التطبيق", "الحالة", "", ""]}>
        {rows.length === 0 && <EmptyRow cols={8}>{allRows.length ? "لا يوجد سائقون بهذه الحالة" : "لا يوجد سائقون بعد"}</EmptyRow>}
        {rows.map(({ d, name, custodyCode, plate, login }) => (
          <ClickRow key={d.id} href={canEdit ? `/drivers?edit=${d.id}` : `/drivers/${d.id}`} className="transition hover:bg-brand-50/40">
            <Td>
              <span className="flex items-center gap-2.5">
              <span className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-full bg-brand-50 font-display text-sm font-semibold text-brand-700 print:hidden">{avatar(d.id, name)}</span>
              <span className="min-w-0">
              <Link href={canEdit ? `/drivers?edit=${d.id}` : `/drivers/${d.id}`} scroll={false} prefetch={false} className="font-medium text-brand-700 hover:underline">
                {name}
              </Link>
              <Sub>
                <span className="ltr-nums">{d.mobile ?? "—"}</span>
                {d.nationality && ` · ${d.nationality}`}
              </Sub>
              </span>
              </span>
            </Td>
            <Td>
              {LANG[d.appLanguage]}
              <Sub>عمولة {d.commissionClass === "domestic" ? "داخلي" : "خارجي"}</Sub>
            </Td>
            <Td>{plate ? <Plate>{plate}</Plate> : <span className="text-xs text-amber-700">بلا مركبة</span>}</Td>
            <Td className="ltr-nums text-gray-500">{custodyCode}</Td>
            <Td className="ltr-nums">{login ?? <span className="text-xs text-gray-400">غير مفعّل</span>}</Td>
            <StatusCell status={STATUS[d.status]} />
            <Td className="whitespace-nowrap">
              <Link href={`/fleet-documents/owner/driver-${d.id}`} className="text-xs font-medium text-brand-700 hover:underline">
                الوثائق
              </Link>
              <Link href={`/drivers/${d.id}`} className="ms-3 text-xs text-gray-500 hover:text-brand-700 hover:underline">
                فتح كاملة
              </Link>
            </Td>
            <EdgeCell tone={STATUS[d.status].tone} />
          </ClickRow>
        ))}
      </Table>
      </div>
      </>
      )}
      {panel}
    </>
  );
}
