import { headers } from "next/headers";
import { inArray } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { currentSchema } from "@/db/tenant";
import { requireUser } from "@/lib/auth";
import { listGrants } from "@/lib/ai/oauth";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { CopyButton } from "@/components/copy-button";
import { Card, PageHeader } from "@/components/ui";
import { StatusTabs } from "@/components/desk-list";
import Link from "next/link";
import { disconnectAi } from "./actions";

type AppKey = "claude" | "chatgpt";
type Step = { t: string; d: string; warn?: string };
// خطوات كل تطبيق كما تظهر للمستخدم (Claude من شاشة أحمد 2026-12-11؛ ChatGPT من إرشادات OpenAI: وضع المطوّر لازم للموصل المخصص)
const APPS: Record<AppKey, { name: string; note?: string; steps: Step[] }> = {
  claude: {
    name: "Claude",
    steps: [
      { t: "افتح الموصلات في Claude", d: "من Claude: الإعدادات (Settings) ← الموصلات (Connectors) ← «إضافة موصل مخصص» (Add custom connector)." },
      { t: "اكتب الاسم والرابط", d: "الاسم: Al Kamal. والرابط: انسخه من «رابط الربط» أعلى هذه الصفحة والصقه." },
      { t: "اضغط السهم ولا تغيّر شيئاً", d: "تظهر شاشة فيها Authentication وOAuth client، والخيار المناسب مختار مسبقاً وبجانبه Detected.", warn: "لا تغيّر أي خيار في هذه الشاشة، واضغط السهم (→) أو Add فقط." },
      { t: "ادخل بحساب الكمال", d: "تفتح صفحة دخول الكمال: رمز الشركة واسم الدخول وكلمة المرور، ثم «سماح». مرة واحدة فقط." },
      { t: "اكتب طلبك", d: "ارجع لمحادثة Claude واكتب طلبك بالكلام. ويظهر الربط في هذه الصفحة تحت «ربطي»." },
    ],
  },
  chatgpt: {
    name: "ChatGPT",
    note: "الموصل المخصص في ChatGPT متاح في الخطط المدفوعة (Plus وPro وBusiness وEnterprise وEdu)، ويحتاج تشغيل «وضع المطوّر» مرة واحدة. في حسابات الشركات قد يحتاج إذن مدير الحساب.",
    steps: [
      { t: "شغّل وضع المطوّر", d: "من ChatGPT: الإعدادات (Settings) ← التطبيقات والموصلات (Apps & Connectors) ← متقدم (Advanced) ← شغّل Developer mode." },
      { t: "أنشئ الموصل", d: "في «التطبيقات والموصلات» اضغط Create. الاسم: Al Kamal، والرابط: انسخه من «رابط الربط» أعلى هذه الصفحة. والمصادقة OAuth يكتشفها وحده." },
      { t: "ادخل بحساب الكمال", d: "تفتح صفحة دخول الكمال: رمز الشركة واسم الدخول وكلمة المرور، ثم «سماح». مرة واحدة فقط." },
      { t: "اكتب طلبك", d: "في محادثة جديدة فعّل Al Kamal من زر الأدوات بجانب خانة الكتابة، ثم اكتب طلبك بالكلام." },
    ],
  },
};

/** رمز بسيط بلون كل تطبيق (ليس شعاره الرسمي). */
function AppMark({ app }: { app: AppKey }) {
  return app === "claude" ? (
    <span aria-hidden="true" className="flex size-12 items-center justify-center rounded-2xl bg-brand-700">
      <svg viewBox="0 0 24 24" className="size-7" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round">
        <path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4" />
      </svg>
    </span>
  ) : (
    <span aria-hidden="true" className="flex size-12 items-center justify-center rounded-2xl bg-asphalt-900">
      <svg viewBox="0 0 24 24" className="size-7" fill="none" stroke="#fff" strokeWidth="1.8">
        <circle cx="12" cy="12" r="8" />
        <circle cx="12" cy="12" r="3.5" />
      </svg>
    </span>
  );
}

export const metadata = { title: "ربط Claude وChatGPT" };

const when = (d: Date | null) =>
  d ? new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(d).replace(",", "") : "—";

