import Link from "next/link";
import { db } from "@/db";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { CLAIM_STATUS_LABEL, claimDoc, claimOpenItems, customerClaimsHistory, listClaims } from "@/lib/claims";
import { customerOptions } from "@/lib/lookups";
import { getCompany, getInvoiceTemplate } from "@/lib/company";
import { errorMessage } from "@/lib/errors";
import { fmt, fmtDate } from "@/lib/format";
import { isClaimV2 } from "@/data/claims";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { DialogButton } from "@/components/dialog-button";
import { ClaimDocument } from "@/components/claim-document";
import { PrintButton } from "@/components/print-button";
import { SendDocument } from "@/components/send-document";
import { Badge, EmptyRow, Field, Input, PageHeader, Table, Td } from "@/components/ui";
import { cancelClaimAction, rejectClaimItemAction } from "./actions";
import { ClaimBuilder, CustomerPicker, type BuilderItem } from "./claim-builder";

// المطالبة المالية حسب العميل (قرار أحمد 2026-12-11 بعد المعاينة): يختار العميل فتظهر بنوده المفتوحة (فواتير صادرة
// غير مسددة بالباقي، ومسودات، وشحنات معتمدة لم تُفوتر)، فيحدد ما يطالب به ويحفظ برقم CLM دون قيد (IFRS 15).
// السجل تحتها: كل مطالبة ببنودها، و«رفضه العميل» لكل بند بسبب، و«تعديل» = نسخة جديدة تحل محلها، و«إلغاء».

const TONE = { sent: "blue", replaced: "gray", cancelled: "red" } as const;

