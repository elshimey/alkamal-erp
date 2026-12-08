"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { FLASH_COOKIE } from "@/lib/flash";
import { toast } from "./toast";

function showFlash() {
  const raw = document.cookie.split("; ").find((c) => c.startsWith(`${FLASH_COOKIE}=`));
  if (!raw) return;
  document.cookie = `${FLASH_COOKIE}=; path=/; max-age=0; samesite=lax`;
  let msg = "";
  try {
    msg = decodeURIComponent(raw.slice(FLASH_COOKIE.length + 1));
  } catch {
    return;
  }
  if (msg) toast(msg);
}

/**
 * يعرض رسالة الإجراء الذي انتهى بتحويل (`setFlash`) مرة واحدة ثم يمسحها. التحويل قد يبقى في المسار نفسه
 * (من `/invoices?open=5` إلى `/invoices`)، فيُفحص الملف أيضاً كل ثانية؛ القراءة محلية بلا طلب للخادم.
 */
export function FlashToast() {
  const path = usePathname();
  useEffect(() => {
    showFlash();
    const t = window.setInterval(showFlash, 1000);
    return () => window.clearInterval(t);
  }, [path]);
  return null;
}
