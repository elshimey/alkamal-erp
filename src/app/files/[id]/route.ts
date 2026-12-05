import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { getAttachment } from "@/lib/attachments";
import { isDriverOnly } from "@/lib/driver-app";
import { driverCanSeeDocument } from "@/lib/driver-docs";
import { can, type Entity } from "@/lib/permissions";

const ENTITY_PERM: Record<string, Entity> = { waybills: "waybills", expenses: "expenses", fleet_documents: "fleet_documents", document_submissions: "fleet_documents", traffic_violations: "violations", breakdown_requests: "maintenance", driver_trip_requests: "waybills", purchase_invoices: "purchase_invoices", vehicles: "vehicles", drivers: "drivers" };

/** عرض صورة مرفقة: للمكتب حسب الصلاحية، وللسائق صور رحلاته ومصروفاته ووثائقه ووثائق مركبته ومقطورته فقط. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const file = await getAttachment(db, Number((await params).id));
  if (!file) return new Response("Not found", { status: 404 });
  let allowed = false;
  if (isDriverOnly(user.roles)) {
    const [d] = await db.select({ id: s.drivers.id }).from(s.drivers).where(eq(s.drivers.userId, user.id));
    if (d && file.entity === "fleet_documents") allowed = await driverCanSeeDocument(db, d.id, file.entityId);
    else if (d && file.entity === "waybills") allowed = !!(await db.select({ id: s.waybills.id }).from(s.waybills).where(and(eq(s.waybills.id, file.entityId), eq(s.waybills.driverId, d.id))))[0];
    else allowed = file.createdBy === user.id;
  } else {
    const perm = ENTITY_PERM[file.entity];
    // شريط الرئيسية يراه كل مستخدمي المكتب؛ صورة المركبة أو السائق تظهر في التقارير لمن يراها أيضاً
    if (file.entity === "company_profile" && file.kind === "banner") allowed = true;
    else if (file.kind === "photo" && (file.entity === "vehicles" || file.entity === "drivers")) allowed = can(user.perms, perm!, "view") || can(user.perms, "financial_reports", "view");
    else allowed = perm ? can(user.perms, perm, "view") : user.perms.isAdmin;
  }
  if (!allowed) return new Response("Forbidden", { status: 403 });
  // ?download=1: «تنزيل» يحفظ الملف في الجوال بدل فتحه
  const ext = file.mime === "application/pdf" ? "pdf" : (file.mime.split("/")[1] ?? "bin").replace("jpeg", "jpg");
  const download: Record<string, string> = new URL(req.url).searchParams.has("download") ? { "Content-Disposition": `attachment; filename="document-${file.id}.${ext}"` } : {};
  return new Response(new Uint8Array(file.data), {
    headers: { "Content-Type": file.mime, "Cache-Control": "private, max-age=86400", "Content-Length": String(file.size), ...download },
  });
}
