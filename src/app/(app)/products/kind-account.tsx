"use client";

import { useState } from "react";
import type { QuickOption } from "@/lib/quick-add-types";
import { AccountField } from "@/components/account-field";
import { Field, Input, Select } from "@/components/ui";

const HINT = {
  stock: "مخزني: يدخل المستودع بالكمية والتكلفة، وحسابه حساب المخزون (1110 افتراضياً)",
  service: "خدمة: لا مستودع لها، وتُحمَّل مصروفاً مباشرة على حسابها (5107 افتراضياً)",
} as const;

/** النوع والحساب معاً: الحسابات المعروضة تتبع النوع، وتغيير النوع يعيد الحساب للافتراضي. */
export function KindAccountFields({
  kind: initial = "stock",
  accountId,
  stockAccounts,
  serviceAccounts,
}: {
  kind?: "stock" | "service";
  accountId?: number | null;
  stockAccounts: QuickOption[];
  serviceAccounts: QuickOption[];
}) {
  const [kind, setKind] = useState(initial);
  return (
    <>
      <Field label="النوع" hint={HINT[kind]}>
        <Select name="kind" value={kind} onChange={(e) => setKind(e.target.value === "service" ? "service" : "stock")}>
          <option value="stock">صنف مخزني</option>
          <option value="service">خدمة (غير مخزني)</option>
        </Select>
      </Field>
      <Field label="الحساب" hint={kind === "stock" ? "حساب مخزون، فارغ = 1110 المخزون" : "حساب مصروف أو تكلفة، فارغ = 5107 الصيانة"}>
        <AccountField
          key={kind}
          name="accountId"
          options={kind === "stock" ? stockAccounts : serviceAccounts}
          defaultValue={kind === initial ? accountId : ""}
          placeholder="الافتراضي (أو اختر حساباً)"
        />
      </Field>
    </>
  );
}

/** الفئة: قائمة بالفئات المستخدمة و«+ فئة جديدة» تفتح خانة كتابة. */
export function CategoryField({ value = "", categories }: { value?: string; categories: string[] }) {
  const [adding, setAdding] = useState(false);
  const [cat, setCat] = useState(value);
  if (adding || categories.length === 0)
    return (
      <Field label="الفئة" hint={categories.length ? undefined : "اكتب أول فئة (زيوت، فلاتر، إطارات…)"}>
        <div className="flex gap-2">
          <Input name="category" autoFocus={adding} defaultValue={adding ? "" : cat} placeholder="اسم الفئة الجديدة" className="min-w-0 flex-1" />
          {adding && (
            <button type="button" onClick={() => setAdding(false)} className="rounded-lg border border-gray-300 px-2 text-xs text-gray-600 hover:bg-gray-50">
              القائمة
            </button>
          )}
        </div>
      </Field>
    );
  return (
    <Field label="الفئة">
      <Select
        name="category"
        value={cat}
        onChange={(e) => (e.target.value === "__new" ? setAdding(true) : setCat(e.target.value))}
      >
        <option value="">دون فئة</option>
        {categories.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
        <option value="__new">+ إضافة فئة جديدة</option>
      </Select>
    </Field>
  );
}
