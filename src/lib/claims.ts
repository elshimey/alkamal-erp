import { desc, eq, inArray } from "drizzle-orm";
import { sql } from "drizzle-orm";
import type { Db, Tx } from "@/db";
import * as s from "@/db/schema";
import type { ClaimCharge, ClaimKey, ClaimKind, ClaimOpenItem, ClaimSnapshotV2 } from "@/data/claims";
import { nextDocumentNumber } from "@/lib/ledger";
import { round2 } from "@/lib/invoice-posting";
import { customerCredit } from "@/lib/receipts";
import { rateOn } from "@/lib/waybills";

// المطالبة المالية حسب العميل (قرار أحمد 2026-12-11؛ كانت بالتواريخ منذ 2026-12-08): يختار العميل فتظهر بنوده
// المفتوحة: الفواتير الصادرة غير المسددة بالباقي منها، ومسودات الفواتير، والشحنات المعتمدة التي لم تدخل أي فاتورة
// (التعريف نفسه في تنبيه الرئيسية). لا تظهر الفاتورة المسددة ولا الشحنة التي لم تُعتمد. يحدد ما يطالب به ويحفظ برقم CLM.
// مستند معلوماتي بلا قيد (الإيراد يُسجل عند الفوترة، IFRS 15). البند يتبع شحناته: الشحنة المطالب بها تبقى معلّمة
// حين تصير مسودة ثم فاتورة صادرة، فلا تُطالب مرتين. البند في مطالبة مفتوحة واحدة فقط؛ رفض العميل للبند أو إلغاء
// المطالبة يحرره. تعديل مطالبة أُرسلت = نسخة جديدة برقم جديد تحل محلها، والقديمة «مستبدلة» كما أُرسلت (قرار أحمد).

const n = (v: unknown) => Number(v ?? 0) || 0;
async function rows<T>(db: Db | Tx, q: ReturnType<typeof sql>) {
  return (await db.execute(q)) as unknown as T[];
}

export type ClaimMark = { claimId: number; number: string; date: string; status: "sent" | "replaced" | "cancelled"; itemNumber: string; rejectReason: string | null; rejectedAt: Date | null };
export type ClaimOpenRow = ClaimOpenItem & { inClaim: ClaimMark | null; rejected: ClaimMark | null };

