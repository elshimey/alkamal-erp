"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * يعيد جلب الصفحة من الخادم حين يعود المستخدم إليها (من تبويب آخر أو بزر الرجوع)، فما يُحسب في الخادم
 * مثل موانع اعتماد الشحنة يتحدث بعد إنشاء العقد أو تجديد الوثيقة دون إعادة تحميل يدوية.
 */
export function RefreshOnReturn() {
  const router = useRouter();
  useEffect(() => {
    let last = Date.now();
    const again = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 2000) return;
      last = Date.now();
      router.refresh();
    };
    const onShow = (e: PageTransitionEvent) => e.persisted && router.refresh();
    document.addEventListener("visibilitychange", again);
    window.addEventListener("focus", again);
    window.addEventListener("pageshow", onShow);
    router.refresh();
    return () => {
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("focus", again);
      window.removeEventListener("pageshow", onShow);
    };
  }, [router]);
  return null;
}
