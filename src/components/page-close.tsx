"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { confirmDiscard, useUnsavedGuard } from "./unsaved-guard";

// صفحات الإنشاء الكاملة (الجرد، قيد يومية، سند القبض): × في الزاوية و«إلغاء» و«رجوع»،
// وكلها تسأل قبل المغادرة إن كتب المستخدم شيئاً لم يُحفظ (البند 1 من ملف المختبر 2026-12-08).
let pageDirty = false;

/** يراقب الكتابة في نماذج الصفحة: أول تعديل يجعلها «لم تُحفظ»، فيسأل أي رابط قبل المغادرة. */
export function PageFormGuard() {
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    const mark = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (!t?.closest("main") || t.closest("[data-no-dirty], header, dialog")) return;
      pageDirty = true;
      setDirty(true);
    };
    document.addEventListener("input", mark, true);
    document.addEventListener("change", mark, true);
    return () => {
      document.removeEventListener("input", mark, true);
      document.removeEventListener("change", mark, true);
      pageDirty = false;
    };
  }, []);
  useUnsavedGuard(dirty);
  return null;
}

/** يُستدعى بعد حفظ ناجح قبل الانتقال، فلا يسأل عن تعديلات حُفظت فعلاً. */
export function clearPageDirty() {
  pageDirty = false;
}

/** زر «×» لإغلاق صفحة الإنشاء والعودة لقائمتها. */
export function PageCloseButton({ href, className = "" }: { href: string; className?: string }) {
  return (
    <Link
      href={href}
      aria-label="إغلاق"
      title="إغلاق"
      className={`flex size-9 shrink-0 items-center justify-center rounded-xl border border-gray-200 bg-white text-xl leading-none text-gray-500 shadow-sm transition hover:bg-gray-100 hover:text-asphalt-900 print:hidden ${className}`}
    >
      ×
    </Link>
  );
}

/** «إلغاء» يعود للقائمة، ويسأل أولاً إن كان في الصفحة تعديلات لم تُحفظ. */
export function PageCancelButton({ href, className = "rounded-lg px-3 py-2 text-sm text-gray-500 hover:bg-gray-100" }: { href: string; className?: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      className={className}
      onClick={async () => {
        if (!(await confirmDiscard(pageDirty))) return;
        pageDirty = false;
        router.push(href);
      }}
    >
      إلغاء
    </button>
  );
}
