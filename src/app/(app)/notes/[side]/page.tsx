import Link from "next/link";
import { EdgeCell, NextStepCell, NumDateCell, StatusCell, StatusTabs, Sub } from "@/components/desk-list";
import { ClickRow } from "@/components/click-row";
import { DeskDrawer } from "@/components/desk-drawer";
import { DocCard, DocCards, sheetBtn, sheetPrimary } from "@/components/doc-card";
import { MobileSheet } from "@/components/mobile-sheet";
import { notFound } from "next/navigation";
import { db } from "@/db";
import { requirePermission } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { listNotes, noteDoc } from "@/lib/notes";
import { getCompany, getInvoiceTemplate } from "@/lib/company";
import { listHref, parseDocFilter, type DocListParams } from "@/lib/doc-filters";
import { todayRiyadh } from "@/lib/dates";
import { NOTE_KINDS, NOTE_SIDES, NOTE_STATUS, type NoteKind, type NoteSide } from "@/data/sales";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { BulkPdfButton } from "@/components/bulk-pdf";
import { DocToolbar } from "@/components/doc-toolbar";
import { Icon } from "@/components/icons";
import { NoteDocument } from "@/components/note-document";
import { Badge, EmptyRow, LimitRow, PageHeader, Table, Td } from "@/components/ui";
import { post, remove, revert, sendToZatca } from "./actions";
import { getSettings, latestDocument, noteQr, sendBlocker } from "@/lib/zatca/service";
import { qrSvg } from "@/lib/zatca-qr";
import { ZatcaPanel } from "@/components/zatca-panel";
import { fmt } from "@/lib/format";

const SORTS = { date_desc: "الأحدث أولاً", date_asc: "الأقدم أولاً", amount_desc: "الأعلى مبلغاً", amount_asc: "الأقل مبلغاً" } as const;
const btn = "rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 shadow-sm hover:bg-gray-50";

