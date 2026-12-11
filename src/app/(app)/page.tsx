import Link from "next/link";
import { LinkButton, Chevron } from "@/components/ui";
import type { CSSProperties, ReactNode } from "react";
import { db } from "@/db";
import { requireUser } from "@/lib/auth";
import { can, scopeFor } from "@/lib/permissions";
import { daysBetween, todayRiyadh } from "@/lib/dates";
import { setupSteps } from "@/lib/setup";
import { buildAlerts } from "@/lib/alerts";
import { alertKindsFor, expiringDocuments } from "@/lib/documents";
import { days, ownerShort } from "@/lib/doc-alerts";
import { PERIODS, alertCounts, cashFlow, balances, collected, financials, fleetStatus, monthlyTrend, operations, receivablesAging, resolvePeriod, topCustomers, unbilledTrips, vehicleProfit, type Period } from "@/lib/dashboard";
import { incomeStatement } from "@/lib/reports";
import { revenueBreakdown } from "@/lib/accruals";
import type { Entity } from "@/lib/permissions";
import { WAYBILL_STATUS, type WaybillStatus } from "@/data/waybills";
import { CountUp } from "@/components/count-up";
import { Icon, Truck, type IconName } from "@/components/icons";
import { DateInput } from "@/components/date-input";
import { PeriodRangeForm } from "@/components/period-range-form";
import { currentSchema } from "@/db/tenant";
import { AccessRequests } from "./users/access-requests";
import { AiTip } from "@/components/ai-tip";
import { entityPhotos, HOME_BANNER_DEFAULT } from "@/lib/photos";
import { Drill, FormulaDrill, type Formula } from "@/components/drill";
import { sourceHref } from "@/lib/source-lines";
import { pctChange } from "@/lib/pct";
import { cashDrills, incomeFormulas, incomeStatementDrills, marginFormula, periodSource, type Src } from "@/lib/drill-formulas";


const money = (v: number) => Math.round(v).toLocaleString("en");
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);
// الهامش بلا معنى إن كان الإيراد صفراً أو سالباً (إشعارات دائنة تفوق الفواتير)
const marginNote = (part: number, revenue: number) => (revenue > 0 ? `هامش ${pct(part, revenue)}%` : "هامش —");
const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const delay = (i: number) => ({ "--i": i }) as CSSProperties;

// ألوان مراحل الرحلة على الشريط
const STAGE_COLOR: Record<WaybillStatus, string> = {
  draft: "bg-gray-300",
  in_transit: "bg-sky-500",
  delivered: "bg-brand-500",
  approved: "bg-emerald-500",
  invoiced: "bg-asphalt-700",
  rejected: "bg-red-400",
};

