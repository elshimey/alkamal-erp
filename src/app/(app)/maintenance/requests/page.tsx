import Link from "next/link";
import { fmtDate } from "@/lib/format";
import { db } from "@/db";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { driverOptions, vehicleOptions } from "@/lib/lookups";
import { getCompany, getInvoiceTemplate } from "@/lib/company";
import { listRequests, requestDoc, type RequestFilter } from "@/lib/maintenance";
import { listAttachments } from "@/lib/attachments";
import { listHref, parseDocFilter, type DocListParams } from "@/lib/doc-filters";
import { todayRiyadh } from "@/lib/dates";
import { BREAKDOWN_APPROVAL_LIMIT, BREAKDOWN_STATUS, MAINTENANCE_STATUS, PRIORITIES, type BreakdownStatus } from "@/data/maintenance";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { BulkPdfButton } from "@/components/bulk-pdf";
import { DocToolbar } from "@/components/doc-toolbar";
import { Icon } from "@/components/icons";
import { AddModeBar, ListActions } from "@/components/list-actions";
import { BreakdownRequestDocument } from "@/components/maintenance-document";
import { RowCheck, SelectAll, SelectionGate, SelectionTotal } from "@/components/row-selection";
import type { MenuItem } from "@/components/actions-menu";
import { ClickRow } from "@/components/click-row";
import { DeskDrawer } from "@/components/desk-drawer";
import { BulkBar, EdgeCell, NextStepCell, NumDateCell, StatusCell, StatusTabs, Sub } from "@/components/desk-list";
import { DocCard, DocCards, Plate, SheetFacts, sheetBtn, sheetPrimary } from "@/components/doc-card";
import { MobileSheet } from "@/components/mobile-sheet";
import { SheetEditor } from "@/components/sheet-editor";
import { Badge, Card, EmptyRow, Input, PageHeader, Select, Table, Td } from "@/components/ui";
import { RequestPanel } from "../request-panel";
import { MaintenanceTabs } from "../tabs";
import { approveRequest, approveRequestWithNote, bulkRequests, rejectRequest, reviewRequest, saveRequests } from "../actions";

const fmt = (v: string | number) => Number(v).toLocaleString("en", { maximumFractionDigits: 2 });
const BASE = "/maintenance/requests";
const BULK_FORM = "bulk-requests";
const STATUSES = Object.fromEntries(Object.entries(BREAKDOWN_STATUS).map(([k, v]) => [k, v.label]));
const SORTS = {};
type Params = DocListParams & { vehicle?: string; priority?: string; new?: string; add?: string };

