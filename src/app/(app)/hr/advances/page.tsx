import Link from "next/link";
import { db } from "@/db";
import { CountedStatusTabs } from "@/components/desk-list";
import { statusCounts } from "@/lib/status-counts";
import * as s from "@/db/schema";
import { listHref } from "@/lib/doc-filters";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { cashAccounts } from "@/lib/invoices";
import { getHrSettings, listAdvanceRequests } from "@/lib/hr";
import { todayRiyadh } from "@/lib/dates";
import { parseDocFilter, type DocListParams } from "@/lib/doc-filters";
import { ADVANCE_REQUEST_STATUS } from "@/data/hr";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Badge, EmptyRow, Field, Input, PageHeader, Table, Td } from "@/components/ui";
import { RowCheck, SelectAll, SelectionTotal } from "@/components/row-selection";
import { DocToolbar } from "@/components/doc-toolbar";
import { approveAdvanceAction, bulkAdvances, rejectAdvanceAction } from "../actions";
import { fmt, Kpis } from "../ui";
import { PayrollTabs } from "../../payroll/tabs";
import { AccountField } from "@/components/account-field";
import { payFromTree, toAccountOptions } from "@/lib/lookups";
import { fmtDate } from "@/lib/format";
import { DocCards } from "@/components/doc-card";
import { DocCardFace, Facts, SheetActions, TapCard } from "@/components/list-card";

const BASE = "/hr/advances";
const BULK_FORM = "bulk-advances";
const STATUSES = Object.fromEntries(Object.entries(ADVANCE_REQUEST_STATUS).map(([k, v]) => [k, v.label]));

