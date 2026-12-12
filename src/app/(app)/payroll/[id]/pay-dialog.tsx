"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { FormState } from "@/components/action-form";
import type { QuickOption } from "@/lib/quick-add-types";
import { toLatinDigits } from "@/lib/digits";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { AccountField } from "@/components/account-field";
import { DateInput } from "@/components/date-input";
import { Icon } from "@/components/icons";
import { boxes } from "@/components/row-selection";

import { PAY_FORM } from "./pay-form";
const EVENT = "payroll-pay-open";
export type PayRow = { employeeId: number; name: string; due: number; paid: number; left: number };

const money = (v: number) => v.toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const parse = (v: string) => Number(toLatinDigits(v).replace(/,/g, "")) || 0;

/** يفتح نافذة الصرف على موظفين محددين. */
export function PayButton({ ids, children, className = "" }: { ids: number[]; children: ReactNode; className?: string }) {
  return (
    <button type="button" onClick={() => window.dispatchEvent(new CustomEvent(EVENT, { detail: ids }))} className={className}>
      {children}
    </button>
  );
}

/** «صرف المحدد» في الشريط العائم: يقرأ الصفوف المحددة. */
export function PaySelected({ className = "" }: { className?: string }) {
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        const ids = boxes(PAY_FORM).filter((b) => b.checked).map((b) => Number(b.value));
        window.dispatchEvent(new CustomEvent(EVENT, { detail: ids }));
      }}
    >
      صرف المحدد
    </button>
  );
}

/** طباعة قسائم المحددين معاً. */
export function PrintSelected({ base, lines, className = "" }: { base: string; lines: Record<number, number>; className?: string }) {
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        const ids = boxes(PAY_FORM).filter((b) => b.checked).map((b) => lines[Number(b.value)]).filter(Boolean);
        if (ids.length) window.open(`${base}${ids.join(",")}&print=1`, "_blank");
      }}
    >
      طباعة قسائمهم
    </button>
  );
}

/**
 * نافذة الصرف (قرار أحمد 2026-12-11): لكل موظف خانة المبلغ معبأة برصيده كله (الرصيد السابق + صافي الشهر)،
 * ويُكتب مبلغ آخر إن تقرر صرف جزء فيُخصم من رصيده ما صُرف فقط ويبقى الباقي له.
 */
