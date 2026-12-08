import type { MetadataRoute } from "next";
import { APP_ICONS, APP_NAME } from "@/data/app-icon";

// يجعل البرنامج قابلاً للتثبيت كتطبيق بأيقونته (أندرويد وكروم) واسمه «AL KAMAL»؛ تطبيق السائق له ملفه الخاص
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: APP_NAME,
    short_name: APP_NAME,
    start_url: "/",
    display: "standalone",
    dir: "rtl",
    lang: "ar",
    background_color: "#e9f0ee",
    theme_color: "#1b2126",
    icons: APP_ICONS,
  };
}
