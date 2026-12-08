import { toLatinDigits } from "@/lib/digits";

// أرقام الدعم الفني للمنصة (واتساب واتصال). الأول هو الأساسي، والباقي أضافها أحمد 2026-12-08.
// الرقم بصيغة wa.me: رمز الدولة دون + ودون أصفار أو مسافات.
export const SUPPORT_NUMBERS = ["966535443598", "201025773707", "201001862970"] as const;
export const SUPPORT_PHONE = SUPPORT_NUMBERS[0];

/** للعرض: +966 53 544 3598 أو +20 10 2577 3707 */
export function supportLabel(n: string) {
  if (n.startsWith("966")) return `+966 ${n.slice(3, 5)} ${n.slice(5, 8)} ${n.slice(8)}`;
  if (n.startsWith("20")) return `+20 ${n.slice(2, 4)} ${n.slice(4, 8)} ${n.slice(8)}`;
  return `+${n}`;
}

export const waLink = (n: string, text: string) => `https://wa.me/${n}?text=${encodeURIComponent(text)}`;

// ───────────── التواصل مع الدعم بفئات وموظفين (ملف المختبر 2026-12-08، البند 11) ─────────────

export type SupportRouting = "first" | "rotate" | "choose";
export const ROUTING_LABELS: Record<SupportRouting, string> = {
  first: "أول موظف متاح",
  rotate: "بالتناوب",
  choose: "يختار المستخدم",
};
export const WEEK_DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"] as const;

export interface SupportAgent {
  id: number;
  name: string;
  phone: string; // E.164 مثل +966535443598
  isActive: boolean;
  workDays: string | null; // أرقام الأيام 0 (الأحد) إلى 6 مفصولة بفواصل، فارغ = كل الأيام
  fromTime: string | null; // HH:MM بتوقيت الرياض، فارغ = طوال اليوم
  toTime: string | null;
}

/**
 * الرقم بصيغة E.164 (+ ثم رمز الدولة والرقم، 8 إلى 15 رقماً). يقبل المسافات والشرطات والأرقام العربية و00 بدل +.
 * يرد الرقم أو رسالة بما ينقص.
 */
export function normalizePhone(input: string): { phone: string } | { error: string } {
  const t = toLatinDigits(input)
    .replace(/[\s\-().]/g, "")
    .replace(/^00/, "+");
  if (!t) return { error: "اكتب رقم الواتساب" };
  if (!/^\+?\d+$/.test(t)) return { error: "الرقم أرقام فقط (ويبدأ بـ +)" };
  if (!t.startsWith("+")) {
    if (/^0/.test(t)) return { error: `ينقص رمز الدولة: احذف الصفر الأول واكتب + ورمز الدولة، مثل +966${t.slice(1)} للسعودية أو +20${t.slice(1)} لمصر` };
    return { error: `ينقص «+» قبل رمز الدولة: +${t}` };
  }
  const d = t.slice(1);
  if (d.startsWith("0")) return { error: "بعد + يأتي رمز الدولة لا الصفر (مثل +966 5…)" };
  if (d.length < 8) return { error: `الرقم ناقص: ${d.length} أرقام فقط بعد +` };
  if (d.length > 15) return { error: "الرقم أطول من المسموح (15 رقماً بعد +)" };
  return { phone: `+${d}` };
}

/** دقائق اليوم ورقم اليوم بتوقيت الرياض (UTC+3 دون توقيت صيفي). */
export function riyadhClock(now: Date) {
  const r = new Date(now.getTime() + 3 * 60 * 60 * 1000);
  return { day: r.getUTCDay(), minutes: r.getUTCHours() * 60 + r.getUTCMinutes() };
}
const mins = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + (m || 0);
};

/** هل الموظف متاح الآن (فعّال وفي أيام وساعات عمله إن حُددت)؟ */
export function isAgentAvailable(a: SupportAgent, now: Date) {
  if (!a.isActive) return false;
  const { day, minutes } = riyadhClock(now);
  if (a.workDays && !a.workDays.split(",").map(Number).includes(day)) return false;
  if (a.fromTime && a.toTime) {
    const f = mins(a.fromTime);
    const t = mins(a.toTime);
    const inside = f <= t ? minutes >= f && minutes < t : minutes >= f || minutes < t;
    if (!inside) return false;
  }
  return true;
}

/**
 * موظف الفئة: «أول متاح» أول فعّال في ساعات عمله (وإلا أول فعّال)، و«بالتناوب» دوراً على المتاحين (وإلا على الفعّالين).
 * لا موظف فعّال = null فيُستخدم رقم الدعم العام.
 */
export function chooseAgent(agents: SupportAgent[], routing: SupportRouting, turn: number, now: Date): SupportAgent | null {
  const active = agents.filter((a) => a.isActive);
  if (!active.length) return null;
  const available = active.filter((a) => isAgentAvailable(a, now));
  const pool = available.length ? available : active;
  if (routing === "rotate") return pool[((turn % pool.length) + pool.length) % pool.length];
  return pool[0];
}

/** نص الرسالة الجاهزة: الفئة والشركة والمستخدم والشاشة (المسار فقط). لا كلمات مرور ولا أرقام حسابات ولا بيانات عملاء. */
export function supportText(o: { category: string; message: string; company: string; user: string; path: string }) {
  const path = (o.path.split(/[?#]/)[0] || "/").slice(0, 120);
  return [`مرحباً، ${o.message || o.category}`.trim(), `الفئة: ${o.category}`, `الشركة: ${o.company}`, `المستخدم: ${o.user}`, `الشاشة: ${path}`].join("\n");
}

/** رابط wa.me من رقم E.164 (دون + ودون مسافات). */
export const waFor = (phone: string, text: string) => waLink(phone.replace(/\D/g, ""), text);
