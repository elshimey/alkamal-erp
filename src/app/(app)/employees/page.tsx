import Link from "next/link";
import { EditLink } from "@/components/edit-link";
import { AddModeBar, ListActions } from "@/components/list-actions";
import { asc, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import * as s from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { SheetEditor } from "@/components/sheet-editor";
import { Badge, Card, EmptyRow, PageHeader, Table, Td } from "@/components/ui";
import { linkCustody, saveEmployees } from "./actions";
import { unlinkedCustodyAccounts } from "@/lib/hr";
import { toAccountOptions } from "@/lib/lookups";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { AccountField } from "@/components/account-field";
import { DialogButton } from "@/components/dialog-button";
import { DocCards, sheetBtn, sheetPrimary } from "@/components/doc-card";
import { Facts, RecordCardFace, TapCard } from "@/components/list-card";
import { fmtDate } from "@/lib/format";
import { ClickRow } from "@/components/click-row";
import { EdgeCell, StatusTabs, Sub } from "@/components/desk-list";

const fmt = (v: string | number) => Number(v).toLocaleString("en", { maximumFractionDigits: 2 });
const STATUS = { active: { label: "على رأس العمل", tone: "green" }, on_leave: { label: "إجازة", tone: "amber" }, terminated: { label: "منتهية خدمته", tone: "gray" } } as const;
const YES_NO = [
  { value: "yes", label: "نعم" },
  { value: "no", label: "لا" },
];

export default async function EmployeesPage({ searchParams }: { searchParams: Promise<{ add?: string; status?: string; kind?: string }> }) {
  const user = await requirePermission("employees", "view");
  const canCreate = can(user.perms, "employees", "create");
  const sp = await searchParams;
  const adding = sp.add === "1" && canCreate;
  const custodyAcc = alias(s.accounts, "custody_acc");
  const rows = await db
    .select({ e: s.employees, driverId: s.drivers.id, account: s.accounts.code, custody: custodyAcc.code })
    .from(s.employees)
    .leftJoin(s.drivers, eq(s.drivers.employeeId, s.employees.id))
    .leftJoin(s.accounts, eq(s.accounts.id, s.employees.payableAccountId))
    .leftJoin(custodyAcc, eq(custodyAcc.id, s.employees.custodyAccountId))
    .orderBy(asc(s.employees.status), asc(s.employees.nameAr));
  const all = rows;
  const status = sp.status && sp.status in STATUS ? sp.status : "";
  const kind = sp.kind === "driver" || sp.kind === "office" ? sp.kind : "";
  const shown = all.filter((r) => (!status || r.e.status === status) && (!kind || (kind === "driver") === !!r.driverId));
  const href = (patch: { status?: string; kind?: string }) => {
    const q = new URLSearchParams(Object.entries({ status, kind, ...patch }).filter((e): e is [string, string] => !!e[1]));
    return `/employees${q.size ? `?${q}` : ""}`;
  };
  const canLink = can(user.perms, "employees", "update");
  const freeCustody = canLink && rows.some((r) => !r.driverId && !r.e.custodyAccountId && r.e.status !== "terminated") ? await toAccountOptions(await unlinkedCustodyAccounts(db)) : [];

  return (
    <>
      <PageHeader
        title="الموظفون"
        description="بيانات الرواتب لكل موظف: الأساسي والسكن والبدلات والتأمينات والآيبان. السائق يُضاف من شاشة السائقين ويظهر هنا لاستكمال راتبه. لتحديث الرواتب دفعة واحدة استخدم «تعديل جماعي»."
      >
        {!adding && <ListActions bulkHref={can(user.perms, "employees", "update") && "/records/employees/bulk"} addHref={canCreate && "/employees?add=1"} />}
      </PageHeader>
      {adding && <AddModeBar backHref="/employees" backLabel="الموظفون" title="إضافة جماعية" />}
      <div className={adding ? "mb-6 space-y-6" : "hidden"}>
        {adding && (
          <Card title="إضافة موظفين">
            <SheetEditor
              templateName="الموظفون"
              action={saveEmployees}
              initialRows={3}
              columns={[
                { key: "nameAr", label: "الاسم", required: true, width: "11rem" },
                { key: "jobTitle", label: "الوظيفة", width: "8rem" },
                { key: "nationalId", label: "الهوية / الإقامة", ltr: true, width: "8rem" },
                { key: "mobile", label: "الجوال", ltr: true, width: "8rem" },
                { key: "hireDate", label: "تاريخ التعيين", type: "date" },
                { key: "basicSalary", label: "الأساسي", type: "number", width: "6rem" },
                { key: "housingAllowance", label: "السكن", type: "number", width: "6rem" },
                { key: "allowances", label: "بدلات أخرى", type: "number", width: "6rem" },
                { key: "isSaudi", label: "سعودي", type: "select", options: YES_NO, width: "5rem", placeholder: "لا" },
                { key: "gosiSubject", label: "بالتأمينات", type: "select", options: YES_NO, width: "5rem", placeholder: "نعم" },
                { key: "gosiNewLaw", label: "تأمينات بعد 3/7/2024", type: "select", options: YES_NO, width: "7rem", placeholder: "لا" },
                { key: "bankName", label: "البنك", width: "7rem" },
                { key: "iban", label: "الآيبان", ltr: true, width: "13rem" },
              ]}
            />
          </Card>
        )}
      </div>
      {!adding && (
        <div className="flex flex-wrap items-end gap-x-6">
          <StatusTabs
            label="حالة الموظفين"
            tabs={[
              { key: "", label: "الكل", count: all.length },
              ...Object.entries(STATUS).map(([k, v]) => ({ key: k, label: v.label, count: all.filter((r) => r.e.status === k).length })),
            ].map((x) => ({ ...x, href: href({ status: x.key }), active: status === x.key }))}
          />
          <StatusTabs
            label="نوع الموظف"
            tabs={[
              { key: "", label: "الكل", count: all.length },
              { key: "office", label: "الإداريون", count: all.filter((r) => !r.driverId).length },
              { key: "driver", label: "السائقون", count: all.filter((r) => r.driverId).length },
            ].map((x) => ({ ...x, href: href({ kind: x.key }), active: kind === x.key }))}
          />
        </div>
      )}
      {!adding && (
      <DocCards empty="لا يوجد موظفون بعد">
        {shown.map(({ e, driverId, account, custody }) => {
          const total = Number(e.basicSalary) + Number(e.housingAllowance) + Number(e.allowances);
          const sub = [e.jobTitle ?? (driverId ? "سائق" : null), e.hireDate ? `منذ ${fmtDate(e.hireDate)}` : null].filter(Boolean).join(" · ");
          const facts: [string, React.ReactNode][] = [
            ["الإجمالي", <span key="t" className={`ltr-nums ${total === 0 ? "text-amber-700" : ""}`}>{total === 0 ? "لم يُحدد" : fmt(total)}</span>],
            ["الأساسي", <span key="b" className="ltr-nums">{fmt(e.basicSalary)}</span>],
            ["التأمينات", !e.gosiSubject ? "غير مسجل" : e.isSaudi ? "سعودي" : "غير سعودي"],
            ["الآيبان", e.iban ? <span key="i" className="ltr-nums">{e.iban}</span> : <span key="i" className="text-amber-700">بلا آيبان</span>],
          ];
          const head = <RecordCardFace avatar={e.nameAr.slice(0, 1)} name={e.nameAr} sub={sub} status={STATUS[e.status]} />;
          return (
            <TapCard
              key={e.id}
              tone={STATUS[e.status].tone}
              label={`الموظف ${e.nameAr}`}
              face={<RecordCardFace avatar={e.nameAr.slice(0, 1)} name={e.nameAr} sub={sub} status={STATUS[e.status]} facts={facts} />}
              header={head}
              details={
                <Facts
                  items={[
                    ...facts,
                    ["السكن", <span key="h" className="ltr-nums">{fmt(e.housingAllowance)}</span>],
                    ["بدلات أخرى", <span key="a" className="ltr-nums">{fmt(e.allowances)}</span>],
                    ["حساب الراتب", <span key="ac" className="ltr-nums">{account}</span>],
                    ["حساب العهدة", custody ? <span key="cu" className="ltr-nums">{custody}</span> : "—"],
                  ]}
                />
              }
              footer={
                <>
                  <a href={driverId ? `/drivers/${driverId}` : `/records/employees/${e.id}`} className={sheetPrimary}>
                    تعديل البيانات
                  </a>
                  <Link href={driverId ? `/fleet-documents/owner/driver-${driverId}` : `/fleet-documents/owner/employee-${e.id}`} className={sheetBtn}>
                    الوثائق
                  </Link>
                  {!driverId && !custody && canLink && e.status !== "terminated" ? (
                    <DialogButton label="حساب العهدة" title={`حساب عهدة ${e.nameAr}`} className={sheetBtn}>
                      <ActionForm action={linkCustody.bind(null, e.id)} className="flex flex-col gap-3 text-sm">
                        <AccountField name="accountId" options={freeCustody} scope="1105" placeholder="فتح حساب جديد باسمه" />
                        <SubmitButton>ربط الحساب</SubmitButton>
                      </ActionForm>
                    </DialogButton>
                  ) : (
                    <span />
                  )}
                </>
              }
            />
          );
        })}
      </DocCards>
      )}
      {!adding && (
      <div className="max-md:hidden">
      <Table head={["الموظف", "الوظيفة", "التعيين", "الأساسي", "السكن", "بدلات أخرى", "الإجمالي", "التأمينات", "الآيبان", "الحالة", ""]}>
        {shown.length === 0 && <EmptyRow cols={11}>{all.length ? "لا يوجد موظفون بهذه الشروط" : "لا يوجد موظفون بعد"}</EmptyRow>}
        {shown.map(({ e, driverId, account, custody }) => {
          const total = Number(e.basicSalary) + Number(e.housingAllowance) + Number(e.allowances);
          const editHref = driverId ? `/drivers/${driverId}` : `/records/employees/${e.id}`;
          return (
            <ClickRow key={e.id} href={editHref} className="transition hover:bg-brand-50/40">
              <Td className="font-medium">
                {e.nameAr}
                <EditLink href={editHref} />
                <Link href={driverId ? `/fleet-documents/owner/driver-${driverId}` : `/fleet-documents/owner/employee-${e.id}`} className="ms-2 text-xs font-normal text-gray-500 hover:text-brand-700 hover:underline">
                  الوثائق
                </Link>
                <div className="ltr-nums text-xs font-normal text-gray-500">
                  {account}
                  {custody && <span className="ms-2">عهدة {custody}</span>}
                </div>
                {!driverId && !custody && canLink && e.status !== "terminated" && (
                  <DialogButton label="حساب العهدة" title={`حساب عهدة ${e.nameAr}`} className="mt-1 !px-2 !py-0.5 text-xs font-normal">
                    <ActionForm action={linkCustody.bind(null, e.id)} className="flex flex-col gap-3 text-sm">
                      <p className="rounded-lg bg-gray-50 px-3 py-2 text-gray-700">
                        حساب العهدة يُصرف منه ما يدفعه الموظف للرحلات والمكتب، ويُختار «دفعته الشركة» في المصروفات ومصاريف الشحنة. إن فتحته من الشجرة سابقاً فاختره هنا حتى لا يتكرر، وإلا اتركه فارغاً ليُفتح حساب جديد باسمه.
                      </p>
                      <AccountField name="accountId" options={freeCustody} scope="1105" placeholder="فتح حساب جديد باسمه" />
                      <SubmitButton>ربط الحساب</SubmitButton>
                    </ActionForm>
                  </DialogButton>
                )}
              </Td>
              <Td>
                {e.jobTitle ?? "—"}
                {driverId && <Badge tone="blue">سائق</Badge>}
              </Td>
              <Td className="ltr-nums whitespace-nowrap">
                {e.hireDate ? fmtDate(e.hireDate) : "—"}
                <Sub>
                  <Link href={`/reports/employee-statement?employee=${e.id}`} className="hover:underline">
                    كشف حسابه
                  </Link>
                </Sub>
              </Td>
              <Td className="ltr-nums">{fmt(e.basicSalary)}</Td>
              <Td className="ltr-nums">{fmt(e.housingAllowance)}</Td>
              <Td className="ltr-nums">{fmt(e.allowances)}</Td>
              <Td className={`ltr-nums font-medium ${total === 0 ? "text-amber-700" : ""}`}>{total === 0 ? "لم يُحدد" : fmt(total)}</Td>
              <Td>{!e.gosiSubject ? "غير مسجل" : e.isSaudi ? "سعودي" : "غير سعودي"}</Td>
              <Td className="ltr-nums text-xs">{e.iban ?? <span className="text-amber-700">بلا آيبان</span>}</Td>
              <Td>
                <Badge tone={STATUS[e.status].tone}>{STATUS[e.status].label}</Badge>
              </Td>
              <EdgeCell tone={STATUS[e.status].tone} />
            </ClickRow>
          );
        })}
      </Table>
      </div>
      )}
    </>
  );
}
