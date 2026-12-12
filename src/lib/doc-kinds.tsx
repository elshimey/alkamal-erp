// كل نوع مستند قابل للطباعة والتصدير والمشاركة: صلاحيته، وطريقة جلبه ورسمه كما في معاينته
import type { ReactNode } from "react";
import { db } from "@/db";
import type { Entity } from "@/lib/permissions";
import { getCompany, getInvoiceTemplate } from "@/lib/company";
import { salesInvoiceDoc } from "@/lib/invoices";
import { purchaseInvoiceDoc } from "@/lib/purchases";
import { receiptDoc } from "@/lib/receipts";
import { claimDoc } from "@/lib/claims";
import { ClaimDocument } from "@/components/claim-document";
import { noteDoc } from "@/lib/notes";
import { entryDoc } from "@/lib/journal";
import { violationDoc } from "@/lib/violations";
import { orderDoc, requestDoc } from "@/lib/maintenance";
import { custodyDoc } from "@/lib/hr";
import { payslipDoc } from "@/lib/payroll";
import { PayslipDocument } from "@/components/payslip-document";
import { handoverDoc } from "@/lib/handovers";
import { HandoverDocument } from "@/components/handover-document";
import { waybillDoc } from "@/lib/waybills";
import { orderDoc as purchaseOrderDoc } from "@/lib/purchasing";
import { quotationDoc } from "@/lib/quotations";
import { invoiceQrSvg, qrSvg } from "@/lib/zatca-qr";
import { clearedQr, noteQr } from "@/lib/zatca/service";
import { TaxInvoiceDocument } from "@/components/tax-invoice";
import { PurchaseInvoiceDocument } from "@/components/purchase-invoice";
import { ReceiptVoucher } from "@/components/receipt-voucher";
import { NoteDocument } from "@/components/note-document";
import { JournalVoucher } from "@/components/journal-voucher";
import { ViolationDocument } from "@/components/violation-document";
import { BreakdownRequestDocument, MaintenanceOrderDocument } from "@/components/maintenance-document";
import { CustodyDocument } from "@/components/custody-document";
import { WaybillDocument } from "@/components/waybill-document";
import type { PhotoUrl } from "@/components/doc-photos";
import { PurchaseOrderDocument, QuotationDocument } from "@/components/commercial-documents";

type Company = Awaited<ReturnType<typeof getCompany>>;
type Template = Awaited<ReturnType<typeof getInvoiceTemplate>>;
/** photoUrl: رابط صور الرحلة؛ الافتراضي /files للمكتب، والرابط العام يمرّرها عبر رمز المشاركة. */
type RenderOpts = { photoUrl?: PhotoUrl };
export type DocKind = { title: string; entity: Entity; render: (id: number, c: Company, t: Template, o?: RenderOpts) => Promise<{ name: string; node: ReactNode } | null> };

