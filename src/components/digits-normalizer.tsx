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
    document.addEventListener("input", onInput, true);
    return () => document.removeEventListener("input", onInput, true);
  }, []);
  return null;
}
