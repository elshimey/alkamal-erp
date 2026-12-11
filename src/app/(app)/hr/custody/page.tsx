import Link from "next/link";
import { db } from "@/db";
import { statusCounts } from "@/lib/status-counts";
import * as s from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { employeeOptions } from "@/lib/lookups";
import { cashAccounts } from "@/lib/invoices";
import { custodyDoc, custodyExpenseAccounts, listCustody, type CustodyFilter } from "@/lib/hr";
import { getCompany, getInvoiceTemplate } from "@/lib/company";
import { todayRiyadh } from "@/lib/dates";
import { listHref, parseDocFilter, type DocListParams } from "@/lib/doc-filters";
import { CUSTODY_KIND, CUSTODY_STATUS } from "@/data/hr";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { SheetEditor } from "@/components/sheet-editor";
import { DocSheet, type DocSheetRow } from "@/components/doc-sheet";
import { Badge, EmptyRow, Field, Input, PageHeader, Select, Table, Td } from "@/components/ui";
import { RowCheck, SelectAll, SelectionTotal } from "@/components/row-selection";
import { BulkPdfButton } from "@/components/bulk-pdf";
import { DocToolbar } from "@/components/doc-toolbar";
import { Icon } from "@/components/icons";
import { CustodyDocument } from "@/components/custody-document";
import { bulkCustody, closeCustodyAction, custodyStep, deliverCustodyAction, saveCustodyRows, saveCustodySheet } from "../actions";
import { EntryPanel, fmt, HrTabs, Kpis, YES_NO } from "../ui";
import { custodyAccountBalances } from "@/lib/purchases";
import { CustodyBalances } from "./custody-balances";
import { CustodyPanel, HrAddBar } from "../panels";
import { EdgeCell, CountedStatusTabs } from "@/components/desk-list";
import { AccountField } from "@/components/account-field";
import { payFromTree, toAccountOptions } from "@/lib/lookups";
import { fmtDate } from "@/lib/format";
import { DocCards, sheetBtn, sheetPrimary } from "@/components/doc-card";
import { DocCardFace, Facts, TapCard } from "@/components/list-card";

const BASE = "/hr/custody";
const BULK_FORM = "bulk-custody";
// خطوة للخلف: المغلقة ← مسلّمة ← معتمدة ← مسودة (الافتتاحية لا ترجع عن التسليم)
const stepBack = (c: { status: string; isOpening: boolean }) => ["settled", "returned", "approved"].includes(c.status) || (c.status === "delivered" && !c.isOpening);
const STATUSES = Object.fromEntries(Object.entries(CUSTODY_STATUS).map(([k, v]) => [k, v.label]));

