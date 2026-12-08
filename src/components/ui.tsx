import type { ComponentProps, ReactNode } from "react";
import Link from "next/link";
import { DateInput } from "@/components/date-input";
import { BackButton, CrumbTitle } from "@/components/breadcrumb";
import { ScrollTable } from "@/components/scroll-table";
import { EmptyArt } from "@/components/empty-art";

export function PageHeader({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4 max-md:mb-5">
      <CrumbTitle title={title} />
      <div className="min-w-0">
        <BackButton />
        {/* على الجوال يظهر العنوان في رأس الشاشة نفسه، فلا يتكرر هنا */}
        <h1 className="flex items-center gap-3 text-2xl font-semibold text-brand-900 max-md:sr-only print:not-sr-only">
          <span className="h-7 w-1.5 rounded-full bg-brand-600" />
          {title}
        </h1>
        {description && <p className="mt-1.5 max-w-2xl ps-4.5 text-sm max-md:mt-0 max-md:ps-0 leading-relaxed text-gray-500">{description}</p>}
      </div>
      {children}
    </div>
  );
}

/** سهم صغير يشير للأمام (لليسار في العربية) بدل الحرف «←» بجانب الروابط. */
export function Chevron({ className = "size-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m15 6-6 6 6 6" />
    </svg>
  );
}

/**
 * الرابط الذي يفتح صفحة أخرى يظهر زراً صغيراً بإطار رفيع وخلفية فاتحة وسهم رمز لا حرف
 * (البند 7 من ملف المختبر 2026-12-08: «الكلمات التي بجانبها سهم تصبح أزراراً»). أي رابط جديد من هذا النوع يُبنى به.
 */
export function LinkButton({ href, children, className = "", prefetch }: { href: string; children: ReactNode; className?: string; prefetch?: boolean }) {
  return (
    <Link
      href={href}
      prefetch={prefetch}
      data-link-button
      className={`inline-flex items-center gap-1 rounded-lg border border-brand-600/25 bg-brand-50/70 px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-brand-700 transition hover:border-brand-600/50 hover:bg-brand-50 print:hidden ${className}`}
    >
      {children}
      <Chevron />
    </Link>
  );
}

export function Card({ title, children, className = "" }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 rounded-2xl border border-black/[0.06] bg-white p-5 shadow-[0_1px_2px_rgba(27,33,38,0.04),0_4px_16px_-8px_rgba(27,33,38,0.08)] transition-shadow duration-300 hover:shadow-[0_2px_4px_rgba(27,33,38,0.05),0_12px_28px_-12px_rgba(27,33,38,0.18)] ${className}`}>
      {title && <h2 className="mb-4 text-base font-semibold text-brand-900">{title}</h2>}
      {children}
    </section>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium text-gray-700">{label}</span>
      {children}
      {hint && <span className="text-xs text-gray-400">{hint}</span>}
    </label>
  );
}

const inputClass =
  "rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none transition focus:border-brand-600 focus:ring-3 focus:ring-brand-100";

export function Input(props: ComponentProps<"input">) {
  // الحقول اللاتينية (أسماء الدخول وكلمات المرور والرموز): لا تكبير تلقائي للحرف الأول ولا تصحيح على الجوال
  const latin = props.dir === "ltr" ? { autoCapitalize: "none", autoCorrect: "off", spellCheck: false } : {};
  if (props.type === "date") {
    const { value, defaultValue, onChange, ...rest } = props;
    delete rest.type;
    return (
      <DateInput
        {...rest}
        value={value as string | undefined}
        defaultValue={defaultValue as string | undefined}
        onChange={onChange ? (e) => onChange({ target: { value: e.target.value } } as never) : undefined}
        className={`${inputClass} ${props.className ?? ""}`}
      />
    );
  }
  return <input {...latin} {...props} className={`${inputClass} ${props.className ?? ""}`} />;
}

export function Select(props: ComponentProps<"select">) {
  return <select {...props} className={`${inputClass} ${props.className ?? ""}`} />;
}

const cssText = (v: string) => v.replace(/["\\\n]/g, " ");
const hashOf = (v: string) => {
  let h = 0;
  for (let i = 0; i < v.length; i++) h = (h * 31 + v.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};

/** جدول؛ على الجوال تتحول صفوفه إلى بطاقات وتحمل كل خلية عنوان عمودها. stack={false} لإبقائه جدولاً يُمرَّر أفقياً. */
export function Table({ head, children, stack = true }: { head: ReactNode[]; children: ReactNode; stack?: boolean }) {
  const labels = head.map((h) => (typeof h === "string" || typeof h === "number" ? String(h) : ""));
  const key = `t${hashOf(labels.join("|"))}`;
  const rules = labels
    .map((l, i) => (l ? `.${key} tbody>tr>td:nth-child(${i + 1})::before{content:"${cssText(l)}"}` : ""))
    .join("");
  return (
    <ScrollTable className="overflow-hidden rounded-2xl border border-black/[0.06] bg-white shadow-[0_4px_16px_-8px_rgba(27,33,38,0.08)]">
      {stack && rules && <style precedence="default" href={key}>{`@media screen and (max-width:767px){${rules}}`}</style>}
      <table className={`w-full text-sm ${stack ? `stack-table ${key}` : "sticky-first"}`}>
        <thead className="border-b border-gray-200 bg-[#f7faf9] text-gray-500">
          <tr>
            {head.map((h, i) => (
              // عمود «الخطوة التالية» أزرار لا بيانات، وخلاياه لا تُطبع (NextStepCell)، فلا يُطبع عنوانه
              <th key={i} className={`px-4 py-2.5 text-start text-xs font-medium whitespace-nowrap ${h === "الخطوة التالية" ? "print:hidden" : ""}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 [&>tr]:transition-colors [&>tr:hover]:bg-brand-50/60">{children}</tbody>
      </table>
    </ScrollTable>
  );
}