/** كل البنود المفتوحة للعميل، والأرصدة الدائنة، وما لا يظهر (للتوضيح). */
export async function claimOpenItems(db: Db | Tx, customerId: number, opts: { excludeClaimId?: number | null } = {}) {
  const [c] = await db.select().from(s.parties).where(eq(s.parties.id, customerId));
  if (!c) throw new Error("العميل غير موجود");

  const [issued, draftLines, wbs, charges, invWaybills, hidden, credit] = await Promise.all([
    rows<{ id: number; number: string; date: string; rate: string; subtotal: string; total: string; paid: string; detail: string | null }>(
      db,
      sql`select i.id::int as id, i.number, i.invoice_date::text as date, i.exchange_rate as rate, i.subtotal, i.total, i.paid_amount as paid,
            (select l.description from sales_invoice_lines l where l.invoice_id = i.id order by l.line_no limit 1) as detail
          from sales_invoices i where i.customer_id = ${customerId} and i.status = 'issued' and i.paid_amount < i.total
          order by i.invoice_date, i.id`,
    ),
    // المسودة التي أُرسلت رحلتها للسائق ولم تُسلّم بعد لا تظهر: لم تصل للعميل
    rows<{ id: number; number: string; date: string; rate: string; kind: string | null; description: string; amount: string; vat: string }>(
      db,
      sql`select i.id::int as id, i.number, i.invoice_date::text as date, i.exchange_rate as rate, l.kind, l.description, l.amount, l.vat_amount as vat
          from sales_invoices i left join sales_invoice_lines l on l.invoice_id = i.id
          where i.status = 'draft' and i.customer_id = ${customerId}
            and not exists (select 1 from waybills w where w.source_invoice_id = i.id and w.sent_to_driver_at is not null and w.status in ('draft', 'in_transit'))
          order by i.invoice_date, i.id, l.line_no`,
    ),
    rows<{ id: number; number: string; date: string; currency: string; amount: string; rate: string | null; intl: boolean; route: string }>(
      db,
      sql`select w.id::int as id, w.number, w.waybill_date::text as date, w.currency_code as currency, w.amount, t.rate, w.is_international as intl,
            concat_ws(' ← ', lf.name_ar, lt.name_ar) as route
          from waybills w
          join routes r on r.id = w.route_id
          left join locations lf on lf.id = r.from_location_id
          left join locations lt on lt.id = r.to_location_id
          left join tax_codes t on t.id = w.tax_code_id
          where w.customer_id = ${customerId} and w.status = 'approved' and w.source_invoice_id is null
            and not exists (select 1 from sales_invoice_lines l where l.waybill_id = w.id and l.kind = 'waybill')
          order by w.waybill_date, w.id`,
    ),
    rows<{ waybill_id: number; name: string; amount: string; rate: string; on_behalf: boolean }>(
      db,
      sql`select e.waybill_id::int as waybill_id, ct.name_ar as name, e.amount, e.exchange_rate as rate, ct.on_behalf
          from waybill_expenses e join charge_types ct on ct.id = e.charge_type_id
          join waybills w on w.id = e.waybill_id
          where e.bill_to = 'customer' and w.customer_id = ${customerId}
            and not exists (select 1 from sales_invoice_lines l where l.waybill_expense_id = e.id)
          order by e.id`,
    ),
    // شحنات كل فاتورة للعميل: سطور الشحنات المفوترة ورحلة الفاتورة المباشرة
    rows<{ invoice_id: number; ids: number[] }>(
      db,
      sql`select x.invoice_id, array_agg(distinct x.wid) as ids from (
            select l.invoice_id, l.waybill_id as wid from sales_invoice_lines l join sales_invoices i on i.id = l.invoice_id
              where i.customer_id = ${customerId} and l.kind = 'waybill' and l.waybill_id is not null
            union all select w.source_invoice_id, w.id from waybills w where w.customer_id = ${customerId} and w.source_invoice_id is not null) x
          group by x.invoice_id`,
    ),
    rows<{ paid: number; delivered: number; transit: number }>(
      db,
      sql`select (select count(*) from sales_invoices where customer_id = ${customerId} and status = 'issued' and paid_amount >= total)::int as paid,
            (select count(*) from waybills where customer_id = ${customerId} and status = 'delivered' and source_invoice_id is null)::int as delivered,
            (select count(*) from waybills where customer_id = ${customerId} and status in ('draft', 'in_transit') and sent_to_driver_at is not null)::int as transit`,
    ),
    customerCredit(db, customerId),
  ]);

  const wbOf = new Map(invWaybills.map((r) => [Number(r.invoice_id), (r.ids ?? []).map(Number)]));
  const items: ClaimOpenItem[] = [];
  const unpriced: { kind: ClaimKind; id: number; number: string }[] = [];

  for (const i of issued) {
    const rate = n(i.rate) || 1;
    const total = round2(n(i.total) * rate);
    const paid = round2(n(i.paid) * rate);
    const remaining = round2(total - paid);
    const amount = n(i.total) ? round2((remaining * n(i.subtotal)) / n(i.total)) : remaining;
    items.push({ key: `i${i.id}`, kind: "invoice", id: i.id, number: i.number, date: i.date, detail: (i.detail ?? "").split("\n")[0].slice(0, 80), invoiceTotal: total, paid, amount, vat: round2(remaining - amount), total: remaining, charges: [], waybillIds: wbOf.get(i.id) ?? [] });
  }

  // المسودات: البنود (النقل والحرة) مبلغ الفاتورة، والمصاريف على العميل سطور مستقلة تحتها
  const drafts = new Map<number, ClaimOpenItem>();
  for (const l of draftLines) {
    const rate = n(l.rate) || 1;
    const d = drafts.get(l.id) ?? { key: `i${l.id}` as ClaimKey, kind: "draft" as const, id: l.id, number: l.number, date: l.date, detail: "", amount: 0, vat: 0, total: 0, charges: [] as ClaimCharge[], waybillIds: wbOf.get(l.id) ?? [] };
    drafts.set(l.id, d);
    if (!l.kind) continue;
    const amount = round2(n(l.amount) * rate);
    const vat = round2(n(l.vat) * rate);
    if (l.kind === "expense") d.charges.push({ description: l.description, amount, vat, total: round2(amount + vat) });
    else {
      d.amount = round2(d.amount + amount);
      d.vat = round2(d.vat + vat);
      d.detail = d.detail || l.description.split("\n")[0].slice(0, 80);
    }
  }
  for (const d of drafts.values()) {
    d.total = round2(d.amount + d.vat + d.charges.reduce((t, x) => t + x.total, 0));
    if (d.total <= 0) unpriced.push({ kind: "draft", id: d.id, number: d.number });
    else items.push(d);
  }

  const chargesBy = new Map<number, typeof charges>();
  for (const ch of charges) chargesBy.set(ch.waybill_id, [...(chargesBy.get(ch.waybill_id) ?? []), ch]);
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
      unpriced.push({ kind: "waybill", id: w.id, number: w.number });
      continue;
    }
    items.push({ key: `w${w.id}`, kind: "waybill", id: w.id, number: w.number, date: w.date, detail: w.route, amount, vat, total: round2(amount + vat + chs.reduce((t, x) => t + x.total, 0)), charges: chs, waybillIds: [w.id] });
  }

  // الأرصدة الدائنة: الدفتر 1103 أقل من باقي الفواتير الصادرة = تحصيل أو إشعار دائن غير مطبق؛ وأكثر = رصيد غير مربوط بفاتورة
  const openIssued = round2(items.filter((x) => x.kind === "invoice").reduce((t, x) => t + x.total, 0));
  const diff = round2(credit.receivable - openIssued);
  const credits = { unapplied: diff < 0 ? -diff : 0, advances: Math.max(0, credit.advances), otherDebit: diff > 0 ? diff : 0 };

  const marks = await claimMarks(db, customerId, opts.excludeClaimId ?? null);
  const markOf = (it: ClaimOpenItem) => {
    const hit = (m: (typeof marks)[number]) => (it.kind !== "waybill" && m.invoiceId === it.id) || it.waybillIds.some((w) => m.waybillIds.includes(w));
    const mine = marks.filter(hit);
    const inClaim = mine.find((m) => m.status === "sent" && !m.rejectedAt) ?? null;
    const rejected = mine.filter((m) => m.rejectedAt).sort((a, b) => +b.rejectedAt! - +a.rejectedAt!)[0] ?? null;
    return { inClaim, rejected };
  };
  const open: ClaimOpenRow[] = items.map((it) => ({ ...it, ...markOf(it) }));
  return { customer: { id: c.id, name: c.nameAr, vatNumber: c.vatNumber, mobile: c.mobile, email: c.email }, items: open, unpriced, credits, hidden: { paid: n(hidden[0]?.paid), delivered: n(hidden[0]?.delivered), transit: n(hidden[0]?.transit) } };
}

