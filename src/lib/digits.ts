/**
 * صيغة أرقام واحدة في كل البرنامج: الأرقام العربية الهندية (٠-٩) والفارسية (۰-۹) تتحول
 * إلى 0-9، والفاصلة العشرية العربية «٫» إلى نقطة، وفاصل الآلاف «٬» إلى فاصلة.
 */
const MAP: Record<string, string> = { "٫": ".", "٬": "," };
for (let i = 0; i < 10; i++) {
  MAP[String.fromCharCode(0x660 + i)] = String(i);
  MAP[String.fromCharCode(0x6f0 + i)] = String(i);
}
const RE = /[٠-٩۰-۹٫٬]/g;

export const hasEasternDigits = (s: string) => toLatinDigits(s) !== s;
export const toLatinDigits = (s: string) => s.replace(RE, (c) => MAP[c] ?? c);
