import { toLatinDigits } from "./digits";

/**
 * الضريبة لا تُكتب رقماً أبداً (طلب أحمد 2026-12-01): يُختار نوعها (15% أو بدون) فتُحسب من المبلغ وحدها.
 * خيارات خانة «نوع الضريبة» في الشيتات والنوافذ التي ليس لها قائمة أنواع ضريبة كاملة.
 */
export const VAT_RATE_OPTIONS = [
  { value: "15", label: "15%" },
  { value: "0", label: "بدون ضريبة" },
];

const round2 = (n: number) => Math.round(n * 100) / 100;

/** يقرأ نوع الضريبة من خانة أو ملف: 15 أو 15% أو «بدون» أو 0. الفارغ = القيمة الافتراضية. */
export function parseVatRate(raw: string | null | undefined, fallback = 15, label = "نوع الضريبة"): number {
  const v = toLatinDigits(String(raw ?? "")).replace(/[%\s]/g, "").trim();
  if (!v) return fallback;
  if (/^(بدون|صفر|لا|معفى|غيرخاضع|0|0\.0+)$/.test(v)) return 0;
  const n = Number(v);
  if (n === 15) return 15;
  throw new Error(`${label}: اختر 15% أو «بدون ضريبة» (لا يُكتب مبلغ الضريبة؛ يُحسب وحده)`);
}

/** الضريبة على مبلغ قبلها. */
export const vatOn = (amount: number, rate: number) => round2((amount * rate) / 100);

/** الضريبة داخل مبلغ شامل لها (إيصال السائق): الإجمالي × النسبة ÷ (100 + النسبة). */
export const vatInside = (total: number, rate: number) => round2((total * rate) / (100 + rate));

/** النسبة الأقرب لضريبة محفوظة (لعرض السطر القديم في الورقة). */
export const rateOf = (amount: number, vat: number) => (vat > 0 && amount > 0 ? "15" : "0");

/** أنواع مصروفات لا ضريبة عليها في الغالب (رسوم حكومية، رواتب، تأمين، غرامات، تمويل، إهلاك…). */
export const NO_VAT = /رسوم|حكومي|رواتب|راتب|أجور|بدل|تأمين|تأمينات|مخالف|غرام|جزاء|تمويل|فوائد|فائدة|إهلاك|زكاة|عمولة|مكافأة|إقامة|جواز|تأشير/;

/** النسبة المقترحة لنوع المصروف حين تُترك خانة نوع الضريبة فارغة. */
export const suggestedRate = (accountName: string | null | undefined) => (NO_VAT.test(accountName ?? "") ? 0 : 15);
