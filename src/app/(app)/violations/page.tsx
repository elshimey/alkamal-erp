import Link from "next/link";
import { db } from "@/db";
import { payrollScheduler } from "@/lib/payroll";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { driverOptions, vehicleOptions } from "@/lib/lookups";
import { fundingAccounts } from "@/lib/invoices";
import { CashAccountField } from "@/components/cash-account-field";
import { listViolations, violationSummary, violationTypeOptions, type ViolationFilter } from "@/lib/violations";
import { todayRiyadh } from "@/lib/dates";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { SheetEditor } from "@/components/sheet-editor";
import { Badge, Card, EmptyRow, Field, Input, PageHeader, Pager, Select, Table, Td } from "@/components/ui";
import { PAGE_SIZE, pageOf } from "@/lib/paging";
import { pay, remove, revertPayment, saveViolations } from "./actions";
import { RowCheck, SelectAll, SelectionTotal } from "@/components/row-selection";
import { violationDoc } from "@/lib/violations";
import { getCompany, getInvoiceTemplate } from "@/lib/company";
import { listHref, parseDocFilter, type DocListParams } from "@/lib/doc-filters";
import { BulkPdfButton } from "@/components/bulk-pdf";
import { DocToolbar } from "@/components/doc-toolbar";
import { Icon } from "@/components/icons";
import { AddModeBar, ListActions } from "@/components/list-actions";
import { ViolationDocument } from "@/components/violation-document";
import { fmt, fmtDate } from "@/lib/format";
import { DocCards, Plate, sheetBtn } from "@/components/doc-card";
import { ClickRow } from "@/components/click-row";
import { DeskDrawer } from "@/components/desk-drawer";
import { EdgeCell, NumDateCell, StatusCell, StatusTabs, Sub } from "@/components/desk-list";
import { MobileSheet } from "@/components/mobile-sheet";
import { DocCardFace, Facts, SheetActions, TapCard } from "@/components/list-card";
import { listAttachments } from "@/lib/attachments";
import { ViolationPanel } from "./violation-panel";

const PAY_FORM = "pay-violations";
const STATUSES = { posted: "غير مسددة للمرور", paid: "مسددة" };
const BASE = "/violations";

