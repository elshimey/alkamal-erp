import { and, asc, desc, eq, gt, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import type { Db, Tx } from "@/db";
import * as s from "@/db/schema";
import { addSubAccountTx } from "@/lib/accounts";
import { createJournalEntryTx, deleteEntryTx, negMode, nextDocumentNumber, type LineInput } from "@/lib/ledger";
import { NEG_CONFIRM } from "@/lib/neg-confirm";
import { todayRiyadh } from "@/lib/dates";
import { computePayrollLine, monthLabel, monthRange, monthWorkDays, PAYROLL_ACCOUNTS } from "@/data/payroll";
import { cashAccountFor } from "@/lib/banks";
import { checkPartyFields } from "@/lib/party-fields";

// الرواتب: الموظف ← السلفة ← مسير الشهر (قيد الاستحقاق عند الاعتماد) ← الصرف من البنك بالصافي.
// العمولات قُيدت لحساب راتب السائق عند اعتماد الشحنات، فالمسير يعرضها ويصرفها ولا يقيدها مرة ثانية.

const num = (v: string | null | undefined) => (v == null ? 0 : Number(v));
const r2 = (v: number) => Math.round(v * 100) / 100 + 0;

async function accountIdByCode(db: Db | Tx, code: string) {
  const [row] = await db.select({ id: s.accounts.id }).from(s.accounts).where(eq(s.accounts.code, code));
  if (!row) throw new Error(`الحساب ${code} غير موجود في الشجرة`);
  return row.id;
}

const cashAccount = (tx: Tx, id: number | null | undefined, what: string) => cashAccountFor(tx, id, `اختر ${what}`);

// ───────────── الموظفون ─────────────

export interface EmployeeInput {
  nameAr: string;
  nationalId?: string | null;
  jobTitle?: string | null;
  mobile?: string | null;
  hireDate?: string | null;
  basicSalary?: number;
  housingAllowance?: number;
  allowances?: number;
  isSaudi?: boolean;
  gosiSubject?: boolean;
  gosiNewLaw?: boolean;
  bankName?: string | null;
  iban?: string | null;
}

const cleanIban = (v: string | null | undefined) => {
  const iban = v?.replace(/\s+/g, "").toUpperCase() || null;
  if (iban && !/^SA\d{22}$/.test(iban)) throw new Error("الآيبان السعودي يبدأ بـ SA ويتبعه 22 رقماً");
  return iban;
};

/** موظف جديد (إداري أو فني) مع حساب رواتبه المستحقة تحت 2107. السائق يُضاف من شاشة السائقين. */
export async function createEmployee(db: Db, input: EmployeeInput) {
  const name = input.nameAr.trim();
  if (!name) throw new Error("الاسم إلزامي");
  return db.transaction(async (tx) => {
    const payable = await addSubAccountTx(tx, await accountIdByCode(tx, "2107"), `رواتب مستحقة – ${name}`);
    const [employee] = await tx
      .insert(s.employees)
      .values({
        nameAr: name,
        nationalId: input.nationalId || null,
        jobTitle: input.jobTitle || null,
        mobile: checkPartyFields({ mobile: input.mobile }).mobile,
        hireDate: input.hireDate || null,
        basicSalary: String(input.basicSalary ?? 0),
        housingAllowance: String(input.housingAllowance ?? 0),
        allowances: String(input.allowances ?? 0),
        isSaudi: input.isSaudi ?? false,
        gosiSubject: input.gosiSubject ?? true,
        gosiNewLaw: input.gosiNewLaw ?? false,
        bankName: input.bankName || null,
        iban: cleanIban(input.iban),
        payableAccountId: payable.id,
      })
      .returning();
    return employee;
  });
}

export async function updateEmployee(db: Db, id: number, input: Partial<EmployeeInput> & { status?: "active" | "on_leave" | "terminated" }) {
  const set: Partial<typeof s.employees.$inferInsert> = { updatedAt: new Date() };
  if (input.nameAr !== undefined) set.nameAr = input.nameAr.trim();
  if (input.nationalId !== undefined) set.nationalId = input.nationalId || null;
  if (input.jobTitle !== undefined) set.jobTitle = input.jobTitle || null;
  if (input.mobile !== undefined) set.mobile = checkPartyFields({ mobile: input.mobile }).mobile;
  if (input.hireDate !== undefined) set.hireDate = input.hireDate || null;
  if (input.basicSalary !== undefined) set.basicSalary = String(input.basicSalary);
  if (input.housingAllowance !== undefined) set.housingAllowance = String(input.housingAllowance);
  if (input.allowances !== undefined) set.allowances = String(input.allowances);
  if (input.isSaudi !== undefined) set.isSaudi = input.isSaudi;
  if (input.gosiSubject !== undefined) set.gosiSubject = input.gosiSubject;
  if (input.gosiNewLaw !== undefined) set.gosiNewLaw = input.gosiNewLaw;
  if (input.bankName !== undefined) set.bankName = input.bankName || null;
  if (input.iban !== undefined) set.iban = cleanIban(input.iban);
  if (input.status !== undefined) set.status = input.status;
  if (input.status === "terminated") {
    const [open] = await db
      .select({ number: s.custodyDocs.number })
      .from(s.custodyDocs)
      .where(and(eq(s.custodyDocs.employeeId, id), inArray(s.custodyDocs.status, ["approved", "delivered"])))
      .limit(1);
    if (open) throw new Error(`على الموظف عهدة غير مسواة (${open.number})؛ سوّها أو استلمها قبل إنهاء خدمته`);
  }
  const [row] = await db.update(s.employees).set(set).where(eq(s.employees.id, id)).returning();
  if (!row) throw new Error("الموظف غير موجود");
  return row;
}

// ───────────── السلف ─────────────

type AdvanceInput = { employeeId: number; advanceDate: string; amount: number; installment?: number | null; writtenConsent?: boolean; notes?: string | null; userId?: number };

/** فحوص السلفة المشتركة بين الإنشاء والتعديل من الورقة. */
async function checkAdvance(tx: Db | Tx, input: AdvanceInput) {
  if (!(input.amount > 0)) throw new Error("مبلغ السلفة إلزامي");
  const installment = input.installment ?? input.amount;
  if (!(installment > 0) || installment > input.amount) throw new Error("القسط الشهري بين صفر ومبلغ السلفة");
  const [emp] = await tx.select().from(s.employees).where(eq(s.employees.id, input.employeeId));
  if (!emp || emp.status === "terminated") throw new Error("الموظف غير موجود أو منتهية خدمته");
  return { emp, installment };
}

export async function createAdvance(db: Db | Tx, input: AdvanceInput) {
  return db.transaction(async (tx) => {
    const { emp, installment } = await checkAdvance(tx, input);
    const number = await nextDocumentNumber(tx, "employee_advance", "ADV", Number(input.advanceDate.slice(0, 4)));
    const [row] = await tx
      .insert(s.employeeAdvances)
      .values({
        number,
        employeeId: emp.id,
        advanceDate: input.advanceDate,
        amount: String(input.amount),
        installment: String(installment),
        writtenConsent: input.writtenConsent ?? false,
        notes: input.notes || null,
        createdBy: input.userId,
      })
      .returning();
    return row;
  });
}

/**
 * يذكر وقت حفظ السلفة القسط الذي سيُخصم فعلاً حين يتجاوز الحد (تجربة 2026-12-12: سلفة 3,000 بقسط 1,000 لراتب 1,500
 * حُفظت دون أن يعرف المستخدم أن الخصم الفعلي 150 شهرياً). نفس حد المسير (advanceCap): 10% من الأجر دون موافقة خطية،
 * ونصف الأجر لكل الاستقطاعات معها. نص فارغ = القسط كما كُتب.
 */
export async function advanceCapHint(db: Db | Tx, advanceId: number) {
  const [r] = await db
    .select({ number: s.employeeAdvances.number, amount: s.employeeAdvances.amount, inst: s.employeeAdvances.installment, consent: s.employeeAdvances.writtenConsent, name: s.employees.nameAr, basic: s.employees.basicSalary, housing: s.employees.housingAllowance, allowances: s.employees.allowances })
    .from(s.employeeAdvances)
    .innerJoin(s.employees, eq(s.employees.id, s.employeeAdvances.employeeId))
    .where(eq(s.employeeAdvances.id, advanceId));
  if (!r) return "";
  const wage = r2(num(r.basic) + num(r.housing) + num(r.allowances));
  const inst = num(r.inst);
  const cap = r.consent ? r2(wage / 2) : r2(wage * 0.1);
  if (!(wage > 0) || inst <= cap) return "";
  const months = cap > 0 ? Math.ceil(num(r.amount) / cap) : 0;
  const why = r.consent
    ? `لأن كل الاستقطاعات في الشهر لا تزيد عن نصف الأجر (${wage.toLocaleString("en")})، ومعها التأمينات والجزاءات`
    : `لأن الخصم دون موافقة خطية من الموظف لا يزيد عن 10% من أجره (${wage.toLocaleString("en")}). إن وقّع الموظف موافقة خطية فعلّمها في السلفة`;
  return `تنبيه: قسط ${r.number} (${inst.toLocaleString("en")}) أكبر مما يُخصم من «${r.name}» شهرياً؛ سيُخصم ${cap.toLocaleString("en")} فقط ${why}، فتُسدد في نحو ${months} شهراً.`;
}

async function lockAdvance(tx: Tx, id: number) {
  const [a] = await tx.select().from(s.employeeAdvances).where(eq(s.employeeAdvances.id, id)).for("update");
  if (!a) throw new Error("السلفة غير موجودة");
  return a;
}

/** تعديل سلفة لم تُصرف من الورقة (لا قيد عليها بعد). المصروفة تُرجع أولاً. */
export async function updateAdvance(db: Db, id: number, input: AdvanceInput) {
  return db.transaction(async (tx) => {
    const a = await lockAdvance(tx, id);
    if (a.status !== "pending") throw new Error(`السلفة ${a.number} مصروفة: أرجعها أولاً ثم عدّلها`);
    const { emp, installment } = await checkAdvance(tx, input);
    const [row] = await tx
      .update(s.employeeAdvances)
      .set({ employeeId: emp.id, advanceDate: input.advanceDate, amount: String(input.amount), installment: String(installment), writtenConsent: input.writtenConsent ?? false, notes: input.notes || null })
      .where(eq(s.employeeAdvances.id, id))
      .returning();
    return row;
  });
}

/** صرف السلفة: من حـ/ سلف الموظفين إلى حـ/ الصندوق أو البنك. */
export async function payAdvance(db: Db | Tx, id: number, opts: { cashAccountId?: number | null; fromCustodyOf?: number | null; userId?: number }) {
  return db.transaction(async (tx) => {
    const a = await lockAdvance(tx, id);
    if (a.status !== "pending") throw new Error(`السلفة ${a.number} مصروفة مسبقاً`);
    // سلفة من العهدة: يأخذها السائق من النقد الذي معه، فتُقيد على عهدته بدل الصندوق
    let cash: { id: number };
    if (opts.fromCustodyOf) {
      const [d] = await tx.select({ custody: s.drivers.custodyAccountId }).from(s.drivers).where(eq(s.drivers.id, opts.fromCustodyOf));
      if (!d?.custody) throw new Error("لا يوجد حساب عهدة لهذا السائق");
      cash = { id: d.custody };
    } else cash = await cashAccount(tx, opts.cashAccountId ?? 0, "الصندوق أو البنك الذي صُرفت منه السلفة");
    const [emp] = await tx.select().from(s.employees).where(eq(s.employees.id, a.employeeId));
    const description = `سلفة ${a.number} – ${emp.nameAr}`;
    const entry = await createJournalEntryTx(tx, {
      entryDate: a.advanceDate,
      description,
      source: { type: "employee_advance", id: a.id },
      post: true,
      userId: opts.userId,
      lines: [
        { accountId: await accountIdByCode(tx, PAYROLL_ACCOUNTS.advances), debit: num(a.amount), description },
        { accountId: cash.id, credit: num(a.amount), description, driverId: opts.fromCustodyOf ?? null },
      ],
    });
    await tx
      .update(s.employeeAdvances)
      .set({ status: "paid", cashAccountId: cash.id, journalEntryId: entry.id, approvedBy: opts.userId ?? null })
      .where(eq(s.employeeAdvances.id, id));
    return entry;
  });
}

export async function revertAdvance(db: Db, id: number) {
  return db.transaction(async (tx) => {
    const a = await lockAdvance(tx, id);
    if (a.status !== "paid") throw new Error("الإرجاع متاح للسلفة المصروفة فقط");
    if (num(a.repaidAmount) > 0) throw new Error("استُقطع من السلفة في مسير معتمد؛ أرجع المسير أولاً");
    await tx.update(s.employeeAdvances).set({ status: "pending", journalEntryId: null, approvedBy: null }).where(eq(s.employeeAdvances.id, id));
    if (a.journalEntryId) await deleteEntryTx(tx, a.journalEntryId);
  });
}

export async function deleteAdvance(db: Db, id: number, opts: { reason: string; userId?: number }) {
  if (!opts.reason.trim()) throw new Error("اكتب سبب الحذف");
  return db.transaction(async (tx) => {
    const a = await lockAdvance(tx, id);
    if (a.status !== "pending") throw new Error("الحذف متاح للسلفة غير المصروفة فقط");
    await tx.insert(s.deletionLog).values({ entity: "employee_advance", entityId: String(id), snapshot: a, reason: opts.reason.trim(), userId: opts.userId });
    await tx.delete(s.employeeAdvances).where(eq(s.employeeAdvances.id, id));
  });
}

/** المتبقي من سلف كل موظف وقسطه المستحق هذا الشهر. */
type AdvanceDue = { outstanding: number; installment: number; consented: number; unconsented: number; consentedInst: number; unconsentedInst: number };

async function advanceDue(tx: Tx | Db, employeeIds: number[]) {
  const due = new Map<number, AdvanceDue>();
  if (!employeeIds.length) return due;
  const rows = await tx
    .select()
    .from(s.employeeAdvances)
    .where(and(eq(s.employeeAdvances.status, "paid"), inArray(s.employeeAdvances.employeeId, employeeIds)));
  for (const a of rows) {
    const left = num(a.amount) - num(a.repaidAmount);
    const d = due.get(a.employeeId) ?? { outstanding: 0, installment: 0, consented: 0, unconsented: 0, consentedInst: 0, unconsentedInst: 0 };
    const inst = Math.min(num(a.installment), left);
    d.outstanding = r2(d.outstanding + left);
    d.installment = r2(d.installment + inst);
    if (a.writtenConsent) {
      d.consented = r2(d.consented + left);
      d.consentedInst = r2(d.consentedInst + inst);
    } else d.unconsented = r2(d.unconsented + left);
    if (!a.writtenConsent) d.unconsentedInst = r2(d.unconsentedInst + inst);
    due.set(a.employeeId, d);
  }
  return due;
}

// ───────────── المسير ─────────────

async function lockRun(tx: Tx, id: number) {
  const [run] = await tx.select().from(s.payrollRuns).where(eq(s.payrollRuns.id, id)).for("update");
  if (!run) throw new Error("المسير غير موجود");
  return run;
}

/** مركز تكلفة السائق: مركبته في آخر يوم من الشهر، أو آخر مركبة استلمها قبله. */
async function driverCostCenter(tx: Tx, driverId: number, monthEnd: string) {
  const [row] = await tx
    .select({ cc: s.vehicles.costCenterId })
    .from(s.vehicleAssignments)
    .innerJoin(s.vehicles, eq(s.vehicles.id, s.vehicleAssignments.vehicleId))
    .where(and(eq(s.vehicleAssignments.driverId, driverId), lte(s.vehicleAssignments.fromDate, monthEnd)))
    .orderBy(sql`(${s.vehicleAssignments.toDate} is null or ${s.vehicleAssignments.toDate} >= ${monthEnd}) desc`, desc(s.vehicleAssignments.fromDate))
    .limit(1);
  return row?.cc ?? null;
}

/**
 * عمولات الشحنات المرحّلة لحساب راتب الموظف: عمولات الشهر، ومعها ما بقي من أشهر سابقة دون أن يدخل أي مسير
 * (ملاحظة العميل التجريبي 1، 2026-12-01: عمولات أكتوبر لم يكن لها مسير فبقيت عالقة في 2107).
 * الباقي = عمولات ما قبل الشهر − ما دخل مسيرات الأشهر السابقة، ولا يتجاوز رصيد حسابه الدائن قبل الشهر،
 * فما صُرف خارج المسير بسند (مدين 2107) لا يُصرف مرة ثانية.
 */
async function commissionsFor(tx: Tx, accounts: { accountId: number; employeeId: number }[], start: string, end: string) {
  const out = new Map<number, { total: number; carried: number }>();
  const accountIds = accounts.map((a) => a.accountId);
  if (!accountIds.length) return out;
  const posted = and(eq(s.journalEntries.status, "posted"), inArray(s.journalLines.accountId, accountIds));
  const [rows, before, balances, paid] = await Promise.all([
    tx
      .select({ accountId: s.journalLines.accountId, total: sql<string>`sum(${s.journalLines.creditBase} - ${s.journalLines.debitBase})` })
      .from(s.journalLines)
      .innerJoin(s.journalEntries, eq(s.journalEntries.id, s.journalLines.entryId))
      .where(and(posted, sql`${s.journalLines.waybillId} is not null`, sql`${s.journalEntries.entryDate} between ${start} and ${end}`))
      .groupBy(s.journalLines.accountId),
    tx
      .select({ accountId: s.journalLines.accountId, total: sql<string>`sum(${s.journalLines.creditBase} - ${s.journalLines.debitBase})` })
      .from(s.journalLines)
      .innerJoin(s.journalEntries, eq(s.journalEntries.id, s.journalLines.entryId))
      .where(and(posted, sql`${s.journalLines.waybillId} is not null`, sql`${s.journalEntries.entryDate} < ${start}`))
      .groupBy(s.journalLines.accountId),
    tx
      .select({ accountId: s.journalLines.accountId, total: sql<string>`sum(${s.journalLines.creditBase} - ${s.journalLines.debitBase})` })
      .from(s.journalLines)
      .innerJoin(s.journalEntries, eq(s.journalEntries.id, s.journalLines.entryId))
      .where(and(posted, sql`${s.journalEntries.entryDate} < ${start}`))
      .groupBy(s.journalLines.accountId),
    tx
      .select({ employeeId: s.payrollLines.employeeId, total: sql<string>`sum(${s.payrollLines.commissions})` })
      .from(s.payrollLines)
      .innerJoin(s.payrollRuns, eq(s.payrollRuns.id, s.payrollLines.runId))
      .where(and(inArray(s.payrollLines.employeeId, accounts.map((a) => a.employeeId)), sql`${s.payrollRuns.month} < ${start}`))
      .groupBy(s.payrollLines.employeeId),
  ]);
  const byAcc = (list: { accountId: number; total: string }[]) => new Map(list.map((r) => [r.accountId, num(r.total)]));
  const cur = byAcc(rows);
  const old = byAcc(before);
  const bal = byAcc(balances);
  const claimed = new Map(paid.map((r) => [r.employeeId, num(r.total)]));
  for (const a of accounts) {
    const carried = r2(Math.max(0, Math.min((old.get(a.accountId) ?? 0) - (claimed.get(a.employeeId) ?? 0), bal.get(a.accountId) ?? 0)));
    const total = r2((cur.get(a.accountId) ?? 0) + carried);
    if (total) out.set(a.accountId, { total, carried });
  }
  return out;
}

/** مخالفات السائقين غير المخصومة حتى آخر الشهر: يحجزها المسير المسودة لنفسه حتى لا تُخصم مرتين. */
async function claimViolations(tx: Tx, runId: number, driverIds: number[], end: string) {
  await tx.update(s.trafficViolations).set({ payrollRunId: null }).where(eq(s.trafficViolations.payrollRunId, runId));
  const out = new Map<number, number>();
  if (!driverIds.length) return out;
  const rows = await tx
    .update(s.trafficViolations)
    .set({ payrollRunId: runId })
    .where(
      and(
        eq(s.trafficViolations.chargeTo, "driver"),
        isNull(s.trafficViolations.payrollRunId),
        inArray(s.trafficViolations.driverId, driverIds),
        lte(s.trafficViolations.violationDate, end),
      ),
    )
    .returning({ driverId: s.trafficViolations.driverId, amount: s.trafficViolations.amount });
  for (const r of rows) out.set(r.driverId!, r2((out.get(r.driverId!) ?? 0) + num(r.amount)));
  return out;
}

/** جزاءات وحوافز الموارد البشرية المعتمدة حتى آخر الشهر: يحجزها المسير المسودة كالمخالفات. */
async function claimHrActions(tx: Tx, runId: number, employeeIds: number[], end: string) {
  await tx.update(s.hrActions).set({ payrollRunId: null }).where(eq(s.hrActions.payrollRunId, runId));
  const out = new Map<number, { incentives: number; penalties: number }>();
  if (!employeeIds.length) return out;
  const rows = await tx
    .update(s.hrActions)
    .set({ payrollRunId: runId })
    .where(
      and(
        inArray(s.hrActions.kind, ["incentive", "penalty"]),
        eq(s.hrActions.status, "approved"),
        isNull(s.hrActions.payrollRunId),
        inArray(s.hrActions.employeeId, employeeIds),
        lte(s.hrActions.actionDate, end),
      ),
    )
    .returning({ employeeId: s.hrActions.employeeId, kind: s.hrActions.kind, amount: s.hrActions.amount });
  for (const r of rows) {
    const d = out.get(r.employeeId) ?? { incentives: 0, penalties: 0 };
    if (r.kind === "incentive") d.incentives = r2(d.incentives + num(r.amount));
    else d.penalties = r2(d.penalties + num(r.amount));
    out.set(r.employeeId, d);
  }
  return out;
}

const overlapDays = (from: string, to: string, start: string, end: string) => {
  const a = from > start ? from : start;
  const b = to < end ? to : end;
  return b < a ? 0 : Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;
};

/** أيام بلا أجر في الشهر: الإجازات المعتمدة بدون راتب، وأيام الغياب في سجل الحضور. */
async function unpaidDays(tx: Tx, employeeIds: number[], start: string, end: string) {
  const out = new Map<number, number>();
  if (!employeeIds.length) return out;
  const leaves = await tx
    .select({ employeeId: s.leaveRequests.employeeId, fromDate: s.leaveRequests.fromDate, toDate: s.leaveRequests.toDate })
    .from(s.leaveRequests)
    .innerJoin(s.leaveTypes, eq(s.leaveTypes.id, s.leaveRequests.typeId))
    .where(
      and(
        eq(s.leaveRequests.status, "approved"),
        eq(s.leaveTypes.paid, false),
        inArray(s.leaveRequests.employeeId, employeeIds),
        lte(s.leaveRequests.fromDate, end),
        sql`${s.leaveRequests.toDate} >= ${start}`,
      ),
    );
  for (const l of leaves) out.set(l.employeeId, (out.get(l.employeeId) ?? 0) + overlapDays(l.fromDate, l.toDate, start, end));
  const absent = await tx
    .select({ employeeId: s.attendance.employeeId, n: sql<number>`count(*)::int` })
    .from(s.attendance)
    .where(and(eq(s.attendance.status, "absent"), inArray(s.attendance.employeeId, employeeIds), sql`${s.attendance.day} between ${start} and ${end}`))
    .groupBy(s.attendance.employeeId);
  for (const a of absent) out.set(a.employeeId, (out.get(a.employeeId) ?? 0) + a.n);
  return out;
}

const serviceYears = (hireDate: string | null, asOf: string) =>
  hireDate ? (Date.parse(asOf) - Date.parse(hireDate)) / (365.25 * 86_400_000) : null;

/**
 * حد قسط السلفة في المسير (قرار أحمد 2026-12-12، صفحة وزارة الموارد البشرية عن الحسم من الأجر):
 * سداد قرض صاحب العمل دون موافقة خطية لا يزيد عن 10% من الأجر، وكل الاستقطاعات معاً
 * (التأمينات والجزاءات والمخالفات والخصومات والسلف) لا تزيد عن نصف الأجر. ما زاد يبقى على السلفة للشهر التالي.
 */
function advanceCap(
  pre: { earnings: number; gosiEmployee: number },
  b: { additions: number; incentives: number; deductions: number; penalties: number; violations: number },
  adv: AdvanceDue | undefined,
) {
  if (!adv) return { planned: 0, max: 0 };
  // الأجر المستحق في الشهر: الأساسي والبدلات بعد الغياب (دون الإضافات والحوافز والعمولات)
  const wage = Math.max(0, r2(pre.earnings - b.additions - b.incentives + b.deductions));
  const room = Math.max(0, r2(wage / 2 - pre.gosiEmployee - b.penalties - b.violations - b.deductions));
  const ten = r2(wage * 0.1);
  const planned = Math.min(r2(Math.min(adv.unconsentedInst, ten) + adv.consentedInst), room);
  const max = Math.min(r2(Math.min(adv.unconsented, ten) + adv.consented), room);
  return { planned: r2(planned), max: r2(max) };
}

type LineRow = typeof s.payrollLines.$inferSelect;
type Adjust = Pick<LineRow, "absenceDays" | "additions" | "deductions" | "advanceDeduction" | "notes">;

/** يبني سطور المسير من بيانات الموظفين والعمولات والسلف، مع الإبقاء على التعديلات اليدوية. */
async function buildLines(tx: Tx, runId: number, month: string, keep: Map<number, Adjust>, excluded: number[] = []) {
  const { start, end } = monthRange(month);
  const out = new Set(excluded);
  const emps = (await tx
    .select({ e: s.employees, driverId: s.drivers.id })
    .from(s.employees)
    .leftJoin(s.drivers, eq(s.drivers.employeeId, s.employees.id))
    .where(and(inArray(s.employees.status, ["active", "on_leave"]), or(isNull(s.employees.hireDate), lte(s.employees.hireDate, end))))
    .orderBy(asc(s.employees.nameAr))).filter((x) => !out.has(x.e.id));
  const ids = emps.map((x) => x.e.id);
  const commissions = await commissionsFor(
    tx,
    emps.filter((x) => x.e.payableAccountId != null).map((x) => ({ accountId: x.e.payableAccountId!, employeeId: x.e.id })),
    start,
    end,
  );
  const advances = await advanceDue(tx, ids);
  const violations = await claimViolations(tx, runId, emps.map((x) => x.driverId).filter((v): v is number => v != null), end);
  const hr = await claimHrActions(tx, runId, ids, end);
  const unpaid = await unpaidDays(tx, ids, start, end);
  // سائق بلا مركبة بعد: تُحمَّل تكلفته على الإدارة العامة
  const [adm] = await tx.select({ id: s.costCenters.id }).from(s.costCenters).where(eq(s.costCenters.code, "ADM"));
  await tx.delete(s.payrollLines).where(eq(s.payrollLines.runId, runId));
  const values = [];
  const capped: { employeeId: number; name: string; max: number }[] = [];
  for (const { e, driverId } of emps) {
    const k = keep.get(e.id);
    const adv = advances.get(e.id);
    const h = hr.get(e.id);
    const leaveDays = unpaid.get(e.id) ?? 0;
    const base = {
      basic: num(e.basicSalary),
      housing: num(e.housingAllowance),
      otherAllowances: num(e.allowances),
      absenceDays: num(k?.absenceDays),
      additions: num(k?.additions),
      deductions: num(k?.deductions),
      commissions: commissions.get(e.payableAccountId ?? -1)?.total ?? 0,
      carriedCommissions: commissions.get(e.payableAccountId ?? -1)?.carried ?? 0,
      violations: driverId ? (violations.get(driverId) ?? 0) : 0,
      advanceDeduction: 0,
      incentives: h?.incentives ?? 0,
      penalties: h?.penalties ?? 0,
      leaveDays,
    };
    const inputs = {
      ...base,
      absenceDays: base.absenceDays + leaveDays,
      isSaudi: e.isSaudi,
      gosiSubject: e.gosiSubject,
      gosiNewLaw: e.gosiNewLaw,
      month: start,
      workDays: monthWorkDays(e.hireDate, start, end),
      serviceYears: serviceYears(e.hireDate, end),
    };
    // قسط السلفة بحد نظام العمل: يُحسب السطر دونه أولاً لمعرفة الأجر والاستقطاعات الأخرى
    const pre = computePayrollLine(inputs);
    const cap = advanceCap(pre, base, adv);
    base.advanceDeduction = k ? Math.min(num(k.advanceDeduction), cap.max) : cap.planned;
    if (k && num(k.advanceDeduction) > cap.max) capped.push({ employeeId: e.id, name: e.nameAr, max: cap.max });
    const c = computePayrollLine({ ...inputs, advanceDeduction: base.advanceDeduction });
    values.push({
      runId,
      employeeId: e.id,
      driverId,
      costCenterId: driverId ? ((await driverCostCenter(tx, driverId, end)) ?? adm?.id ?? null) : null,
      ...Object.fromEntries(Object.entries(base).map(([key, v]) => [key, String(v)])),
      // من عُيّن خلال الشهر: الأجر المحفوظ في السطر بنسبة أيام عمله (ومنه القيد والقسيمة)
      basic: String(c.basic),
      housing: String(c.housing),
      otherAllowances: String(c.otherAllowances),
      workDays: String(c.workDays),
      absenceDeduction: String(c.absenceDeduction),
      gosiEmployee: String(c.gosiEmployee),
      gosiEmployer: String(c.gosiEmployer),
      eosbAccrual: String(c.eosbAccrual),
      net: String(c.net),
      notes: k?.notes ?? null,
    } as typeof s.payrollLines.$inferInsert);
  }
  if (values.length) await tx.insert(s.payrollLines).values(values);
  return { count: values.length, capped };
}

/** مسير شهر جديد بسطر لكل موظف نشط. */
export async function createPayrollRun(db: Db, input: { month: string; userId?: number; notes?: string | null }) {
  const { start } = monthRange(input.month);
  return db.transaction(async (tx) => {
    const [exists] = await tx.select({ id: s.payrollRuns.id }).from(s.payrollRuns).where(eq(s.payrollRuns.month, start));
    if (exists) throw new Error(`مسير ${monthLabel(start)} موجود مسبقاً`);
    const number = await nextDocumentNumber(tx, "payroll_run", "PR", Number(start.slice(0, 4)));
    const [run] = await tx.insert(s.payrollRuns).values({ number, month: start, notes: input.notes || null, createdBy: input.userId }).returning();
    const { count } = await buildLines(tx, run.id, start, new Map());
    if (!count) throw new Error("لا يوجد موظفون نشطون لهذا الشهر");
    return run;
  });
}

/** تحديث المسودة من بيانات الموظفين والعمولات (بعد اعتماد شحنات جديدة مثلاً)، مع الإبقاء على الإدخالات اليدوية. */
export async function refreshPayrollRun(db: Db, runId: number) {
  return db.transaction(async (tx) => {
    const run = await lockRun(tx, runId);
    if (run.status !== "draft") throw new Error("التحديث متاح للمسودة فقط");
    const lines = await tx.select().from(s.payrollLines).where(eq(s.payrollLines.runId, runId));
    await buildLines(tx, runId, run.month, new Map(lines.map((l) => [l.employeeId, l])), run.excludedEmployeeIds);
  });
}

/**
 * حذف موظف من مسودة المسير أو إرجاعه (طلب أحمد 2026-11-30): المحذوف لا يعيده «تحديث المسير»،
 * وتُفك عنه مخالفاته وجزاءاته المحجوزة فتنتظر مسيراً آخر. تعديلات باقي الموظفين تبقى.
 */
export async function setPayrollLineExcluded(db: Db, runId: number, employeeId: number, excluded: boolean) {
  return db.transaction(async (tx) => {
    const run = await lockRun(tx, runId);
    if (run.status !== "draft") throw new Error("المسير معتمد؛ أرجعه لمسودة أولاً");
    const list = new Set(run.excludedEmployeeIds);
    if (excluded) list.add(employeeId);
    else list.delete(employeeId);
    const next = [...list];
    await tx.update(s.payrollRuns).set({ excludedEmployeeIds: next }).where(eq(s.payrollRuns.id, runId));
    const lines = await tx.select().from(s.payrollLines).where(eq(s.payrollLines.runId, runId));
    await buildLines(tx, runId, run.month, new Map(lines.map((l) => [l.employeeId, l])), next);
  });
}

export interface PayrollAdjustment {
  employeeId: number;
  absenceDays?: number | null;
  additions?: number | null;
  deductions?: number | null;
  advanceDeduction?: number | null;
  notes?: string | null;
}

/** إدخال الغياب والإضافات والخصومات وقسط السلفة على سطور المسودة (من الجدول أو لصقاً من Excel). */
export async function adjustPayrollLines(db: Db, runId: number, rows: PayrollAdjustment[]) {
  return db.transaction(async (tx) => {
    const run = await lockRun(tx, runId);
    if (run.status !== "draft") throw new Error("المسير معتمد؛ أرجعه لمسودة للتعديل");
    const lines = await tx.select().from(s.payrollLines).where(eq(s.payrollLines.runId, runId));
    const keep = new Map<number, Adjust>(lines.map((l) => [l.employeeId, l]));
    const advances = await advanceDue(tx, rows.map((r) => r.employeeId));
    for (const r of rows) {
      const cur = keep.get(r.employeeId);
      if (!cur) throw new Error("الموظف ليس في هذا المسير؛ حدّث المسير أولاً");
      for (const [key, v] of [["absenceDays", r.absenceDays], ["additions", r.additions], ["deductions", r.deductions], ["advanceDeduction", r.advanceDeduction]] as const) {
        if (v != null && v < 0) throw new Error("لا تُقبل قيم سالبة");
        if (key === "absenceDays" && v != null && v > 30) throw new Error("أيام الغياب لا تتجاوز 30");
      }
      const outstanding = advances.get(r.employeeId)?.outstanding ?? 0;
      if (r.advanceDeduction != null && r.advanceDeduction > outstanding) throw new Error(`قسط السلفة أكبر من المتبقي عليه (${outstanding})`);
      keep.set(r.employeeId, {
        absenceDays: r.absenceDays != null ? String(r.absenceDays) : cur.absenceDays,
        additions: r.additions != null ? String(r.additions) : cur.additions,
        deductions: r.deductions != null ? String(r.deductions) : cur.deductions,
        advanceDeduction: r.advanceDeduction != null ? String(r.advanceDeduction) : cur.advanceDeduction,
        notes: r.notes !== undefined && r.notes !== null ? r.notes || null : cur.notes,
      });
    }
    const { capped } = await buildLines(tx, runId, run.month, keep, run.excludedEmployeeIds);
    const asked = capped.filter((c) => rows.some((r) => r.employeeId === c.employeeId && r.advanceDeduction != null));
    if (asked.length)
      throw new Error(
        asked.map((c) => `قسط سلفة ${c.name} يتجاوز حد نظام العمل؛ الحد هذا الشهر ${c.max}`).join("، ") +
          " (دون موافقة خطية 10% من الأجر، وكل الاستقطاعات معاً لا تزيد عن نصفه)",
      );
  });
}

/** قيد الاستحقاق لسطور المسير (بدون العمولات والمخالفات لأنها مقيدة على ذمة الموظف عند تسجيلها). */
export async function payrollPostingLines(tx: Tx, run: { number: string; month: string }, lines: (LineRow & { name: string; payableAccountId: number | null })[]) {
  const acc = {
    driver: await accountIdByCode(tx, PAYROLL_ACCOUNTS.driverSalaries),
    staff: await accountIdByCode(tx, PAYROLL_ACCOUNTS.staffSalaries),
    gosiExp: await accountIdByCode(tx, PAYROLL_ACCOUNTS.gosiExpense),
    eosbExp: await accountIdByCode(tx, PAYROLL_ACCOUNTS.eosbExpense),
    gosiPay: await accountIdByCode(tx, PAYROLL_ACCOUNTS.gosiPayable),
    eosbProv: await accountIdByCode(tx, PAYROLL_ACCOUNTS.eosbProvision),
    advances: await accountIdByCode(tx, PAYROLL_ACCOUNTS.advances),
    penalties: await accountIdByCode(tx, PAYROLL_ACCOUNTS.penalties),
  };
  const out: LineInput[] = [];
  const pair = (debit: LineInput, credit: LineInput, amount: number) => {
    const a = r2(amount);
    if (a <= 0) return;
    out.push({ ...debit, debit: a }, { ...credit, credit: a });
  };
  for (const l of lines) {
    if (!l.payableAccountId) throw new Error(`لا يوجد حساب رواتب مستحقة للموظف ${l.name}`);
    if (l.driverId && !l.costCenterId) throw new Error(`السائق ${l.name} بلا مركز تكلفة؛ أسنده لمركبة ثم حدّث المسير`);
    const earnings = r2(num(l.basic) + num(l.housing) + num(l.otherAllowances) + num(l.additions) + num(l.incentives) - num(l.absenceDeduction) - num(l.deductions));
    if (earnings < 0) throw new Error(`خصومات ${l.name} أكبر من استحقاقه`);
    const payable = { accountId: l.payableAccountId, driverId: l.driverId };
    const tag = `${l.name} – ${monthLabel(run.month)}`;
    pair(
      { accountId: l.driverId ? acc.driver : acc.staff, costCenterId: l.costCenterId, driverId: l.driverId, description: `راتب ${tag}` },
      { ...payable, description: `راتب ${tag}` },
      earnings,
    );
    pair({ ...payable, description: `حصة الموظف في التأمينات – ${tag}` }, { accountId: acc.gosiPay, description: `حصة الموظف في التأمينات – ${tag}` }, num(l.gosiEmployee));
    pair({ ...payable, description: `جزاءات – ${tag}` }, { accountId: acc.penalties, description: `جزاءات محتجزة – ${tag}` }, num(l.penalties));
    pair({ ...payable, description: `قسط سلفة – ${tag}` }, { accountId: acc.advances, description: `قسط سلفة – ${tag}` }, num(l.advanceDeduction));
    pair({ accountId: acc.gosiExp, costCenterId: l.costCenterId, description: `حصة المنشأة في التأمينات – ${tag}` }, { accountId: acc.gosiPay, description: `حصة المنشأة في التأمينات – ${tag}` }, num(l.gosiEmployer));
    pair({ accountId: acc.eosbExp, costCenterId: l.costCenterId, description: `مخصص نهاية الخدمة – ${tag}` }, { accountId: acc.eosbProv, description: `مخصص نهاية الخدمة – ${tag}` }, num(l.eosbAccrual));
  }
  return out;
}

async function runLines(tx: Tx, runId: number) {
  return tx
    .select({ l: s.payrollLines, name: s.employees.nameAr, payableAccountId: s.employees.payableAccountId })
    .from(s.payrollLines)
    .innerJoin(s.employees, eq(s.employees.id, s.payrollLines.employeeId))
    .where(eq(s.payrollLines.runId, runId))
    .orderBy(asc(s.employees.nameAr))
    .then((rows) => rows.map((r) => ({ ...r.l, name: r.name, payableAccountId: r.payableAccountId })));
}

/** الاعتماد: قيد الاستحقاق بتاريخ آخر الشهر، واستقطاع أقساط السلف من الأقدم. */
export async function approvePayrollRun(db: Db, runId: number, opts: { userId?: number } = {}) {
  return db.transaction(async (tx) => {
    const run = await lockRun(tx, runId);
    if (run.status !== "draft") throw new Error(`المسير ${run.number} معتمد مسبقاً`);
    const lines = await runLines(tx, runId);
    if (!lines.length) throw new Error("المسير بلا سطور");
    const { end } = monthRange(run.month);
    // مخالفة سُجلت أو حُذفت بعد بناء المسير: يجب تحديثه حتى يطابق الخصم المحجوز
    const claimed = await tx
      .select({ driverId: s.trafficViolations.driverId, total: sql<string>`sum(${s.trafficViolations.amount})` })
      .from(s.trafficViolations)
      .where(eq(s.trafficViolations.payrollRunId, runId))
      .groupBy(s.trafficViolations.driverId);
    const byDriver = new Map(claimed.map((c) => [c.driverId, num(c.total)]));
    const lineDrivers = lines.map((l) => l.driverId).filter((v): v is number => v != null);
    const [late] = lineDrivers.length
      ? await tx
          .select({ id: s.trafficViolations.id })
          .from(s.trafficViolations)
          .where(
            and(
              eq(s.trafficViolations.chargeTo, "driver"),
              isNull(s.trafficViolations.payrollRunId),
              inArray(s.trafficViolations.driverId, lineDrivers),
              lte(s.trafficViolations.violationDate, end),
            ),
          )
          .limit(1)
      : [];
    if (late || lines.some((l) => l.driverId && r2(byDriver.get(l.driverId) ?? 0) !== r2(num(l.violations)))) {
      throw new Error("سُجلت مخالفات بعد إعداد المسير؛ اضغط «تحديث المسير» ثم اعتمده");
    }
    const [lateHr] = await tx
      .select({ id: s.hrActions.id })
      .from(s.hrActions)
      .where(
        and(
          inArray(s.hrActions.kind, ["incentive", "penalty"]),
          eq(s.hrActions.status, "approved"),
          isNull(s.hrActions.payrollRunId),
          inArray(s.hrActions.employeeId, lines.map((l) => l.employeeId)),
          lte(s.hrActions.actionDate, end),
        ),
      )
      .limit(1);
    if (lateHr) throw new Error("اعتُمدت جزاءات أو حوافز بعد إعداد المسير؛ اضغط «تحديث المسير» ثم اعتمده");
    // اعتماد مسير شهر لم ينتهِ: قيده بتاريخ آخر الشهر (مستقبلي)، فيُسأل المستخدم قبل الترحيل
    if (end > todayRiyadh() && (await negMode()) === "ask") {
      throw new Error(
        `${NEG_CONFIRM}قيد استحقاق رواتب ${monthLabel(run.month)} يُرحّل بتاريخ آخر الشهر ${end.split("-").reverse().join("/")}، وهو بعد اليوم، فيظهر في التقارير قبل انتهاء الشهر.\nالأفضل اعتماده بعد آخر يوم في الشهر. هل تريد اعتماده الآن؟`,
      );
    }
    const entry = await createJournalEntryTx(tx, {
      entryDate: end,
      description: `مسير رواتب ${monthLabel(run.month)} – ${run.number}`,
      source: { type: "payroll_run", id: run.id },
      post: true,
      userId: opts.userId,
      lines: await payrollPostingLines(tx, run, lines),
    });
    for (const l of lines) {
      let left = num(l.advanceDeduction);
      if (left <= 0) continue;
      const advs = await tx
        .select()
        .from(s.employeeAdvances)
        .where(and(eq(s.employeeAdvances.employeeId, l.employeeId), eq(s.employeeAdvances.status, "paid")))
        // الموافق عليها خطياً أولاً، فلا يتجاوز ما يُسدد من غيرها حد 10% من الأجر
        .orderBy(desc(s.employeeAdvances.writtenConsent), asc(s.employeeAdvances.advanceDate), asc(s.employeeAdvances.id))
        .for("update");
      for (const a of advs) {
        if (left <= 0) break;
        const take = r2(Math.min(left, num(a.amount) - num(a.repaidAmount)));
        if (take <= 0) continue;
        const repaid = r2(num(a.repaidAmount) + take);
        await tx
          .update(s.employeeAdvances)
          .set({ repaidAmount: String(repaid), status: repaid >= num(a.amount) ? "settled" : "paid" })
          .where(eq(s.employeeAdvances.id, a.id));
        left = r2(left - take);
      }
      if (left > 0) throw new Error(`قسط سلفة ${l.name} أكبر من المتبقي عليه`);
    }
    await tx.update(s.payrollRuns).set({ status: "approved", journalEntryId: entry.id, approvedBy: opts.userId ?? null }).where(eq(s.payrollRuns.id, runId));
    return entry;
  });
}

/** الإرجاع لمسودة: يلغي القيد ويعيد أقساط السلف (من الأحدث). لا يُرجع مسير قبل مسير أحدث معتمد. */
export async function revertPayrollRun(db: Db, runId: number) {
  return db.transaction(async (tx) => {
    const run = await lockRun(tx, runId);
    if (run.status !== "approved") throw new Error(run.status === "paid" ? "ألغِ الصرف أولاً" : "المسير مسودة");
    const [anyPay] = await tx.select({ id: s.payrollPayments.id }).from(s.payrollPayments).where(eq(s.payrollPayments.runId, runId)).limit(1);
    if (anyPay) throw new Error("ألغِ دفعات الصرف أولاً ثم أرجع المسير");
    const [later] = await tx
      .select({ number: s.payrollRuns.number })
      .from(s.payrollRuns)
      .where(and(gt(s.payrollRuns.month, run.month), inArray(s.payrollRuns.status, ["approved", "paid"])));
    if (later) throw new Error(`أرجع المسير الأحدث ${later.number} أولاً`);
    const lines = await tx.select().from(s.payrollLines).where(eq(s.payrollLines.runId, runId));
    for (const l of lines) {
      let left = num(l.advanceDeduction);
      if (left <= 0) continue;
      const advs = await tx
        .select()
        .from(s.employeeAdvances)
        .where(and(eq(s.employeeAdvances.employeeId, l.employeeId), inArray(s.employeeAdvances.status, ["paid", "settled"])))
        .orderBy(asc(s.employeeAdvances.writtenConsent), desc(s.employeeAdvances.advanceDate), desc(s.employeeAdvances.id))
        .for("update");
      for (const a of advs) {
        if (left <= 0) break;
        const back = r2(Math.min(left, num(a.repaidAmount)));
        if (back <= 0) continue;
        await tx.update(s.employeeAdvances).set({ repaidAmount: String(r2(num(a.repaidAmount) - back)), status: "paid" }).where(eq(s.employeeAdvances.id, a.id));
        left = r2(left - back);
      }
    }
    await tx.update(s.payrollRuns).set({ status: "draft", journalEntryId: null, approvedBy: null }).where(eq(s.payrollRuns.id, runId));
    if (run.journalEntryId) await deleteEntryTx(tx, run.journalEntryId);
  });
}

/** المبلغ الذي يقيده المسير دائناً لحساب راتب الموظف: الاستحقاق ناقص التأمينات والجزاءات وقسط السلفة (كما في payrollPostingLines). */
const accrualCredit = (l: LineRow) =>
  r2(num(l.basic) + num(l.housing) + num(l.otherAllowances) + num(l.additions) + num(l.incentives) - num(l.absenceDeduction) - num(l.deductions) - num(l.gosiEmployee) - num(l.penalties) - num(l.advanceDeduction));

export interface PayrollBalance {
  employeeId: number;
  name: string;
  net: number;
  /** ما بقي في حساب راتبه من قبل هذا الشهر (موجب له، سالب عليه). */
  prev: number;
  /** صافي الشهر + الرصيد السابق = رصيد حسابه في الدفتر في آخر الشهر بعد قيد المسير. */
  due: number;
  paid: number;
  /** الباقي له من هذا المسير، ولا يزيد عن رصيد حسابه الآن. */
  left: number;
  /** الباقي رُحّل لمسير أحدث معتمد (يظهر فيه رصيداً سابقاً) فيُصرف من هناك. */
  carriedTo: { id: number; month: string } | null;
  payments: { amount: number; date: string; account: string; entryId: number; entry: string }[];
}

/**
 * أرصدة المسير لكل موظف (قرار أحمد 2026-12-11) مأخوذة من الدفتر حتى تطابق كشف الموظف:
 * المستحق = رصيد حساب راتبه حتى آخر الشهر دون قيد هذا المسير ودفعاته + ما يقيده المسير له،
 * والرصيد السابق = المستحق − صافي الشهر (فالعمولات والمخالفات المقيدة خلال الشهر لا تُحسب مرتين).
 */
export async function payrollRunBalances(db: Db | Tx, runId: number): Promise<Map<number, PayrollBalance>> {
  const [run] = await db.select().from(s.payrollRuns).where(eq(s.payrollRuns.id, runId));
  if (!run) throw new Error("المسير غير موجود");
  const { end } = monthRange(run.month);
  const lines = await db
    .select({ l: s.payrollLines, name: s.employees.nameAr, account: s.employees.payableAccountId })
    .from(s.payrollLines)
    .innerJoin(s.employees, eq(s.employees.id, s.payrollLines.employeeId))
    .where(eq(s.payrollLines.runId, runId));
  const out = new Map<number, PayrollBalance>();
  if (!lines.length) return out;
  const je = s.journalEntries;
  const pays = await db
    .select({ p: s.payrollPayments, account: s.accounts.nameAr, entry: je.number })
    .from(s.payrollPayments)
    .innerJoin(s.accounts, eq(s.accounts.id, s.payrollPayments.accountId))
    .innerJoin(je, eq(je.id, s.payrollPayments.entryId))
    .where(eq(s.payrollPayments.runId, runId))
    .orderBy(asc(s.payrollPayments.paymentDate), asc(s.payrollPayments.id));
  const skip = [...new Set([run.journalEntryId, ...pays.map((p) => p.p.entryId)].filter((v): v is number => v != null))];
  const accountIds = lines.map((x) => x.account).filter((v): v is number => v != null);
  const bal = (until: string | null) =>
    accountIds.length
      ? db
          .select({ accountId: s.journalLines.accountId, total: sql<string>`sum(${s.journalLines.creditBase} - ${s.journalLines.debitBase})` })
          .from(s.journalLines)
          .innerJoin(je, eq(je.id, s.journalLines.entryId))
          .where(
            and(
              eq(je.status, "posted"),
              inArray(s.journalLines.accountId, accountIds),
              ...(until ? [lte(je.entryDate, until), ...(skip.length ? [sql`${je.id} not in (${sql.join(skip.map((v) => sql`${v}`), sql`, `)})`] : [])] : []),
            ),
          )
          .groupBy(s.journalLines.accountId)
          .then((rows) => new Map(rows.map((r) => [r.accountId, num(r.total)])))
      : Promise.resolve(new Map<number, number>());
  const [atEnd, now, later] = await Promise.all([
    bal(end),
    bal(null),
    db
      .select({ employeeId: s.payrollLines.employeeId, id: s.payrollRuns.id, month: s.payrollRuns.month })
      .from(s.payrollLines)
      .innerJoin(s.payrollRuns, eq(s.payrollRuns.id, s.payrollLines.runId))
      .where(and(gt(s.payrollRuns.month, run.month), inArray(s.payrollRuns.status, ["approved", "paid"]), inArray(s.payrollLines.employeeId, lines.map((x) => x.l.employeeId))))
      .orderBy(asc(s.payrollRuns.month)),
  ]);
  const posted = run.status !== "draft";
  for (const { l, name, account } of lines) {
    const net = num(l.net);
    const due = r2((account ? (atEnd.get(account) ?? 0) : 0) + accrualCredit(l));
    const mine = pays.filter((p) => p.p.employeeId === l.employeeId);
    const paid = r2(mine.reduce((t, p) => t + num(p.p.amount), 0));
    const next = later.find((x) => x.employeeId === l.employeeId);
    const current = account ? (now.get(account) ?? 0) : 0;
    const left = !posted ? r2(due - paid) : next ? 0 : r2(Math.max(0, Math.min(due - paid, current)));
    out.set(l.employeeId, {
      employeeId: l.employeeId,
      name,
      net,
      prev: r2(due - net),
      due,
      paid,
      left,
      carriedTo: next ? { id: next.id, month: next.month } : null,
      payments: mine.map((p) => ({ amount: num(p.p.amount), date: p.p.paymentDate, account: p.account, entryId: p.p.entryId!, entry: p.entry })),
    });
  }
  return out;
}

/**
 * صرف راتب موظف أو أكثر من مسير معتمد (قرار أحمد 2026-12-11): المبلغ افتراضياً رصيده كله ويمكن تقليله،
 * فيُخصم من رصيده المبلغ المصروف فقط والباقي يبقى له. قيد واحد للدفعة: مدين حساب راتب كل موظف، دائن الحساب المصروف منه.
 * الصرف بعد الاعتماد بأي تاريخ من أول الشهر (قراره)، والمسير «مصروف» حين لا يبقى لأحد شيء.
 */
export async function payPayrollEmployees(
  db: Db,
  runId: number,
  opts: { accountId: number; paymentDate: string; rows: { employeeId: number; amount: number }[]; userId?: number },
) {
  return db.transaction(async (tx) => {
    const run = await lockRun(tx, runId);
    if (run.status === "draft") throw new Error("اعتمد المسير قبل الصرف");
    const { start } = monthRange(run.month);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.paymentDate)) throw new Error("اختر تاريخ الصرف");
    if (opts.paymentDate < start) throw new Error(`تاريخ الصرف قبل بداية شهر المسير (${start.split("-").reverse().join("/")})`);
    const cash = await cashAccount(tx, opts.accountId, "الحساب الذي يُصرف منه");
    const rows = opts.rows.map((r) => ({ employeeId: r.employeeId, amount: r2(r.amount) })).filter((r) => r.amount !== 0);
    if (!rows.length) throw new Error("اكتب مبلغاً لموظف واحد على الأقل");
    if (new Set(rows.map((r) => r.employeeId)).size !== rows.length) throw new Error("الموظف مكرر في الدفعة");
    const balances = await payrollRunBalances(tx, runId);
    const emps = await tx
      .select({ id: s.employees.id, account: s.employees.payableAccountId, driverId: s.drivers.id })
      .from(s.employees)
      .leftJoin(s.drivers, eq(s.drivers.employeeId, s.employees.id))
      .where(inArray(s.employees.id, rows.map((r) => r.employeeId)));
    const lines: LineInput[] = [];
    for (const r of rows) {
      const b = balances.get(r.employeeId);
      const emp = emps.find((e) => e.id === r.employeeId);
      if (!b || !emp?.account) throw new Error("الموظف ليس في هذا المسير");
      if (r.amount < 0) throw new Error(`المبلغ لـ ${b.name} بالسالب`);
      if (b.carriedTo) throw new Error(`الباقي لـ ${b.name} رُحّل إلى مسير ${monthLabel(b.carriedTo.month)}؛ اصرفه من هناك`);
      if (b.left <= 0) throw new Error(`لا يوجد مستحق لـ ${b.name} في هذا المسير`);
      if (r.amount > b.left + 0.001) throw new Error(`المبلغ لـ ${b.name} (${r.amount.toFixed(2)}) أكبر من المستحق له (${b.left.toFixed(2)})`);
      lines.push({ accountId: emp.account, driverId: emp.driverId, debit: r.amount, description: `صرف راتب ${b.name} – ${monthLabel(run.month)}` });
    }
    const total = r2(rows.reduce((t, r) => t + r.amount, 0));
    const label = `صرف رواتب ${monthLabel(run.month)} – ${run.number}`;
    // الدفعات أولاً: رقم أولها مصدر القيد (للمسير أكثر من دفعة، ومصدر القيد لا يتكرر)
    const saved = await tx
      .insert(s.payrollPayments)
      .values(rows.map((r) => ({ runId, employeeId: r.employeeId, amount: String(r.amount), accountId: cash.id, paymentDate: opts.paymentDate, createdBy: opts.userId ?? null })))
      .returning({ id: s.payrollPayments.id });
    const entry = await createJournalEntryTx(tx, {
      entryDate: opts.paymentDate,
      description: rows.length === 1 ? `صرف راتب ${balances.get(rows[0].employeeId)!.name} – ${monthLabel(run.month)} – ${run.number}` : label,
      source: { type: "payroll_pay", id: Math.min(...saved.map((x) => x.id)) },
      post: true,
      userId: opts.userId,
      lines: [...lines, { accountId: cash.id, credit: total, description: label }],
    });
    await tx.update(s.payrollPayments).set({ entryId: entry.id }).where(inArray(s.payrollPayments.id, saved.map((x) => x.id)));
    await syncRunPaidStatus(tx, runId);
    return entry;
  });
}

