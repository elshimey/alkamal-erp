import { sql } from "drizzle-orm";
import type { Db, Tx } from "@/db";
import * as s from "@/db/schema";

export type PickRow = { id: number; code: string; nameAr: string; currencyCode?: string | null };

/**
 * يحوّل صفوف حسابات إلى خيارات منتقي الحسابات الموحد: الاسم، ورقمه بجانبه، ومجمّعة تحت حسابها الأب
 * (عنوان المجموعة اسم الأب ورقمه). يُستخدم في كل خانة حساب في البرنامج.
 */
export async function accountPickOptions(db: Db | Tx, rows: PickRow[]) {
  const heads = await db.select({ code: s.accounts.code, nameAr: s.accounts.nameAr }).from(s.accounts).where(sql`${s.accounts.level} < 4`);
  const names = new Map(heads.map((h) => [h.code, h.nameAr]));
  // الصناديق والبنوك والعهد: رصيدها الحالي بجانب اسمها في القائمة (قبل اختيار «يُصرف من»)
  const cashIds = rows.filter((r) => /^110[125]/.test(r.code) && r.code.length > 4).map((r) => r.id);
  const balances = new Map<number, number>();
  if (cashIds.length) {
    const bal = (await db.execute(sql`
      select l.account_id as id, sum(l.debit - l.credit)::float8 as bal
      from journal_lines l
      where l.account_id in (${sql.join(cashIds.map((id) => sql`${id}`), sql`, `)})
        and exists (select 1 from journal_entries e where e.id = l.entry_id and e.status = 'posted')
      group by l.account_id`)) as unknown as { id: number; bal: number }[];
    for (const b of bal) balances.set(Number(b.id), Math.round(Number(b.bal) * 100) / 100);
  }
  return [...rows]
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((r) => {
      const parent = parentCode(r.code);
      return {
        value: String(r.id),
        label: r.currencyCode && r.currencyCode !== "SAR" ? `${r.nameAr} (${r.currencyCode})` : r.nameAr,
        code: r.code,
        group: parent ? (names.get(parent) ?? parent) : undefined,
        groupCode: parent || undefined,
        ...(cashIds.includes(r.id) ? { balance: balances.get(r.id) ?? 0 } : {}),
      };
    });
}

/** رقم الحساب الأب من رقم الحساب (1 ← 11 ← 1101 ← 110101). */
export const parentCode = (code: string) => (code.length > 4 ? code.slice(0, 4) : code.length > 2 ? code.slice(0, 2) : code.length > 1 ? code.slice(0, 1) : "");

