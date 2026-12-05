import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser, lastSurfaceIsDriver } from "@/lib/auth";
import { PasswordInput } from "@/components/password-input";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Field, Input } from "@/components/ui";
import { BrandMark } from "@/components/logo";
import { HOME_BANNER_DEFAULT as LOGIN_PHOTO } from "@/lib/photos";
import { getBrand } from "@/lib/brand";
import { Truck } from "@/components/icons";
import { login } from "./actions";
import { lastCompanyCode } from "./company-code";
import { farewellMessage } from "@/lib/welcome";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ reset?: string; driver?: string; bye?: string; office?: string }> }) {
  if (await getCurrentUser()) redirect("/");
  const params = await searchParams;
  // جوال السائق: التطبيق المثبّت يفتح على تطبيق السائق مباشرة (رحلاته أو دخوله بلغته)، لا على دخول المكتب
  if ((await lastSurfaceIsDriver()) && !params.office && !params.driver && !params.reset && !params.bye) redirect("/driver");
  const bye = params.bye?.slice(0, 40);
  const farewell = bye ? farewellMessage(bye) : null;
  const brand = await getBrand(true);
  const code = await lastCompanyCode();
  return (
    <main className="flex min-h-screen flex-col bg-concrete lg:flex-row">
      {/* لوحة الهوية «الشكل ج»: صورة شاحنة على الطريق تحت تدرّج أخضر (وعلى الجوال أعلى الشاشة) */}
      <section
        className="relative flex min-h-56 flex-col justify-end overflow-hidden bg-brand-700 bg-cover bg-center p-6 text-white lg:min-h-0 lg:flex-1 lg:p-12"
        style={{ backgroundImage: `linear-gradient(to top, rgba(10,60,56,0.95) 0%, rgba(10,60,56,0.7) 40%, rgba(10,60,56,0.3) 100%), url(${LOGIN_PHOTO})` }}
      >
        <div className="animate-rise relative flex items-center gap-4">
          <BrandMark logo={brand.logo} size={52} />
          <div className="min-w-0">
            <div className="font-display text-2xl font-semibold lg:text-3xl">{brand.name}</div>
            {brand.known && <div className="text-sm text-white/70">نظام إدارة النقل والحسابات</div>}
          </div>
        </div>
        <div className="animate-rise stagger relative mt-6 hidden max-w-md lg:block" style={{ "--i": 2 } as React.CSSProperties}>
          <h1 className="text-4xl leading-snug font-semibold">
            كل رحلة، وكل ريال،
            <br />
            <span className="text-brand-300">في مكان واحد.</span>
          </h1>
          <p className="mt-4 leading-relaxed text-white/75">
            الأسطول والسائقون والعقود والشحنات والحسابات في نظام واحد، يربط كل مركبة بتكاليفها وإيراداتها.
          </p>
        </div>
      </section>

      {/* نموذج الدخول */}
      <section className="flex w-full flex-1 items-center justify-center p-6 lg:max-w-xl lg:flex-none">
        <div className="animate-page-in w-full max-w-sm">
          <h2 className="text-2xl font-semibold text-brand-900">تسجيل الدخول</h2>
          <p className="mt-1 mb-5 text-sm text-gray-500">أدخل رمز شركتك واسم الدخول وكلمة المرور، والبرنامج يعرف وحده هل أنت سائق أو موظف مكتب.</p>
          <Link
            href="/driver/login"
            className="mb-6 flex items-center gap-3 rounded-2xl bg-asphalt-900 px-4 py-3 text-white shadow-sm transition hover:bg-asphalt-800"
          >
            <Truck className="w-11 shrink-0" />
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block font-display font-semibold text-brand-300">أنا سائق</span>
              <span className="text-xs text-white/70">صفحة السائق بلغتك: العربية، اردو، हिन्दी، English</span>
            </span>
            <span aria-hidden className="text-lg text-white/60">‹</span>
          </Link>
          {farewell && (
            <div role="status" className="animate-rise -mt-3 mb-5 flex items-center gap-3 rounded-2xl bg-asphalt-900 px-4 py-3 text-white">
              <span className="shrink-0">
                <Truck className="w-12" spinning />
              </span>
              <span>
                <span className="block font-display font-semibold text-brand-300">{farewell.title} 👋</span>
                <span className="text-sm text-white/75">{farewell.text}</span>
              </span>
            </div>
          )}
          {(await searchParams).reset === "1" && (
            <p role="status" className="-mt-3 mb-5 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">
              عُيّنت كلمة المرور الجديدة؛ ادخل بها الآن.
            </p>
          )}
          {(await searchParams).driver === "1" && (
            <p role="status" className="-mt-3 mb-5 rounded-lg bg-brand-50 px-3 py-2 text-sm leading-relaxed text-brand-800">
              هذا الجهاز مسجّل في تطبيق السائق، ويبقى التطبيق يعمل كما هو. للدخول إلى البرنامج استخدم حساب المكتب.{" "}
              <Link href="/driver" className="font-semibold underline">
                فتح تطبيق السائق
              </Link>
            </p>
          )}
          <ActionForm action={login} className="flex flex-col gap-4" resetOnSuccess={false}>
            <Field label="رمز الشركة" hint="يصلك من مدير النظام في شركتك، ويُحفظ على هذا الجهاز">
              <Input name="company" autoComplete="organization" required dir="ltr" defaultValue={code} className="py-2.5" />
            </Field>
            <Field label="اسم الدخول (الجوال أو البريد)">
              <Input name="login" autoComplete="username" required dir="ltr" className="py-2.5" />
            </Field>
            <Field label="كلمة المرور">
              <PasswordInput name="password" autoComplete="current-password" required dir="ltr" className="py-2.5" />
            </Field>
            <Link href="/login/forgot" className="-mt-2 self-end text-xs text-brand-700 hover:underline">
              نسيت كلمة المرور أو اسم الدخول؟
            </Link>
            <SubmitButton>دخول</SubmitButton>
          </ActionForm>
          <div className="road-line-h mt-10 opacity-40" />
        </div>
      </section>
    </main>
  );
}
