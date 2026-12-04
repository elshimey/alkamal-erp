import Link from "next/link";
import { db } from "@/db";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { vehicleOptions } from "@/lib/lookups";
import { cashAccounts } from "@/lib/invoices";
import { getCompany, getInvoiceTemplate } from "@/lib/company";
import { ORDER_SORTS, listOrders, orderDoc, type OrderFilter } from "@/lib/maintenance";
import { listHref, parseDocFilter, type DocListParams } from "@/lib/doc-filters";
import { todayRiyadh } from "@/lib/dates";
import { PAGE_SIZE, pageOf } from "@/lib/paging";
import { MAINTENANCE_PROVIDERS, MAINTENANCE_STATUS, MAINTENANCE_TYPES, type MaintenanceType } from "@/data/maintenance";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { BulkPdfButton } from "@/components/bulk-pdf";
import { DocSheet, type DocSheetRow } from "@/components/doc-sheet";
import { DocToolbar } from "@/components/doc-toolbar";
import { Icon } from "@/components/icons";
import { ListActions } from "@/components/list-actions";
import { MaintenanceOrderDocument } from "@/components/maintenance-document";
import { RowCheck, SelectAll, SelectionGate, SelectionTotal } from "@/components/row-selection";
import { Badge, EmptyRow, Input, PageHeader, Pager, Select, Table, Td } from "@/components/ui";
import type { MenuItem } from "@/components/actions-menu";
import { ClickRow } from "@/components/click-row";
import { DeskDrawer } from "@/components/desk-drawer";
import { BulkBar, EdgeCell, NextStepCell, NumDateCell, StatusCell, StatusTabs, Sub } from "@/components/desk-list";
import { DocCard, DocCards, Plate, SheetFacts, SheetMoney, sheetBtn, sheetPrimary } from "@/components/doc-card";
import { MobileSheet } from "@/components/mobile-sheet";
import { MaintenanceTabs } from "./tabs";
import { OrderPanel } from "./order-panel";
import { approveOrder, bulkOrders, completeOrder, revertOrder, saveOrderSheet } from "./actions";
import { fmt, fmtDate } from "@/lib/format";
import { AccountField } from "@/components/account-field";
import { payFromTree, toAccountOptions } from "@/lib/lookups";

type Status = keyof typeof MAINTENANCE_STATUS;
const BASE = "/maintenance";
const BULK_FORM = "bulk-orders";
const STATUSES = Object.fromEntries(Object.entries(MAINTENANCE_STATUS).map(([k, v]) => [k, v.label]));
type Params = DocListParams & { vehicle?: string; type?: string; provider?: string; request?: string; plan?: string; new?: string };