export const DOC_KINDS: Record<string, DocKind> = {
  waybills: {
    title: "بوالص الشحن",
    entity: "waybills",
    render: async (id, c, t, o) => {
      const d = await waybillDoc(db, id);
      return d && { name: d.w.number, node: <WaybillDocument company={c} doc={d} template={t} photoUrl={o?.photoUrl} /> };
    },
  },
  transport: {
    title: "وثائق النقل",
    entity: "waybills",
    render: async (id, c, t) => {
      const d = await waybillDoc(db, id);
      return d && { name: `وثيقة-نقل-${d.w.number}`, node: <WaybillDocument company={c} doc={d} template={t} variant="transport" /> };
    },
  },
  invoices: {
    title: "فواتير المبيعات",
    entity: "sales_invoices",
    render: async (id, c, t, o) => {
      const d = await salesInvoiceDoc(db, id);
      if (!d) return null;
      const qr = await invoiceQrSvg(c, d.i, await clearedQr(db, d.i.id));
      return {
        name: d.i.number,
        node: <TaxInvoiceDocument company={c} invoice={d.i} customer={d.customer} lines={d.lines} qrSvg={qr} template={t} photos={d.photos} photoUrl={o?.photoUrl} />,
      };
    },
  },
  purchases: {
    title: "فواتير الموردين",
    entity: "purchase_invoices",
    render: async (id) => {
      const d = await purchaseInvoiceDoc(db, id);
      return d && { name: `${d.i.number}-${d.i.supplierInvoiceNo}`, node: <PurchaseInvoiceDocument doc={d} /> };
    },
  },
  receipts: {
    title: "سندات العملاء",
    entity: "receipts",
    render: async (id, c, t) => {
      const d = await receiptDoc(db, id);
      return d && { name: d.r.number, node: <ReceiptVoucher company={c} doc={d} template={t} /> };
    },
  },
  claims: {
    title: "المطالبات المالية",
    entity: "sales_invoices",
    render: async (id, c, t) => {
      const d = await claimDoc(db, id);
      return d && { name: d.number, node: <ClaimDocument company={c} number={d.number} date={d.claimDate} snap={d.snapshot} template={t} /> };
    },
  },
  payslips: {
    title: "قسائم الرواتب",
    entity: "payroll",
    render: async (id, c, t) => {
      const d = await payslipDoc(db, id);
      return d && { name: `قسيمة-${d.employee.name}-${d.run.month.slice(0, 7)}`, node: <PayslipDocument company={c} doc={d} template={t} /> };
    },
  },
  notes: {
    title: "الإشعارات الدائنة والمدينة",
    entity: "sales_invoices",
    render: async (id, c, t) => {
      const d = await noteDoc(db, id);
      if (!d) return null;
      const qr = await noteQr(db, id);
      return { name: d.n.number, node: <NoteDocument company={c} doc={d} template={t} qrSvg={qr ? await qrSvg(qr) : null} /> };
    },
  },
  journal: {
    title: "القيود اليومية",
    entity: "journal_entries",
    render: async (id, c, t) => {
      const d = await entryDoc(db, id);
      return d && { name: d.e.number, node: <JournalVoucher company={c} doc={d} template={t} /> };
    },
  },
  maintenance: {
    title: "أوامر الصيانة",
    entity: "maintenance",
    render: async (id, c, t) => {
      const d = await orderDoc(db, id);
      return d && { name: d.o.number, node: <MaintenanceOrderDocument company={c} doc={d} template={t} /> };
    },
  },
  breakdowns: {
    title: "بلاغات الأعطال",
    entity: "maintenance",
    render: async (id, c, t) => {
      const d = await requestDoc(db, id);
      return d && { name: d.r.number, node: <BreakdownRequestDocument company={c} doc={d} template={t} /> };
    },
  },
  custody: {
    title: "إقرارات العُهد",
    entity: "custody",
    render: async (id, c, t) => {
      const d = await custodyDoc(db, id);
      return d && { name: d.c.number, node: <CustodyDocument company={c} doc={d} template={t} /> };
    },
  },
  handovers: {
    title: "محاضر استلام وتسليم المركبات",
    entity: "vehicles",
    render: async (id, c, t) => {
      const d = await handoverDoc(db, id);
      return d && { name: d.h.number, node: <HandoverDocument company={c} doc={d} template={t} /> };
    },
  },
  violations: {
    title: "المخالفات المرورية",
    entity: "violations",
    render: async (id, c, t) => {
      const d = await violationDoc(db, id);
      return d && { name: d.v.number, node: <ViolationDocument company={c} doc={d} template={t} /> };
    },
  },
  quotations: {
    title: "عروض الأسعار",
    entity: "sales_invoices",
    render: async (id, c, t) => {
      const d = await quotationDoc(db, id);
      return d && { name: d.q.number, node: <QuotationDocument company={c} doc={d} template={t} /> };
    },
  },
  "purchase-orders": {
    title: "أوامر الشراء",
    entity: "purchase_invoices",
    render: async (id, c, t) => {
      const d = await purchaseOrderDoc(db, id);
      return d && { name: d.o.number, node: <PurchaseOrderDocument company={c} doc={d} template={t} /> };
    },
  },
};

