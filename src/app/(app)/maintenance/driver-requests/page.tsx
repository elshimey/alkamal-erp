import Link from "next/link";
import { db } from "@/db";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { driverMaintenanceRequests, type DriverRequestStatus } from "@/lib/maintenance";
import { listAttachments } from "@/lib/attachments";
import { customListOptions } from "@/lib/custom-lists";
import { cashAccounts } from "@/lib/invoices";
import { supplierOptions } from "@/lib/purchases";
import { fmtDate } from "@/lib/format";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { ConfirmSubmit } from "@/components/confirm-submit";
import { Badge, EmptyRow, Field, Input, PageHeader, Table, Td } from "@/components/ui";
import { ClickRow } from "@/components/click-row";
import { DeskDrawer } from "@/components/desk-drawer";
import { EdgeCell, NextStepCell, NumDateCell, StatusCell, StatusTabs, Sub } from "@/components/desk-list";
import { DocCard, DocCards, Plate, SheetFacts, SheetMoney } from "@/components/doc-card";
import { MobileSheet } from "@/components/mobile-sheet";
import { MaintenanceTabs } from "../tabs";
import { approveDriverRequest, rejectDriverRequest, revertDriverRequest } from "../actions";
import { ReviewForm } from "./review-form";
import { payFromTree, toAccountOptions } from "@/lib/lookups";

const BASE = "/maintenance/driver-requests";
const fmt = (v: number) => v.toLocaleString("en", { maximumFractionDigits: 2 });
const STATUS: Record<DriverRequestStatus, { label: string; tone: "amber" | "green" | "red" | "gray" }> = {
  pending: { label: "بانتظار الاعتماد", tone: "amber" },
  approved: { label: "معتمد", tone: "green" },
  rejected: { label: "مرفوض", tone: "red" },
  voided: { label: "ألغاه السائق", tone: "gray" },
};
const isStatus = (v?: string): v is DriverRequestStatus => !!v && v in STATUS;

