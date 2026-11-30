import Link from "next/link";
import { db } from "@/db";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { getCompany, getInvoiceTemplate } from "@/lib/company";
import { listOrders, listRequests, orderCounts, orderDoc, orderLines, orderTotals, PO_STATUS, PR_STATUS, requestCounts, requestLines } from "@/lib/purchasing";
import { PAGE_SIZE, pageOf } from "@/lib/paging";
import { fmt, fmtDate } from "@/lib/format";
import type { MenuItem } from "@/components/actions-menu";
import { ClickRow } from "@/components/click-row";
import { PurchaseOrderDocument } from "@/components/commercial-documents";
import { DeskDrawer } from "@/components/desk-drawer";
import { EdgeCell, NextStepCell, NumDateCell, StatusCell, StatusTabs, Sub } from "@/components/desk-list";
import { DocCard, DocCards, Plate, SheetFacts, SheetMoney, sheetBtn, sheetPrimary } from "@/components/doc-card";
import { Icon } from "@/components/icons";
import { ListActions } from "@/components/list-actions";
import { MobileSheet } from "@/components/mobile-sheet";
import { SendDocument } from "@/components/send-document";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Badge, EmptyRow, PageHeader, Pager, Table, Td } from "@/components/ui";
import { approveOrderStep, approveRequestStep, orderStatus } from "../purchase-requests/actions";
import { OrderPanel } from "./order-panel";

type Search = { status?: string; q?: string; page?: string; open?: string; new?: string; request?: string };
const BASE = "/purchase-orders";
const drawerBtn = "inline-flex h-10 items-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 text-sm text-gray-700 shadow-sm hover:bg-gray-50";
const goBtn = "inline-flex h-10 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-brand-900 shadow-sm hover:bg-brand-500";

/**
 * أوامر الشراء بشكل قائمة الشحنات (طلب أحمد 2026-11-30): تبويب «طلبات تنتظر أمراً» أولاً فيه طلبات الشراء
 * المسودة (تُعتمد) والمعتمدة (تُحوَّل لأمر)، ثم الأوامر بحالاتها. الأمر المعتمد خطوته «أدخل فاتورته» تفتح
 * نافذة فاتورة المورد بنوده جاهزة، فيُكتب رقم فاتورة المورد وصورتها ويُعدَّل ما اختلف.
 */
