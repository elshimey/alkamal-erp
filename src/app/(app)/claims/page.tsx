import Link from "next/link";
import { db } from "@/db";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { buildClaim, claimDoc, listClaims } from "@/lib/claims";
import { customerOptions } from "@/lib/lookups";
import { getCompany, getInvoiceTemplate } from "@/lib/company";
import { todayRiyadh } from "@/lib/dates";
import { errorMessage } from "@/lib/errors";
import { fmt, fmtDate } from "@/lib/format";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { FormCombo } from "@/components/form-combo";
import { ClaimDocument } from "@/components/claim-document";
import { PrintButton } from "@/components/print-button";
import { SendDocument } from "@/components/send-document";
import { Badge, Card, EmptyRow, Field, Input, PageHeader, Table, Td } from "@/components/ui";
import { saveClaimAction } from "./actions";

// المطالبة المالية (ملف المختبر 2026-12-08، البند 6): للعميل الذي يريد ما عليه قبل الفاتورة الرسمية.
// النطاق بقرار أحمد: مسودات الفواتير + الشحنات المعتمدة غير المفوترة + الرصيد في الدفتر ودفعاته. لا قيد لها.

const iso = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");

export default async function ClaimsPage({ searchParams }: { searchParams: Promise<{ customer?: string; from?: string; to?: string; open?: string }> }) {
  const user = await requirePermission("sales_invoices", "view");
  const sp = await searchParams;
  const today = todayRiyadh();
  const customerId = Number(sp.customer) || null;
  const from = iso(sp.from);
  const to = iso(sp.to) || today;
  const openId = Number(sp.open) || null;
  const [customers, company, template, saved, open] = await Promise.all([customerOptions(), getCompany(db), getInvoiceTemplate(db), listClaims(db), openId ? claimDoc(db, openId) : null]);
  let preview: Awaited<ReturnType<typeof buildClaim>> | null = null;
  let error = "";
  if (customerId && !open) {
    try {
      if (from && from > to) throw new Error("تاريخ البداية بعد تاريخ النهاية");
      preview = await buildClaim(db, { customerId, from: from || null, to });
    } catch (err) {
      error = errorMessage(err);
    }
  }
  // المحفوظة: هل تغيّر ما على العميل بعد إنشائها؟
  const now = open ? await buildClaim(db, { customerId: open.customerId, from: open.fromDate, to: open.toDate }) : null;
  const changed = open && now ? Math.abs(now.totals.due - Number(open.total)) > 0.004 : false;
  const canSave = can(user.perms, "sales_invoices", "create");
  const refresh = open ? `/claims?customer=${open.customerId}${open.fromDate ? `&from=${open.fromDate}` : ""}&to=${today}` : "";

  return (
    <>
      <PageHeader title="المطالبة المالية" description="ما على العميل قبل الفاتورة الرسمية: الفواتير المسودة، والشحنات المعتمدة التي لم تُفوتر، ورصيده في الدفتر. مستند للاطلاع والإرسال لا يُنشئ قيداً ولا يغيّر أي فاتورة." />

      <Card className="mb-6">
        <form className="flex flex-wrap items-end gap-3">
          <div className="min-w-64 flex-1">
            <Field label="العميل">
              <FormCombo name="customer" options={customers} defaultValue={customerId ? String(customerId) : ""} placeholder="اختر العميل" required />
            </Field>
          </div>
          <Field label="من تاريخ" hint="فارغ = كل ما لم يُفوتر">
            <Input type="date" name="from" defaultValue={from} />
          </Field>
          <Field label="حتى تاريخ">
            <Input type="date" name="to" defaultValue={to} />
          </Field>
          <button type="submit" className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-brand-800">
            عرض المطالبة
          </button>
        </form>
        {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
      </Card>

      {preview && (
        <div className="mx-auto mb-8 max-w-4xl">
          <div className="mb-3 flex flex-wrap items-center gap-2 print:hidden">
            <span className="text-sm text-gray-500">معاينة قبل الحفظ. الحفظ يعطيها رقماً ويجمّدها كما هي للطباعة والإرسال.</span>
            {canSave && (
              <ActionForm action={saveClaimAction} resetOnSuccess={false} className="ms-auto">
                <input type="hidden" name="customerId" value={preview.customer.id} />
                <input type="hidden" name="from" value={from} />
                <input type="hidden" name="to" value={to} />
                <SubmitButton pendingLabel="جارٍ الحفظ…">حفظ المطالبة برقم</SubmitButton>
              </ActionForm>
            )}
          </div>
          <ClaimDocument company={company} number={null} date={today} snap={preview} template={template} links />
        </div>
      )}

      {open && (
        <div className="mx-auto mb-8 max-w-4xl">
          <div className="mb-3 flex flex-wrap items-center gap-2 print:hidden">
            <Link href="/claims" className="text-sm text-brand-700 hover:underline">
              كل المطالبات
            </Link>
            {changed && (
              <span className="flex items-center gap-2 rounded-lg bg-red-50 px-3 py-1.5 text-sm text-red-800">
                تغيّرت بعد الإنشاء: المستحق الآن <span className="ltr-nums font-semibold">{fmt(now!.totals.due)}</span>
                <Link href={refresh} className="font-medium underline">
                  تحديث (مطالبة جديدة)
                </Link>
              </span>
            )}
            <span className="ms-auto flex items-center gap-2">
              <SendDocument kind="claims" id={open.id} label={`مطالبة مالية رقم ${open.number}`} company={company.nameAr} phone={open.snapshot.customer.mobile} email={open.snapshot.customer.email} />
              <Link href={`/print/claims?ids=${open.id}&pdf=1`} className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50">
                تنزيل PDF
              </Link>
              <PrintButton />
            </span>
          </div>
          <ClaimDocument company={company} number={open.number} date={open.claimDate} snap={open.snapshot} template={template} links />
        </div>
      )}

      <div className="print:hidden">
        <h2 className="mb-3 text-base font-semibold text-brand-900">المطالبات المحفوظة</h2>
        <Table head={["الرقم", "التاريخ", "العميل", "الفترة", "المستحق الكلي", ""]}>
          {saved.length === 0 && <EmptyRow cols={6}>لا مطالبات محفوظة بعد</EmptyRow>}
          {saved.map(({ c, customer }) => (
            <tr key={c.id} className={c.id === openId ? "bg-brand-50/70" : undefined}>
              <Td>
                <Link href={`/claims?open=${c.id}`} className="ltr-nums text-brand-700 hover:underline">
                  {c.number}
                </Link>
              </Td>
              <Td className="ltr-nums">{fmtDate(c.claimDate)}</Td>
              <Td className="font-medium">{customer}</Td>
              <Td className="text-xs text-gray-600">{c.fromDate ? `${fmtDate(c.fromDate)} – ${fmtDate(c.toDate)}` : `حتى ${fmtDate(c.toDate)}`}</Td>
              <Td className="ltr-nums font-semibold">{fmt(c.total)}</Td>
              <Td>{c.id === openId && changed ? <Badge tone="red">تغيّرت</Badge> : null}</Td>
            </tr>
          ))}
        </Table>
      </div>
    </>
  );
}
