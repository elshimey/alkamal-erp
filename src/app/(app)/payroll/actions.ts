"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { requirePermission } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { todayRiyadh } from "@/lib/dates";
import { toLatinDigits } from "@/lib/digits";
import { applyDocSheet, cell, saveSheetRows, type SheetRow } from "@/lib/sheet-server";
import { can } from "@/lib/permissions";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import {
  adjustPayrollLines,
  approvePayrollRun,
  advanceCapHint,
  createAdvance,
  updateAdvance,
  createPayrollRun,
  deleteAdvance,
  deletePayrollRun,
  payAdvance,
  payPayrollEmployees,
  refreshPayrollRun,
  revertAdvance,
  revertPayrollPayment,
  revertPayrollRun,
  setPayrollLineExcluded,
} from "@/lib/payroll";
import type { FormState } from "@/components/action-form";
import type { PanelResult } from "@/components/record-panel";

const refresh = (id?: number) => {
  revalidatePath("/payroll");
  revalidatePath("/payroll/advances");
  revalidatePath("/");
  if (id) revalidatePath(`/payroll/${id}`);
};

const done = async (fn: () => Promise<unknown>, ok: string, id?: number): Promise<FormState> => {
  try {
    await fn();
    refresh(id);
    return { ok };
  } catch (err) {
    return { error: errorMessage(err) };
  }
};

// ───────────── المسير ─────────────

export async function createRun(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requirePermission("payroll", "create");
  let id: number;
  try {
    id = (await createPayrollRun(db, { month: String(fd.get("month") || todayRiyadh().slice(0, 7)), userId: user.id })).id;
  } catch (err) {
    return { error: errorMessage(err) };
  }
  refresh();
  redirect(`/payroll/${id}`);
}

export async function adjustLines(runId: number, rows: SheetRow[]) {
  await requirePermission("payroll", "update");
  const result = await saveSheetRows(rows, async (r) => {
    await adjustPayrollLines(db, runId, [
      {
        employeeId: Number(cell.required(r.employeeId, "الموظف")),
        absenceDays: cell.number(r.absenceDays, "أيام الغياب"),
        additions: cell.number(r.additions, "الإضافات"),
        deductions: cell.number(r.deductions, "الخصومات"),
        advanceDeduction: cell.number(r.advanceDeduction, "قسط السلفة"),
        notes: cell.text(r.notes),
      },
    ]);
  });
  refresh(runId);
  return result;
}

/** نافذة «تعديل» سطر موظف في المسودة: الغياب والإضافات والخصومات وقسط السلفة والملاحظة. */
export async function saveLinePanel(runId: number, employeeId: number, fd: FormData): Promise<PanelResult> {
  await requirePermission("payroll", "update");
  const n = (k: string) => {
    const v = String(fd.get(k) ?? "").trim();
    return v === "" ? 0 : Number(v);
  };
  try {
    await adjustPayrollLines(db, runId, [
      { employeeId, absenceDays: n("absenceDays"), additions: n("additions"), deductions: n("deductions"), advanceDeduction: n("advanceDeduction"), notes: String(fd.get("notes") ?? "").trim() },
    ]);
  } catch (err) {
    return { error: errorMessage(err) };
  }
  refresh(runId);
  return { ok: "حُفظ سطر الموظف وأُعيد حساب صافيه", id: runId, label: "" };
}

export async function excludeLine(runId: number, employeeId: number, excluded: boolean): Promise<FormState> {
  await requirePermission("payroll", "update");
  return done(() => setPayrollLineExcluded(db, runId, employeeId, excluded), excluded ? "حُذف الموظف من هذا المسير، و«تحديث المسير» لا يعيده" : "أُرجع الموظف للمسير", runId);
}

export async function refreshRun(id: number): Promise<FormState> {
  await requirePermission("payroll", "update");
  return done(() => refreshPayrollRun(db, id), "حُدّث المسير من بيانات الموظفين والعمولات", id);
}

export async function approveRun(id: number): Promise<FormState> {
  const user = await requirePermission("payroll", "approve");
  return done(() => approvePayrollRun(db, id, { userId: user.id }), "اعتُمد المسير ورُحّل قيد الاستحقاق", id);
}

export async function revertRun(id: number): Promise<FormState> {
  await requirePermission("payroll", "revert");
  return done(() => revertPayrollRun(db, id), "أُرجع المسير لمسودة وأُلغي قيده", id);
}

/** صرف راتب موظف أو أكثر: صفوف «amount_<رقم الموظف>» من نافذة الصرف، والفارغ أو الصفر لا يُصرف. */
export async function payEmployees(id: number, _: FormState, fd: FormData): Promise<FormState> {
  const user = await requirePermission("payroll", "approve");
  const rows = [...fd.entries()]
    .filter(([k]) => k.startsWith("amount_"))
    .map(([k, v]) => ({ employeeId: Number(k.slice(7)), amount: Number(toLatinDigits(String(v)).replace(/,/g, "")) || 0 }))
    .filter((r) => Number.isInteger(r.employeeId) && r.amount);
  return done(
    () => payPayrollEmployees(db, id, { accountId: Number(fd.get("accountId")) || 0, paymentDate: String(fd.get("paymentDate") || todayRiyadh()), rows, userId: user.id }),
    rows.length === 1 ? "صُرف الراتب ورُحّل قيد الصرف" : `صُرفت رواتب ${rows.length} موظفين ورُحّل قيد الصرف`,
    id,
  );
}

