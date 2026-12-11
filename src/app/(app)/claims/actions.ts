"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { requirePermission } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { cancelClaim, rejectClaimItem, saveClaim } from "@/lib/claims";
import { todayRiyadh } from "@/lib/dates";
import { setFlash } from "@/lib/flash-server";
import type { FormState } from "@/components/action-form";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

/** حفظ المطالبة بالبنود المحددة برقم CLM (لا قيد). مع replaceId: نسخة جديدة تحل محل مطالبة أُرسلت. */
export async function saveClaimAction(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requirePermission("sales_invoices", "create");
  let id: number;
  let number: string;
  try {
    const customerId = Number(str(fd, "customerId"));
    if (!customerId) throw new Error("اختر العميل");
    const keys = fd.getAll("keys").map(String).filter((k) => /^[iw]\d+$/.test(k));
    const replaceId = Number(str(fd, "replaceId")) || null;
    const row = await saveClaim(db, { customerId, keys, replaceId, claimDate: todayRiyadh(), userId: user.id });
    id = row.id;
    number = row.number;
  } catch (err) {
    return { error: errorMessage(err) };
  }
  revalidatePath("/claims");
  await setFlash(`حُفظت المطالبة ${number}. اطبعها أو أرسلها للعميل.`);
  redirect(`/claims?open=${id}`);
}

/** إلغاء مطالبة أُرسلت: تبقى في السجل «ملغاة» وتعود بنودها متاحة. */
export async function cancelClaimAction(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requirePermission("sales_invoices", "create");
  try {
    const c = await cancelClaim(db, Number(str(fd, "id")), user.id);
    revalidatePath("/claims");
    return { ok: `أُلغيت المطالبة ${c.number}، وعادت بنودها متاحة لمطالبة جديدة.` };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

/** العميل رفض بنداً في مطالبة أُرسلت: يُسجل السبب ويعود البند متاحاً. */
export async function rejectClaimItemAction(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requirePermission("sales_invoices", "create");
  try {
    const r = await rejectClaimItem(db, Number(str(fd, "itemId")), str(fd, "reason"), user.id);
    revalidatePath("/claims");
    return { ok: `سُجل رفض العميل لـ ${r.item.number} في ${r.claim.number}.` };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}
