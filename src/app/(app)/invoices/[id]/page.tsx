import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { getCompany, getInvoiceTemplate } from "@/lib/company";
import { invoiceQrSvg } from "@/lib/zatca-qr";
import { clearedQr, getSettings, latestDocument, sendBlocker } from "@/lib/zatca/service";
import { ZatcaPanel } from "@/components/zatca-panel";
import { INVOICE_STATUS, PAYMENT_METHODS, paymentState } from "@/data/sales";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { AutoPrint, PrintButton } from "@/components/print-button";
import { TaxInvoiceDocument } from "@/components/tax-invoice";
import { SendDocument } from "@/components/send-document";
import { Badge, Card, PageHeader, Table, Td } from "@/components/ui";
import { addWaybills, issue, removeLine, sendToZatca } from "../actions";
import { invoiceActions } from "../invoice-menu";
import { ActionsMenu } from "@/components/actions-menu";
import { fmt, fmtDate } from "@/lib/format";
import { fundingAccounts, invoiceTrips, invoiceWaybillIds } from "@/lib/invoices";
import { customerPhotos } from "@/lib/attachments";
import { CashAccountField } from "@/components/cash-account-field";
import { invoicePendingCharges } from "@/lib/unpaid";
import { claimMarksForDoc } from "@/lib/claims";
import { ClaimMarks } from "@/components/claim-marks";

