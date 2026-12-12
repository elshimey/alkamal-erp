import type { CSSProperties, ReactNode } from "react";
import type { CompanyProfile } from "@/lib/company";
import { CLAIM_KIND_LABEL, isClaimV2, type AnyClaimSnapshot, type ClaimItem, type ClaimKind, type ClaimSnapshot, type ClaimSnapshotV2 } from "@/data/claims";
import { DEFAULT_TEMPLATE, TEMPLATE_ACCENTS, type InvoiceTemplate } from "@/lib/invoice-template";
import { LogoMark } from "@/components/logo";
import { companyAddress } from "@/components/tax-invoice";
import { fmt } from "@/lib/format";

// المطالبة المالية كما تُطبع وتُرسل (ملف المختبر 2026-12-08، البند 6): ملخص بثلاثة أسطر، ثم الرصيد في الدفتر
// والمستحق الكلي، ثم تفصيل كل مسودة وشحنة والمصاريف على العميل سطراً مستقلاً تحتها. مستند معلوماتي لا قيد له.

const dmy = (iso: string) => iso.split("-").reverse().join("/");
const groupSum = (list: ClaimItem[]) =>
  list.reduce(
    (t, x) => {
      const ch = x.charges.reduce((u, c) => ({ amount: u.amount + c.amount, vat: u.vat + c.vat }), { amount: 0, vat: 0 });
      return { amount: t.amount + x.amount + ch.amount, vat: t.vat + x.vat + ch.vat };
    },
    { amount: 0, vat: 0 },
  );

type DocProps = { company: CompanyProfile; number: string | null; date: string; template?: InvoiceTemplate; links?: boolean };

/** المطالبة: الجديدة (حسب العميل، بنود محددة) أو القديمة (بالتواريخ، تُعرض كما حُفظت). */
export function ClaimDocument({ snap, ...p }: DocProps & { snap: AnyClaimSnapshot }) {
  return isClaimV2(snap) ? <ClaimDocumentV2 snap={snap} {...p} /> : <ClaimDocumentV1 snap={snap} {...p} />;
}

function DocHead({ company, t, number, date, extra }: { company: CompanyProfile; t: InvoiceTemplate; number: string | null; date: string; extra?: ReactNode }) {
  return (
    <>
      {!number && (
        <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="-rotate-[24deg] font-display text-[6rem] font-bold text-gray-900/[0.04] select-none">معاينة</span>
        </div>
      )}
      <header className="flex items-start justify-between gap-4 border-b-2 border-[var(--inv-accent)] pb-4 text-xs leading-relaxed">
        <div>
          <div className="font-display text-lg font-semibold text-[var(--inv-dark)]">{company.nameAr}</div>
          <div className="text-gray-500">{companyAddress(company)}</div>
          {company.phone && <div className="ltr-nums text-gray-500">{company.phone}</div>}
          {company.vatNumber && (
            <div>
              الرقم الضريبي <span className="ltr-nums font-medium">{company.vatNumber}</span>
            </div>
          )}
        </div>
        {t.showLogo &&
          (company.logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={company.logo} alt="" className="h-14 w-24 object-contain" />
          ) : (
            <LogoMark size={46} />
          ))}
      </header>
      <div className="my-5 flex flex-wrap items-end justify-between gap-3">
        <h2 className="font-display text-2xl font-semibold text-[var(--inv-dark)]">
          مطالبة مالية <span className="font-sans text-sm font-medium text-gray-400">Statement of Claim</span>
        </h2>
        <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1 text-xs">
          <dt className="text-gray-500">الرقم</dt>
          <dd className="ltr-nums font-semibold">{number ?? "—"}</dd>
          <dt className="text-gray-500">التاريخ</dt>
          <dd className="ltr-nums">{dmy(date)}</dd>
          {extra}
        </dl>
      </div>
    </>
  );
}

const th = "border border-gray-200 px-2 py-1.5 font-medium";
const td = "border border-gray-200 px-2 py-1.5";
const KIND_ORDER: ClaimKind[] = ["invoice", "draft", "waybill"];