/** بنود مطالبات العميل (لتعليم البنود المفتوحة). excludeClaimId: المطالبة التي تُعدَّل الآن لا تحجز بنودها. */
async function claimMarks(db: Db | Tx, customerId: number, excludeClaimId: number | null) {
  const r = await db
    .select({ claimId: s.customerClaims.id, number: s.customerClaims.number, date: s.customerClaims.claimDate, status: s.customerClaims.status, invoiceId: s.customerClaimItems.invoiceId, waybillIds: s.customerClaimItems.waybillIds, itemNumber: s.customerClaimItems.number, rejectReason: s.customerClaimItems.rejectReason, rejectedAt: s.customerClaimItems.rejectedAt })
    .from(s.customerClaimItems)
    .innerJoin(s.customerClaims, eq(s.customerClaims.id, s.customerClaimItems.claimId))
    .where(eq(s.customerClaims.customerId, customerId));
  return r.filter((m) => m.claimId !== excludeClaimId).map((m) => ({ ...m, waybillIds: (m.waybillIds ?? []).map(Number) }));
}

/** إجماليات المطالبة من البنود المحددة: المطلوب = البنود − الأرصدة الدائنة (لا يقل عن صفر). */
export function claimTotals(items: Pick<ClaimOpenItem, "kind" | "total">[], credits: { unapplied: number; advances: number }) {
  const by = (k: ClaimKind) => round2(items.filter((x) => x.kind === k).reduce((t, x) => t + x.total, 0));
  const gross = round2(items.reduce((t, x) => t + x.total, 0));
  const cr = round2(credits.unapplied + credits.advances);
  return { invoice: by("invoice"), draft: by("draft"), waybill: by("waybill"), gross, credits: cr, due: round2(Math.max(0, gross - cr)) };
}

