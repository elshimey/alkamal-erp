"use server";

import { revalidatePath } from "next/cache";
import { currentSchema } from "@/db/tenant";
import { requireUser } from "@/lib/auth";
import type { FormState } from "@/components/action-form";
import { revokeGrant } from "@/lib/ai/oauth";

/** «فصل»: يوقف ربط كلود أو ChatGPT فوراً. المستخدم يفصل ربطه هو، ومدير النظام يفصل ربط أي مستخدم في شركته. */
export async function disconnectAi(_: FormState, data: FormData): Promise<FormState> {
  const user = await requireUser();
  const id = Number(data.get("id"));
  if (!Number.isInteger(id) || id <= 0) return { error: "الربط غير موجود" };
  const done = await revokeGrant(await currentSchema(), id, user.perms.isAdmin ? undefined : user.id);
  if (!done) return { error: "الربط غير موجود أو فُصل من قبل" };
  revalidatePath("/settings/ai");
  return { ok: "فُصل الربط. لن يستطيع الوصول لحسابك حتى تربطه من جديد." };
}
