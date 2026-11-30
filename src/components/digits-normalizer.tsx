"use client";

import { useEffect } from "react";
import { toLatinDigits } from "@/lib/digits";

const SKIP = new Set(["checkbox", "radio", "file", "password", "hidden", "range", "color"]);

/**
 * يحوّل الأرقام العربية الهندية في أي خانة إلى 0-9 لحظة كتابتها أو لصقها، في كل الشاشات.
 * يعمل قبل React (الالتقاط على المستند) فتقرأ الخانات المتحكَّم بها القيمة المحوَّلة،
 * ويبقى المؤشر في مكانه لأن طول النص لا يتغير.
 */
export function DigitsNormalizer() {
  useEffect(() => {
    const onInput = (e: Event) => {
      const el = e.target;
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
      if (el instanceof HTMLInputElement && SKIP.has(el.type)) return;
      const v = el.value;
      const fixed = toLatinDigits(v);
      if (fixed === v) return;
      let start: number | null = null;
      let end: number | null = null;
      try {
        start = el.selectionStart;
        end = el.selectionEnd;
      } catch {}
      const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, fixed);
      try {
        if (start != null && end != null) el.setSelectionRange(start, end);
      } catch {}
    };
    // رسائل المتصفح عند خانة مطلوبة فارغة أو قيمة غير صحيحة بالعربي بدل «Please fill out this field.»
    const onInvalid = (e: Event) => {
      const el = e.target;
      if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) return;
      const v = el.validity;
      el.setCustomValidity(
        v.valueMissing
          ? el instanceof HTMLSelectElement || (el instanceof HTMLInputElement && ["checkbox", "radio"].includes(el.type))
            ? "اختر من القائمة؛ هذه الخانة مطلوبة"
            : "هذه الخانة مطلوبة"
          : v.typeMismatch
            ? el instanceof HTMLInputElement && el.type === "email"
              ? "اكتب بريداً صحيحاً مثل name@company.com"
              : "القيمة غير صحيحة"
            : v.rangeUnderflow
              ? `أقل قيمة مسموحة ${(el as HTMLInputElement).min}`
              : v.rangeOverflow
                ? `أكبر قيمة مسموحة ${(el as HTMLInputElement).max}`
                : v.patternMismatch || v.badInput || v.stepMismatch
                  ? "القيمة غير صحيحة؛ راجع ما كتبته"
                  : v.tooShort
                    ? `اكتب ${(el as HTMLInputElement).minLength} أحرف على الأقل`
                    : "",
      );
      // تُمسح بعد ظهور الرسالة: الخانة التي تُملأ برمجياً (القوائم والتقويم) لا تبقى «غير صالحة» بعد اختيارها
      setTimeout(() => el.setCustomValidity(""), 0);
    };
    document.addEventListener("input", onInput, true);
    document.addEventListener("invalid", onInvalid, true);
    return () => {
      document.removeEventListener("input", onInput, true);
      document.removeEventListener("invalid", onInvalid, true);
    };
  }, []);
  return null;
}
