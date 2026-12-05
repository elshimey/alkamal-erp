import { and, desc, eq, inArray } from "drizzle-orm";
import type { Db, Tx } from "@/db";
import * as s from "@/db/schema";
import { saveDataUrl } from "@/lib/attachments";

/**
 * الصور في البرنامج (قرار أحمد 2026-12-05، «الثلاثة معاً»):
 * 1) صور ثابتة للمنصة في public/images، 2) صورة افتراضية لكل فئة مركبة،
 * 3) رفع اختياري لصورة المركبة والسائق وشريط الرئيسية (مرفق واحد من نوع photo أو banner يحل محل السابق).
 */

export const HOME_BANNER_DEFAULT = "/images/home-hero.webp";

const CATEGORY_PHOTOS = { semi: "/images/vehicles/semi.webp", flat: "/images/vehicles/flat.webp", dyna: "/images/vehicles/dyna.webp" } as const;

/**
 * صورة فئة المركبة: المقطورة (السطحة) صورة المقطورة، والدينا والشاحنات الخفيفة صورة الدينا،
 * وما عداها (تريلا، رأس، فئة جديدة) صورة الشاحنة. الفئة قائمة حرة، فتُعرف من اسمها.
 */
export function vehicleCategoryPhoto(typeName: string | null | undefined, trailer: boolean): string {
  const n = (typeName ?? "").replace(/\s+/g, "");
  if (trailer || /سطح|مقطور|فلات|لوبد/.test(n)) return CATEGORY_PHOTOS.flat;
  if (/دين|بيك|ونيت|خفيف|هاف|كانتر/.test(n)) return CATEGORY_PHOTOS.dyna;
  return CATEGORY_PHOTOS.semi;
}

export const photoUrl = (attachmentId: number) => `/files/${attachmentId}`;

type Kind = "photo" | "banner";

/** آخر صورة مرفوعة لكل سجل: معرّف السجل ← رابط الصورة. */
export async function entityPhotos(db: Db | Tx, entity: string, ids: number[], kind: Kind = "photo"): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!ids.length) return out;
  const rows = await db
    .select({ id: s.attachments.id, entityId: s.attachments.entityId })
    .from(s.attachments)
    .where(and(eq(s.attachments.entity, entity), eq(s.attachments.kind, kind), inArray(s.attachments.entityId, ids)))
    .orderBy(desc(s.attachments.id));
  for (const r of rows) if (!out.has(r.entityId)) out.set(r.entityId, photoUrl(r.id));
  return out;
}

/**
 * يحفظ صورة السجل من حقلي النموذج: `photo` (صورة جديدة مضغوطة) و`photoRemove` (إزالة الصورة).
 * الصورة الجديدة تحل محل القديمة، والإزالة تعيد الصورة الافتراضية.
 */
export async function savePhotoFromForm(tx: Tx, input: { entity: string; entityId: number; data: FormData; userId: number; kind?: Kind; field?: string }) {
  const kind = input.kind ?? "photo";
  const field = input.field ?? "photo";
  const dataUrl = String(input.data.get(field) ?? "");
  const remove = input.data.get(`${field}Remove`) === "1";
  if (!dataUrl && !remove) return;
  if (dataUrl && !/^data:image\/(?:jpeg|png|webp);base64,/.test(dataUrl)) throw new Error("الصورة يجب أن تكون JPG أو PNG أو WebP");
  await tx.delete(s.attachments).where(and(eq(s.attachments.entity, input.entity), eq(s.attachments.entityId, input.entityId), eq(s.attachments.kind, kind)));
  if (dataUrl) await saveDataUrl(tx, { entity: input.entity, entityId: input.entityId, kind, dataUrl, userId: input.userId });
}