export default async function CustodyPage({ searchParams }: { searchParams: Promise<DocListParams & { kind?: string; employee?: string; new?: string; view?: string; add?: string }> }) {
  const user = await requirePermission("custody", "view");
  const sp = await searchParams;
  const today = todayRiyadh();
  const df = parseDocFilter(sp, Object.keys(STATUSES), today);
  // تبويبات الحالة بعددها مثل شاشة الموظفين (طلب أحمد 2026-12-04)
  const counts = await statusCounts(db, s.custodyDocs, s.custodyDocs.status);
  const filter: CustodyFilter = {
    q: df.q,
    from: df.from,
    to: df.to,
    status: df.status,
    kind: sp.kind === "cash" || sp.kind === "in_kind" ? sp.kind : undefined,
    employeeId: Number(sp.employee) || undefined,
  };
  const openId = Number(sp.open) || null;
  const [employees, cashes, expenses, list, all, openDoc, company, template, balances] = await Promise.all([
    employeeOptions(),
    cashAccounts(db),
    custodyExpenseAccounts(db),
    listCustody(db, filter),
    listCustody(db, {}, 5000),
    openId ? custodyDoc(db, openId) : Promise.resolve(null),
    getCompany(db),
    getInvoiceTemplate(db),
    custodyAccountBalances(db),
  ]);
  const [cashOpts, expenseOpts, tree] = await Promise.all([toAccountOptions(cashes), toAccountOptions(expenses), payFromTree()]);
  const canCreate = can(user.perms, "custody", "create");
  const canApprove = can(user.perms, "custody", "approve");
  const canRevert = can(user.perms, "custody", "revert");
  const canCancel = can(user.perms, "custody", "delete");
  const open = all.filter((x) => x.c.status === "delivered");
  const cashOpen = open.filter((x) => x.c.kind === "cash").reduce((t, x) => t + Number(x.c.amount) - Number(x.c.returnedAmount), 0);
  const kindOpen = open.filter((x) => x.c.kind === "in_kind").reduce((t, x) => t + Number(x.c.amount), 0);
  const waiting = all.filter((x) => x.c.status === "draft" || x.c.status === "approved").length;
  const canEdit = can(user.perms, "custody", "update");
  const view = sp.view === "sheet" && canEdit ? "sheet" : "table";
  const keep = (["q", "period", "status", "kind", "employee"] as const).map((k) => (sp[k] ? `&${k}=${encodeURIComponent(sp[k]!)}` : "")).join("");
  // إجمالي القائمة المعروضة دون الملغاة: النقدية والعينية كلٌّ وحده لأن العينية قيمة تقديرية بلا قيد
  const live = list.filter((x) => x.c.status !== "cancelled");
  const kindTotal = (k: "cash" | "in_kind") => live.filter((x) => x.c.kind === k).reduce((t, x) => t + Number(x.c.amount), 0);
  const kindOptions = Object.entries(CUSTODY_KIND).map(([value, label]) => ({ value, label }));
  const selectable = canApprove ? list.filter((x) => x.c.status === "draft" || x.c.status === "approved") : [];

  return (
    <>
      <PageHeader
        title="الموارد البشرية"
        description="العهدة النقدية تُقيد عند التسليم (مدين عهدة الموظف، دائن الصندوق) وتُغلق بإعادة المتبقي أو تسويته بمستندات. العينية (جوال، عدة، بطاقة وقود) سجل رقابي بقيمتها دون قيد. لا تُنهى خدمة موظف عليه عهدة مفتوحة."
      >
        <HrAddBar base={BASE} label="عهدة" view={view} canCreate={canCreate} canEdit={canEdit} keep={keep} />
      </PageHeader>
      {sp.new === "1" && canCreate && <CustodyPanel closeHref={BASE} />}
      <HrTabs active="custody" />
      <Kpis
        items={[
          { label: "عهد مفتوحة لدى الموظفين", value: open.length, hint: "مسلّمة ولم تُسوَّ" },
          { label: "نقدية مفتوحة", value: fmt(cashOpen), hint: "رصيدها في حسابات 1105", strong: true },
          { label: "عينية مفتوحة (قيمة تقديرية)", value: fmt(kindOpen) },
          { label: "بانتظار الاعتماد أو التسليم", value: waiting, href: listHref(BASE, {}, { status: "draft" }) },
        ]}
      />
      <CustodyBalances rows={balances} />

      {sp.add === "1" && canCreate && (
        <EntryPanel open icon="handover" title="إدخال جماعي: عُهد" hint="اكتب أو الصق من Excel أو ارفع ملفاً؛ «افتتاحية» للعهد القائمة قبل البرنامج">
          <SheetEditor
            templateName="العهد"
            action={saveCustodyRows}
            initialRows={3}
            columns={[
              { key: "kind", label: "النوع", type: "select", required: true, width: "6rem", options: kindOptions },
              { key: "employeeId", label: "الموظف", type: "select", required: true, options: employees, width: "11rem" },
              { key: "docDate", label: "التاريخ", type: "date", placeholder: today },
              { key: "description", label: "الوصف", required: true, width: "14rem", placeholder: "جوال، عدة، مبلغ مصاريف طريق…" },
              { key: "quantity", label: "الكمية", type: "number", width: "5rem", placeholder: "1" },
              { key: "amount", label: "المبلغ / القيمة", type: "number", width: "7rem" },
              { key: "serialNo", label: "الرقم التسلسلي", ltr: true, width: "8rem" },
              { key: "isOpening", label: "افتتاحية", type: "select", options: YES_NO, width: "5rem", placeholder: "لا" },
              { key: "notes", label: "ملاحظات", width: "9rem" },
            ]}
          />
        </EntryPanel>
      )}

      <CountedStatusTabs label="حالة العهد" statuses={STATUSES} counts={counts} active={df.status} attn={["draft", "approved"]} hrefFor={(k) => listHref(BASE, sp, { status: k, page: undefined, open: undefined })} />
      <DocToolbar base={BASE} params={sp} statuses={{}} allStatuses="كل الحالات" pay={false} views={false} sorts={{}} noun="عهدة" exportName="العهد" count={list.length} placeholder="ابحث بالرقم أو الموظف أو الوصف أو الرقم التسلسلي" />
      <form className="mb-4 flex flex-wrap items-center gap-2 text-sm print:hidden">
        {(["q", "period", "status"] as const).map((k) => sp[k] && <input key={k} type="hidden" name={k} value={sp[k]} />)}
        <Select name="kind" defaultValue={filter.kind ?? ""} className="w-32">
          <option value="">كل الأنواع</option>
          <option value="cash">نقدية</option>
          <option value="in_kind">عينية</option>
        </Select>
        <Select name="employee" defaultValue={filter.employeeId ?? ""} className="w-44">
          <option value="">كل الموظفين</option>
          {employees.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
        <button className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm hover:bg-gray-50">تصفية</button>
        <span className="ms-auto">
          <BulkPdfButton kind="custody" ids={list.map((x) => x.c.id)} />
        </span>
      </form>

      {openDoc && (
        <section className="animate-flyout mb-6 rounded-2xl bg-gray-100/70 shadow-inner">
          <div className="flex flex-wrap items-center gap-3 rounded-t-2xl border-b border-gray-200 bg-white px-5 py-3">
            <Link href={listHref(BASE, sp, { open: undefined })} scroll={false} aria-label="إغلاق المعاينة" className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100">
              <Icon name="close" className="size-4" />
            </Link>
            <span className="ltr-nums font-display text-lg font-semibold text-brand-900">{openDoc.c.number}</span>
            <Badge tone={CUSTODY_STATUS[openDoc.c.status].tone}>{CUSTODY_STATUS[openDoc.c.status].label}</Badge>
            <div className="ms-auto flex flex-wrap items-center gap-2">
              <Link href={`/print/custody?ids=${openDoc.c.id}`} target="_blank" className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 shadow-sm hover:bg-gray-50">
                طباعة الإقرار
              </Link>
              {openDoc.c.status === "draft" && canApprove && (
                <ActionForm action={custodyStep.bind(null, openDoc.c.id, "approve")} resetOnSuccess={false}>
                  <SubmitButton>اعتماد</SubmitButton>
                </ActionForm>
              )}
              {openDoc.c.status === "approved" && canApprove && (
                <ActionForm action={deliverCustodyAction.bind(null, openDoc.c.id)} resetOnSuccess={false} className="flex items-center gap-2">
                  <Input type="date" name="date" defaultValue={openDoc.c.docDate} className="w-40" />
                  {openDoc.c.kind === "cash" && (
                    <AccountField name="cashAccountId" required options={cashOpts} moreOptions={tree} placeholder="صُرفت من" className="w-56" />
                  )}
                  <SubmitButton>تسليم للموظف</SubmitButton>
                </ActionForm>
              )}
              {canRevert && stepBack(openDoc.c) && (
                <ActionForm action={custodyStep.bind(null, openDoc.c.id, "revert")} resetOnSuccess={false}>
                  <SubmitButton variant="secondary">إرجاع خطوة</SubmitButton>
                </ActionForm>
              )}
              {(["draft", "approved"].includes(openDoc.c.status) || (openDoc.c.isOpening && openDoc.c.status === "delivered")) && canCancel && (
                <ActionForm action={custodyStep.bind(null, openDoc.c.id, "cancel")} resetOnSuccess={false}>
                  <SubmitButton variant="secondary">إلغاء</SubmitButton>
                </ActionForm>
              )}
            </div>
          </div>
          {openDoc.c.status === "delivered" && canApprove && (
            <ActionForm action={closeCustodyAction.bind(null, openDoc.c.id)} resetOnSuccess={false} className="flex flex-wrap items-end gap-3 border-b border-gray-200 bg-white px-5 py-3">
              <Field label="الإغلاق">
                <Select name="outcome" defaultValue="returned" className="w-40">
                  <option value="returned">{openDoc.c.kind === "cash" ? "إرجاع المبلغ كاملاً" : "استلام العهدة"}</option>
                  <option value="settled">{openDoc.c.kind === "cash" ? "تسوية بمستندات" : "تسوية (تالف أو مستهلك)"}</option>
                </Select>
              </Field>
              <Field label="التاريخ">
                <Input type="date" name="date" defaultValue={today} className="w-40" />
              </Field>
              {openDoc.c.kind === "cash" && (
                <>
                  <Field label="المُعاد للصندوق">
                    <Input type="number" step="0.01" min={0} name="returnedAmount" placeholder={fmt(openDoc.c.amount)} className="w-32" />
                  </Field>
                  <Field label="إلى">
                    <AccountField name="cashAccountId" options={cashOpts} moreOptions={tree} placeholder="—" className="w-56" />
                  </Field>
                  <Field label="مصروف بمستندات">
                    <Input type="number" step="0.01" min={0} name="spentAmount" className="w-32" />
                  </Field>
                  <Field label="على حساب">
                    <AccountField name="expenseAccountId" options={expenseOpts} placeholder="—" className="w-56" />
                  </Field>
                </>
              )}
              <Field label="ملاحظة">
                <Input name="notes" className="w-48" />
              </Field>
              <SubmitButton>إغلاق العهدة</SubmitButton>
              {openDoc.c.kind === "cash" && <p className="w-full text-xs text-gray-500">مصاريف السائق المعتمدة من التطبيق نزلت من عهدته مسبقاً، فلا تُدخلها هنا. أدخل فقط ما لم يُسجل بعد.</p>}
            </ActionForm>
          )}
          <div className="p-4 sm:p-6">
            <div className="mx-auto max-w-3xl">
              <CustodyDocument company={company} doc={openDoc} template={template} compact />
            </div>
          </div>
        </section>
      )}

      {view === "sheet" ? (
        <DocSheet
          action={saveCustodySheet}
          emptyText={filter.q || filter.status || filter.kind || filter.employeeId ? "لا توجد عهد بهذه الشروط" : "لا توجد عهد بعد"}
          openLabel="معاينة العهدة"
          addRows={canCreate ? { label: "عهدة جديدة", defaults: { kind: "cash", docDate: today, quantity: "1" } } : undefined}
          columns={[
            { key: "status", label: "الحالة", type: "badge", width: "9rem" },
            { key: "number", label: "الرقم", ltr: true, width: "8rem" },
            { key: "kind", label: "النوع", type: "select", editable: true, options: kindOptions, width: "6rem" },
            { key: "employeeId", label: "الموظف", type: "select", editable: true, options: employees, width: "11rem" },
            { key: "docDate", label: "التاريخ", type: "date", editable: true, width: "8.5rem" },
            { key: "description", label: "الوصف", editable: true, width: "14rem" },
            { key: "quantity", label: "الكمية", type: "number", editable: true, width: "5rem" },
            { key: "amount", label: "المبلغ / القيمة", type: "number", editable: true, width: "7rem" },
            { key: "serialNo", label: "الرقم التسلسلي", ltr: true, editable: true, width: "8rem" },
            { key: "notes", label: "ملاحظات", editable: true, width: "9rem" },
          ]}
          rows={list.map(({ c }): DocSheetRow => ({
            id: c.id,
            href: listHref(BASE, sp, { open: String(c.id), view: undefined }),
            editable: c.status === "draft" && !c.isOpening,
            cells: { number: c.number, kind: c.kind, employeeId: String(c.employeeId), docDate: c.docDate, description: c.description, quantity: c.quantity, amount: c.amount, serialNo: c.serialNo ?? "", notes: c.notes ?? "" },
            badges: { status: { label: CUSTODY_STATUS[c.status].label, tone: CUSTODY_STATUS[c.status].tone } },
          }))}
        />
      ) : (
        <>
      {selectable.length > 0 && (
        <ActionForm id={BULK_FORM} action={bulkCustody} className="mb-3 flex flex-wrap items-end gap-3 rounded-2xl bg-white px-4 py-2.5 shadow-sm">
          <SelectionTotal form={BULK_FORM} noun="عهدة" />
          <Field label="الإجراء">
            <Select name="op" defaultValue="approve" className="w-44">
              <option value="approve">اعتماد المسودات</option>
              <option value="deliver">تسليم المعتمدة</option>
            </Select>
          </Field>
          <Field label="تاريخ التسليم">
            <Input type="date" name="date" defaultValue={today} className="w-40" />
          </Field>
          <Field label="للنقدية: من">
            <AccountField name="cashAccountId" options={cashOpts} moreOptions={tree} placeholder="—" className="w-56" />
          </Field>
          <SubmitButton variant="secondary">تنفيذ على المحدد</SubmitButton>
        </ActionForm>
      )}

      <DocCards empty={filter.q || filter.status || filter.kind || filter.employeeId ? "لا توجد عهد بهذه الشروط" : "لا توجد عهد بعد"}>
        {list.map(({ c, employee, isDriver }) => {
          const st = CUSTODY_STATUS[c.status];
          const href = listHref(BASE, sp, { open: String(c.id) });
          const next = !canApprove ? null : c.status === "draft" ? "اعتمدها" : c.status === "approved" ? "سلّمها" : c.status === "delivered" ? "أغلقها عند الإرجاع" : null;
          return (
            <TapCard
              key={c.id}
              tone={st.tone}
              label={`العهدة ${c.number}`}
              face={
                <DocCardFace
                  number={
                    canApprove && (c.status === "draft" || c.status === "approved") ? (
                      <span className="inline-flex items-center gap-2">
                        <RowCheck form={BULK_FORM} id={c.id} amount={c.amount} />
                        {c.number}
                      </span>
                    ) : (
                      c.number
                    )
                  }
                  status={st}
                  date={fmtDate(c.docDate)}
                  party={employee}
                  meta={
                    <>
                      <span>{CUSTODY_KIND[c.kind]}</span>
                      <span className="truncate">{c.description}</span>
                      {c.isOpening && <span>افتتاحية</span>}
                    </>
                  }
                  amount={Number(c.amount) ? fmt(c.amount) : null}
                  next={next}
                />
              }
              header={<DocCardFace number={c.number} status={st} party={employee} />}
              details={
                <Facts
                  items={[
                    ["التاريخ", fmtDate(c.docDate)],
                    ["الموظف", `${employee} (${isDriver ? "سائق" : "إداري"})`],
                    ["النوع", CUSTODY_KIND[c.kind]],
                    ["المبلغ / القيمة", <span key="a" className="ltr-nums font-semibold">{Number(c.amount) ? fmt(c.amount) : "—"}</span>],
                    ["الوصف", c.description],
                    ["الكمية", <span key="q" className="ltr-nums">{Number(c.quantity)}</span>],
                    ...(c.serialNo ? ([["الرقم التسلسلي", <span key="s" className="ltr-nums">{c.serialNo}</span>]] as [string, React.ReactNode][]) : []),
                    ...(c.closeDate ? ([["تاريخ الإغلاق", fmtDate(c.closeDate)]] as [string, React.ReactNode][]) : []),
                  ]}
                />
              }
              footer={
                <>
                  <Link href={href} className={sheetPrimary}>
                    {next ?? "عرض المستند"}
                  </Link>
                  <Link href={`/print/custody?ids=${c.id}`} target="_blank" className={sheetBtn}>
                    طباعة الإقرار
                  </Link>
                </>
              }
            />
          );
        })}
      </DocCards>
      <div className="max-md:hidden">
      <Table head={[selectable.length ? <SelectAll key="all" form={BULK_FORM} /> : "", "الرقم", "التاريخ", "الموظف", "العهدة", "النوع", "المبلغ / القيمة", "الحالة", "", ""]}>
        {list.length === 0 && <EmptyRow cols={10}>{filter.q || filter.status || filter.kind || filter.employeeId ? "لا توجد عهد بهذه الشروط" : "لا توجد عهد بعد"}</EmptyRow>}
        {list.map(({ c, employee, isDriver }) => {
          const href = listHref(BASE, sp, { open: String(c.id) });
          return (
            <tr key={c.id} className={c.id === openId ? "bg-brand-50/70" : "transition hover:bg-brand-50/40"}>
              <Td>{canApprove && (c.status === "draft" || c.status === "approved") && <RowCheck form={BULK_FORM} id={c.id} amount={c.amount} />}</Td>
              <Td className="font-medium whitespace-nowrap">
                <Link href={href} scroll={false} className="ltr-nums text-brand-700 hover:underline">
                  {c.number}
                </Link>
                {c.isOpening && <div className="text-xs font-normal text-gray-400">افتتاحية</div>}
              </Td>
              <Td className="ltr-nums whitespace-nowrap">{fmtDate(c.docDate)}</Td>
              <Td className="font-medium">
                {employee}
                <div className="text-xs font-normal text-gray-500">{isDriver ? "سائق" : "إداري"}</div>
              </Td>
              <Td className="max-w-[16rem]">
                <span className="block truncate print:overflow-visible print:whitespace-normal" title={c.description}>
                  {c.description}
                </span>
                {c.serialNo && <span className="ltr-nums block truncate text-xs text-gray-400">{c.serialNo}</span>}
              </Td>
              <Td>
                <Badge tone={c.kind === "cash" ? "amber" : "blue"}>{CUSTODY_KIND[c.kind]}</Badge>
              </Td>
              <Td className="ltr-nums font-semibold">
                {Number(c.amount) ? fmt(c.amount) : "—"}
                {Number(c.quantity) !== 1 && <div className="text-xs font-normal text-gray-400">× {Number(c.quantity)}</div>}
              </Td>
              <Td>
                <Badge tone={CUSTODY_STATUS[c.status].tone}>{CUSTODY_STATUS[c.status].label}</Badge>
                {c.closeDate && <div className="ltr-nums text-[11px] text-gray-400">{fmtDate(c.closeDate)}</div>}
              </Td>
              <Td>
                <Link href={href} scroll={false} aria-label="معاينة" className="inline-flex rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-brand-700">
                  <Icon name="expand" className="size-4" />
                </Link>
              </Td>
              <EdgeCell tone={CUSTODY_STATUS[c.status].tone} />
            </tr>
          );
        })}
        {live.length > 0 && (
          <tr className="bg-[#f7faf9] font-semibold">
            <Td />
            <Td>الإجمالي</Td>
            <Td className="text-xs font-normal text-gray-500">{list.length} عهدة</Td>
            <Td />
            <Td className="text-xs font-normal text-gray-500">دون الملغاة</Td>
            <Td />
            <Td className="ltr-nums whitespace-nowrap text-xs">
              <span className="block">{fmt(kindTotal("cash"))} نقدية</span>
              {kindTotal("in_kind") > 0 && <span className="block font-normal text-gray-500">{fmt(kindTotal("in_kind"))} عينية</span>}
            </Td>
            <Td />
            <Td />
            <Td />
          </tr>
        )}
      </Table>
      </div>
        </>
      )}
    </>
  );
}
