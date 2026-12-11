"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { AI_TIP_COOKIE, withDismissed } from "@/lib/ai/tip";

/** «×» على شريط ربط Claude وChatGPT: لا يظهر لهذا المستخدم على هذا الجهاز مرة أخرى. */
export async function dismissAiTip() {
  const user = await requireUser();
  const jar = await cookies();
  jar.set(AI_TIP_COOKIE, withDismissed(jar.get(AI_TIP_COOKIE)?.value, user.id), { path: "/", maxAge: 60 * 60 * 24 * 365 * 5, sameSite: "lax", httpOnly: true });
  revalidatePath("/");
}
