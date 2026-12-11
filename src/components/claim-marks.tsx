import Link from "next/link";
import { fmtDate } from "@/lib/format";

type Mark = { claim_id: number; number: string; date: string; status: string; reject_reason: string | null };

/** «طولب بها في CLM-…» على صفحة الفاتورة والشحنة (قرار أحمد 2026-12-11)، والرفض بسببه، والملغاة رمادية. */
export function ClaimMarks({ marks, noun }: { marks: Mark[]; noun: "بها" | "به" }) {
  if (!marks.length) return null;
  return (
    <div data-testid="claim-marks" className="mb-3 flex flex-wrap gap-1.5 print:hidden">
      {marks.map((m, k) => {
        const tone = m.reject_reason ? "border-red-200 bg-red-50 text-red-700" : m.status === "sent" ? "border-sky-200 bg-sky-50 text-sky-800" : "border-gray-200 bg-gray-50 text-gray-500";
        const text = m.reject_reason ? `رفضها العميل في ${m.number}: ${m.reject_reason}` : m.status === "sent" ? `طولب ${noun} في ${m.number}` : `كانت في ${m.number} (ملغاة)`;
        return (
          <Link key={k} href={`/claims?open=${m.claim_id}`} className={`rounded-full border px-3 py-1 text-xs hover:underline ${tone}`}>
            {text} · <span className="ltr-nums">{fmtDate(m.date)}</span>
          </Link>
        );
      })}
    </div>
  );
}
