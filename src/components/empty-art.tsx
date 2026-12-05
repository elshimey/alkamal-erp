/**
 * صورة الصفحة الفارغة (الهوية «الشكل ج»، سياسة الصور: صور ثابتة للدخول والصفحات الفارغة).
 * صورة صغيرة واحدة من public تُحمَّل عند ظهورها وتحفظها المتصفحات، ولا تُطبع.
 */
export const EMPTY_PHOTO = "/images/empty-road.webp";

export function EmptyArt({ className = "" }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={EMPTY_PHOTO}
      alt=""
      aria-hidden
      data-empty-art
      loading="lazy"
      decoding="async"
      className={`mx-auto mb-3 h-20 w-36 rounded-2xl object-cover opacity-90 ring-1 ring-black/5 print:hidden ${className}`}
    />
  );
}