export default async function DriverRequestsPage({ searchParams }: { searchParams: Promise<{ status?: string; open?: string }> }) {
  const user = await requirePermission("maintenance", "view");
  const sp = await searchParams;
  // يفتح على ما ينتظر الاعتماد؛ «all» يعرض الكل
  const status = sp.status === "all" ? undefined : isStatus(sp.status) ? sp.status : "pending";
  const [list, all] = await Promise.all([driverMaintenanceRequests(db, { status }), driverMaintenanceRequests(db, {}, 2000)]);
  const counts = Object.fromEntries(Object.keys(STATUS).map((k) => [k, all.filter((x) => x.e.status === k).length])) as Record<DriverRequestStatus, number>;
  const photos = new Map((await listAttachments(db, "expenses", list.map((r) => r.e.id))).map((a) => [a.entityId, a.id]));
  const canApprove = can(user.perms, "maintenance", "approve");
  const open = list.find((x) => x.e.id === Number(sp.open)) ?? null;
  const [kinds, suppliers, cashes] = open && open.e.status === "pending" && canApprove ? await Promise.all([customListOptions(db, "maintenance_kind"), supplierOptions(db), cashAccounts(db)]) : [[], [], []];
  const href = (p: { status?: string; open?: number }) => {
    const q = new URLSearchParams();
    const st = p.status ?? sp.status;
    if (st) q.set("status", st);
    if (p.open) q.set("open", String(p.open));
    return `${BASE}${q.size ? `?${q}` : ""}`;
  };
  const total = (e: (typeof list)[number]["e"]) => Number(e.amount) + Number(e.vatAmount);

  const empty = `لا توجد طلبات ${status ? `«${STATUS[status].label}»` : ""}`;
  const docHeader = open && (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-display text-lg font-semibold text-brand-900">
          طلب صيانة <span className="ltr-nums">{open.e.number}</span>
        </span>
        <Badge tone={STATUS[open.e.status].tone}>{STATUS[open.e.status].label}</Badge>
      </div>
      <p className="mt-0.5 truncate text-sm text-gray-600">
        {open.driver ?? "—"} · {open.plate ?? "—"}
      </p>
    </>
  );
  const docBody = open && (
    <>
      <SheetFacts
        items={[
          ["التاريخ", <span key="d" className="ltr-nums">{fmtDate(open.e.expenseDate)}</span>],
          ["البيان", open.e.description],
          ["أمر الصيانة", open.order ? <Link key="o" href={`/maintenance/${open.e.maintenanceOrderId}`} className="ltr-nums text-brand-700 underline">{open.order}</Link> : "—"],
          ["القيد", open.entry ? <span key="j" className="ltr-nums">{open.entry}</span> : "—"],
        ]}
      />
      <SheetMoney lines={[["المبلغ", fmt(Number(open.e.amount))], ["الضريبة", fmt(Number(open.e.vatAmount))]]} total={["الإجمالي", `${fmt(total(open.e))} SAR`]} />
      {open.e.rejectReason && <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">سبب الرفض: {open.e.rejectReason}</p>}
      {photos.has(open.e.id) && (
        <a href={`/files/${photos.get(open.e.id)}`} target="_blank" rel="noreferrer" className="mt-4 block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/files/${photos.get(open.e.id)}`} loading="lazy" decoding="async" alt="صورة الفاتورة" className="max-h-64 w-full rounded-lg border border-gray-200 object-contain" />
        </a>
      )}
      {open.e.status === "pending" && canApprove && (
        <div className="mt-5 rounded-2xl border border-gray-200 bg-white p-4">
          <ReviewForm
            action={approveDriverRequest.bind(null, open.e.id)}
            kinds={kinds}
            defaultKind={open.e.driverKind === "tires" ? "tires" : "mechanical"}
            suppliers={suppliers}
            cashes={await toAccountOptions(cashes)}
            moreCashes={await payFromTree()}
            reportedPayer={open.e.reportedPayer}
          />
          <details className="mt-4 border-t border-gray-100 pt-3">
            <summary className="cursor-pointer text-sm text-red-700">رفض الطلب</summary>
            <ActionForm action={rejectDriverRequest.bind(null, open.e.id)} className="mt-2 flex flex-wrap items-end gap-2">
              <Field label="سبب الرفض (يصل للسائق)">
                <Input name="reason" required className="w-64" />
              </Field>
              <SubmitButton>رفض</SubmitButton>
            </ActionForm>
          </details>
        </div>
      )}
      {open.e.status === "approved" && canApprove && (
        <ActionForm action={revertDriverRequest.bind(null, open.e.id)} resetOnSuccess={false} className="mt-4">
          <input type="hidden" name="op" />
          <ConfirmSubmit op="revert" danger title={`إرجاع الطلب ${open.e.number}`} text={`يلغي القيد${open.order ? " ويحذف أمر الصيانة الذي أُنشئ له" : ""}، ويعود الطلب «بانتظار الاعتماد».`} submit="إرجاع">
            إرجاع لبانتظار الاعتماد
          </ConfirmSubmit>
        </ActionForm>
      )}
    </>
  );

  return (
    <>
      <PageHeader
        title="الصيانة"
        description="ما يرفعه السائقون من الطريق (صيانة أو إطارات) بصورة الفاتورة والمبلغ. عند الاعتماد تختار نوع الصيانة ومن دفع: عهدة السائق، أو صندوق الشركة، أو دين على الورشة (يُنشأ له أمر صيانة خارجي)."
      />
      <MaintenanceTabs active="driver" badges={{ driver: counts.pending }} />

      <StatusTabs
        label="حالة طلبات صيانة السائقين"
        tabs={[
          ...(Object.keys(STATUS) as DriverRequestStatus[]).map((k) => ({ key: k, label: STATUS[k].label, count: counts[k], attn: k === "pending", href: href({ status: k }), active: status === k })),
          { key: "all", label: "الكل", count: all.length, href: href({ status: "all" }), active: !status },
        ]}
      />

      <div className="md:hidden">
        <DocCards empty={empty}>
          {list.map(({ e, plate, driver, kind }) => (
            <DocCard
              key={e.id}
              href={href({ open: e.id })}
              number={e.number}
              status={STATUS[e.status]}
              date={e.expenseDate}
              party={driver ?? "—"}
              meta={
                <>
                  {plate && <Plate>{plate}</Plate>}
                  <span>{kind ?? (e.driverKind === "tires" ? "إطارات" : "صيانة")}</span>
                </>
              }
              amount={fmt(total(e))}
              currency="SAR"
              next={e.status === "pending" && canApprove ? "راجعه" : null}
              active={e.id === open?.e.id}
            />
          ))}
        </DocCards>
      </div>
      <div className="max-md:hidden">
        <Table head={["الطلب", "السائق والمركبة", "النوع والفاتورة", "المبلغ", "الحالة", "الخطوة التالية", ""]}>
          {list.length === 0 && <EmptyRow cols={7}>{empty}</EmptyRow>}
          {list.map(({ e, plate, driver, kind, order }) => {
            const go = href({ open: e.id });
            return (
              <ClickRow key={e.id} href={go} className={`transition hover:bg-brand-50/40 ${e.id === open?.e.id ? "bg-brand-50/70" : ""}`}>
                <NumDateCell number={e.number} date={e.expenseDate} href={go} />
                <Td>
                  <span className="text-gray-800">{driver ?? "—"}</span>
                  {plate && (
                    <Sub>
                      <Plate>{plate}</Plate>
                    </Sub>
                  )}
                </Td>
                <Td>
                  {kind ?? (e.driverKind === "tires" ? "إطارات" : "صيانة")}
                  <Sub>
                    {photos.has(e.id) ? (
                      <a href={`/files/${photos.get(e.id)}`} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">
                        📷 صورة الفاتورة
                      </a>
                    ) : (
                      "بلا صورة"
                    )}
                  </Sub>
                </Td>
                <Td className="whitespace-nowrap">
                  <span className="ltr-nums font-display font-semibold text-asphalt-900">{fmt(total(e))}</span> <span className="text-xs text-gray-400">SAR</span>
                </Td>
                <StatusCell status={STATUS[e.status]} sub={order ? `أمر ${order}` : null} />
                <NextStepCell {...(e.status === "pending" ? (canApprove ? { href: go, label: "راجعه", go: true } : { note: "ينتظر الاعتماد" }) : { note: e.status === "approved" ? "اكتمل" : STATUS[e.status].label })} />
                <EdgeCell tone={STATUS[e.status].tone} />
              </ClickRow>
            );
          })}
        </Table>
      </div>

      {open && (
        <>
          <MobileSheet closeHref={href({})} label={`مراجعة الطلب ${open.e.number}`} header={docHeader}>
            {docBody}
          </MobileSheet>
          <DeskDrawer closeHref={href({})} label={`مراجعة الطلب ${open.e.number}`} header={docHeader}>
            {docBody}
          </DeskDrawer>
        </>
      )}
    </>
  );
}
