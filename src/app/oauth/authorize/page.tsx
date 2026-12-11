import type { ReactNode } from "react";
import { getCurrentUser } from "@/lib/auth";
import { getBrand } from "@/lib/brand";
import { isDriverOnly } from "@/lib/driver-app";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Field, Input } from "@/components/ui";
import { PasswordInput } from "@/components/password-input";
import { BrandMark } from "@/components/logo";
import { lastCompanyCode } from "@/app/login/company-code";
import { parseAuthorize, type AuthorizeRequest } from "@/lib/ai/authorize-params";
import { aiAllow, aiDeny, aiLogin, aiSwitchAccount } from "./actions";

export const metadata = { title: "ربط الذكاء الاصطناعي بحسابك" };

// صفحة الدخول والموافقة التي يفتحها كلود أو ChatGPT مرة واحدة عند الربط (المعاينة المعتمدة 2026-12-11).
function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-screen place-items-center p-5" style={{ background: "linear-gradient(160deg,#0f5e59,#0b3f3c)" }}>
      <div className="animate-page-in w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">{children}</div>
    </main>
  );
}

function Hidden({ r }: { r: AuthorizeRequest }) {
  return (
    <>
      <input type="hidden" name="client_id" value={r.clientId} />
      <input type="hidden" name="redirect_uri" value={r.redirectUri} />
      <input type="hidden" name="code_challenge" value={r.codeChallenge} />
      <input type="hidden" name="code_challenge_method" value="S256" />
      <input type="hidden" name="state" value={r.state} />
    </>
  );
}

const appLetter = (name: string) => (/chatgpt|openai/i.test(name) ? { l: "G", c: "#10a37f" } : /claude|anthropic/i.test(name) ? { l: "C", c: "#c96442" } : { l: "✦", c: "#2c4f9e" });

export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const req = await parseAuthorize(await searchParams);
  const brand = await getBrand(true);
  if ("error" in req)
    return (
      <Shell>
        <h1 className="text-center text-lg font-semibold text-brand-900">تعذّر بدء الربط</h1>
        <p role="alert" className="mt-3 text-center text-sm text-gray-600">
          {req.error}
        </p>
      </Shell>
    );
  const user = await getCurrentUser();
  const office = user && !isDriverOnly(user.roles) ? user : null;
  const app = req.client.name;
  const mark = appLetter(app);
  const head = (
    <div className="mb-3 flex items-center justify-center gap-3">
      <div className="grid size-13 place-items-center rounded-2xl text-xl font-bold text-white" style={{ background: mark.c }}>
        {mark.l}
      </div>
      <span aria-hidden className="text-gray-400">
        ⇄
      </span>
      <BrandMark logo={brand.logo} size={52} />
    </div>
  );

  if (!office)
    return (
      <Shell>
        {head}
        <h1 className="text-center text-lg font-semibold text-brand-900">ادخل بحسابك في {brand.name}</h1>
        <p className="mt-1 mb-4 text-center text-sm text-gray-500">«{app}» يطلب الربط بحسابك. ادخل برمز الشركة واسم الدخول وكلمة المرور، ثم توافق.</p>
        <ActionForm action={aiLogin} className="flex flex-col gap-4" resetOnSuccess={false}>
          <Hidden r={req} />
          <Field label="رمز الشركة">
            <Input name="company" autoComplete="organization" required dir="ltr" defaultValue={await lastCompanyCode()} className="py-2.5" />
          </Field>
          <Field label="اسم الدخول (الجوال أو البريد)">
            <Input name="login" autoComplete="username" required dir="ltr" className="py-2.5" />
          </Field>
          <Field label="كلمة المرور">
            <PasswordInput name="password" autoComplete="current-password" required dir="ltr" className="py-2.5" />
          </Field>
          <SubmitButton>دخول</SubmitButton>
        </ActionForm>
        <form action={aiDeny} className="mt-3">
          <Hidden r={req} />
          <button className="w-full rounded-xl border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">إلغاء</button>
        </form>
      </Shell>
    );

  const role = office.roles.map((r) => r.nameAr).join("، ");
  return (
    <Shell>
      {head}
      <h1 className="text-center text-lg font-semibold text-brand-900">«{app}» يطلب الوصول لحسابك</h1>
      <p className="mt-1 mb-4 text-center text-sm text-gray-500">
        {brand.name} · {office.name}
        {role && ` (${role})`}
      </p>
      <ul className="space-y-1.5 text-sm" data-testid="ai-can">
        {["قراءة التقارير والمستندات حسب صلاحياتك", "إنشاء مستندات مسودة، واعتمادها أو ترحيلها إن طلبت ذلك وكانت لك صلاحيته", "إضافة مركبة أو سائق أو جهة أو صنف"].map((t) => (
          <li key={t} className="flex gap-2">
            <span className="font-bold text-brand-700">✓</span>
            {t}
          </li>
        ))}
      </ul>
      <ul className="mt-2 space-y-1.5 text-sm">
        {["لا يحذف ولا يُرجع أي مستند لمسودة", "لا يرى كلمة مرورك ولا بيانات شركة أخرى"].map((t) => (
          <li key={t} className="flex gap-2">
            <span className="font-bold text-red-700">×</span>
            {t}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-gray-500">تستطيع فصله في أي وقت من الإعدادات ← «ربط Claude وChatGPT».</p>
      <div className="mt-4 flex gap-2">
        <form action={aiAllow} className="flex-1">
          <Hidden r={req} />
          <button className="w-full rounded-xl bg-brand-700 px-4 py-2.5 font-semibold text-white hover:bg-brand-800">سماح</button>
        </form>
        <form action={aiDeny} className="flex-1">
          <Hidden r={req} />
          <button className="w-full rounded-xl border border-gray-300 px-4 py-2.5 text-gray-700 hover:bg-gray-50">رفض</button>
        </form>
      </div>
      <form action={aiSwitchAccount} className="mt-3 text-center">
        <Hidden r={req} />
        <button className="text-xs text-brand-700 hover:underline">لست {office.name.split(/\s+/)[0]}؟ ادخل بحساب آخر</button>
      </form>
    </Shell>
  );
}
