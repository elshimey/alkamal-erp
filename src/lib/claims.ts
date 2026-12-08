import { desc, eq } from "drizzle-orm";
import { sql } from "drizzle-orm";
import type { Db, Tx } from "@/db";
import * as s from "@/db/schema";
import type { ClaimCharge, ClaimItem, ClaimSnapshot } from "@/data/claims";
import { nextDocumentNumber } from "@/lib/ledger";
import { round2 } from "@/lib/invoice-posting";
import { rateOn } from "@/lib/waybills";

// المطالبة المالية (ملف المختبر 2026-12-08، البند 6؛ نطاقها بقرار أحمد): ما على العميل قبل الفاتورة الرسمية =
// مسودات فواتيره + شحناته المعتمدة التي لم تدخل أي فاتورة + رصيده في الدفتر (1103). مستند معلوماتي:
// لا قيد ولا تغيير في حالة أي فاتورة أو شحنة. التعريف الواحد للشحنة غير المفوترة هو نفسه في تنبيه الرئيسية
// (معتمدة، وليست رحلة فاتورة مباشرة، ولا سطر لها في أي فاتورة).

const n = (v: unknown) => Number(v ?? 0) || 0;
async function rows<T>(db: Db | Tx, q: ReturnType<typeof sql>) {
  return (await db.execute(q)) as unknown as T[];
}

export type ClaimInput = { customerId: number; from?: string | null; to: string };

export async function buildClaim(db: Db | Tx, input: ClaimInput): Promise<ClaimSnapshot> {
  const [c] = await db.select().from(s.parties).where(eq(s.parties.id, input.customerId));
  if (!c) throw new Error("العميل غير موجود");
  const from = input.from || null;
  const inRange = (col: ReturnType<typeof sql>) => (from ? sql`${col} between ${from}::date and ${input.to}::date` : sql`${col} <= ${input.to}::date`);

  const [draftLines, wbs, charges, [ledger]] = await Promise.all([
    rows<{ id: number; number: string; date: string; rate: string; total: string; kind: string; description: string; amount: string; vat: string }>(
      db,
      sql`select i.id, i.number, i.invoice_date::text as date, i.exchange_rate as rate, i.total, l.kind, l.description, l.amount, l.vat_amount as vat
          from sales_invoices i left join sales_invoice_lines l on l.invoice_id = i.id
          where i.status = 'draft' and i.customer_id = ${input.customerId} and ${inRange(sql`i.invoice_date`)}
          order by i.invoice_date, i.id, l.line_no`,
    ),
    rows<{ id: number; number: string; date: string; currency: string; amount: string; rate: string | null; intl: boolean; route: string }>(
      db,
      sql`select w.id, w.number, w.waybill_date::text as date, w.currency_code as currency, w.amount, t.rate, w.is_international as intl,
            concat_ws(' ← ', lf.name_ar, lt.name_ar) as route
          from waybills w
          join routes r on r.id = w.route_id
          left join locations lf on lf.id = r.from_location_id
          left join locations lt on lt.id = r.to_location_id
          left join tax_codes t on t.id = w.tax_code_id
          where w.customer_id = ${input.customerId} and w.status = 'approved' and w.source_invoice_id is null
            and not exists (select 1 from sales_invoice_lines l where l.waybill_id = w.id and l.kind = 'waybill')
            and ${inRange(sql`w.waybill_date`)}
          order by w.waybill_date, w.id`,
    ),
    rows<{ waybill_id: number; name: string; amount: string; rate: string; on_behalf: boolean }>(
      db,
      sql`select e.waybill_id, ct.name_ar as name, e.amount, e.exchange_rate as rate, ct.on_behalf
          from waybill_expenses e join charge_types ct on ct.id = e.charge_type_id
          join waybills w on w.id = e.waybill_id
          where e.bill_to = 'customer' and w.customer_id = ${input.customerId}
            and not exists (select 1 from sales_invoice_lines l where l.waybill_expense_id = e.id)
          order by e.id`,
    ),
    rows<{ balance: string; payments: string }>(
      db,
      sql`select
            (select coalesce(sum(l.debit_base - l.credit_base), 0) from journal_lines l
              join journal_entries e on e.id = l.entry_id and e.status = 'posted' and e.source_type is distinct from 'year_close'
              join accounts a on a.id = l.account_id and a.code = '1103'
              where l.party_id = ${input.customerId} and e.entry_date <= ${input.to}::date) as balance,
            (select coalesce(sum(r.amount * r.exchange_rate), 0) from receipts r
              where r.status = 'posted' and r.kind <> 'refund' and r.customer_id = ${input.customerId} and ${inRange(sql`r.receipt_date`)}) as payments`,
    ),
  ]);

  const unpriced: ClaimSnapshot["unpriced"] = [];
  // مسودات الفواتير: البنود (النقل والحرة) مبلغ الفاتورة، والمصاريف على العميل سطور مستقلة تحتها
  const drafts = new Map<number, ClaimItem>();
  for (const l of draftLines) {
    const rate = n(l.rate) || 1;
    const d = drafts.get(l.id) ?? { id: l.id, number: l.number, date: l.date, detail: "", amount: 0, vat: 0, total: 0, charges: [] as ClaimCharge[] };
    drafts.set(l.id, d);
    if (!l.kind) continue;
    const amount = round2(n(l.amount) * rate);
    const vat = round2(n(l.vat) * rate);
    if (l.kind === "expense") d.charges.push({ description: l.description, amount, vat, total: round2(amount + vat) });
    else {
      d.amount = round2(d.amount + amount);
      d.vat = round2(d.vat + vat);
      d.detail = d.detail ? d.detail : l.description.split("\n")[0].slice(0, 80);
    }
  }
  const draftList: ClaimItem[] = [];
  for (const d of drafts.values()) {
    d.total = round2(d.amount + d.vat);
    if (d.total + d.charges.reduce((t, x) => t + x.total, 0) <= 0) unpriced.push({ kind: "draft", id: d.id, number: d.number, date: d.date });
    else draftList.push(d);
  }

  const chargesBy = new Map<number, typeof charges>();
  for (const ch of charges) chargesBy.set(ch.waybill_id, [...(chargesBy.get(ch.waybill_id) ?? []), ch]);
  const waybillList: ClaimItem[] = [];
  for (const w of wbs) {
    const fx = await rateOn(db, w.currency, w.date);
    const pct = w.rate == null ? (w.intl ? 0 : 15) : n(w.rate);
    const amount = round2(n(w.amount) * fx);
    const vat = round2((amount * pct) / 100);
    const chs = (chargesBy.get(w.id) ?? []).map((ch) => {
      const a = round2(n(ch.amount) * (n(ch.rate) || 1));
      // الرسوم باسم العميل «غير خاضع»، وغيرها بضريبة الشحنة كما تُفوتر
      const v = ch.on_behalf ? 0 : round2((a * pct) / 100);
      return { description: ch.name, amount: a, vat: v, total: round2(a + v) };
    });
    if (amount <= 0) {
      unpriced.push({ kind: "waybill", id: w.id, number: w.number, date: w.date });
      continue;
    }
    waybillList.push({ id: w.id, number: w.number, date: w.date, detail: w.route, amount, vat, total: round2(amount + vat), charges: chs });
  }

  const sum = (list: ClaimItem[]) => round2(list.reduce((t, x) => t + x.total + x.charges.reduce((u, c2) => u + c2.total, 0), 0));
  const totals = { drafts: sum(draftList), waybills: sum(waybillList), pending: 0, due: 0 };
  totals.pending = round2(totals.drafts + totals.waybills);
  const balance = round2(n(ledger?.balance));
  totals.due = round2(balance + totals.pending);
  return {
    customer: { id: c.id, name: c.nameAr, vatNumber: c.vatNumber, mobile: c.mobile, email: c.email },
    from,
    to: input.to,
    drafts: draftList,
    waybills: waybillList,
    unpriced,
    ledger: { balance, payments: round2(n(ledger?.payments)) },
    totals,
  };
}

