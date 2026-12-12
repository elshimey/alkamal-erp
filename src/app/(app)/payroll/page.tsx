import Link from "next/link";
import { MonthInput } from "@/components/date-input";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { todayRiyadh } from "@/lib/dates";
import { monthLabel, PAYROLL_STATUS } from "@/data/payroll";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Badge, Card, EmptyRow, Field, Input, PageHeader, Table, Td } from "@/components/ui";
import { PayrollTabs } from "./tabs";
import { createRun } from "./actions";
import { fmt } from "@/lib/format";
import { DocCards } from "@/components/doc-card";
import { DocCardFace, Facts } from "@/components/list-card";
import { cardShell, STRIPE } from "@/components/card-styles";

export default async function PayrollPage() {
  const user = await requirePermission("payroll", "view");
  const runs = await db
    .select({
      r: s.payrollRuns,
      count: sql<number>`count(${s.payrollLines.id})::int`,
      gross: sql<string>`coalesce(sum(${s.payrollLines.basic} + ${s.payrollLines.housing} + ${s.payrollLines.otherAllowances}), 0)`,
      commissions: sql<string>`coalesce(sum(${s.payrollLines.commissions}), 0)`,
      violations: sql<string>`coalesce(sum(${s.payrollLines.violations}), 0)`,
      net: sql<string>`coalesce(sum(${s.payrollLines.net}), 0)`,
      paid: sql<string>`(select coalesce(sum(${s.payrollPayments.amount}), 0) from ${s.payrollPayments} where ${s.payrollPayments.runId} = ${s.payrollRuns.id})`,
    })
    .from(s.payrollRuns)
    .leftJoin(s.payrollLines, eq(s.payrollLines.runId, s.payrollRuns.id))
    .groupBy(s.payrollRuns.id)
    .orderBy(desc(s.payrollRuns.month));
  const today = todayRiyadh();
  // المعتمد الذي صُرف لبعض موظفيه: «مصروف جزئياً»
  const statusOf = (r: (typeof runs)[number]) =>
    r.r.status === "approved" && Number(r.paid) > 0 ? ({ label: "مصروف جزئياً", tone: "blue" } as const) : PAYROLL_STATUS[r.r.status];

  return (
    <>
      <PageHeader
        title="الرواتب"
        description="مسير لكل شهر: يُبنى تلقائياً من رواتب الموظفين وعمولات الشحنات المعتمدة وأقساط السلف ومخالفات السائقين، ثم تعدّل الغياب والإضافات، فتعتمد قيد الاستحقاق، ثم تصرف لكل موظف وحده أو لعدة موظفين، ولكل موظف قسيمة راتب تُطبع وتُرسل له."
      />
      <PayrollTabs active="runs" />
      {can(user.perms, "payroll", "create") && (
        <Card title="مسير جديد" className="mb-6">
          <ActionForm action={createRun} className="flex flex-wrap items-end gap-3">
            <Field label="الشهر">
              <MonthInput name="month" defaultValue={today.slice(0, 7)} />
            </Field>
            <SubmitButton>إنشاء المسير</SubmitButton>
          </ActionForm>
        </Card>
      )}
      <DocCards empty="لا توجد مسيرات بعد">
        {runs.map((row) => {
          const { r, count, gross, commissions, violations, net, paid } = row;
          const st = statusOf(row);
          return (
            <Link key={r.id} href={`/payroll/${r.id}`} className={`${cardShell} ${STRIPE[st.tone]} active:scale-[0.985]`}>
              <DocCardFace
                number={r.number}
                status={st}
                party={monthLabel(r.month)}
                meta={<span>{count} موظف</span>}
                amount={fmt(net)}
                currency="صافي الشهر"
                next={r.status === "draft" ? "راجعه واعتمده" : r.status === "approved" ? (Number(paid) > 0 ? "اصرف الباقي" : "اصرفه") : null}
              />
              <Facts
                items={[
                  ["الرواتب والبدلات", <span key="g" className="ltr-nums">{fmt(gross)}</span>],
                  ["العمولات", <span key="c" className="ltr-nums">{fmt(commissions)}</span>],
                  ["المخالفات", <span key="v" className="ltr-nums text-red-600">{Number(violations) ? fmt(violations) : "—"}</span>],
                  ["صُرف", <span key="p" className="ltr-nums">{Number(paid) ? fmt(paid) : "—"}</span>],
                ]}
              />
            </Link>
          );
        })}
      </DocCards>
      <div className="max-md:hidden">
      <Table head={["الرقم", "الشهر", "الموظفون", "الرواتب والبدلات", "العمولات", "المخالفات", "صافي الشهر", "صُرف", "الحالة"]}>
        {runs.length === 0 && <EmptyRow cols={9}>لا توجد مسيرات بعد</EmptyRow>}
        {runs.map((row) => {
          const { r, count, gross, commissions, violations, net, paid } = row;
          const st = statusOf(row);
          return (
          <tr key={r.id}>
            <Td className="ltr-nums font-medium">
              <Link href={`/payroll/${r.id}`} className="text-brand-700 hover:underline">
                {r.number}
              </Link>
            </Td>
            <Td className="font-medium">{monthLabel(r.month)}</Td>
            <Td className="ltr-nums">{count}</Td>
            <Td className="ltr-nums">{fmt(gross)}</Td>
            <Td className="ltr-nums">{fmt(commissions)}</Td>
            <Td className="ltr-nums text-red-600">{Number(violations) ? fmt(violations) : "—"}</Td>
            <Td className="ltr-nums font-semibold">{fmt(net)}</Td>
            <Td className="ltr-nums">{Number(paid) ? fmt(paid) : "—"}</Td>
            <Td>
              <Badge tone={st.tone}>{st.label}</Badge>
            </Td>
          </tr>
          );
        })}
      </Table>
      </div>
    </>
  );
}