export default async function MaintenancePage({ searchParams }: { searchParams: Promise<Params> }) {
  const user = await requirePermission("maintenance", "view");
  const sp = await searchParams;
  const today = todayRiyadh();
  const df = parseDocFilter(sp, Object.keys(STATUSES), today);
  const filter: OrderFilter = {
    q: df.q,
    from: df.from,
    to: df.to,
    status: df.status as Status | undefined,
    vehicleId: Number(sp.vehicle) || undefined,
    type: sp.type && sp.type in MAINTENANCE_TYPES ? (sp.type as MaintenanceType) : undefined,
    provider: sp.provider === "internal" || sp.provider === "external" ? sp.provider : undefined,
    sort: sp.sort && sp.sort in ORDER_SORTS ? (sp.sort as keyof typeof ORDER_SORTS) : undefined,
  };
  const view = sp.view === "sheet" ? "sheet" : "table";
  const fromSource = !!(sp.request || sp.plan);
  const openId = view === "table" ? Number(sp.open) || null : null;
  const { page, offset } = pageOf(sp.page);
  const [vehicles, cashes, list, unfiltered, openDoc, company, template] = await Promise.all([
    vehicleOptions(),
    cashAccounts(db),
    // القادم من طلب عطل أو خطة بمركبة محددة يرى نافذة الإنشاء، لا تصفية القائمة بالمركبة
    listOrders(db, fromSource ? { ...filter, vehicleId: undefined, type: undefined } : filter, PAGE_SIZE, offset),
    // عدادات الحالات لا تتأثر بفلتر الحالة نفسه
    filter.status ? listOrders(db, { ...filter, status: undefined }, 1) : Promise.resolve(null),
    openId ? orderDoc(db, openId) : Promise.resolve(null),
    getCompany(db),
    getInvoiceTemplate(db),
  ]);
  const canCreate = can(user.perms, "maintenance", "create");
  const creating = canCreate && (sp.new === "1" || fromSource);
  const listParams = { ...sp, new: undefined, request: undefined, plan: undefined, ...(fromSource ? { vehicle: undefined, type: undefined } : {}) };
  const canApprove = can(user.perms, "maintenance", "approve");
  const canUpdate = can(user.perms, "maintenance", "update");
  const selectable = list.filter(({ o }) => (o.status === "draft" && canApprove) || (o.status === "approved" && canUpdate));
  // العدادات والإجمالي لكل الصفحات من أعمدة المجموع في الاستعلام نفسه
  const all = (unfiltered ?? list)[0];
  const count = (st: Status) => (st === "draft" ? all?.nDraft : st === "approved" ? all?.nApproved : st === "completed" ? all?.nCompleted : 0) ?? 0;
  const totalOf = () => list[0]?.sumSar ?? 0;
  const rowsTotal = list[0]?.n ?? 0;

  const empty = filter.q || filter.status || filter.from || filter.vehicleId ? "لا توجد أوامر بهذه الشروط" : "لا توجد أوامر صيانة بعد";
  type O = (typeof list)[number]["o"];
  // الاعتماد يحتاج «القطع من صندوق» للورشة الداخلية حين يُشترى نقداً، فتُفتح المعاينة لاختياره
  const needsCash = (o: O, lines: { l: { warehouseId: number | null } }[]) => o.provider === "internal" && !o.supplierId && lines.some(({ l }) => !l.warehouseId);
  const rowNext = (o: O, lines: number, open: string): { item?: MenuItem; label?: string; go?: boolean; note?: string; href?: string } => {
    if (o.status === "draft") {
      if (lines === 0) return canUpdate ? { href: `/maintenance/${o.id}`, label: "أضف البنود", go: true } : { note: "بلا بنود" };
      if (!canApprove) return { note: "ينتظر الاعتماد" };
      if (o.provider === "internal" && !o.supplierId) return { href: open, label: "اعتمده", go: true };
      return { item: { label: "اعتمده", action: approveOrder.bind(null, o.id, {}), confirm: { title: `اعتماد أمر الصيانة ${o.number}`, text: "يُرحَّل القيد على مركز تكلفة المركبة، وتبقى المركبة «في الصيانة» حتى الإكمال.", submit: "اعتماد" } }, go: true };
    }
    if (o.status === "approved")
      return canUpdate
        ? {
            item: {
              label: "أكمله",
              action: completeOrder.bind(null, o.id, {}),
              confirm: {
                title: `إكمال أمر الصيانة ${o.number}`,
                text: "تعود المركبة للعمل من هذا التاريخ.",
                submit: "إكمال",
                fields: (
                  <label className="block text-sm">
                    <span className="mb-1 block text-gray-600">تاريخ الإكمال</span>
                    <Input type="date" name="completedDate" defaultValue={today} className="w-full" />
                  </label>
                ),
              },
            },
            go: true,
          }
        : { note: "تحت التنفيذ" };
    return { note: "اكتمل" };
  };
  const drawerBtn = "inline-flex h-10 items-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 text-sm text-gray-700 shadow-sm hover:bg-gray-50";
  const goBtn = "inline-flex h-10 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-brand-900 shadow-sm hover:bg-brand-500";
  const cashOpts = openDoc && openDoc.o.status === "draft" && needsCash(openDoc.o, openDoc.lines) ? { options: await toAccountOptions(cashes), more: await payFromTree() } : null;
  const docHeader = openDoc && (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-display text-lg font-semibold text-brand-900">
          أمر صيانة <span className="ltr-nums">{openDoc.o.number}</span>
        </span>
        <Badge tone={MAINTENANCE_STATUS[openDoc.o.status].tone}>{MAINTENANCE_STATUS[openDoc.o.status].label}</Badge>
      </div>
      <p className="mt-0.5 truncate text-sm text-gray-600">
        {openDoc.plate} · {openDoc.supplier ?? MAINTENANCE_PROVIDERS.internal}
      </p>
    </>
  );
  const docFacts = openDoc && (
    <>
      {openDoc.o.status === "draft" && openDoc.lines.length === 0 && (
        <p className="mb-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
          لا بنود في الأمر بعد.{" "}
          <Link href={`/maintenance/${openDoc.o.id}`} className="font-semibold underline">
            أضف القطع وشغل اليد
          </Link>{" "}
          ثم اعتمده.
        </p>
      )}
      <SheetFacts
        items={[
          ["التاريخ", <span key="d" className="ltr-nums">{fmtDate(openDoc.o.orderDate)}</span>],
          ["المركبة", openDoc.plate ?? "—"],
          ["الجهة", openDoc.supplier ?? MAINTENANCE_PROVIDERS.internal],
          ["فاتورة الورشة (رقم خارجي)", openDoc.o.supplierInvoiceNo ? <span key="n" className="ltr-nums">{openDoc.o.supplierInvoiceNo}</span> : "—"],
          ...(openDoc.linkedInvoice ? [["فاتورة المورد المربوطة", <Link key="pi" href={`/go/${openDoc.linkedInvoice}`} className="ltr-nums text-brand-700 underline">{openDoc.linkedInvoice}</Link>] as [string, React.ReactNode]] : []),
        ]}
      />
      <SheetMoney lines={[["قبل الضريبة", fmt(openDoc.o.subtotal)], ["الضريبة", fmt(openDoc.o.vatTotal)]]} total={["الإجمالي", `${fmt(openDoc.o.total)} SAR`]} />
    </>
  );
  const docActions = (btn: string, primary: string) =>
    openDoc && (
      <>
        {openDoc.o.status === "draft" && canApprove && openDoc.lines.length > 0 && (
          <ActionForm action={approveOrder.bind(null, openDoc.o.id)} resetOnSuccess={false} className="flex flex-wrap items-center gap-2">
            {cashOpts && <AccountField name="cashAccountId" options={cashOpts.options} moreOptions={cashOpts.more} defaultValue={openDoc.o.cashAccountId} scope="1101,1102" placeholder="القطع من صندوق…" className="w-60" />}
            <SubmitButton className={primary}>اعتماد وترحيل القيد</SubmitButton>
          </ActionForm>
        )}
        {openDoc.o.status === "approved" && canUpdate && (
          <ActionForm action={completeOrder.bind(null, openDoc.o.id)} resetOnSuccess={false} className="flex items-center gap-2">
            <Input type="date" name="completedDate" defaultValue={today} className="w-40" />
            <SubmitButton className={primary}>إكمال وإعادة المركبة</SubmitButton>
          </ActionForm>
        )}
        <Link href={`/maintenance/${openDoc.o.id}`} className={btn}>
          <Icon name="expand" className="size-4" />
          {openDoc.o.status === "draft" ? "تعديل البنود" : "فتح كاملة"}
        </Link>
        <Link href={`/print/maintenance?ids=${openDoc.o.id}&print=1`} target="_blank" className={btn}>
          <Icon name="printer" className="size-4" />
          طباعة
        </Link>
        {openDoc.o.status === "approved" && can(user.perms, "maintenance", "revert") && (
          <ActionForm action={revertOrder.bind(null, openDoc.o.id)} resetOnSuccess={false}>
            <SubmitButton variant="secondary">إرجاع لمسودة</SubmitButton>
          </ActionForm>
        )}
      </>
    );

  return (
    <>
      <PageHeader title="الصيانة" description="أمر الصيانة ببنوده (قطع غيار وشغل يد) يُقيد على مركز تكلفة مركبته عند الاعتماد، والمركبة تبقى «في الصيانة» حتى الإكمال.">
        <ListActions newHref={canCreate && listHref(BASE, { ...listParams, open: undefined, new: "1" } as Params, {})} newLabel="أمر صيانة جديد" importHref={canCreate && "/import/maintenance-orders"} />
      </PageHeader>
      <MaintenanceTabs active="orders" />

      <StatusTabs
        label="حالة أوامر الصيانة"
        tabs={[
          { key: "", label: "الكل", count: count("draft") + count("approved") + count("completed") },
          { key: "draft", label: "مسودة", count: count("draft"), attn: true },
          { key: "approved", label: "تحت التنفيذ", count: count("approved"), attn: true },
          { key: "completed", label: "مكتملة", count: count("completed") },
        ].map((x) => ({ ...x, href: listHref(BASE, sp, { status: x.key || undefined, open: undefined, page: undefined }), active: (sp.status ?? "") === x.key }))}
        summary={
          rowsTotal > 0 ? (
            <>
              الإجمالي <b className="ltr-nums font-display text-sm font-semibold text-asphalt-900">{fmt(totalOf())}</b> ر.س
            </>
          ) : null
        }
      />
      <DocToolbar base={BASE} params={sp} statuses={{}} pay={false} sorts={ORDER_SORTS} noun="أمر" exportName="أوامر-الصيانة" count={rowsTotal} placeholder="ابحث بالرقم أو اللوحة أو الورشة أو فاتورتها" />
      <form className="mb-4 flex flex-wrap items-center gap-2 text-sm print:hidden">
        {(["q", "period", "status", "sort", "view"] as const).map((k) => sp[k] && <input key={k} type="hidden" name={k} value={sp[k]} />)}
        <Select name="vehicle" defaultValue={filter.vehicleId ?? ""} className="w-36">
          <option value="">كل المركبات</option>
          {vehicles.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
        <Select name="type" defaultValue={filter.type ?? ""} className="w-44">
          <option value="">كل الأنواع</option>
          {Object.entries(MAINTENANCE_TYPES).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
        <Select name="provider" defaultValue={filter.provider ?? ""} className="w-40">
          <option value="">كل الجهات</option>
          {Object.entries(MAINTENANCE_PROVIDERS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
        <button className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm hover:bg-gray-50">تصفية</button>
        <span className="ms-auto">
          <BulkPdfButton kind="maintenance" ids={list.map((x) => x.o.id)} />
        </span>
      </form>

      {view === "sheet" ? (
        <DocSheet
          action={saveOrderSheet}
          emptyText="لا توجد أوامر بهذه الشروط"
          columns={[
            { key: "status", label: "الحالة", type: "badge", width: "6.5rem" },
            { key: "number", label: "الرقم", ltr: true, width: "8rem" },
            { key: "orderDate", label: "التاريخ", type: "date", editable: true, width: "8.5rem" },
            { key: "plate", label: "المركبة", width: "8rem" },
            { key: "type", label: "النوع", width: "10rem" },
            { key: "provider", label: "الجهة", width: "11rem" },
            { key: "supplierInvoiceNo", label: "فاتورة الورشة (خارجي)", editable: true, ltr: true, width: "8rem" },
            { key: "odometer", label: "العداد", editable: true, ltr: true, width: "6rem" },
            { key: "lines", label: "البنود", ltr: true, width: "4rem" },
            { key: "subtotal", label: "قبل الضريبة", type: "number", width: "7rem" },
            { key: "vat", label: "الضريبة", type: "number", width: "6rem" },
            { key: "total", label: "الإجمالي", type: "number", width: "7rem" },
            { key: "notes", label: "ملاحظات", editable: true, width: "14rem" },
          ]}
          rows={list.map(({ o, plate, supplier, lines, typeLabel }): DocSheetRow => ({
            id: o.id,
            href: `/maintenance/${o.id}`,
            editable: o.status === "draft" && canUpdate,
            cells: {
              number: o.number,
              orderDate: o.orderDate,
              plate,
              type: (typeLabel ?? MAINTENANCE_TYPES[o.type]),
              provider: supplier ?? MAINTENANCE_PROVIDERS.internal,
              supplierInvoiceNo: o.supplierInvoiceNo,
              odometer: o.odometer != null ? String(o.odometer) : null,
              lines: String(lines),
              subtotal: o.subtotal,
              vat: o.vatTotal,
              total: o.total,
              notes: o.notes,
            },
            badges: { status: { label: MAINTENANCE_STATUS[o.status].label, tone: MAINTENANCE_STATUS[o.status].tone } },
          }))}
        />
      ) : (
        <>
          <div className="md:hidden">
            <DocCards empty={empty}>
              {list.map(({ o, plate, supplier, typeLabel, lines }) => (
                <DocCard
                  key={o.id}
                  href={listHref(BASE, sp, { open: String(o.id) })}
                  number={o.number}
                  status={MAINTENANCE_STATUS[o.status]}
                  date={o.orderDate}
                  party={
                    <>
                      <Plate>{plate}</Plate> {typeLabel ?? MAINTENANCE_TYPES[o.type]}
                    </>
                  }
                  meta={
                    <>
                      <span>{supplier ?? MAINTENANCE_PROVIDERS.internal}</span>
                      {o.status === "draft" && lines === 0 && <span className="text-amber-700">بلا بنود</span>}
                    </>
                  }
                  amount={fmt(o.total)}
                  currency="SAR"
                  next={o.status === "draft" ? (canApprove ? "اعتمده" : null) : o.status === "approved" ? (canUpdate ? "أكمله" : null) : null}
                  active={o.id === openId}
                />
              ))}
            </DocCards>
          </div>
          <div className="max-md:hidden">
            {selectable.length > 0 && (
              <ActionForm id={BULK_FORM} action={bulkOrders} resetOnSuccess={false}>
                <input type="hidden" name="op" defaultValue="" />
                <input type="hidden" name="date" defaultValue={today} />
                <SelectionGate form={BULK_FORM} empty={null}>
                  <BulkBar>
                    <SelectionTotal form={BULK_FORM} noun="أمر" />
                    <span className="mx-1 h-6 w-px bg-white/15" aria-hidden />
                    {canApprove && (
                      <SubmitButton op="approve" pendingLabel="جارٍ الاعتماد…" className="!py-1.5">
                        اعتماد المسودات
                      </SubmitButton>
                    )}
                    {canUpdate && (
                      <SubmitButton op="complete" variant="secondary" pendingLabel="جارٍ الإكمال…" className="!py-1.5">
                        إكمال وإعادة المركبات اليوم
                      </SubmitButton>
                    )}
                  </BulkBar>
                </SelectionGate>
              </ActionForm>
            )}
            <Table head={[selectable.length ? <SelectAll key="all" form={BULK_FORM} /> : "", "الأمر", "المركبة والنوع", "الجهة والمصدر", "المبلغ", "الحالة", "الخطوة التالية", ""]}>
              {list.length === 0 && <EmptyRow cols={8}>{empty}</EmptyRow>}
              {list.map(({ o, plate, supplier, request, plan, lines, typeLabel }) => {
                const open = listHref(BASE, sp, { open: String(o.id) });
                return (
                  <ClickRow key={o.id} href={open} className={`transition hover:bg-brand-50/40 ${o.id === openId ? "bg-brand-50/70" : ""}`}>
                    <Td>{selectable.some((x) => x.o.id === o.id) && <RowCheck form={BULK_FORM} id={o.id} amount={o.total} />}</Td>
                    <NumDateCell number={o.number} date={o.orderDate} href={open} />
                    <Td>
                      <Plate>{plate}</Plate>
                      <Sub>{typeLabel ?? MAINTENANCE_TYPES[o.type]}</Sub>
                    </Td>
                    <Td>
                      <span className="text-gray-800">{supplier ?? MAINTENANCE_PROVIDERS.internal}</span>
                      <Sub>
                        {request ? `عطل ${request}` : plan ? `دورية: ${plan}` : "—"}
                        {o.supplierInvoiceNo && <> · فاتورة <span className="ltr-nums">{o.supplierInvoiceNo}</span></>}
                      </Sub>
                    </Td>
                    <Td className="whitespace-nowrap">
                      <span className="ltr-nums font-display font-semibold text-asphalt-900">{fmt(o.total)}</span> <span className="text-xs text-gray-400">SAR</span>
                      {o.status === "draft" && lines === 0 && <Sub className="!text-amber-700">بلا بنود</Sub>}
                    </Td>
                    <StatusCell status={MAINTENANCE_STATUS[o.status]} sub={o.status === "approved" ? "المركبة في الورشة" : null} />
                    <NextStepCell {...rowNext(o, lines, open)} />
                    <EdgeCell tone={MAINTENANCE_STATUS[o.status].tone} />
                  </ClickRow>
                );
              })}
            </Table>
          </div>
          <Pager page={page} size={PAGE_SIZE} total={rowsTotal} hrefFor={(p) => listHref(BASE, listParams as Params, { page: p > 1 ? String(p) : undefined, open: undefined })} />
          {openDoc && (
            <>
              <MobileSheet closeHref={listHref(BASE, sp, { open: undefined })} label={`معاينة أمر الصيانة ${openDoc.o.number}`} header={docHeader} footer={docActions(sheetBtn, sheetPrimary)}>
                {docFacts}
              </MobileSheet>
              <DeskDrawer closeHref={listHref(BASE, sp, { open: undefined })} label={`معاينة أمر الصيانة ${openDoc.o.number}`} header={docHeader} footer={docActions(drawerBtn, goBtn)}>
                {docFacts}
                <div className="mt-5 overflow-hidden rounded-2xl bg-gray-100/70 p-3 shadow-inner">
                  <MaintenanceOrderDocument company={company} doc={openDoc} template={template} compact />
                </div>
              </DeskDrawer>
            </>
          )}
        </>
      )}
      {creating && (
        <OrderPanel
          closeHref={listHref(BASE, listParams as Params, {})}
          savedHref={listHref(BASE, { ...listParams, view: undefined } as Params, { open: "ID" }).replace("open=ID", "open={id}")}
          vehicle={sp.vehicle}
          request={sp.request}
          plan={sp.plan}
          type={sp.type}
        />
      )}
    </>
  );
}