export function PayDialog({
  rows,
  action,
  accounts,
  moreAccounts,
  defaultDate,
  minDate,
}: {
  rows: PayRow[];
  action: (state: FormState, data: FormData) => Promise<FormState>;
  accounts: QuickOption[];
  moreAccounts: QuickOption[];
  defaultDate: string;
  minDate: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [ids, setIds] = useState<number[]>([]);
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  useEffect(() => {
    const open = (e: Event) => {
      const want = new Set((e as CustomEvent<number[]>).detail);
      const list = rows.filter((r) => want.has(r.employeeId) && r.left > 0);
      setIds(list.map((r) => r.employeeId));
      setAmounts(Object.fromEntries(list.map((r) => [r.employeeId, money(r.left)])));
      ref.current?.showModal();
    };
    window.addEventListener(EVENT, open);
    return () => window.removeEventListener(EVENT, open);
  }, [rows]);
  const close = () => ref.current?.close();
  const list = rows.filter((r) => ids.includes(r.employeeId));
  const total = list.reduce((t, r) => t + parse(amounts[r.employeeId] ?? "0"), 0);

  return (
    <dialog
      ref={ref}
      aria-label="صرف الرواتب"
      onClick={(e) => e.target === ref.current && close()}
      className="animate-rise m-auto max-h-[calc(100dvh-2rem)] w-[min(40rem,calc(100%-1.5rem))] overflow-y-auto rounded-2xl bg-white p-0 text-gray-800 shadow-2xl backdrop:bg-asphalt-900/50 backdrop:backdrop-blur-[2px]"
    >
      <div className="p-4 sm:p-5">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="font-display text-lg font-semibold text-brand-900">صرف الرواتب</h3>
          <button type="button" onClick={close} aria-label="إغلاق" className="rounded-lg p-1.5 text-gray-400 transition hover:bg-gray-100 hover:text-gray-700">
            <Icon name="close" className="size-5" />
          </button>
        </div>
        {list.length === 0 ? (
          <p className="rounded-lg bg-gray-50 px-3 py-3 text-sm text-gray-600">لا يوجد باقٍ للصرف للموظفين المحددين.</p>
        ) : (
          <ActionForm id={PAY_FORM} action={action} resetOnSuccess={false}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="mb-1 block text-xs font-medium text-gray-600">يُصرف من</span>
                <AccountField name="accountId" options={accounts} moreOptions={moreAccounts} required placeholder="الصندوق أو البنك" />
              </label>
              <label className="block text-sm">
                <span className="mb-1 block text-xs font-medium text-gray-600">تاريخ الصرف</span>
                <DateInput name="paymentDate" defaultValue={defaultDate} min={minDate} required />
              </label>
            </div>
            <div className="mt-4 overflow-hidden rounded-xl border border-gray-200">
              <div className="grid grid-cols-[minmax(0,1fr)_7.5rem] gap-2 bg-[#f7faf9] px-3 py-2 text-xs text-gray-500 sm:grid-cols-[minmax(0,1fr)_6.5rem_8rem_6.5rem]">
                <span>الموظف</span>
                <span className="max-sm:hidden">المستحق</span>
                <span>المبلغ المصروف</span>
                <span className="max-sm:hidden">يبقى له</span>
              </div>
              <ul className="divide-y divide-gray-100">
                {list.map((r) => {
                  const v = parse(amounts[r.employeeId] ?? "0");
                  const rest = Math.round((r.left - v) * 100) / 100;
                  return (
                    <li key={r.employeeId} className="grid grid-cols-[minmax(0,1fr)_7.5rem] items-center gap-2 px-3 py-2 text-sm sm:grid-cols-[minmax(0,1fr)_6.5rem_8rem_6.5rem]">
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{r.name}</span>
                        <span className="ltr-nums block text-[11px] whitespace-nowrap text-gray-500 sm:hidden">
                          الباقي {money(r.left)} · يبقى {money(rest)}
                        </span>
                        {r.paid > 0 && <span className="ltr-nums block text-[11px] whitespace-nowrap text-gray-500">صُرف قبل {money(r.paid)}</span>}
                      </span>
                      <span className="ltr-nums whitespace-nowrap text-gray-600 max-sm:hidden">{money(r.left)}</span>
                      <input
                        name={`amount_${r.employeeId}`}
                        inputMode="decimal"
                        dir="ltr"
                        required
                        aria-label={`المبلغ المصروف لـ ${r.name}`}
                        value={amounts[r.employeeId] ?? ""}
                        onChange={(e) => setAmounts((a) => ({ ...a, [r.employeeId]: e.target.value }))}
                        className={`w-full rounded-lg border px-2 py-1.5 text-end tabular-nums ${v > r.left + 0.001 || v <= 0 ? "border-red-400 bg-red-50" : "border-gray-300"}`}
                      />
                      <span className={`ltr-nums whitespace-nowrap max-sm:hidden ${rest < 0 ? "text-red-600" : "text-gray-600"}`}>{money(rest)}</span>
                    </li>
                  );
                })}
              </ul>
              <div className="flex items-center justify-between gap-2 border-t border-gray-200 bg-[#f7faf9] px-3 py-2 text-sm font-semibold">
                <span>الإجمالي ({list.length})</span>
                <span className="ltr-nums whitespace-nowrap text-brand-900">{money(total)}</span>
              </div>
            </div>
            <p className="mt-2 text-xs text-gray-500">المبلغ معبأ بالباقي له كله (رصيده السابق وصافي الشهر). اكتب مبلغاً أقل لصرف جزء، والباقي يبقى له ويُصرف لاحقاً.</p>
            <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-gray-100 pt-3">
              <button type="button" onClick={close} className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 transition hover:bg-gray-50">
                إلغاء
              </button>
              <SubmitButton pendingLabel="جارٍ الصرف…">صرف {money(total)}</SubmitButton>
            </div>
          </ActionForm>
        )}
        {list.length === 0 && (
          <div className="mt-4 flex justify-end border-t border-gray-100 pt-3">
            <button type="button" onClick={close} className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 transition hover:bg-gray-50">
              إلغاء
            </button>
          </div>
        )}
      </div>
    </dialog>
  );
}