export function Td({ children, className = "" }: { children?: ReactNode; className?: string }) {
  return <td className={`px-4 py-2.5 ${className}`}>{children}</td>;
}

// شارة الحالة الموحدة. معنى كل لون ثابت في كل الشاشات (انظر ألوان st-* في globals.css):
// gray محايد (مسودة/ملغى)، blue معتمد ينتظر خطوته التالية أو جارٍ، amber ينتظر إجراءً،
// green مكتمل/مرحّل/مسدد، red مرفوض/متأخر/منتهٍ.
const BADGE_TONES = {
  gray: "bg-st-neutral-bg text-st-neutral-fg ring-st-neutral-dot/30 [--dot:var(--color-st-neutral-dot)]",
  blue: "bg-st-info-bg text-st-info-fg ring-st-info-dot/30 [--dot:var(--color-st-info-dot)]",
  amber: "bg-st-warn-bg text-st-warn-fg ring-st-warn-dot/40 [--dot:var(--color-st-warn-dot)]",
  green: "bg-st-ok-bg text-st-ok-fg ring-st-ok-dot/30 [--dot:var(--color-st-ok-dot)]",
  red: "bg-st-bad-bg text-st-bad-fg ring-st-bad-dot/30 [--dot:var(--color-st-bad-dot)]",
} as const;

export function Badge({ children, tone = "gray" }: { children: ReactNode; tone?: keyof typeof BADGE_TONES }) {
  return (
    <span className={`status-badge inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset ${BADGE_TONES[tone]}`}>
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-(--dot)" />
      {children}
    </span>
  );
}

/** سطر تنبيه حين تبلغ القائمة حدها الأقصى: الأقدم لا يظهر إلا بالتصفية. */
export function LimitRow({ cols, shown, limit }: { cols: number; shown: number; limit: number }) {
  if (shown < limit) return null;
  return (
    <tr>
      <td colSpan={cols} className="bg-amber-50 px-4 py-3 text-center text-xs text-amber-800">
        يظهر أحدث {limit} سجل فقط؛ استخدم البحث أو التاريخ للوصول إلى الأقدم
      </td>
    </tr>
  );
}

/** تنقل بين صفحات قائمة طويلة: «السابق / التالي» مع موضع المعروض من الكل. */
export function Pager({ page, size, total, hrefFor }: { page: number; size: number; total: number; hrefFor: (page: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1 && page <= 1) return null;
  const from = Math.min(total, (page - 1) * size + 1);
  const to = Math.min(total, page * size);
  const link = "rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-700 shadow-sm transition hover:bg-gray-50";
  const off = "rounded-lg border border-gray-200 px-3 py-1.5 text-sm text-gray-300";
  return (
    <nav className="mt-3 flex flex-wrap items-center justify-between gap-2 print:hidden" aria-label="الصفحات">
      <span className="text-xs text-gray-500">
        {total ? (
          <>
            المعروض <span className="ltr-nums">{from.toLocaleString("en")}–{to.toLocaleString("en")}</span> من <span className="ltr-nums">{total.toLocaleString("en")}</span>
          </>
        ) : (
          "لا شيء في هذه الصفحة"
        )}
      </span>
      <div className="flex items-center gap-2">
        {page > 1 ? <Link href={hrefFor(Math.min(page - 1, pages))} className={link}>→ السابق</Link> : <span className={off}>→ السابق</span>}
        <span className="text-sm text-gray-600">
          صفحة <span className="ltr-nums">{page}</span> من <span className="ltr-nums">{pages}</span>
        </span>
        {page < pages ? <Link href={hrefFor(page + 1)} className={link}>التالي ←</Link> : <span className={off}>التالي ←</span>}
      </div>
    </nav>
  );
}

export function EmptyRow({ cols, children }: { cols: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={cols} className="px-4 py-8 text-center text-gray-400">
        <EmptyArt />
        {children}
      </td>
    </tr>
  );
}
