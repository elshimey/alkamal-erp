"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { requirePermission } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { saveClaim } from "@/lib/claims";
import { todayRiyadh } from "@/lib/dates";
import type { FormState } from "@/components/action-form";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const iso = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");

/** حفظ المطالبة نسخة مجمّدة برقم CLM (لا قيد). */
export async function saveClaimAction(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requirePermission("sales_invoices", "create");
  let id: number;
  try {
    const customerId = Number(str(fd, "customerId"));
    if (!customerId) throw new Error("اختر العميل");
    const to = iso(str(fd, "to")) || todayRiyadh();
    const from = iso(str(fd, "from")) || null;
    if (from && from > to) throw new Error("تاريخ البداية بعد تاريخ النهاية");
    const row = await saveClaim(db, { customerId, from, to, claimDate: todayRiyadh(), userId: user.id });
    id = row.id;
  } catch (err) {
    return { error: errorMessage(err) };
  }
  revalidatePath("/claims");
  redirect(`/claims?open=${id}`);
}
