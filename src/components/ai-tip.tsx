import Link from "next/link";
import { cookies } from "next/headers";
import { currentSchema } from "@/db/tenant";
import { listGrants } from "@/lib/ai/oauth";
import { AI_TIP_COOKIE, dismissedIds } from "@/lib/ai/tip";
import { dismissAiTip } from "@/app/(app)/ai-tip/actions";

/** شريط أعلى الرئيسية يعرّف بربط Claude وChatGPT، ويختفي بعد «×» أو بعد أن يربط المستخدم حسابه. */
export async function AiTip({ userId }: { userId: number }) {
  if (dismissedIds((await cookies()).get(AI_TIP_COOKIE)?.value).includes(userId)) return null;
  if ((await listGrants(await currentSchema(), userId)).length) return null;
  return (
    <div data-testid="ai-tip" className="relative mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-brand-100 bg-white p-4 pe-12 shadow-sm print:hidden sm:flex-nowrap sm:gap-4">
      <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-600">
        <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="#e9f0ee" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 7H7a5 5 0 0 0 0 10h2" />
          <path d="M15 7h2a5 5 0 0 1 0 10h-2" />
          <path d="M8 12h8" />
        </svg>
      </span>
      <div className="min-w-0 flex-1 basis-56">
        <p className="font-semibold text-brand-900">
          جديد: اربط البرنامج بـ <span dir="ltr">Claude</span> أو <span dir="ltr">ChatGPT</span>
        </p>
        <p className="mt-0.5 text-sm leading-relaxed text-gray-600">
          اكتب طلبك بالكلام مثل «أعطني ربحية المركبات لهذا الشهر» أو «سجّل مصروف ديزل 500 ريال»، فينفّذه في البرنامج باسمك وبصلاحياتك.
        </p>
      </div>
      <Link href="/settings/ai" className="w-full rounded-lg bg-brand-600 px-4 py-2.5 text-center text-sm font-semibold whitespace-nowrap text-white hover:bg-brand-500 sm:w-auto">
        كيف أربط؟
      </Link>
      <form action={dismissAiTip} className="absolute top-2 end-2">
        <button type="submit" aria-label="إغلاق" title="إغلاق" className="flex size-9 items-center justify-center rounded-lg text-xl text-gray-500 hover:bg-gray-100 hover:text-gray-800">
          ×
        </button>
      </form>
    </div>
  );
}
