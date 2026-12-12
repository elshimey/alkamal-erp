import { and, asc, eq, gte, lte } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import { todayRiyadh } from "@/lib/dates";
import { accountLedger } from "@/lib/reports";
import { payrollRunBalances } from "@/lib/payroll";
import { monthLabel } from "@/data/payroll";
import Link from "next/link";
import { employeeOptions } from "@/lib/lookups";
import { FormCombo } from "@/components/form-combo";
import { Drill } from "@/components/drill";
import { sourceHref } from "@/lib/source-lines";
import { C, MemoCell, money, param, PeriodFilter, periodFrom, ReportHeader, type ReportParams, RTable, SourceLink } from "../report-ui";

/**
 * كشف حساب موظف: حساب راتبه المستحق (2107…: الراتب والعمولات والخصومات والصرف) وحساب عهدته (1105…)،
 * كلٌّ بحركاته ورصيده. السائق عهدته حساب سجله في السائقين.
 */
export default async function EmployeeStatementPage({ searchParams }: { searchParams: Promise<ReportParams> }) {
  await requirePermission("financial_reports", "view");
  const sp = await searchParams;
  const today = todayRiyadh();
  const { from, to } = periodFrom(sp, today);
  const employeeId = Number(param(sp, "employee")) || null;
  const [options, emp] = await Promise.all([
    employeeOptions(),
    employeeId
      ? db
          .select({ name: s.employees.nameAr, payable: s.employees.payableAccountId, custody: s.employees.custodyAccountId, driverCustody: s.drivers.custodyAccountId })
          .from(s.employees)
          .leftJoin(s.drivers, eq(s.drivers.employeeId, s.employees.id))
          .where(eq(s.employees.id, employeeId))
          .then((r) => r[0])
      : null,
  ]);
  const accountIds = emp ? [emp.payable, emp.driverCustody ?? emp.custody].filter((x): x is number => !!x) : [];
  const ledgers = await Promise.all(accountIds.map((accountId) => accountLedger(db, { accountId, from, to })));
  // قسائم رواتبه في الفترة: صافي الشهر والمستحق والمصروف والباقي من المسير نفسه (طلب أحمد 2026-12-11)
  const runs = employeeId
    ? await db
        .select({ id: s.payrollRuns.id, month: s.payrollRuns.month, number: s.payrollRuns.number, status: s.payrollRuns.status })
        .from(s.payrollLines)
        .innerJoin(s.payrollRuns, eq(s.payrollRuns.id, s.payrollLines.runId))
        .where(and(eq(s.payrollLines.employeeId, employeeId), gte(s.payrollRuns.month, `${from.slice(0, 7)}-01`), lte(s.payrollRuns.month, to)))
        .orderBy(asc(s.payrollRuns.month))
    : [];
  const slips = await Promise.all(runs.map(async (r) => ({ ...r, b: (await payrollRunBalances(db, r.id)).get(employeeId!)! })));
  const dayBefore = new Date(Date.parse(from) - 86400000).toISOString().slice(0, 10);
  return (
    <>
      <ReportHeader title={emp ? `كشف حساب الموظف: ${emp.name}` : "كشف حساب موظف وعهدته"} period={`من ${from} إلى ${to}`} filename={`كشف-موظف-${emp?.name ?? ""}-${from}-${to}`}>
        <PeriodFilter from={from} to={to} today={today}>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-gray-700">الموظف</span>
            <div className="w-72 max-w-full">
              <FormCombo name="employee" options={options} defaultValue={employeeId ? String(employeeId) : ""} required placeholder="اكتب اسم الموظف أو السائق…" />
            </div>
          </label>
        </PeriodFilter>
      </ReportHeader>
      {!emp ? (
        <p className="rounded-2xl bg-white p-8 text-center text-gray-500 shadow-sm">اختر موظفاً أو سائقاً لعرض حساب راتبه وعهدته.</p>
      ) : ledgers.length === 0 ? (
        <p className="rounded-2xl bg-white p-8 text-center text-gray-500 shadow-sm">لا حساب راتب أو عهدة لهذا الموظف بعد (يُفتح مع أول مسير أو عهدة).</p>
      ) : (
        ledgers.map((l) => {
          const payable = l.account.code.startsWith("2");
          const k = payable ? -1 : 1;
          return (
            <section key={l.account.id} className="mb-8 print:break-inside-auto">
              <h2 className="mb-1 text-base font-semibold text-brand-900">
                {payable ? "الراتب المستحق" : "العهدة"} · <span className="ltr-nums">{l.account.code}</span> {l.account.nameAr}
              </h2>
              <p className="mb-3 text-xs text-gray-500">{payable ? "الرصيد = ما تستحقه للموظف (رواتب وعمولات لم تُصرف)." : "الرصيد = ما عند الموظف من نقد الشركة؛ السالب صرفه من جيبه ويستحق تعويضاً."}</p>
              <RTable name={payable ? "الراتب المستحق" : "العهدة"} head={["التاريخ", "المستند", "القيد", "البيان", "مدين", "دائن", "الرصيد"]}>
                <tr className="bg-gray-50 font-semibold">
                  <C className="ltr-nums">{from}</C>
                  <C />
                  <C />
                  <C>رصيد افتتاحي</C>
                  <C />
                  <C />
                  <C num>
                    <Drill href={sourceHref({ title: `${l.account.code} ${l.account.nameAr}: رصيد افتتاحي`, to: dayBefore, codes: [`=${l.account.code}`], mode: "bal", sign: k as 1 | -1, expected: l.opening * k })}>{money(l.opening * k, false)}</Drill>
                  </C>
                </tr>
                {l.lines.map((x, i) => (
                  <tr key={i}>
                    <C className="ltr-nums whitespace-nowrap">{x.entry_date}</C>
                    <C className="text-xs whitespace-nowrap">
                      <SourceLink type={x.source_type} id={x.source_id} entryId={x.entry_id} />
                    </C>
                    <C className="ltr-nums text-xs text-gray-500"><a href={`/journal/${x.entry_id}`} className="drill">{x.number}</a></C>
                    <MemoCell text={x.description ?? x.entry_description} />
                    <C num>{money(x.debit)}</C>
                    <C num>{money(x.credit)}</C>
                    <C num className="font-medium">
                      {money(x.balance * k, false)}
                    </C>
                  </tr>
                ))}
                <tr className="bg-asphalt-900/5 font-bold text-brand-900">
                  <C />
                  <C />
                  <C />
                  <C>الإجمالي والرصيد الختامي</C>
                  <C num>{money(l.debit, false)}</C>
                  <C num>{money(l.credit, false)}</C>
                  <C num>{money(l.closing * k, false)}</C>
                </tr>
              </RTable>
            </section>
          );
        })
      )}
      {slips.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-1 text-base font-semibold text-brand-900">قسائم الرواتب في الفترة</h2>
          <p className="mb-3 text-xs text-gray-500">المستحق = الرصيد السابق في حساب راتبه + صافي الشهر. كل قسيمة تُفتح وتُطبع وتُرسل للموظف.</p>
          <RTable name="قسائم الرواتب" head={["الشهر", "المسير", "صافي الشهر", "رصيد سابق", "المستحق", "صُرف", "الباقي", "القسيمة"]}>
            {slips.map((x) => (
              <tr key={x.id}>
                <C>{monthLabel(x.month)}</C>
                <C className="ltr-nums text-xs">
                  <a href={`/payroll/${x.id}`} className="drill">{x.number}</a>
                </C>
                <C num>{money(x.b.net, false)}</C>
                <C num>{money(x.b.prev, false)}</C>
                <C num className="font-medium">{money(x.b.due, false)}</C>
                <C num>{x.status === "draft" ? "مسودة" : money(x.b.paid, false)}</C>
                <C num className="font-medium">{x.status === "draft" ? "—" : x.b.carriedTo ? `رُحّل إلى ${monthLabel(x.b.carriedTo.month)}` : money(x.b.left, false)}</C>
                <C>
                  <Link href={`/payroll/${x.id}/slip/${employeeId}`} className="drill text-xs">
                    القسيمة
                  </Link>
                </C>
              </tr>
            ))}
          </RTable>
        </section>
      )}
    </>
  );
}
