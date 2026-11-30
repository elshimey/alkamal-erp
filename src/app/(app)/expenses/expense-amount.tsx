"use client";

import { useState } from "react";
import type { QuickOption } from "@/lib/quick-add-types";
import { AccountField } from "@/components/account-field";
import { PanelField } from "@/components/panel-ui";
import { Input, Select } from "@/components/ui";
import { fmt } from "@/lib/format";

type Tax = { value: string; label: string; rate: number };

// أنواع مصروفات لا ضريبة عليها في الغالب (رسوم حكومية، رواتب، تأمين، غرامات، تمويل، إهلاك…)
const NO_VAT = /رسوم|حكومي|رواتب|راتب|أجور|بدل|تأمين|تأمينات|مخالف|غرام|جزاء|تمويل|فوائد|فائدة|إهلاك|زكاة|عمولة|مكافأة|إقامة|جواز|تأشير/;

/**
 * نوع المصروف ← نوع الضريبة ← الضريبة والإجمالي وحدهما (مثل فاتورة المورد).
 * الضريبة تُحسب من المبلغ ونسبة النوع، ويمكن تعديل مبلغها يدوياً إن اختلف الإيصال.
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
  const [init] = useState(() => {
    const a = Number(amount) || 0;
    const v = Number(vat) || 0;
    const match = a && v ? taxes.find((t) => Math.abs((a * t.rate) / 100 - v) < 0.02) : undefined;
    const t = match ?? (a && !v ? zero : accountId ? taxFor(String(accountId)) : std);
    // ضريبة محفوظة لا تطابق أي نسبة تبقى كما كُتبت
    return { tax: t, vat: a && v && !match ? String(v) : null };
  });
  const [tax, setTax] = useState<Tax | undefined>(init.tax);
  const [amt, setAmt] = useState(amount ?? "");
  const [manualVat, setManualVat] = useState<string | null>(init.vat);
  const a = Number(amt.replace(/,/g, "")) || 0;
  const autoVat = Math.round(a * (tax?.rate ?? 0)) / 100;
  const vatVal = manualVat ?? (autoVat ? autoVat.toFixed(2) : "");
  const total = a + (Number(vatVal) || 0);

  return (
    <>
      <PanelField label="نوع المصروف" required hint="حساب المصروف من الشجرة (ديزل، صيانة، رسوم…)، ويحدد نوع الضريبة">
        <AccountField
          name="accountId"
          options={accounts}
          defaultValue={accountId}
          required
          onChange={(v) => {
            setTax(taxFor(v));
            setManualVat(null);
          }}
        />
      </PanelField>
      <PanelField label="المبلغ قبل الضريبة" required>
        <Input name="amount" type="number" min={0.01} step="0.01" required dir="ltr" value={amt} onChange={(e) => setAmt(e.target.value)} className="w-full" />
      </PanelField>
      <PanelField label="نوع الضريبة" hint="يُقترح من نوع المصروف، ويمكن تغييره">
        <Select
          value={tax?.value ?? ""}
          onChange={(e) => {
            setTax(taxes.find((t) => t.value === e.target.value));
            setManualVat(null);
          }}
          className="w-full"
        >
          {taxes.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </Select>
      </PanelField>
      <PanelField label="الضريبة" hint="تُحسب وحدها؛ عدّلها فقط إن اختلفت في الإيصال">
        <Input name="vat" type="number" min={0} step="0.01" dir="ltr" placeholder="0" value={vatVal} onChange={(e) => setManualVat(e.target.value)} className="w-full" />
      </PanelField>
      <div className="flex items-center justify-between rounded-lg bg-brand-50/60 px-3 py-2 text-sm">
        <span className="text-gray-600">الإجمالي بعد الضريبة</span>
        <b className="ltr-nums">{fmt(total)}</b>
      </div>
    </>
  );
}
