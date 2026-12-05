import Link from "next/link";
import { BulkBar, EdgeCell, NextStepCell, NumDateCell, PaidBar, StatusCell, StatusTabs, Sub } from "@/components/desk-list";
import { DeskDrawer } from "@/components/desk-drawer";
import { ClickRow } from "@/components/click-row";
import { DocCard, DocCards, SheetFacts, SheetMoney, sheetBtn, sheetPrimary } from "@/components/doc-card";
import { MobileSheet } from "@/components/mobile-sheet";
import type { MenuItem } from "@/components/actions-menu";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { productOptions } from "@/lib/inventory";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { vehicleOptions } from "@/lib/lookups";
import { expenseAccountOptions, listPurchaseInvoices, purchaseInvoiceDoc, summarizePurchaseInvoices, supplierOptions } from "@/lib/purchases";
import { listHref, parseDocFilter, type DocListParams, type PayFilter } from "@/lib/doc-filters";
import { PAGE_SIZE, pageOf } from "@/lib/paging";
import { todayRiyadh } from "@/lib/dates";
import { PURCHASE_STATUS } from "@/data/purchases";
import { paymentState } from "@/data/sales";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { DocSheet, type DocSheetRow } from "@/components/doc-sheet";
import { BulkPdfButton } from "@/components/bulk-pdf";
import { AddModeBar, ListActions } from "@/components/list-actions";
import { DocToolbar } from "@/components/doc-toolbar";
import { Icon } from "@/components/icons";
import { PurchaseInvoiceDocument } from "@/components/purchase-invoice";
import { RowCheck, SelectAll, SelectionGate, SelectionTotal } from "@/components/row-selection";
import { SheetEditor } from "@/components/sheet-editor";
import { Badge, EmptyRow, PageHeader, Pager, Table, Td } from "@/components/ui";
import { post, postMany, remove, savePurchaseSheet, savePurchases } from "./actions";
import { PurchasePanel } from "./purchase-panel";
import { fmt, fmtDate } from "@/lib/format";
import { taxCodeOptions } from "@/lib/tax-codes";

const BASE = "/purchases";
const POST_FORM = "post-purchases";
const STATUSES = { draft: PURCHASE_STATUS.draft.label, posted: PURCHASE_STATUS.posted.label };
const drawerBtn = "inline-flex h-10 items-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 text-sm text-gray-700 shadow-sm hover:bg-gray-50";
const PUR_TABS: { key: string; label: string; status?: string; pay?: PayFilter; attn?: boolean }[] = [
  { key: "", label: "الكل" },
  { key: "draft", label: "مسودة", status: "draft", attn: true },
  { key: "unpaid", label: "غير مسددة", pay: "unpaid" },
  { key: "partial", label: "مسددة جزئياً", pay: "partial" },
  { key: "overdue", label: "متأخرة", pay: "overdue", attn: true },
  { key: "paid", label: "مسددة", pay: "paid" },
];

