// يجعل تطبيق السائق قابلاً للإضافة للشاشة الرئيسية ويفتح بملء الشاشة كتطبيق، باسم «AL KAMAL» تحت الأيقونة
import { APP_ICONS, APP_NAME } from "@/data/app-icon";

export async function GET() {
  return Response.json(
    {
      name: `${APP_NAME} Driver`,
      short_name: APP_NAME,
      start_url: "/driver",
      scope: "/driver",
      display: "standalone",
      orientation: "portrait",
      dir: "rtl",
      lang: "ar",
      background_color: "#e9f0ee",
      theme_color: "#e9f0ee",
      icons: APP_ICONS,
    },
    { headers: { "Content-Type": "application/manifest+json" } },
  );
}
