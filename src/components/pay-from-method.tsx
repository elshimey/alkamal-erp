"use client";

import { useEffect, useRef } from "react";

/**
 * يجعل «الطريقة» تتبع «يُسدد من»: صندوق أو عهدة ← «نقداً»، وبنك ← «تحويل» (ملاحظة العميل التجريبي، الجولة 4).
 * يوضع داخل النموذج نفسه، ويبقى تغيير الطريقة يدوياً ممكناً بعد اختيار الحساب.
 */
export function PayMethodFollows({ account, method, bankIds }: { account: string; method: string; bankIds: number[] }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const onChange = (e: Event) => {
      const t = e.target as HTMLInputElement;
      if (t.name !== account || !t.value) return;
      const sel = form.elements.namedItem(method);
      if (!(sel instanceof HTMLSelectElement)) return;
      const want = bankIds.includes(Number(t.value)) ? "transfer" : "cash";
      if ([...sel.options].some((o) => o.value === want)) sel.value = want;
    };
    form.addEventListener("change", onChange);
    return () => form.removeEventListener("change", onChange);
  }, [account, method, bankIds]);
  return <span ref={ref} hidden />;
}
