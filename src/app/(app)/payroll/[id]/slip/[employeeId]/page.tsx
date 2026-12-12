import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import { getCompany, getInvoiceTemplate } from "@/lib/company";
import { payslipDoc } from "@/lib/payroll";
import { monthLabel } from "@/data/payroll";
import { PayslipDocument } from "@/components/payslip-document";
import { PrintButton } from "@/components/print-button";
import { SendDocument } from "@/components/send-document";
import { PageHeader } from "@/components/ui";

/** قسيمة راتب موظف في مسير (طلب أحمد 2026-12-11): تُطبع وتُنزّل PDF وتُرسل للموظف على واتساب. */
export default async function PayslipPage({ params }: { params: Promise<{ id: string; employeeId: string }> }) {
  await requirePermission("payroll", "view");
  const p = await params;
  const runId = Number(p.id);
  const employeeId = Number(p.employeeId);
  if (!Number.isInteger(runId) || !Number.isInteger(employeeId)) notFound();
  const [line] = await db
    .select({ id: s.payrollLines.id })
    .from(s.payrollLines)
    .where(and(eq(s.payrollLines.runId, runId), eq(s.payrollLines.employeeId, employeeId)));
  if (!line) notFound();
  const [doc, company, template, others] = await Promise.all([
    payslipDoc(db, line.id),
    getCompany(db),
    getInvoiceTemplate(db),
    db
      .select({ employeeId: s.payrollLines.employeeId, name: s.employees.nameAr })
      .from(s.payrollLines)
      .innerJoin(s.employees, eq(s.employees.id, s.payrollLines.employeeId))
      .where(eq(s.payrollLines.runId, runId))
      .orderBy(asc(s.employees.nameAr)),
  ]);
  if (!doc) notFound();
  const month = monthLabel(doc.run.month);

  return (
    <>
      <PageHeader title={`قسيمة ${doc.employee.name}`} description={`مسير ${month} · ${doc.run.number}`}>
        <div className="flex flex-wrap items-center gap-2">
          <SendDocument kind="payslips" id={line.id} label={`قسيمة راتب ${month}`} company={company.nameAr} phone={doc.employee.mobile} to="للموظف" />
          <Link href={`/print/payslips?ids=${line.id}&pdf=1`} className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50">
            تنزيل PDF
          </Link>
          <PrintButton />
          {others.length > 1 && (
            <details className="relative print:hidden">
              <summary className="cursor-pointer list-none rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm text-gray-700 shadow-sm hover:bg-gray-50">موظف آخر</summary>
              <ul data-popover className="absolute end-0 z-30 mt-1 max-h-72 w-64 overflow-y-auto rounded-xl border border-gray-200 bg-white p-1 shadow-lg">
                {others.map((o) => (
                  <li key={o.employeeId}>
                    <Link
                      href={`/payroll/${runId}/slip/${o.employeeId}`}
                      className={`block truncate rounded-lg px-3 py-1.5 text-sm hover:bg-brand-50 ${o.employeeId === employeeId ? "font-semibold text-brand-700" : ""}`}
                    >
                      {o.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </PageHeader>
      {!doc.employee.mobile && (
        <p className="mb-3 rounded-xl bg-gray-100 px-4 py-2.5 text-sm text-gray-700 print:hidden">
          لا يوجد جوال للموظف، فرسالة واتساب تفتح دون رقم. أضفه من{" "}
          <Link href={doc.line.driverId ? `/drivers/${doc.line.driverId}` : `/records/employees/${employeeId}`} className="font-medium text-brand-700 underline">
            بيانات الموظف
          </Link>
          .
        </p>
      )}
      <div className="mx-auto max-w-4xl rounded-2xl bg-white shadow-sm print:shadow-none">
        <PayslipDocument company={company} doc={doc} template={template} />
      </div>
    </>
  );
}