function ClaimDocumentV2({ company, number, date, snap, template: t = DEFAULT_TEMPLATE, links = false }: DocProps & { snap: ClaimSnapshotV2 }) {
  const accent = TEMPLATE_ACCENTS[t.accent];
  const vars = { "--inv-accent": accent.main, "--inv-dark": accent.dark } as CSSProperties;
  const href = (k: ClaimKind, id: number) => (k === "waybill" ? `/waybills/${id}` : `/invoices/${id}`);
  const credits = snap.credits.unapplied + snap.credits.advances;
  return (
    <article style={vars} className="relative overflow-hidden rounded-2xl border border-black/[0.06] bg-white p-8 text-gray-800 shadow-[0_4px_16px_-8px_rgba(27,33,38,0.08)] sm:p-10 print:rounded-none print:border-0 print:p-0 print:shadow-none">
      <DocHead
        company={company}
        t={t}
        number={number}
        date={date}
        extra={
          snap.replaces ? (
            <>
              <dt className="text-gray-500">تحل محل</dt>
              <dd className="ltr-nums">{snap.replaces}</dd>
            </>
          ) : null
        }
      />
      <section className="mb-5 rounded-xl border border-gray-200 p-4 text-sm">
        <span className="text-gray-500">السادة: </span>
        <span className="font-semibold">{snap.customer.name}</span>
        {snap.customer.vatNumber && (
          <span className="ms-4 text-xs text-gray-500">
            الرقم الضريبي <span className="ltr-nums">{snap.customer.vatNumber}</span>
          </span>
        )}
      </section>

      {KIND_ORDER.map((k) => {
        const list = snap.items.filter((x) => x.kind === k);
        if (!list.length) return null;
        return (
          <section key={k} className="mt-5 break-inside-auto" data-testid={`claim-group-${k}`}>
            <h3 className="mb-2 font-display text-sm font-semibold text-[var(--inv-dark)]">
              {CLAIM_KIND_LABEL[k]} <span className="ltr-nums text-xs font-normal text-gray-500">({list.length})</span>
            </h3>
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-gray-50 text-gray-600">
                  <th className={`${th} text-start`}>الرقم</th>
                  <th className={`${th} text-start`}>التاريخ</th>
                  <th className={`${th} text-start`}>البيان</th>
                  <th className={`ltr-nums ${th}`}>قبل الضريبة</th>
                  <th className={`ltr-nums ${th}`}>الضريبة</th>
                  <th className={`ltr-nums ${th}`}>{k === "invoice" ? "الباقي" : "الإجمالي"}</th>
                </tr>
              </thead>
              <tbody>
                {list.flatMap((x) => [
                  <tr key={x.key} className="break-inside-avoid">
                    <td className={`ltr-nums ${td} font-medium`}>
                      {links ? (
                        <a href={href(k, x.id)} className="text-brand-700 hover:underline">
                          {x.number}
                        </a>
                      ) : (
                        x.number
                      )}
                    </td>
                    <td className={`ltr-nums ${td}`}>{dmy(x.date)}</td>
                    <td className={td}>
                      {x.detail || "—"}
                      {k === "invoice" && x.invoiceTotal != null && (
                        <span className="block text-[11px] text-gray-500">
                          إجمالي الفاتورة <span className="ltr-nums">{fmt(x.invoiceTotal)}</span>، المحصّل <span className="ltr-nums">{fmt(x.paid ?? 0)}</span>
                        </span>
                      )}
                    </td>
                    <td className={`ltr-nums ${td}`}>{fmt(x.amount)}</td>
                    <td className={`ltr-nums ${td}`}>{fmt(x.vat)}</td>
                    <td className={`ltr-nums ${td} font-semibold`}>{fmt(x.charges.length ? x.amount + x.vat : x.total)}</td>
                  </tr>,
                  ...x.charges.map((c, i) => (
                    <tr key={`${x.key}-c${i}`} className="break-inside-avoid text-gray-600">
                      <td className={td} />
                      <td className={td} />
                      <td className={td}>↳ مصروف على العميل: {c.description}</td>
                      <td className={`ltr-nums ${td}`}>{fmt(c.amount)}</td>
                      <td className={`ltr-nums ${td}`}>{c.vat ? fmt(c.vat) : "بدون"}</td>
                      <td className={`ltr-nums ${td}`}>{fmt(c.total)}</td>
                    </tr>
                  )),
                ])}
                <tr className="bg-gray-50 font-semibold">
                  <td className={td} colSpan={5}>
                    مجموع {CLAIM_KIND_LABEL[k]}
                  </td>
                  <td className={`ltr-nums ${td}`}>{fmt(snap.totals[k])}</td>
                </tr>
              </tbody>
            </table>
          </section>
        );
      })}

      <dl className="mt-6 ms-auto grid max-w-sm grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-sm" data-testid="claim-totals">
        <dt className="text-gray-600">إجمالي البنود</dt>
        <dd className="ltr-nums">{fmt(snap.totals.gross)}</dd>
        {credits > 0 && (
          <>
            <dt className="text-gray-600">ناقص: دفعات أو إشعارات دائنة غير مطبقة</dt>
            <dd className="ltr-nums">({fmt(credits)})</dd>
          </>
        )}
        <dt className="border-t-2 border-[var(--inv-accent)] pt-1.5 font-display font-semibold text-[var(--inv-dark)]">المطلوب من العميل</dt>
        <dd className="ltr-nums border-t-2 border-[var(--inv-accent)] pt-1.5 font-display text-lg font-semibold text-[var(--inv-dark)]">{fmt(snap.totals.due)} ر.س</dd>
      </dl>

      <p className="mt-6 text-xs leading-relaxed text-gray-500">
        هذه مطالبة بالبنود المذكورة فيها، وليست فاتورة ضريبية. الفواتير المسودة والشحنات غير المفوترة تصدر لها فواتير ضريبية رسمية بأرقامها عند الإصدار.
      </p>
    </article>
  );
}