// ربط البرنامج بكلود أو ChatGPT (قرار أحمد 2026-12-11، المعاينة المعتمدة): كل مستخدم يربط حسابه هو، ويرى ربطه ويفصله، والمدير يرى ربط الجميع.
export default async function AiConnectPage({ searchParams }: { searchParams: Promise<{ all?: string; app?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const all = sp.all === "1" && user.perms.isAdmin;
  const app: AppKey = sp.app === "chatgpt" ? "chatgpt" : "claude";
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "alkamal-erp.vercel.app";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const url = `${proto}://${host}/mcp`;
  const schema = await currentSchema();
  const [mine, everyone] = await Promise.all([listGrants(schema, user.id), user.perms.isAdmin ? listGrants(schema) : Promise.resolve([])]);
  const rows = all ? everyone : mine;
  const ids = [...new Set(rows.map((r) => r.userId))];
  const names = new Map(ids.length ? (await db.select({ id: s.users.id, name: s.users.name }).from(s.users).where(inArray(s.users.id, ids))).map((u) => [u.id, u.name]) : []);

  return (
    <>
      <PageHeader title="ربط البرنامج بـ Claude أو ChatGPT" description="اربط حسابك بمساعدك الذكي، ثم اطلب منه بالكلام تسجيل مستند أو استخراج تقرير، من الجوال أو الكمبيوتر، دون فتح البرنامج." />
      <div className="flex max-w-5xl flex-col gap-5">
        <Card title="رابط الربط">
          <div className="flex flex-wrap items-center gap-2">
            <code dir="ltr" data-testid="mcp-url" className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm break-all">
              {url}
            </code>
            <CopyButton text={url} label="نسخ الرابط" />
          </div>
          <p className="mt-3 text-sm leading-relaxed text-gray-600">
            <span dir="ltr">Claude</span> أو <span dir="ltr">ChatGPT</span> يعمل داخل البرنامج <b>بصلاحياتك أنت فقط وداخل شركتك فقط</b>. كل ما يسجّله من مستندات مالية أو موظفين يُحفظ <b>مسودة باسمك</b> كأنك أدخلته بنفسك،
            ويعتمدها أو يرحّلها إن طلبت منه ذلك وكانت لك صلاحية الاعتماد، بعد أن يسألك. لا يحذف شيئاً ولا يُرجع مستنداً لمسودة. المركبة والسائق والجهة والصنف والمسار تُضاف مباشرة لأنها بلا قيد.
          </p>
        </Card>
        <Card title="اختر التطبيق الذي تستخدمه">
          <div className="grid grid-cols-2 gap-3" data-testid="ai-apps">
            {(Object.keys(APPS) as AppKey[]).map((k) => (
              <Link
                key={k}
                href={`/settings/ai?app=${k}${all ? "&all=1" : ""}`}
                scroll={false}
                aria-current={app === k ? "true" : undefined}
                className={`flex flex-col items-center gap-2 rounded-2xl border-2 bg-white p-4 text-center transition ${app === k ? "border-brand-600 shadow-md" : "border-gray-100 hover:border-brand-200"}`}
              >
                <AppMark app={k} />
                <span dir="ltr" className="text-lg font-bold text-gray-900">
                  {APPS[k].name}
                </span>
                <span className="text-xs text-gray-500">اضغط لعرض طريقة الربط</span>
              </Link>
            ))}
          </div>
          <h3 className="mt-5 mb-3 font-semibold text-brand-900">
            خطوات الربط في <span dir="ltr">{APPS[app].name}</span>
          </h3>
          {APPS[app].note && <p className="mb-3 rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700">{APPS[app].note}</p>}
          <ol className="flex flex-col gap-3" data-testid="ai-steps">
            {APPS[app].steps.map((st, i) => (
              <li key={i} className="flex gap-3 rounded-xl border border-gray-100 p-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-600 text-sm font-bold text-white">{i + 1}</span>
                <div className="min-w-0">
                  <p className="font-semibold text-gray-900">{st.t}</p>
                  <p className="mt-0.5 text-sm leading-relaxed text-gray-600">{st.d}</p>
                  {st.warn && <p className="mt-2 rounded-lg bg-brand-50 px-3 py-2 text-sm font-medium text-brand-900">{st.warn}</p>}
                </div>
              </li>
            ))}
          </ol>
          <div className="mt-4 rounded-xl bg-gray-50 p-3 text-sm text-gray-700">
            <p className="font-semibold">جرّب بعد الربط</p>
            <p className="mt-1 leading-loose">«أعطني قائمة الدخل لهذا الشهر» · «كم رصيد العميل فلان؟» · «سجّل مصروف ديزل 500 ريال على المركبة 3682»</p>
          </div>
        </Card>
        <Card>
          {user.perms.isAdmin && (
            <StatusTabs
              label="الربط"
              tabs={[
                { key: "mine", label: "ربطي", href: "/settings/ai", count: mine.length, active: !all },
                { key: "all", label: "كل المستخدمين", href: "/settings/ai?all=1", count: everyone.length, active: all },
              ]}
            />
          )}
          {rows.length === 0 ? (
            <p className="py-6 text-center text-sm text-gray-500">{all ? "لا يوجد ربط في الشركة." : "لم تربط حسابك بعد. اختر التطبيق أعلاه واتبع خطواته."}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-gray-500">
                  <tr>
                    <th className="px-2 py-2 text-start font-medium">البرنامج</th>
                    <th className="px-2 py-2 text-start font-medium">المستخدم</th>
                    <th className="px-2 py-2 text-start font-medium">منذ</th>
                    <th className="px-2 py-2 text-start font-medium">آخر استخدام</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-t border-gray-100" data-testid="ai-grant">
                      <td className="px-2 py-2.5 font-semibold">
                        <span className="me-1.5 inline-block size-2 rounded-full bg-brand-600" />
                        {r.clientName}
                      </td>
                      <td className="px-2 py-2.5">{names.get(r.userId) ?? "—"}</td>
                      <td className="ltr-nums px-2 py-2.5">{when(r.createdAt)}</td>
                      <td className="ltr-nums px-2 py-2.5">{when(r.lastUsedAt)}</td>
                      <td className="px-2 py-2.5 text-end">
                        <ActionForm action={disconnectAi} confirm={{ text: `فصل ربط «${r.clientName}»؟ لن يستطيع الوصول للحساب حتى يُربط من جديد.`, yes: "نعم، افصل" }}>
                          <input type="hidden" name="id" value={r.id} />
                          <SubmitButton variant="secondary" pendingLabel="جارٍ الفصل…" className="text-red-700">
                            فصل
                          </SubmitButton>
                        </ActionForm>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
