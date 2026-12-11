import Link from "next/link";
import { EdgeCell, NextStepCell, NumDateCell, StatusCell, StatusTabs, Sub } from "@/components/desk-list";
import { ClickRow } from "@/components/click-row";
import { Plate } from "@/components/doc-card";
import { Kpis } from "../hr/ui";
import { PaymentsTabs } from "./tabs";
import { and, desc, eq, gte, ilike, inArray, lte, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import * as s from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { driverOptions, officeEmployeeOptions } from "@/lib/lookups";
import { cashAccounts } from "@/lib/invoices";
import { supplierBalances, supplierOptions } from "@/lib/purchases";
import { todayRiyadh } from "@/lib/dates";
import { PAYMENT_KINDS } from "@/data/purchases";
import { PAYMENT_METHODS, RECEIPT_STATUS } from "@/data/sales";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { SheetEditor } from "@/components/sheet-editor";
import { AddModeBar, ListActions } from "@/components/list-actions";
import { Badge, Card, EmptyRow, PageHeader, Pager, Table, Td } from "@/components/ui";
import { PAGE_SIZE, pageOf } from "@/lib/paging";
import { post, remove, revert, savePaymentSheet, savePayments } from "./actions";
import { PaymentPanel } from "./payment-panel";
import { DocSheet, type DocSheetRow } from "@/components/doc-sheet";
import { DocToolbar } from "@/components/doc-toolbar";
import { DeskDrawer } from "@/components/desk-drawer";
import { periodRange, PERIODS, type Period } from "@/lib/doc-filters";
import { fmt, fmtDate } from "@/lib/format";
import { DocCards } from "@/components/doc-card";
import { DocCardFace, Facts, SheetActions, TapCard } from "@/components/list-card";
import { payFromSheetOptions } from "@/lib/lookups";

type Search = { status?: string; add?: string; new?: string; invoice?: string; edit?: string; open?: string; view?: string; q?: string; period?: string; page?: string; kind?: string };
const chip = "inline-block max-w-full rounded-md bg-[#eef3f1] px-1.5 py-px text-[11.5px] text-gray-700";
const drawerBtn = "inline-flex h-10 items-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 text-sm text-gray-700 shadow-sm hover:bg-gray-50";

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requirePermission("payments", "view");
  const sp = await searchParams;
  const canCreate = can(user.perms, "payments", "create");
  const canUpdate = can(user.perms, "payments", "update");
  const canRevert = can(user.perms, "payments", "revert");
  const canPost = can(user.perms, "payments", "approve");
  const adding = sp.add === "1" && canCreate;
  const creating = sp.new === "1" && canCreate;
  const view = sp.view === "sheet" ? "sheet" : "table";
  const q = sp.q?.trim() || undefined;
  const period: Period = sp.period && sp.period in PERIODS ? (sp.period as Period) : "all";
  const href = (patch: Partial<Search> = {}) => {
    const p = new URLSearchParams(Object.entries({ view: sp.view, q: sp.q, period: sp.period, status: sp.status, page: sp.page, ...patch }).filter((e): e is [string, string] => !!e[1]));
    return p.size ? `/payments?${p}` : "/payments";
  };
  const { page, offset } = pageOf(sp.page);
  const cash = alias(s.accounts, "cash");
  // صاحب العهدة: السائق، أو موظف المكتب الذي صُرفت له
  const custodyHolder = eq(s.employees.id, sql`coalesce(${s.drivers.employeeId}, ${s.payments.employeeId})`);
  const where: SQL[] = [];
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
    where.push(or(ilike(s.payments.number, like), ilike(s.parties.nameAr, like), ilike(s.employees.nameAr, like), ilike(s.payments.reference, like), ilike(s.payments.notes, like), ilike(sql`${s.payments.amount}::text`, like))!);
  }
  const range = periodRange(period, todayRiyadh());
  if (range.from) where.push(gte(s.payments.paymentDate, range.from));
  if (range.to) where.push(lte(s.payments.paymentDate, range.to));
  // عدادات التبويبات ومربعات الملخص لكل الصفحات بنفس البحث والفترة، دون فلتر الحالة
  const whereAll = [...where];
  const status = sp.status === "draft" || sp.status === "posted" ? sp.status : undefined;
  if (status) where.push(eq(s.payments.status, status));
  const editId = canUpdate ? Number(sp.edit) || null : null;
  const editing = editId ? ((await db.select().from(s.payments).where(eq(s.payments.id, editId)))[0] ?? null) : null;
  const [suppliers, drivers, staff, cashes, openInvoices, balances, list] = await Promise.all([
    supplierOptions(db),
    driverOptions(),
    officeEmployeeOptions(),
    cashAccounts(db),
    db
      .select({ id: s.purchaseInvoices.id, number: s.purchaseInvoices.number, no: s.purchaseInvoices.supplierInvoiceNo, supplier: s.parties.nameAr, total: s.purchaseInvoices.total, paid: s.purchaseInvoices.paidAmount })
      .from(s.purchaseInvoices)
      .innerJoin(s.parties, eq(s.parties.id, s.purchaseInvoices.supplierId))
      .where(and(eq(s.purchaseInvoices.status, "posted"), sql`${s.purchaseInvoices.paidAmount} < ${s.purchaseInvoices.total}`))
      .orderBy(s.purchaseInvoices.dueDate),
    supplierBalances(db),
    db
      .select({
        n: sql<number>`count(*) over()`.mapWith(Number),
        sumSar: sql<string>`sum(${s.payments.amount} * ${s.payments.exchangeRate}) over()`,
        p: s.payments,
        // المركبة والسائق من مصدر السند: رحلة العهدة، أو المصروف المستحق، أو مصروف الشحنة، أو جدول القسط
        plate: sql<string | null>`coalesce(
          (select v.plate from waybills w join vehicles v on v.id = w.vehicle_id where w.custody_payment_id = ${s.payments.id} limit 1),
          (select v.plate from expenses e join vehicles v on v.id = e.vehicle_id where e.payment_id = ${s.payments.id} limit 1),
          (select v.plate from waybill_expenses x join waybills w on w.id = x.waybill_id join vehicles v on v.id = w.vehicle_id where x.payment_id = ${s.payments.id} limit 1),
          (select v.plate from installment_payments ip join installments i on i.id = ip.installment_id join installment_plans pl on pl.id = i.plan_id join vehicles v on v.id = pl.vehicle_id where ip.payment_id = ${s.payments.id} limit 1))`,
        tripDriver: sql<string | null>`coalesce(
          (select em.name_ar from waybills w join drivers d on d.id = w.driver_id join employees em on em.id = d.employee_id where w.custody_payment_id = ${s.payments.id} limit 1),
          (select em.name_ar from expenses e join drivers d on d.id = e.driver_id join employees em on em.id = d.employee_id where e.payment_id = ${s.payments.id} limit 1),
          (select em.name_ar from waybill_expenses x join waybills w on w.id = x.waybill_id join drivers d on d.id = w.driver_id join employees em on em.id = d.employee_id where x.payment_id = ${s.payments.id} limit 1))`,
        party: s.parties.nameAr,
        driver: s.employees.nameAr,
        cash: cash.nameAr,
        entry: s.journalEntries.number,
        invoices: sql<string | null>`(select string_agg(i.number, '، ') from payment_allocations a join purchase_invoices i on i.id = a.invoice_id where a.payment_id = ${s.payments.id})`,
      })
      .from(s.payments)
      .innerJoin(cash, eq(cash.id, s.payments.cashAccountId))
      .leftJoin(s.parties, eq(s.parties.id, s.payments.partyId))
      .leftJoin(s.drivers, eq(s.drivers.id, s.payments.driverId))
      .leftJoin(s.employees, custodyHolder)
      .leftJoin(s.journalEntries, eq(s.journalEntries.id, s.payments.journalEntryId))
      .where(where.length ? and(...where) : undefined)
      .orderBy(desc(s.payments.paymentDate), desc(s.payments.id))
      .limit(PAGE_SIZE)
      .offset(offset),
  ]);

  const totals = await db
    .select({
      status: s.payments.status,
      bank: sql<boolean>`${cash.code} like '1102%'`,
      n: sql<number>`count(*)::int`,
      sar: sql<string>`coalesce(sum(${s.payments.amount} * ${s.payments.exchangeRate}), 0)`,
    })
    .from(s.payments)
    .innerJoin(cash, eq(cash.id, s.payments.cashAccountId))
    .leftJoin(s.parties, eq(s.parties.id, s.payments.partyId))
    .leftJoin(s.drivers, eq(s.drivers.id, s.payments.driverId))
    .leftJoin(s.employees, custodyHolder)
    .where(whereAll.length ? and(...whereAll) : undefined)
    .groupBy(s.payments.status, sql`2`);
  const tot = (f: (t: (typeof totals)[number]) => boolean) => totals.filter(f).reduce((a, t) => ({ n: a.n + t.n, sar: a.sar + Number(t.sar) }), { n: 0, sar: 0 });
  const tDraft = tot((t) => t.status === "draft");
  const tPosted = tot((t) => t.status === "posted");
  const tBank = tot((t) => t.bank);
  const tCash = tot((t) => !t.bank);
  type P = (typeof list)[number]["p"];
  /** يُعدَّل السند ما لم يكن سداداً مبكراً لجدول أقساط (يُلغى من صفحة الأقساط)؛ المرحّل يحتاج صلاحية الإرجاع لأن قيده يُعاد. */
  const editable = (p: P) => canUpdate && (p.status !== "posted" || canRevert);
  const singleInvoice = new Map(
    (
      await db
        .select({ paymentId: s.paymentAllocations.paymentId, invoiceId: sql<number>`min(${s.paymentAllocations.invoiceId})`, n: sql<number>`count(*)::int` })
        .from(s.paymentAllocations)
        .where(inArray(s.paymentAllocations.paymentId, list.length ? list.map((x) => x.p.id) : [0]))
        .groupBy(s.paymentAllocations.paymentId)
    )
      .filter((a) => a.n === 1)
      .map((a) => [a.paymentId, a.invoiceId]),
  );
  // فاتورة السند المسددة بالكامل تبقى في قائمة الشيت حتى لا يظهر رقمها الداخلي
  const missingInv = [...new Set(singleInvoice.values())].filter((id) => !openInvoices.some((i) => i.id === id));
  if (missingInv.length)
    openInvoices.push(
      ...(await db
        .select({ id: s.purchaseInvoices.id, number: s.purchaseInvoices.number, no: s.purchaseInvoices.supplierInvoiceNo, supplier: s.parties.nameAr, total: s.purchaseInvoices.total, paid: s.purchaseInvoices.paidAmount })
        .from(s.purchaseInvoices)
        .innerJoin(s.parties, eq(s.parties.id, s.purchaseInvoices.supplierId))
        .where(inArray(s.purchaseInvoices.id, missingInv))),
    );
  const openRow = Number(sp.open) ? list.find((r) => r.p.id === Number(sp.open)) : undefined;
  const sheetCash = await payFromSheetOptions(cashes);
  const rowActions = (p: P) => (
    <>
                {editable(p) && (
                  <Link href={href({ edit: String(p.id), open: undefined })} scroll={false} className="inline-flex items-center rounded-lg border border-brand-600 bg-brand-50 px-3 py-1.5 text-sm font-semibold text-brand-900 hover:bg-brand-100">
                    تعديل
                  </Link>
                )}
                {p.status === "draft" && can(user.perms, "payments", "approve") && (
                  <ActionForm action={post.bind(null, p.id)} resetOnSuccess={false}>
                    <SubmitButton variant="secondary">ترحيل</SubmitButton>
                  </ActionForm>
                )}
                {p.status === "posted" && can(user.perms, "payments", "revert") && (
                  <ActionForm action={revert.bind(null, p.id)} resetOnSuccess={false}>
                    <SubmitButton variant="secondary">إرجاع</SubmitButton>
                  </ActionForm>
                )}
                {p.status === "draft" && can(user.perms, "payments", "delete") && (
                  <ActionForm action={remove.bind(null, p.id)} resetOnSuccess={false}>
                    <SubmitButton variant="secondary">حذف</SubmitButton>
                  </ActionForm>
                )}
    </>
  );
  const next = (p: (typeof list)[number]["p"]) => (p.status === "draft" ? "رحّله" : null);

  return (
    <>
      <PageHeader title="سندات الصرف" description="سداد الموردين والورش والناقلين والمحطات، وصرف العهد للسائقين، من الصندوق أو البنك.">
        {!adding && <ListActions newHref={canCreate && href({ new: "1" })} newLabel="سند صرف" addHref={canCreate && "/payments?add=1"} addLabel="إدخال سندات صرف جماعي (شيت)" />}
      </PageHeader>
      {!adding && <PaymentsTabs active="payments" />}
      {adding && <AddModeBar backHref="/payments" backLabel="سندات الصرف" title="إدخال سندات صرف" />}
      <div className="mb-6 grid gap-6 xl:grid-cols-3">
        {adding && (
          <Card className="xl:col-span-3">
            {cashes.length === 0 ? (
              <p className="text-sm text-gray-500">أضف حساب صندوق أو بنك تفصيلياً تحت 1101 أو 1102 أولاً.</p>
            ) : (
              <>
                <SheetEditor
                  templateName="سندات الصرف"
                  action={savePayments}
                  initialRows={3}
                  columns={[
                    { key: "date", label: "التاريخ", type: "date", placeholder: todayRiyadh() },
                    { key: "partyId", label: "المورد / الناقل", type: "select", options: suppliers, width: "11rem", create: "supplier" },
                    { key: "driverId", label: "أو عهدة سائق", type: "select", options: drivers, width: "9rem" },
                    { key: "employeeId", label: "أو عهدة موظف", type: "select", options: staff, width: "9rem" },
                    { key: "amount", label: "المبلغ", type: "number", required: true, width: "7rem" },
                    { key: "currency", label: "العملة", type: "select", options: [{ value: "SAR", label: "SAR" }, { value: "KWD", label: "KWD" }], width: "5rem", placeholder: "SAR" },
                    { key: "rate", label: "سعر الصرف", type: "number", width: "6rem", placeholder: "تلقائي" },
                    { key: "method", label: "الطريقة", type: "select", required: true, options: Object.entries(PAYMENT_METHODS).map(([value, label]) => ({ value, label })), width: "6rem" },
                    { key: "cashAccountId", label: "من الصندوق / البنك", type: "select", required: true, options: sheetCash, width: "13rem", create: "account" },
                    { key: "invoiceId", label: "على الفاتورة", type: "select", options: openInvoices.map((i) => ({ value: String(i.id), label: `${i.number} · ${i.supplier} · متبقي ${fmt(Number(i.total) - Number(i.paid))}` })), width: "13rem" },
                    { key: "reference", label: "المرجع / الشيك", ltr: true, width: "8rem" },
                    { key: "notes", label: "ملاحظات", width: "9rem" },
                  ]}
                />
                <p className="mt-2 text-xs text-gray-500">
                  {can(user.perms, "payments", "approve") ? "تُرحَّل السندات فور الحفظ." : "تُحفظ مسودة حتى يرحّلها المحاسب."} السداد يُخصص على الفاتورة المختارة أو على الأقدم استحقاقاً، والباقي يسدد أرصدة الجهة من الشحنات.
                </p>
              </>
            )}
          </Card>
        )}
        {!adding && (
        <Card title="المستحق للجهات الدائنة" className="xl:col-span-3">
          {balances.length === 0 ? (
            <p className="text-sm text-gray-500">لا أرصدة مستحقة.</p>
          ) : (
            <ul className="grid gap-x-8 text-sm sm:grid-cols-2 xl:grid-cols-4">
              {balances.map((b) => (
                <li key={b.id} className="flex items-center justify-between border-b border-gray-100 py-2">
                  <span>{b.name}</span>
                  <span className={`ltr-nums font-semibold ${b.balance < 0 ? "text-emerald-700" : "text-brand-900"}`}>{fmt(b.balance)}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-gray-500">من القيود المرحّلة: فواتير الموردين، وتكاليف الناقلين والديزل الآجل من الشحنات، ومخصوماً منها السداد. السالب دفعة مقدمة.</p>
        </Card>
        )}
      </div>

      {!adding && (
        <Kpis
          items={[
            { label: "مسودة تنتظر الترحيل", value: fmt(tDraft.sar), hint: `${tDraft.n} سند`, strong: tDraft.n > 0, href: href({ status: "draft", page: undefined, open: undefined }) },
            { label: "مرحّل", value: fmt(tPosted.sar), hint: `${tPosted.n} سند`, href: href({ status: "posted", page: undefined, open: undefined }) },
            { label: "من البنك", value: fmt(tBank.sar), hint: "تحويل وشيكات" },
            { label: "من الصندوق والعهد", value: fmt(tCash.sar), hint: "نقداً" },
          ]}
        />
      )}
      {!adding && (
        <StatusTabs
          label="حالة السند"
          tabs={[
            { key: "", label: "الكل", count: tDraft.n + tPosted.n, href: href({ status: undefined, page: undefined, open: undefined }), active: !status },
            { key: "draft", label: RECEIPT_STATUS.draft.label, count: tDraft.n, attn: true, href: href({ status: "draft", page: undefined, open: undefined }), active: status === "draft" },
            { key: "posted", label: RECEIPT_STATUS.posted.label, count: tPosted.n, href: href({ status: "posted", page: undefined, open: undefined }), active: status === "posted" },
          ]}
          summary={<>الإجمالي <span className="ltr-nums font-semibold text-asphalt-900">{fmt(tDraft.sar + tPosted.sar)}</span> SAR</>}
        />
      )}
      {!adding && (
        <DocToolbar
          base="/payments"
          params={{ view: sp.view, q: sp.q, period: sp.period, status: sp.status }}
          statuses={{}}
          exportName="سندات الصرف"
          count={list[0]?.n ?? 0}
          noun="سند"
          pay={false}
          sorts={{ date_desc: "الأحدث أولاً" }}
          exportable={view !== "sheet"}
          placeholder="ابحث بالرقم أو الجهة أو السائق أو المرجع أو المبلغ"
        />
      )}
      {!adding && view === "sheet" && (
        <DocSheet
          action={savePaymentSheet}
          emptyText={q || period !== "all" ? "لا توجد سندات بهذه الشروط" : "لا توجد سندات صرف بعد"}
          openLabel="فتح نافذة السند"
          addRows={canCreate ? { label: "سند صرف جديد", defaults: { date: todayRiyadh(), method: "transfer", currency: "SAR", cashAccountId: String((cashes.find((a) => a.code.startsWith("1101")) ?? cashes[0])?.id ?? "") } } : undefined}
          columns={[
            { key: "status", label: "الحالة", type: "badge", width: "6rem" },
            { key: "number", label: "الرقم", ltr: true, width: "8rem" },
            { key: "kind", label: "النوع", width: "8rem" },
            { key: "date", label: "التاريخ", type: "date", editable: true, width: "8.5rem" },
            { key: "partyId", label: "المورد / الناقل", type: "select", editable: true, options: suppliers, create: "supplier", width: "11rem" },
            { key: "driverId", label: "أو عهدة سائق", type: "select", editable: true, options: drivers, width: "9rem" },
            { key: "employeeId", label: "أو عهدة موظف", type: "select", editable: true, options: staff, width: "9rem" },
            { key: "amount", label: "المبلغ", type: "number", editable: true, width: "7rem" },
            { key: "currency", label: "العملة", type: "select", editable: true, options: [{ value: "SAR", label: "SAR" }, { value: "KWD", label: "KWD" }], width: "5rem" },
            { key: "method", label: "الطريقة", type: "select", editable: true, options: Object.entries(PAYMENT_METHODS).map(([value, label]) => ({ value, label })), width: "6rem" },
            { key: "cashAccountId", label: "يُسدد من", type: "select", editable: true, options: sheetCash, create: "account", width: "13rem" },
            { key: "invoiceId", label: "على الفاتورة", type: "select", editable: true, options: openInvoices.map((i) => ({ value: String(i.id), label: `${i.number} · ${i.supplier} · متبقي ${fmt(Number(i.total) - Number(i.paid))}` })), width: "13rem" },
            { key: "reference", label: "المرجع / الشيك", ltr: true, editable: true, width: "8rem" },
            { key: "notes", label: "ملاحظات", editable: true, width: "10rem" },
          ]}
          rows={list.map(({ p, invoices }): DocSheetRow => ({
            id: p.id,
            href: href({ edit: String(p.id) }),
            editable: editable(p),
            cells: {
              number: p.number,
              kind: PAYMENT_KINDS[p.kind],
              date: p.paymentDate,
              partyId: p.kind === "supplier" && p.partyId ? String(p.partyId) : "",
              driverId: p.driverId ? String(p.driverId) : "",
              employeeId: p.employeeId ? String(p.employeeId) : "",
              amount: p.amount,
              currency: p.currencyCode,
              method: p.method,
              cashAccountId: String(p.cashAccountId),
              invoiceId: singleInvoice.has(p.id) ? String(singleInvoice.get(p.id)) : "",
              reference: p.reference,
              notes: p.notes ?? (invoices && !singleInvoice.has(p.id) ? `على ${invoices}` : null),
            },
            badges: { status: { label: RECEIPT_STATUS[p.status].label, tone: RECEIPT_STATUS[p.status].tone } },
          }))}
        />
      )}
      {!adding && view === "table" && (
      <DocCards empty="لا توجد سندات صرف بعد">
        {list.map(({ p, party, driver, cash: box, entry, invoices, plate }) => {
          const st = RECEIPT_STATUS[p.status];
          const face = (
            <DocCardFace
              number={p.number}
              status={st}
              date={fmtDate(p.paymentDate)}
              party={party ?? driver ?? "—"}
              meta={
                <>
                  <span>{PAYMENT_KINDS[p.kind]}</span>
                  {plate && <Plate>{plate}</Plate>}
                  {box && <span>من: {box}</span>}
                </>
              }
              amount={fmt(p.amount)}
              currency={p.currencyCode}
              next={next(p)}
            />
          );
          return (
            <TapCard
              key={p.id}
              tone={st.tone}
              label={`سند الصرف ${p.number}`}
              face={face}
              header={<DocCardFace number={p.number} status={st} party={party ?? driver ?? "—"} />}
              details={
                <Facts
                  items={[
                    ["التاريخ", fmtDate(p.paymentDate)],
                    ["المبلغ", <span key="a" className="ltr-nums font-semibold">{fmt(p.amount)} {p.currencyCode}</span>],
                    ["النوع", PAYMENT_KINDS[p.kind]],
                    ["الطريقة", PAYMENT_METHODS[p.method]],
                    ["من", box ?? "—"],
                    ["المخصص على", invoices || (p.kind === "supplier" ? "رصيد الجهة" : "—")],
                    ...(entry ? ([["القيد", <span key="e" className="ltr-nums">{entry}</span>]] as [string, React.ReactNode][]) : []),
                  ]}
                />
              }
              footer={<SheetActions>{rowActions(p)}</SheetActions>}
            />
          );
        })}
      </DocCards>
      )}
      {!adding && view === "table" && (
      <div className="max-md:hidden">
      <Table stack={false} head={["الرقم / التاريخ", "إلى / البيان", "المركبة / السائق", "يُصرف من", "المخصص على", "المبلغ", "الحالة", "الخطوة التالية", ""]}>
        {list.length === 0 && <EmptyRow cols={9}>لا توجد سندات صرف بعد</EmptyRow>}
        {list.map(({ p, party, driver, cash: box, entry, invoices, plate, tripDriver }) => {
          const st = RECEIPT_STATUS[p.status];
          const open = href({ open: String(p.id) });
          const memo = p.notes ?? p.reference;
          const who = driver ?? tripDriver;
          return (
            <ClickRow key={p.id} href={open} className={p.id === openRow?.p.id ? "bg-brand-50/70" : ""}>
              <NumDateCell number={p.number} date={p.paymentDate} href={open} />
              <Td className="max-w-72">
                <span className="block truncate font-medium text-gray-800 print:overflow-visible print:whitespace-normal">{party ?? driver ?? "—"}</span>
                <Sub className="flex min-w-0 items-center gap-1.5">
                  <span className={chip}>{PAYMENT_KINDS[p.kind]}</span>
                  {memo && <span className="truncate print:overflow-visible print:whitespace-normal">{memo}</span>}
                </Sub>
              </Td>
              <Td className="whitespace-nowrap">
                {plate ? <Plate>{plate}</Plate> : <span className="text-gray-400">—</span>}
                {who && <Sub className="max-w-36 truncate print:max-w-none print:overflow-visible print:whitespace-normal">{who}</Sub>}
              </Td>
              <Td className="max-w-48 whitespace-nowrap">
                <span className="block truncate print:overflow-visible print:whitespace-normal">{box}</span>
                <Sub>{PAYMENT_METHODS[p.method]}</Sub>
              </Td>
              <Td className="max-w-44">
                {invoices ? (
                  <span className={`${chip} ltr-nums block truncate print:overflow-visible print:whitespace-normal`}>{invoices}</span>
                ) : p.kind === "supplier" ? (
                  <span className={chip}>رصيد المورد</span>
                ) : (
                  <span className={chip}>{p.kind === "custody" ? (p.driverId ? "عهدة السائق" : "عهدة موظف") : p.kind === "installment" ? "قسط" : "مصروف مستحق"}</span>
                )}
              </Td>
              <Td className="whitespace-nowrap">
                <span className="ltr-nums font-display font-semibold text-asphalt-900">{fmt(p.amount)}</span> <span className="text-xs text-gray-400">{p.currencyCode}</span>
              </Td>
              <StatusCell status={st} sub={entry ? <span className="ltr-nums">قيد {entry}</span> : "لم يُقيد بعد"} />
              <NextStepCell
                item={p.status === "draft" && canPost ? { label: "رحّله", action: post.bind(null, p.id) } : null}
                go
                note={p.status === "posted" ? "اكتمل" : "ينتظر الترحيل"}
              />
              <EdgeCell tone={st.tone} />
            </ClickRow>
          );
        })}
        {list.length > 0 && (
          <tr className="bg-[#f7faf9] font-semibold">
            <Td>الإجمالي</Td>
            <Td className="text-xs font-normal text-gray-500">{list[0].n} سند في كل الصفحات</Td>
            <Td />
            <Td />
            <Td />
            <Td className="whitespace-nowrap">
              <span className="ltr-nums font-display text-asphalt-900">{fmt(list[0].sumSar)}</span> <span className="text-xs font-normal text-gray-400">SAR</span>
            </Td>
            <Td />
            <Td />
            <Td />
          </tr>
        )}
      </Table>
      </div>
      )}
      {!adding && <Pager page={page} size={PAGE_SIZE} total={list[0]?.n ?? 0} hrefFor={(p) => href({ page: p > 1 ? String(p) : undefined, open: undefined })} />}
      {openRow && !editing && (
        <DeskDrawer
          closeHref={href({ open: undefined })}
          label={`معاينة سند الصرف ${openRow.p.number}`}
          header={
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-display text-lg font-semibold text-brand-900">
                سند صرف <span className="ltr-nums">{openRow.p.number}</span>
              </span>
              <Badge tone={RECEIPT_STATUS[openRow.p.status].tone}>{RECEIPT_STATUS[openRow.p.status].label}</Badge>
            </div>
          }
          footer={
            <>
              {editable(openRow.p) && (
                <Link href={href({ edit: String(openRow.p.id), open: undefined })} scroll={false} className={`${drawerBtn} !border-brand-600 !bg-brand-500 font-semibold !text-white`}>
                  تعديل
                </Link>
              )}
              <span className="flex flex-wrap gap-2">{rowActions(openRow.p)}</span>
            </>
          }
        >
          <Facts
            items={[
              ["التاريخ", fmtDate(openRow.p.paymentDate)],
              ["النوع", PAYMENT_KINDS[openRow.p.kind]],
              ["إلى", openRow.party ?? openRow.driver ?? "—"],
              ["المركبة / السائق", openRow.plate || openRow.tripDriver ? <span key="v" className="inline-flex items-center gap-2">{openRow.plate && <Plate>{openRow.plate}</Plate>}{openRow.driver ?? openRow.tripDriver}</span> : "—"],
              ["المبلغ", <span key="a" className="ltr-nums font-semibold">{fmt(openRow.p.amount)} {openRow.p.currencyCode}</span>],
              ["الطريقة", PAYMENT_METHODS[openRow.p.method]],
              ["من", openRow.cash ?? "—"],
              ["المخصص على", openRow.invoices || (openRow.p.kind === "supplier" ? "رصيد الجهة" : "—")],
              ["المرجع", openRow.p.reference ?? "—"],
              ["ملاحظات", openRow.p.notes ?? "—"],
              ...(openRow.entry ? ([["القيد", <span key="e" className="ltr-nums">{openRow.entry}</span>]] as [string, React.ReactNode][]) : []),
            ]}
          />
        </DeskDrawer>
      )}
      {(creating || editing) && <PaymentPanel closeHref={href({ new: undefined, edit: undefined })} canPost={canPost} canCustody={can(user.perms, "custody", "create")} payment={editing} forInvoice={Number(sp.invoice) || null} startKind={sp.kind === "custody" ? "custody" : undefined} />}
    </>
  );
}