export default async function InvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ print?: string }> }) {
  const user = await requirePermission("sales_invoices", "view");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const print = (await searchParams).print === "1";
  const [row] = await db
    .select({ i: s.salesInvoices, customer: s.parties, contract: s.contracts.number, entry: s.journalEntries.number })
    .from(s.salesInvoices)
    .innerJoin(s.parties, eq(s.parties.id, s.salesInvoices.customerId))
    .leftJoin(s.contracts, eq(s.contracts.id, s.salesInvoices.contractId))
    .leftJoin(s.journalEntries, eq(s.journalEntries.id, s.salesInvoices.journalEntryId))
    .where(eq(s.salesInvoices.id, id));
  if (!row) notFound();
  const { i, customer } = row;
  const draft = i.status === "draft";

  const photosP = invoiceWaybillIds(db, id).then((ids) => customerPhotos(db, ids));
  const [lines, allocations, available, company, template] = await Promise.all([
    db
      .select({ l: s.salesInvoiceLines, taxName: s.taxCodes.nameAr })
      .from(s.salesInvoiceLines)
      .leftJoin(s.taxCodes, eq(s.taxCodes.id, s.salesInvoiceLines.taxCodeId))
      .where(eq(s.salesInvoiceLines.invoiceId, id))
      .orderBy(asc(s.salesInvoiceLines.lineNo))
      .then((rows) => rows.map(({ l, taxName }) => ({ ...l, taxName }))),
    db
      .select({ a: s.receiptAllocations, r: s.receipts })
      .from(s.receiptAllocations)
      .innerJoin(s.receipts, eq(s.receipts.id, s.receiptAllocations.receiptId))
      .where(eq(s.receiptAllocations.invoiceId, id))
      .orderBy(asc(s.receipts.receiptDate)),
    draft
      ? db
          .select({ id: s.waybills.id, number: s.waybills.number, date: s.waybills.waybillDate, amount: s.waybills.amount })
          .from(s.waybills)
          .where(
            and(
              eq(s.waybills.customerId, i.customerId),
              eq(s.waybills.status, "approved"),
              eq(s.waybills.currencyCode, i.currencyCode),
              sql`not exists (select 1 from sales_invoice_lines l where l.waybill_id = ${s.waybills.id} and l.kind = 'waybill')`,
              sql`${s.waybills.sourceInvoiceId} is null`,
            ),
          )
          .orderBy(asc(s.waybills.waybillDate))
      : Promise.resolve([]),
    getCompany(db),
    getInvoiceTemplate(db),
  ]);
  const [trips, cashOpts] = await Promise.all([invoiceTrips(db, id), can(user.perms, "waybills", "update") ? fundingAccounts(db) : Promise.resolve([])]);
  const [zatca, zatcaDoc, blocker] = await Promise.all([getSettings(db), latestDocument(db, { invoiceId: id }), sendBlocker(db, { invoiceId: id })]);
  const qrSvg = await invoiceQrSvg(company, i, await clearedQr(db, id));
  const total = Number(i.total);
  const paid = Number(i.paidAmount);
  const pay = paymentState(total, paid);
  const canUpdate = draft && can(user.perms, "sales_invoices", "update");
  // مصاريف على العميل «لم يُدفع بعد» لم تُعتمد: الإصدار ينتظرها
  const pendingCharges = draft ? await invoicePendingCharges(db, id) : [];
  const claimMarks = await claimMarksForDoc(db, { invoiceId: id });

  return (
    <>
      <div className="print:hidden">
        <PageHeader title={`الفاتورة ${i.number}`} description={`${customer.nameAr} · ${i.invoiceDate}${row.contract ? ` · العقد ${row.contract}` : ""}`}>
          <div className="flex flex-wrap items-center gap-3">
            <Badge tone={INVOICE_STATUS[i.status].tone}>{INVOICE_STATUS[i.status].label}</Badge>
            {!draft && <Badge tone={pay.tone}>{pay.label}</Badge>}
            {row.entry && <span className="ltr-nums text-xs text-gray-500">القيد {row.entry}</span>}
            <PrintButton />
            {!draft && <SendDocument kind="invoices" id={id} label={`فاتورة ضريبية رقم ${i.number}`} company={company.nameAr} phone={customer.mobile} email={customer.email} />}
            {draft && can(user.perms, "sales_invoices", "approve") && !(total > 0) && (
              <span className="rounded-lg bg-red-50 px-3 py-1.5 text-sm text-red-700">صفرية: لا تُصدر حتى تُسعّر الشحنة أو يُنشأ عقد</span>
            )}
            {draft && can(user.perms, "sales_invoices", "approve") && total > 0 && (
              <ActionForm action={issue.bind(null, id)} resetOnSuccess={false}>
                <SubmitButton>اعتماد وإصدار</SubmitButton>
              </ActionForm>
            )}
            <ActionsMenu
              label="العمليات"
              items={invoiceActions(i, lines, "/invoices", {
                canUpdate: can(user.perms, "sales_invoices", "update"),
                canRevert: can(user.perms, "sales_invoices", "revert"),
                canDelete: can(user.perms, "sales_invoices", "delete"),
                canSend: can(user.perms, "waybills", "update"),
                trips,
                cashField: <CashAccountField options={cashOpts} />,
                editHref: `/invoices?open=${id}&edit=${id}`,
              })}
            />
          </div>
        </PageHeader>
        <ClaimMarks marks={claimMarks} noun="بها" />
        {pendingCharges.length > 0 && (
          <div role="status" className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            في الفاتورة {pendingCharges.length} مصروف على العميل «لم يُدفع بعد» لم يُعتمد ({pendingCharges.map((c) => c.type).join("، ")})، فلا تصدر حتى يُعتمد.{" "}
            <Link href={`/payments/review?tab=charges&invoice=${id}&back=${encodeURIComponent(`/invoices/${id}`)}`} className="font-semibold underline">
              اعتمدها من سندات صرف تحت المراجعة
            </Link>
          </div>
        )}
        {!draft && <ZatcaPanel doc={zatcaDoc} connected={!!zatca?.token} blocker={blocker} partyHref={`/records/parties/${i.customerId}`} send={can(user.perms, "sales_invoices", "approve") ? sendToZatca.bind(null, id) : undefined} />}
      </div>

      {/* الفاتورة كما تُطبع */}
      <div className="mb-6">
        <TaxInvoiceDocument
          company={company}
          invoice={i}
          customer={customer}
          lines={lines}
          qrSvg={qrSvg}
          template={template}
          photos={await photosP}
          lineAction={
            canUpdate
              ? (l) => (
                  <form action={removeLine.bind(null, id, l.id)}>
                    <button className="text-xs text-red-600 hover:underline">إزالة</button>
                  </form>
                )
              : undefined
          }
        />
      </div>
      {print && <AutoPrint />}

      <div className="grid gap-6 lg:grid-cols-2 print:hidden">
        {canUpdate && available.length > 0 && (
          <Card title="إضافة شحنات معتمدة لهذا العميل">
            <ActionForm action={addWaybills.bind(null, id)} className="flex flex-col gap-2">
              <div className="max-h-64 overflow-y-auto rounded-lg border border-gray-100">
                {available.map((w) => (
                  <label key={w.id} className="flex items-center gap-3 border-b border-gray-50 px-3 py-2 text-sm hover:bg-brand-50/60">
                    <input type="checkbox" name="waybillIds" value={w.id} className="accent-brand-600" />
                    <span className="ltr-nums font-medium">{w.number}</span>
                    <span className="ltr-nums text-gray-500">{w.date}</span>
                    <span className="ltr-nums ms-auto">{fmt(w.amount)}</span>
                  </label>
                ))}
              </div>
              <SubmitButton variant="secondary">إضافة المحدد</SubmitButton>
            </ActionForm>
          </Card>
        )}
        {!draft && (
          <Card title="سندات القبض المخصصة">
            {allocations.length === 0 ? (
              <p className="text-sm text-gray-500">
                لا توجد. سجّل القبض من{" "}
                <Link href={`/receipts/new?customer=${i.customerId}&invoice=${i.id}`} className="text-brand-700 underline">
                  تسجيل دفعة لهذه الفاتورة
                </Link>
                .
              </p>
            ) : (
              <Table head={["السند", "التاريخ", "الطريقة", "المخصص"]}>
                {allocations.map(({ a, r }) => (
                  <tr key={r.id}>
                    <Td className="ltr-nums">{r.number}</Td>
                    <Td className="ltr-nums">{fmtDate(r.receiptDate)}</Td>
                    <Td>{PAYMENT_METHODS[r.method]}</Td>
                    <Td className="ltr-nums font-medium">{fmt(a.amount)}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        )}
      </div>
    </>
  );
}
