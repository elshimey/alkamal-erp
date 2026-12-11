"use client";

import { useState, type ReactNode } from "react";

/**
 * نص طويل (البيان) في صف جدول على سطر واحد (طلب أحمد 2026-12-11: البيان كان ينزل كلمة كلمة فلا يُقرأ التقرير).
 * يُقص بنقاط ويظهر كاملاً عند المرور عليه، والنقر (أو اللمس على الجوال) يفتحه كاملاً في مكانه ويطويه.
 * على الورق يُطبع كاملاً ملتفاً.
 */
export function MemoText({ text, children, className = "" }: { text: string | null | undefined; children?: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const t = (text ?? "").trim();
  if (!t && !children) return null;
  return (
    <span
      role={t ? "button" : undefined}
      tabIndex={t ? 0 : undefined}
      title={open || !t ? undefined : t}
      aria-expanded={t ? open : undefined}
      data-memo=""
      onClick={() => t && setOpen((o) => !o)}
      onKeyDown={(e) => {
        if (t && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          setOpen((o) => !o);
        }
      }}
      className={`block max-w-[16rem] cursor-pointer md:max-w-[26rem] print:max-w-none print:cursor-auto print:overflow-visible print:whitespace-normal ${
        open ? "whitespace-normal" : "truncate"
      } ${className}`}
    >
      {t}
      {children}
    </span>
  );
}
