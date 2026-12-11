"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CLAIM_KIND_LABEL, type ClaimKind } from "@/data/claims";
import { fmt, fmtDate } from "@/lib/format";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { FormCombo } from "@/components/form-combo";
import type { QuickOption } from "@/lib/quick-add-types";
import { saveClaimAction } from "./actions";

// شاشة تحديد بنود المطالبة (المعاينة التي اعتمدها أحمد 2026-12-11): بطاقات مجمّعة بالنوع ولكل مجموعة «تحديد الكل»،
// والبند المطالب به في مطالبة مفتوحة أخرى معطّل بعلامته، وملخص بجانبها يخصم الأرصدة الدائنة غير المطبقة.

export type BuilderItem = {
  key: string;
  kind: ClaimKind;
  id: number;
  number: string;
  date: string;
  detail: string;
  sub: string | null;
  total: number;
  inClaim: { number: string; date: string; asNumber: string | null } | null;
  rejected: { number: string; reason: string | null } | null;
};

const KINDS: ClaimKind[] = ["invoice", "draft", "waybill"];
const EDGE: Record<ClaimKind, string> = { invoice: "border-s-sky-600", draft: "border-s-gray-400", waybill: "border-s-asphalt-800" };
const BADGE: Record<ClaimKind, { label: string; cls: string }> = {
  invoice: { label: "غير مسددة", cls: "bg-st-info-bg text-st-info-fg" },
  draft: { label: "مسودة", cls: "bg-st-neutral-bg text-st-neutral-fg" },
  waybill: { label: "بانتظار الفوترة", cls: "bg-asphalt-800 text-white" },
};
const TAB_LABEL: Record<ClaimKind, string> = { invoice: "فواتير غير مسددة", draft: "مسودات", waybill: "شحنات معتمدة" };
const SUM_LABEL: Record<ClaimKind, string> = { invoice: "فواتير غير مسددة", draft: "مسودات فواتير", waybill: "شحنات معتمدة" };

