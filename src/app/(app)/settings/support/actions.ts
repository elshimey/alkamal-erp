"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canManageSupport, deleteSupportItem, saveAgent, saveCategory } from "@/lib/support";
import { errorMessage } from "@/lib/errors";
import type { FormState } from "@/components/action-form";

async function guard() {
  const user = await requireUser();
  if (!(await canManageSupport(user))) redirect("/?denied=1");
}

function done(msg: string): FormState {
  revalidatePath("/", "layout");
  return { ok: msg };
}

export async function saveAgentAction(_: FormState, fd: FormData): Promise<FormState> {
  await guard();
  try {
    const a = await saveAgent(fd);
    return done(`حُفظ الموظف «${a.name}» برقم ${a.phone}`);
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function saveCategoryAction(_: FormState, fd: FormData): Promise<FormState> {
  await guard();
  try {
    return done(`حُفظت الفئة «${await saveCategory(fd)}»`);
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

export async function deleteSupportAction(_: FormState, fd: FormData): Promise<FormState> {
  await guard();
  const kind = fd.get("kind") === "agent" ? "agent" : "category";
  try {
    await deleteSupportItem(kind, Number(fd.get("id")));
    return done(kind === "agent" ? "حُذف الموظف" : "حُذفت الفئة");
  } catch (err) {
    return { error: errorMessage(err) };
  }
}