/** «مصروف» حين لا يبقى لأي موظف شيء من هذا المسير (صُرف أو رُحّل لمسير أحدث)، وإلا «معتمد». */
async function syncRunPaidStatus(tx: Tx, runId: number) {
  const balances = [...(await payrollRunBalances(tx, runId)).values()];
  const done = balances.every((b) => b.left <= 0) && balances.some((b) => b.paid > 0);
  await tx.update(s.payrollRuns).set({ status: done ? "paid" : "approved" }).where(eq(s.payrollRuns.id, runId));
}

/** إلغاء دفعة صرف واحدة: يحذف قيدها ودفعاتها فيعود المبلغ مستحقاً للموظفين. */
export async function revertPayrollPayment(db: Db, runId: number, entryId: number) {
  return db.transaction(async (tx) => {
    const run = await lockRun(tx, runId);
    const rows = await tx.select({ id: s.payrollPayments.id }).from(s.payrollPayments).where(and(eq(s.payrollPayments.runId, runId), eq(s.payrollPayments.entryId, entryId)));
    if (!rows.length) throw new Error("دفعة الصرف غير موجودة في هذا المسير");
    await tx.delete(s.payrollPayments).where(eq(s.payrollPayments.entryId, entryId));
    if (run.paymentEntryId === entryId) await tx.update(s.payrollRuns).set({ paymentEntryId: null, paymentDate: null, bankAccountId: null }).where(eq(s.payrollRuns.id, runId));
    await deleteEntryTx(tx, entryId);
    await syncRunPaidStatus(tx, runId);
  });
}

