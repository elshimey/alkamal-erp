"use server";

import { NEG_CONFIRM } from "@/lib/neg-confirm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { requirePermission } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { applyDocSheet, cell, saveSheetRows, type SheetRow } from "@/lib/sheet-server";
import { todayRiyadh } from "@/lib/dates";
import {
  approveAdvanceRequest,
  approveCustody,
  approveEvaluation,
  approveHrAction,
  approveLeave,
  cancelCustody,
  cancelHrAction,
  cancelLeave,
  closeCustody,
  createCustody,
  updateCustody,
  updateHrAction,
  updateLeave,
  createHrAction,
  createLeave,
  deliverCustody,
  promoteEmployee,
  rejectAdvanceRequest,
  rejectLeave,
  revertCustody,
  revertEvaluation,
  saveAttendance,
  saveCriterion,
  saveEvaluation,
  saveHrSettings,
  saveLeaveType,
  type AttendanceMark,
} from "@/lib/hr";
import { ATTENDANCE_STATUS, HR_ACTION_KIND } from "@/data/hr";
import type { FormState } from "@/components/action-form";
import type { PanelResult } from "@/components/record-panel";
import { eq, inArray } from "drizzle-orm";
import { can } from "@/lib/permissions";
import * as s from "@/db/schema";
import type { Tx } from "@/db";

const refresh = () => {
  for (const p of ["/hr", "/hr/custody", "/hr/discipline", "/hr/leaves", "/hr/attendance", "/hr/evaluations", "/hr/advances", "/payroll", "/settings/hr", "/driver/balance"]) revalidatePath(p);
};

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const ids = (fd: FormData) => fd.getAll("ids").map(Number).filter(Boolean);