export type SaveClaimInput = { customerId: number; keys: string[]; claimDate: string; userId?: number; replaceId?: number | null };

/** يحفظ المطالبة ببنودها المحددة برقم CLM (لا قيد). مع replaceId: نسخة جديدة تحل محل مطالبة أُرسلت. */
export async function saveClaim(db: Db, input: SaveClaimInput) {
  return db.transaction(async (tx) => {
    // مطالبتان لنفس العميل في اللحظة نفسها لا تأخذان البند نفسه
    await tx.execute(sql`select id from parties where id = ${input.customerId} for update`);
    let old: typeof s.customerClaims.$inferSelect | undefined;
    if (input.replaceId) {
      [old] = await tx.select().from(s.customerClaims).where(eq(s.customerClaims.id, input.replaceId)).for("update");
      if (!old || old.customerId !== input.customerId) throw new Error("المطالبة المراد تعديلها غير موجودة لهذا العميل");
      if (old.status !== "sent") throw new Error(`المطالبة ${old.number} ${old.status === "cancelled" ? "ملغاة" : "مستبدلة بنسخة أحدث"}؛ لا تُعدَّل`);
    }
    const keys = [...new Set(input.keys)];
    if (!keys.length) throw new Error("حدد بنداً واحداً على الأقل للمطالبة");
    const open = await claimOpenItems(tx, input.customerId, { excludeClaimId: old?.id ?? null });
    const byKey = new Map(open.items.map((x) => [x.key as string, x]));
    const picked = keys.map((k) => {
      const it = byKey.get(k);
      if (!it) throw new Error("أحد البنود المحددة لم يعد مفتوحاً (سُدد أو فُوتر أو حُذف). حدّث الصفحة وحدد من جديد");
      if (it.inClaim) throw new Error(`${it.number} ضمن المطالبة ${it.inClaim.number}؛ ألغها أو سجّل رفض العميل للبند أولاً`);
      return it;
    });
    picked.sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
    const totals = claimTotals(picked, open.credits);
    const snapshot: ClaimSnapshotV2 = {
      v: 2,
      customer: open.customer,
      items: picked.map((x) => ({ key: x.key, kind: x.kind, id: x.id, number: x.number, date: x.date, detail: x.detail, invoiceTotal: x.invoiceTotal, paid: x.paid, amount: x.amount, vat: x.vat, total: x.total, charges: x.charges, waybillIds: x.waybillIds })),
      credits: { unapplied: open.credits.unapplied, advances: open.credits.advances },
      totals,
      replaces: old?.number ?? null,
    };
    const number = await nextDocumentNumber(tx, "customer_claim", "CLM", Number(input.claimDate.slice(0, 4)));
    const [row] = await tx
      .insert(s.customerClaims)
      .values({ number, claimDate: input.claimDate, customerId: input.customerId, fromDate: null, toDate: input.claimDate, total: String(totals.due), snapshot, createdBy: input.userId })
      .returning();
    await tx.insert(s.customerClaimItems).values(picked.map((x) => ({ claimId: row.id, kind: x.kind, invoiceId: x.kind === "waybill" ? null : x.id, waybillIds: x.waybillIds, number: x.number, docDate: x.date, amount: String(x.total) })));
    if (old) await tx.update(s.customerClaims).set({ status: "replaced", replacedById: row.id }).where(eq(s.customerClaims.id, old.id));
    return row;
  });
}

/** إلغاء مطالبة أُرسلت: تبقى في السجل «ملغاة» وتعود بنودها متاحة. */
export async function cancelClaim(db: Db, id: number, userId?: number) {
  return db.transaction(async (tx) => {
    const [c] = await tx.select().from(s.customerClaims).where(eq(s.customerClaims.id, id)).for("update");
    if (!c) throw new Error("المطالبة غير موجودة");
    if (c.status !== "sent") throw new Error(`المطالبة ${c.number} ${c.status === "cancelled" ? "ملغاة مسبقاً" : "مستبدلة بنسخة أحدث"}`);
    await tx.update(s.customerClaims).set({ status: "cancelled", cancelledAt: new Date(), cancelledBy: userId }).where(eq(s.customerClaims.id, id));
    return c;
  });
}