export default async function PurchasesPage({ searchParams }: { searchParams: Promise<DocListParams & { add?: string; new?: string; order?: string; edit?: string }> }) {
  const user = await requirePermission("purchase_invoices", "view");
  const sp = await searchParams;
  const today = todayRiyadh();
  const canCreate = can(user.perms, "purchase_invoices", "create");
  const canPost = can(user.perms, "purchase_invoices", "approve");
  const filter = parseDocFilter(sp, Object.keys(STATUSES), today);
  const view = sp.view === "sheet" ? "sheet" : "table";
  // «+ فاتورة مورد» نافذة فاتورة واحدة، والسهم بجانبه للإدخال الجماعي (الشيت)
  const adding = sp.add === "1" && canCreate;
  const creating = sp.new === "1" && canCreate;
  const canUpdate = can(user.perms, "purchase_invoices", "update");
  const canDelete = can(user.perms, "purchase_invoices", "delete");
  const editId = canUpdate ? Number(sp.edit) || null : null;
  const openId = view === "table" ? Number(sp.open) || null : null;
  const { page, offset } = pageOf(sp.page);
  const [suppliers, accounts, vehicles, list, openDoc, products, warehouses, taxes] = await Promise.all([
    adding ? supplierOptions(db) : Promise.resolve([]),
    adding ? expenseAccountOptions(db) : Promise.resolve([]),
    adding ? vehicleOptions() : Promise.resolve([]),
    listPurchaseInvoices(db, filter, PAGE_SIZE, offset),
    openId ? purchaseInvoiceDoc(db, openId) : Promise.resolve(null),
    adding ? productOptions(db).then((r) => r.map((p) => ({ value: String(p.id), label: `${p.code} ${p.nameAr}` }))) : Promise.resolve([]),
    adding ? db.select({ id: s.warehouses.id, nameAr: s.warehouses.nameAr }).from(s.warehouses).where(eq(s.warehouses.isActive, true)).then((r) => r.map((w) => ({ value: String(w.id), label: w.nameAr }))) : Promise.resolve([]),
    adding ? taxCodeOptions(db, "purchases") : Promise.resolve([]),
  ]);

  const state = (i: (typeof list)[number]["i"]) => {
    const total = Number(i.total);
    const paid = Number(i.paidAmount);
    const overdue = i.status === "posted" && paid < total - 0.005 && i.dueDate < today;
    const pay = paymentState(total, paid);
    return { total, paid, due: total - paid, overdue, pay: i.status === "posted" ? (overdue ? { label: "متأخرة", tone: "red" as const } : pay) : null };
  };
  const lp: DocListParams = { q: sp.q, status: sp.status, period: sp.period, sort: sp.sort, view: sp.view, pay: sp.pay, page: sp.page };
  const listUrl = (patch: Partial<Record<keyof DocListParams, string | undefined>> = {}) => listHref(BASE, lp, patch);
  const canPay = can(user.perms, "payments", "create");
  const canBulk = canPost && list.some(({ i }) => i.status === "draft");
  // أزرار الحالات بعددها لكل الصفحات (بنفس البحث والفترة)، والأسفلت الداكن لما ينتظر إجراءً
  const [summary, ...tabCounts] = await Promise.all([summarizePurchaseInvoices(db, filter), ...PUR_TABS.map((t) => summarizePurchaseInvoices(db, { ...filter, status: t.status, pay: t.pay }).then((r) => r.n))]);
  const rowNext = (i: (typeof list)[number]["i"], st: ReturnType<typeof state>): { item?: MenuItem; label?: string; go?: boolean; note?: string; href?: string } => {
    if (i.status === "draft")
      return canPost ? { item: { label: "رحّلها", action: post.bind(null, i.id), confirm: { title: `ترحيل ${i.number}`, text: "يُرحَّل قيد الفاتورة: المصروف أو المخزون والضريبة مقابل ذمة المورد.", submit: "ترحيل" } }, go: true } : { note: "تنتظر الترحيل" };
    if (st.due <= 0.005) return { note: "اكتملت" };
    return canPay ? { href: `/payments?new=1&invoice=${i.id}`, label: "سدّدها", go: st.overdue } : { note: `باقي ${fmt(st.due)}` };
  };
  const filtered = !!(filter.q || filter.status || filter.pay || filter.from);
  const empty = filtered ? "لا توجد فواتير بهذه الشروط" : "لا توجد فواتير موردين بعد";
  const openState = openDoc ? state(openDoc.i) : null;
  const docActions = (d: NonNullable<typeof openDoc>, st: ReturnType<typeof state>, btn: string, primary: string) => (
    <>
      {d.i.status === "draft" && canPost && (
        <ActionForm action={post.bind(null, d.i.id)} resetOnSuccess={false}>
          <SubmitButton pendingLabel="جارٍ الترحيل…" className={primary}>
            ترحيل القيد
          </SubmitButton>
        </ActionForm>
      )}
      {d.i.status === "posted" && st.due > 0.005 && canPay && (
        <Link href={`/payments?new=1&invoice=${d.i.id}`} className={primary}>
          <Icon name="cash" className="size-4" />
          سداد
        </Link>
      )}
      {d.i.status === "draft" && canUpdate && (
        <Link href={`/purchases?edit=${d.i.id}`} className={btn}>
          <Icon name="pencil" className="size-4" />
          تعديل
        </Link>
      )}
      <Link href={`/purchases/${d.i.id}`} className={btn}>
        <Icon name="expand" className="size-4" />
        فتح كاملة
      </Link>
      <Link href={`/print/purchases?ids=${d.i.id}`} target="_blank" className={btn}>
        <Icon name="printer" className="size-4" />
        طباعة
      </Link>
      {d.i.status === "draft" && canDelete && (
        <ActionForm action={remove.bind(null, d.i.id)} className="flex gap-1.5" confirm={{ text: `حذف المسودة ${d.i.number}؟ إن كانت من أمر شراء يعود الأمر «معتمداً» لتُدخل فاتورته من جديد.`, yes: "نعم، احذف" }}>
          <input name="reason" required placeholder="سبب الحذف" className="h-10 w-32 rounded-xl border border-gray-300 px-2 text-sm" />
          <SubmitButton variant="secondary" className="!h-10 text-red-700">
            حذف
          </SubmitButton>
        </ActionForm>
      )}
      {d.i.status === "posted" && canCreate && (
        <Link href={`/notes/purchase/new?kind=purchase_debit&party=${d.i.supplierId}&invoice=${d.i.id}`} className={btn}>
          إشعار مدين (مرتجع)
        </Link>
      )}
    </>
  );
  const facts = (d: NonNullable<typeof openDoc>, st: ReturnType<typeof state>) => (
    <>
      <SheetFacts
        items={[
          ["رقم فاتورته", <span key="n" className="ltr-nums">{d.i.supplierInvoiceNo}</span>],
          ["التاريخ", <span key="d" className="ltr-nums">{fmtDate(d.i.invoiceDate)}</span>],
          ["الاستحقاق", <span key="u" className={`ltr-nums ${st.overdue ? "text-st-bad-fg" : ""}`}>{fmtDate(d.i.dueDate)}</span>],
          ["القيد", d.entry ? <span key="e" className="ltr-nums">{d.entry}</span> : "بعد الترحيل"],
        ]}
      />
      <SheetMoney
        lines={[
          ["قبل الضريبة", fmt(d.i.subtotal)],
          ["الضريبة", fmt(d.i.vatTotal)],
          ["الإجمالي", fmt(st.total)],
          ["المسدد", fmt(st.paid)],
        ]}
        total={["المتبقي", `${fmt(st.due)} ${d.i.currencyCode}`]}
      />
    </>
  );
  const header = (d: NonNullable<typeof openDoc>, st: ReturnType<typeof state>) => (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-display text-lg font-semibold text-brand-900">
          فاتورة مورد <span className="ltr-nums">{d.i.number}</span>
        </span>
        <Badge tone={PURCHASE_STATUS[d.i.status].tone}>{PURCHASE_STATUS[d.i.status].label}</Badge>
        {st.pay && <Badge tone={st.pay.tone}>{st.pay.label}</Badge>}
      </div>
      <p className="mt-0.5 truncate text-sm text-gray-600">{d.supplier.nameAr}</p>
    </>
  );

  return (
    <>
      <PageHeader title="فواتير الموردين" description="مشتريات الصيانة وقطع الغيار والإطارات والخدمات. كل سطر على حسابه ومركبته، وضريبة المدخلات تُسترد تلقائياً.">
        {!adding && <ListActions newHref={canCreate && "/purchases?new=1"} newLabel="فاتورة مورد" addHref={canCreate && "/purchases?add=1"} addLabel="إدخال جماعي (شيت)" />}
      </PageHeader>
      {adding && <AddModeBar backHref="/purchases" backLabel="فواتير الموردين" title="إدخال فواتير موردين" />}

      {adding && (
        <div className="mb-5 rounded-2xl border border-brand-500/30 bg-brand-50/60 print:hidden">
          <div className="px-5 py-4">
            <SheetEditor
              templateName="فواتير الموردين"
              action={savePurchases}
              initialRows={4}
              columns={[
                { key: "date", label: "التاريخ", type: "date", placeholder: today },
                { key: "supplierId", label: "المورد", type: "select", required: true, options: suppliers, width: "11rem", create: "supplier" },
                { key: "supplierInvoiceNo", label: "رقم فاتورته", required: true, ltr: true, width: "7rem" },
                { key: "productId", label: "الصنف", type: "select", options: products, width: "11rem", create: "product" },
                { key: "warehouseId", label: "المستودع", type: "select", options: warehouses, width: "8rem" },
                { key: "quantity", label: "الكمية", type: "number", width: "5rem" },
                { key: "accountId", label: "الحساب", type: "select", options: accounts, width: "14rem", placeholder: "حساب الصنف", create: "account" },
                { key: "vehicleId", label: "المركبة", type: "select", options: vehicles, width: "8rem", create: "vehicle" },
                { key: "description", label: "البيان", width: "12rem" },
                { key: "amount", label: "المبلغ قبل الضريبة", type: "number", required: true, width: "7rem" },
                { key: "vat", label: "نوع الضريبة", type: "select", options: taxes, width: "13rem", placeholder: "ضريبة القيمة المضافة على مشتريات" },
                { key: "dueDate", label: "الاستحقاق", type: "date", placeholder: "بعد 30 يوماً" },
                { key: "currency", label: "العملة", type: "select", options: [{ value: "SAR", label: "SAR" }, { value: "KWD", label: "KWD" }], width: "5rem", placeholder: "SAR" },
              ]}
            />
            <p className="mt-2 text-xs text-gray-500">
              الصفوف التي لها نفس المورد ورقم الفاتورة تُحفظ فاتورة واحدة بعدة سطور. حساب الذمة يُحدد من دور الجهة (مورد، ورشة، محطة، ناقل، مخلص). تكاليف الناقلين والديزل الآجل المسجلة على الشحنات لا تُدخل هنا مرة ثانية؛ تُسدد مباشرة من{" "}
              <Link href="/payments" className="text-brand-700 underline">
                سندات الصرف
              </Link>
              .
            </p>
          </div>
        </div>
      )}

      {!adding && (
        <StatusTabs
          label="حالة فواتير الموردين"
          tabs={PUR_TABS.map((t, k) => ({
            key: t.key,
            label: t.label,
            href: listUrl({ status: t.status, pay: t.pay, open: undefined, page: undefined }),
            count: tabCounts[k],
            attn: t.attn,
            active: (sp.status ?? undefined) === t.status && (sp.pay ?? undefined) === t.pay,
          }))}
          summary={
            summary.n > 0 ? (
              <>
                الإجمالي <b className="ltr-nums font-display text-sm font-semibold text-asphalt-900">{fmt(summary.total)}</b> · المتبقي{" "}
                <b className="ltr-nums font-display text-sm font-semibold text-asphalt-900">{fmt(summary.due)}</b>
              </>
            ) : null
          }
        />
      )}
      <DocToolbar
        base={BASE}
        params={sp}
        statuses={{}}
        pay={false}
        exportName="فواتير-الموردين"
        count={summary.n}
        extra={
          view !== "sheet" && list.length > 0 ? (
            <span className="max-md:hidden">
              <BulkPdfButton kind="purchases" ids={list.map((x) => x.i.id)} />
            </span>
          ) : null
        }
      />

      {view === "sheet" ? (
        <>
          <DocSheet
            action={savePurchaseSheet}
            emptyText="لا توجد فواتير بهذه الشروط"
            columns={[
              { key: "status", label: "الحالة", type: "badge", width: "5.5rem" },
              { key: "number", label: "الرقم", ltr: true, width: "7.5rem" },
              { key: "supplier", label: "المورد", width: "12rem" },
              { key: "supplierInvoiceNo", label: "رقم فاتورته", editable: true, ltr: true, width: "8rem" },
              { key: "invoiceDate", label: "التاريخ", type: "date", editable: true, width: "8.5rem" },
              { key: "dueDate", label: "الاستحقاق", type: "date", editable: true, width: "8.5rem" },
              { key: "description", label: "البيان", width: "13rem" },
              { key: "currency", label: "العملة", width: "4rem" },
              { key: "subtotal", label: "قبل الضريبة", type: "number", width: "7rem" },
              { key: "vat", label: "الضريبة", type: "number", width: "6rem" },
              { key: "total", label: "الإجمالي", type: "number", width: "7rem" },
              { key: "due", label: "المتبقي", type: "number", width: "6.5rem" },
              { key: "pay", label: "السداد", type: "badge", width: "6rem" },
              { key: "notes", label: "ملاحظات", editable: true, width: "14rem" },
            ]}
            rows={list.map(({ i, supplier, lines, firstLine }): DocSheetRow => {
              const st = state(i);
              return {
                id: i.id,
                href: `/purchases/${i.id}`,
                editable: i.status === "draft" && can(user.perms, "purchase_invoices", "update"),
                cells: {
                  number: i.number,
                  supplier,
                  supplierInvoiceNo: i.supplierInvoiceNo,
                  invoiceDate: i.invoiceDate,
                  dueDate: i.dueDate,
                  description: lines > 1 ? `${firstLine ?? ""} (+${lines - 1})` : firstLine,
                  currency: i.currencyCode,
                  subtotal: i.subtotal,
                  vat: i.vatTotal,
                  total: i.total,
                  due: String(st.due),
                  notes: i.notes,
                },
                badges: {
                  status: { label: PURCHASE_STATUS[i.status].label, tone: PURCHASE_STATUS[i.status].tone },
                  ...(st.pay ? { pay: st.pay } : {}),
                },
              };
            })}
          />
          <Pager page={page} size={PAGE_SIZE} total={summary.n} hrefFor={(p) => listUrl({ page: p > 1 ? String(p) : undefined })} />
        </>
      ) : (
        <>
          {/* الجوال: بطاقة لكل فاتورة بنفس شكل بطاقة الشحنة */}
          <div className="md:hidden">
            <DocCards empty={empty}>
              {list.map(({ i, supplier, lines, firstLine }) => {
                const st = state(i);
                return (
                  <DocCard
                    key={i.id}
                    href={listUrl({ open: String(i.id) })}
                    number={i.number}
                    status={{ label: PURCHASE_STATUS[i.status].label, tone: PURCHASE_STATUS[i.status].tone }}
                    extraBadge={st.pay}
                    date={i.invoiceDate}
                    party={supplier}
                    meta={
                      <>
                        <span className="ltr-nums">{i.supplierInvoiceNo}</span>
                        {firstLine && <span className="truncate">{lines > 1 ? `${firstLine} (+${lines - 1})` : firstLine}</span>}
                        <span className={st.overdue ? "font-semibold text-st-bad-fg" : ""}>
                          الاستحقاق <span className="ltr-nums">{fmtDate(i.dueDate)}</span>
                        </span>
                      </>
                    }
                    amount={fmt(st.total)}
                    currency={i.currencyCode}
                    next={i.status === "draft" ? (canPost ? "رحّلها" : null) : st.due > 0.005 ? `باقي ${fmt(st.due)}` : null}
                    active={i.id === openId}
                  />
                );
              })}
            </DocCards>
            <Pager page={page} size={PAGE_SIZE} total={summary.n} hrefFor={(p) => listUrl({ page: p > 1 ? String(p) : undefined, open: undefined })} />
          </div>
          {openDoc && openState && (
            <MobileSheet closeHref={listUrl({ open: undefined })} label={`معاينة فاتورة المورد ${openDoc.i.number}`} header={header(openDoc, openState)} footer={docActions(openDoc, openState, sheetBtn, sheetPrimary)}>
              {facts(openDoc, openState)}
            </MobileSheet>
          )}

          {/* الكمبيوتر: صف كالبطاقة، وزر الخطوة التالية، ومعاينة جانبية فوق القائمة */}
          <div className="max-md:hidden">
            {canBulk && (
              <ActionForm id={POST_FORM} action={postMany} resetOnSuccess={false}>
                <SelectionGate form={POST_FORM} empty={null}>
                  <BulkBar>
                    <SelectionTotal form={POST_FORM} noun="فاتورة" />
                    <span className="mx-1 h-6 w-px bg-white/15" aria-hidden />
                    <SubmitButton pendingLabel="جارٍ الترحيل…" className="!py-1.5">
                      ترحيل المحدد
                    </SubmitButton>
                  </BulkBar>
                </SelectionGate>
              </ActionForm>
            )}
            <Table head={[canBulk ? <SelectAll key="all" form={POST_FORM} /> : "", "الفاتورة", "المورد والاستحقاق", "المبلغ والسداد", "الحالة", "الخطوة التالية", ""]}>
              {list.length === 0 && <EmptyRow cols={7}>{empty}</EmptyRow>}
              {list.map(({ i, supplier, lines, firstLine }) => {
                const st = state(i);
                const open = listUrl({ open: String(i.id) });
                const late = st.overdue ? Math.round((Date.parse(today) - Date.parse(i.dueDate)) / 86_400_000) : 0;
                return (
                  <ClickRow key={i.id} href={open} className={`transition hover:bg-brand-50/40 ${i.id === openId ? "bg-brand-50/70" : ""}`}>
                    <Td>{canBulk && i.status === "draft" && <RowCheck form={POST_FORM} id={i.id} amount={i.total} />}</Td>
                    <NumDateCell number={i.number} date={i.invoiceDate} href={open} />
                    <Td>
                      <span className="font-medium text-gray-800">{supplier}</span>
                      <Sub className={st.overdue ? "font-semibold !text-st-bad-fg" : "max-w-72 truncate"}>
                        <span className="ltr-nums">{i.supplierInvoiceNo}</span> ·{" "}
                        {i.status === "draft" ? (firstLine ? (lines > 1 ? `${firstLine} (+${lines - 1})` : firstLine) : "—") : st.overdue ? `متأخرة ${late} يوم · استحقت ${fmtDate(i.dueDate)}` : st.due > 0.005 ? `تستحق ${fmtDate(i.dueDate)}` : "مسددة"}
                      </Sub>
                    </Td>
                    <Td className="whitespace-nowrap">
                      <span className="ltr-nums font-display font-semibold text-asphalt-900">{fmt(st.total)}</span> <span className="text-xs text-gray-400">{i.currencyCode}</span>
                      {i.status === "posted" && (
                        <>
                          <PaidBar total={st.total} paid={st.paid} />
                          <Sub>{st.due > 0.005 ? <>باقي <span className="ltr-nums">{fmt(st.due)}</span></> : "سُددت كاملة"}</Sub>
                        </>
                      )}
                    </Td>
                    <StatusCell status={PURCHASE_STATUS[i.status]} sub={st.pay?.label} />
                    <NextStepCell {...rowNext(i, st)} />
                    <EdgeCell tone={st.pay?.tone ?? PURCHASE_STATUS[i.status].tone} />
                  </ClickRow>
                );
              })}
            </Table>
            <Pager page={page} size={PAGE_SIZE} total={summary.n} hrefFor={(p) => listUrl({ page: p > 1 ? String(p) : undefined, open: undefined })} />
          </div>
          {openDoc && openState && (
            <DeskDrawer
              closeHref={listUrl({ open: undefined })}
              label={`معاينة فاتورة المورد ${openDoc.i.number}`}
              header={header(openDoc, openState)}
              footer={docActions(openDoc, openState, drawerBtn, "inline-flex h-10 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white shadow-sm hover:bg-brand-500")}
            >
              {facts(openDoc, openState)}
              <div className="mt-5 overflow-hidden rounded-2xl bg-gray-100/70 p-3 shadow-inner">
                <PurchaseInvoiceDocument doc={openDoc} />
              </div>
            </DeskDrawer>
          )}
        </>
      )}
      {creating && <PurchasePanel closeHref={sp.order ? "/purchase-orders" : "/purchases"} canPost={canPost} fromOrder={Number(sp.order) || null} />}
      {editId && !creating && <PurchasePanel closeHref={listUrl({})} canPost={canPost} editId={editId} />}
    </>
  );
}
