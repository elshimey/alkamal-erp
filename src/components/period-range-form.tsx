"use client";

import { useState, type ReactNode } from "react";

/**
 * نموذج «فترة مخصصة»: يمنع العرض إذا كان «من» بعد «إلى» برسالة واضحة بدل قلب الفترة بصمت
 * (ملاحظة المختبر 2026-12-04). الخادم يرفضها أيضاً (`resolvePeriod`) لمن يكتب الرابط يدوياً.
 */
export function PeriodRangeForm({ action, className, children }: { action: string; className?: string; children: ReactNode }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      action={action}
      className={className}
      onInput={() => setError(null)}
      onSubmit={(e) => {
        const f = e.currentTarget;
        const from = (f.elements.namedItem("from") as HTMLInputElement | null)?.value ?? "";
        const to = (f.elements.namedItem("to") as HTMLInputElement | null)?.value ?? "";
        if (from && to && from > to) {
          e.preventDefault();
          setError("تاريخ «من» بعد تاريخ «إلى». صحّح الفترة ثم اعرضها.");
        }
      }}
    >
      {children}
      {error && (
        <p role="alert" data-period-error className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}
    </form>
  );
}
