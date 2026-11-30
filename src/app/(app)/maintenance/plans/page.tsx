import Link from "next/link";
import { desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { vehicleOptions } from "@/lib/lookups";
import { planSchedule } from "@/lib/maintenance";
import { customListOptions } from "@/lib/custom-lists";
import { joinCustom } from "@/data/custom-lists";
import { listHref, type DocListParams } from "@/lib/doc-filters";
import { todayRiyadh } from "@/lib/dates";
import { MAINTENANCE_STATUS, MAINTENANCE_TYPES, PLAN_ALERT_DAYS } from "@/data/maintenance";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { DocToolbar } from "@/components/doc-toolbar";
import { Icon } from "@/components/icons";
import { AddModeBar, ListActions } from "@/components/list-actions";
import { RowCheck, SelectAll, SelectionGate, SelectionTotal } from "@/components/row-selection";
import { ClickRow } from "@/components/click-row";
import { DeskDrawer } from "@/components/desk-drawer";
import { BulkBar, EdgeCell, NextStepCell, StatusCell, StatusTabs, Sub } from "@/components/desk-list";
import { DocCard, DocCards, Plate, SheetFacts, sheetBtn, sheetPrimary } from "@/components/doc-card";
import { MobileSheet } from "@/components/mobile-sheet";
import { SheetEditor } from "@/components/sheet-editor";
import { Badge, Card, EmptyRow, PageHeader, Select, Table, Td } from "@/components/ui";
import { PlanPanel } from "../plan-panel";
import { MaintenanceTabs } from "../tabs";
import { bulkPlanOrders, savePlans } from "../actions";
import { fmt, fmtDate } from "@/lib/format";

const BASE = "/maintenance/plans";
const BULK_FORM = "plan-orders";
type Params = DocListParams & { vehicle?: string; type?: string; new?: string; add?: string; edit?: string };

export default async function PlansPage({ searchParams }: { searchParams: Promise<Params> }) {
  const user = await requirePermission("maintenance", "view");
  const sp = await searchParams;
  const today = todayRiyadh();
  const [vehicles, kinds, all, openOrders] = await Promise.all([
    vehicleOptions(),
    customListOptions(db, "maintenance_kind"),
    planSchedule(db, today),
    // الأوامر غير المكتملة المرتبطة بالخطط: لا يُنشأ للخطة أمر ثانٍ
    db
      .select({ planId: s.maintenanceOrders.planId, id: s.maintenanceOrders.id, number: s.maintenanceOrders.number, status: s.maintenanceOrders.status })
      .from(s.maintenanceOrders)
      .where(inArray(s.maintenanceOrders.status, ["draft", "approved"])),
  ]);
  const openByPlan = new Map(openOrders.filter((o) => o.planId).map((o) => [o.planId!, o]));
  const state = (days: number) => (days < 0 ? "overdue" : days <= PLAN_ALERT_DAYS ? "soon" : "ok");
  const q = sp.q?.trim().toLowerCase();
  const plans = all.filter(
    (p) =>
      (!sp.status || state(p.days) === sp.status) &&
      (!Number(sp.vehicle) || p.vehicleId === Number(sp.vehicle)) &&
      (!sp.type || p.type === sp.type) &&
      (!q || `${p.plate} ${p.title} ${(p.typeLabel ?? MAINTENANCE_TYPES[p.type])}`.toLowerCase().includes(q)),
  );
  const openId = Number(sp.open) || null;
  const openPlan = openId ? all.find((p) => p.id === openId) : null;
  const history = openPlan
    ? await db
        .select({ id: s.maintenanceOrders.id, number: s.maintenanceOrders.number, orderDate: s.maintenanceOrders.orderDate, completedDate: s.maintenanceOrders.completedDate, total: s.maintenanceOrders.total, status: s.maintenanceOrders.status })
        .from(s.maintenanceOrders)
        .where(eq(s.maintenanceOrders.planId, openPlan.id))
        .orderBy(desc(s.maintenanceOrders.orderDate))
        .limit(20)
    : [];
  const canCreate = can(user.perms, "maintenance", "create");
  const selectable = canCreate ? plans.filter((p) => !openByPlan.has(p.id)) : [];
  const counts = { overdue: all.filter((p) => p.days < 0).length, soon: all.filter((p) => state(p.days) === "soon").length };

  const canUpdate = can(user.perms, "maintenance", "update");
  const listParams = { ...sp, new: undefined, add: undefined, edit: undefined };
  const description = `خطة دورية لكل مركبة بالمدة (بالأيام). تظهر في التنبيهات قبل موعدها بـ ${PLAN_ALERT_DAYS} أيام، وإكمال أمر صيانة مرتبط بها يحدّث آخر تنفيذ.`;
  const editId = canUpdate ? Number(sp.edit) || null : null;

  if (sp.add === "1" && canUpdate)
    return (
      <>
        <PageHeader title="الصيانة" description={description} />
        <AddModeBar backHref={BASE} backLabel="الصيانة الدورية" title="إضافة خطط جماعية" />
        <Card className="mb-6">
          <SheetEditor
            templateName="الصيانة الدورية"
            action={savePlans}
            initialRows={4}
            columns={[
              { key: "vehicleId", label: "المركبة", type: "select", required: true, options: vehicles, width: "9rem", create: "vehicle" },
              { key: "type", label: "النوع", type: "select", required: true, options: kinds, create: "maintenance_kind", width: "11rem" },
              { key: "title", label: "اسم الصيانة", required: true, width: "14rem", placeholder: "تغيير زيت" },
              { key: "intervalDays", label: "كل (يوم)", type: "number", required: true, width: "6rem", placeholder: "30" },
              { key: "lastDone", label: "آخر تنفيذ", type: "date" },
            ]}
          />
          <p className="mt-2 text-xs text-gray-500">نفس المركبة واسم الصيانة مرة ثانية يحدّث الخطة القائمة بدل تكرارها.</p>
        </Card>
      </>
    );

  const empty = all.length ? "لا توجد خطط بهذه الشروط" : "لا توجد خطط دورية بعد";
  const dueBadge = (days: number): { label: string; tone: "red" | "amber" | "green" } =>
    days < 0 ? { label: `متأخرة ${-days} يوم`, tone: "red" } : days <= PLAN_ALERT_DAYS ? { label: days === 0 ? "مستحقة اليوم" : `خلال ${days} يوم`, tone: "amber" } : { label: `بعد ${days} يوم`, tone: "green" };
  type P = (typeof plans)[number];
  const orderHref = (p: P) => `/maintenance?new=1&vehicle=${p.vehicleId}&plan=${p.id}&type=${encodeURIComponent(joinCustom(p.type, p.typeClassId))}`;
  const drawerBtn = "inline-flex h-10 items-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 text-sm text-gray-700 shadow-sm hover:bg-gray-50";
  const goBtn = "inline-flex h-10 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-brand-900 shadow-sm hover:bg-brand-500";
  const planHeader = openPlan && (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-display text-lg font-semibold text-brand-900">{openPlan.title}</span>
        <Badge tone={dueBadge(openPlan.days).tone}>{dueBadge(openPlan.days).label}</Badge>
      </div>
      <p className="mt-0.5 truncate text-sm text-gray-600">
        {openPlan.plate} · {openPlan.typeLabel ?? MAINTENANCE_TYPES[openPlan.type]} · كل {openPlan.intervalDays} يوم
      </p>
    </>
  );
  const planBody = openPlan && (
    <>
      <SheetFacts
        items={[
          ["الاستحقاق", <span key="d" className="ltr-nums">{fmtDate(openPlan.due)}</span>],
          ["آخر تنفيذ", openPlan.lastDoneDate ? <span key="l" className="ltr-nums">{fmtDate(openPlan.lastDoneDate)}</span> : "—"],
        ]}
      />
      <h3 className="mt-5 mb-2 text-sm font-semibold text-gray-700">سجل التنفيذ</h3>
      <Table head={["الأمر", "التاريخ", "الإكمال", "الإجمالي", "الحالة"]}>
        {history.length === 0 && <EmptyRow cols={5}>لم يُنفذ أمر لهذه الخطة بعد</EmptyRow>}
        {history.map((h) => (
          <tr key={h.id}>
            <Td>
              <Link href={`/maintenance?open=${h.id}`} className="ltr-nums text-brand-700 hover:underline">
                {h.number}
              </Link>
            </Td>
            <Td className="ltr-nums">{fmtDate(h.orderDate)}</Td>
            <Td className="ltr-nums">{h.completedDate ? fmtDate(h.completedDate) : "—"}</Td>
            <Td className="ltr-nums">{fmt(h.total)}</Td>
            <Td>
              <Badge tone={MAINTENANCE_STATUS[h.status].tone}>{MAINTENANCE_STATUS[h.status].label}</Badge>
            </Td>
          </tr>
        ))}
      </Table>
    </>
  );
  const planActions = (btn: string, primary: string) =>
    openPlan && (
      <>
        {canCreate && !openByPlan.has(openPlan.id) && (
          <Link href={orderHref(openPlan)} className={primary}>
            إنشاء أمر صيانة
          </Link>
        )}
        {canUpdate && (
          <Link href={listHref(BASE, { ...listParams, edit: String(openPlan.id) } as Params, {})} scroll={false} className={btn}>
            <Icon name="pencil" className="size-4" />
            تعديل الخطة
          </Link>
        )}
      </>
    );

  return (
    <>
      <PageHeader title="الصيانة" description={description}>
        <ListActions
          newHref={canUpdate && listHref(BASE, { ...listParams, open: undefined, new: "1" } as Params, {})}
          newLabel="خطة دورية جديدة"
          addHref={canUpdate && `${BASE}?add=1`}
          addLabel="إضافة خطط جماعية"
          importHref={canUpdate && "/import/maintenance-plans"}
        />
      </PageHeader>
      <MaintenanceTabs active="plans" />

      <StatusTabs
        label="استحقاق الخطط الدورية"
        tabs={[
          { key: "", label: "كل الخطط", count: all.length },
          { key: "overdue", label: "متأخرة", count: counts.overdue, attn: true },
          { key: "soon", label: `خلال ${PLAN_ALERT_DAYS} أيام`, count: counts.soon, attn: true },
          { key: "ok", label: "في موعدها", count: all.length - counts.overdue - counts.soon },
        ].map((x) => ({ ...x, href: listHref(BASE, sp, { status: x.key || undefined, open: undefined }), active: (sp.status ?? "") === x.key }))}
      />
      <DocToolbar base={BASE} params={sp} statuses={{}} pay={false} views={false} period={false} sorts={{}} noun="خطة" exportName="الصيانة-الدورية" count={plans.length} placeholder="ابحث باللوحة أو اسم الصيانة" />
      <form className="mb-4 flex flex-wrap items-center gap-2 text-sm print:hidden">
        {(["q", "status"] as const).map((k) => sp[k] && <input key={k} type="hidden" name={k} value={sp[k]} />)}
        <Select name="vehicle" defaultValue={sp.vehicle ?? ""} className="w-36">
          <option value="">كل المركبات</option>
          {vehicles.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
        <Select name="type" defaultValue={sp.type ?? ""} className="w-44">
          <option value="">كل الأنواع</option>
          {Object.entries(MAINTENANCE_TYPES).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
        <button className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm hover:bg-gray-50">تصفية</button>
      </form>

      <div className="md:hidden">
        <DocCards empty={empty}>
          {plans.map((p) => (
            <DocCard
              key={p.id}
              href={listHref(BASE, sp, { open: String(p.id) })}
              number={p.title}
              status={dueBadge(p.days)}
              date={p.due}
              party={<Plate>{p.plate}</Plate>}
              meta={
                <>
                  <span>{p.typeLabel ?? MAINTENANCE_TYPES[p.type]}</span>
                  <span>كل {p.intervalDays} يوم</span>
                </>
              }
              next={canCreate && !openByPlan.has(p.id) && p.days <= PLAN_ALERT_DAYS ? "أنشئ أمر صيانة" : null}
              active={p.id === openId}
            />
          ))}
        </DocCards>
      </div>
      <div className="max-md:hidden">
        {selectable.length > 0 && (
          <ActionForm id={BULK_FORM} action={bulkPlanOrders} resetOnSuccess={false}>
            <input type="hidden" name="date" defaultValue={today} />
            <SelectionGate form={BULK_FORM} empty={null}>
              <BulkBar>
                <SelectionTotal form={BULK_FORM} noun="خطة" />
                <span className="mx-1 h-6 w-px bg-white/15" aria-hidden />
                <SubmitButton pendingLabel="جارٍ الإنشاء…" className="!py-1.5">
                  إنشاء أوامر صيانة اليوم
                </SubmitButton>
              </BulkBar>
            </SelectionGate>
          </ActionForm>
        )}
        <Table head={[selectable.length ? <SelectAll key="all" form={BULK_FORM} /> : "", "الصيانة", "المركبة والنوع", "كل", "آخر تنفيذ", "الاستحقاق", "الخطوة التالية", ""]}>
          {plans.length === 0 && <EmptyRow cols={8}>{empty}</EmptyRow>}
          {plans.map((p) => {
            const openOrder = openByPlan.get(p.id);
            const go = listHref(BASE, sp, { open: String(p.id) });
            const badge = dueBadge(p.days);
            return (
              <ClickRow key={p.id} href={go} className={`transition hover:bg-brand-50/40 ${p.id === openId ? "bg-brand-50/70" : ""}`}>
                <Td>{selectable.some((x) => x.id === p.id) && <RowCheck form={BULK_FORM} id={p.id} amount="0" />}</Td>
                <Td>
                  <Link href={go} scroll={false} className="font-medium text-brand-700 hover:underline">
                    {p.title}
                  </Link>
                </Td>
                <Td>
                  <Plate>{p.plate}</Plate>
                  <Sub>{p.typeLabel ?? MAINTENANCE_TYPES[p.type]}</Sub>
                </Td>
                <Td className="ltr-nums whitespace-nowrap">{p.intervalDays} يوم</Td>
                <Td className="ltr-nums whitespace-nowrap">{p.lastDoneDate ? fmtDate(p.lastDoneDate) : "—"}</Td>
                <StatusCell status={badge} sub={fmtDate(p.due)} />
                <NextStepCell
                  {...(openOrder
                    ? { href: `/maintenance?open=${openOrder.id}`, label: `${openOrder.number} · ${MAINTENANCE_STATUS[openOrder.status].label}` }
                    : canCreate
                      ? { href: orderHref(p), label: "أنشئ أمر صيانة", go: p.days <= PLAN_ALERT_DAYS }
                      : { note: "—" })}
                />
                <EdgeCell tone={badge.tone} />
              </ClickRow>
            );
          })}
        </Table>
      </div>
      {openPlan && (
        <>
          <MobileSheet closeHref={listHref(BASE, sp, { open: undefined })} label={`الخطة ${openPlan.title}`} header={planHeader} footer={planActions(sheetBtn, sheetPrimary)}>
            {planBody}
          </MobileSheet>
          <DeskDrawer closeHref={listHref(BASE, sp, { open: undefined })} label={`الخطة ${openPlan.title}`} header={planHeader} footer={planActions(drawerBtn, goBtn)}>
            {planBody}
          </DeskDrawer>
        </>
      )}
      {canUpdate && (sp.new === "1" || editId) && (
        <PlanPanel
          id={editId}
          closeHref={listHref(BASE, listParams as Params, {})}
          savedHref={listHref(BASE, listParams as Params, { open: "ID" }).replace("open=ID", "open={id}")}
        />
      )}
    </>
  );
}