export function ClaimBuilder({
  customerId,
  items,
  credits,
  preselect,
  replace,
  canSave,
}: {
  customerId: number;
  items: BuilderItem[];
  credits: { unapplied: number; advances: number };
  preselect: string[];
  replace: { id: number; number: string } | null;
  canSave: boolean;
}) {
  const [sel, setSel] = useState<Set<string>>(() => new Set(preselect));
  const [tab, setTab] = useState<"all" | ClaimKind>("all");
  const free = (i: BuilderItem) => !i.inClaim;
  const toggle = (key: string, on: boolean) =>
    setSel((s) => {
      const n = new Set(s);
      if (on) n.add(key);
      else n.delete(key);
      return n;
    });
  const chosen = useMemo(() => items.filter((i) => sel.has(i.key)), [items, sel]);
  const sum = (k: ClaimKind) => chosen.filter((i) => i.kind === k).reduce((t, i) => t + i.total, 0);
  const gross = chosen.reduce((t, i) => t + i.total, 0);
  const creditTotal = credits.unapplied + credits.advances;
  const due = Math.max(0, gross - creditTotal);
  const count = (k: "all" | ClaimKind) => items.filter((i) => k === "all" || i.kind === k).length;
  const groups = KINDS.filter((k) => tab === "all" || tab === k);

  return (
    <div className="grid items-start gap-4 min-[900px]:grid-cols-[minmax(0,1fr)_290px]">
      <section className="min-w-0 rounded-2xl border border-gray-200 bg-white p-4">
        <div className="mb-3 flex gap-5 overflow-x-auto border-b border-gray-200" role="tablist">
          {(["all", ...KINDS] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={`inline-flex flex-none items-center gap-1 border-b-2 px-0.5 py-2 text-sm whitespace-nowrap ${tab === k ? "border-brand-700 font-semibold text-brand-700" : "border-transparent text-gray-500 hover:text-gray-700"}`}
            >
              {k === "all" ? "الكل" : TAB_LABEL[k]}
              <span className="ltr-nums flex-none rounded-full bg-brand-50 px-1.5 text-xs text-brand-700">{count(k)}</span>
            </button>
          ))}
        </div>
        {items.length === 0 && <p className="py-8 text-center text-sm text-gray-500">لا بنود مفتوحة على هذا العميل: لا فواتير غير مسددة ولا مسودات ولا شحنات معتمدة تنتظر الفوترة.</p>}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,320px),1fr))] gap-2.5">
          {groups.map((k) => {
            const g = items.filter((i) => i.kind === k);
            if (!g.length) return null;
            const en = g.filter(free);
            const all = en.length > 0 && en.every((i) => sel.has(i.key));
            return [
              <div key={`h-${k}`} className="col-span-full mt-1.5 flex items-center justify-between gap-2 text-sm font-semibold">
                <span>
                  {CLAIM_KIND_LABEL[k]} <span className="ltr-nums rounded-full bg-brand-50 px-1.5 text-xs font-normal text-brand-700">{g.length}</span>
                </span>
                {en.length > 0 && (
                  <label className="flex cursor-pointer items-center gap-1.5 text-xs font-normal text-gray-500">
                    <input
                      type="checkbox"
                      className="size-4 accent-brand-700"
                      checked={all}
                      onChange={(e) =>
                        setSel((s) => {
                          const n = new Set(s);
                          for (const i of en) {
                            if (e.target.checked) n.add(i.key);
                            else n.delete(i.key);
                          }
                          return n;
                        })
                      }
                      data-group={k}
                    />
                    تحديد الكل
                  </label>
                )}
              </div>,
              ...g.map((i) => {
                const dis = !free(i);
                return (
                  <label
                    key={i.key}
                    data-claim-item={i.number}
                    className={`grid cursor-pointer grid-cols-[24px_minmax(0,1fr)_auto] gap-2 rounded-xl border border-s-4 border-gray-200 bg-white p-3 transition has-[:checked]:border-brand-600 has-[:checked]:shadow-[0_0_0_2px_var(--color-brand-100)] ${EDGE[k]} ${dis ? "cursor-not-allowed opacity-60" : ""}`}
                  >
                    <input type="checkbox" className="mt-1 size-5 accent-brand-700" checked={sel.has(i.key)} disabled={dis} onChange={(e) => toggle(i.key, e.target.checked)} title={dis ? "ضمن مطالبة مفتوحة" : undefined} />
                    <div className="min-w-0">
                      <span className="ltr-nums font-semibold text-brand-700">{i.number}</span> <span className={`rounded-full px-2 py-0.5 text-xs whitespace-nowrap ${BADGE[k].cls}`}>{BADGE[k].label}</span>
                      <div className="ltr-nums text-xs text-gray-500">{fmtDate(i.date)}</div>
                      {i.detail && <div className="mt-0.5 text-[13px]">{i.detail}</div>}
                      {i.sub && <div className="text-xs text-gray-500">{i.sub}</div>}
                      {i.inClaim && (
                        <span className="mt-1 block text-xs text-brand-700">
                          طولب بها في {i.inClaim.number} بتاريخ {fmtDate(i.inClaim.date)}
                          {i.inClaim.asNumber && i.inClaim.asNumber !== i.number ? ` كشحنة ${i.inClaim.asNumber}` : ""}
                        </span>
                      )}
                      {i.rejected && (
                        <span className="mt-1 block text-xs text-red-700">
                          رفضها العميل في {i.rejected.number}
                          {i.rejected.reason ? `: ${i.rejected.reason}` : ""}
                        </span>
                      )}
                    </div>
                    <div className="ltr-nums text-base font-bold whitespace-nowrap">{fmt(i.total)}</div>
                  </label>
                );
              }),
            ];
          })}
        </div>
      </section>

      <aside className="rounded-2xl border border-gray-200 bg-white p-4 min-[900px]:sticky min-[900px]:top-3" data-testid="claim-summary">
        <h3 className="mb-2 text-base font-semibold">{replace ? `نسخة جديدة من ${replace.number}` : "المطالبة الجديدة"}</h3>
        {KINDS.map((k) => (
          <div key={k} className="flex justify-between gap-2 py-1 text-sm">
            <span>{SUM_LABEL[k]}</span>
            <span className="ltr-nums">{fmt(sum(k))}</span>
          </div>
        ))}
        {credits.unapplied > 0 && (
          <div className="flex justify-between gap-2 py-1 text-sm text-red-700">
            <span>دفعات أو إشعارات دائنة غير مطبقة</span>
            <span className="ltr-nums">({fmt(credits.unapplied)})</span>
          </div>
        )}
        {credits.advances > 0 && (
          <div className="flex justify-between gap-2 py-1 text-sm text-red-700">
            <span>دفعات مقدمة من العميل</span>
            <span className="ltr-nums">({fmt(credits.advances)})</span>
          </div>
        )}
        <div className="mt-1.5 flex justify-between gap-2 border-t border-gray-200 pt-2 text-lg font-bold">
          <span>المطلوب من العميل</span>
          <span className="ltr-nums" data-testid="claim-due">
            {fmt(due)}
          </span>
        </div>
        <p className="mt-1 mb-3 text-xs text-gray-500">
          <span className="ltr-nums">{chosen.length}</span> بند محدد · المبالغ بالريال شاملة الضريبة
        </p>
        {canSave && (
          <ActionForm action={saveClaimAction} resetOnSuccess={false}>
            <input type="hidden" name="customerId" value={customerId} />
            {replace && <input type="hidden" name="replaceId" value={replace.id} />}
            {chosen.map((i) => (
              <input key={i.key} type="hidden" name="keys" value={i.key} />
            ))}
            {chosen.length ? (
              <SubmitButton pendingLabel="جارٍ الحفظ…" className="w-full">
                {replace ? "حفظ النسخة الجديدة" : "حفظ المطالبة"}
              </SubmitButton>
            ) : (
              <button type="button" disabled className="w-full cursor-not-allowed rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white opacity-45">
                حدّد بنداً للمطالبة
              </button>
            )}
            {replace && (
              <Link href={`/claims?customer=${customerId}`} className="mt-1.5 block rounded-lg border border-gray-300 px-4 py-2 text-center text-sm text-gray-700 hover:bg-gray-50">
                تراجع عن التعديل
              </Link>
            )}
          </ActionForm>
        )}
      </aside>
    </div>
  );
}

/** اختيار العميل يعرض بنوده مباشرة (لا تواريخ). */
export function CustomerPicker({ options, value }: { options: QuickOption[]; value: string }) {
  const router = useRouter();
  const last = useRef(value);
  return (
    <label className="block w-full max-w-md">
      <span className="mb-1 block text-sm text-gray-600">العميل</span>
      <FormCombo
        name="customer"
        options={options}
        defaultValue={value}
        placeholder="اختر العميل"
        onChange={(v) => {
          if (v === last.current) return;
          last.current = v;
          router.push(v ? `/claims?customer=${v}` : "/claims");
        }}
      />
    </label>
  );
}
