import { cookies } from "next/headers";
import { FLASH_COOKIE } from "./flash";

/**
 * يضع رسالة تظهر في الصفحة التالية بعد التحويل (`FlashToast`). Next يرمّز القيمة وحده، والمتصفح يفكها مرة واحدة.
 * الملف ليس ملف جلسة ولا يحمل سراً (نص الرسالة الظاهر للمستخدم نفسه)، ويقرؤه المتصفح عمداً ثم يمسحه،
 * فيبقى دون httpOnly مثل ملف الترحيب `WELCOME_COOKIE`.
 */
export async function setFlash(message: string) {
  (await cookies()).set(FLASH_COOKIE, message, { path: "/", maxAge: 60, sameSite: "lax" });
}
