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
import { disconnectAi } from "./actions";

export const metadata = { title: "ربط كلود وChatGPT" };

const when = (d: Date | null) =>
  d ? new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(d).replace(",", "") : "—";

// ربط البرنامج بكلود أو ChatGPT (قرار أحمد 2026-12-11، المعاينة المعتمدة): كل مستخدم يربط حسابه هو، ويرى ربطه ويفصله، والمدير يرى ربط الجميع.
export default async function AiConnectPage({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const user = await requireUser();
  const all = (await searchParams).all === "1" && user.perms.isAdmin;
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
      <PageHeader title="ربط البرنامج بكلود أو ChatGPT" description="اربط حسابك بمساعدك الذكي، ثم اطلب منه بالكلام تسجيل مستند أو استخراج تقرير، من الجوال أو الكمبيوتر، دون فتح البرنامج." />
      <div className="flex max-w-5xl flex-col gap-5">
        <Card title="رابط الربط">
          <div className="flex flex-wrap items-center gap-2">
            <code dir="ltr" data-testid="mcp-url" className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm break-all">
              {url}
            </code>
            <CopyButton text={url} label="نسخ الرابط" />
          </div>
          <p className="mt-3 text-sm leading-relaxed text-gray-600">
            كلود أو ChatGPT يعمل داخل البرنامج <b>بصلاحياتك أنت فقط وداخل شركتك فقط</b>. كل ما يسجّله من مستندات مالية أو موظفين يُحفظ <b>مسودة باسمك</b> كأنك أدخلته بنفسك،
            ويعتمدها أو يرحّلها إن طلبت منه ذلك وكانت لك صلاحية الاعتماد، بعد أن يسألك. لا يحذف شيئاً ولا يُرجع مستنداً لمسودة. المركبة والسائق والجهة والصنف والمسار تُضاف مباشرة لأنها بلا قيد.
          </p>
        </Card>
        <div className="grid gap-5 md:grid-cols-2">
          <Card title="في كلود">
            <ol className="list-decimal space-y-1.5 ps-5 text-sm text-gray-700">
              <li>
                افتح <b>الإعدادات ← الموصلات (Connectors)</b> في كلود.
              </li>
              <li>
                اختر <b>إضافة موصل مخصص</b> والصق الرابط.
              </li>
              <li>تظهر صفحة دخول الكمال: ادخل برمز الشركة واسم الدخول وكلمة المرور، ثم «سماح».</li>
            </ol>
          </Card>
          <Card title="في ChatGPT">
            <ol className="list-decimal space-y-1.5 ps-5 text-sm text-gray-700">
              <li>
                افتح <b>الإعدادات ← التطبيقات والموصلات</b>.
              </li>
              <li>أنشئ موصلاً جديداً والصق الرابط.</li>
              <li>ادخل بحساب الكمال، ثم «سماح».</li>
            </ol>
          </Card>
        </div>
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
            <p className="py-6 text-center text-sm text-gray-500">{all ? "لا يوجد ربط في الشركة." : "لم تربط حسابك بعد. انسخ الرابط واتبع الخطوات أعلاه."}</p>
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