async function run(fn: () => Promise<string>): Promise<FormState> {
  try {
    const ok = await fn();
    refresh();
    return { ok };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

async function each(list: number[], noun: string, done: string, fn: (id: number) => Promise<unknown>): Promise<FormState> {
  if (!list.length) return { error: `حدد ${noun} من الجدول أولاً` };
  const errors: string[] = [];
  let ok = 0;
  for (const id of list) {
    try {
      await fn(id);
      ok++;
    } catch (err) {
      errors.push(errorMessage(err));
    }
  }
  refresh();
  if (!ok) return { error: errors.slice(0, 3).join(" · ") };
  return { ok: `${done} ${ok} من ${list.length}${errors.length ? `. لم يتم الباقي: ${errors.slice(0, 2).join(" · ")}` : ""}` };
}

// ───────────── العُهد ─────────────

export async function saveCustodyRows(rows: SheetRow[]) {
  const user = await requirePermission("custody", "create");
  const result = await saveSheetRows(rows, async (r) => void (await createCustody(db, custodyRow(r, user.id))));
  refresh();
  return result;
}

/** صف ورقة العهد ← مستند عهدة (ورقة الإضافة وورقة التعديل بالفحص نفسه). */
function custodyRow(r: SheetRow, userId: number) {
  const kind = cell.required(r.kind, "النوع");
  if (kind !== "cash" && kind !== "in_kind") throw new Error("النوع: نقدية أو عينية");
  return {
    kind,
    employeeId: Number(cell.required(r.employeeId, "الموظف")),
    docDate: cell.date(r.docDate, "التاريخ") ?? todayRiyadh(),
    description: cell.required(r.description, "الوصف"),
    quantity: cell.number(r.quantity, "الكمية"),
    amount: cell.number(r.amount, "المبلغ"),
    serialNo: cell.text(r.serialNo),
    isOpening: r.isOpening === "yes",
    notes: cell.text(r.notes),
    userId,
  } as const;
}

/** ورقة العهد: تعدّل المسودات وتضيف سطوراً جديدة (طلب أحمد 2026-12-11). */
export async function saveCustodySheet(payload: string) {
  const user = await requirePermission("custody", "update");
  const canAdd = can(user.perms, "custody", "create");
  const res = await applyDocSheet(payload, {
    current: async (id) => {
      const [c] = await db.select().from(s.custodyDocs).where(eq(s.custodyDocs.id, id));
      if (!c) throw new Error("مستند العهدة غير موجود");
      return { kind: c.kind, employeeId: String(c.employeeId), docDate: c.docDate, description: c.description, quantity: c.quantity, amount: c.amount, serialNo: c.serialNo ?? "", notes: c.notes ?? "" };
    },
    create: canAdd ? async (r) => createCustody(db, custodyRow(r, user.id)) : undefined,
    update: (id, r) => updateCustody(db, id, custodyRow(r, user.id)),
  });
  refresh();
  return res;
}

export async function custodyStep(id: number, step: "approve" | "revert" | "cancel"): Promise<FormState> {
  if (step === "approve") {
    const user = await requirePermission("custody", "approve");
    return run(async () => (await approveCustody(db, id, user.id), "اعتُمدت العهدة"));
  }
  if (step === "revert") {
    await requirePermission("custody", "revert");
    return run(async () => `أُرجعت العهدة إلى «${{ draft: "مسودة", approved: "معتمدة", delivered: "مسلّمة" }[await revertCustody(db, id)]}»`);
  }
  await requirePermission("custody", "delete");
  return run(async () => (await cancelCustody(db, id), "أُلغيت العهدة"));
}

export async function deliverCustodyAction(id: number, _: FormState, fd: FormData): Promise<FormState> {
  const user = await requirePermission("custody", "approve");
  return run(async () => {
    await deliverCustody(db, id, { cashAccountId: Number(str(fd, "cashAccountId")) || null, date: str(fd, "date") || null, userId: user.id });
    return "سُلّمت العهدة";
  });
}

export async function closeCustodyAction(id: number, _: FormState, fd: FormData): Promise<FormState> {
  const user = await requirePermission("custody", "approve");
  const n = (k: string) => (str(fd, k) ? Number(str(fd, k)) : null);
  return run(async () => {
    const outcome = str(fd, "outcome") === "returned" ? "returned" : "settled";
    await closeCustody(db, id, {
      outcome,
      date: str(fd, "date") || todayRiyadh(),
      returnedAmount: n("returnedAmount"),
      cashAccountId: n("cashAccountId"),
      spentAmount: n("spentAmount"),
      expenseAccountId: n("expenseAccountId"),
      notes: str(fd, "notes") || null,
      userId: user.id,
    });
    return outcome === "returned" ? "استُلمت العهدة وأُغلقت" : "سُوّيت العهدة وأُغلقت";
  });
}

export async function bulkCustody(_: FormState, fd: FormData): Promise<FormState> {
  const op = str(fd, "op");
  if (op === "approve") {
    const user = await requirePermission("custody", "approve");
    return each(ids(fd), "العهد", "اعتُمدت", (id) => approveCustody(db, id, user.id));
  }
  if (op === "deliver") {
    const user = await requirePermission("custody", "approve");
    const cashAccountId = Number(str(fd, "cashAccountId")) || null;
    return each(ids(fd), "العهد", "سُلّمت", (id) => deliverCustody(db, id, { cashAccountId, date: str(fd, "date") || null, userId: user.id }));
  }
  return { error: "اختر الإجراء" };
}

// ───────────── الإنذارات والجزاءات والحوافز ─────────────

export async function saveHrActionRows(rows: SheetRow[]) {
  const user = await requirePermission("hr_actions", "create");
  const result = await saveSheetRows(rows, async (r) => void (await createHrAction(db, hrActionRow(r, user.id))));
  refresh();
  return result;
}

/** صف ورقة الإنذارات والجزاءات والحوافز ← المستند (ورقة الإضافة وورقة التعديل بالفحص نفسه). */
function hrActionRow(r: SheetRow, userId: number) {
  const kind = cell.required(r.kind, "النوع");
  if (kind !== "warning" && kind !== "penalty" && kind !== "incentive") throw new Error("النوع: إنذار أو جزاء أو حافز");
  const points = cell.number(r.points, "النقاط");
  return {
    kind,
    employeeId: Number(cell.required(r.employeeId, "الموظف")),
    actionDate: cell.date(r.actionDate, "التاريخ") ?? todayRiyadh(),
    amount: cell.number(r.amount, "المبلغ"),
    points: points == null ? null : Math.round(points),
    reason: cell.required(r.reason, "السبب"),
    userId,
  } as const;
}

/** ورقة الإنذارات والجزاءات والحوافز: تعدّل المسودات وتضيف سطوراً جديدة (طلب أحمد 2026-12-11). */
export async function saveHrActionSheet(payload: string) {
  const user = await requirePermission("hr_actions", "update");
  const canAdd = can(user.perms, "hr_actions", "create");
  const res = await applyDocSheet(payload, {
    current: async (id) => {
      const [a] = await db.select().from(s.hrActions).where(eq(s.hrActions.id, id));
      if (!a) throw new Error("المستند غير موجود");
      return { kind: a.kind, employeeId: String(a.employeeId), actionDate: a.actionDate, amount: a.amount, points: String(a.points), reason: a.reason };
    },
    create: canAdd ? async (r) => createHrAction(db, hrActionRow(r, user.id)) : undefined,
    update: (id, r) => updateHrAction(db, id, hrActionRow(r, user.id)),
  });
  refresh();
  return res;
}

export async function hrActionStep(id: number, step: "approve" | "cancel"): Promise<FormState> {
  if (step === "approve") {
    const user = await requirePermission("hr_actions", "approve");
    return run(async () => (await approveHrAction(db, id, user.id), "اعتُمد"));
  }
  await requirePermission("hr_actions", "revert");
  return run(async () => (await cancelHrAction(db, id), "أُلغي؛ حدّث مسير الشهر إن كان مسودة"));
}

export async function bulkHrActions(_: FormState, fd: FormData): Promise<FormState> {
  const op = str(fd, "op");
  if (op === "approve") {
    const user = await requirePermission("hr_actions", "approve");
    return each(ids(fd), "المستندات", "اعتُمد", (id) => approveHrAction(db, id, user.id));
  }
  if (op === "cancel") {
    await requirePermission("hr_actions", "revert");
    return each(ids(fd), "المستندات", "أُلغي", (id) => cancelHrAction(db, id));
  }
  return { error: "اختر الإجراء" };
}

// ───────────── الإجازات والحضور ─────────────

export async function saveLeaveRows(rows: SheetRow[]) {
  const user = await requirePermission("leaves", "create");
  const result = await saveSheetRows(rows, async (r) => void (await createLeave(db, leaveRow(r, user.id))));
  refresh();
  return result;
}

/** صف ورقة الإجازات ← طلب إجازة (ورقة الإضافة وورقة التعديل بالفحص نفسه). */
function leaveRow(r: SheetRow, userId: number) {
  return {
    employeeId: Number(cell.required(r.employeeId, "الموظف")),
    typeId: Number(cell.required(r.typeId, "نوع الإجازة")),
    fromDate: cell.date(r.fromDate, "من") ?? cell.required("", "من"),
    toDate: cell.date(r.toDate, "إلى") ?? cell.required("", "إلى"),
    reason: cell.text(r.reason),
    userId,
  };
}

/** ورقة الإجازات: تعدّل الطلبات المنتظرة وتضيف طلبات جديدة (طلب أحمد 2026-12-11). */
export async function saveLeaveSheet(payload: string) {
  const user = await requirePermission("leaves", "update");
  const canAdd = can(user.perms, "leaves", "create");
  const res = await applyDocSheet(payload, {
    current: async (id) => {
      const [l] = await db.select().from(s.leaveRequests).where(eq(s.leaveRequests.id, id));
      if (!l) throw new Error("طلب الإجازة غير موجود");
      return { employeeId: String(l.employeeId), typeId: String(l.typeId), fromDate: l.fromDate, toDate: l.toDate, reason: l.reason ?? "" };
    },
    create: canAdd ? async (r) => createLeave(db, leaveRow(r, user.id)) : undefined,
    update: (id, r) => updateLeave(db, id, leaveRow(r, user.id)),
  });
  refresh();
  return res;
}

export async function leaveStep(id: number, step: "approve" | "cancel", _: FormState, fd: FormData): Promise<FormState> {
  if (step === "approve") {
    const user = await requirePermission("leaves", "approve");
    return run(async () => (await approveLeave(db, id, { userId: user.id, override: fd.get("override") === "on" }), "اعتُمدت الإجازة"));
  }
  await requirePermission("leaves", "revert");
  return run(async () => (await cancelLeave(db, id), "أُلغيت الإجازة"));
}

export async function rejectLeaveAction(id: number, _: FormState, fd: FormData): Promise<FormState> {
  const user = await requirePermission("leaves", "approve");
  return run(async () => (await rejectLeave(db, id, { reason: str(fd, "reason"), userId: user.id }), "رُفض الطلب"));
}

export async function bulkLeaves(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requirePermission("leaves", "approve");
  return each(ids(fd), "الطلبات", "اعتُمد", (id) => approveLeave(db, id, { userId: user.id }));
}

export async function saveAttendanceAction(day: string, _: FormState, fd: FormData): Promise<FormState> {
  const user = await requirePermission("leaves", "update");
  return run(async () => {
    const marks: AttendanceMark[] = [];
    for (const id of fd.getAll("employee").map(Number)) {
      const status = str(fd, `status_${id}`);
      if (!status) continue;
      if (!["present", "absent", "late", "leave"].includes(status)) throw new Error("حالة غير معروفة");
      marks.push({ employeeId: id, status: status as AttendanceMark["status"], lateMinutes: Number(str(fd, `late_${id}`)) || 0, notes: str(fd, `notes_${id}`) || null });
    }
    if (!marks.length) throw new Error("لم تُحدد حالة لأي موظف");
    await saveAttendance(db, day, marks, user.id);
    return `حُفظ حضور ${marks.length} موظف`;
  });
}

// ───────────── التقييم والترقية ─────────────

export async function saveEvaluationsAction(month: string, _: FormState, fd: FormData): Promise<FormState> {
  const user = await requirePermission("evaluations", "create");
  const criteria = fd.getAll("criterion").map(String);
  const errors: string[] = [];
  let saved = 0;
  for (const id of fd.getAll("employee").map(Number)) {
    const scores: Record<string, number> = {};
    let any = false;
    for (const c of criteria) {
      const v = str(fd, `s_${id}_${c}`);
      if (v !== "") any = true;
      scores[c] = v === "" ? 0 : Number(v);
    }
    if (!any) continue;
    try {
      if (Object.values(scores).some((v) => !Number.isFinite(v))) throw new Error("الدرجة رقم من 0 إلى 10");
      await saveEvaluation(db, { employeeId: id, month, scores, notes: str(fd, `n_${id}`) || null, userId: user.id });
      saved++;
    } catch (err) {
      // الخطأ باسم الموظف حتى يعرف المستخدم أي صف لم يُحفظ
      errors.push(`${str(fd, `name_${id}`) || `الموظف ${id}`}: ${errorMessage(err)}`);
    }
  }
  refresh();
  if (!saved && errors.length) return { error: `لم يُحفظ أي تقييم:\n${errors.slice(0, 5).join("\n")}` };
  if (!saved) return { error: "لم يُحفظ شيء: أدخل درجات موظف واحد على الأقل" };
  // النجاح الجزئي: ما حُفظ وما لم يُحفظ معاً حتى لا يظن المستخدم أن الكل حُفظ
  return errors.length ? { error: `حُفظ تقييم ${saved} موظف فقط، ولم يُحفظ:\n${errors.slice(0, 5).join("\n")}` } : { ok: `حُفظ تقييم ${saved} موظف` };
}

export async function bulkEvaluations(_: FormState, fd: FormData): Promise<FormState> {
  if (str(fd, "op") === "revert") {
    await requirePermission("evaluations", "revert");
    return each(ids(fd), "التقييمات", "أُرجع", (id) => revertEvaluation(db, id));
  }
  const user = await requirePermission("evaluations", "approve");
  return each(ids(fd), "التقييمات", "اعتُمد", (id) => approveEvaluation(db, id, user.id));
}

export async function promoteAction(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requirePermission("evaluations", "approve");
  return run(async () => {
    await promoteEmployee(db, {
      employeeId: Number(str(fd, "employeeId")),
      effectiveDate: str(fd, "effectiveDate") || todayRiyadh(),
      toTitle: str(fd, "toTitle") || null,
      toBasic: Number(str(fd, "toBasic")),
      reason: str(fd, "reason") || null,
      userId: user.id,
    });
    return "سُجلت الترقية وحُدّث المسمى والراتب";
  });
}

// ───────────── مقدم العمولة ─────────────

export async function approveAdvanceAction(id: number, _: FormState, fd: FormData): Promise<FormState> {
  const user = await requirePermission("payroll", "approve");
  return run(async () => {
    const adv = await approveAdvanceRequest(db, id, { cashAccountId: Number(str(fd, "cashAccountId")) || null, installment: Number(str(fd, "installment")) || null, userId: user.id });
    return `اعتُمد وأُنشئت السلفة ${adv.number}`;
  });
}

export async function rejectAdvanceAction(id: number, _: FormState, fd: FormData): Promise<FormState> {
  const user = await requirePermission("payroll", "approve");
  return run(async () => (await rejectAdvanceRequest(db, id, { reason: str(fd, "reason"), userId: user.id }), "رُفض الطلب"));
}

export async function bulkAdvances(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requirePermission("payroll", "approve");
  const cashAccountId = Number(str(fd, "cashAccountId")) || null;
  return each(ids(fd), "الطلبات", "اعتُمد", (id) => approveAdvanceRequest(db, id, { cashAccountId, userId: user.id }));
}

// ───────────── الإعدادات ─────────────

export async function saveHrSettingsAction(_: FormState, fd: FormData): Promise<FormState> {
  await requirePermission("settings", "update");
  return run(async () => {
    const n = (k: string) => Number(str(fd, k));
    await saveHrSettings(db, {
      warningPoints: n("warningPoints"),
      violationsAsWarnings: fd.get("violationsAsWarnings") === "on",
      promotionScore: n("promotionScore"),
      promotionMonths: n("promotionMonths"),
      advanceOpenDay: n("advanceOpenDay"),
      advanceCloseDay: n("advanceCloseDay"),
      advanceCapDomestic: n("advanceCapDomestic"),
      advanceCapInternational: n("advanceCapInternational"),
    });
    return "حُفظت الإعدادات";
  });
}

export async function saveCriterionAction(_: FormState, fd: FormData): Promise<FormState> {
  await requirePermission("settings", "update");
  return run(async () => {
    await saveCriterion(db, { id: Number(str(fd, "id")) || null, nameAr: str(fd, "nameAr"), weight: Number(str(fd, "weight")), active: fd.get("active") === "on" });
    return "حُفظ المعيار";
  });
}

export async function saveLeaveTypeAction(_: FormState, fd: FormData): Promise<FormState> {
  await requirePermission("settings", "update");
  return run(async () => {
    const days = str(fd, "yearlyDays");
    await saveLeaveType(db, { id: Number(str(fd, "id")) || null, nameAr: str(fd, "nameAr"), paid: fd.get("paid") === "on", yearlyDays: days ? Number(days) : null, active: fd.get("active") === "on" });
    return "حُفظ نوع الإجازة";
  });
}

// ───────────── نوافذ الإضافة لعدة موظفين (طلب أحمد 2026-11-30) ─────────────

const numOrNull = (fd: FormData, k: string) => (str(fd, k) === "" ? null : Number(str(fd, k)));

/**
 * يُنشئ المستند نفسه لكل موظف مختار في عملية واحدة: كلها أو لا شيء، والخطأ يذكر اسم الموظف.
 * الموظفون يأتون من خانة «الموظفون» (MultiCheck) مفصولين بفاصلة.
 */
async function forEmployees(fd: FormData, noun: string, fn: (tx: Tx, employeeId: number) => Promise<unknown>): Promise<PanelResult> {
  const list = [...new Set(str(fd, "employeeIds").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!list.length) return { error: "اختر موظفاً واحداً على الأقل" };
  const names = new Map((await db.select({ id: s.employees.id, name: s.employees.nameAr }).from(s.employees).where(inArray(s.employees.id, list))).map((e) => [e.id, e.name]));
  try {
    await db.transaction(async (tx) => {
      for (const id of list) {
        try {
          await fn(tx, id);
        } catch (err) {
          throw new Error(`${names.get(id) ?? "موظف"}: ${errorMessage(err)}`);
        }
      }
    });
  } catch (err) {
    const msg = errorMessage(err);
    // سؤال التأكيد (تجاوز الرصيد) يعود للنافذة كما هو لتسأل ثم تعيد الإرسال
    if (msg.includes(NEG_CONFIRM)) return { error: NEG_CONFIRM + msg.split(NEG_CONFIRM).join("") };
    return { error: `${msg}. لم يُحفظ شيء؛ صحّح ثم احفظ من جديد` };
  }
  refresh();
  return { ok: list.length === 1 ? `حُفظ ${noun} لـ ${names.get(list[0])}` : `حُفظ ${noun} لـ ${list.length} موظفين`, id: list[0], label: noun };
}

export async function saveLeavePanel(fd: FormData): Promise<PanelResult> {
  const user = await requirePermission("leaves", "create");
  return forEmployees(fd, "طلب الإجازة", (tx, employeeId) =>
    createLeave(tx, { employeeId, typeId: Number(str(fd, "typeId")), fromDate: str(fd, "fromDate"), toDate: str(fd, "toDate"), reason: str(fd, "reason") || null, userId: user.id }),
  );
}

export async function saveHrActionPanel(fd: FormData): Promise<PanelResult> {
  const user = await requirePermission("hr_actions", "create");
  const kind = str(fd, "kind");
  if (kind !== "warning" && kind !== "penalty" && kind !== "incentive") return { error: "اختر النوع: إنذار أو جزاء أو حافز" };
  const points = numOrNull(fd, "points");
  return forEmployees(fd, HR_ACTION_KIND[kind].label, (tx, employeeId) =>
    createHrAction(tx, { kind, employeeId, actionDate: str(fd, "actionDate") || todayRiyadh(), amount: numOrNull(fd, "amount"), points: points == null ? null : Math.round(points), reason: str(fd, "reason"), userId: user.id }),
  );
}

export async function saveCustodyPanel(fd: FormData): Promise<PanelResult> {
  const user = await requirePermission("custody", "create");
  const kind = str(fd, "kind") === "in_kind" ? "in_kind" : "cash";
  return forEmployees(fd, "العهدة", (tx, employeeId) =>
    createCustody(tx, {
      kind,
      employeeId,
      docDate: str(fd, "docDate") || todayRiyadh(),
      description: str(fd, "description"),
      quantity: numOrNull(fd, "quantity"),
      amount: numOrNull(fd, "amount"),
      serialNo: str(fd, "serialNo") || null,
      isOpening: fd.get("isOpening") === "on",
      notes: str(fd, "notes") || null,
      userId: user.id,
    }),
  );
}

export async function saveAttendancePanel(fd: FormData): Promise<PanelResult> {
  const user = await requirePermission("leaves", "update");
  const status = str(fd, "status") as AttendanceMark["status"];
  if (!["present", "late", "absent", "leave"].includes(status)) return { error: "اختر الحالة" };
  const list = str(fd, "employeeIds").split(",").map(Number).filter(Boolean);
  if (!list.length) return { error: "اختر موظفاً واحداً على الأقل" };
  try {
    await saveAttendance(db, str(fd, "day"), list.map((employeeId) => ({ employeeId, status, lateMinutes: numOrNull(fd, "lateMinutes"), notes: str(fd, "notes") || null })), user.id);
  } catch (err) {
    return { error: errorMessage(err) };
  }
  refresh();
  return { ok: `سُجل «${ATTENDANCE_STATUS[status].label}» لـ ${list.length} موظف`, id: list[0], label: "الحضور" };
}

export async function saveEvaluationPanel(fd: FormData): Promise<PanelResult> {
  const user = await requirePermission("evaluations", "create");
  const month = str(fd, "month");
  const scores: Record<string, number> = {};
  for (const id of fd.getAll("criterion").map(String)) {
    const v = str(fd, `c_${id}`);
    if (v !== "") scores[id] = Number(v);
  }
  if (!Object.keys(scores).length) return { error: "أدخل درجة معيار واحد على الأقل" };
  return forEmployees(fd, "التقييم", (tx, employeeId) => saveEvaluation(tx, { employeeId, month, scores, notes: str(fd, "notes") || null, userId: user.id }));
}