export default async function ViolationsPage({ searchParams }: { searchParams: Promise<DocListParams & { charge?: string; vehicle?: string; driver?: string; add?: string; new?: string }> }) {
  const user = await requirePermission("violations", "view");
  const sp = await searchParams;
  const canCreate = can(user.perms, "violations", "create");
  const adding = sp.add === "1" && canCreate;
  const creating = sp.new === "1" && canCreate;
  const df = parseDocFilter(sp, Object.keys(STATUSES), todayRiyadh());
  const filter: ViolationFilter = {
    q: df.q,
    from: df.from,
    to: df.to,
    status: sp.status === "posted" || sp.status === "paid" ? sp.status : undefined,
    chargeTo: sp.charge === "driver" || sp.charge === "company" ? sp.charge : undefined,
    vehicleId: Number(sp.vehicle) || undefined,
    driverId: Number(sp.driver) || undefined,
  };
  const today = todayRiyadh();
  const openId = Number(sp.open) || null;
  const { page, offset } = pageOf(sp.page);
  const [scheduledFor, vehicles, drivers, cashes, list, sum, openDoc, company, template, violationTypes] = await Promise.all([
    payrollScheduler(db),
    vehicleOptions(),
    driverOptions(),
    fundingAccounts(db),
    listViolations(db, filter, PAGE_SIZE, offset),
    violationSummary(db),
    openId ? violationDoc(db, openId) : Promise.resolve(null),
    getCompany(db),
    getInvoiceTemplate(db),
    violationTypeOptions(db),
  ]);
  const [photo] = openId ? await listAttachments(db, "traffic_violations", [openId]) : [];
  const canPay = can(user.perms, "violations", "approve");
  const unpaid = list.filter((x) => x.v.status === "posted");

  type Row = (typeof list)[number];
  const rowActions = ({ v, run, runStatus }: Pick<Row, "v" | "run" | "runStatus">) => (
    <>
                {v.status === "paid" && can(user.perms, "violations", "revert") && (
                  <ActionForm action={revertPayment.bind(null, v.id)} resetOnSuccess={false}>
                    <SubmitButton variant="secondary" className="whitespace-nowrap">إلغاء السداد</SubmitButton>
                  </ActionForm>
                )}
                {v.status === "posted" && (!run || runStatus === "draft") && can(user.perms, "violations", "delete") && (
                  <ActionForm action={remove.bind(null, v.id)} resetOnSuccess={false}>
                    <SubmitButton variant="secondary">حذف</SubmitButton>
                  </ActionForm>
                )}
    </>
  );
  const deduction = ({ v, run, runStatus }: Row) =>
    v.chargeTo === "company" ? "—" : run ? `${runStatus === "draft" ? "في مسودة" : "خُصمت في"} ${run}` : v.chargeTo === "driver" && scheduledFor(v.violationDate) ? `مجدولة لمسير ${scheduledFor(v.violationDate)}` : "بانتظار المسير";

  const drawerBtn = "inline-flex h-10 items-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 text-sm text-gray-700 shadow-sm hover:bg-gray-50";
  const docHeader = openDoc && (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-display text-lg font-semibold text-brand-900">
          مخالفة <span className="ltr-nums">{openDoc.v.number}</span>
        </span>
        <Badge tone={openDoc.v.status === "paid" ? "green" : "red"}>{openDoc.v.status === "paid" ? "مسددة" : "غير مسددة"}</Badge>
      </div>
      <p className="mt-0.5 truncate text-sm text-gray-600">
        {openDoc.v.violationType} · <span className="ltr-nums">{fmt(openDoc.v.amount)}</span> SAR
      </p>
    </>
  );
  const docActions = (btn: string) =>
    openDoc && (
      <>
        {photo && (
          <a href={`/files/${photo.id}`} target="_blank" rel="noreferrer" className={btn}>
            📎 صورة المخالفة
          </a>
        )}
        <Link href={`/print/violations?ids=${openDoc.v.id}`} target="_blank" className={btn}>
          <Icon name="printer" className="size-4" />
          طباعة
        </Link>
      </>
    );

  return (
    <>
      <PageHeader
        title="المخالفات المرورية"
        description="تُسجل المخالفة على المركبة ويُعرف السائق من سجل الإسناد في تاريخها. على السائق تُخصم من راتبه في المسير، وعلى الشركة تُقيد مصروفاً على المركبة. القيد يُنشأ فور الحفظ."
      >
        {!adding && (
          <ListActions
            newHref={canCreate && listHref(BASE, { ...sp, open: undefined, new: "1" } as DocListParams, {})}
            newLabel="تسجيل مخالفة"
            addHref={canCreate && "/violations?add=1"}
            addLabel="تسجيل مخالفات جماعي"
            importHref={canCreate && "/import/violations"}
          />
        )}
      </PageHeader>
      {adding && <AddModeBar backHref="/violations" backLabel="المخالفات المرورية" title="تسجيل مخالفات" />}

      {!adding && (
        <StatusTabs
          label="حالة المخالفات"
          tabs={[
            { key: "", label: "الكل", count: sum.total },
            { key: "posted", label: "غير مسددة للمرور", count: sum.unpaidCount, attn: true },
            { key: "paid", label: "مسددة", count: sum.total - sum.unpaidCount },
          ].map((x) => ({ ...x, href: listHref(BASE, sp, { status: x.key || undefined, open: undefined, page: undefined }), active: (sp.status ?? "") === x.key }))}
          summary={
            <>
              غير مسدد <b className="ltr-nums text-asphalt-900">{fmt(sum.unpaid)}</b> · على السائقين ولم تُخصم <b className="ltr-nums text-asphalt-900">{fmt(sum.undeducted)}</b> · على الشركة <b className="ltr-nums text-asphalt-900">{fmt(sum.company)}</b>
            </>
          }
        />
      )}

      {adding && (
        <Card className="mb-6">
          <SheetEditor
            templateName="المخالفات"
            action={saveViolations}
            initialRows={4}
            columns={[
              { key: "date", label: "تاريخ المخالفة", type: "date", placeholder: today },
              { key: "vehicleId", label: "المركبة", type: "select", required: true, options: vehicles, width: "8rem", create: "vehicle", autoDriver: { key: "driverId", dateKey: "date" } },
              { key: "reference", label: "رقم المخالفة", ltr: true, width: "8rem" },
              { key: "type", label: "نوع المخالفة", type: "select", required: true, width: "11rem", placeholder: "سرعة، وقوف، حمولة…", options: violationTypes, create: "violation_type" },
              { key: "location", label: "الموقع", width: "9rem" },
              { key: "amount", label: "المبلغ", type: "number", required: true, width: "6rem" },
              {
                key: "chargeTo",
                label: "على من",
                type: "select",
                required: true,
                width: "7rem",
                options: [
                  { value: "driver", label: "السائق" },
                  { value: "company", label: "الشركة" },
                ],
              },
              { key: "driverId", label: "السائق (اختياري)", type: "select", options: drivers, width: "9rem", create: "driver", autoVehicle: { key: "vehicleId", dateKey: "date" } },
              { key: "notes", label: "ملاحظات", width: "9rem" },
            ]}
          />
          <p className="mt-2 text-xs text-gray-500">
            اترك السائق فارغاً ليُحدد تلقائياً من{" "}
            <Link href="/assignments" className="text-brand-700 underline">
              سجل الإسناد
            </Link>{" "}
            في تاريخ المخالفة. رقم المخالفة يمنع تسجيلها مرتين.
          </p>
        </Card>
      )}

      {!adding && (
        <>
      <DocToolbar base={BASE} params={sp} statuses={{}} pay={false} views={false} sorts={{}} noun="مخالفة" exportName="المخالفات" count={list[0]?.n ?? 0} placeholder="ابحث بالرقم أو اللوحة أو السائق أو النوع" />
      <form className="mb-4 flex flex-wrap items-center gap-2 text-sm print:hidden">
        {(["q", "period", "status"] as const).map((k) => sp[k] && <input key={k} type="hidden" name={k} value={sp[k]} />)}
        <Select name="charge" defaultValue={filter.chargeTo ?? ""} className="w-32">
          <option value="">على الكل</option>
          <option value="driver">على السائق</option>
          <option value="company">على الشركة</option>
        </Select>
        <Select name="vehicle" defaultValue={filter.vehicleId ?? ""} className="w-36">
          <option value="">كل المركبات</option>
          {vehicles.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
        <Select name="driver" defaultValue={filter.driverId ?? ""} className="w-40">
          <option value="">كل السائقين</option>
          {drivers.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
        <button className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm hover:bg-gray-50">تصفية</button>
        <span className="ms-auto">
          <BulkPdfButton kind="violations" ids={list.map((x) => x.v.id)} />
        </span>
      </form>

      {canPay && unpaid.length > 0 && (
        <Card title="سداد المخالفات للمرور" className="mb-4">
          <ActionForm id={PAY_FORM} action={pay} className="flex flex-wrap items-end gap-3">
            <SelectionTotal form={PAY_FORM} noun="مخالفة" />
            <Field label="تاريخ السداد">
              <Input type="date" name="paymentDate" defaultValue={today} className="w-40" />
            </Field>
            <div className="w-full max-w-md basis-full">
              <CashAccountField options={cashes.filter((a) => a.code !== "2108")} label="تُسدد من حساب" />
            </div>
            <SubmitButton>سداد المحدد</SubmitButton>
          </ActionForm>
          <p className="mt-2 text-xs text-gray-500">حدد المخالفات من الجدول أدناه؛ يُنشأ قيد سداد واحد لها كلها.</p>
        </Card>
      )}

      <DocCards empty="لا توجد مخالفات">
        {list.map((row) => {
          const { v, plate, driver, entry } = row;
          const st = v.status === "paid" ? { label: "مسددة", tone: "green" as const } : { label: "غير مسددة", tone: "red" as const };
          const on = v.chargeTo === "driver" ? `على السائق${driver ? `: ${driver}` : ""}` : "على الشركة";
          return (
            <TapCard
              key={v.id}
              tone={st.tone}
              label={`المخالفة ${v.number}`}
              face={
                <>
                  <DocCardFace
                    number={
                      canPay && v.status === "posted" ? (
                        <span className="inline-flex items-center gap-2">
                          <RowCheck form={PAY_FORM} id={v.id} amount={v.amount} />
                          {v.number}
                        </span>
                      ) : (
                        v.number
                      )
                    }
                    status={st}
                    date={fmtDate(v.violationDate)}
                    party={v.violationType}
                    meta={
                      <>
                        {plate && <Plate>{plate}</Plate>}
                        <span>{on}</span>
                      </>
                    }
                    amount={fmt(v.amount)}
                    next={v.status === "posted" && canPay ? "حدّدها للسداد" : null}
                  />
                </>
              }
              header={<DocCardFace number={v.number} status={st} party={v.violationType} />}
              details={
                <Facts
                  items={[
                    ["التاريخ", fmtDate(v.violationDate)],
                    ["المبلغ", <span key="a" className="ltr-nums font-semibold">{fmt(v.amount)}</span>],
                    ["المركبة", plate ?? "—"],
                    ["على", on],
                    ["الخصم من الراتب", deduction(row)],
                    ["المرجع", v.reference ? <span key="r" className="ltr-nums">{v.reference}</span> : "—"],
                    ...(v.location ? ([["المكان", v.location]] as [string, React.ReactNode][]) : []),
                    ...(v.paymentDate ? ([["تاريخ السداد", fmtDate(v.paymentDate)]] as [string, React.ReactNode][]) : []),
                    ...(entry ? ([["القيد", <span key="e" className="ltr-nums">{entry}</span>]] as [string, React.ReactNode][]) : []),
                  ]}
                />
              }
              footer={
                <>
                  <Link href={listHref(BASE, sp, { open: String(v.id) })} className={`${sheetBtn} col-span-2`}>
                    عرض المستند
                  </Link>
                  <SheetActions>{rowActions(row)}</SheetActions>
                </>
              }
            />
          );
        })}
      </DocCards>
      <div className="max-md:hidden">
      <Table head={[canPay && unpaid.length ? <SelectAll key="all" form={PAY_FORM} /> : "", "المخالفة", "المركبة والنوع", "على", "المبلغ", "الخصم من الراتب", "الحالة", "", ""]}>
        {list.length === 0 && <EmptyRow cols={9}>لا توجد مخالفات</EmptyRow>}
        {list.map(({ v, plate, driver, entry, run, runStatus }) => {
          const go = listHref(BASE, sp, { open: String(v.id) });
          const st = v.status === "paid" ? { label: "مسددة", tone: "green" as const } : { label: "غير مسددة", tone: "red" as const };
          return (
            <ClickRow key={v.id} href={go} className={`transition hover:bg-brand-50/40 ${v.id === openId ? "bg-brand-50/70" : ""}`}>
              <Td>{canPay && v.status === "posted" && <RowCheck form={PAY_FORM} id={v.id} amount={v.amount} />}</Td>
              <NumDateCell number={v.number} date={v.violationDate} href={go} extra={v.reference ? <span className="ltr-nums">{v.reference}</span> : undefined} />
              <Td>
                {plate ? <Plate>{plate}</Plate> : "—"}
                <Sub>
                  {v.violationType}
                  {v.location && (
                    <>
                      {" · "}
                      <bdi>{v.location}</bdi>
                    </>
                  )}
                </Sub>
              </Td>
              <Td>
                <Badge tone={v.chargeTo === "driver" ? "amber" : "blue"}>{v.chargeTo === "driver" ? "السائق" : "الشركة"}</Badge>
                {driver && <Sub>{driver}</Sub>}
              </Td>
              <Td className="whitespace-nowrap">
                <span className="ltr-nums font-display font-semibold text-asphalt-900">{fmt(v.amount)}</span> <span className="text-xs text-gray-400">SAR</span>
              </Td>
              <Td className="text-xs whitespace-nowrap">
                {v.chargeTo === "company" ? (
                  "—"
                ) : run ? (
                  <span className={runStatus === "draft" ? "text-amber-700" : "text-green-700"}>
                    {runStatus === "draft" ? "في مسودة " : "خُصمت في "}
                    <span className="ltr-nums">{run}</span>
                  </span>
                ) : scheduledFor(v.violationDate) ? (
                  <span className="text-amber-700">مجدولة لمسير {scheduledFor(v.violationDate)}</span>
                ) : (
                  <span className="text-gray-500">بانتظار المسير</span>
                )}
              </Td>
              <StatusCell status={st} sub={v.paymentDate ? fmtDate(v.paymentDate) : entry} />
              <Td>
                <div className="flex flex-wrap gap-2">{rowActions({ v, run, runStatus })}</div>
              </Td>
              <EdgeCell tone={st.tone} />
            </ClickRow>
          );
        })}
      </Table>
      </div>
      <Pager page={page} size={PAGE_SIZE} total={list[0]?.n ?? 0} hrefFor={(p) => listHref(BASE, sp, { page: p > 1 ? String(p) : undefined, open: undefined })} />
      {openDoc && (
        <>
          <MobileSheet closeHref={listHref(BASE, sp, { open: undefined })} label={`معاينة المخالفة ${openDoc.v.number}`} header={docHeader} footer={docActions(sheetBtn)}>
            <ViolationDocument company={company} doc={openDoc} template={template} compact />
          </MobileSheet>
          <DeskDrawer closeHref={listHref(BASE, sp, { open: undefined })} label={`معاينة المخالفة ${openDoc.v.number}`} header={docHeader} footer={docActions(drawerBtn)}>
            <div className="overflow-hidden rounded-2xl bg-gray-100/70 p-3 shadow-inner">
              <ViolationDocument company={company} doc={openDoc} template={template} compact />
            </div>
          </DeskDrawer>
        </>
      )}
        </>
      )}
      {creating && <ViolationPanel closeHref={listHref(BASE, { ...sp, new: undefined } as DocListParams, {})} />}
    </>
  );
}
