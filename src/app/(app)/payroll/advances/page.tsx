import { and, asc, desc, eq, ne } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { cashAccounts } from "@/lib/invoices";
import { todayRiyadh } from "@/lib/dates";
import { ADVANCE_STATUS } from "@/data/payroll";
import { YES_NO } from "@/data/operations";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { SheetEditor } from "@/components/sheet-editor";
import { DocSheet, type DocSheetRow } from "@/components/doc-sheet";
import { Badge, Card, EmptyRow, Input, PageHeader, Table, Td } from "@/components/ui";
import { PayrollTabs } from "../tabs";
import { deleteAdvanceAction, payAdvanceAction, revertAdvanceAction, saveAdvanceSheet, saveAdvances } from "../actions";
import { fmt } from "@/lib/format";
import { AccountField } from "@/components/account-field";
import { payFromTree, toAccountOptions } from "@/lib/lookups";
import { AdvancePanel, HrAddBar } from "../../hr/panels";
import { CountedStatusTabs, EdgeCell, NumDateCell } from "@/components/desk-list";
import { statusCounts } from "@/lib/status-counts";
import Link from "next/link";

const BASE = "/payroll/advances";

export default async function AdvancesPage({ searchParams }: { searchParams: Promise<{ new?: string; view?: string; add?: string; employee?: string; status?: string }> }) {
  const user = await requirePermission("payroll", "view");
  const sp = await searchParams;
  const employeeId = Number(sp.employee) || 0;
  const canCreate = can(user.perms, "payroll", "create");
  const canEdit = can(user.perms, "payroll", "update");
  const view = sp.view === "sheet" && canEdit ? "sheet" : "table";
  const keep = (["employee", "status"] as const).map((k) => (sp[k] ? `&${k}=${encodeURIComponent(sp[k]!)}` : "")).join("");
  const [employees, cashes, list] = await Promise.all([
    db.select({ id: s.employees.id, name: s.employees.nameAr }).from(s.employees).where(ne(s.employees.status, "terminated")).orderBy(asc(s.employees.nameAr)),
    cashAccounts(db),
    db
      .select({ a: s.employeeAdvances, name: s.employees.nameAr, cash: s.accounts.nameAr })
      .from(s.employeeAdvances)
      .innerJoin(s.employees, eq(s.employees.id, s.employeeAdvances.employeeId))
      .leftJoin(s.accounts, eq(s.accounts.id, s.employeeAdvances.cashAccountId))
      .where(employeeId ? and(eq(s.employeeAdvances.employeeId, employeeId)) : undefined)
      .orderBy(desc(s.employeeAdvances.advanceDate), desc(s.employeeAdvances.id))
      .limit(300),
  ]);
  const [cashOpts, tree] = await Promise.all([toAccountOptions(cashes), payFromTree()]);
  // تبويبات الحالة بعددها مثل شاشة الموظفين (طلب أحمد 2026-12-04)؛ المتبقي يبقى لكل السلف
  const status = sp.status && sp.status in ADVANCE_STATUS ? sp.status : undefined;
  const counts = await statusCounts(db, s.employeeAdvances, s.employeeAdvances.status, employeeId ? eq(s.employeeAdvances.employeeId, employeeId) : undefined);
  const shown = status ? list.filter((x) => x.a.status === status) : list;
  const tabHref = (k?: string) => {
    const q = new URLSearchParams();
    if (employeeId) q.set("employee", String(employeeId));
    if (k) q.set("status", k);
    const qs = q.toString();
    return qs ? `${BASE}?${qs}` : BASE;
  };
  const employeeOpts = employees.map((e) => ({ value: String(e.id), label: e.name }));
  const live = shown;
  const totals = live.reduce((t, x) => ({ amount: t.amount + Number(x.a.amount), repaid: t.repaid + Number(x.a.repaidAmount) }), { amount: 0, repaid: 0 });
  const outstanding = list.filter((x) => x.a.status === "paid").reduce((t, x) => t + Number(x.a.amount) - Number(x.a.repaidAmount), 0);

  return (
    <>
      <PageHeader
        title="الرواتب"
        description="السلفة (ومنها مقدم العمولة للسائق) تُصرف من صندوق أو بنك على حساب سلف الموظفين، ويُستقطع قسطها تلقائياً في مسير كل شهر حتى تُسدد."
      >
        <div className="flex flex-wrap items-center gap-3">
          <div className="rounded-2xl bg-white px-4 py-3 text-sm shadow-sm">
            المتبقي على {employeeId ? (list[0]?.name ?? "الموظف") : "الموظفين"}: <span className="ltr-nums font-semibold text-brand-900">{fmt(outstanding)}</span> ر.س
          </div>
          <HrAddBar base={BASE} label="سلفة" view={view} canCreate={canCreate} canEdit={canEdit} keep={keep} />
        </div>
      </PageHeader>
      {sp.new === "1" && canCreate && <AdvancePanel closeHref={BASE} />}
      <PayrollTabs active="advances" />
      {employeeId > 0 && (
        <p className="mb-4 text-sm text-gray-600">
          سلف {list[0]?.name ?? "الموظف"} فقط.{" "}
          <Link href={BASE} className="text-brand-700 underline">
            كل السلف
          </Link>
        </p>
      )}
      {sp.add === "1" && canCreate && (
        <Card title="إدخال جماعي: سلف" className="mb-6">
          <SheetEditor
            templateName="السلف"
            action={saveAdvances}
            initialRows={3}
            columns={[
              { key: "date", label: "التاريخ", type: "date", placeholder: todayRiyadh() },
              { key: "employeeId", label: "الموظف", type: "select", required: true, options: employeeOpts, width: "12rem" },
              { key: "amount", label: "المبلغ", type: "number", required: true, width: "7rem" },
              { key: "installment", label: "القسط الشهري", type: "number", width: "7rem", placeholder: "كامل المبلغ" },
              { key: "writtenConsent", label: "موافقة خطية", type: "select", options: YES_NO, width: "6rem", placeholder: "لا" },
              { key: "notes", label: "ملاحظة", width: "16rem", placeholder: "مقدم عمولة" },
            ]}
          />
        </Card>
      )}
      <CountedStatusTabs label="حالة السلف" statuses={Object.fromEntries(Object.entries(ADVANCE_STATUS).map(([k, v]) => [k, v.label]))} counts={counts} active={status} attn={["pending"]} hrefFor={tabHref} />
      {view === "sheet" ? (
        <DocSheet
          action={saveAdvanceSheet}
          emptyText={status ? "لا توجد سلف بهذه الحالة" : "لا توجد سلف"}
          openLabel="عرضها في الجدول"
          addRows={canCreate ? { label: "سلفة جديدة", defaults: { date: todayRiyadh() } } : undefined}
          columns={[
            { key: "status", label: "الحالة", type: "badge", width: "8rem" },
            { key: "number", label: "الرقم", ltr: true, width: "8rem" },
            { key: "date", label: "التاريخ", type: "date", editable: true, width: "8.5rem" },
            { key: "employeeId", label: "الموظف", type: "select", editable: true, options: employeeOpts, width: "12rem" },
            { key: "amount", label: "المبلغ", type: "number", editable: true, width: "7rem" },
            { key: "installment", label: "القسط الشهري", type: "number", editable: true, width: "7rem" },
            { key: "writtenConsent", label: "موافقة خطية", type: "select", editable: true, options: YES_NO, width: "6rem" },
            { key: "notes", label: "ملاحظة", editable: true, width: "16rem" },
          ]}
          rows={shown.map(({ a }): DocSheetRow => ({
            id: a.id,
            href: tabHref(a.status),
            editable: a.status === "pending",
            cells: { number: a.number, date: a.advanceDate, employeeId: String(a.employeeId), amount: a.amount, installment: a.installment, writtenConsent: a.writtenConsent ? "yes" : "no", notes: a.notes ?? "" },
            badges: { status: { label: ADVANCE_STATUS[a.status].label, tone: ADVANCE_STATUS[a.status].tone } },
          }))}
        />
      ) : (
      <Table head={["الرقم", "الموظف", "المبلغ", "القسط", "المسدد", "المتبقي", "الحالة", "", ""]}>
        {shown.length === 0 && <EmptyRow cols={9}>{status ? "لا توجد سلف بهذه الحالة" : "لا توجد سلف"}</EmptyRow>}
        {shown.map(({ a, name, cash }) => (
          <tr key={a.id}>
            <NumDateCell number={a.number} date={a.advanceDate} />
            <Td className="font-medium">
              {name}
              {a.notes && (
                <span className="block max-w-[16rem] truncate text-xs font-normal text-gray-500 print:overflow-visible print:whitespace-normal" title={a.notes}>
                  {a.notes}
                </span>
              )}
            </Td>
            <Td className="ltr-nums">{fmt(a.amount)}</Td>
            <Td className="ltr-nums">
              {fmt(a.installment)}
              <div className="text-xs text-gray-500">{a.writtenConsent ? "بموافقة خطية" : "دون موافقة: حتى 10% من الأجر"}</div>
            </Td>
            <Td className="ltr-nums">{fmt(a.repaidAmount)}</Td>
            <Td className="ltr-nums font-semibold">{fmt(Number(a.amount) - Number(a.repaidAmount))}</Td>
            <Td>
              <Badge tone={ADVANCE_STATUS[a.status].tone}>{ADVANCE_STATUS[a.status].label}</Badge>
              {cash && <div className="mt-1 text-xs text-gray-500">صُرفت من {cash}</div>}
            </Td>
            <Td>
              <div className="flex flex-wrap gap-2">
                {a.status === "pending" && can(user.perms, "payroll", "approve") && (
                  <ActionForm action={payAdvanceAction.bind(null, a.id)} resetOnSuccess={false} className="flex gap-1">
                    <AccountField name="cashAccountId" options={cashOpts} moreOptions={tree} placeholder="من صندوق / بنك" className="w-56" />
                    <SubmitButton>صرف</SubmitButton>
                  </ActionForm>
                )}
                {a.status === "pending" && can(user.perms, "payroll", "delete") && (
                  <ActionForm action={deleteAdvanceAction.bind(null, a.id)} className="flex gap-1">
                    <Input name="reason" placeholder="سبب الحذف" className="w-28" />
                    <SubmitButton variant="secondary">حذف</SubmitButton>
                  </ActionForm>
                )}
                {a.status === "paid" && Number(a.repaidAmount) === 0 && can(user.perms, "payroll", "revert") && (
                  <ActionForm action={revertAdvanceAction.bind(null, a.id)} resetOnSuccess={false}>
                    <SubmitButton variant="secondary">إلغاء الصرف</SubmitButton>
                  </ActionForm>
                )}
              </div>
            </Td>
            <EdgeCell tone={ADVANCE_STATUS[a.status].tone} />
          </tr>
        ))}
        {live.length > 0 && (
          <tr className="bg-[#f7faf9] font-semibold">
            <Td>الإجمالي</Td>
            <Td className="text-xs font-normal text-gray-500">{shown.length} سلفة</Td>
            <Td className="ltr-nums">{fmt(totals.amount)}</Td>
            <Td />
            <Td className="ltr-nums">{fmt(totals.repaid)}</Td>
            <Td className="ltr-nums">{fmt(totals.amount - totals.repaid)}</Td>
            <Td />
            <Td />
            <Td />
          </tr>
        )}
      </Table>
      )}
    </>
  );
}
