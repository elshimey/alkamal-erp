"use client";

import { useState } from "react";
import { Field, Input } from "@/components/ui";

// العمر الإنتاجي بالسنوات أو نسبة الإهلاك السنوية: يكتب المستخدم أيهما فيُحسب الآخر (قرار أحمد 2026-12-08).
// 5 سنوات = 20%، و12.5% = 8 سنوات. الخادم يحسب العمر بالأشهر من الخانة المكتوبة (lifeMonthsFrom).
const clean = (v: string) => Number(v.replace(/,/g, "")) || 0;
const show = (v: number) => (v > 0 ? String(Math.round(v * 100) / 100) : "");

export function LifeRateFields({ defaultYears = 5 }: { defaultYears?: number }) {
  const [years, setYears] = useState(String(defaultYears));
  const [rate, setRate] = useState(show(100 / defaultYears));
  return (
    <>
      <Field label="العمر الإنتاجي (سنوات)" hint="أو اكتب النسبة فيُحسب العمر">
        <Input
          name="lifeYears"
          inputMode="decimal"
          value={years}
          onChange={(e) => {
            setYears(e.target.value);
            const y = clean(e.target.value);
            setRate(show(y > 0 ? 100 / y : 0));
          }}
        />
      </Field>
      <Field label="نسبة الإهلاك السنوية %" hint="أو اكتب العمر فتُحسب النسبة">
        <Input
          name="ratePct"
          inputMode="decimal"
          value={rate}
          onChange={(e) => {
            setRate(e.target.value);
            const r = clean(e.target.value);
            setYears(show(r > 0 ? 100 / r : 0));
          }}
        />
      </Field>
    </>
  );
}