export default async function AdvanceRequestsPage({ searchParams }: { searchParams: Promise<DocListParams> }) {
  const user = await requirePermission("payroll", "view");
  const sp = await searchParams;
  const today = todayRiyadh();
  const df = parseDocFilter(sp, Object.keys(STATUSES), today);
  // تبويبات الحالة بعددها مثل شاشة الموظفين (طلب أحمد 2026-12-04)
  const counts = await statusCounts(db, s.commissionAdvanceRequests, s.commissionAdvanceRequests.status);
  const [settings, cashes, list, month] = await Promise.all([
    getHrSettings(db),
    cashAccounts(db),
    listAdvanceRequests(db, { q: df.q, status: df.status, from: df.from, to: df.to }),
    listAdvanceRequests(db, { from: `${today.slice(0, 7)}-01`, to: today }),
  ]);
  const canApprove = can(user.perms, "payroll", "approve");
  const pending = list.filter((x) => x.r.status === "pending");
  const day = Number(today.slice(8, 10));
  const isOpen = day >= settings.advanceOpenDay && day <= settings.advanceCloseDay;

  const cashSelect = (
    <AccountField name="cashAccountId" options={await toAccountOptions(cashes)} moreOptions={await payFromTree()} placeholder="اعتماد دون صرف (أو اختر الصندوق)" className="w-64" />
  );

  type Req = (typeof list)[number]["r"];
  const rowActions = (r: Req) => (
    <>
      <ActionForm action={approveAdvanceAction.bind(null, r.id)} resetOnSuccess={false} className="flex flex-wrap items-center gap-1.5">
        {r.source === "custody" ? <Input name="installment" inputMode="decimal" dir="ltr" placeholder={`القسط الشهري (${fmt(r.amount)})`} className="w-36" /> : cashSelect}
        <SubmitButton>اعتماد</SubmitButton>
      </ActionForm>
      <ActionForm action={rejectAdvanceAction.bind(null, r.id)} className="flex flex-wrap items-center gap-1.5">
        <Input name="reason" placeholder="سبب الرفض" className="w-28" />
        <SubmitButton variant="secondary">رفض</SubmitButton>
      </ActionForm>
    </>
  );

  return (
    <>
      <PageHeader
        title="الرواتب"
        description="الرقم CAR-سنة-تسلسل هو رقم طلب السائق. «معتمد – سلفة» يعني أنه اعتُمد فصار سلفة تُخصم من المسير (تظهر في «السلف»). الطلب يأتي من السائق فقط، والسلفة التي يعطيها المكتب تُسجَّل في «السلف». يطلب السائق من تطبيقه مقدم عمولة نقداً (في أيام الطلب وبحد شهري حسب فئته) أو سلفة من العهدة التي معه. مقدم العمولة يُستقطع كاملاً من مسير الشهر ويُصرف من الصندوق أو البنك. سلفة العهدة تُقيد على عهدة السائق (مدين سلف الموظفين، دائن عهدة السائق) وتُقسّط على الرواتب بالقسط الذي تحدده."
      />
      <PayrollTabs active="commission" />
      <Kpis
        items={[
          { label: "نافذة الطلب", value: `${settings.advanceOpenDay} – ${settings.advanceCloseDay}`, hint: `أيام الشهر التي يطلب فيها السائق · ${isOpen ? "مفتوحة اليوم" : "مغلقة اليوم"}`, href: "/settings/hr" },
          { label: "سقف الداخلي / الدولي", value: `${fmt(settings.advanceCapDomestic)} / ${fmt(settings.advanceCapInternational)}`, hint: "أقصى ما يطلبه السائق في الشهر", href: "/settings/hr" },
          { label: "مقدم العمولة هذا الشهر", value: fmt(month.filter((x) => x.r.status !== "rejected" && x.r.source !== "custody").reduce((t, x) => t + Number(x.r.amount), 0)) },
          { label: "بانتظار الاعتماد", value: pending.length, strong: true },
        ]}
      />

      <CountedStatusTabs label="حالة الطلب" statuses={STATUSES} counts={counts} active={df.status} attn={["pending"]} hrefFor={(k) => listHref(BASE, sp, { status: k, page: undefined, open: undefined })} />
      <DocToolbar base={BASE} params={sp} statuses={{}} allStatuses="كل الحالات" pay={false} views={false} sorts={{}} noun="طلب" exportName="طلبات-مقدم-العمولة" count={list.length} placeholder="ابحث بالرقم أو السائق" />

      {canApprove && pending.length > 0 && (
        <ActionForm id={BULK_FORM} action={bulkAdvances} className="mb-3 flex flex-wrap items-end gap-3 rounded-2xl bg-white px-4 py-2.5 shadow-sm">
          <SelectionTotal form={BULK_FORM} noun="طلب" />
          <Field label="صرف مقدم العمولة">{cashSelect}</Field>
          <span className="pb-2 text-xs text-gray-500">سلف العهدة تُقيد على عهدة السائق بقسط يساوي مبلغها</span>
          <SubmitButton variant="secondary">اعتماد المحدد</SubmitButton>
        </ActionForm>
      )}

      <DocCards empty="لا توجد طلبات بعد. يطلبها السائق من تبويب «رصيدي» في تطبيقه.">
        {list.map(({ r, name, commissionClass, advance }) => {
          const st = ADVANCE_REQUEST_STATUS[r.status];
          const kind = r.source === "custody" ? "سلفة من العهدة" : "مقدم عمولة";
          const pendingMine = r.status === "pending" && canApprove;
          return (
            <TapCard
              key={r.id}
              tone={st.tone}
              label={`الطلب ${r.number}`}
              face={
                <DocCardFace
                  number={
                    pendingMine ? (
                      <span className="inline-flex items-center gap-2">
                        <RowCheck form={BULK_FORM} id={r.id} amount={r.amount} />
                        {r.number}
                      </span>
                    ) : (
                      r.number
                    )
                  }
                  status={st}
                  date={fmtDate(r.requestDate)}
                  party={name}
                  meta={
                    <>
                      <span>{kind}</span>
                      <span>{commissionClass === "international" ? "دولي" : "داخلي"}</span>
                    </>
                  }
                  amount={fmt(r.amount)}
                  next={pendingMine ? "تنتظر اعتمادك" : null}
                />
              }
              header={<DocCardFace number={r.number} status={st} party={name} />}
              details={
                <>
                  <Facts
                    items={[
                      ["التاريخ", fmtDate(r.requestDate)],
                      ["المبلغ", <span key="a" className="ltr-nums font-semibold">{fmt(r.amount)}</span>],
                      ["النوع", kind],
                      ["الفئة", commissionClass === "international" ? "دولي" : "داخلي"],
                      ...(r.notes ? ([["ملاحظة", r.notes]] as [string, React.ReactNode][]) : []),
                      ...(advance ? ([["السلفة", <Link key="adv" href="/payroll/advances" className="ltr-nums text-brand-700 underline">{advance}</Link>]] as [string, React.ReactNode][]) : []),
                    ]}
                  />
                  {r.rejectReason && <p className="mt-3 text-sm text-red-600">سبب الرفض: {r.rejectReason}</p>}
                </>
              }
              footer={pendingMine ? <SheetActions>{rowActions(r)}</SheetActions> : undefined}
            />
          );
        })}
      </DocCards>
      <div className="max-md:hidden">
      <Table head={[canApprove && pending.length ? <SelectAll key="all" form={BULK_FORM} /> : "", "الرقم", "التاريخ", "السائق", "النوع", "المبلغ", "ملاحظة", "الحالة", ""]}>
        {list.length === 0 && <EmptyRow cols={9}>لا توجد طلبات بعد. يطلبها السائق من تبويب «رصيدي» في تطبيقه.</EmptyRow>}
        {list.map(({ r, name, commissionClass, advance }) => (
          <tr key={r.id} className="transition hover:bg-brand-50/40">
            <Td>{canApprove && r.status === "pending" && <RowCheck form={BULK_FORM} id={r.id} amount={r.amount} />}</Td>
            <Td className="ltr-nums font-medium whitespace-nowrap text-brand-700">{r.number}</Td>
            <Td className="ltr-nums whitespace-nowrap">{fmtDate(r.requestDate)}</Td>
            <Td className="font-medium">{name}</Td>
            <Td>
              {r.source === "custody" ? <Badge tone="blue">سلفة من العهدة</Badge> : "مقدم عمولة"}
              <div className="text-xs text-gray-400">{commissionClass === "international" ? "دولي" : "داخلي"}</div>
            </Td>
            <Td className="ltr-nums font-semibold">{fmt(r.amount)}</Td>
            <Td>
              {r.notes}
              {r.rejectReason && <div className="text-xs text-red-600">سبب الرفض: {r.rejectReason}</div>}
            </Td>
            <Td>
              <Badge tone={ADVANCE_REQUEST_STATUS[r.status].tone}>{ADVANCE_REQUEST_STATUS[r.status].label}</Badge>
              {advance && (
                <Link href="/payroll/advances" className="ltr-nums mt-1 block text-xs text-brand-700 hover:underline">
                  {advance}
                </Link>
              )}
            </Td>
            <Td>
              {r.status === "pending" && canApprove && <div className="flex flex-wrap items-center gap-2">{rowActions(r)}</div>}
            </Td>
          </tr>
        ))}
      </Table>
      </div>
    </>
  );
}
