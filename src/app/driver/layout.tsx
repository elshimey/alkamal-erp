import type { Metadata, Viewport } from "next";
import { getBrand } from "@/lib/brand";
import { APP_ICON, APP_NAME } from "@/data/app-icon";

// هوية تطبيق السائق (تشمل صفحة الدخول)؛ الواجهة نفسها في (app)/layout
export async function generateMetadata(): Promise<Metadata> {
  const { name } = await getBrand(true);
  return {
    title: `${name} – السائق`,
    manifest: "/driver/manifest.webmanifest",
    appleWebApp: { capable: true, title: APP_NAME, statusBarStyle: "black-translucent" },
    icons: { apple: APP_ICON(180) },
  };
}

export const viewport: Viewport = { themeColor: "#e9f0ee", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function DriverRootLayout({ children }: { children: React.ReactNode }) {
  return children;
}