export async function deletePayrollRun(db: Db, runId: number, opts: { reason: string; userId?: number }) {
  if (!opts.reason.trim()) throw new Error("اكتب سبب الحذف");
  return db.transaction(async (tx) => {
    const run = await lockRun(tx, runId);
    if (run.status !== "draft") throw new Error("الحذف متاح للمسودة فقط");
    const lines = await tx.select().from(s.payrollLines).where(eq(s.payrollLines.runId, runId));
    await tx.insert(s.deletionLog).values({ entity: "payroll_run", entityId: String(runId), snapshot: { run, lines }, reason: opts.reason.trim(), userId: opts.userId });
    await tx.delete(s.payrollRuns).where(eq(s.payrollRuns.id, runId));
  });
}

/** ملف التحويل البنكي: الاسم والآيبان والباقي لكل موظف له مستحق لم يُصرف بعد. */
export async function bankTransferRows(db: Db, runId: number) {
  const balances = await payrollRunBalances(db, runId);
  const ids = [...balances.values()].filter((b) => b.left > 0).map((b) => b.employeeId);
  if (!ids.length) return [];
  const rows = await db
    .select({ id: s.employees.id, name: s.employees.nameAr, nationalId: s.employees.nationalId, bank: s.employees.bankName, iban: s.employees.iban })
    .from(s.employees)
    .where(inArray(s.employees.id, ids))
    .orderBy(asc(s.employees.nameAr));
  return rows.map(({ id, ...r }) => ({ ...r, net: balances.get(id)!.left }));
}

