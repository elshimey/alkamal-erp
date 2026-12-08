import { requireUser } from "@/lib/auth";
import { supportPath, supportTarget } from "@/lib/support";
import { SUPPORT_PHONE, waFor } from "@/data/support";

// «تواصل مع الدعم»: يختار موظف الفئة (أول متاح أو بالتناوب) ويحوّل إلى واتساب برسالة جاهزة.
// «يختار المستخدم» بأكثر من موظف = صفحة الأسماء، وفئة بلا موظف فعّال = رقم الدعم العام.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const url = new URL(req.url);
  const id = Number((await params).id);
  const path = supportPath(url.searchParams.get("from"), req.headers.get("referer"));
  const { found, text } = await supportTarget(id, user.name, path);
  if (found?.category.routing === "choose" && found.pool.filter((a) => a.isActive).length > 1)
    return Response.redirect(new URL(`/support/choose/${id}?from=${encodeURIComponent(path)}`, url), 303);
  return Response.redirect(waFor(found?.agent?.phone ?? SUPPORT_PHONE, text), 303);
}
