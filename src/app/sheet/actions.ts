"use server";

import { requireUser } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { gridTemplate, readGrid } from "@/lib/xlsx";

const MAX_BYTES = 10 * 1024 * 1024;

/** يقرأ ملف Excel (.xlsx) أو CSV مرفوعاً في أي شيت إدخال ويعيد خلاياه؛ الشيت يرتّب الأعمدة بعناوينها. */
export async function readSheetFile(form: FormData): Promise<{ grid: string[][] } | { error: string }> {
  await requireUser();
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { error: "اختر ملفاً" };
  if (file.size > MAX_BYTES) return { error: "حجم الملف أكبر من 10 ميجابايت" };
  try {
    return { grid: await readGrid(file) };
  } catch (err) {
    return { error: errorMessage(err) };
  }
}

/** قالب Excel لشيت الإدخال بعناوين أعمدته (يُنزَّل من زر «تنزيل القالب»). */
export async function sheetTemplate(headers: string[]): Promise<string> {
  await requireUser();
  return (await gridTemplate(headers.slice(0, 60).map((h) => String(h).slice(0, 80)))).toString("base64");
}
