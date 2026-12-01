"use client";

import { useState } from "react";
import type { QuickOption } from "@/lib/quick-add-types";
import { AccountField } from "@/components/account-field";
import { PanelField } from "@/components/panel-ui";
import { Input, Select } from "@/components/ui";
import { fmt } from "@/lib/format";

type Tax = { value: string; label: string; rate: number };

import { NO_VAT } from "@/lib/vat-rate";

/**
 * نوع المصروف ← نوع الضريبة ← الإجمالي وحده (طلب أحمد 2026-12-01: لا خانة لمبلغ الضريبة).
 * الضريبة = المبلغ قبلها × نسبة النوع المختار، ويحسبها الخادم من النسبة نفسها (taxRate).
 */
export function ExpenseAmountFields({
  accounts,
  taxes,
  accountId,
  amount,
  vat,
}: {
  accounts: QuickOption[];
  taxes: Tax[];
  accountId?: number | null;
  amount?: string;
  vat?: string;
}) {
  const std = taxes.find((t) => t.rate === 15) ?? taxes[0];
  const zero = taxes.find((t) => t.rate === 0) ?? std;
  const labelOf = (id: string) => accounts.find((a) => a.value === id)?.label ?? "";
  const taxFor = (id: string) => (NO_VAT.test(labelOf(id)) ? zero : std);
  const [tax, setTax] = useState<Tax | undefined>(() => {
    const a = Number(amount) || 0;
    const v = Number(vat) || 0;
    if (a && v) return std;
    if (a && !v) return zero;
    return accountId ? taxFor(String(accountId)) : std;
  });
  const [amt, setAmt] = useState(amount ?? "");
  const a = Number(amt.replace(/,/g, "")) || 0;
  const rate = tax?.rate ?? 0;
  const vatVal = Math.round(a * rate) / 100;
  const total = a + vatVal;

  return (
    <>
      <PanelField label="نوع المصروف" required hint="حساب المصروف من الشجرة (ديزل، صيانة، رسوم…)، ويحدد نوع الضريبة">
        <AccountField name="accountId" options={accounts} defaultValue={accountId} required onChange={(v) => setTax(taxFor(v))} />
      </PanelField>
      <PanelField label="المبلغ قبل الضريبة" required>
        <Input name="amount" type="number" min={0.01} step="0.01" required dir="ltr" value={amt} onChange={(e) => setAmt(e.target.value)} className="w-full" />
      </PanelField>
      <PanelField label="نوع الضريبة" hint="يُقترح من نوع المصروف، والضريبة تُحسب منه وحدها">
        <Select value={tax?.value ?? ""} onChange={(e) => setTax(taxes.find((t) => t.value === e.target.value))} className="w-full">
          {taxes.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </Select>
      </PanelField>
      <input type="hidden" name="taxRate" value={String(rate)} />
      <div className="flex items-center justify-between rounded-lg bg-brand-50/60 px-3 py-2 text-sm" data-testid="expense-total">
        <span className="text-gray-600">
          الإجمالي بعد الضريبة
          {vatVal > 0 && <span className="ms-1 text-xs text-gray-500">(منها ضريبة <span className="ltr-nums">{fmt(vatVal)}</span>)</span>}
        </span>
        <b className="ltr-nums">{fmt(total)}</b>
      </div>
    </>
  );
}
