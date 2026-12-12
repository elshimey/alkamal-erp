import Link from "next/link";
import { notFound } from "next/navigation";
import { alias } from "drizzle-orm/pg-core";
import { asc, eq, inArray } from "drizzle-orm";
import type { ReactNode } from "react";
import { db } from "@/db";
import * as s from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { cashAccounts } from "@/lib/invoices";
import { payrollRunBalances, payrollTotals, type PayrollBalance } from "@/lib/payroll";
import { monthLabel, monthRange, PAYROLL_STATUS } from "@/data/payroll";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { SheetEditor } from "@/components/sheet-editor";
import { Badge, Card, Input, PageHeader, Table, Td } from "@/components/ui";
import { BulkBar, EdgeCell, type Tone } from "@/components/desk-list";
import { RowCheck, SelectAll, SelectionGate, SelectionTotal } from "@/components/row-selection";
import { adjustLines, approveRun, deleteRun, excludeLine, payEmployees, refreshRun, revertPay, revertRun } from "../actions";
import { LinePanel } from "./line-panel";
import { ActionButton } from "@/components/actions-menu";
import { fmt, fmtDate } from "@/lib/format";
import { payFromTree, toAccountOptions } from "@/lib/lookups";
import { PayButton, PayDialog, PaySelected, PrintSelected } from "./pay-dialog";
import { PAY_FORM } from "./pay-form";

const dash = (v: string | number) => (Number(v) ? fmt(v) : "—");
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });

/** رقم في المسير يفتح مصدره (طلب أحمد 2026-11-30: كل رقم واسم في المسير يفتح ما جاء منه). */
function Src({ href, value, title }: { href: string; value: string | number; title: string }) {
  if (!Number(value)) return <>—</>;
  return (
    <Link href={href} title={title} className="decoration-dotted underline-offset-4 hover:underline">
      {fmt(value)}
    </Link>
  );
}

type LineState = { key: "none" | "unpaid" | "partial" | "paid" | "carried"; label: string; tone: Tone };
/** حالة صرف الموظف في المسير المعتمد. */
function lineState(b: PayrollBalance | undefined, draft: boolean): LineState | null {
  if (draft || !b) return null;
  if (b.carriedTo) return { key: "carried", label: `رُحّل إلى مسير ${monthLabel(b.carriedTo.month)}`, tone: "gray" };
  if (b.left <= 0 && b.paid > 0) return { key: "paid", label: "مصروف", tone: "green" };
  if (b.left <= 0) return { key: "none", label: "لا شيء للصرف", tone: "gray" };
  if (b.paid > 0) return { key: "partial", label: "مصروف جزئياً", tone: "blue" };
  return { key: "unpaid", label: "لم يُصرف", tone: "amber" };
}

const TABS = [
  { key: "", label: "الكل" },
  { key: "unpaid", label: "لم يُصرف" },
  { key: "partial", label: "مصروف جزئياً" },
  { key: "paid", label: "مصروف" },
] as const;

