"use client";

import { useState } from "react";
import type { QuickOption } from "@/lib/quick-add-types";
import { AccountField } from "@/components/account-field";
import { FormCombo } from "@/components/form-combo";
import { PanelField } from "@/components/panel-ui";

/**
 * الجهة الدائنة أولاً ثم حسابها: اختيار الجهة يقترح حساب ذمتها حسب دورها (المورد 2101، الناقل 2102،
 * المحطة 2103، الورشة 2104، المخلص 2105)، والافتراضي الذمم الدائنة التجارية 2101. الحساب يبقى قابلاً للتغيير
 * من الشجرة (قرض بنكي 2114 أو 2201، دائن شخصي…). الترتيب شكل فقط، والحفظ والقيود كما هي.
 */
export function CreditorFields({
  parties,
  accounts,
  suggested,
  fallback,
}: {
  parties: QuickOption[];
  accounts: QuickOption[];
  /** رقم الجهة ← رقم حساب ذمتها المقترح */
  suggested: Record<string, string>;
  fallback: string;
}) {
  const [acct, setAcct] = useState(fallback);
  const [ver, setVer] = useState(0);
  return (
    <>
      <PanelField label="الجهة الدائنة" hint="لمن ندفع الأقساط: البنك أو المورد أو الشخص. اختيارها يقترح حسابها">
        <FormCombo
          name="partyId"
          options={parties}
          create="supplier"
          onChange={(v) => {
            setAcct(suggested[v] ?? fallback);
            setVer((n) => n + 1);
          }}
        />
      </PanelField>
      <PanelField label="حساب الدائن" required hint="الحساب الذي فيه الدين في الشجرة. الافتراضي الذمم الدائنة التجارية، وللقرض البنكي 2114 أو 2201">
        <AccountField key={ver} name="accountId" options={accounts} defaultValue={acct} onChange={setAcct} scope="2114,2201,2101" required />
      </PanelField>
    </>
  );
}
