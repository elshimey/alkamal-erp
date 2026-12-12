// الرواتب: حالات المستندات، نسب التأمينات الاجتماعية، ومعادلات سطر المسير

export const PAYROLL_STATUS = {
  draft: { label: "مسودة", tone: "gray" },
  approved: { label: "معتمد – بانتظار الصرف", tone: "amber" },
  paid: { label: "مصروف", tone: "green" },
} as const;

export const ADVANCE_STATUS = {
  pending: { label: "بانتظار الصرف", tone: "amber" },
  paid: { label: "صُرفت – تُستقطع من الراتب", tone: "blue" },
  settled: { label: "مسددة", tone: "green" },
} as const;

export const PAYROLL_ACCOUNTS = {
  driverSalaries: "5103",
  staffSalaries: "6101",
  gosiExpense: "6102",
  eosbExpense: "6103",
  gosiPayable: "2115",
  eosbProvision: "2203",
  advances: "1107",
  penalties: "2116",
} as const;

// التأمينات الاجتماعية على (الأساسي + السكن) بسقف 45,000 ر.س شهرياً
export const GOSI = {
  cap: 45_000,
  saudiEmployee: 0.0975, // معاشات 9% + ساند 0.75%
  saudiEmployer: 0.1175, // معاشات 9% + أخطار مهنية 2% + ساند 0.75%
  nonSaudiEmployer: 0.02, // أخطار مهنية فقط
} as const;

/**
 * نظام التأمينات الاجتماعية الجديد (نافذ 3 يوليو 2024) للسعودي المسجل لأول مرة بعده:
 * نسبة المعاشات لكل طرف 9% ترتفع 0.5% كل يوليو من 2025 حتى 11% في يوليو 2028،
 * وفوقها ساند 0.75% لكل طرف، وأخطار مهنية 2% على المنشأة. ومن سُجّل قبله يبقى على 9%.
 */
export const GOSI_NEW_LAW_ANNUITY: { from: string; rate: number }[] = [
  { from: "2025-07-01", rate: 0.095 },
  { from: "2026-07-01", rate: 0.1 },
  { from: "2027-07-01", rate: 0.105 },
  { from: "2028-07-01", rate: 0.11 },
];
const SANED = 0.0075;
const HAZARDS = 0.02;

/** نسبتا الموظف والمنشأة لشهر المسير (YYYY-MM-01). */
export function gosiRates(i: { isSaudi: boolean; gosiSubject: boolean; gosiNewLaw?: boolean; month?: string }) {
  if (!i.gosiSubject) return { employee: 0, employer: 0 };
  if (!i.isSaudi) return { employee: 0, employer: GOSI.nonSaudiEmployer };
  let annuity = 0.09;
  if (i.gosiNewLaw && i.month) for (const step of GOSI_NEW_LAW_ANNUITY) if (i.month >= step.from) annuity = step.rate;
  const r = (v: number) => Math.round(v * 10_000) / 10_000;
  return { employee: r(annuity + SANED), employer: r(annuity + SANED + HAZARDS) };
}

const r2 = (v: number) => Math.round(v * 100) / 100 + 0;

export interface PayrollInputs {
  basic: number;
  housing: number;
  otherAllowances: number;
  absenceDays: number;
  additions: number;
  deductions: number;
  commissions: number;
  /** مخالفات على السائق قُيدت على حسابه عند تسجيلها */
  violations?: number;
  advanceDeduction: number;
  /** حوافز وجزاءات الموارد البشرية المعتمدة */
  incentives?: number;
  penalties?: number;
  isSaudi: boolean;
  gosiSubject: boolean;
  /** خاضع لنظام التأمينات الجديد (سُجّل لأول مرة بعد 3 يوليو 2024) */
  gosiNewLaw?: boolean;
  /** شهر المسير YYYY-MM-01 (لنسبة النظام الجديد) */
  month?: string;
  /** أيام عمله في الشهر من 30 (من عُيّن خلال الشهر)؛ الفارغ = شهر كامل */
  workDays?: number;
  /** سنوات الخدمة في آخر الشهر (لمخصص نهاية الخدمة) */
  serviceYears: number | null;
}

/**
 * يحسب سطر المسير: الخصم بالغياب على أساس 30 يوماً، والتأمينات، ومخصص نهاية الخدمة، والصافي.
 * من عُيّن خلال الشهر يُستحق له الأجر والتأمينات والمخصص بنسبة أيام عمله من 30.
 */
export function computePayrollLine(i: PayrollInputs) {
  const workDays = Math.max(0, Math.min(i.workDays ?? 30, 30));
  const f = workDays / 30;
  const basic = r2(i.basic * f);
  const housing = r2(i.housing * f);
  const otherAllowances = r2(i.otherAllowances * f);
  const fullWage = i.basic + i.housing + i.otherAllowances;
  const wage = r2(basic + housing + otherAllowances);
  // أجر اليوم من الأجر الكامل، ولا يُخصم غياب أكثر من أيام عمله
  const absenceDeduction = Math.min(wage, r2((fullWage / 30) * Math.min(i.absenceDays, workDays)));
  const gosiBase = Math.min(basic + housing, r2(GOSI.cap * f));
  const rates = gosiRates(i);
  const gosiEmployee = r2(gosiBase * rates.employee);
  const gosiEmployer = r2(gosiBase * rates.employer);
  // نظام العمل: نصف شهر عن كل سنة من الخمس الأولى، وشهر كامل عما بعدها
  const eosbAccrual = i.serviceYears == null ? 0 : r2(i.serviceYears >= 5 ? wage / 12 : wage / 24);
  // الجزاء لا يُنقص مصروف الرواتب: يُحتجز في حسابه لصالح العمال، فيُخصم من الصافي فقط
  const earnings = r2(wage + i.additions + (i.incentives ?? 0) - absenceDeduction - i.deductions);
  const net = r2(earnings - (i.penalties ?? 0) - gosiEmployee - i.advanceDeduction + i.commissions - (i.violations ?? 0));
  return { basic, housing, otherAllowances, workDays, absenceDeduction, gosiEmployee, gosiEmployer, eosbAccrual, earnings, net };
}

/**
 * أيام عمل الموظف في الشهر على أساس 30: من عُيّن بعد أول الشهر يأخذ نسبة أيامه الفعلية من أيام الشهر
 * (عُيّن 15 سبتمبر: 16 من 30 يوماً = 16، وعُيّن 15 فبراير 2026: 14 من 28 = 15).
 */
export function monthWorkDays(hireDate: string | null, start: string, end: string) {
  if (!hireDate || hireDate <= start) return 30;
  if (hireDate > end) return 0;
  const day = 86_400_000;
  const monthDays = Math.round((Date.parse(end) - Date.parse(start)) / day) + 1;
  const worked = Math.round((Date.parse(end) - Date.parse(hireDate)) / day) + 1;
  return Math.round((worked / monthDays) * 30 * 100) / 100;
}

/** "2026-10" أو "2026-10-01" → أول وآخر يوم في الشهر. */
export function monthRange(month: string) {
  const [y, m] = month.split("-").map(Number);
  if (!y || !m || m < 1 || m > 12) throw new Error("الشهر غير صالح");
  const start = `${y}-${String(m).padStart(2, "0")}-01`;
  const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { start, end };
}

export const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
export const monthLabel = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return `${MONTHS_AR[m - 1]} ${y}`;
};
