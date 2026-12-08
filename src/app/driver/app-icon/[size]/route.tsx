import { APP_ICON } from "@/data/app-icon";

// الرابط القديم للأيقونة (في تطبيقات مثبتة سابقاً): يحوّل للصورة الثابتة بالمقاس نفسه
export async function GET(req: Request, { params }: { params: Promise<{ size: string }> }) {
  const n = Number((await params).size);
  const size = n === 180 || n === 512 ? n : 192;
  return Response.redirect(new URL(APP_ICON(size), req.url), 308);
}
