import type { ReactNode } from "react";
import type { CompanyProfile } from "@/lib/company";
import type { PayslipDoc } from "@/lib/payroll";
import { DEFAULT_TEMPLATE, type InvoiceTemplate } from "@/lib/invoice-template";
import { Facts, Frame } from "@/components/maintenance-document";
import { Plate } from "@/components/doc-card";
import { monthLabel } from "@/data/payroll";
import { fmt, fmtDate } from "@/lib/format";
import { amountInWords } from "@/lib/tafqit";

const n = (v: string | number | null | undefined) => Number(v ?? 0);

/** جدول صغير بعمودين: البند ومبلغه، والصفر لا يظهر. */
function Pairs({ title, rows, total, empty }: { title: string; rows: [ReactNode, number, ReactNode?][]; total: number; empty: string }) {
  const shown = rows.filter((r) => r[1]);
  return (
    <section className="min-w-0">
      <h3 className="mb-1.5 text-sm font-semibold text-[var(--inv-dark)]">{title}</h3>
      <table className="w-full text-sm">
        <tbody className="divide-y divide-gray-100">
          {shown.length === 0 && (
            <tr>
              <td colSpan={2} className="px-2 py-2 text-xs text-gray-400">
                {empty}
              </td>
            </tr>
          )}
          {shown.map(([label, amount, sub], i) => (
            <tr key={i}>
              <td className="px-2 py-1.5">
                {label}
                {sub && <div className="text-[11px] text-gray-500">{sub}</div>}
              </td>
              <td className="ltr-nums px-2 py-1.5 text-end whitespace-nowrap">{fmt(amount)}</td>
            </tr>
          ))}
          <tr className="bg-gray-50 font-semibold print:[print-color-adjust:exact]">
            <td className="px-2 py-1.5">الإجمالي</td>
            <td className="ltr-nums px-2 py-1.5 text-end whitespace-nowrap">{fmt(total)}</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}

function Grid({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto print:overflow-visible">
      <table className="w-full text-xs">
        <thead>
          <tr className="bg-gray-100 text-gray-600 print:[print-color-adjust:exact]">
            {head.map((h) => (
              <th key={h} className="px-2 py-1.5 text-start font-medium whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j} className="ltr-nums px-2 py-1.5 whitespace-nowrap">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * قسيمة راتب موظف لشهر (طلب أحمد 2026-12-11): الاستحقاقات والاستقطاعات، والسلف بتواريخها وأقساطها ومتبقيها،
 * والمخالفات والجزاءات، ثم الرصيد السابق والصافي والمستحق والباقي وما صُرف. تُطبع وتُرسل للموظف.
 */
export function PayslipDocument({ company, doc, template = DEFAULT_TEMPLATE, compact = false }: { company: CompanyProfile; doc: PayslipDoc; template?: InvoiceTemplate; compact?: boolean }) {
  const { line: l, run, employee: e, balance: b } = doc;
  const absence = n(l.absenceDays) + n(l.leaveDays);
  const earnTotal = n(l.basic) + n(l.housing) + n(l.otherAllowances) + n(l.additions) + n(l.incentives) + n(l.commissions);
  const dedTotal = n(l.absenceDeduction) + n(l.deductions) + n(l.penalties) + n(l.gosiEmployee) + n(l.violations) + n(l.advanceDeduction);
  const incentives = doc.hr.filter((h) => h.kind === "incentive");
  const penalties = doc.hr.filter((h) => h.kind === "penalty");
  const plate = (p: string) => <Plate>{p}</Plate>;
  return (
    <Frame
      company={company}
      template={template}
      compact={compact}
      title={`قسيمة راتب ${monthLabel(run.month)}`}
      en="Payslip"
      meta={[
        ["المسير", run.number],
        ["الشهر", monthLabel(run.month)],
        ...(doc.accrualEntry ? ([["قيد الاستحقاق", doc.accrualEntry]] as [string, string][]) : []),
      ]}
      signatures={["توقيع الموظف بالاستلام", "المحاسب", "المعتمد"]}
    >
      <Facts
        rows={[
          ["الموظف", e.name],
          ["الوظيفة", e.costCenter && l.driverId ? `${e.job} · ${e.costCenter}` : e.job],
          ["الهوية / الإقامة", e.nationalId],
          ["البنك", [e.bank, e.iban].filter(Boolean).join(" · ") || null],
        ]}
      />
      <div className="mt-5 grid gap-5 @2xl:grid-cols-2">
        <Pairs
          title="الاستحقاقات"
          empty="لا استحقاقات"
          total={earnTotal}
          rows={[
            ["الراتب الأساسي", n(l.basic), n(l.workDays) < 30 ? `عُيّن خلال الشهر: الأجر والبدلات عن ${n(l.workDays)} يوماً من 30` : undefined],
            ["بدل السكن", n(l.housing)],
            ["بدلات أخرى", n(l.otherAllowances)],
            ["إضافات", n(l.additions)],
            ["حوافز", n(l.incentives), incentives.map((h) => `${h.number} · ${h.reason}`).join("، ") || undefined],
            ["عمولات الشحنات", n(l.commissions), n(l.carriedCommissions) ? `منها ${fmt(l.carriedCommissions)} من أشهر سابقة` : undefined],
          ]}
        />
        <Pairs
          title="الاستقطاعات"
          empty="لا استقطاعات هذا الشهر"
          total={dedTotal}
          rows={[
            [`غياب ${absence} يوم`, n(l.absenceDeduction), n(l.leaveDays) ? `منها ${n(l.leaveDays)} يوم إجازة بدون راتب أو غياب في الحضور` : undefined],
            ["خصومات", n(l.deductions)],
            ["جزاءات", n(l.penalties), penalties.map((h) => `${h.number} · ${h.reason}`).join("، ") || undefined],
            ["التأمينات الاجتماعية (حصة الموظف)", n(l.gosiEmployee)],
            ["مخالفات مرورية", n(l.violations)],
            ["قسط سلفة", n(l.advanceDeduction)],
          ]}
        />
      </div>

      {doc.advances.length > 0 && (
        <section className="mt-5">
          <h3 className="mb-1.5 text-sm font-semibold text-[var(--inv-dark)]">السلف</h3>
          <Grid
            head={["السلفة", "تاريخها", "مبلغها", "سُدد قبل هذا الشهر", "قسط هذا الشهر", "المتبقي بعده"]}
            rows={doc.advances.map((a) => [a.number, fmtDate(a.date), fmt(a.amount), fmt(a.paidBefore), fmt(a.thisMonth), <b key="r">{fmt(a.remaining)}</b>])}
          />
        </section>
      )}

      {doc.violations.length > 0 && (
        <section className="mt-5">
          <h3 className="mb-1.5 text-sm font-semibold text-[var(--inv-dark)]">المخالفات المخصومة</h3>
          <Grid head={["المخالفة", "التاريخ", "النوع", "المركبة", "المبلغ"]} rows={doc.violations.map((v) => [v.number, fmtDate(v.date), v.type, plate(v.plate), fmt(v.amount)])} />
        </section>
      )}

      <div className="mt-6 grid grid-cols-2 overflow-hidden rounded-xl border-2 border-[var(--inv-accent)] @2xl:grid-cols-4">
        {[
          { k: "رصيد سابق", v: b.prev, hint: b.prev < 0 ? "عليه من قبل" : b.prev > 0 ? "له من قبل" : null },
          { k: "صافي هذا الشهر", v: b.net },
          { k: "المستحق للصرف", v: b.due, strong: true },
          { k: b.carriedTo ? `رُحّل إلى ${monthLabel(b.carriedTo.month)}` : "الباقي له", v: b.carriedTo ? b.due - b.paid : b.left },
        ].map((c) => (
          <div key={c.k} className={`min-w-0 px-3 py-2.5 ${c.strong ? "bg-[var(--inv-dark)] text-white print:[print-color-adjust:exact]" : ""}`}>
            <div className={`text-[11px] ${c.strong ? "text-white/75" : "text-gray-500"}`}>{c.k}</div>
            <div className={`ltr-nums text-lg font-semibold whitespace-nowrap ${!c.strong && c.v < 0 ? "text-red-700" : ""}`}>{fmt(c.v)}</div>
            {c.hint && <div className="text-[10px] text-gray-500">{c.hint}</div>}
          </div>
        ))}
      </div>
      {b.due > 0 && <p className="mt-2 text-xs text-gray-600">المستحق للصرف: {amountInWords(b.due, "SAR")}</p>}

      <section className="mt-5">
        <h3 className="mb-1.5 text-sm font-semibold text-[var(--inv-dark)]">ما صُرف من هذا المسير</h3>
        {b.payments.length ? (
          <Grid head={["التاريخ", "من حساب", "القيد", "المبلغ"]} rows={b.payments.map((p) => [fmtDate(p.date), p.account, p.entry, fmt(p.amount)])} />
        ) : (
          <p className="text-xs text-gray-500">{run.status === "draft" ? "المسير مسودة لم يُعتمد بعد." : "لم يُصرف شيء من هذا المسير بعد."}</p>
        )}
      </section>
      <p className="mt-4 text-[11px] leading-relaxed text-gray-500">
        صافي الشهر = الاستحقاقات − الاستقطاعات. الرصيد السابق ما بقي في حساب راتبك قبل هذا الشهر، والمستحق = صافي الشهر + الرصيد السابق، والباقي يُضاف لقسيمة الشهر التالي.
      </p>
    </Frame>
  );
}
