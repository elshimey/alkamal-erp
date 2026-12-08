import { headers } from "next/headers";
import { requireUser } from "@/lib/auth";
import { supportPath, supportTarget } from "@/lib/support";
import { waFor } from "@/data/support";
import { Card, PageHeader } from "@/components/ui";

// فئة «يختار المستخدم»: أسماء موظفيها الفعّالين، وكل اسم يفتح واتساب برسالة الفئة الجاهزة
export default async function SupportChoose({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string }> }) {
  const user = await requireUser();
  const [{ id }, sp, h] = await Promise.all([params, searchParams, headers()]);
  const { found, name, text } = await supportTarget(Number(id), user.name, supportPath(sp.from, h.get("referer")));
  const pool = (found?.pool ?? []).filter((a) => a.isActive);
  return (
    <>
      <PageHeader title={`تواصل مع الدعم: ${name}`} description="اختر الموظف الذي تريد التحدث معه على واتساب." />
      <Card>
        {pool.length === 0 ? (
          <p className="text-sm text-gray-500">لا موظف دعم متاح لهذه الفئة الآن.</p>
        ) : (
          <ul className="space-y-2">
            {pool.map((a) => (
              <li key={a.id}>
                <a href={waFor(a.phone, text)} className="block rounded-xl border border-gray-200 px-4 py-3 font-semibold text-brand-800 hover:bg-brand-50">
                  {a.name}
                </a>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