/** إجماليات المسير للعرض. */
export function payrollTotals(lines: LineRow[]) {
  const keys = ["basic", "housing", "otherAllowances", "absenceDeduction", "additions", "deductions", "commissions", "violations", "advanceDeduction", "incentives", "penalties", "gosiEmployee", "gosiEmployer", "eosbAccrual", "net"] as const;
  return Object.fromEntries(keys.map((k) => [k, r2(lines.reduce((t, l) => t + num(l[k]), 0))])) as Record<(typeof keys)[number], number>;
}

/**
 * مستند يدخل المسير (حافز، جزاء، مخالفة) واعتُمد بعد اعتماد مسير شهره (ملاحظة العميل التجريبي 2):
 * يدخل أول مسير مفتوح بعده. الدالة تعيد اسم ذلك الشهر لتاريخ المستند، أو null إن كان مسير شهره مفتوحاً.
 */
export async function payrollScheduler(db: Db | Tx) {
  const rows = await db.select({ month: s.payrollRuns.month }).from(s.payrollRuns).where(ne(s.payrollRuns.status, "draft"));
  const closed = new Set(rows.map((r) => r.month.slice(0, 7)));
  return (date: string) => {
    let m = date.slice(0, 7);
    if (!closed.has(m)) return null;
    while (closed.has(m)) {
      const [y, mo] = m.split("-").map(Number);
      m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
    }
    return monthLabel(`${m}-01`);
  };
}

