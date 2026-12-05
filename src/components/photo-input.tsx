"use client";

import { useRef, useState } from "react";
import { canvasToCompressed } from "@/lib/image-encode";

/**
 * رفع صورة اختيارية (المركبة، السائق، شريط الرئيسية): تُضغط في المتصفح قبل الإرسال،
 * وتظهر معاينتها فوراً، و«إزالة الصورة» يعيد الصورة الافتراضية. ترسل `name` و`nameRemove`.
 */
export function PhotoInput({ name = "photo", current, fallback, initials, wide = false, maxSide = 1280 }: { name?: string; current?: string | null; fallback?: string; initials?: string; wide?: boolean; maxSide?: number }) {
  const [preview, setPreview] = useState<string | null>(null);
  const [data, setData] = useState("");
  const [removed, setRemoved] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const shown = preview ?? (removed ? null : current) ?? fallback;
  const custom = !!preview || (!!current && !removed);

  const pick = async (file: File | undefined) => {
    setError("");
    if (!file) return;
    if (!file.type.startsWith("image/")) return setError("اختر صورة");
    setBusy(true);
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bmp.width * scale);
      canvas.height = Math.round(bmp.height * scale);
      canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const url = canvasToCompressed(canvas, 0.8);
      setData(url);
      setPreview(url);
      setRemoved(false);
    } catch {
      setError("تعذّرت قراءة الصورة");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      {shown ? (
        // eslint-disable-next-line @next/next/no-img-element -- معاينة محلية أو صورة مرفقة
        <img src={shown} alt="" className={`${wide ? "aspect-[12/5] w-64" : initials !== undefined ? "size-20" : "aspect-[16/9] w-40"} rounded-xl bg-concrete object-cover ring-1 ring-brand-900/10`} />
      ) : (
        <span className="grid size-20 place-items-center rounded-xl bg-brand-50 font-display text-2xl font-semibold text-brand-700 ring-1 ring-brand-900/10">{initials || "؟"}</span>
      )}
      <div className="flex flex-col items-start gap-1.5 text-sm">
        <label className="cursor-pointer rounded-full border border-brand-600/40 bg-brand-50 px-3.5 py-1.5 font-semibold text-brand-700 transition hover:bg-brand-100">
          {busy ? "جارٍ التجهيز…" : custom ? "تغيير الصورة" : "رفع صورة"}
          <input ref={fileRef} type="file" accept="image/*" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} />
        </label>
        {custom && (
          <button
            type="button"
            onClick={() => {
              setPreview(null);
              setData("");
              setRemoved(true);
            }}
            className="text-xs text-gray-500 underline-offset-2 hover:text-red-600 hover:underline"
          >
            إزالة الصورة (تعود الصورة الافتراضية)
          </button>
        )}
        <span className="text-xs text-gray-400">اختيارية، وتُضغط قبل الرفع</span>
        {error && <span className="text-xs text-red-600">{error}</span>}
      </div>
      <input type="hidden" name={name} value={data} />
      <input type="hidden" name={`${name}Remove`} value={removed && !data ? "1" : ""} />
    </div>
  );
}
