import Link from "next/link";
import { db } from "@/db";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { fmt, fmtDate } from "@/lib/format";
import { listRequests, PR_STATUS, requestCounts, requestLines } from "@/lib/purchasing";
import { PAGE_SIZE, pageOf } from "@/lib/paging";
import { EdgeCell, NumDateCell, StatusCell, StatusTabs, Sub } from "@/components/desk-list";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { DocCard, DocCards, Plate } from "@/components/doc-card";
import { ListActions } from "@/components/list-actions";
import { EmptyRow, Input, PageHeader, Pager, Table, Td } from "@/components/ui";
import { removeRequest, requestDecision } from "./actions";
import { RequestPanel } from "./request-panel";

type Row = Awaited<ReturnType<typeof listRequests>>[number]["r"];
type Perms = { canCreate: boolean; canApprove: boolean; canRevert: boolean; canDelete: boolean };

/** أزرار الطلب حسب حالته، نفسها في الجدول وفي بطاقة الجوال (big = أزرار البطاقة الكبيرة). */
function RequestActions({ r, p, big }: { r: Row; p: Perms; big?: boolean }) {
  const sz = big ? "h-11 w-full justify-center text-sm" : "!px-2 !py-1 text-xs";
  const out = [];
  if (r.status === "draft" && p.canApprove)
    out.push(
      <ActionForm key="ok" action={requestDecision.bind(null, r.id, "approve")}>
        <SubmitButton className={sz}>اعتماد</SubmitButton>
      </ActionForm>,
    );
  if (r.status === "approved" && p.canCreate)
    out.push(
      <Link key="po" href={`/purchase-orders?new=1&request=${r.id}`} className={`inline-flex items-center rounded-lg bg-brand-600 font-semibold text-brand-900 ${big ? sz : "px-2 py-1 text-xs"}`}>
        إصدار أمر شراء
      </Link>,
    );
  if ((r.status === "approved" || r.status === "rejected") && p.canRevert)
    out.push(
      <ActionForm key="re" action={requestDecision.bind(null, r.id, "reopen")}>
        <SubmitButton variant="secondary" className={sz}>
          لمسودة
        </SubmitButton>
      </ActionForm>,
    );
  if (r.status === "draft" && p.canApprove)
    out.push(
      <details key="no" className={big ? "text-sm" : "text-xs"}>
        <summary className={big ? "flex h-11 cursor-pointer list-none items-center justify-center rounded-lg border border-gray-300 bg-white font-medium text-gray-700" : "cursor-pointer text-gray-500 hover:text-red-700"}>رفض</summary>
        <ActionForm action={requestDecision.bind(null, r.id, "reject")} className="mt-1 flex gap-1">
          <Input name="reason" placeholder="السبب" required className={big ? "min-w-0 flex-1" : "!h-8 !text-xs"} />
          <SubmitButton variant="secondary" className={`${big ? "" : "!px-2 !py-1 text-xs"} text-red-700`}>
            رفض
          </SubmitButton>
        </ActionForm>
      </details>,
    );
  if ((r.status === "draft" || r.status === "rejected") && p.canDelete)
    out.push(
      <ActionForm key="del" action={removeRequest.bind(null, r.id)}>
        <SubmitButton variant="secondary" className={`${sz} text-red-700`}>
          حذف
        </SubmitButton>
      </ActionForm>,
    );
  return out;
}

