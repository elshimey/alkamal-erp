import { and, eq, sql } from "drizzle-orm";
import type { Db, Tx } from "@/db";
import * as s from "@/db/schema";
import { AsyncLocalStorage } from "node:async_hooks";
import { NEG_CONFIRM, NEG_COOKIE, type NegMode } from "@/lib/neg-confirm";

// خدمة القيود: كل وحدة (الشحنة، الفاتورة، السند...) تنشئ قيدها من هنا.
// قاعدة البيانات تتحقق من التوازن والترحيل مرة أخرى (drizzle/0001_ledger_integrity.sql).

export interface LineInput {
  accountId: number;
  debit?: number;
  credit?: number;
  currencyCode?: string;
  exchangeRate?: number;
  description?: string;
  costCenterId?: number | null;
  partyId?: number | null;
  taxCodeId?: number | null;
  driverId?: number | null;
  waybillId?: number | null;
}

export interface EntryInput {
  entryDate: string;
  description?: string;
  source?: { type: string; id: number };
  lines: LineInput[];
  post?: boolean;
  userId?: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** تحقق مبدئي برسائل واضحة قبل الوصول لقاعدة البيانات. */
export function validateLines(lines: LineInput[]): string[] {
  const errors: string[] = [];
  if (lines.length < 2) errors.push("القيد يحتاج سطرين على الأقل");
  let debit = 0;
  let credit = 0;
  lines.forEach((l, i) => {
    const d = l.debit ?? 0;
    const c = l.credit ?? 0;
    const rate = l.exchangeRate ?? 1;
    if (d < 0 || c < 0) errors.push(`السطر ${i + 1}: لا يُقبل مبلغ سالب`);
    if ((d === 0) === (c === 0)) errors.push(`السطر ${i + 1}: أدخل مديناً أو دائناً (واحداً فقط)`);
    if (rate <= 0) errors.push(`السطر ${i + 1}: سعر الصرف غير صالح`);
    if ((l.currencyCode ?? "SAR") === "SAR" && rate !== 1) errors.push(`السطر ${i + 1}: سعر صرف الريال يجب أن يكون 1`);
    debit += round2(d * rate);
    credit += round2(c * rate);
  });
  if (round2(debit) !== round2(credit)) {
    errors.push(`القيد غير متوازن: المدين ${round2(debit).toFixed(2)} والدائن ${round2(credit).toFixed(2)}`);
  }
  return errors;
}

/** الرقم التالي لنوع مستند في سنة، مثل JE-2026-000001. يقفل السطر حتى نهاية المعاملة. */
export async function nextDocumentNumber(tx: Tx | Db, docType: string, prefix: string, year: number) {
  const [row] = await tx
    .insert(s.numberSequences)
    .values({ docType, year, prefix, nextNumber: 2 })
    .onConflictDoUpdate({
      target: [s.numberSequences.docType, s.numberSequences.year],
      set: { nextNumber: sql`${s.numberSequences.nextNumber} + 1` },
    })
    .returning({ issued: sql<number>`${s.numberSequences.nextNumber} - 1`, prefix: s.numberSequences.prefix });
  return `${row.prefix}-${year}-${String(row.issued).padStart(6, "0")}`;
}

export async function createJournalEntry(db: Db, input: EntryInput) {
  return db.transaction((tx) => createJournalEntryTx(tx, input));
}

/** ينشئ القيد داخل معاملة قائمة، ليُحفظ مع المستند المصدر أو يُلغى معه. */
export async function createJournalEntryTx(tx: Tx, input: EntryInput) {
  const errors = validateLines(input.lines);
  if (errors.length) throw new LedgerError(errors);
  {
    const year = Number(input.entryDate.slice(0, 4));
    const number = await nextDocumentNumber(tx, "journal_entry", "JE", year);
    const [entry] = await tx
      .insert(s.journalEntries)
      .values({
        number,
        entryDate: input.entryDate,
        description: input.description,
        sourceType: input.source?.type,
        sourceId: input.source?.id,
        createdBy: input.userId,
      })
      .returning({ id: s.journalEntries.id, number: s.journalEntries.number });
    await tx.insert(s.journalLines).values(
      input.lines.map((l, i) => ({
        entryId: entry.id,
        lineNo: i + 1,
        accountId: l.accountId,
        debit: String(l.debit ?? 0),
        credit: String(l.credit ?? 0),
        currencyCode: l.currencyCode ?? "SAR",
        exchangeRate: String(l.exchangeRate ?? 1),
        description: l.description,
        costCenterId: l.costCenterId ?? null,
        partyId: l.partyId ?? null,
        taxCodeId: l.taxCodeId ?? null,
        driverId: l.driverId ?? null,
        waybillId: l.waybillId ?? null,
      })),
    );
    if (input.post) {
      await tx
        .update(s.journalEntries)
        .set({ status: "posted", approvedBy: input.userId })
        .where(eq(s.journalEntries.id, entry.id));
      await guardNegativeCash(tx, input.lines);
    }
    return entry;
  }
}

const confirmStore = new AsyncLocalStorage<NegMode>();
/** يشغّل عملية بوضع تأكيد محدد دون ملف المتصفح (الاختبارات والعمليات من الخادم). */
export const withConfirmMode = <T>(mode: NegMode, fn: () => Promise<T>) => confirmStore.run(mode, fn);

/** وضع التأكيد للطلب الحالي (يضعه النموذج المفتوح فقط؛ خارج طلب أو دونه لا فحص): «ask» يسأل قبل الحفظ. */
export async function negMode() {
  const forced = confirmStore.getStore();
  if (forced) return forced;
  try {
    const { cookies } = await import("next/headers");
    return (await cookies()).get(NEG_COOKIE)?.value;
  } catch {
    return undefined;
  }
}

const fmt2 = (n: number) => (n < 0 ? "-" : "") + Math.abs(n).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * الدفع من نافذة (وضع «ask» أو «yes») الذي يجعل صندوقاً أو بنكاً (1101، 1102) بالسالب يُمنع، وعهدة موظف
 * (1105 غير المربوطة بسائق) تحتاج تأكيداً (وضع «ask»). عهدة السائق تُستثنى: سالبها معناه أنه صرف من جيبه ويستحق تعويضاً.
 */
async function guardNegativeCash(tx: Tx, lines: LineInput[]) {
  const credited = [...new Set(lines.filter((l) => (l.credit ?? 0) > 0).map((l) => l.accountId))];
  if (!credited.length) return;
  const mode = await negMode();
  if (mode !== "ask" && mode !== "yes") return;
  const rows = (await tx.execute(sql`
    select a.id, a.code, a.name_ar, coalesce(sum(l.debit - l.credit), 0)::float8 as bal
    from accounts a
    left join journal_lines l on l.account_id = a.id and exists (select 1 from journal_entries e where e.id = l.entry_id and e.status = 'posted')
    where a.id in (${sql.join(credited.map((id) => sql`${id}`), sql`, `)})
      and (a.code like '1101%' or a.code like '1102%' or a.code like '1105%')
      and not exists (select 1 from drivers d where d.custody_account_id = a.id)
    group by a.id, a.code, a.name_ar`)) as unknown as { id: number; code: string; name_ar: string; bal: number }[];
  const neg = rows.filter((r) => Number(r.bal) < -0.005);
  if (!neg.length) return;
  const effectOf = (id: number) => lines.filter((l) => l.accountId === id).reduce((t, l) => t + (l.debit ?? 0) - (l.credit ?? 0), 0);
  // الصندوق والبنك لا يصيران سالبين: منع دون تجاوز (قرار أحمد 2026-12-01 بعد ملاحظة العميل التجريبي 18)؛ العهدة تبقى بالتأكيد
  const cash = neg.filter((r) => /^110[12]/.test(r.code));
  if (cash.length) {
    const lines2 = cash.map((r) => `«${r.name_ar}» (${r.code}): رصيده الآن ${fmt2(round2(Number(r.bal) - effectOf(Number(r.id))))} وسيصبح ${fmt2(Number(r.bal))}`);
    throw new Error(`${lines2.join("\n")}.\nلا يُحفظ دفع يجعل الصندوق أو البنك بالسالب: سجّل الإيداع أو التحويل إليه أولاً، أو اختر حساباً آخر أو مبلغاً أقل.`);
  }
  if (mode !== "ask") return;
  const msgs = neg.map((r) => {
    const after = Number(r.bal);
    const effect = lines.filter((l) => l.accountId === Number(r.id)).reduce((t, l) => t + (l.debit ?? 0) - (l.credit ?? 0), 0);
    return `«${r.name_ar}» (${r.code}): رصيده الآن ${fmt2(round2(after - effect))} وسيصبح ${fmt2(after)} بعد هذا الحفظ`;
  });
  throw new Error(`${NEG_CONFIRM}${msgs.join("\n")}.\nالرصيد لا يكفي؛ هل تريد الحفظ رغم ذلك؟`);
}

/** إلغاء قيد مستند (الإرجاع لمسودة): يُرجَع القيد لمسودة ثم يُحذف. الفترة المقفلة تمنع ذلك. */
export async function deleteEntryTx(tx: Tx, entryId: number) {
  await tx.update(s.journalEntries).set({ status: "draft" }).where(and(eq(s.journalEntries.id, entryId), eq(s.journalEntries.status, "posted")));
  await tx.delete(s.journalEntries).where(eq(s.journalEntries.id, entryId));
}

export class LedgerError extends Error {
  constructor(public readonly errors: string[]) {
    super(errors.join("\n"));
  }
}
