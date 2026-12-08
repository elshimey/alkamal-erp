import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans_Arabic } from "next/font/google";
import { RouteProgress } from "@/components/route-progress";
import { DropdownDismiss } from "@/components/dropdown-dismiss";
import { PrintPrep } from "@/components/print-prep";
import { DigitsNormalizer } from "@/components/digits-normalizer";
import { getBrand } from "@/lib/brand";
import { APP_NAME } from "@/data/app-icon";
import "./globals.css";

// الخطوط تُحمَّل مع البرنامج نفسه (بلا طلبات خارجية عند الفتح)
const body = IBM_Plex_Sans_Arabic({ subsets: ["arabic", "latin"], weight: ["400", "500", "600", "700"], variable: "--font-body" });
// خط واحد للعناوين والنص (قرار أحمد 2026-12-08، البند 3: IBM Plex وحده بأرقام متساوية العرض بدل Alexandria للعناوين)

export async function generateMetadata(): Promise<Metadata> {
  const { name } = await getBrand(true);
  return {
    title: `${name} – نظام الإدارة`,
    description: "نظام إدارة النقل والحسابات",
    appleWebApp: { capable: true, title: APP_NAME, statusBarStyle: "default" },
  };
}

export const viewport: Viewport = { themeColor: "#e9f0ee", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl" className={body.variable}>
      <body className="min-h-screen font-sans antialiased print:min-h-0">
        <Suspense>
          <RouteProgress />
        </Suspense>
        <DropdownDismiss />
        <PrintPrep />
        <DigitsNormalizer />
        {children}
      </body>
    </html>
  );
}