export async function revertPay(id: number, entryId: number): Promise<FormState> {
  await requirePermission("payroll", "revert");
  return done(() => revertPayrollPayment(db, id, entryId), "أُلغيت دفعة الصرف وقيدها", id);
}

export async function deleteRun(id: number, _: FormState, fd: FormData): Promise<FormState> {
  const user = await requirePermission("payroll", "delete");
  try {
    await deletePayrollRun(db, id, { reason: String(fd.get("reason") || ""), userId: user.id });
  } catch (err) {
    return { error: errorMessage(err) };
  }
  refresh();
  redirect("/payroll");
}

// ───────────── السلف ─────────────

export async function saveAdvances(rows: SheetRow[]) {
  const user = await requirePermission("payroll", "create");
  const result = await saveSheetRows(rows, async (r) => void (await createAdvance(db, advanceRow(r, user.id))));
  refresh();
  return result;
}

/** صف ورقة السلف ← سلفة (ورقة الإضافة وورقة التعديل بالفحص نفسه). */
function advanceRow(r: SheetRow, userId: number) {
  const amount = cell.number(r.amount, "المبلغ");
  if (!amount) throw new Error("المبلغ إلزامي");
  return {
    employeeId: Number(cell.required(r.employeeId, "الموظف")),
    advanceDate: cell.date(r.date, "التاريخ") ?? todayRiyadh(),
    amount,
    installment: cell.number(r.installment, "القسط الشهري"),
    writtenConsent: r.writtenConsent === "yes",
    notes: cell.text(r.notes),
    userId,
  };
}

/** ورقة السلف: تعدّل التي لم تُصرف وتضيف سلفاً جديدة (طلب أحمد 2026-12-11). */
export async function saveAdvanceSheet(payload: string) {
  const user = await requirePermission("payroll", "update");
  const canAdd = can(user.perms, "payroll", "create");
  const res = await applyDocSheet(payload, {
    current: async (id) => {
      const [a] = await db.select().from(s.employeeAdvances).where(eq(s.employeeAdvances.id, id));
      if (!a) throw new Error("السلفة غير موجودة");
      return { employeeId: String(a.employeeId), date: a.advanceDate, amount: a.amount, installment: a.installment, writtenConsent: a.writtenConsent ? "yes" : "no", notes: a.notes ?? "" };
    },
    create: canAdd ? async (r) => createAdvance(db, advanceRow(r, user.id)) : undefined,
    update: (id, r) => updateAdvance(db, id, advanceRow(r, user.id)),
  });
  refresh();
  return res;
}

/** نافذة «+ سلفة» لموظف أو عدة موظفين بالمبلغ والقسط نفسه، كلها أو لا شيء (طلب أحمد 2026-11-30). */
export async function saveAdvancePanel(fd: FormData): Promise<PanelResult> {
  const user = await requirePermission("payroll", "create");
  const s = (k: string) => String(fd.get(k) ?? "").trim();
  const list = [...new Set(s("employeeIds").split(",").map(Number).filter((n) => n > 0))];
  if (!list.length) return { error: "اختر موظفاً واحداً على الأقل" };
  const amount = Number(s("amount"));
  if (!(amount > 0)) return { error: "المبلغ إلزامي وأكبر من صفر" };
  const ids: number[] = [];
  try {
    await db.transaction(async (tx) => {
      for (const employeeId of list)
        ids.push((await createAdvance(tx, { employeeId, advanceDate: s("date") || todayRiyadh(), amount, installment: s("installment") ? Number(s("installment")) : null, writtenConsent: fd.get("writtenConsent") === "on", notes: s("notes") || null, userId: user.id })).id);
    });
  } catch (err) {
    return { error: `${errorMessage(err)}. لم يُحفظ شيء` };
  }
  refresh();
  const hints = (await Promise.all(ids.map((id) => advanceCapHint(db, id)))).filter(Boolean);
  const ok = list.length === 1 ? "حُفظت السلفة مسودة، اصرفها من القائمة" : `حُفظت ${list.length} سلف مسودات، اصرفها من القائمة`;
  return { ok: [ok, ...hints].join("\n"), id: list[0], label: "السلفة" };
}

export async function payAdvanceAction(id: number, _: FormState, fd: FormData): Promise<FormState> {
  const user = await requirePermission("payroll", "approve");
  return done(() => payAdvance(db, id, { cashAccountId: Number(fd.get("cashAccountId")) || 0, userId: user.id }), "صُرفت السلفة ورُحّل قيدها");
}

export async function revertAdvanceAction(id: number): Promise<FormState> {
  await requirePermission("payroll", "revert");
  return done(() => revertAdvance(db, id), "أُلغي صرف السلفة");
}

export async function deleteAdvanceAction(id: number, _: FormState, fd: FormData): Promise<FormState> {
  const user = await requirePermission("payroll", "delete");
  return done(() => deleteAdvance(db, id, { reason: String(fd.get("reason") || "حذف"), userId: user.id }), "حُذفت السلفة");
}