export default async function PurchaseRequestsPage({ searchParams }: { searchParams: Promise<{ new?: string; status?: string; page?: string }> }) {
  const user = await requirePermission("purchase_invoices", "view");
  const sp = await searchParams;
  const status = sp.status && sp.status in PR_STATUS ? (sp.status as keyof typeof PR_STATUS) : undefined;
  const { page, offset } = pageOf(sp.page);
  const href = (patch: { status?: string; page?: string; new?: string } = {}) => {
    const p = new URLSearchParams(Object.entries({ status: sp.status, page: sp.page, ...patch }).filter((e): e is [string, string] => !!e[1]));
    return p.size ? `/purchase-requests?${p}` : "/purchase-requests";
  };
  const [rows, counts] = await Promise.all([listRequests(db, { status: status ? [status] : undefined }, PAGE_SIZE, offset), requestCounts(db)]);
  const lines = await requestLines(db, rows.map((r) => r.r.id));
  const canCreate = can(user.perms, "purchase_invoices", "create");
  const canApprove = can(user.perms, "purchase_invoices", "approve");
  const canRevert = can(user.perms, "purchase_invoices", "revert");
  const canDelete = can(user.perms, "purchase_invoices", "delete");
  const perms = { canCreate, canApprove, canRevert, canDelete };
  const creating = sp.new === "1" && canCreate;
  const linesOf = (id: number) => lines.filter((l) => l.requestId === id);
  const total = (id: number) => {
    const ls = linesOf(id).filter((l) => l.estimatedPrice != null);
    return ls.length ? ls.reduce((s, l) => s + Number(l.quantity) * Number(l.estimatedPrice), 0) : null;
  };

  return (
    <>
      <PageHeader title="طلبات الشراء" description="الورشة أو التشغيل يطلب القطع والإطارات والمستلزمات، والمدير يعتمد، ثم يصدر للطلب المعتمد أمر شراء للمورد.">
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/purchase-orders" className="text-sm font-medium text-brand-700 hover:underline">
            أوامر الشراء ←
          </Link>
          {canCreate && <ListActions newHref={href({ new: "1" })} newLabel="طلب شراء" />}
        </div>
      </PageHeader>
      <StatusTabs
        label="حالة طلبات الشراء"
        tabs={[
          { key: "", label: "الكل", count: Object.values(counts).reduce((a, b) => a + (b ?? 0), 0), active: !status },
          ...(Object.keys(PR_STATUS) as (keyof typeof PR_STATUS)[]).map((k) => ({ key: k, label: PR_STATUS[k].label, count: counts[k] ?? 0, attn: k === "draft" || k === "approved", active: status === k })),
        ].map((t) => ({ ...t, href: href({ status: t.key || undefined, page: undefined }) }))}
      />

      <DocCards empty="لا توجد طلبات شراء بعد">
        {rows.map(({ r, plate, by }) => {
          const t = total(r.id);
          const acts = RequestActions({ r, p: perms, big: true });
          return (
            <DocCard
              key={r.id}
              number={r.number}
              status={PR_STATUS[r.status]}
              date={r.requestDate}
              party={
                <span className="block text-sm leading-6 font-medium whitespace-normal">
                  {linesOf(r.id).map((l) => (
                    <span key={l.id} className="block">
                      {l.description} × <span className="ltr-nums">{Number(l.quantity).toLocaleString("en")}</span>
                    </span>
                  ))}
                </span>
              }
              meta={
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {plate ? <Plate>{plate}</Plate> : <span>بدون مركبة</span>}
                  {r.neededBy && (
                    <span>
                      مطلوب قبل <span className="ltr-nums">{fmtDate(r.neededBy)}</span>
                    </span>
                  )}
                  {by && <span>{by}</span>}
                  {r.notes && <span className="text-gray-400">{r.notes}</span>}
                  {r.rejectReason && <span className="text-red-600">سبب الرفض: {r.rejectReason}</span>}
                </span>
              }
              amount={t == null ? null : t.toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              currency={t == null ? undefined : "SAR تقديري"}
              next={r.status === "draft" ? "ينتظر الاعتماد" : r.status === "approved" ? "أصدر أمر الشراء" : null}
              actions={acts.length ? acts : null}
            />
          );
        })}
      </DocCards>

      <div className="max-md:hidden">
        <Table head={["الطلب", "الأصناف", "المركبة ومقدم الطلب", "التقدير", "الحالة", "الإجراء", ""]}>
          {rows.length === 0 && <EmptyRow cols={7}>{status ? "لا توجد طلبات بهذه الحالة" : "لا توجد طلبات شراء بعد"}</EmptyRow>}
          {rows.map(({ r, plate, by }) => {
            const t = total(r.id);
            return (
              <tr key={r.id} className="transition hover:bg-brand-50/40">
                <NumDateCell number={r.number} date={r.requestDate} extra={r.neededBy ? <> · مطلوب قبل <span className="ltr-nums">{fmtDate(r.neededBy)}</span></> : null} />
                <Td className="text-sm">
                  {linesOf(r.id).map((l) => (
                    <div key={l.id}>
                      {l.description} × <span className="ltr-nums">{Number(l.quantity).toLocaleString("en")}</span>
                    </div>
                  ))}
                  {r.notes && <Sub>{r.notes}</Sub>}
                  {r.rejectReason && <Sub className="!text-red-600">سبب الرفض: {r.rejectReason}</Sub>}
                </Td>
                <Td>
                  {plate ? <Plate>{plate}</Plate> : <span className="text-gray-400">بدون مركبة</span>}
                  <Sub>{by ?? "—"}</Sub>
                </Td>
                <Td className="ltr-nums whitespace-nowrap">{t == null ? "—" : fmt(t)}</Td>
                <StatusCell status={PR_STATUS[r.status]} />
                <Td>
                  <div className="flex flex-wrap items-center gap-2">{RequestActions({ r, p: perms })}</div>
                </Td>
                <EdgeCell tone={r.status === "approved" ? "amber" : PR_STATUS[r.status].tone} />
              </tr>
            );
          })}
        </Table>
      </div>
      <Pager page={page} size={PAGE_SIZE} total={rows[0]?.n ?? 0} hrefFor={(p) => href({ page: p > 1 ? String(p) : undefined })} />
      {creating && <RequestPanel closeHref={href({ new: undefined })} />}
    </>
  );
}