export default async function BreakdownRequestsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const user = await requirePermission("maintenance", "view");
  const sp = await searchParams;
  const today = todayRiyadh();
  const df = parseDocFilter(sp, Object.keys(STATUSES), today);
  const filter: RequestFilter = {
    q: df.q,
    from: df.from,
    to: df.to,
    status: df.status as BreakdownStatus | undefined,
    vehicleId: Number(sp.vehicle) || undefined,
    priority: sp.priority && sp.priority in PRIORITIES ? (sp.priority as keyof typeof PRIORITIES) : undefined,
  };
  const openId = Number(sp.open) || null;
  const [vehicles, drivers, list, openDoc, company, template] = await Promise.all([
    vehicleOptions(),
    driverOptions(),
    listRequests(db, filter),
    openId ? requestDoc(db, openId) : Promise.resolve(null),
    getCompany(db),
    getInvoiceTemplate(db),
  ]);
  // صورة المشكلة التي رفعها السائق مع طلب الصيانة
  const photoOf = new Map<number, number>();
  for (const a of await listAttachments(db, "breakdown_requests", list.map((x) => x.r.id))) if (!photoOf.has(a.entityId)) photoOf.set(a.entityId, a.id);
  const canCreate = can(user.perms, "maintenance", "create");
  const canReview = can(user.perms, "maintenance", "update");
  const canApprove = can(user.perms, "maintenance", "approve");
  const actionable = (st: BreakdownStatus, hasOrder: boolean) => (st === "pending_supervisor" && canReview) || (st === "pending_approval" && canApprove) || (st === "approved" && !hasOrder && canCreate);
  const selectable = list.filter(({ r, order }) => actionable(r.status, !!order?.id));
  const urgent = list.filter(({ r }) => r.priority === "urgent" && !["completed", "rejected"].includes(r.status)).length;

  const counts = new Map<string, number>();
  // العدادات من القائمة دون فلتر الحالة، فتبقى أرقام التبويبات ثابتة عند التنقل بينها
  for (const { r } of filter.status ? await listRequests(db, { ...filter, status: undefined }) : list) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  const empty = filter.q || filter.status || filter.from || filter.vehicleId ? "لا توجد بلاغات بهذه الشروط" : "لا توجد بلاغات أعطال بعد";
  const nextLabel = (st: BreakdownStatus, hasOrder: boolean) =>
    st === "pending_supervisor" && canReview ? "راجعه" : st === "pending_approval" && canApprove ? "اعتمده" : st === "approved" && !hasOrder && canCreate ? "أنشئ أمر صيانة" : null;
  type R = (typeof list)[number]["r"];
  const rowNext = (r: R, hasOrder: boolean, open: string): { item?: MenuItem; label?: string; go?: boolean; note?: string; href?: string } => {
    if (r.status === "pending_supervisor") return canReview ? { href: open, label: "راجعه", go: true } : { note: "بانتظار المشرف" };
    if (r.status === "pending_approval")
      return canApprove ? { item: { label: "اعتمده", action: approveRequest.bind(null, r.id), confirm: { title: `اعتماد البلاغ ${r.number}`, text: "يصبح البلاغ معتمداً جاهزاً لأمر صيانة.", submit: "اعتماد" } }, go: true } : { note: "بانتظار الاعتماد" };
    if (r.status === "approved" && !hasOrder) return canCreate ? { href: `/maintenance?new=1&vehicle=${r.vehicleId}&request=${r.id}`, label: "أنشئ أمر صيانة", go: true } : { note: "معتمد" };
    if (r.status === "rejected") return { note: "مرفوض" };
    return { note: r.status === "completed" ? "اكتمل" : "في الورشة" };
  };
  const drawerBtn = "inline-flex h-10 items-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 text-sm text-gray-700 shadow-sm hover:bg-gray-50";
  const goBtn = "inline-flex h-10 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-brand-900 shadow-sm hover:bg-brand-500";
  const docHeader = openDoc && (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-display text-lg font-semibold text-brand-900">
          بلاغ عطل <span className="ltr-nums">{openDoc.r.number}</span>
        </span>
        <Badge tone={BREAKDOWN_STATUS[openDoc.r.status].tone}>{BREAKDOWN_STATUS[openDoc.r.status].label}</Badge>
      </div>
      <p className="mt-0.5 line-clamp-1 text-sm text-gray-600">{openDoc.r.description}</p>
    </>
  );
  const docFacts = openDoc && (
    <SheetFacts
      items={[
        ["التاريخ", <span key="d" className="ltr-nums">{fmtDate(openDoc.r.reportDate)}</span>],
        ["الأولوية", PRIORITIES[openDoc.r.priority].label],
        ["التكلفة التقديرية", openDoc.r.estimatedCost != null ? <span key="c" className="ltr-nums">{fmt(openDoc.r.estimatedCost)} SAR</span> : "—"],
        ["أمر الصيانة", openDoc.order?.id ? <Link key="o" href={`/maintenance?open=${openDoc.order.id}`} className="ltr-nums text-brand-700 underline">{openDoc.order.number}</Link> : "—"],
      ]}
    />
  );
  const docActions = (btn: string, primary: string) =>
    openDoc && (
      <>
        {openDoc.r.status === "pending_supervisor" && canReview && (
          <ActionForm
            action={reviewRequest.bind(null, openDoc.r.id)}
            resetOnSuccess={false}
            className="flex flex-wrap items-center gap-2"
            confirm={{
              text: `مراجعة البلاغ ${openDoc.r.number} (${openDoc.plate ?? ""}): ${openDoc.r.description}. التكلفة التي كتبتها حتى ${BREAKDOWN_APPROVAL_LIMIT.toLocaleString("en")} ر.س تعتمده مباشرة، وما فوقها يذهب لاعتماد المدير. هل تريد المتابعة؟`,
              yes: "نعم، راجعه",
            }}
          >
            <Input name="estimatedCost" type="number" min={0} required placeholder="التكلفة التقديرية" defaultValue={openDoc.r.estimatedCost ?? ""} className="w-36" />
            <Input name="note" placeholder="ملاحظة المراجعة (اختياري)" className="w-48" />
            <SubmitButton className={primary}>مراجعة المشرف</SubmitButton>
          </ActionForm>
        )}
        {openDoc.r.status === "pending_approval" && canApprove && (
          <ActionForm
            action={approveRequestWithNote.bind(null, openDoc.r.id)}
            resetOnSuccess={false}
            className="flex flex-wrap items-center gap-2"
            confirm={{ text: `اعتماد البلاغ ${openDoc.r.number} (${openDoc.plate ?? ""}) بتكلفة تقديرية ${fmt(openDoc.r.estimatedCost ?? 0)} ر.س: ${openDoc.r.description}. يصبح جاهزاً لأمر صيانة.`, yes: "نعم، اعتمده" }}
          >
            <Input name="note" placeholder="ملاحظة الاعتماد (اختياري)" className="w-48" />
            <SubmitButton className={primary}>اعتماد المدير</SubmitButton>
          </ActionForm>
        )}
        {openDoc.r.status === "approved" && !openDoc.order?.id && canCreate && (
          <Link href={`/maintenance?new=1&vehicle=${openDoc.r.vehicleId}&request=${openDoc.r.id}`} className={primary}>
            إنشاء أمر صيانة
          </Link>
        )}
        <Link href={`/print/breakdowns?ids=${openDoc.r.id}`} target="_blank" className={btn}>
          <Icon name="printer" className="size-4" />
          طباعة
        </Link>
        {["pending_supervisor", "pending_approval", "approved"].includes(openDoc.r.status) && !openDoc.order?.id && canReview && (
          <ActionForm action={rejectRequest.bind(null, openDoc.r.id)} className="flex items-center gap-2">
            <Input name="reason" placeholder="سبب الرفض" className="w-36" />
            <SubmitButton variant="secondary">رفض</SubmitButton>
          </ActionForm>
        )}
      </>
    );
  const listParams = { ...sp, new: undefined, add: undefined };
  const description = `بلاغ العطل من السائق أو المكتب. يراجعه المشرف ويعتمده إن كانت تكلفته حتى ${BREAKDOWN_APPROVAL_LIMIT.toLocaleString("en")} ر.س، وما فوقها يعتمده المدير، ثم يتحول إلى أمر صيانة.`;

  if (sp.add === "1" && canCreate)
    return (
      <>
        <PageHeader title="الصيانة" description={description} />
        <AddModeBar backHref={BASE} backLabel="بلاغات الأعطال" title="تسجيل بلاغات جماعي" />
        <Card className="mb-6">
          <SheetEditor
            templateName="طلبات العطل"
            action={saveRequests}
            initialRows={4}
            columns={[
              { key: "date", label: "التاريخ", type: "date", placeholder: today },
              { key: "vehicleId", label: "المركبة", type: "select", required: true, options: vehicles, width: "9rem", create: "vehicle", autoDriver: { key: "driverId", dateKey: "date" } },
              { key: "driverId", label: "السائق", type: "select", options: drivers, width: "10rem", autoVehicle: { key: "vehicleId", dateKey: "date" } },
              { key: "description", label: "وصف العطل", required: true, width: "20rem" },
              { key: "priority", label: "الأولوية", type: "select", options: Object.entries(PRIORITIES).map(([value, p]) => ({ value, label: p.label })), width: "7rem", placeholder: "عادية" },
              { key: "estimatedCost", label: "التكلفة التقديرية", type: "number", width: "8rem" },
            ]}
          />
          <p className="mt-2 text-xs text-gray-500">اكتب أو الصق من Excel عدة بلاغات معاً؛ الصف المخالف يبقى في الشيت مع سبب رفضه.</p>
        </Card>
      </>
    );

  return (
    <>
      <PageHeader title="الصيانة" description={description}>
        <ListActions
          newHref={canCreate && listHref(BASE, { ...listParams, open: undefined, new: "1" } as Params, {})}
          newLabel="بلاغ عطل جديد"
          addHref={canCreate && `${BASE}?add=1`}
          addLabel="تسجيل بلاغات جماعي"
          importHref={canCreate && "/import/breakdown-requests"}
        />
      </PageHeader>
      <MaintenanceTabs active="requests" />

      <StatusTabs
        label="حالة بلاغات الأعطال"
        tabs={[
          { key: "", label: "الكل", count: list.length },
          ...(Object.keys(BREAKDOWN_STATUS) as BreakdownStatus[]).map((k) => ({ key: k, label: BREAKDOWN_STATUS[k].label, count: counts.get(k) ?? 0, attn: k === "pending_supervisor" || k === "pending_approval" })),
        ].map((x) => ({ ...x, href: listHref(BASE, sp, { status: x.key || undefined, open: undefined }), active: (sp.status ?? "") === x.key }))}
        summary={urgent > 0 ? <span className="text-red-700">{urgent} عاجل لم يكتمل</span> : null}
      />
      <DocToolbar base={BASE} params={sp} statuses={{}} pay={false} views={false} sorts={SORTS} noun="بلاغ" exportName="بلاغات-الأعطال" count={list.length} placeholder="ابحث بالرقم أو اللوحة أو السائق أو العطل" />
      <form className="mb-4 flex flex-wrap items-center gap-2 text-sm print:hidden">
        {(["q", "period", "status"] as const).map((k) => sp[k] && <input key={k} type="hidden" name={k} value={sp[k]} />)}
        <Select name="vehicle" defaultValue={filter.vehicleId ?? ""} className="w-36">
          <option value="">كل المركبات</option>
          {vehicles.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
        <Select name="priority" defaultValue={filter.priority ?? ""} className="w-32">
          <option value="">كل الأولويات</option>
          {Object.entries(PRIORITIES).map(([k, p]) => (
            <option key={k} value={k}>
              {p.label}
            </option>
          ))}
        </Select>
        <button className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm hover:bg-gray-50">تصفية</button>
        <span className="ms-auto">
          <BulkPdfButton kind="breakdowns" ids={list.map((x) => x.r.id)} />
        </span>
      </form>

      <div className="md:hidden">
        <DocCards empty={empty}>
          {list.map(({ r, plate, driver }) => (
            <DocCard
              key={r.id}
              href={listHref(BASE, sp, { open: String(r.id) })}
              number={r.number}
              status={BREAKDOWN_STATUS[r.status]}
              date={r.reportDate}
              party={
                <>
                  <Plate>{plate}</Plate> {driver}
                </>
              }
              meta={
                <>
                  <span className="line-clamp-1">{r.description}</span>
                  {r.priority === "urgent" && <span className="text-red-700">عاجل</span>}
                </>
              }
              amount={r.estimatedCost != null ? fmt(r.estimatedCost) : null}
              currency="SAR"
              next={nextLabel(r.status, false)}
              active={r.id === openId}
            />
          ))}
        </DocCards>
      </div>
      <div className="max-md:hidden">
        {selectable.length > 0 && (
          <ActionForm id={BULK_FORM} action={bulkRequests} resetOnSuccess={false} confirm={{ text: "تنفيذ الإجراء على البلاغات المحددة؟ المراجعة تعتمد ما كانت تكلفته ضمن حد المشرف وتحوّل الباقي للمدير، والاعتماد يجعلها جاهزة لأمر صيانة.", yes: "نعم، نفّذ" }}>
            <input type="hidden" name="op" defaultValue="" />
            <input type="hidden" name="date" defaultValue={today} />
            <SelectionGate form={BULK_FORM} empty={null}>
              <BulkBar>
                <SelectionTotal form={BULK_FORM} noun="بلاغ" />
                <span className="mx-1 h-6 w-px bg-white/15" aria-hidden />
                {canReview && (
                  <SubmitButton op="review" pendingLabel="جارٍ…" className="!py-1.5">
                    مراجعة المشرف
                  </SubmitButton>
                )}
                {canApprove && (
                  <SubmitButton op="approve" variant="secondary" pendingLabel="جارٍ…" className="!py-1.5">
                    اعتماد المدير
                  </SubmitButton>
                )}
                {canCreate && (
                  <SubmitButton op="order" variant="secondary" pendingLabel="جارٍ…" className="!py-1.5">
                    أوامر صيانة للمعتمد (اليوم)
                  </SubmitButton>
                )}
              </BulkBar>
            </SelectionGate>
          </ActionForm>
        )}
        <Table head={[selectable.length ? <SelectAll key="all" form={BULK_FORM} /> : "", "البلاغ", "المركبة والسائق", "العطل", "التكلفة التقديرية", "الحالة", "الخطوة التالية", ""]}>
          {list.length === 0 && <EmptyRow cols={8}>{empty}</EmptyRow>}
          {list.map(({ r, plate, driver, order }) => {
            const open = listHref(BASE, sp, { open: String(r.id) });
            return (
              <ClickRow key={r.id} href={open} className={`transition hover:bg-brand-50/40 ${r.id === openId ? "bg-brand-50/70" : ""}`}>
                <Td>{actionable(r.status, !!order?.id) && <RowCheck form={BULK_FORM} id={r.id} amount={r.estimatedCost ?? "0"} />}</Td>
                <NumDateCell number={r.number} date={r.reportDate} href={open} />
                <Td>
                  <Plate>{plate}</Plate>
                  {driver && <Sub>{driver}</Sub>}
                </Td>
                <Td>
                  <span className="line-clamp-2">{r.description}</span>
                  <Sub>
                    <Badge tone={PRIORITIES[r.priority].tone}>{PRIORITIES[r.priority].label}</Badge>
                    {photoOf.has(r.id) && (
                      <a href={`/files/${photoOf.get(r.id)}`} target="_blank" rel="noreferrer" className="ms-2 font-medium text-brand-700 hover:underline">
                        📷 صورة السائق
                      </a>
                    )}
                  </Sub>
                  {r.rejectReason && <Sub className="!text-red-600">سبب الرفض: {r.rejectReason}</Sub>}
                </Td>
                <Td className="ltr-nums whitespace-nowrap">{r.estimatedCost != null ? fmt(r.estimatedCost) : "—"}</Td>
                <StatusCell status={BREAKDOWN_STATUS[r.status]}>
                  {order?.id && (
                    <Link href={`/maintenance?open=${order.id}`} className="ltr-nums mt-1 block text-xs text-brand-700 hover:underline">
                      {order.number} · {MAINTENANCE_STATUS[order.status!].label}
                    </Link>
                  )}
                </StatusCell>
                <NextStepCell {...rowNext(r, !!order?.id, open)} />
                <EdgeCell tone={BREAKDOWN_STATUS[r.status].tone} />
              </ClickRow>
            );
          })}
        </Table>
      </div>
      {openDoc && (
        <>
          <MobileSheet closeHref={listHref(BASE, sp, { open: undefined })} label={`معاينة البلاغ ${openDoc.r.number}`} header={docHeader} footer={docActions(sheetBtn, sheetPrimary)}>
            {docFacts}
          </MobileSheet>
          <DeskDrawer closeHref={listHref(BASE, sp, { open: undefined })} label={`معاينة البلاغ ${openDoc.r.number}`} header={docHeader} footer={docActions(drawerBtn, goBtn)}>
            {docFacts}
            <div className="mt-5 overflow-hidden rounded-2xl bg-gray-100/70 p-3 shadow-inner">
              <BreakdownRequestDocument company={company} doc={openDoc} template={template} compact />
            </div>
          </DeskDrawer>
        </>
      )}
      {sp.new === "1" && canCreate && (
        <RequestPanel closeHref={listHref(BASE, listParams as Params, {})} savedHref={listHref(BASE, listParams as Params, { open: "ID" }).replace("open=ID", "open={id}")} />
      )}
    </>
  );
}