export default async function NotesPage({ params, searchParams }: { params: Promise<{ side: string }>; searchParams: Promise<DocListParams> }) {
  const sideKey = (await params).side;
  if (!(sideKey in NOTE_SIDES)) notFound();
  const side = sideKey as NoteSide;
  const cfg = NOTE_SIDES[side];
  const user = await requirePermission(cfg.entity, "view");
  const sp = await searchParams;
  const base = `/notes/${side}`;
  const f = parseDocFilter(sp, cfg.kinds, todayRiyadh());
  const openId = Number(sp.open) || null;
  const noteFilter = { side, q: f.q, from: f.from, to: f.to, sort: f.sort in SORTS ? (f.sort as keyof typeof SORTS) : undefined };
  const [list, everyKind, doc, company, template] = await Promise.all([
    listNotes(db, { ...noteFilter, kind: f.status as NoteKind | undefined }),
    f.status ? listNotes(db, noteFilter) : Promise.resolve(null),
    openId ? noteDoc(db, openId) : Promise.resolve(null),
    getCompany(db),
    getInvoiceTemplate(db),
  ]);
  const openDoc = doc && NOTE_KINDS[doc.n.kind].side === side ? doc : null;
  const canCreate = can(user.perms, cfg.entity, "create");
  const zatcaOn = side === "sales" && openDoc?.n.status === "posted";
  const [zatca, zatcaDoc, qr, blocker] = zatcaOn ? await Promise.all([getSettings(db), latestDocument(db, { noteId: openDoc.n.id }), noteQr(db, openDoc.n.id), sendBlocker(db, { noteId: openDoc.n.id })]) : [null, null, null, null];

  const kindBadge = (k: NoteKind) => <Badge tone={NOTE_KINDS[k].tone}>{NOTE_KINDS[k].label}</Badge>;

  const all = everyKind ?? list;
  const drafts = all.filter(({ n }) => n.status === "draft").length;
  const canPost = can(user.perms, cfg.entity, "approve");
  const empty = f.q || f.status || f.from ? "لا توجد إشعارات بهذه الشروط" : "لا توجد إشعارات بعد";
  const drawerBtn = "inline-flex h-10 items-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 text-sm text-gray-700 shadow-sm hover:bg-gray-50";
  const goBtn = "inline-flex h-10 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-brand-900 shadow-sm hover:bg-brand-500";
  const docHeader = openDoc && (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-display text-lg font-semibold text-brand-900">
          {NOTE_KINDS[openDoc.n.kind].label} <span className="ltr-nums">{openDoc.n.number}</span>
        </span>
        <Badge tone={NOTE_STATUS[openDoc.n.status].tone}>{NOTE_STATUS[openDoc.n.status].label}</Badge>
      </div>
      <p className="mt-0.5 truncate text-sm text-gray-600">{openDoc.party.nameAr}</p>
    </>
  );
  const docBody = openDoc && (
    <>
      {zatcaOn && <ZatcaPanel doc={zatcaDoc} connected={!!zatca?.token} blocker={blocker} partyHref={`/records/parties/${openDoc.n.partyId}`} send={canPost ? sendToZatca.bind(null, openDoc.n.id) : undefined} />}
      <NoteDocument company={company} doc={openDoc} template={template} compact qrSvg={qr ? await qrSvg(qr) : null} />
    </>
  );
  const docActions = (b: string, primary: string) =>
    openDoc && (
      <>
        {openDoc.n.status === "draft" && canPost && (
          <ActionForm action={post.bind(null, side, openDoc.n.id)} resetOnSuccess={false}>
            <SubmitButton className={primary}>ترحيل</SubmitButton>
          </ActionForm>
        )}
        <Link href={`${base}/${openDoc.n.id}`} className={b}>
          <Icon name="expand" className="size-4" />
          فتح كاملة
        </Link>
        <Link href={`${base}/${openDoc.n.id}?print=1`} target="_blank" className={b}>
          <Icon name="printer" className="size-4" />
          طباعة
        </Link>
        {openDoc.n.status === "posted" && !qr && can(user.perms, cfg.entity, "revert") && (
          <ActionForm action={revert.bind(null, side, openDoc.n.id)} resetOnSuccess={false}>
            <SubmitButton variant="secondary">إرجاع لمسودة</SubmitButton>
          </ActionForm>
        )}
        {openDoc.n.status === "draft" && can(user.perms, cfg.entity, "delete") && (
          <ActionForm action={remove.bind(null, side, openDoc.n.id)} resetOnSuccess={false}>
            <SubmitButton variant="secondary">حذف</SubmitButton>
          </ActionForm>
        )}
      </>
    );

  return (
    <>
      <PageHeader title={cfg.title} description={side === "sales" ? "الإشعار الدائن يقلل ما على العميل (خصم أو مرتجع)، والمدين يزيد عليه (فرق سعر أو مصروف نُسي). ضريبية وقابلة للطباعة." : "الإشعار المدين للمورد يقلل ما علينا له (مرتجع أو خصم منه)، والدائن من المورد يزيد ما علينا (فرق سعر)."}>
        {canCreate && (
          <div className="flex flex-wrap gap-2">
            {cfg.kinds.map((k, i) => (
              <Link key={k} href={`${base}/new?kind=${k}`} className={i === 0 ? "rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-brand-900 shadow-sm hover:bg-brand-500" : btn}>
                + {NOTE_KINDS[k].label}
              </Link>
            ))}
          </div>
        )}
      </PageHeader>

      <StatusTabs
        label={`أنواع ${cfg.title}`}
        tabs={[
          { key: "", label: "الكل", count: all.length },
          ...cfg.kinds.map((k) => ({ key: k, label: NOTE_KINDS[k].label, count: all.filter(({ n }) => n.kind === k).length })),
        ].map((x) => ({ ...x, href: listHref(base, sp, { status: x.key || undefined, open: undefined }), active: (sp.status ?? "") === x.key }))}
        summary={
          <>
            {drafts > 0 && <span className="me-3 text-amber-800">{drafts} مسودة تنتظر الترحيل</span>}
            {/* إجمالي لكل نوع: الدائن ينقص والمدين يزيد، فلا يُجمعان معاً (ملاحظة العميل التجريبي، الجولة 4) */}
            {cfg.kinds.map((k) => (
              <span key={k} className="me-3">
                {NOTE_KINDS[k].short} <b className="ltr-nums font-display text-sm font-semibold text-asphalt-900">{fmt(list.filter(({ n }) => n.kind === k).reduce((a, { n }) => a + Number(n.total), 0))}</b>
              </span>
            ))}
          </>
        }
      />
      <DocToolbar base={base} params={sp} statuses={{}} pay={false} views={false} sorts={SORTS} noun="إشعار" exportName={cfg.title} count={list.length} />
      <div className="mb-2 flex justify-end">
        <BulkPdfButton kind="notes" ids={list.map((x) => x.n.id)} />
      </div>

      <div className="md:hidden">
        <DocCards empty={empty}>
          {list.map(({ n, party }) => (
            <DocCard
              key={n.id}
              href={listHref(base, sp, { open: String(n.id) })}
              number={n.number}
              status={NOTE_STATUS[n.status]}
              date={n.noteDate}
              party={party}
              meta={<span>{NOTE_KINDS[n.kind].label}</span>}
              amount={fmt(n.total)}
              currency={n.currencyCode}
              next={n.status === "draft" && canPost ? "رحّله" : null}
              active={n.id === openId}
            />
          ))}
        </DocCards>
      </div>
      <div className="max-md:hidden">
        <Table head={["الإشعار", cfg.party, "النوع والسبب", "الإجمالي", "الحالة", "الخطوة التالية", ""]}>
          {list.length === 0 && <EmptyRow cols={7}>{empty}</EmptyRow>}
          <LimitRow cols={7} shown={list.length} limit={500} />
          {list.map(({ n, party, invoice }) => {
            const open = listHref(base, sp, { open: String(n.id) });
            return (
              <ClickRow key={n.id} href={open} className={`transition hover:bg-brand-50/40 ${n.id === openId ? "bg-brand-50/70" : ""}`}>
                <NumDateCell number={n.number} date={n.noteDate} href={open} />
                <Td>
                  <span className="text-gray-800">{party}</span>
                  <Sub>{invoice ? <>على الفاتورة <span className="ltr-nums">{invoice}</span></> : "دون فاتورة أصلية"}</Sub>
                </Td>
                <Td>
                  {kindBadge(n.kind)}
                  {n.reason && <Sub className="max-w-56 truncate">{n.reason}</Sub>}
                </Td>
                <Td className="whitespace-nowrap">
                  <span className="ltr-nums font-display font-semibold text-asphalt-900">{fmt(n.total)}</span> <span className="text-xs text-gray-400">{n.currencyCode}</span>
                </Td>
                <StatusCell status={NOTE_STATUS[n.status]} />
                <NextStepCell
                  {...(n.status === "draft"
                    ? canPost
                      ? { item: { label: "رحّله", action: post.bind(null, side, n.id), confirm: { title: `ترحيل الإشعار ${n.number}`, text: "يُقيد الإشعار ويؤثر على رصيد الجهة.", submit: "ترحيل" } }, go: true }
                      : { note: "مسودة" }
                    : { note: "اكتمل" })}
                />
                <EdgeCell tone={NOTE_STATUS[n.status].tone} />
              </ClickRow>
            );
          })}
        </Table>
      </div>

      {openDoc && (
        <>
          <MobileSheet closeHref={listHref(base, sp, { open: undefined })} label={`معاينة الإشعار ${openDoc.n.number}`} header={docHeader} footer={docActions(sheetBtn, sheetPrimary)}>
            {docBody}
          </MobileSheet>
          <DeskDrawer closeHref={listHref(base, sp, { open: undefined })} label={`معاينة الإشعار ${openDoc.n.number}`} header={docHeader} footer={docActions(drawerBtn, goBtn)}>
            <div className="overflow-hidden rounded-2xl bg-gray-100/70 p-3 shadow-inner">{docBody}</div>
          </DeskDrawer>
        </>
      )}
    </>
  );
}