export default async function PayrollRunPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ edit?: string; tab?: string; cols?: string }> }) {
  const user = await requirePermission("payroll", "view");
  const id = Number((await params).id);
  const sp = await searchParams;
  const editId = Number(sp.edit) || 0;
  const allCols = sp.cols === "all";
  if (!Number.isInteger(id)) notFound();
  const je = alias(s.journalEntries, "je");
  const [row] = await db
    .select({ r: s.payrollRuns, entry: je.number })
    .from(s.payrollRuns)
    .leftJoin(je, eq(je.id, s.payrollRuns.journalEntryId))
    .where(eq(s.payrollRuns.id, id));
  if (!row) notFound();
  const { r } = row;
  const [lines, banks, excluded, balances] = await Promise.all([
    db
      .select({ l: s.payrollLines, name: s.employees.nameAr, job: s.employees.jobTitle, iban: s.employees.iban, cc: s.costCenters.nameAr })
      .from(s.payrollLines)
      .innerJoin(s.employees, eq(s.employees.id, s.payrollLines.employeeId))
      .leftJoin(s.costCenters, eq(s.costCenters.id, s.payrollLines.costCenterId))
      .where(eq(s.payrollLines.runId, id))
      .orderBy(asc(s.employees.nameAr)),
    cashAccounts(db),
    r.excludedEmployeeIds.length
      ? db.select({ id: s.employees.id, name: s.employees.nameAr }).from(s.employees).where(inArray(s.employees.id, r.excludedEmployeeIds)).orderBy(asc(s.employees.nameAr))
      : Promise.resolve([]),
    payrollRunBalances(db, id),
  ]);
  const t = payrollTotals(lines.map((x) => x.l));
  const draft = r.status === "draft";
  const { start, end } = monthRange(r.month);
  const canEdit = draft && can(user.perms, "payroll", "update");
  const canPay = !draft && can(user.perms, "payroll", "approve");
  const canRevert = can(user.perms, "payroll", "revert");
  const base = `/payroll/${id}`;
  const statement = (empId: number) => `/reports/employee-statement?employee=${empId}&from=${start}&to=${end}`;
  const editing = canEdit ? lines.find((x) => x.l.employeeId === editId) : undefined;
  const missingIban = lines.filter((x) => (balances.get(x.l.employeeId)?.left ?? 0) > 0 && !x.iban).length;
  const all = [...balances.values()];
  const sum = (k: "net" | "prev" | "due" | "paid" | "left") => all.reduce((a, b) => a + b[k], 0);
  const anyPaid = all.some((b) => b.paid > 0);
  const status = r.status === "approved" && anyPaid ? { label: "مصروف جزئياً", tone: "blue" as const } : PAYROLL_STATUS[r.status];
  const states = new Map(lines.map((x) => [x.l.employeeId, lineState(balances.get(x.l.employeeId), draft)]));
  const counts = { unpaid: 0, partial: 0, paid: 0 } as Record<string, number>;
  for (const st of states.values()) if (st && st.key in counts) counts[st.key]++;
  const tab = !draft && ["unpaid", "partial", "paid"].includes(sp.tab ?? "") ? sp.tab! : "";
  const shown = tab ? lines.filter((x) => states.get(x.l.employeeId)?.key === tab) : lines;
  const qs = (p: { tab?: string; cols?: string }) => {
    const q = new URLSearchParams();
    const tb = p.tab ?? tab;
    const c = p.cols ?? (allCols ? "all" : "");
    if (tb) q.set("tab", tb);
    if (c) q.set("cols", c);
    const str = q.toString();
    return str ? `${base}?${str}` : base;
  };
  const slip = (empId: number) => `${base}/slip/${empId}`;
  const printAll = `/print/payslips?ids=${lines.map((x) => x.l.id).join(",")}&print=1`;
  const payRows = all.map((b) => ({ employeeId: b.employeeId, name: b.name, due: b.due, paid: b.paid, left: b.left }));
  // دفعات الصرف مجمّعة بقيدها
  const payments = new Map<number, { entryId: number; entry: string; date: string; account: string; amount: number; names: string[] }>();
  for (const b of all)
    for (const p of b.payments) {
      const g = payments.get(p.entryId) ?? { entryId: p.entryId, entry: p.entry, date: p.date, account: p.account, amount: 0, names: [] };
      g.amount += p.amount;
      g.names.push(b.name);
      payments.set(p.entryId, g);
    }
  const payList = [...payments.values()].sort((a, b) => a.date.localeCompare(b.date) || a.entryId - b.entryId);

  const gross = (l: (typeof lines)[number]["l"]) => Number(l.basic) + Number(l.housing) + Number(l.otherAllowances) + Number(l.additions) + Number(l.incentives);
  const cuts = (l: (typeof lines)[number]["l"]) =>
    Number(l.absenceDeduction) + Number(l.deductions) + Number(l.penalties) + Number(l.gosiEmployee) + Number(l.violations) + Number(l.advanceDeduction);
  const tGross = t.basic + t.housing + t.otherAllowances + t.additions + t.incentives;
  const tCuts = t.absenceDeduction + t.deductions + t.penalties + t.gosiEmployee + t.violations + t.advanceDeduction;
  const num = "ltr-nums whitespace-nowrap";

  const buttons = (l: (typeof lines)[number]["l"], name: string, b?: PayrollBalance) => (
    <div className="flex items-center gap-1 whitespace-nowrap">
      <Link href={slip(l.employeeId)} className="rounded-md border border-gray-200 bg-white px-2 py-1 text-xs font-medium text-gray-700 hover:border-brand-600">
        القسيمة
      </Link>
      {canPay && b && b.left > 0 && !b.carriedTo && (
        <PayButton ids={[l.employeeId]} className="rounded-md bg-brand-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-700">
          صرف
        </PayButton>
      )}
      {canEdit && (
        <>
          <Link href={`${base}?edit=${l.employeeId}`} scroll={false} className="rounded-md px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50">
            تعديل
          </Link>
          <ActionButton
            className="rounded-md px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
            item={{
              label: "حذف من المسير",
              danger: true,
              action: excludeLine.bind(null, id, l.employeeId, true),
              confirm: { title: `حذف ${name} من مسير ${monthLabel(r.month)}؟`, text: "لا يُصرف له راتب في هذا المسير، و«تحديث المسير» لا يعيده حتى تضغط «إرجاع». مخالفاته وجزاءاته تنتظر مسيراً آخر.", submit: "حذف من المسير" },
            }}
          />
        </>
      )}
    </div>
  );

  // بنود السطر غير الصفرية فقط (للبطاقة على الجوال)
  const items = (l: (typeof lines)[number]["l"]) => {
    const out: { label: string; v: number; neg?: boolean }[] = [
      { label: "الأساسي", v: Number(l.basic) },
      { label: "السكن", v: Number(l.housing) },
      { label: "بدلات", v: Number(l.otherAllowances) },
      { label: "إضافات", v: Number(l.additions) },
      { label: "حوافز", v: Number(l.incentives) },
      { label: "عمولات", v: Number(l.commissions) },
      { label: "غياب", v: Number(l.absenceDeduction), neg: true },
      { label: "خصومات", v: Number(l.deductions), neg: true },
      { label: "جزاءات", v: Number(l.penalties), neg: true },
      { label: "تأمينات", v: Number(l.gosiEmployee), neg: true },
      { label: "مخالفات", v: Number(l.violations), neg: true },
      { label: "قسط سلفة", v: Number(l.advanceDeduction), neg: true },
    ];
    return out.filter((x) => x.v);
  };

  const head: ReactNode[] = [
    ...(canPay ? [<SelectAll key="all" form={PAY_FORM} />] : []),
    "",
    "الموظف",
    ...(allCols
      ? ["الأساسي", "السكن", "بدلات", "غياب", "إضافات وحوافز", "خصومات وجزاءات", "العمولات", "مخالفات", "قسط سلفة", "تأمينات"]
      : ["الاستحقاقات", "العمولات", "الاستقطاعات"]),
    "صافي الشهر",
    ...(allCols ? [] : ["رصيد سابق"]),
    "المستحق",
    ...(draft ? [] : allCols ? ["الباقي"] : ["صُرف", "الباقي"]),
    "",
  ];

  return (
    <>
      <PageHeader title={`مسير ${monthLabel(r.month)}`} description={`${r.number} · ${lines.length} موظف · القيد بتاريخ ${fmtDate(end)}`}>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={status.tone}>{status.label}</Badge>
          {row.entry && <span className="ltr-nums text-xs text-gray-500">الاستحقاق {row.entry}</span>}
          {lines.length > 0 && (
            <a href={printAll} target="_blank" rel="noreferrer" className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm hover:border-brand-600">
              طباعة كل القسائم
            </a>
          )}
          {can(user.perms, "payroll", "export") && !draft && (
            <a href={`/payroll/${id}/bank`} className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm hover:border-brand-600">
              ملف التحويل البنكي
            </a>
          )}
          {r.status === "approved" && !anyPaid && canRevert && (
            <ActionForm action={revertRun.bind(null, id)} resetOnSuccess={false}>
              <SubmitButton variant="secondary">إرجاع لمسودة</SubmitButton>
            </ActionForm>
          )}
        </div>
      </PageHeader>

      {/* ملخص المسير: شريط واحد يلتف على الجوال ولا يتداخل */}
      <div className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-black/[0.06] bg-gray-100 shadow-sm sm:grid-cols-3 lg:grid-cols-5">
        {[
          { label: "صافي الشهر", value: sum("net"), hint: "الاستحقاقات والعمولات ناقص الاستقطاعات" },
          { label: "رصيد سابق", value: sum("prev"), hint: "ما بقي في حسابات رواتبهم قبل هذا الشهر" },
          { label: "المستحق للصرف", value: sum("due"), strong: true },
          ...(draft ? [] : [
            { label: "صُرف", value: sum("paid") },
            { label: "الباقي", value: sum("left") },
          ]),
        ].map((k) => (
          <div key={k.label} className={`min-w-0 p-3.5 ${k.strong ? "bg-asphalt-900 text-white" : "bg-white"}`}>
            <div className={`text-xs ${k.strong ? "text-white/70" : "text-gray-500"}`}>{k.label}</div>
            <div className={`${num} mt-1 text-lg font-semibold ${!k.strong && k.value < 0 ? "text-red-600" : ""}`}>{fmt(k.value)}</div>
            {k.hint && <div className="mt-0.5 text-[11px] leading-snug text-gray-400">{k.hint}</div>}
          </div>
        ))}
      </div>

      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        {!draft ? (
          <nav aria-label="حالة الصرف" className="flex gap-1.5 overflow-x-auto text-sm [scrollbar-width:none]">
            {TABS.map((tb) => {
              const active = tab === tb.key;
              const n = tb.key ? counts[tb.key] : lines.length;
              return (
                <Link
                  key={tb.key || "all"}
                  href={qs({ tab: tb.key })}
                  scroll={false}
                  aria-current={active ? "page" : undefined}
                  className={`flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 whitespace-nowrap ${active ? "bg-asphalt-900 font-semibold text-brand-300" : "bg-white text-gray-600 shadow-sm hover:bg-brand-50"}`}
                >
                  {tb.label}
                  <span className={`ltr-nums grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-xs ${active ? "bg-white/10" : "bg-gray-100"}`}>{n}</span>
                </Link>
              );
            })}
          </nav>
        ) : (
          <span />
        )}
        <div className="flex rounded-lg border border-gray-200 bg-white p-0.5 text-xs max-md:hidden">
          <Link href={qs({ cols: "" })} scroll={false} className={`rounded-md px-2.5 py-1 ${!allCols ? "bg-brand-600 text-white" : "text-gray-600"}`}>
            مختصر
          </Link>
          <Link href={qs({ cols: "all" })} scroll={false} className={`rounded-md px-2.5 py-1 ${allCols ? "bg-brand-600 text-white" : "text-gray-600"}`}>
            كل الأعمدة
          </Link>
        </div>
      </div>

      {editing && <LinePanel runId={id} employeeId={editing.l.employeeId} name={editing.name} line={editing.l} closeHref={base} />}

      {canPay && (
        <SelectionGate form={PAY_FORM} empty={null}>
          <BulkBar>
            <SelectionTotal form={PAY_FORM} noun="موظف" />
            <span className="mx-1 h-6 w-px bg-white/15" aria-hidden />
            <PaySelected className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-700" />
            <PrintSelected base="/print/payslips?ids=" lines={Object.fromEntries(lines.map(({ l }) => [l.employeeId, l.id]))} className="rounded-lg border border-white/25 px-3 py-1.5 text-sm hover:bg-white/10" />
          </BulkBar>
        </SelectionGate>
      )}

      {/* الكمبيوتر: سطر واحد لكل موظف، مختصر أو كل الأعمدة، ويُسحب أفقياً إن ضاق */}
      <div className="max-md:hidden [&_td]:!px-2.5 [&_th]:!px-2.5">
        <Table stack={false} head={head}>
          {shown.map(({ l, name, job, cc }) => {
            const b = balances.get(l.employeeId);
            const st = states.get(l.employeeId);
            const empHref = l.driverId ? `/drivers/${l.driverId}` : `/records/employees/${l.employeeId}`;
            return (
              <tr key={l.id}>
                {canPay && (
                  <Td className="w-8">
                    {b && b.left > 0 && !b.carriedTo ? <RowCheck form={PAY_FORM} id={l.employeeId} amount={String(b.left)} /> : null}
                  </Td>
                )}
                <EdgeCell tone={st?.tone ?? "gray"} />
                <Td className="font-medium whitespace-nowrap">
                  <Link href={statement(l.employeeId)} title="كشف حساب الموظف لهذا الشهر" className="hover:text-brand-700 hover:underline">
                    {name}
                  </Link>
                  {(draft || allCols) && (
                    <span className="ms-2 rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-normal text-gray-600">{l.driverId ? `سائق · ${cc ?? "بلا مركبة"}` : (job ?? "إداري")}</span>
                  )}
                  {!draft && st && <span className="ms-2 inline-block align-middle"><Badge tone={st.tone}>{st.label}</Badge></span>}
                  {Number(l.workDays) < 30 && (
                    <div className="text-xs font-normal text-gray-500">عُيّن خلال الشهر: الأجر عن {Number(l.workDays)} يوماً من 30</div>
                  )}
                  {l.notes && <div className="max-w-64 truncate text-xs font-normal text-gray-500" title={l.notes}>{l.notes}</div>}
                </Td>
                {allCols ? (
                  <>
                    <Td className={num}><Src href={empHref} value={l.basic} title="بيانات راتب الموظف" /></Td>
                    <Td className={num}><Src href={empHref} value={l.housing} title="بيانات راتب الموظف" /></Td>
                    <Td className={num}><Src href={empHref} value={l.otherAllowances} title="بيانات راتب الموظف" /></Td>
                    <Td className={`${num} text-red-600`}>
                      {Number(l.absenceDays) + Number(l.leaveDays) ? (
                        <Link href={`/hr/leaves?employee=${l.employeeId}`} title={`${Number(l.absenceDays) + Number(l.leaveDays)} يوم`} className="hover:underline">
                          {fmt(l.absenceDeduction)}
                        </Link>
                      ) : "—"}
                    </Td>
                    <Td className={`${num} text-green-700`}>
                      {Number(l.incentives) ? (
                        <Link href={`/hr/discipline?employee=${l.employeeId}&kind=incentive`} title={`منها حافز ${fmt(l.incentives)}`} className="hover:underline">
                          {fmt(Number(l.additions) + Number(l.incentives))}
                        </Link>
                      ) : dash(l.additions)}
                    </Td>
                    <Td className={`${num} text-red-600`}>
                      {Number(l.penalties) ? (
                        <Link href={`/hr/discipline?employee=${l.employeeId}&kind=penalty`} title={`منها جزاء ${fmt(l.penalties)}`} className="hover:underline">
                          {fmt(Number(l.deductions) + Number(l.penalties))}
                        </Link>
                      ) : dash(l.deductions)}
                    </Td>
                    <Td className={`${num} text-green-700`}><Src href={statement(l.employeeId)} value={l.commissions} title={Number(l.carriedCommissions) ? `منها ${fmt(l.carriedCommissions)} من أشهر سابقة` : "العمولات في كشف حساب الموظف"} /></Td>
                    <Td className={`${num} text-red-600`}><Src href={`/violations?driver=${l.driverId ?? 0}`} value={l.violations} title="مخالفات السائق" /></Td>
                    <Td className={`${num} text-red-600`}><Src href={`/payroll/advances?employee=${l.employeeId}`} value={l.advanceDeduction} title="سلف الموظف" /></Td>
                    <Td className={`${num} text-red-600`}>{dash(l.gosiEmployee)}</Td>
                  </>
                ) : (
                  <>
                    <Td className={num}>{dash(gross(l))}</Td>
                    <Td className={`${num} text-green-700`}><Src href={statement(l.employeeId)} value={l.commissions} title={Number(l.carriedCommissions) ? `منها ${fmt(l.carriedCommissions)} من أشهر سابقة` : "العمولات في كشف حساب الموظف"} /></Td>
                    <Td className={`${num} text-red-600`}>{cuts(l) ? `−${fmt(cuts(l))}` : "—"}</Td>
                  </>
                )}
                <Td className={`${num} font-semibold ${Number(l.net) < 0 ? "text-red-600" : ""}`}>{fmt(l.net)}</Td>
                {!allCols && (
                  <Td className={`${num} ${(b?.prev ?? 0) < 0 ? "text-red-600" : "text-gray-600"}`}>
                    <Link href={`/reports/employee-statement?employee=${l.employeeId}&to=${end}`} title="كشف حساب الموظف" className="hover:underline">
                      {dash(b?.prev ?? 0)}
                    </Link>
                  </Td>
                )}
                <Td className={`${num} font-semibold text-brand-900`}>{fmt(b?.due ?? 0)}</Td>
                {!draft && !allCols && <Td className={`${num} text-gray-600`}>{dash(b?.paid ?? 0)}</Td>}
                {!draft && <Td className={`${num} font-semibold`}>{dash(b?.left ?? 0)}</Td>}
                <Td className="print:hidden">{buttons(l, name, b)}</Td>
              </tr>
            );
          })}
          <tr className="bg-gray-50 font-semibold">
            {canPay && <Td />}
            <Td />
            <Td>الإجمالي{tab ? ` (${shown.length})` : ""}</Td>
            {allCols ? (
              <>
                <Td className={num}>{fmt(t.basic)}</Td>
                <Td className={num}>{fmt(t.housing)}</Td>
                <Td className={num}>{fmt(t.otherAllowances)}</Td>
                <Td className={num}>{fmt(t.absenceDeduction)}</Td>
                <Td className={num}>{fmt(t.additions + t.incentives)}</Td>
                <Td className={num}>{fmt(t.deductions + t.penalties)}</Td>
                <Td className={num}>{fmt(t.commissions)}</Td>
                <Td className={num}>{fmt(t.violations)}</Td>
                <Td className={num}>{fmt(t.advanceDeduction)}</Td>
                <Td className={num}>{fmt(t.gosiEmployee)}</Td>
              </>
            ) : (
              <>
                <Td className={num}>{fmt(tGross)}</Td>
                <Td className={num}>{fmt(t.commissions)}</Td>
                <Td className={num}>{tCuts ? `−${fmt(tCuts)}` : "—"}</Td>
              </>
            )}
            <Td className={num}>{fmt(t.net)}</Td>
            {!allCols && <Td className={num}>{fmt(sum("prev"))}</Td>}
            <Td className={num}>{fmt(sum("due"))}</Td>
            {!draft && !allCols && <Td className={num}>{fmt(sum("paid"))}</Td>}
            {!draft && <Td className={num}>{fmt(sum("left"))}</Td>}
            <Td />
          </tr>
        </Table>
        {tab && <p className="mt-1 text-xs text-gray-500">الإجمالي لكل المسير (لا للتبويب وحده).</p>}
      </div>

      {/* الجوال: بطاقة لكل موظف بثلاثة أرقام، وبنوده غير الصفرية فقط */}
      <ul className="space-y-3 md:hidden">
        {shown.map(({ l, name, job, cc }) => {
          const b = balances.get(l.employeeId);
          const st = states.get(l.employeeId);
          const its = items(l);
          return (
            <li key={l.id} className="rounded-2xl border border-black/[0.06] bg-white p-3.5 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link href={statement(l.employeeId)} className="block truncate font-semibold">
                    {name}
                  </Link>
                  <div className="truncate text-xs text-gray-500">{l.driverId ? `سائق · ${cc ?? "بلا مركبة"}` : (job ?? "إداري")}</div>
                </div>
                {st && <Badge tone={st.tone}>{st.label}</Badge>}
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-[#f7faf9] p-2 text-center">
                {[
                  { label: "صافي الشهر", v: Number(l.net) },
                  { label: "المستحق", v: b?.due ?? 0, strong: true },
                  { label: draft ? "رصيد سابق" : "الباقي", v: draft ? (b?.prev ?? 0) : (b?.left ?? 0) },
                ].map((k) => (
                  <div key={k.label} className="min-w-0">
                    <div className="text-[11px] text-gray-500">{k.label}</div>
                    <div className={`${num} text-sm font-semibold ${k.strong ? "text-brand-900" : ""} ${k.v < 0 ? "text-red-600" : ""}`}>{fmt(k.v)}</div>
                  </div>
                ))}
              </div>
              {its.length > 0 && (
                <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-gray-600">
                  {its.map((x) => (
                    <span key={x.label} className="whitespace-nowrap">
                      {x.label} <span className={`ltr-nums ${x.neg ? "text-red-600" : ""}`}>{x.neg ? "−" : ""}{fmt(x.v)}</span>
                    </span>
                  ))}
                  {!draft && (b?.prev ?? 0) !== 0 && (
                    <span className="whitespace-nowrap">
                      رصيد سابق <span className="ltr-nums">{fmt(b!.prev)}</span>
                    </span>
                  )}
                </p>
              )}
              <div className="mt-3 flex flex-wrap justify-end">{buttons(l, name, b)}</div>
            </li>
          );
        })}
        <li className="flex items-center justify-between rounded-2xl bg-asphalt-900 px-4 py-3 text-white">
          <span className="text-sm">{draft ? "المستحق للصرف" : "الباقي للصرف"}</span>
          <span className={`${num} font-semibold`}>{fmt(draft ? sum("due") : sum("left"))}</span>
        </li>
      </ul>

      {excluded.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-gray-100 px-4 py-2.5 text-sm text-gray-800">
          <span>محذوفون من هذا المسير:</span>
          {excluded.map((e) => (
            <span key={e.id} className="flex items-center gap-1 rounded-full bg-white px-3 py-1 shadow-sm">
              {e.name}
              {canEdit && (
                <ActionForm action={excludeLine.bind(null, id, e.id, false)} resetOnSuccess={false}>
                  <SubmitButton variant="secondary" className="!border-0 !px-1.5 !py-0 text-xs text-brand-700">
                    إرجاع
                  </SubmitButton>
                </ActionForm>
              )}
            </span>
          ))}
        </div>
      )}
      <p className="mt-3 mb-6 text-xs text-gray-500">
        المستحق = رصيد سابق (ما بقي في حساب راتبه) + صافي الشهر. على المنشأة أيضاً: حصتها في التأمينات <span className="ltr-nums">{fmt(t.gosiEmployer)}</span> ومخصص نهاية الخدمة{" "}
        <span className="ltr-nums">{fmt(t.eosbAccrual)}</span>. تكلفة السائق على مركز تكلفة مركبته (5103)، والإداريون على 6101.
        {missingIban > 0 && <span className="text-red-700"> {missingIban} موظف بلا آيبان لن يظهر رقمه في ملف البنك.</span>}
      </p>

      {payList.length > 0 && (
        <Card title="دفعات الصرف" className="mb-6">
          <ul className="divide-y divide-gray-100 text-sm">
            {payList.map((p) => (
              <li key={p.entryId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                    <span className={`${num} font-semibold`}>{fmt(p.amount)}</span>
                    <span className="ltr-nums text-gray-600">{fmtDate(p.date)}</span>
                    <span className="text-gray-600">{p.account}</span>
                    <Link href={`/go/${p.entry}`} className="ltr-nums text-xs text-brand-700 hover:underline">
                      {p.entry}
                    </Link>
                  </div>
                  <div className="truncate text-xs text-gray-500">{p.names.join("، ")}</div>
                </div>
                {canRevert && (
                  <ActionButton
                    className="rounded-md px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                    item={{
                      label: "إلغاء الصرف",
                      danger: true,
                      action: revertPay.bind(null, id, p.entryId),
                      confirm: { title: `إلغاء دفعة ${fmt(p.amount)}؟`, text: `يُلغى قيد الصرف ${p.entry} ويعود المبلغ باقياً لـ ${p.names.join("، ")}.`, submit: "إلغاء الصرف" },
                    }}
                  />
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {canEdit && (
          <Card title="الغياب والإضافات والخصومات" className="lg:col-span-2">
            <SheetEditor
              templateName={`تعديلات مسير ${monthLabel(r.month)}`}
              action={adjustLines.bind(null, id)}
              initialRows={3}
              columns={[
                { key: "employeeId", label: "الموظف", type: "select", required: true, options: lines.map((x) => ({ value: String(x.l.employeeId), label: x.name })), width: "12rem" },
                { key: "absenceDays", label: "أيام الغياب", type: "number", width: "6rem" },
                { key: "additions", label: "إضافات (إضافي، مكافأة)", type: "number", width: "9rem" },
                { key: "deductions", label: "خصومات (جزاء)", type: "number", width: "8rem" },
                { key: "advanceDeduction", label: "قسط السلفة", type: "number", width: "7rem" },
                { key: "notes", label: "ملاحظة", width: "14rem" },
              ]}
            />
            <p className="mt-2 text-xs text-gray-500">الخلية الفارغة تبقى كما هي. خصم الغياب = (الأساسي + السكن + البدلات) ÷ 30 × الأيام.</p>
          </Card>
        )}
        {canEdit && (
          <Card title="تحديث المسير">
            <ActionForm action={refreshRun.bind(null, id)} resetOnSuccess={false}>
              <SubmitButton variant="secondary">تحديث من الموظفين والعمولات والمخالفات والموارد البشرية</SubmitButton>
            </ActionForm>
            <p className="mt-2 text-xs text-gray-500">بعد تعديل راتب أو اعتماد شحنات أو مخالفات أو جزاءات وحوافز وإجازات بدون راتب وغياب. تعديلاتك أعلاه تبقى.</p>
          </Card>
        )}
        {draft && can(user.perms, "payroll", "approve") && (
          <Card title="الاعتماد وترحيل قيد الاستحقاق">
            <ActionForm action={approveRun.bind(null, id)} resetOnSuccess={false}>
              <SubmitButton>اعتماد المسير</SubmitButton>
            </ActionForm>
            <p className="mt-2 text-xs text-gray-500">مدين الرواتب والتأمينات ونهاية الخدمة، دائن حساب راتب كل موظف والتأمينات المستحقة وسلف الموظفين. بعد الاعتماد يُصرف لكل موظف وحده بزر «صرف».</p>
          </Card>
        )}
        {canPay && sum("left") > 0 && (
          <Card title="صرف الرواتب">
            <PayButton ids={all.filter((b) => b.left > 0 && !b.carriedTo).map((b) => b.employeeId)} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
              صرف الكل ({fmt(sum("left"))})
            </PayButton>
            <p className="mt-2 text-xs text-gray-500">أو حدد موظفين من الجدول، أو اضغط «صرف» في سطر الموظف. كل موظف يُعبأ بالباقي له ويمكن تغييره.</p>
          </Card>
        )}
        {draft && can(user.perms, "payroll", "delete") && (
          <Card title="حذف المسودة">
            <ActionForm action={deleteRun.bind(null, id)} className="flex gap-2">
              <Input name="reason" placeholder="سبب الحذف" className="flex-1" />
              <SubmitButton variant="secondary">حذف</SubmitButton>
            </ActionForm>
          </Card>
        )}
      </div>

      {canPay && (
        <PayDialog
          rows={payRows}
          action={payEmployees.bind(null, id)}
          accounts={await toAccountOptions(banks)}
          moreAccounts={await payFromTree()}
          defaultDate={today() < start ? start : today()}
          minDate={start}
        />
      )}
    </>
  );
}
