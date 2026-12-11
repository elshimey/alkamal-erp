"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { currentSchema } from "@/db/tenant";
import { destroySession, getCurrentUser } from "@/lib/auth";
import { isDriverOnly } from "@/lib/driver-app";
import { signIn } from "@/lib/sign-in";
import type { FormState } from "@/components/action-form";
import { createCode } from "@/lib/ai/oauth";
import { authorizeHref, backTo, parseAuthorize } from "@/lib/ai/authorize-params";

async function issuer() {
  const h = await headers();
  const proto = h.get("x-forwarded-proto") ?? (process.env.NODE_ENV === "production" ? "https" : "http");
  return `${proto}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}

/** دخول المستخدم بحسابه في الكمال (رمز الشركة واسم الدخول وكلمة المرور) ثم عرض الموافقة. */
export async function aiLogin(_: FormState, data: FormData): Promise<FormState> {
  const req = await parseAuthorize(data);
  if ("error" in req) return { error: req.error };
  const company = String(data.get("company") ?? "").trim();
  const loginName = String(data.get("login") ?? "").trim();
  const password = String(data.get("password") ?? "");
  if (!company || !loginName || !password) return { error: "أدخل رمز الشركة واسم الدخول وكلمة المرور" };
  const result = await signIn(company, loginName, password, "auto");
  if ("error" in result) return { error: result.error };
  if (isDriverOnly(result.roles)) return { error: "حساب السائق لا يُربط بالذكاء الاصطناعي؛ استخدم حساب موظف مكتب." };
  redirect(authorizeHref(req));
}

/** «سماح»: رمز موافقة قصير العمر يعود به التطبيق ليأخذ رمز الوصول. */
export async function aiAllow(data: FormData) {
  const req = await parseAuthorize(data);
  if ("error" in req) redirect("/oauth/authorize?bad=1");
  const user = await getCurrentUser();
  if (!user || isDriverOnly(user.roles)) redirect(authorizeHref(req));
  const code = await createCode({ clientId: req.clientId, redirectUri: req.redirectUri, codeChallenge: req.codeChallenge, schema: await currentSchema(), userId: user.id });
  redirect(backTo(req, { code }, await issuer()));
}

/** «رفض»: يعود للتطبيق دون أي وصول. */
export async function aiDeny(data: FormData) {
  const req = await parseAuthorize(data);
  if ("error" in req) redirect("/oauth/authorize?bad=1");
  redirect(backTo(req, { error: "access_denied" }, await issuer()));
}

/** «ليس أنت؟»: يخرج من الحساب الحالي على هذا المتصفح ثم يعرض الدخول. */
export async function aiSwitchAccount(data: FormData) {
  const req = await parseAuthorize(data);
  if (await getCurrentUser()) await destroySession();
  redirect("error" in req ? "/oauth/authorize?bad=1" : authorizeHref(req));
}