export default async function PurchaseOrdersPage({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requirePermission("purchase_invoices", "view");
  const sp = await searchParams;
  const canCreate = can(user.perms, "purchase_invoices", "create");
  const canApprove = can(user.perms, "purchase_invoices", "approve");
  const canRevert = can(user.perms, "purchase_invoices", "revert");
  const requestsTab = sp.status === "requests";
  const status = !requestsTab && sp.status && sp.status in PO_STATUS ? (sp.status as keyof typeof PO_STATUS) : undefined;
  const q = sp.q?.trim() || undefined;
  const { page, offset } = pageOf(sp.page);
  const href = (patch: Partial<Search> = {}) => {
    const p = new URLSearchParams(Object.entries({ status: sp.status, q: sp.q, page: sp.page, ...patch }).filter((e): e is [string, string] => !!e[1]));
    return p.size ? `${BASE}?${p}` : BASE;
  };
  const openId = Number(sp.open) || null;
  const requestId = Number(sp.request) || null;
  const [orders, requests, oCounts, rCounts, openDoc, company, template] = await Promise.all([
    requestsTab ? Promise.resolve([]) : listOrders(db, { status, q }, PAGE_SIZE, offset),
    requestsTab || requestId ? listRequests(db, { status: requestId ? undefined : ["draft", "approved"], q: requestId ? undefined : q }, requestId ? 300 : PAGE_SIZE, requestId ? 0 : offset) : Promise.resolve([]),
    orderCounts(db, q),
    requestCounts(db),
    openId ? orderDoc(db, openId) : Promise.resolve(null),
    getCompany(db),
    getInvoiceTemplate(db),
  ]);
  const [oLines, rLines] = await Promise.all([orderLines(db, orders.map((r) => r.o.id)), requestLines(db, requests.map((r) => r.r.id))]);
  const totalOf = (id: number) => orderTotals(oLines.filter((l) => l.orderId === id)).total;
  const linesOfReq = (id: number) => rLines.filter((l) => l.requestId === id);
  const estOf = (id: number) => {
    const ls = linesOfReq(id).filter((l) => l.estimatedPrice != null);
    return ls.length ? ls.reduce((s, l) => s + Number(l.quantity) * Number(l.estimatedPrice), 0) : null;
  };
  const waiting = (rCounts.draft ?? 0) + (rCounts.approved ?? 0);
  const allOrders = Object.values(oCounts).reduce((a, b) => a + (b ?? 0), 0);
  const tabs = [
    { key: "", label: "كل الأوامر", count: allOrders, active: !sp.status },
    { key: "requests", label: "طلبات تنتظر أمراً", count: waiting, attn: true, active: requestsTab },
    { key: "draft", label: PO_STATUS.draft.label, count: oCounts.draft ?? 0, attn: true, active: status === "draft" },
    { key: "approved", label: "معتمد، ينتظر الفاتورة", count: oCounts.approved ?? 0, attn: true, active: status === "approved" },
    { key: "invoiced", label: PO_STATUS.invoiced.label, count: oCounts.invoiced ?? 0, active: status === "invoiced" },
    { key: "cancelled", label: PO_STATUS.cancelled.label, count: oCounts.cancelled ?? 0, active: status === "cancelled" },
  ];

  type O = (typeof orders)[number]["o"];
  const orderNext = (o: O, invoice: string | null): { item?: MenuItem; label?: string; go?: boolean; note?: string; href?: string } => {
    if (o.status === "draft")
      return canApprove ? { item: { label: "اعتمده", action: approveOrderStep.bind(null, o.id), confirm: { title: `اعتماد أمر الشراء ${o.number}`, text: "بعد الاعتماد يُرسل للمورد، وعند وصول فاتورته تُدخل منه.", submit: "اعتماد" } }, go: true } : { note: "ينتظر الاعتماد" };
    if (o.status === "approved") return canCreate ? { href: `/purchases?new=1&order=${o.id}`, label: "أدخل فاتورته", go: true } : { note: "ينتظر الفاتورة" };
    if (o.status === "invoiced" && o.purchaseInvoiceId) return { href: `/purchases?open=${o.purchaseInvoiceId}`, label: `الفاتورة ${invoice ?? ""}`.trim() };
    return {};
  };
  type R = (typeof requests)[number]["r"];
  const requestNext = (r: R): { item?: MenuItem; label?: string; go?: boolean; note?: string; href?: string } => {
    if (r.status === "draft")
      return canApprove ? { item: { label: "اعتمده", action: approveRequestStep.bind(null, r.id), confirm: { title: `اعتماد طلب الشراء ${r.number}`, text: "بعد الاعتماد يُصدر له أمر شراء للمورد.", submit: "اعتماد" } }, go: true } : { note: "ينتظر الاعتماد" };
    if (r.status === "approved") return canCreate ? { href: href({ new: "1", request: String(r.id), open: undefined }), label: "حوّله لأمر شراء", go: true } : { note: "ينتظر أمر الشراء" };
    return {};
  };

  const openTotals = openDoc?.totals;
  const docActions = (btn: string, primary: string) =>
    openDoc && (
      <>
        {openDoc.o.status === "draft" && canApprove && (
          <ActionForm action={orderStatus.bind(null, openDoc.o.id, "approved")} resetOnSuccess={false}>
            <SubmitButton className={primary}>اعتماد الأمر</SubmitButton>
          </ActionForm>
        )}
        {openDoc.o.status === "approved" && canCreate && (
          <Link href={`/purchases?new=1&order=${openDoc.o.id}`} className={primary}>
            أدخل فاتورة المورد
          </Link>
        )}
        {openDoc.o.status === "invoiced" && openDoc.o.purchaseInvoiceId && (
          <Link href={`/purchases?open=${openDoc.o.purchaseInvoiceId}`} className={btn}>
            فاتورة المورد
          </Link>
        )}
        <Link href={`/purchase-orders/${openDoc.o.id}`} className={btn}>
          <Icon name="expand" className="size-4" />
          فتح كاملة
        </Link>
        <Link href={`/print/purchase-orders?ids=${openDoc.o.id}&print=1`} target="_blank" className={btn}>
          <Icon name="printer" className="size-4" />
          طباعة
        </Link>
        <SendDocument to="للمورد" kind="purchase-orders" id={openDoc.o.id} label={`أمر شراء رقم ${openDoc.o.number}`} company={company.nameAr} phone={openDoc.supplier.mobile} email={openDoc.supplier.email} />
        {(openDoc.o.status === "draft" || openDoc.o.status === "approved") && canRevert && (
          <ActionForm action={orderStatus.bind(null, openDoc.o.id, "cancelled")} resetOnSuccess={false}>
            <SubmitButton variant="secondary" className="text-red-700">
              إلغاء الأمر
            </SubmitButton>
          </ActionForm>
        )}
      </>
    );
  const header = openDoc && (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-display text-lg font-semibold text-brand-900">
          أمر شراء <span className="ltr-nums">{openDoc.o.number}</span>
        </span>
        <Badge tone={PO_STATUS[openDoc.o.status].tone}>{PO_STATUS[openDoc.o.status].label}</Badge>
      </div>
      <p className="mt-0.5 truncate text-sm text-gray-600">{openDoc.supplier.nameAr}</p>
    </>
  );
  const facts = openDoc && openTotals && (
    <>
      <SheetFacts
        items={[
          ["التاريخ", <span key="d" className="ltr-nums">{fmtDate(openDoc.o.orderDate)}</span>],
          ["التوريد قبل", openDoc.o.expectedDate ? <span key="e" className="ltr-nums">{fmtDate(openDoc.o.expectedDate)}</span> : "—"],
          ["من الطلب", openDoc.request ?? "—"],
          ["المركبة", openDoc.plate ?? "—"],
        ]}
      />
      <SheetMoney lines={[["قبل الضريبة", fmt(openTotals.subtotal)], ["الضريبة", fmt(openTotals.vat)]]} total={["الإجمالي", `${fmt(openTotals.total)} ${openDoc.o.currencyCode}`]} />
    </>
  );
  const requestOpen = requestId ? requests.find((r) => r.r.id === requestId) : undefined;

  return (
    <>
      <PageHeader title="أوامر الشراء" description="الطلب المعتمد يتحول لأمر شراء للمورد بالأسعار المتفق عليها، وعند وصول فاتورته تُدخل من الأمر نفسه بنوده.">
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/purchase-requests" className="text-sm font-medium text-brand-700 hover:underline">
            طلبات الشراء
          </Link>
          {canCreate && <ListActions newHref={href({ new: "1", request: undefined, open: undefined })} newLabel="أمر شراء" />}
        </div>
      </PageHeader>

      <StatusTabs label="حالة أوامر الشراء" tabs={tabs.map((t) => ({ ...t, href: href({ status: t.key || undefined, page: undefined, open: undefined }) }))} />
      <form action={BASE} className="mb-3 flex gap-2 print:hidden">
        {sp.status && <input type="hidden" name="status" value={sp.status} />}
        <input name="q" defaultValue={sp.q ?? ""} placeholder={requestsTab ? "ابحث برقم الطلب أو الصنف أو اللوحة" : "ابحث برقم الأمر أو المورد"} className="h-10 w-full max-w-sm rounded-xl border border-gray-300 bg-white px-3 text-sm" />
        <button className="h-10 rounded-xl border border-gray-300 bg-white px-4 text-sm text-gray-700 shadow-sm hover:bg-gray-50">بحث</button>
      </form>

      {requestsTab ? (
        <>
          <div className="md:hidden">
            <DocCards empty="لا توجد طلبات تنتظر أمر شراء">
              {requests.map(({ r, plate }) => {
                const t = estOf(r.id);
                const nx = requestNext(r);
                return (
                  <DocCard
                    key={r.id}
                    number={r.number}
                    status={PR_STATUS[r.status]}
                    date={r.requestDate}
                    party={linesOfReq(r.id).map((l) => `${l.description} × ${Number(l.quantity).toLocaleString("en")}`).join("، ")}
                    meta={plate ? <Plate>{plate}</Plate> : <span>بدون مركبة</span>}
                    amount={t == null ? null : fmt(t)}
                    currency={t == null ? undefined : "SAR تقديري"}
                    next={nx.label ?? nx.item?.label ?? nx.note ?? null}
                    actions={
                      nx.href ? (
                        <Link href={nx.href} className={sheetPrimary}>
                          {nx.label}
                        </Link>
                      ) : nx.item ? (
                        <ActionForm action={approveRequestStep.bind(null, r.id)} resetOnSuccess={false} className="col-span-2">
                          <SubmitButton className={`w-full ${sheetPrimary}`}>اعتماد</SubmitButton>
                        </ActionForm>
                      ) : null
                    }
                  />
                );
              })}
            </DocCards>
          </div>
          <div className="max-md:hidden">
            <Table head={["الطلب", "الأصناف", "المركبة ومقدم الطلب", "التقدير", "الحالة", "الخطوة التالية", ""]}>
              {requests.length === 0 && <EmptyRow cols={7}>لا توجد طلبات تنتظر أمر شراء</EmptyRow>}
              {requests.map(({ r, plate, by }) => {
                const t = estOf(r.id);
                return (
                  <tr key={r.id} className="transition hover:bg-brand-50/40">
                    <NumDateCell number={r.number} date={r.requestDate} extra={r.neededBy ? <> · مطلوب قبل <span className="ltr-nums">{fmtDate(r.neededBy)}</span></> : null} />
                    <Td className="text-sm">
                      {linesOfReq(r.id).map((l) => (
                        <div key={l.id}>
                          {l.description} × <span className="ltr-nums">{Number(l.quantity).toLocaleString("en")}</span>
                        </div>
                      ))}
                      {r.notes && <Sub>{r.notes}</Sub>}
                    </Td>
                    <Td>
                      {plate ? <Plate>{plate}</Plate> : <span className="text-gray-400">بدون مركبة</span>}
                      <Sub>{by ?? "—"}</Sub>
                    </Td>
                    <Td className="ltr-nums whitespace-nowrap">{t == null ? "—" : fmt(t)}</Td>
                    <StatusCell status={PR_STATUS[r.status]} />
                    <NextStepCell {...requestNext(r)} />
                    <EdgeCell tone={r.status === "approved" ? "amber" : PR_STATUS[r.status].tone} />
                  </tr>
                );
              })}
            </Table>
          </div>
          <Pager page={page} size={PAGE_SIZE} total={requests[0]?.n ?? 0} hrefFor={(p) => href({ page: p > 1 ? String(p) : undefined })} />
        </>
      ) : (
        <>
          <div className="md:hidden">
            <DocCards empty={q || status ? "لا توجد أوامر بهذه الشروط" : "لا توجد أوامر شراء بعد"}>
              {orders.map(({ o, supplier, request, invoice, plate }) => {
                const nx = orderNext(o, invoice);
                return (
                  <DocCard
                    key={o.id}
                    href={href({ open: String(o.id) })}
                    number={o.number}
                    status={PO_STATUS[o.status]}
                    date={o.orderDate}
                    party={supplier}
                    meta={
                      <>
                        {request && <span className="ltr-nums">{request}</span>}
                        {plate && <Plate>{plate}</Plate>}
                      </>
                    }
                    amount={fmt(totalOf(o.id))}
                    currency={o.currencyCode}
                    next={nx.label ?? nx.item?.label ?? nx.note ?? null}
                    active={o.id === openId}
                  />
                );
              })}
            </DocCards>
          </div>
          <div className="max-md:hidden">
            <Table head={["الأمر", "المورد", "المبلغ", "الحالة", "الخطوة التالية", ""]}>
              {orders.length === 0 && <EmptyRow cols={6}>{q || status ? "لا توجد أوامر بهذه الشروط" : "لا توجد أوامر شراء بعد"}</EmptyRow>}
              {orders.map(({ o, supplier, request, invoice, plate }) => (
                <ClickRow key={o.id} href={href({ open: String(o.id) })} className={`transition hover:bg-brand-50/40 ${o.id === openId ? "bg-brand-50/70" : ""}`}>
                  <NumDateCell number={o.number} date={o.orderDate} href={href({ open: String(o.id) })} />
                  <Td>
                    <span className="font-medium text-gray-800">{supplier}</span>
                    <Sub>
                      {request ? <>من الطلب <span className="ltr-nums">{request}</span></> : "دون طلب"}
                      {plate && <> · {plate}</>}
                      {o.expectedDate && <> · التوريد قبل <span className="ltr-nums">{fmtDate(o.expectedDate)}</span></>}
                    </Sub>
                  </Td>
                  <Td className="whitespace-nowrap">
                    <span className="ltr-nums font-display font-semibold text-asphalt-900">{fmt(totalOf(o.id))}</span> <span className="text-xs text-gray-400">{o.currencyCode}</span>
                  </Td>
                  <StatusCell status={PO_STATUS[o.status]} sub={invoice ? <span className="ltr-nums">{invoice}</span> : null} />
                  <NextStepCell {...orderNext(o, invoice)} />
                  <EdgeCell tone={o.status === "approved" ? "amber" : PO_STATUS[o.status].tone} />
                </ClickRow>
              ))}
            </Table>
          </div>
          <Pager page={page} size={PAGE_SIZE} total={orders[0]?.n ?? 0} hrefFor={(p) => href({ page: p > 1 ? String(p) : undefined, open: undefined })} />
        </>
      )}

      {openDoc && header && (
        <>
          <MobileSheet closeHref={href({ open: undefined })} label={`معاينة أمر الشراء ${openDoc.o.number}`} header={header} footer={docActions(sheetBtn, sheetPrimary)}>
            {facts}
          </MobileSheet>
          <DeskDrawer closeHref={href({ open: undefined })} label={`معاينة أمر الشراء ${openDoc.o.number}`} header={header} footer={docActions(drawerBtn, goBtn)}>
            {facts}
            <div className="mt-5 overflow-hidden rounded-2xl bg-gray-100/70 p-3 shadow-inner">
              <PurchaseOrderDocument company={company} doc={openDoc} template={template} compact />
            </div>
          </DeskDrawer>
        </>
      )}
      {sp.new === "1" && canCreate && <OrderPanel closeHref={href({ new: undefined, request: undefined })} requestId={requestOpen?.r.status === "approved" ? requestOpen.r.id : null} requestNumber={requestOpen?.r.status === "approved" ? requestOpen.r.number : null} />}
    </>
  );
}