export default async function ClaimsPage({ searchParams }: { searchParams: Promise<{ customer?: string; open?: string; edit?: string }> }) {
  const user = await requirePermission("sales_invoices", "view");
  const sp = await searchParams;
  const openId = Number(sp.open) || null;
  const [customers, company, template, open] = await Promise.all([customerOptions(), getCompany(db), getInvoiceTemplate(db), openId ? claimDoc(db, openId) : null]);
  const customerId = Number(sp.customer) || open?.customerId || null;
  const canSave = can(user.perms, "sales_invoices", "create");

  let error = "";
  let data: Awaited<ReturnType<typeof claimOpenItems>> | null = null;
  let history: Awaited<ReturnType<typeof customerClaimsHistory>> = [];
  const editId = Number(sp.edit) || null;
  try {
    if (customerId) [data, history] = await Promise.all([claimOpenItems(db, customerId, { excludeClaimId: editId }), customerClaimsHistory(db, customerId)]);
  } catch (err) {
    error = errorMessage(err);
  }
  const editing = editId ? (history.find((c) => c.id === editId && c.status === "sent") ?? null) : null;
  const recent = customerId ? [] : await listClaims(db);

  // البنود المختارة مسبقاً عند «تعديل»: بنود المطالبة غير المرفوضة، مطابقةً بالفاتورة أو بالشحنات
  const preselect: string[] = [];
  if (editing && data) {
    for (const ci of editing.items.filter((x) => !x.rejectedAt)) {
      const wids = (ci.waybillIds ?? []).map(Number);
      const hit = data.items.find((it) => (ci.invoiceId && it.kind !== "waybill" && it.id === ci.invoiceId) || it.waybillIds.some((w) => wids.includes(w)));
      if (hit && !preselect.includes(hit.key)) preselect.push(hit.key);
    }
  }
  const items: BuilderItem[] = (data?.items ?? []).map((i) => ({
    key: i.key,
    kind: i.kind,
    id: i.id,
    number: i.number,
    date: i.date,
    detail: i.detail,
    sub: i.kind === "invoice" ? `محصّل ${fmt(i.paid ?? 0)} من ${fmt(i.invoiceTotal ?? 0)}` : i.charges.length ? `منها مصاريف على العميل ${fmt(i.charges.reduce((t, c) => t + c.total, 0))}` : null,
    total: i.total,
    inClaim: i.inClaim ? { number: i.inClaim.number, date: i.inClaim.date, asNumber: i.inClaim.itemNumber } : null,
    rejected: i.rejected ? { number: i.rejected.number, reason: i.rejected.rejectReason } : null,
  }));

  return (
    <>
      <PageHeader title="المطالبة المالية" description="اختر العميل فيظهر كل ما عليه ولم يُسدد. حدّد ما تريد المطالبة به ثم احفظ. المطالبة لا تُنشئ قيداً ولا تغيّر أي فاتورة أو شحنة." />

      {open && (
        <div className="mx-auto mb-8 max-w-4xl">
          <div className="mb-3 flex flex-wrap items-center gap-2 print:hidden">
            <Badge tone={TONE[open.status]}>{CLAIM_STATUS_LABEL[open.status]}</Badge>
            <span className="ms-auto flex flex-wrap items-center gap-2">
              <SendDocument kind="claims" id={open.id} label={`مطالبة مالية رقم ${open.number}`} company={company.nameAr} phone={open.snapshot.customer.mobile} email={open.snapshot.customer.email} />
              <Link href={`/print/claims?ids=${open.id}&pdf=1`} className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50">
                تنزيل PDF
              </Link>
              <PrintButton />
              <Link href={`/claims?customer=${open.customerId}`} className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm text-gray-700 shadow-sm hover:bg-gray-50">
                إغلاق
              </Link>
            </span>
          </div>
          <ClaimDocument company={company} number={open.number} date={open.claimDate} snap={open.snapshot} template={template} links />
        </div>
      )}

      <div className={open ? "print:hidden" : undefined}>
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <CustomerPicker options={customers} value={customerId ? String(customerId) : ""} />
          {editing && <span className="rounded-full bg-asphalt-800 px-3 py-1 text-xs text-white">تعديل {editing.number}: الحفظ يُنشئ نسخة جديدة تحل محلها</span>}
        </div>
        {error && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

        {data && customerId && (
          <>
            <ClaimBuilder customerId={customerId} items={items} credits={data.credits} preselect={preselect} replace={editing ? { id: editing.id, number: editing.number } : null} canSave={canSave} />
            {(data.hidden.paid > 0 || data.hidden.delivered > 0 || data.hidden.transit > 0 || data.unpriced.length > 0 || data.credits.otherDebit > 0) && (
              <div className="mt-2.5 space-y-1 rounded-xl bg-gray-50 px-3 py-2 text-[13px] text-gray-600">
                <p>
                  لا تظهر: الفواتير المسددة بالكامل (<span className="ltr-nums">{data.hidden.paid}</span>)، والشحنات التي لم تُعتمد بعد
                  {data.hidden.transit > 0 && (
                    <>
                      {" "}
                      (<span className="ltr-nums">{data.hidden.transit}</span> في الطريق)
                    </>
                  )}
                  .
                  {data.hidden.delivered > 0 && (
                    <>
                      {" "}
                      <Link href="/waybills?status=delivered" className="text-brand-700 underline">
                        {data.hidden.delivered === 1 ? "شحنة مسلّمة تنتظر اعتمادك" : `${data.hidden.delivered} شحنات مسلّمة تنتظر اعتمادك`}
                      </Link>
                    </>
                  )}
                </p>
                {data.unpriced.length > 0 && <p className="text-red-700">بلا سعر فلا تُطالب حتى تُسعّر: {data.unpriced.map((u) => u.number).join("، ")}.</p>}
                {data.credits.otherDebit > 0 && (
                  <p>
                    في الدفتر رصيد آخر على العميل غير مربوط بفاتورة (افتتاحي أو إشعار مدين): <span className="ltr-nums">{fmt(data.credits.otherDebit)}</span>. لا يدخل المطالبة؛ راجعه في{" "}
                    <Link href={`/reports/party-statement?party=${customerId}`} className="text-brand-700 underline">
                      كشف العميل
                    </Link>
                    .
                  </p>
                )}
              </div>
            )}

            <section className="mt-5">
              <h2 className="mb-2.5 text-base font-semibold text-brand-900">سجل مطالبات العميل</h2>
              {history.length === 0 && <p className="rounded-xl border border-dashed border-gray-300 p-4 text-center text-sm text-gray-500">لا مطالبات سابقة لهذا العميل</p>}
              <div className="space-y-2.5">
                {history.map((c) => {
                  const live = c.status === "sent";
                  const total = c.items.filter((x) => !x.rejectedAt).reduce((t, x) => t + Number(x.amount ?? 0), 0);
                  return (
                    <article key={c.id} data-claim={c.number} className={`rounded-xl border border-s-4 border-gray-200 bg-white p-3 ${live ? "border-s-sky-600" : "border-s-gray-300 opacity-80"}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link href={`/claims?open=${c.id}`} className="ltr-nums font-semibold text-brand-700 hover:underline">
                            {c.number}
                          </Link>
                          <Badge tone={TONE[c.status]}>{CLAIM_STATUS_LABEL[c.status]}</Badge>
                          <span className="ltr-nums text-xs text-gray-500">{fmtDate(c.claimDate)}</span>
                          {c.replacedBy && <span className="text-xs text-gray-500">استُبدلت بـ {c.replacedBy}</span>}
                          {!isClaimV2(c.snapshot) && <span className="text-xs text-gray-500">(مطالبة قديمة بالتواريخ)</span>}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <b className="ltr-nums">{fmt(isClaimV2(c.snapshot) ? total : Number(c.total))}</b>
                          <Link href={`/claims?open=${c.id}`} className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50">
                            طباعة
                          </Link>
                          {live && canSave && (
                            <>
                              <Link href={`/claims?customer=${customerId}&edit=${c.id}`} className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50">
                                تعديل
                              </Link>
                              <ActionForm action={cancelClaimAction} confirm={{ text: `إلغاء ${c.number}؟ تبقى في السجل «ملغاة»، وكل بنودها تعود متاحة لمطالبة جديدة.`, yes: "نعم، ألغها" }}>
                                <input type="hidden" name="id" value={c.id} />
                                <button type="submit" className="rounded-lg border border-red-200 px-3 py-1.5 text-xs text-red-700 hover:bg-red-50">
                                  إلغاء
                                </button>
                              </ActionForm>
                            </>
                          )}
                        </div>
                      </div>
                      {c.items.length > 0 && (
                        <div className="mt-2 grid gap-1">
                          {c.items.map((it) => (
                            <div key={it.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[13px] ${it.rejectedAt ? "bg-red-50" : "bg-brand-50/50"}`}>
                              <span className="flex flex-wrap items-center gap-2">
                                <span className="ltr-nums font-medium text-brand-700">{it.number}</span>
                                {it.rejectedAt && (
                                  <>
                                    <Badge tone="red">رفضه العميل</Badge>
                                    <span className="text-xs text-gray-600">{it.rejectReason}</span>
                                  </>
                                )}
                              </span>
                              <span className="flex items-center gap-2">
                                <span className="ltr-nums">{fmt(it.amount ?? 0)}</span>
                                {live && canSave && !it.rejectedAt && (
                                  <DialogButton label="رفضه العميل" title={`رفض العميل لـ ${it.number}`} danger>
                                    <ActionForm action={rejectClaimItemAction}>
                                      <p className="mb-3 text-sm text-gray-600">يعود البند متاحاً لمطالبة أخرى، ويبقى في السجل أنه رُفض في {c.number} مع السبب.</p>
                                      <input type="hidden" name="itemId" value={it.id} />
                                      <Field label="السبب">
                                        <Input name="reason" required className="w-full" />
                                      </Field>
                                      <div className="mt-3">
                                        <SubmitButton pendingLabel="جارٍ التسجيل…">تسجيل الرفض</SubmitButton>
                                      </div>
                                    </ActionForm>
                                  </DialogButton>
                                )}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          </>
        )}

        {!customerId && (
          <section className="mt-4">
            <h2 className="mb-3 text-base font-semibold text-brand-900">آخر المطالبات</h2>
            <Table head={["الرقم", "التاريخ", "العميل", "الحالة", "المطلوب"]}>
              {recent.length === 0 && <EmptyRow cols={5}>لا مطالبات محفوظة بعد</EmptyRow>}
              {recent.map(({ c, customer }) => (
                <tr key={c.id}>
                  <Td>
                    <Link href={`/claims?open=${c.id}`} className="ltr-nums text-brand-700 hover:underline">
                      {c.number}
                    </Link>
                  </Td>
                  <Td className="ltr-nums">{fmtDate(c.claimDate)}</Td>
                  <Td className="font-medium">
                    <Link href={`/claims?customer=${c.customerId}`} className="hover:underline">
                      {customer}
                    </Link>
                  </Td>
                  <Td>
                    <Badge tone={TONE[c.status]}>{CLAIM_STATUS_LABEL[c.status]}</Badge>
                  </Td>
                  <Td className="ltr-nums font-semibold">{fmt(c.total)}</Td>
                </tr>
              ))}
            </Table>
          </section>
        )}
      </div>
    </>
  );
}