/**
 * قسيمة راتب موظف في مسير (طلب أحمد 2026-12-11): بنود الشهر، والرصيد السابق، وكل سلفة بتاريخها ومبلغها وما سُدد منها
 * قبل هذا الشهر وقسط الشهر والمتبقي، والمخالفات والجزاءات والحوافز الداخلة فيه، وما صُرف وتاريخه.
 * المعرّف رقم سطر المسير (payroll_lines.id) حتى تُطبع وتُشارك مثل باقي المستندات.
 */
export async function payslipDoc(db: Db | Tx, lineId: number) {
  const [row] = await db
    .select({
      l: s.payrollLines,
      run: s.payrollRuns,
      e: s.employees,
      driverMobile: s.drivers.mobile,
      cc: s.costCenters.nameAr,
      accrual: s.journalEntries.number,
    })
    .from(s.payrollLines)
    .innerJoin(s.payrollRuns, eq(s.payrollRuns.id, s.payrollLines.runId))
    .innerJoin(s.employees, eq(s.employees.id, s.payrollLines.employeeId))
    .leftJoin(s.drivers, eq(s.drivers.employeeId, s.employees.id))
    .leftJoin(s.costCenters, eq(s.costCenters.id, s.payrollLines.costCenterId))
    .leftJoin(s.journalEntries, eq(s.journalEntries.id, s.payrollRuns.journalEntryId))
    .where(eq(s.payrollLines.id, lineId));
  if (!row) return null;
  const { l, run, e } = row;
  const [balances, advances, history, violations, hr] = await Promise.all([
    payrollRunBalances(db, run.id),
    db
      .select()
      .from(s.employeeAdvances)
      .where(and(eq(s.employeeAdvances.employeeId, e.id), inArray(s.employeeAdvances.status, ["paid", "settled"])))
      .orderBy(asc(s.employeeAdvances.advanceDate), asc(s.employeeAdvances.id)),
    db
      .select({ month: s.payrollRuns.month, ded: s.payrollLines.advanceDeduction })
      .from(s.payrollLines)
      .innerJoin(s.payrollRuns, eq(s.payrollRuns.id, s.payrollLines.runId))
      .where(and(eq(s.payrollLines.employeeId, e.id), inArray(s.payrollRuns.status, ["approved", "paid"]), sql`${s.payrollRuns.month} < ${run.month}`))
      .orderBy(asc(s.payrollRuns.month)),
    l.driverId
      ? db
          .select({ number: s.trafficViolations.number, date: s.trafficViolations.violationDate, type: s.trafficViolations.violationType, amount: s.trafficViolations.amount, plate: s.vehicles.plate })
          .from(s.trafficViolations)
          .innerJoin(s.vehicles, eq(s.vehicles.id, s.trafficViolations.vehicleId))
          .where(and(eq(s.trafficViolations.payrollRunId, run.id), eq(s.trafficViolations.driverId, l.driverId)))
          .orderBy(asc(s.trafficViolations.violationDate))
      : Promise.resolve([]),
    db
      .select({ number: s.hrActions.number, kind: s.hrActions.kind, date: s.hrActions.actionDate, amount: s.hrActions.amount, reason: s.hrActions.reason })
      .from(s.hrActions)
      .where(and(eq(s.hrActions.payrollRunId, run.id), eq(s.hrActions.employeeId, e.id)))
      .orderBy(asc(s.hrActions.actionDate)),
  ]);
  // أقساط السلف تُستقطع من الأقدم أولاً (كما في الاعتماد): نعيد التوزيع بترتيب المسيرات لنعرف ما سُدد قبل هذا الشهر وقسطه
  const before = new Map<number, number>();
  const alloc = (amount: number, into: Map<number, number>, base: Map<number, number>) => {
    let left = amount;
    for (const a of advances) {
      if (left <= 0) break;
      const room = r2(num(a.amount) - (base.get(a.id) ?? 0) - (into === base ? 0 : (into.get(a.id) ?? 0)));
      const take = r2(Math.min(left, room));
      if (take <= 0) continue;
      into.set(a.id, r2((into.get(a.id) ?? 0) + take));
      left = r2(left - take);
    }
  };
  for (const h of history) alloc(num(h.ded), before, before);
  const thisMonth = new Map<number, number>();
  alloc(num(l.advanceDeduction), thisMonth, before);
  const advRows = advances
    .map((a) => {
      const paidBefore = before.get(a.id) ?? 0;
      const now = thisMonth.get(a.id) ?? 0;
      return { number: a.number, date: a.advanceDate, amount: num(a.amount), installment: num(a.installment), paidBefore, thisMonth: now, remaining: r2(num(a.amount) - paidBefore - now) };
    })
    .filter((a) => a.thisMonth > 0 || (a.date <= monthRange(run.month).end && a.amount - a.paidBefore > 0.001));
  const bal = balances.get(e.id)!;
  return {
    line: l,
    run,
    employee: { id: e.id, name: e.nameAr, job: l.driverId ? "سائق" : (e.jobTitle ?? "إداري"), nationalId: e.nationalId, bank: e.bankName, iban: e.iban, mobile: e.mobile ?? row.driverMobile, costCenter: row.cc },
    accrualEntry: row.accrual,
    balance: bal,
    advances: advRows,
    violations: violations.map((v) => ({ ...v, amount: num(v.amount) })),
    hr: hr.map((h) => ({ ...h, amount: num(h.amount) })),
  };
}

export type PayslipDoc = NonNullable<Awaited<ReturnType<typeof payslipDoc>>>;