/** رفض العميل لبند في مطالبة أُرسلت: يعود البند متاحاً، ويبقى السبب في السجل وعلى البند. */
export async function rejectClaimItem(db: Db, itemId: number, reason: string, userId?: number) {
  const why = reason.trim();
  if (!why) throw new Error("اكتب سبب رفض العميل");
  return db.transaction(async (tx) => {
    const [r] = await tx
      .select({ item: s.customerClaimItems, claim: s.customerClaims })
      .from(s.customerClaimItems)
      .innerJoin(s.customerClaims, eq(s.customerClaims.id, s.customerClaimItems.claimId))
      .where(eq(s.customerClaimItems.id, itemId))
      .for("update");
    if (!r) throw new Error("البند غير موجود");
    if (r.claim.status !== "sent") throw new Error(`المطالبة ${r.claim.number} ليست مرسلة الآن`);
    if (r.item.rejectedAt) throw new Error(`${r.item.number} مسجل رفضه مسبقاً`);
    await tx.update(s.customerClaimItems).set({ rejectedAt: new Date(), rejectReason: why.slice(0, 500), rejectedBy: userId }).where(eq(s.customerClaimItems.id, itemId));
    return r;
  });
}

export async function claimDoc(db: Db | Tx, id: number) {
  const [row] = await db.select().from(s.customerClaims).where(eq(s.customerClaims.id, id));
  return row ?? null;
}

/** سجل مطالبات العميل ببنودها (الأحدث أولاً). */
export async function customerClaimsHistory(db: Db | Tx, customerId: number) {
  const claims = await db.select().from(s.customerClaims).where(eq(s.customerClaims.customerId, customerId)).orderBy(desc(s.customerClaims.id)).limit(100);
  const items = claims.length ? await db.select().from(s.customerClaimItems).where(inArray(s.customerClaimItems.claimId, claims.map((c) => c.id))).orderBy(s.customerClaimItems.id) : [];
  const ids = new Map(claims.map((c) => [c.id, c.number]));
  return claims.map((c) => ({ ...c, replacedBy: c.replacedById ? (ids.get(c.replacedById) ?? null) : null, items: items.filter((i) => i.claimId === c.id) }));
}

/** آخر المطالبات لكل العملاء (حين لا عميل مختار). */
export async function listClaims(db: Db, customerId?: number | null) {
  return db
    .select({ c: s.customerClaims, customer: s.parties.nameAr })
    .from(s.customerClaims)
    .innerJoin(s.parties, eq(s.parties.id, s.customerClaims.customerId))
    .where(customerId ? eq(s.customerClaims.customerId, customerId) : undefined)
    .orderBy(desc(s.customerClaims.id))
    .limit(100);
}

/** «طولب بها في CLM-…» في صفحة الفاتورة أو الشحنة: يتبع شحناتها، فالمطالبة بالشحنة تظهر على فاتورتها. */
export async function claimMarksForDoc(db: Db | Tx, doc: { invoiceId?: number; waybillId?: number }) {
  let wids: number[] = doc.waybillId ? [doc.waybillId] : [];
  if (doc.invoiceId) {
    const r = await rows<{ id: number }>(
      db,
      sql`select l.waybill_id as id from sales_invoice_lines l where l.invoice_id = ${doc.invoiceId} and l.kind = 'waybill' and l.waybill_id is not null
          union select w.id from waybills w where w.source_invoice_id = ${doc.invoiceId}`,
    );
    wids = r.map((x) => Number(x.id));
  }
  const conds = [doc.invoiceId ? sql`i.invoice_id = ${doc.invoiceId}` : null, wids.length ? sql`i.waybill_ids && array[${sql.join(wids.map((w) => sql`${w}`), sql`, `)}]::bigint[]` : null].filter(Boolean) as ReturnType<typeof sql>[];
  if (!conds.length) return [];
  return rows<{ claim_id: number; number: string; date: string; status: string; item_number: string; reject_reason: string | null }>(
    db,
    sql`select c.id as claim_id, c.number, c.claim_date::text as date, c.status, i.number as item_number, i.reject_reason
        from customer_claim_items i join customer_claims c on c.id = i.claim_id
        where c.status <> 'replaced' and (${sql.join(conds, sql` or `)})
        order by c.id desc limit 5`,
  );
}

export const CLAIM_STATUS_LABEL = { sent: "أُرسلت", replaced: "مستبدلة", cancelled: "ملغاة" } as const;
