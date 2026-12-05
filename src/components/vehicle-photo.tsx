/** صورة المركبة المصغّرة: صورتها المرفوعة أو صورة فئتها (src/lib/photos.ts). */
export function VehiclePhoto({ src, size = "avatar" }: { src: string; size?: "avatar" | "row" }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- صورة صغيرة من public أو من /files
    <img src={src} alt="" loading="lazy" decoding="async" className={`${size === "row" ? "h-10 w-16 rounded-lg" : "size-10 rounded-xl"} shrink-0 bg-concrete object-cover ring-1 ring-brand-900/10 print:hidden`} />
  );
}