function ClaimDocumentV1({ company, number, date, snap, template: t = DEFAULT_TEMPLATE, links = false }: DocProps & { snap: ClaimSnapshot }) {
  const accent = TEMPLATE_ACCENTS[t.accent];
  const vars = { "--inv-accent": accent.main, "--inv-dark": accent.dark } as CSSProperties;
  const d = groupSum(snap.drafts);
  const w = groupSum(snap.waybills);
  const rows = [
    { key: "drafts", label: "فواتير مسودة (لم تصدر بعد)", count: snap.drafts.length, ...d, total: snap.totals.drafts },
    { key: "waybills", label: "شحنات معتمدة لم تُفوتر", count: snap.waybills.length, ...w, total: snap.totals.waybills },
  ];
  const period = snap.from ? `من ${dmy(snap.from)} إلى ${dmy(snap.to)}` : `حتى ${dmy(snap.to)}`;
  const href = (kind: "draft" | "waybill", id: number) => (kind === "draft" ? `/invoices/${id}` : `/waybills/${id}`);

  const detail = (title: string, anchor: string, kind: "draft" | "waybill", list: ClaimItem[]) =>
    list.length > 0 && (
      <section id={anchor} className="mt-6 break-inside-auto">
        <h3 className="mb-2 font-display text-sm font-semibold text-[var(--inv-dark)]">{title}</h3>
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="bg-gray-50 text-gray-600">
              <th className="border border-gray-200 px-2 py-1.5 text-start font-medium">الرقم</th>
              <th className="border border-gray-200 px-2 py-1.5 text-start font-medium">التاريخ</th>
              <th className="border border-gray-200 px-2 py-1.5 text-start font-medium">البيان</th>
              <th className="ltr-nums border border-gray-200 px-2 py-1.5 font-medium">قبل الضريبة</th>
              <th className="ltr-nums border border-gray-200 px-2 py-1.5 font-medium">الضريبة</th>
              <th className="ltr-nums border border-gray-200 px-2 py-1.5 font-medium">الإجمالي</th>
            </tr>
          </thead>
          <tbody>
            {list.flatMap((x) => [
              <tr key={x.id} className="break-inside-avoid">
                <td className="ltr-nums border border-gray-200 px-2 py-1.5 font-medium">
                  {links ? (
                    <a href={href(kind, x.id)} className="text-brand-700 hover:underline">
                      {x.number}
                    </a>
                  ) : (
                    x.number
                  )}
                </td>
                <td className="ltr-nums border border-gray-200 px-2 py-1.5">{dmy(x.date)}</td>
                <td className="border border-gray-200 px-2 py-1.5">{x.detail || "—"}</td>
                <td className="ltr-nums border border-gray-200 px-2 py-1.5">{fmt(x.amount)}</td>
                <td className="ltr-nums border border-gray-200 px-2 py-1.5">{fmt(x.vat)}</td>
                <td className="ltr-nums border border-gray-200 px-2 py-1.5 font-semibold">{fmt(x.total)}</td>
              </tr>,
              ...x.charges.map((c, i) => (
                <tr key={`${x.id}-c${i}`} className="break-inside-avoid text-gray-600">
                  <td className="border border-gray-200 px-2 py-1" />
                  <td className="border border-gray-200 px-2 py-1" />
                  <td className="border border-gray-200 px-2 py-1">↳ مصروف على العميل: {c.description}</td>
                  <td className="ltr-nums border border-gray-200 px-2 py-1">{fmt(c.amount)}</td>
                  <td className="ltr-nums border border-gray-200 px-2 py-1">{c.vat ? fmt(c.vat) : "بدون"}</td>
                  <td className="ltr-nums border border-gray-200 px-2 py-1">{fmt(c.total)}</td>
                </tr>
              )),
            ])}
          </tbody>
        </table>
      </section>
    );

  return (
    <article style={vars} className="relative overflow-hidden rounded-2xl border border-black/[0.06] bg-white p-8 text-gray-800 shadow-[0_4px_16px_-8px_rgba(27,33,38,0.08)] sm:p-10 print:rounded-none print:border-0 print:p-0 print:shadow-none">
      {!number && (
        <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="-rotate-[24deg] font-display text-[6rem] font-bold text-gray-900/[0.04] select-none">معاينة</span>
        </div>
      )}
      <header className="flex items-start justify-between gap-4 border-b-2 border-[var(--inv-accent)] pb-4 text-xs leading-relaxed">
        <div>
          <div className="font-display text-lg font-semibold text-[var(--inv-dark)]">{company.nameAr}</div>
          <div className="text-gray-500">{companyAddress(company)}</div>
          {company.phone && <div className="ltr-nums text-gray-500">{company.phone}</div>}
          {company.vatNumber && (
            <div>
              الرقم الضريبي <span className="ltr-nums font-medium">{company.vatNumber}</span>
            </div>
          )}
        </div>
        {t.showLogo &&
          (company.logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={company.logo} alt="" className="h-14 w-24 object-contain" />
          ) : (
            <LogoMark size={46} />
          ))}
      </header>

      <div className="my-5 flex flex-wrap items-end justify-between gap-3">
        <h2 className="font-display text-2xl font-semibold text-[var(--inv-dark)]">
          مطالبة مالية <span className="font-sans text-sm font-medium text-gray-400">Statement of Claim</span>
        </h2>
        <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1 text-xs">
          <dt className="text-gray-500">الرقم</dt>
          <dd className="ltr-nums font-semibold">{number ?? "—"}</dd>
          <dt className="text-gray-500">التاريخ</dt>
          <dd className="ltr-nums">{dmy(date)}</dd>
          <dt className="text-gray-500">الفترة</dt>
          <dd>{period}</dd>
        </dl>
      </div>

      <section className="mb-5 rounded-xl border border-gray-200 p-4 text-sm">
        <span className="text-gray-500">السادة: </span>
        <span className="font-semibold">{snap.customer.name}</span>
        {snap.customer.vatNumber && (
          <span className="ms-4 text-xs text-gray-500">
            الرقم الضريبي <span className="ltr-nums">{snap.customer.vatNumber}</span>
          </span>
        )}
      </section>

      {snap.unpriced.length > 0 && (
        <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 print:hidden">
          لم تدخل الإجمالي لأنها بلا سعر: {snap.unpriced.map((u) => u.number).join("، ")}. سعّرها ثم أنشئ المطالبة من جديد.
        </p>
      )}

      <p className="mb-2 text-xs text-gray-600" data-testid="claim-v1-note">
        هذا الجدول لما لم يُفوتر بعد فقط. الفواتير الصادرة غير المسددة تظهر في سطر «الرصيد المستحق من فواتير صادرة» أسفل الجدول.
      </p>
      <table className="w-full border-collapse text-sm" data-testid="claim-summary">
        <thead>
          <tr className="bg-gray-50 text-xs text-gray-600">
            <th className="border border-gray-200 px-2 py-2 text-start font-medium">البيان</th>
            <th className="ltr-nums border border-gray-200 px-2 py-2 font-medium">العدد</th>
            <th className="ltr-nums border border-gray-200 px-2 py-2 font-medium">قبل الضريبة</th>
            <th className="ltr-nums border border-gray-200 px-2 py-2 font-medium">الضريبة</th>
            <th className="ltr-nums border border-gray-200 px-2 py-2 font-medium">الإجمالي</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td className="border border-gray-200 px-2 py-2">{r.label}</td>
              <td className="ltr-nums border border-gray-200 px-2 py-2">
                {r.count > 0 ? (
                  <a href={`#claim-${r.key}`} className="text-brand-700 underline">
                    {r.count}
                  </a>
                ) : (
                  0
                )}
              </td>
              <td className="ltr-nums border border-gray-200 px-2 py-2">{fmt(r.amount)}</td>
              <td className="ltr-nums border border-gray-200 px-2 py-2">{fmt(r.vat)}</td>
              <td className="ltr-nums border border-gray-200 px-2 py-2 font-semibold">{fmt(r.total)}</td>
            </tr>
          ))}
          <tr className="bg-gray-50 font-semibold">
            <td className="border border-gray-200 px-2 py-2">إجمالي ما لم يُفوتر بعد</td>
            <td className="ltr-nums border border-gray-200 px-2 py-2">{snap.drafts.length + snap.waybills.length}</td>
            <td className="ltr-nums border border-gray-200 px-2 py-2">{fmt(d.amount + w.amount)}</td>
            <td className="ltr-nums border border-gray-200 px-2 py-2">{fmt(d.vat + w.vat)}</td>
            <td className="ltr-nums border border-gray-200 px-2 py-2">{fmt(snap.totals.pending)}</td>
          </tr>
        </tbody>
      </table>

      <dl className="mt-5 ms-auto grid max-w-sm grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-sm" data-testid="claim-totals">
        <dt className="text-gray-600">الرصيد المستحق من فواتير صادرة (حتى {dmy(snap.to)})</dt>
        <dd className="ltr-nums">{fmt(snap.ledger.balance)}</dd>
        <dt className="text-xs text-gray-500">الدفعات المستلمة في الفترة (مخصومة منه)</dt>
        <dd className="ltr-nums text-xs text-gray-500">{fmt(snap.ledger.payments)}</dd>
        <dt className="text-gray-600">ما لم يُفوتر بعد</dt>
        <dd className="ltr-nums">{fmt(snap.totals.pending)}</dd>
        <dt className="border-t-2 border-[var(--inv-accent)] pt-1.5 font-display font-semibold text-[var(--inv-dark)]">المستحق الكلي</dt>
        <dd className="ltr-nums border-t-2 border-[var(--inv-accent)] pt-1.5 font-display text-lg font-semibold text-[var(--inv-dark)]">{fmt(snap.totals.due)} ر.س</dd>
      </dl>

      {detail("تفصيل الفواتير المسودة", "claim-drafts", "draft", snap.drafts)}
      {detail("تفصيل الشحنات المعتمدة غير المفوترة", "claim-waybills", "waybill", snap.waybills)}

      <p className="mt-6 text-xs leading-relaxed text-gray-500">
        هذه مطالبة بما على حسابكم حتى تاريخها، وليست فاتورة ضريبية. تصدر الفواتير الضريبية الرسمية بأرقامها عند الإصدار، والدفعات المستلمة مخصومة من الرصيد أعلاه.
      </p>
    </article>
  );
}
