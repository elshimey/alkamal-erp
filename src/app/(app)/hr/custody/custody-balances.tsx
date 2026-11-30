import Link from "next/link";
import { Card } from "@/components/ui";
import type { custodyAccountBalances } from "@/lib/purchases";
import { fmt } from "../ui";

type Row = Awaited<ReturnType<typeof custodyAccountBalances>>[number];

const WHO = { driver: "سائق", employee: "موظف", none: "غير مربوط بأحد" } as const;

/** أرصدة كل حسابات العهد 1105 بما فيها من انتهت خدمته وغير المربوط، ومجموعها = رصيد 1105 في الدفتر. */
export function CustodyBalances({ rows }: { rows: Row[] }) {
  if (!rows.length) return null;
  const total = Math.round(rows.reduce((t, r) => t + r.balance, 0) * 100) / 100;
  const odd = rows.filter((r) => (r.balance < 0 && r.who !== "driver") || r.who === "none" || (r.inactive && r.balance !== 0));
  return (
    <Card title="أرصدة حسابات العهد في الدفتر (1105)" className="mb-5">
      <ul className="grid gap-x-8 text-sm sm:grid-cols-2 xl:grid-cols-3">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 border-b border-gray-100 py-2">
            <span className="min-w-0">
              <Link href={`/reports/ledger?account=${r.id}`} className="hover:underline">
                {r.name}
              </Link>
              <span className="ms-2 text-[11px] text-gray-400">
                {r.code} · {WHO[r.who]}
                {r.inactive ? " · انتهت خدمته" : ""}
              </span>
            </span>
            <span className={`ltr-nums shrink-0 font-semibold ${r.balance < 0 ? "text-red-600" : "text-emerald-700"}`}>{fmt(r.balance)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-gray-500">
        المجموع <span className={`ltr-nums font-semibold ${total < 0 ? "text-red-600" : "text-gray-800"}`}>{fmt(total)}</span> = رصيد 1105 في ميزان المراجعة. الموجب نقد لدى الشخص، والسالب
        للموظف أو لحساب غير مربوط يعني أنه صُرف منه أكثر مما استلم (راجع كشف حسابه)، وللسائق أنه صرف من جيبه ويستحق تعويضاً.
        {odd.length > 0 && <span className="mt-1 block text-amber-700">يحتاج مراجعة: {odd.map((r) => r.name).join("، ")}.</span>}
      </p>
    </Card>
  );
}