/** يحفظ المطالبة نسخة مجمّدة برقم CLM. لا قيد ولا تغيير في الفواتير أو الشحنات. */
export async function saveClaim(db: Db, input: ClaimInput & { claimDate: string; userId?: number }) {
  return db.transaction(async (tx) => {
    const snap = await buildClaim(tx, input);
    if (!snap.drafts.length && !snap.waybills.length && !snap.ledger.balance) throw new Error("لا شيء على العميل في هذه الفترة: لا مسودات ولا شحنات غير مفوترة ولا رصيد");
    const number = await nextDocumentNumber(tx, "customer_claim", "CLM", Number(input.claimDate.slice(0, 4)));
    const [row] = await tx
      .insert(s.customerClaims)
      .values({ number, claimDate: input.claimDate, customerId: input.customerId, fromDate: snap.from, toDate: snap.to, total: String(snap.totals.due), snapshot: snap, createdBy: input.userId })
      .returning();
    return row;
  });
}

export async function claimDoc(db: Db | Tx, id: number) {
  const [row] = await db.select().from(s.customerClaims).where(eq(s.customerClaims.id, id));
  return row ?? null;
}

/** المطالبات المحفوظة (الأحدث أولاً). «تغيّرت بعد الإنشاء» تُحسب عند فتح المطالبة نفسها لا لكل سطر. */
export async function listClaims(db: Db, customerId?: number | null) {
  return db
    .select({ c: s.customerClaims, customer: s.parties.nameAr })
    .from(s.customerClaims)
    .innerJoin(s.parties, eq(s.parties.id, s.customerClaims.customerId))
    .where(customerId ? eq(s.customerClaims.customerId, customerId) : undefined)
    .orderBy(desc(s.customerClaims.id))
    .limit(100);
}
