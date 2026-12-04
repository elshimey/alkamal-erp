import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["postgres", "exceljs"],
  // ملفات الاستيراد من Excel قد تتجاوز الحد الافتراضي (1MB)
  // ملفات الترحيل تُقرأ وقت التشغيل عند إنشاء شركة جديدة من لوحة المالك
  outputFileTracingIncludes: { "/owner": ["./drizzle/**/*"], "/settings/**": ["./drizzle/**/*"] },
  experimental: { serverActions: { bodySizeLimit: "12mb" } },
  // روابط يكتبها المستخدم بالتخمين (ملاحظة العميل التجريبي 41): تُحوَّل لصفحتها الصحيحة بدل 404
  async redirects() {
    return [
      { source: "/suppliers", destination: "/parties", permanent: false },
      { source: "/notes/purchases", destination: "/notes/purchase", permanent: false },
      { source: "/notes/purchases/:path*", destination: "/notes/purchase/:path*", permanent: false },
      { source: "/records/vehicles", destination: "/vehicles", permanent: false },
      { source: "/shipments", destination: "/waybills", permanent: false },
      { source: "/shipments/:path*", destination: "/waybills/:path*", permanent: false },
      { source: "/trips", destination: "/waybills", permanent: false },
      { source: "/installments", destination: "/payments/installments", permanent: false },
      { source: "/contacts", destination: "/parties", permanent: false },
      { source: "/bills", destination: "/purchases", permanent: false },
      // أوامر الصيانة في /maintenance نفسها (ملاحظة المختبر 4، 2026-12-04)؛ ?open=3 يمر مع التحويل
      { source: "/maintenance/orders", destination: "/maintenance", permanent: false },
      { source: "/maintenance/orders/:id(\\d+)", destination: "/maintenance/:id", permanent: false },
    ];
  },
  // ترويسات حماية: لا يُعرض الموقع داخل مواقع أخرى (يُسمح بالموقع نفسه لنوافذ الإضافة المضمّنة في المستندات)، ولا تتسرب روابط المشاركة لمواقع خارجية
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), geolocation=(self), microphone=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
