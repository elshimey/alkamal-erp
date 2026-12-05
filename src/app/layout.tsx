import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import { Alexandria, IBM_Plex_Sans_Arabic } from "next/font/google";
import { RouteProgress } from "@/components/route-progress";
import { DropdownDismiss } from "@/components/dropdown-dismiss";
import { PrintPrep } from "@/components/print-prep";
import { DigitsNormalizer } from "@/components/digits-normalizer";
import { getBrand } from "@/lib/brand";
import "./globals.css";

// الخطوط تُحمَّل مع البرنامج نفسه (بلا طلبات خارجية عند الفتح)
const body = IBM_Plex_Sans_Arabic({ subsets: ["arabic", "latin"], weight: ["400", "500", "600", "700"], variable: "--font-body" });
const display = Alexandria({ subsets: ["arabic", "latin"], weight: ["500", "600", "700"], variable: "--font-heading" });

export async function generateMetadata(): Promise<Metadata> {
  const { name } = await getBrand(true);
  return {
    title: `${name} – نظام الإدارة`,
    description: "نظام إدارة النقل والحسابات",
    appleWebApp: { capable: true, title: name, statusBarStyle: "default" },
  };
}

export const viewport: Viewport = { themeColor: "#e9f0ee", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl" className={`${body.variable} ${display.variable}`}>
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
