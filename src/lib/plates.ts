// اللوحة: أحرف وأرقام. تُحفظ نصاً واحداً «أ ب ج 1234»، وتُقارن دون مسافات وبصور الحروف الموحدة
// فلا تُسجَّل المركبة نفسها مرتين لاختلاف الكتابة («ابج1234» و«أ ب ج 1234»).

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const digits = (t: string) => t.replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)));

/** مفتاح المقارنة: بلا مسافات أو شرطات، والألف والهاء والياء بصورة واحدة. */
export const plateKey = (plate: string | null | undefined) =>
  digits(String(plate ?? ""))
    .toLowerCase()
    .replace(/[\s\-_.]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/[ةه]/g, "ه")
    .replace(/ى/g, "ي");

/** يفصل اللوحة إلى أحرفها وأرقامها (للعرض في خانتين). */
export function splitPlate(plate: string | null | undefined) {
  const t = digits(String(plate ?? "")).trim();
  return { letters: t.replace(/[0-9]/g, "").replace(/\s+/g, " ").trim(), numbers: t.replace(/[^0-9]/g, "") };
}

/** يجمع الخانتين: الأحرف مفصولة بمسافات ثم الأرقام، مثل «أ ب ج 1234». */
export function joinPlate(letters: string, numbers: string) {
  const l = letters.replace(/\s+/g, "").split("").join(" ");
  return [l, digits(numbers).replace(/\s+/g, "")].filter(Boolean).join(" ").trim();
}

/**
 * الصيغة الموحدة للحفظ «ا ب ج 1234» مهما كُتبت: «9668 / ا ر ه» و«/ ا د ع 1355» و«اره9668».
 * الأحرف فقط (تُحذف الشرطات والخطوط المائلة والمسافات) مفصولة بمسافة ثم الأرقام، و«هـ» تبقى حرفاً واحداً.
 * اللوحة بلا أحرف عربية (أجنبية) تبقى كما كُتبت مع توحيد المسافات، وكذلك الاسم الوصفي الذي فيه أكثر من
 * أربعة أحرف (مثل «ميكروباص خالو محمد») لأنه ليس لوحة سعودية ولا يُفرَّق حرفاً حرفاً.
 */
/** اللوحة السعودية ثلاثة أحرف؛ أكثر من أربعة يعني اسماً وصفياً لا لوحة. */
export const MAX_PLATE_LETTERS = 4;

export function normalizePlate(plate: string | null | undefined) {
  const t = digits(String(plate ?? "")).trim().replace(/\s+/g, " ");
  if (!/[\u0621-\u064A]/.test(t)) return t;
  const letters = t.replace(/[^\p{L}]/gu, "").match(/[^\u0640]\u0640*/gu) ?? [];
  if (letters.length > MAX_PLATE_LETTERS) return t;
  const numbers = t.replace(/[^0-9]/g, "");
  return [...letters, numbers].filter(Boolean).join(" ");
}

// أحرف اللوحة السعودية اللاتينية ومقابلها العربي (كما تُكتب في كشوف محطات الوقود والبنوك)
const LATIN_PLATE: Record<string, string> = { a: "ا", b: "ب", j: "ح", d: "د", r: "ر", s: "س", x: "ص", t: "ط", e: "ع", g: "ق", k: "ك", l: "ل", z: "م", n: "ن", h: "ه", u: "و", v: "ي" };

/**
 * يجد المركبة من لوحة مكتوبة في كشف خارجي (بطاقات الوقود): بالمطابقة الكاملة أولاً (بالحروف العربية أو مقابلها
 * اللاتيني، بأي ترتيب للأحرف والأرقام)، ثم بالأرقام وحدها إن كانت لمركبة واحدة فقط («3682» ← «ا ط ص 3682»).
 */
export function matchPlate<T extends { id: number; plate: string }>(vehicles: T[], plate: string | null | undefined): number | null {
  if (!plate?.trim()) return null;
  const parts = (p: string) => {
    const k = plateKey(p).replace(/[a-z]/g, (c) => LATIN_PLATE[c] ?? c);
    return { letters: k.replace(/[0-9/|]/g, "").split("").sort().join(""), numbers: k.replace(/[^0-9]/g, "") };
  };
  const want = parts(plate);
  const all = vehicles.map((v) => ({ id: v.id, ...parts(v.plate) }));
  const exact = all.filter((v) => v.numbers === want.numbers && v.letters === want.letters);
  if (exact.length === 1) return exact[0].id;
  if (!want.numbers) return null;
  const sameNumber = all.filter((v) => v.numbers === want.numbers && (!want.letters || v.letters === want.letters || !v.letters));
  if (sameNumber.length === 1) return sameNumber[0].id;
  const byDigits = all.filter((v) => v.numbers === want.numbers);
  return !want.letters && byDigits.length === 1 ? byDigits[0].id : null;
}