type Tab = "overview" | "income" | "cash";
const TABS: { key: Tab; label: string; icon: IconName }[] = [
  { key: "overview", label: "نظرة عامة", icon: "home" },
  { key: "income", label: "قائمة الدخل", icon: "chart" },
  { key: "cash", label: "التدفق النقدي", icon: "cash" },
];
export default async function Dashboard({
  searchParams,
}: {
  searchParams: Promise<{
    denied?: string;
    p?: string;
    from?: string;
    to?: string;
    tab?: string;
  }>;
}) {
  const user = await requireUser();
  const sp = await searchParams;
  const { denied } = sp;
  const today = todayRiyadh();
  const period = resolvePeriod(sp, today);
  const range = period;

  const canFinance = can(user.perms, "accounts", "view");
  const canReports = can(user.perms, "financial_reports", "view");
  const canOps = can(user.perms, "waybills", "view");
  const canFleet = can(user.perms, "vehicles", "view");
  const canSales = can(user.perms, "sales_invoices", "view");
  const ownOnly = scopeFor(user.perms, "waybills", "view") === "own";
  const tab: Tab = (sp.tab === "income" || sp.tab === "cash") && canFinance ? sp.tab : "overview";
  const ov = tab === "overview";

  const [fin, prevTrend, bal, aging, coll, ops, prevOps, vehicles, fleet, customers, alerts, unbilled, income, cash] = await Promise.all([
    canFinance ? financials(db, range) : null,
    canFinance && ov ? monthlyTrend(db, today) : null,
    canFinance ? balances(db, today) : null,
    canSales && ov ? receivablesAging(db, today) : null,
    canSales && ov ? collected(db, range.from, range.to) : null,
    canOps ? operations(db, range.from, range.to, ownOnly ? user.id : undefined) : null,
    canOps && ov ? operations(db, range.prevFrom, range.prevTo, ownOnly ? user.id : undefined) : null,
    canFinance && ov ? vehicleProfit(db, range.from, range.to) : null,
    canFleet && ov ? fleetStatus(db) : null,
    canSales && ov ? topCustomers(db, range.from, range.to) : null,
    alertCounts(db, today, alertKindsFor(user.perms)),
    canSales && ov ? unbilledTrips(db) : null,
    tab === "income"
      ? incomeStatement(db, {
          from: range.from,
          to: range.to,
          compareFrom: range.prevFrom,
          compareTo: range.prevTo,
        })
      : null,
    tab === "cash" ? cashFlow(db, range.from, range.to) : null,
  ]);
  // رابط إعدادات القسم يظهر لمن يملك صلاحية فتحها فقط
  const setting = (href: string, entity?: Entity) => (!entity || can(user.perms, entity, "view") ? href : undefined);

  const now = new Date();
  const gregorian = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Riyadh",
  }).format(now);
  const hijri = new Intl.DateTimeFormat("ar-SA-u-ca-islamic-umalqura-nu-latn", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Riyadh",
  }).format(now);

  // معالج الإعداد يظهر لمدير النظام حتى تكتمل خطواته
  const setup = user.perms.isAdmin ? await setupSteps(db) : [];
  const setupDone = setup.filter((x) => x.done).length;

  // التنبيهات: ما يحتاج تدخلاً، كل واحد يفتح القسم المعني (نفسها في جرس التنبيهات).
  // تنبيهات الوثائق لها قسم «الوثائق والامتثال» الثابت أعلى الصفحة، فلوحة التنبيهات للتشغيل فقط.
  const activeAlerts = buildAlerts(user, alerts, bal, today).filter((a) => a.group === "ops");
  const docKinds = alertKindsFor(user.perms);
  const compliance = docKinds.length ? await expiringDocuments(db, today, docKinds) : null;

  const cur = fin?.current;
  const prev = fin?.previous;
  // عكس استحقاق الشهر الماضي يخفّض إيراد أول الشهر (وقد يجعله سالباً) حتى تُفوتر رحلاته؛ يُشرح تحت الرقم (ملاحظة العميل التجريبي، الجولة 5)
  // الرقم صافٍ محاسبي فيُسمى «صافي إيراد الفترة» ويُفصل تحته: فُوتر · عكس مستحق · مستحق · إشعارات (ملاحظة العميل التجريبي 7، 2026-12-01)
  const rb = cur ? await revenueBreakdown(db, period.from, period.to) : null;
  const signed = (v: number) => (v < 0 ? `−${money(-v)}` : money(v));
  const revenueNote =
    [
      rb && (rb.reversal || rb.accrual || rb.notes || rb.other) ? `فُوتر ${money(rb.invoiced)}` : "",
      rb?.reversal ? `عكس مستحق ${signed(rb.reversal)}` : "",
      rb?.accrual ? `مستحق غير مفوتر ${signed(rb.accrual)}` : "",
      rb?.notes ? `إشعارات ${signed(rb.notes)}` : "",
      rb?.other ? `أخرى ${signed(rb.other)}` : "",
      ops ? `قيمة رحلات الفترة ${money(ops.value)}` : "",
    ]
      .filter(Boolean)
      .join(" · ") || undefined;

  // «مصدر الرقم»: كل رقم مالي يفتح قيوده بنفس الفترة، والمحسوب يفتح معادلته (لمن يرى التقارير المالية)
  const per = `من ${period.from} إلى ${period.to}`;
  const src = periodSource(period.from, period.to);
  const incomeHref = `/reports/income?from=${period.from}&to=${period.to}`;
  const fx = cur && canReports ? incomeFormulas({ revenue: cur.revenue, cost: cur.directCost, admin: cur.admin }, { from: period.from, to: period.to, period: per, fmt: money, reportHref: incomeHref }) : null;
  const balHref = (title: string, codes: string[], sign: 1 | -1, expected: number) => (canReports ? sourceHref({ title, to: today, codes, mode: "bal", sign, expected }) : undefined);
  // صورة الشركة المرفوعة من «بيانات المنشأة»، وإلا صورة البرنامج (Pexels، استخدام تجاري مجاني)
  const homePhoto = (await entityPhotos(db, "company_profile", [1], "banner")).get(1) ?? HOME_BANNER_DEFAULT;
  const monthEnd = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5)), 0)).toISOString().slice(0, 10);

  return (
    <>
      {can(user.perms, "users", "update") && <AccessRequests schema={await currentSchema()} compact />}
      <AiTip userId={user.id} />
      {/* لوحة القيادة: طريق تعبره شاحنة */}
      <section
        className="relative z-10 mb-4 rounded-2xl bg-brand-700 bg-cover bg-center px-5 pt-6 pb-16 text-white shadow-lg [print-color-adjust:exact] sm:px-7 sm:pt-7"
        style={{ backgroundImage: `linear-gradient(to left, rgba(10,60,56,0.94) 0%, rgba(10,60,56,0.8) 45%, rgba(10,60,56,0.25) 85%), url(${homePhoto})` }}
      >
        <div className="relative flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="flex items-center gap-2 text-sm text-brand-300">
              <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-semibold text-white">لوحة القيادة</span>
              {gregorian}
            </p>
            <h1 className="mt-2 font-display text-2xl font-bold sm:text-3xl">أهلاً، {user.name}</h1>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-white/75">
              {ops ? `${ops.trips} رحلة · ${period.label}` : "لوحة البداية"}
              {cur ? ` · فُوتر ${money(rb?.invoiced ?? cur.revenue)} ر.س${cur.revenue > 0 ? ` · مجمل ربح ${pct(cur.gross, cur.revenue)}%` : ""}` : ""}
              {activeAlerts.length ? ` · ${activeAlerts.length} تنبيه تشغيل يحتاج متابعة (الجرس يعدّ معها الوثائق وأحداث السائقين غير المقروءة)` : ""}
            </p>
          </div>
          <div className="flex min-w-0 max-w-full flex-col items-start gap-3 sm:items-end">
            <div className="flex items-center gap-2 rounded-full bg-black/20 px-4 py-2 text-xs text-white/85 backdrop-blur-sm">
              <Icon name="calendar" className="size-4 text-brand-300" />
              {hijri}
            </div>
            <PeriodPicker period={period} tab={tab} />
          </div>
        </div>
        <div className="absolute inset-x-0 bottom-0 h-12 overflow-hidden rounded-b-2xl bg-asphalt-900/75 backdrop-blur-sm">
          <div className="road-line-h road-moving-h absolute inset-x-0 bottom-3 opacity-80" />
          <div className="drive-across absolute bottom-2 print:hidden">
            <Truck className="truck-bump w-16" spinning />
          </div>
        </div>
      </section>
      {denied && <p className="mb-4 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800">ليست لديك صلاحية لفتح الصفحة المطلوبة.</p>}
      {"warning" in period && period.warning && (
        <p role="alert" className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">
          {period.warning}
        </p>
      )}
      {setupDone < setup.length && (
        <Link
          href="/setup"
          className="mb-6 flex flex-wrap items-center gap-4 rounded-2xl border border-brand-500/60 bg-brand-50 p-4 shadow-sm transition hover:border-brand-600 hover:shadow"
        >
          <span className="flex size-10 items-center justify-center rounded-full bg-brand-600 text-white">
            <Icon name="settings" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-asphalt-900">أكمل إعداد شركتك ({setupDone} من {setup.length} خطوات)</div>
            <div className="text-sm text-gray-600">الخطوة التالية: {setup.find((x) => !x.done)?.title}</div>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-white sm:w-40">
            <div className="h-full rounded-full bg-brand-600" style={{ width: `${Math.round((setupDone / setup.length) * 100)}%` }} />
          </div>
          <span className="inline-flex items-center gap-1 rounded-lg border border-brand-600/25 bg-white px-2.5 py-1 text-sm font-semibold text-brand-700">متابعة الإعداد <Chevron /></span>
        </Link>
      )}

      {compliance && <CompliancePanel docs={compliance} today={today} uploads={alerts.pendingDocUploads} noHandover={can(user.perms, "vehicles", "view") ? alerts.noHandover : 0} />}

      {canFinance && (
        <nav className="mb-6 flex gap-1 overflow-x-auto rounded-xl border border-black/[0.06] bg-white p-1 shadow-sm">
          {TABS.map((t) => (
            <Link
              key={t.key}
              href={dashHref(period, t.key)}
              className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm whitespace-nowrap transition sm:flex-none sm:px-4 ${t.key === tab ? "bg-asphalt-900 font-semibold text-brand-300 shadow" : "text-gray-600 hover:bg-concrete hover:text-brand-900"}`}
            >
              <Icon name={t.icon} className="size-4" />
              {t.label}
            </Link>
          ))}
        </nav>
      )}

      {income && <IncomeTab r={income} period={period} costs={fin?.costs ?? []} canReports={canReports} settings={setting("/accounts", "accounts")} />}
      {cash && <CashTab r={cash} period={period} canReports={canReports} settings={setting("/bank-accounts", "accounts")} />}

      {ov && (
        <>
          {/* المؤشرات المالية الرئيسية */}
          {cur && prev && (
            <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
              <Kpi i={0} label="صافي إيراد الفترة" value={cur.revenue} prev={prev.revenue} icon="chart" href={canReports ? src({ title: "صافي إيراد الفترة", codes: ["4"], sign: -1, expected: cur.revenue }) : "/invoices"} unit="ر.س" note={revenueNote} />
              <Kpi i={1} label="تكاليف التشغيل" value={cur.directCost} prev={prev.directCost} icon="truck" href={canReports ? src({ title: "تكاليف التشغيل", codes: ["5"], expected: cur.directCost }) : "/waybills?status=approved"} unit="ر.س" invert />
              <Kpi i={2} label="مجمل الربح" value={cur.gross} prev={prev.gross} icon="target" formula={fx?.gross} unit="ر.س" note={marginNote(cur?.gross ?? 0, cur?.revenue ?? 0)} />
              <Kpi i={3} label="صافي الربح" value={cur.net} prev={prev.net} icon="ledger" formula={fx?.dashNet} href={canReports ? undefined : "/accounts"} unit="ر.س" note={`بعد مصروفات إدارية ${money(cur.admin)}`} />
            </div>
          )}

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
            <div className="flex min-w-0 flex-col gap-6 xl:col-span-2">
              {/* الرحلات والشحنات */}
              {ops && prevOps && (
                <Panel i={4} title="الرحلات والشحنات" icon="waybill" settings={setting("/routes", "routes")} href="/waybills" more="كل الشحنات">
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                    <Stat label="الرحلات" value={ops.trips} prev={prevOps.trips} href={`/waybills?from=${period.from}&to=${period.to}`} />
                    <Stat label="دولية (الكويت)" value={ops.international} sub={`${pct(ops.international, ops.trips)}%`} />
                    <Stat label="الكيلومترات" value={ops.km} prev={prevOps.km} />
                    <Stat label="الأطنان المنقولة" value={Math.round(ops.tons)} sub={`${ops.customers} عميل`} />
                  </div>
                  {ops.trips + (ops.byStatus.rejected ?? 0) > 0 && (
                    <>
                      <div className="mt-5 flex h-3 overflow-hidden rounded-full bg-gray-100">
                        {(Object.keys(WAYBILL_STATUS) as WaybillStatus[]).map((st, k) =>
                          ops.byStatus[st] ? (
                            <div
                              key={st}
                              className={`grow-x ${STAGE_COLOR[st]}`}
                              style={{
                                ...delay(k),
                                width: `${pct(ops.byStatus[st], ops.trips + (ops.byStatus.rejected ?? 0))}%`,
                              }}
                            />
                          ) : null,
                        )}
                      </div>
                      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs">
                        {(Object.keys(WAYBILL_STATUS) as WaybillStatus[]).map((st) => (
                          <Link key={st} href={`/waybills?status=${st}&from=${period.from}&to=${period.to}`} className="flex items-center gap-1.5 text-gray-600 hover:text-brand-700">
                            <span className={`size-2.5 rounded-full ${STAGE_COLOR[st]}`} />
                            {WAYBILL_STATUS[st].label}
                            <span className="ltr-nums font-semibold text-gray-800">{ops.byStatus[st] ?? 0}</span>
                          </Link>
                        ))}
                      </div>
                    </>
                  )}
                  {ops.carrier > 0 && <p className="mt-3 text-xs text-gray-500">منها {ops.carrier} رحلة بناقلين خارجيين.</p>}
                </Panel>
              )}

              {/* الإيراد والتكلفة شهرياً */}
              {prevTrend && (
                <Panel i={5} title="الإيراد والتكاليف آخر 6 أشهر" icon="chart" settings={setting("/accounts", "accounts")}>
                  <TrendChart data={prevTrend} hrefFor={canReports ? (m) => `/reports/income?from=${m}-01&to=${monthEnd(m)}` : undefined} />
                </Panel>
              )}

              {/* الديزل والمصروفات */}
              {fin && (
                <Panel i={6} title="أين تذهب التكاليف" icon="fuel" settings={setting("/accounts", "accounts")} sub={period.label}>
                  {fin.costs.length === 0 ? (
                    <Empty>لا توجد تكاليف مرحّلة في هذه الفترة.</Empty>
                  ) : (
                    <div className="flex flex-col gap-3">
                      {fin.costs
                        .sort((a, b) => b.amount - a.amount)
                        .map((c, k) => (
                          <Bar key={c.key} i={k} label={c.label} value={c.amount} total={cur!.directCost} highlight={c.key === "fuel"} href={canReports ? src({ title: c.label, codes: c.codes, expected: c.amount }) : undefined} />
                        ))}
                    </div>
                  )}
                  {ops && ops.liters > 0 && (
                    <div className="mt-5 grid grid-cols-3 gap-3 rounded-xl bg-brand-50/70 p-4 text-center text-sm">
                      <MiniStat label="لترات الديزل" value={money(ops.liters)} />
                      <MiniStat label="متوسط سعر اللتر" value={(ops.fuelCost / ops.liters).toFixed(2)} />
                      <MiniStat label="ديزل لكل كم" value={ops.km ? (ops.fuelCost / ops.km).toFixed(2) : "—"} />
                    </div>
                  )}
                </Panel>
              )}

              {/* ربحية المركبات */}
              {vehicles && (
                <Panel
                  i={7}
                  title="ربحية المركبات"
                  icon="truck"
                  settings={setting("/cost-centers", "cost_centers")}
                  href={canReports ? "/reports/fleet-profit" : "/vehicles"}
                  more={canReports ? "تقرير الربحية" : "المركبات"}
                  sub={period.label}
                >
                  {vehicles.length === 0 ? (
                    <Empty>تظهر بعد اعتماد الشحنات وإصدار فواتيرها.</Empty>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="text-xs text-gray-500">
                          <tr>
                            {["المركبة", "الرحلات", "الإيراد", "التكلفة", "منها ديزل", "الربح", "الهامش"].map((h) => (
                              <th key={h} className="px-2 py-2 text-start font-medium">
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {vehicles.slice(0, 10).map((v) => {
                            const d = canReports ? vehicleDrill(v, src, per, period) : null;
                            return (
                              <tr key={v.id} className="hover:bg-brand-50/50">
                                <td className="px-2 py-2 font-medium">
                                  <Drill href={d?.report} tip="افتح ربحية هذه المركبة بالتفصيل">
                                    {v.name}
                                  </Drill>
                                </td>
                                <td className="ltr-nums px-2 py-2">
                                  <Drill href={v.trips && v.vehicleId ? `/waybills?q=${encodeURIComponent(v.name)}&from=${period.from}&to=${period.to}` : undefined} tip="شحنات المركبة في الفترة">
                                    {v.trips || "—"}
                                  </Drill>
                                </td>
                                <td className="ltr-nums px-2 py-2">
                                  <Drill href={d?.revenue}>{money(v.revenue)}</Drill>
                                </td>
                                <td className="ltr-nums px-2 py-2">
                                  <Drill href={d?.cost}>{money(v.cost)}</Drill>
                                </td>
                                <td className="ltr-nums px-2 py-2 text-gray-500">
                                  <Drill href={d?.fuel}>{money(v.fuel)}</Drill>
                                </td>
                                <td className={`ltr-nums px-2 py-2 font-semibold ${v.profit < 0 ? "text-red-600" : "text-emerald-700"}`}>{d ? <FormulaDrill formula={d.profit}>{money(v.profit)}</FormulaDrill> : money(v.profit)}</td>
                                <td className="ltr-nums px-2 py-2 text-gray-500">{d && v.revenue > 0 ? <FormulaDrill formula={d.margin}>{`${pct(v.profit, v.revenue)}%`}</FormulaDrill> : v.revenue > 0 ? `${pct(v.profit, v.revenue)}%` : "—"}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Panel>
              )}
            </div>

            {/* على الجوال تظهر التنبيهات والوضع المالي أولاً */}
            <div className="order-first flex flex-col gap-6 xl:order-none">
              {/* التنبيهات */}
              <Panel i={4} title="تنبيهات التشغيل" icon="alert" settings={setting("/settings")} sub={activeAlerts.length ? `${activeAlerts.length}` : undefined}>
                {activeAlerts.length === 0 ? (
                  <Empty>لا شيء يحتاج تدخلاً الآن.</Empty>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {activeAlerts.map((a) => (
                      <li key={a.text}>
                        <Link
                          href={a.href}
                          className={`group flex items-center gap-3 rounded-xl border-s-4 px-3 py-2.5 text-sm transition hover:-translate-x-1 ${
                            a.tone === "red" ? "border-red-500 bg-red-50 text-red-800" : a.tone === "amber" ? "border-brand-600 bg-brand-50 text-amber-900" : "border-sky-400 bg-sky-50 text-sky-900"
                          }`}
                        >
                          <Icon name={a.icon} className="size-4 shrink-0" />
                          <span className="flex-1">{a.text}</span>
                          <span className="opacity-0 transition group-hover:opacity-100"><Chevron /></span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                {/* الجرس يجمع التشغيل والوثائق وأحداث السائقين، فعدده قد يختلف عن هذه اللوحة */}
                <p className="mt-3 flex flex-wrap items-center gap-2 text-xs text-gray-500">
                  عدد الجرس يشمل أيضاً تنبيهات الوثائق وأحداث السائقين.
                  <LinkButton href="/notifications" prefetch={false}>كل التنبيهات</LinkButton>
                </p>
              </Panel>

              {/* الوضع المالي */}
              {bal && (
                <Panel i={5} title="الوضع المالي الآن" icon="cash" settings={setting("/bank-accounts", "accounts")} href={canReports ? "/reports/balance-sheet" : undefined} more={canReports ? "المركز المالي" : undefined}>
                  <dl className="flex flex-col divide-y divide-gray-100 text-sm">
                    <Line label="النقدية في الصناديق والبنوك" value={bal.cash} strong href={balHref("النقدية في الصناديق والبنوك", ["1101", "1102"], 1, bal.cash) ?? "/receipts"} />
                    <Line label="مستحق من العملاء" value={bal.receivable} href={balHref("مستحق من العملاء", ["1103"], 1, bal.receivable) ?? "/invoices"} />
                    {unbilled && unbilled.count > 0 && <Line label={`رحلات منفذة لم تُفوتر (${unbilled.count})`} value={unbilled.value} href="/waybills?status=unbilled" />}
                    <Line label="عهد السائقين والموظفين" value={bal.custody} href={balHref("عهد السائقين والموظفين", ["1105"], 1, bal.custody) ?? "/expenses"} />
                    <Line label="مستحق للموردين والناقلين" value={bal.payable} href={balHref("مستحق للموردين والناقلين", ["2101", "2102", "2103", "2104", "2105"], -1, bal.payable) ?? "/payments"} />
                    <Line label="ضريبة القيمة المضافة المستحقة" value={bal.vat} href={balHref("ضريبة القيمة المضافة المستحقة", ["2109", "2110", "1108"], -1, bal.vat)} />
                  </dl>
                  {coll && (
                    <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                      حُصّل {period.label}:{" "}
                      <Drill href={canReports ? `/receipts` : undefined} tip="سندات القبض">
                        {money(coll.total)} ر.س في {coll.count} سند
                      </Drill>
                      .
                    </p>
                  )}
                </Panel>
              )}

              {/* أعمار الذمم */}
              {aging && aging.notDue + aging.d30 + aging.d60 + aging.d90 > 0 && (
                <Panel i={6} title="أعمار ذمم العملاء" icon="invoice" settings={setting("/contracts", "contracts")} href="/invoices" more="الفواتير">
                  <div className="flex flex-col gap-3">
                    {[
                      { label: "لم تستحق بعد", value: aging.notDue, color: "bg-emerald-500", dmax: 0 },
                      { label: "متأخرة حتى 30 يوماً", value: aging.d30, color: "bg-brand-500", dmin: 1, dmax: 30 },
                      { label: "31 إلى 60 يوماً", value: aging.d60, color: "bg-asphalt-600", dmin: 31, dmax: 60 },
                      { label: "أكثر من 60 يوماً", value: aging.d90, color: "bg-red-500", dmin: 61 },
                    ].map((b, k) => (
                      <Bar
                        key={b.label}
                        i={k}
                        label={b.label}
                        value={b.value}
                        total={aging.notDue + aging.d30 + aging.d60 + aging.d90}
                        color={b.color}
                        href={canReports ? sourceHref({ title: `فواتير ${b.label}`, to: today, doc: "open", dmin: b.dmin, dmax: b.dmax, mode: "net", sign: 1, expected: b.value }) : undefined}
                      />
                    ))}
                    {/* مطابقة مع «مستحق من العملاء» (رصيد 1103): الفرق سندات قبض غير مطبقة وإشعارات وأرصدة دون فاتورة (ملاحظة العميل التجريبي 8) */}
                    {bal && Math.abs(bal.receivable - (aging.notDue + aging.d30 + aging.d60 + aging.d90)) > 0.005 && (
                      <div className="flex items-center justify-between gap-2 border-t border-dashed border-gray-200 pt-2 text-xs text-gray-600">
                        <span>غير مربوط بفاتورة (قبض غير مطبق، إشعارات، أرصدة افتتاحية)</span>
                        <Drill href={balHref("ذمم العملاء غير المربوطة بفاتورة", ["1103"], 1, bal.receivable)}>
                          <span className="ltr-nums font-medium">{(() => { const d = bal.receivable - (aging.notDue + aging.d30 + aging.d60 + aging.d90); return d < 0 ? `−${money(-d)}` : money(d); })()}</span>
                        </Drill>
                      </div>
                    )}
                    {bal && (
                      <div className="flex items-center justify-between gap-2 text-xs font-semibold text-gray-700">
                        <span>= مستحق من العملاء في الدفتر</span>
                        <span className="ltr-nums">{money(bal.receivable)}</span>
                      </div>
                    )}
                  </div>
                </Panel>
              )}

              {/* الأسطول */}
              {fleet && (
                <Panel i={7} title="حالة الأسطول" icon="truck" settings={setting("/assignments", "vehicles")} href="/vehicles" more="المركبات">
                  <div className="grid grid-cols-2 gap-3">
                    <Tile label="مركبات عاملة" value={fleet.active} of={fleet.total} tone="green" href="/vehicles" />
                    <Tile label="في رحلة الآن" value={fleet.onTrip} of={fleet.active} tone="blue" href="/waybills?status=in_transit" />
                    <Tile label="في الصيانة" value={fleet.maintenance} tone="amber" href="/vehicles" />
                    <Tile label="متوقفة" value={fleet.stopped} tone="red" href="/vehicles" />
                  </div>
                  <p className="mt-3 text-xs text-gray-500">
                    {fleet.assigned} مركبة مسندة لسائق · {fleet.drivers} سائق نشط
                    {fleet.idleDrivers ? ` منهم ${fleet.idleDrivers} بلا مركبة` : ""}.
                  </p>
                </Panel>
              )}

              {/* أكبر العملاء */}
              {customers && customers.length > 0 && (
                <Panel i={8} title="أكبر العملاء" icon="people" settings={setting("/customers", "parties")} sub={period.label}>
                  <ol className="flex flex-col gap-2.5 text-sm">
                    {customers.map((c, k) => (
                      <li key={c.id} className="flex items-center gap-3">
                        <span className="flex size-6 items-center justify-center rounded-full bg-asphalt-900 font-display text-xs text-brand-300">{k + 1}</span>
                        <span className="min-w-0 flex-1 truncate">
                          <Drill href={canReports ? `/reports/party-statement?party=${c.id}&from=${period.from}&to=${period.to}` : undefined} tip="كشف حساب العميل">
                            {c.name}
                          </Drill>
                        </span>
                        <span className="ltr-nums font-semibold">
                          <Drill href={canReports ? sourceHref({ title: `فواتير ${c.name}`, from: period.from, to: period.to, partyId: c.id, doc: "inv", mode: "net", sign: 1, expected: c.revenue }) : undefined}>{money(c.revenue)}</Drill>
                        </span>
                        {c.outstanding > 0.5 && <span className="ltr-nums text-xs text-amber-700">متبقي {money(c.outstanding)}</span>}
                      </li>
                    ))}
                  </ol>
                </Panel>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}

// ───────────── عناصر اللوحة ─────────────

function Kpi({ i, label, value, prev, icon, href, formula, unit, note, invert = false }: { i: number; label: string; value: number; prev: number; icon: IconName; href?: string; formula?: Formula; unit: string; note?: string; invert?: boolean }) {
  const change = pctChange(value, prev);
  // للتكاليف: الزيادة سيئة
  const good = change === null ? null : invert ? change <= 0 : change >= 0;
  const body = (
    <div className="group relative h-full overflow-hidden rounded-2xl border border-black/[0.06] bg-white p-5 shadow-[0_4px_16px_-8px_rgba(27,33,38,0.1)] transition duration-300 hover:-translate-y-1 hover:shadow-lg">
      <div className="flex items-start justify-between gap-3">
        <div className="text-sm text-gray-500">{label}</div>
        <span className="flex size-10 items-center justify-center rounded-xl bg-brand-50 text-brand-700 transition group-hover:bg-brand-600 group-hover:text-white">
          <Icon name={icon} />
        </span>
      </div>
      <div className="mt-2 flex items-baseline gap-1.5">
        <CountUp value={Math.round(value)} className={`font-display text-3xl font-semibold ${value < 0 ? "text-red-600" : "text-brand-900"}`} />
        <span className="text-xs text-gray-400">{unit}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        {change !== null && (
          <span className={`ltr-nums rounded-full px-2 py-0.5 font-medium ${good ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
            {change > 0 ? "▲" : change < 0 ? "▼" : "■"} {Math.abs(change)}%
          </span>
        )}
        <span className="text-gray-400">{note ?? (change !== null ? "عن الفترة السابقة" : "لا مقارنة بعد")}</span>
      </div>
      <div className="road-line-h absolute inset-x-0 bottom-0 h-1 origin-right scale-x-0 transition-transform duration-500 group-hover:scale-x-100" />
    </div>
  );
  return (
    // عمود مرن: البطاقة تأخذ ما بقي من الارتفاع ورابط «مصدر الرقم» تحتها، فلا تمتد البطاقة فوقه (كانت h-full فتغطيه على الجوال)
    <div className="animate-rise stagger flex flex-col" style={delay(i)}>
      {formula ? (
        <>
          <FormulaDrill formula={formula} className="block flex-1 rounded-2xl" card>
            {body}
          </FormulaDrill>
          {/* المعادلة تُفتح بالنقر على البطاقة، والرابط تحتها يفتح «مصدر الرقم» بكل قيوده مباشرة (ملاحظة العميل التجريبي 26) */}
          {formula.allHref && (
            <LinkButton href={formula.allHref} prefetch={false} className="mx-2 mt-1">
              مصدر الرقم: كل القيود
            </LinkButton>
          )}
        </>
      ) : href ? (
        <Link href={href} prefetch={false} className="block h-full rounded-2xl">
          {body}
        </Link>
      ) : (
        body
      )}
    </div>
  );
}

function Panel({ i, title, icon, href, more, sub, settings, children }: { i: number; title: string; icon: IconName; href?: string; more?: string; sub?: string; settings?: string; children: ReactNode }) {
  return (
    <section className="animate-rise stagger rounded-2xl border border-black/[0.06] bg-white p-5 shadow-[0_4px_16px_-8px_rgba(27,33,38,0.08)]" style={delay(i)}>
      <header className="mb-4 flex flex-wrap items-center gap-2">
        <span className="flex size-8 items-center justify-center rounded-lg bg-asphalt-900 text-brand-300">
          <Icon name={icon} className="size-4" />
        </span>
        <h2 className="font-semibold text-brand-900">{title}</h2>
        {sub && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-500">{sub}</span>}
        <span className="ms-auto flex items-center gap-3">
          {href && (
            <LinkButton href={href}>{more ?? "فتح"}</LinkButton>
          )}
          {settings && <SettingsLink href={settings} />}
        </span>
      </header>
      {children}
    </section>
  );
}

function Stat({ label, value, prev, sub, href }: { label: string; value: number; prev?: number; sub?: string; href?: string }) {
  const change = pctChange(value, prev);
  const box = (
    <>
      <div className="text-xs text-gray-500">{label}</div>
      <CountUp value={value} className="mt-1 block font-display text-2xl font-semibold text-brand-900" />
      <div className="ltr-nums text-[11px] text-gray-500">{sub ?? (change === null ? "—" : `${change > 0 ? "▲" : change < 0 ? "▼" : "■"} ${Math.abs(change)}%`)}</div>
    </>
  );
  return href ? (
    <Drill href={href} card tip="اعرض القائمة" className="block rounded-xl bg-concrete/70 p-3">
      {box}
    </Drill>
  ) : (
    <div className="rounded-xl bg-concrete/70 p-3">{box}</div>
  );
}

function Bar({ i, label, value, total, highlight = false, color, href }: { i: number; label: string; value: number; total: number; highlight?: boolean; color?: string; href?: string }) {
  const share = pct(value, total);
  const inner = (
    <>
      <div className="mb-1 flex items-center justify-between gap-2 text-sm">
        <span className={highlight ? "font-semibold text-brand-900" : "text-gray-700"}>{label}</span>
        <span className="ltr-nums text-gray-600">
          {money(value)} <span className="text-xs text-gray-400">({share}%)</span>
        </span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-gray-100">
        <div className={`grow-x h-full rounded-full ${color ?? (highlight ? "bg-brand-600" : "bg-asphalt-600")}`} style={{ ...delay(i), width: `${Math.max(share, 1)}%` }} />
      </div>
    </>
  );
  return href ? (
    <Drill href={href} card className="-m-1.5 block rounded-lg p-1.5">
      {inner}
    </Drill>
  ) : (
    <div>{inner}</div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="ltr-nums font-display text-lg font-semibold text-brand-900">{value}</div>
      <div className="text-xs text-gray-500">{label}</div>
    </div>
  );
}

function Line({ label, value, strong = false, href }: { label: string; value: number; strong?: boolean; href?: string }) {
  const inner = (
    <>
      <dt className="text-gray-600">{label}</dt>
      <dd className={`ltr-nums ${strong ? "font-display text-lg font-semibold text-brand-900" : "font-medium"} ${value < 0 ? "text-red-600" : ""}`}>{money(value)}</dd>
    </>
  );
  return href ? (
    <Link href={href} prefetch={false} title="اعرض من أين جاء هذا الرقم" className="flex items-center justify-between gap-3 py-2.5 hover:text-brand-700 [&_dd]:underline [&_dd]:decoration-dotted [&_dd]:decoration-current/45 [&_dd]:underline-offset-4">
      {inner}
    </Link>
  ) : (
    <div className="flex items-center justify-between py-2.5">{inner}</div>
  );
}

function Tile({ label, value, of, tone, href }: { label: string; value: number; of?: number; tone: "green" | "blue" | "amber" | "red"; href: string }) {
  const tones = {
    green: "text-emerald-700 bg-emerald-50",
    blue: "text-sky-700 bg-sky-50",
    amber: "text-amber-800 bg-brand-50",
    red: "text-red-700 bg-red-50",
  };
  return (
    <Link href={href} className={`rounded-xl p-3 transition hover:-translate-y-0.5 hover:shadow ${tones[tone]}`}>
      <div className="flex items-baseline gap-1">
        <CountUp value={value} className="font-display text-2xl font-semibold" />
        {of !== undefined && <span className="ltr-nums text-xs opacity-60">/ {of}</span>}
      </div>
      <div className="text-xs">{label}</div>
    </Link>
  );
}

/**
 * الوثائق والامتثال (قرار أحمد 2026-11-19): ثابت أعلى الرئيسية لا يُغلق، بأسماء الوثائق والأيام الباقية،
 * منفصل عن تنبيهات التشغيل. وثائقنا الداخلية فقط (الأسطول والسائقون والموظفون والشركة)، الأقرب انتهاءً أولاً.
 */
function CompliancePanel({ docs, today, uploads, noHandover }: { docs: Awaited<ReturnType<typeof expiringDocuments>>; today: string; uploads: number; noHandover: number }) {
  const expired = docs.filter((d) => d.doc.expiryDate! < today).length;
  const shown = docs.slice(0, 8);
  return (
    <section className={`mb-6 rounded-2xl border bg-white p-5 shadow-sm ${expired ? "border-red-300" : docs.length ? "border-brand-500/60" : "border-emerald-200"}`}>
      <header className="mb-3 flex flex-wrap items-center gap-2">
        <span className={`flex size-8 items-center justify-center rounded-lg ${expired ? "bg-red-600 text-white" : "bg-asphalt-900 text-brand-300"}`}>
          <Icon name="shield" className="size-4" />
        </span>
        <h2 className="font-semibold text-brand-900">الوثائق والامتثال</h2>
        {docs.length > 0 && (
          <span className="text-xs text-gray-500">
            {expired > 0 && <b className="ltr-nums text-red-700">منتهية {expired}</b>}
            {expired > 0 && docs.length > expired && "، "}
            {docs.length > expired && <b className="ltr-nums text-amber-800">تقترب {docs.length - expired}</b>}
          </span>
        )}
        <span className="ms-auto flex items-center gap-3 text-xs">
          {noHandover > 0 && (
            <Link href="/assignments" className="rounded-full bg-amber-100 px-2.5 py-1 font-medium text-amber-900 hover:bg-amber-200">
              {noHandover} مركبة مسندة بلا محضر استلام <Chevron className="inline size-3.5" />
            </Link>
          )}
          {uploads > 0 && (
            <Link href="/fleet-documents/submissions" className="rounded-full bg-amber-100 px-2.5 py-1 font-medium text-amber-900 hover:bg-amber-200">
              {uploads} رفعها السائقون بانتظار اعتمادك <Chevron className="inline size-3.5" />
            </Link>
          )}
          <LinkButton href="/fleet-documents">سجل الوثائق</LinkButton>
        </span>
      </header>
      {docs.length === 0 ? (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">كل وثائق الشركة والأسطول والعاملين سارية.</p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {shown.map((d) => {
            const left = daysBetween(today, d.doc.expiryDate!);
            const owner = ownerShort(d.ownerKind, d.owner);
            return (
              <li key={d.doc.id}>
                <Link
                  href={`/fleet-documents/owner/${d.ownerKind}-${d.ownerId}`}
                  className={`flex h-full flex-col gap-0.5 rounded-xl border-s-4 px-3 py-2 text-sm transition hover:-translate-x-0.5 ${left < 0 ? "border-red-500 bg-red-50" : left <= 7 ? "border-red-400 bg-red-50/60" : "border-brand-600 bg-brand-50"}`}
                >
                  <span className="font-medium text-gray-900">{d.type.nameAr}</span>
                  <span className="truncate text-xs text-gray-600">{owner}</span>
                  <span className={`ltr-nums text-xs font-semibold ${left <= 7 ? "text-red-700" : "text-amber-800"}`}>
                    {left < 0 ? `منتهية منذ ${days(-left)}` : left === 0 ? "تنتهي اليوم" : `باقٍ ${days(left)}`} · {d.doc.expiryDate}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {docs.length > shown.length && (
        <Link href="/fleet-documents" className="mt-3 block text-center text-sm font-medium text-brand-700 hover:underline">
          عرض كل الوثائق ({docs.length})
        </Link>
      )}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl bg-concrete/60 px-4 py-6 text-center text-sm text-gray-500">{children}</p>;
}

/** أعمدة مزدوجة: الإيراد (أخضر) مقابل التكلفة (أسفلت) لكل شهر. */
function TrendChart({ data, hrefFor }: { data: { month: string; revenue: number; cost: number }[]; hrefFor?: (month: string) => string }) {
  const max = Math.max(1, ...data.flatMap((d) => [d.revenue, d.cost]));
  return (
    <div>
      <div className="flex h-48 items-end gap-3 border-b border-gray-200 pb-px sm:gap-6">
        {data.map((d, k) => {
          const profit = d.revenue - d.cost;
          return (
            <Drill key={d.month} href={hrefFor?.(d.month)} tip={`قائمة دخل ${MONTHS[Number(d.month.slice(5)) - 1]}`} card className="group relative flex h-full flex-1 flex-col justify-end rounded-md">
              <div className="pointer-events-none absolute -top-2 left-1/2 z-10 hidden -translate-x-1/2 -translate-y-full rounded-lg bg-asphalt-900 px-3 py-2 text-xs whitespace-nowrap text-white shadow-lg group-hover:block">
                <div>إيراد {money(d.revenue)}</div>
                <div>تكلفة {money(d.cost)}</div>
                <div className={profit < 0 ? "text-red-300" : "text-brand-300"}>ربح {money(profit)}</div>
              </div>
              <div className="flex h-full items-end justify-center gap-1">
                <div className="grow-y w-1/2 max-w-7 rounded-t-md bg-brand-500" style={{ ...delay(k), height: `${(d.revenue / max) * 100}%` }} />
                <div className="grow-y w-1/2 max-w-7 rounded-t-md bg-asphalt-600" style={{ ...delay(k), height: `${(d.cost / max) * 100}%` }} />
              </div>
            </Drill>
          );
        })}
      </div>
      <div className="mt-2 flex gap-3 sm:gap-6">
        {data.map((d) => (
          <div key={d.month} className="flex-1 text-center text-xs text-gray-500">
            {MONTHS[Number(d.month.slice(5)) - 1]}
          </div>
        ))}
      </div>
      <div className="mt-3 flex gap-4 text-xs text-gray-600">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-brand-500" /> الإيراد
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-asphalt-600" /> التكاليف والمصروفات
        </span>
      </div>
    </div>
  );
}

// ───────────── الفترة والتبويبات ─────────────

/** رابط اللوحة بنفس الفترة والتبويب، مع تغيير ما يُطلب. */
function dashHref(period: Period, tab: Tab, over: { p?: string } = {}) {
  const q = new URLSearchParams();
  const p = over.p ?? period.key;
  if (p !== "month") q.set("p", p);
  if (p === "custom") {
    q.set("from", period.from);
    q.set("to", period.to);
  }
  if (tab !== "overview") q.set("tab", tab);
  const s = q.toString();
  return s ? `/?${s}` : "/";
}

function PeriodPicker({ period, tab }: { period: Period; tab: Tab }) {
  return (
    // max-w-full: الأب عمود items-start فيأخذ عرض محتواه، فدونه يتجاوز شريط الفترات حافة الشاشة على الجوال بدل أن يُسحب
    <div className="flex max-w-full flex-wrap items-center gap-2 sm:justify-end">
      <nav className="flex max-w-full overflow-x-auto rounded-full bg-black/20 p-1 text-xs backdrop-blur-sm">
        {(Object.keys(PERIODS) as (keyof typeof PERIODS)[]).map((k) => (
          <Link key={k} href={dashHref(period, tab, { p: k })} aria-current={k === period.key ? "page" : undefined} className={`rounded-full px-2.5 py-1.5 whitespace-nowrap transition sm:px-3.5 ${k === period.key ? "bg-white font-semibold text-brand-700" : "text-white/80 hover:text-white"}`}>
            {PERIODS[k]}
          </Link>
        ))}
      </nav>
      {/* فترة مخصصة: من تاريخ إلى تاريخ */}
      <details data-dropdown className="group relative">
        <summary
          className={`flex cursor-pointer list-none items-center gap-1.5 rounded-full px-3.5 py-2 text-xs transition ${period.key === "custom" ? "bg-white font-semibold text-brand-700" : "bg-black/20 text-white/80 backdrop-blur-sm hover:text-white"}`}
        >
          <Icon name="calendar" className="size-3.5" />
          {period.key === "custom" ? <span className="ltr-nums">{period.label}</span> : "فترة مخصصة"}
        </summary>
        <PeriodRangeForm action="/" className="absolute start-0 z-20 mt-2 flex w-64 sm:start-auto sm:end-0 flex-col gap-3 rounded-xl bg-white p-4 text-sm text-gray-700 shadow-xl">
          <input type="hidden" name="p" value="custom" />
          {tab !== "overview" && <input type="hidden" name="tab" value={tab} />}
          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500">من تاريخ</span>
            <DateInput name="from" required defaultValue={period.from} className="rounded-lg border border-gray-200 px-3 py-2 focus:border-brand-500 focus:outline-none" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500">إلى تاريخ</span>
            <DateInput name="to" required defaultValue={period.to} className="rounded-lg border border-gray-200 px-3 py-2 focus:border-brand-500 focus:outline-none" />
          </label>
          <button className="rounded-lg bg-asphalt-900 py-2 font-semibold text-brand-300 transition hover:bg-asphalt-800">عرض الفترة</button>
        </PeriodRangeForm>
      </details>
    </div>
  );
}

function SettingsLink({ href }: { href: string }) {
  return (
    <Link href={href} title="إعدادات القسم" aria-label="إعدادات القسم" className="flex size-7 items-center justify-center rounded-lg text-gray-400 transition hover:rotate-45 hover:bg-brand-50 hover:text-brand-700">
      <Icon name="settings" className="size-4" />
    </Link>
  );
}

const change = pctChange;

function Delta({ cur, prev, invert = false }: { cur: number; prev: number | null | undefined; invert?: boolean }) {
  const c = change(cur, prev);
  if (c === null) return <span className="text-xs text-gray-300">—</span>;
  const good = invert ? c <= 0 : c >= 0;
  return (
    <span className={`ltr-nums rounded-full px-2 py-0.5 text-[11px] font-medium ${good ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
      {c > 0 ? "▲" : c < 0 ? "▼" : "■"} {Math.abs(c)}%
    </span>
  );
}

// ───────────── تبويب قائمة الدخل ─────────────

type Income = Awaited<ReturnType<typeof incomeStatement>>;

function IncomeTab({ r, period, costs, canReports, settings }: { r: Income; period: Period; costs: { key: string; label: string; amount: number; codes: string[] }[]; canReports: boolean; settings?: string }) {
  const sec = (k: string) => r.sections.find((x) => x.key === k)!;
  const revenue = sec("revenue").current;
  const prevRevenue = sec("revenue").previous ?? 0;
  const p = r.previous;
  const subtotal: Record<string, { label: string; cur: number; prev: number | null }> = {
    cost: { label: "مجمل الربح", cur: r.current.gross, prev: p?.gross ?? null },
    admin: {
      label: "الربح التشغيلي",
      cur: r.current.operating,
      prev: p?.operating ?? null,
    },
    finance: {
      label: "الربح قبل الزكاة",
      cur: r.current.beforeZakat,
      prev: p?.beforeZakat ?? null,
    },
    zakat: { label: "صافي الربح", cur: r.current.net, prev: p?.net ?? null },
  };
  const totalCost = costs.reduce((t, c) => t + c.amount, 0);
  const full = canReports ? `/reports/income?from=${period.from}&to=${period.to}` : undefined;
  const per = `من ${period.from} إلى ${period.to}`;
  const dr = canReports ? incomeStatementDrills(r.sections, { from: period.from, to: period.to, period: per, fmt: money, reportHref: full }) : null;
  const src = periodSource(period.from, period.to);
  const margin = (title: string, f: Formula | undefined, v: number) => (dr && f && revenue > 0 ? marginFormula(title, f, revenue, dr.revenueHref, `${v}%`, { fmt: money, period: per }) : undefined);
  return (
    <>
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kpi i={0} label="الإيرادات" value={revenue} prev={prevRevenue} icon="chart" href={dr?.revenueHref ?? "/invoices"} unit="ر.س" />
        <Kpi i={1} label="مجمل الربح" value={r.current.gross} prev={p?.gross ?? 0} icon="target" formula={dr?.formulas.gross} unit="ر.س" note={marginNote(r.current.gross, revenue)} />
        <Kpi i={2} label="الربح التشغيلي" value={r.current.operating} prev={p?.operating ?? 0} icon="truck" formula={dr?.formulas.operating} unit="ر.س" note={marginNote(r.current.operating, revenue)} />
        <Kpi i={3} label="صافي الربح" value={r.current.net} prev={p?.net ?? 0} icon="ledger" formula={dr?.formulas.net} unit="ر.س" note={marginNote(r.current.net, revenue)} />
      </div>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="min-w-0 xl:col-span-2">
          <Panel i={4} title="قائمة الدخل" icon="ledger" sub={period.label} href={full} more="التقرير الكامل" settings={settings}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-gray-500">
                  <tr>
                    <th className="px-2 py-2 text-start font-medium">البند</th>
                    <th className="px-2 py-2 text-right font-medium">الفترة</th>
                    <th className="px-2 py-2 text-right font-medium">الفترة السابقة</th>
                    <th className="px-2 py-2 text-right font-medium">التغير</th>
                    <th className="px-2 py-2 text-right font-medium">من الإيراد</th>
                  </tr>
                </thead>
                <tbody>
                  {r.sections.map((s) => {
                    const sub = subtotal[s.key];
                    const invert = s.key !== "revenue";
                    if (!s.lines.length && !sub) return null;
                    return (
                      <SectionRows key={s.key}>
                        {s.lines.length > 0 && (
                          <>
                            <tr className="bg-concrete/60">
                              <td colSpan={5} className="px-2 py-1.5 text-xs font-semibold text-asphalt-700">
                                {s.label}
                              </td>
                            </tr>
                            {s.lines.map((l) => (
                              <tr key={l.code} className="border-b border-gray-50 hover:bg-brand-50/40">
                                <td className="px-2 py-1.5 ps-4 text-gray-700">
                                  <span className="ltr-nums inline-block w-12 text-xs text-gray-400">{l.code}</span>
                                  <Drill href={dr?.line(s, l)} tip="قيود هذا الحساب في الفترة">
                                    {l.name}
                                  </Drill>
                                </td>
                                <td className="ltr-nums px-2 py-1.5 text-right">
                                  <Drill href={dr?.line(s, l)}>{money(l.current)}</Drill>
                                </td>
                                <td className="ltr-nums px-2 py-1.5 text-right text-gray-500">{money(l.previous ?? 0)}</td>
                                <td className="px-2 py-1.5 text-right">
                                  <Delta cur={l.current} prev={l.previous} invert={invert} />
                                </td>
                                <td className="ltr-nums px-2 py-1.5 text-right text-xs text-gray-500">{revenue > 0 ? `${pct(l.current, revenue)}%` : "—"}</td>
                              </tr>
                            ))}
                            <tr className="text-gray-600">
                              <td className="px-2 py-1.5 ps-4 text-xs">إجمالي {s.label}</td>
                              <td className="ltr-nums px-2 py-1.5 text-right font-medium">
                                <Drill href={dr?.section(s)}>{money(s.current)}</Drill>
                              </td>
                              <td className="ltr-nums px-2 py-1.5 text-right text-gray-500">{money(s.previous ?? 0)}</td>
                              <td className="px-2 py-1.5 text-right">
                                <Delta cur={s.current} prev={s.previous} invert={invert} />
                              </td>
                              <td />
                            </tr>
                          </>
                        )}
                        {sub && (
                          <tr className={`border-y-2 ${s.key === "zakat" ? "border-brand-500 bg-brand-50" : "border-gray-100"}`}>
                            <td className="px-2 py-2.5 font-semibold text-brand-900">{sub.label}</td>
                            <td className={`ltr-nums px-2 py-2.5 text-right font-display text-base font-semibold ${sub.cur < 0 ? "text-red-600" : "text-brand-900"}`}>{dr ? <FormulaDrill formula={dr.subtotal[s.key]}>{money(sub.cur)}</FormulaDrill> : money(sub.cur)}</td>
                            <td className="ltr-nums px-2 py-2.5 text-right text-gray-500">{money(sub.prev ?? 0)}</td>
                            <td className="px-2 py-2.5 text-right">
                              <Delta cur={sub.cur} prev={sub.prev} />
                            </td>
                            <td className="ltr-nums px-2 py-2.5 text-right text-xs font-medium text-gray-600">{revenue > 0 ? `${pct(sub.cur, revenue)}%` : "—"}</td>
                          </tr>
                        )}
                      </SectionRows>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-gray-400">
              الأرقام من القيود المرحّلة فقط. المقارنة بالفترة{" "}
              <span className="ltr-nums">
                {period.prevFrom} ← {period.prevTo}
              </span>
              .
            </p>
          </Panel>
        </div>
        <div className="flex flex-col gap-6">
          <Panel i={5} title="هوامش الربح" icon="target">
            <div className="flex flex-col gap-4">
              {[
                { label: "هامش مجمل الربح", v: pct(r.current.gross, revenue), pv: pct(p?.gross ?? 0, prevRevenue), f: dr?.formulas.gross },
                { label: "هامش الربح التشغيلي", v: pct(r.current.operating, revenue), pv: pct(p?.operating ?? 0, prevRevenue), f: dr?.formulas.operating },
                { label: "هامش صافي الربح", v: pct(r.current.net, revenue), pv: pct(p?.net ?? 0, prevRevenue), f: dr?.formulas.net },
              ].map((m, k) => {
                const mf = margin(m.label, m.f, m.v);
                const inner = (
                <>
                  <div className="mb-1 flex items-center justify-between text-sm">
                    <span className="text-gray-700">{m.label}</span>
                    <span className="ltr-nums font-display font-semibold text-brand-900">
                      {revenue > 0 ? `${m.v}%` : "—"} <span className="text-xs font-normal text-gray-400">كان {prevRevenue > 0 ? `${m.pv}%` : "—"}</span>
                    </span>
                  </div>
                  <div className="h-2.5 overflow-hidden rounded-full bg-gray-100">
                    <div
                      className={`grow-x h-full rounded-full ${m.v < 0 ? "bg-red-500" : "bg-brand-500"}`}
                      style={{
                        ...delay(k),
                        width: revenue > 0 ? `${Math.min(100, Math.max(Math.abs(m.v), 1))}%` : "0%",
                      }}
                    />
                  </div>
                </>
                );
                return mf ? (
                  <FormulaDrill key={m.label} formula={mf} card className="-m-1.5 block rounded-lg p-1.5">
                    {inner}
                  </FormulaDrill>
                ) : (
                  <div key={m.label}>{inner}</div>
                );
              })}
            </div>
          </Panel>
          <Panel i={6} title="تكاليف التشغيل" icon="fuel" href={canReports ? `/reports/fleet-profit?from=${period.from}&to=${period.to}` : undefined} more="حسب المركبة">
            {costs.length === 0 ? (
              <Empty>لا توجد تكاليف مرحّلة في هذه الفترة.</Empty>
            ) : (
              <div className="flex flex-col gap-3">
                {[...costs]
                  .sort((a, b) => b.amount - a.amount)
                  .map((c, k) => (
                    <Bar key={c.key} i={k} label={c.label} value={c.amount} total={totalCost} highlight={c.key === "fuel"} href={canReports ? src({ title: c.label, codes: c.codes, expected: c.amount }) : undefined} />
                  ))}
              </div>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}

function SectionRows({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

// ───────────── تبويب التدفق النقدي ─────────────

type Cash = Awaited<ReturnType<typeof cashFlow>>;

function CashTab({ r, period, canReports, settings }: { r: Cash; period: Period; canReports: boolean; settings?: string }) {
  const ledger = (id: number) => (canReports ? `/reports/ledger?from=${period.from}&to=${period.to}&account=${id}` : undefined);
  const cd = canReports ? cashDrills(r, period.from, period.to, money) : null;
  return (
    <>
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <CashKpi i={0} label="رصيد أول الفترة" value={r.opening} icon="cash" href={cd?.opening} />
        <CashKpi i={1} label="المقبوضات" value={r.inflow} icon="cash" tone="in" href={cd?.inflow} />
        <CashKpi i={2} label="المدفوعات" value={r.outflow} icon="invoice" tone="out" href={cd?.outflow} />
        <CashKpi i={3} label="رصيد آخر الفترة" value={r.closing} icon="ledger" formula={cd?.closing} note={`صافي التغير ${r.net > 0 ? "+" : ""}${money(r.net)}`} />
      </div>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-6 xl:col-span-2">
          <Panel i={4} title="قائمة التدفق النقدي" icon="exchange" sub={period.label} settings={settings}>
            {r.sections.every((s) => s.items.length === 0) ? (
              <Empty>لا توجد حركة على الصناديق أو البنوك في هذه الفترة.</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-xs text-gray-500">
                    <tr>
                      <th className="px-2 py-2 text-start font-medium">البند</th>
                      <th className="px-2 py-2 text-end font-medium">داخل</th>
                      <th className="px-2 py-2 text-end font-medium">خارج</th>
                      <th className="px-2 py-2 text-end font-medium">الصافي</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b border-gray-100">
                      <td className="px-2 py-2 text-gray-600">رصيد النقدية أول الفترة</td>
                      <td />
                      <td />
                      <td className="ltr-nums px-2 py-2 text-end font-medium">
                        <Drill href={cd?.opening}>{money(r.opening)}</Drill>
                      </td>
                    </tr>
                    {r.sections
                      .filter((s) => s.items.length)
                      .map((s) => (
                        <SectionRows key={s.key}>
                          <tr className="bg-concrete/60">
                            <td colSpan={4} className="px-2 py-1.5 text-xs font-semibold text-asphalt-700">
                              {s.label}
                            </td>
                          </tr>
                          {s.items.map((l) => (
                            <tr key={l.key} className="border-b border-gray-50 hover:bg-brand-50/40">
                              <td className="px-2 py-1.5 ps-4">
                                {l.href ? (
                                  <Link href={l.href} className="text-gray-700 hover:text-brand-700">
                                    {l.label}
                                  </Link>
                                ) : (
                                  l.label
                                )}
                              </td>
                              <td className="ltr-nums px-2 py-1.5 text-end text-emerald-700">{l.in ? <Drill href={cd?.item(l, "in")}>{money(l.in)}</Drill> : "—"}</td>
                              <td className="ltr-nums px-2 py-1.5 text-end text-red-600">{l.out ? <Drill href={cd?.item(l, "out")}>{money(l.out)}</Drill> : "—"}</td>
                              <td className={`ltr-nums px-2 py-1.5 text-end font-medium ${l.net < 0 ? "text-red-600" : ""}`}>
                                <Drill href={cd?.item(l, "net")}>{money(l.net)}</Drill>
                              </td>
                            </tr>
                          ))}
                          <tr className="border-y-2 border-gray-100">
                            <td className="px-2 py-2 font-semibold text-brand-900">صافي النقد من {s.label}</td>
                            <td />
                            <td />
                            <td className={`ltr-nums px-2 py-2 text-end font-semibold ${s.net < 0 ? "text-red-600" : "text-brand-900"}`}>
                              <Drill href={cd?.section(s)}>{money(s.net)}</Drill>
                            </td>
                          </tr>
                        </SectionRows>
                      ))}
                    <tr className="border-y-2 border-brand-500 bg-brand-50">
                      <td className="px-2 py-2.5 font-semibold text-brand-900">رصيد النقدية آخر الفترة</td>
                      <td className="ltr-nums px-2 py-2.5 text-end text-emerald-700">
                        <Drill href={cd?.inflow}>{money(r.inflow)}</Drill>
                      </td>
                      <td className="ltr-nums px-2 py-2.5 text-end text-red-600">
                        <Drill href={cd?.outflow}>{money(r.outflow)}</Drill>
                      </td>
                      <td className={`ltr-nums px-2 py-2.5 text-end font-display text-base font-semibold ${r.closing < 0 ? "text-red-600" : "text-brand-900"}`}>{cd ? <FormulaDrill formula={cd.closing}>{money(r.closing)}</FormulaDrill> : money(r.closing)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-xs text-gray-400">التحويل بين الصناديق والبنوك لا يظهر هنا لأنه لا يغيّر رصيد النقدية.</p>
          </Panel>
          <Panel i={5} title={r.daily ? "المقبوضات والمدفوعات يومياً" : "المقبوضات والمدفوعات شهرياً"} icon="chart">
            {r.series.length === 0 ? <Empty>لا توجد حركة في هذه الفترة.</Empty> : <CashChart data={r.series} daily={r.daily} hrefFor={canReports ? (k) => (k.length === 10 ? `/reports/cash-flow?from=${k}&to=${k}` : `/reports/cash-flow?from=${k}-01&to=${new Date(Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)), 0)).toISOString().slice(0, 10)}`) : undefined} />}
          </Panel>
        </div>
        <div className="flex flex-col gap-6">
          <Panel i={6} title="الصناديق والبنوك" icon="building" href="/bank-accounts" more="الحسابات" settings={settings}>
            {r.accounts.length === 0 ? (
              <Empty>لا توجد حسابات نقدية بحركة بعد.</Empty>
            ) : (
              <ul className="flex flex-col divide-y divide-gray-100 text-sm">
                {r.accounts.map((a) => {
                  const href = ledger(a.id);
                  const body = (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-gray-800">{a.name}</span>
                        <span className={`ltr-nums font-display font-semibold ${a.closing < 0 ? "text-red-600" : "text-brand-900"}`}>{money(a.closing)}</span>
                      </div>
                      <div className="ltr-nums mt-1 flex gap-3 text-[11px] text-gray-500">
                        <span>أول {money(a.opening)}</span>
                        {a.in > 0 && <span className="text-emerald-700">+{money(a.in)}</span>}
                        {a.out > 0 && <span className="text-red-600">−{money(a.out)}</span>}
                      </div>
                    </>
                  );
                  return (
                    <li key={a.code} className="py-2.5">
                      {href ? (
                        <Link href={href} className="block hover:text-brand-700">
                          {body}
                        </Link>
                      ) : (
                        body
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
          <Panel i={7} title="من أين جاء النقد وأين ذهب" icon="target">
            <FlowSplit sections={r.sections} hrefFor={cd?.item} />
          </Panel>
        </div>
      </div>
    </>
  );
}

function CashKpi({ i, label, value, icon, tone, note, href, formula }: { i: number; label: string; value: number; icon: IconName; tone?: "in" | "out"; note?: string; href?: string; formula?: Formula }) {
  const card = (
      <div className="relative h-full overflow-hidden rounded-2xl border border-black/[0.06] bg-white p-5 shadow-[0_4px_16px_-8px_rgba(27,33,38,0.1)]">
        <div className="flex items-start justify-between gap-3">
          <div className="text-sm text-gray-500">{label}</div>
          <span className={`flex size-10 items-center justify-center rounded-xl ${tone === "in" ? "bg-emerald-50 text-emerald-700" : tone === "out" ? "bg-red-50 text-red-600" : "bg-brand-50 text-brand-700"}`}>
            <Icon name={icon} />
          </span>
        </div>
        <div className="mt-2 flex items-baseline gap-1.5">
          <CountUp value={Math.round(value)} className={`font-display text-3xl font-semibold ${value < 0 ? "text-red-600" : "text-brand-900"}`} />
          <span className="text-xs text-gray-400">ر.س</span>
        </div>
        {note && <div className="ltr-nums mt-2 text-xs text-gray-500">{note}</div>}
      </div>
  );
  return (
    <div className="animate-rise stagger" style={delay(i)}>
      {formula ? (
        <FormulaDrill formula={formula} card className="block h-full rounded-2xl">
          {card}
        </FormulaDrill>
      ) : href ? (
        <Drill href={href} card className="block h-full rounded-2xl">
          {card}
        </Drill>
      ) : (
        card
      )}
    </div>
  );
}


/** نسبة كل نشاط من المقبوضات والمدفوعات. */
function FlowSplit({ sections, hrefFor }: { sections: Cash["sections"]; hrefFor?: (l: Cash["sections"][number]["items"][number], side: "in" | "out") => string }) {
  const items = sections.flatMap((s) => s.items);
  const tin = items.reduce((t, l) => t + l.in, 0);
  const tout = items.reduce((t, l) => t + l.out, 0);
  if (!tin && !tout) return <Empty>لا توجد حركة في هذه الفترة.</Empty>;
  return (
    <div className="flex flex-col gap-5">
      {[
        {
          title: "المقبوضات",
          total: tin,
          pick: (l: (typeof items)[number]) => l.in,
          side: "in" as const,
          color: "bg-emerald-500",
        },
        {
          title: "المدفوعات",
          total: tout,
          pick: (l: (typeof items)[number]) => l.out,
          side: "out" as const,
          color: "bg-asphalt-600",
        },
      ].map((g) => (
        <div key={g.title}>
          <div className="mb-2 text-xs font-semibold text-gray-500">{g.title}</div>
          <div className="flex flex-col gap-3">
            {items
              .filter((l) => g.pick(l) > 0)
              .sort((a, b) => g.pick(b) - g.pick(a))
              .slice(0, 5)
              .map((l, k) => (
                <Bar key={l.key} i={k} label={l.label} value={g.pick(l)} total={g.total} color={g.color} href={hrefFor?.(l, g.side)} />
              ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function CashChart({ data, daily, hrefFor }: { data: { key: string; in: number; out: number }[]; daily: boolean; hrefFor?: (key: string) => string }) {
  const max = Math.max(1, ...data.flatMap((d) => [d.in, d.out]));
  const label = (k: string) => (daily ? String(Number(k.slice(8))) : MONTHS[Number(k.slice(5, 7)) - 1]);
  return (
    <div>
      <div className={`flex h-48 items-end border-b border-gray-200 pb-px ${daily ? "gap-1" : "gap-3 sm:gap-6"}`}>
        {data.map((d, k) => (
          <Drill key={d.key} href={hrefFor?.(d.key)} tip="التدفق النقدي لهذه الفترة" card className="group relative flex h-full flex-1 flex-col justify-end rounded-md">
            <div className="pointer-events-none absolute -top-2 left-1/2 z-10 hidden -translate-x-1/2 -translate-y-full rounded-lg bg-asphalt-900 px-3 py-2 text-xs whitespace-nowrap text-white shadow-lg group-hover:block">
              <div className="ltr-nums text-white/60">{d.key}</div>
              <div>مقبوض {money(d.in)}</div>
              <div>مدفوع {money(d.out)}</div>
              <div className={d.in - d.out < 0 ? "text-red-300" : "text-brand-300"}>صافي {money(d.in - d.out)}</div>
            </div>
            <div className="flex h-full items-end justify-center gap-0.5">
              <div className="grow-y w-1/2 max-w-7 rounded-t-md bg-emerald-500" style={{ ...delay(k % 12), height: `${(d.in / max) * 100}%` }} />
              <div className="grow-y w-1/2 max-w-7 rounded-t-md bg-asphalt-600" style={{ ...delay(k % 12), height: `${(d.out / max) * 100}%` }} />
            </div>
          </Drill>
        ))}
      </div>
      <div className={`mt-2 flex ${daily ? "gap-1" : "gap-3 sm:gap-6"}`}>
        {data.map((d) => (
          <div key={d.key} className="ltr-nums flex-1 text-center text-[11px] text-gray-500">
            {label(d.key)}
          </div>
        ))}
      </div>
      <div className="mt-3 flex gap-4 text-xs text-gray-600">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-emerald-500" /> المقبوضات
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-asphalt-600" /> المدفوعات
        </span>
      </div>
    </div>
  );
}

/** روابط ومعادلات صف مركبة في «ربحية المركبات»: كل رقم على مركز تكلفتها بنفس الفترة. */
function vehicleDrill(v: { id: number; vehicleId: number | null; name: string; revenue: number; cost: number; fuel: number; profit: number }, src: Src, per: string, period: Period) {
  const report = `/reports/fleet-profit?from=${period.from}&to=${period.to}${v.vehicleId ? `&id=${v.vehicleId}` : ""}`;
  const revenue = src({ title: `إيراد ${v.name}`, codes: ["4"], costCenterId: v.id, sign: -1, expected: v.revenue });
  const cost = src({ title: `تكاليف ${v.name}`, codes: ["5"], costCenterId: v.id, expected: v.cost });
  const fuel = src({ title: `ديزل ${v.name}`, codes: ["5101"], costCenterId: v.id, expected: v.fuel });
  const profit: Formula = {
    title: `ربح ${v.name}`,
    value: money(v.profit),
    period: per,
    rows: [
      { label: "الإيراد", note: "حسابات 4 على مركز تكلفتها", value: money(v.revenue), href: revenue },
      { op: "−", label: "تكاليف التشغيل", note: "حسابات 5 على مركز تكلفتها", value: money(v.cost), href: cost },
    ],
    allHref: src({ title: `ربح ${v.name}`, codes: ["4", "5"], costCenterId: v.id, sign: -1, expected: v.profit }),
    reportHref: report,
    reportLabel: "ربحية المركبة بالتفصيل",
  };
  const margin = marginFormula(`هامش ${v.name}`, profit, v.revenue, revenue, `${pct(v.profit, v.revenue)}%`, { fmt: money, period: per });
  return { report, revenue, cost, fuel, profit, margin };
}
