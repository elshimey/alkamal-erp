// اسم البرنامج وأيقونته عند تثبيته على الجوال أو الكمبيوتر (قرار أحمد 2026-12-08):
// الاسم تحت الأيقونة «AL KAMAL» دائماً لكل الشركات، والأيقونة صورة ثابتة (K والطريق في الشارة السداسية) في public/images/app-icon/
export const APP_NAME = "AL KAMAL";
export const APP_ICON = (size: 180 | 192 | 512) => `/images/app-icon/icon-${size}.png`;
export const APP_ICON_MASKABLE = "/images/app-icon/maskable-512.png";

export const APP_ICONS = [
  { src: APP_ICON(192), sizes: "192x192", type: "image/png", purpose: "any" as const },
  { src: APP_ICON(512), sizes: "512x512", type: "image/png", purpose: "any" as const },
  { src: APP_ICON_MASKABLE, sizes: "512x512", type: "image/png", purpose: "maskable" as const },
];
