import "server-only";
import { cache } from "react";
import { baseSql, db } from "@/db";
import { getCompany } from "@/lib/company";
import { chooseAgent, normalizePhone, supportText, type SupportAgent, type SupportRouting } from "@/data/support";

// فئات وموظفو دعم المنصة (جداول platform.support_*). يديرها فريق شركة البداية بصلاحية «إدارة الدعم والتواصل»،
// ويراها مستخدمو كل الشركات في قائمة «المساعدة». جداول المنصة فقط، لا بيانات شركة.

export interface SupportCategory {
  id: number;
  name: string;
  message: string;
  isActive: boolean;
  sort: number;
  routing: SupportRouting;
  rotateCount: number;
  agentIds: number[];
}

type CatRow = { id: string; name: string; message: string; is_active: boolean; sort: number; routing: SupportRouting; rotate_count: string; agent_ids: string[] | null };
type AgentRow = { id: string; name: string; phone: string; is_active: boolean; work_days: string | null; from_time: string | null; to_time: string | null };

const toAgent = (r: AgentRow): SupportAgent => ({
  id: Number(r.id),
  name: r.name,
  phone: r.phone,
  isActive: r.is_active,
  workDays: r.work_days,
  fromTime: r.from_time,
  toTime: r.to_time,
});

export async function listSupport() {
  const [cats, agents] = await Promise.all([
    baseSql<CatRow[]>`select c.*, (select array_agg(agent_id order by agent_id) from platform.support_category_agents l where l.category_id = c.id) as agent_ids
      from platform.support_categories c order by c.sort, c.id`,
    baseSql<AgentRow[]>`select * from platform.support_agents order by id`,
  ]);
  return {
    categories: cats.map(
      (c): SupportCategory => ({
        id: Number(c.id),
        name: c.name,
        message: c.message,
        isActive: c.is_active,
        sort: c.sort,
        routing: c.routing,
        rotateCount: Number(c.rotate_count),
        agentIds: (c.agent_ids ?? []).map(Number),
      }),
    ),
    agents: agents.map(toAgent),
  };
}

/** الفئات الفعّالة لقائمة «المساعدة» (مرة لكل طلب). */
export const activeSupportCategories = cache(async () => {
  try {
    return await baseSql<{ id: string; name: string }[]>`select id, name from platform.support_categories where is_active order by sort, id`;
  } catch {
    return []; // قبل إنشاء الجداول: يبقى رقم الدعم العام
  }
});

/** موظف الفئة الآن حسب طريقة التوزيع؛ «بالتناوب» يتقدم الدور مع كل طلب. null = رقم الدعم العام. */
export async function agentFor(categoryId: number, now = new Date()) {
  const { categories, agents } = await listSupport();
  const cat = categories.find((c) => c.id === categoryId && c.isActive);
  if (!cat) return null;
  const pool = agents.filter((a) => cat.agentIds.includes(a.id));
  if (cat.routing === "rotate") {
    const [r] = await baseSql<{ n: string }[]>`update platform.support_categories set rotate_count = rotate_count + 1 where id = ${cat.id} returning rotate_count - 1 as n`;
    return { category: cat, agent: chooseAgent(pool, "rotate", Number(r.n), now), pool };
  }
  return { category: cat, agent: chooseAgent(pool, cat.routing, 0, now), pool };
}

const clean = (v: FormDataEntryValue | null) => String(v ?? "").trim();
const time = (v: string) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null);

export async function saveCategory(fd: FormData) {
  const id = Number(fd.get("id")) || null;
  const name = clean(fd.get("name")).slice(0, 80);
  if (!name) throw new Error("اكتب اسم الفئة");
  const message = clean(fd.get("message")).slice(0, 300);
  const routing = (["first", "rotate", "choose"].includes(clean(fd.get("routing"))) ? clean(fd.get("routing")) : "first") as SupportRouting;
  const isActive = fd.get("isActive") === "1" || fd.get("isActive") === "on";
  const sort = Number(fd.get("sort")) || 0;
  const agentIds = fd.getAll("agentIds").map(Number).filter(Boolean);
  const [dup] = await baseSql`select id from platform.support_categories where lower(name) = lower(${name}) and id <> ${id ?? 0}`;
  if (dup) throw new Error(`يوجد فئة بالاسم «${name}»`);
  await baseSql.begin(async (tx) => {
    const [row] = id
      ? await tx<{ id: string }[]>`update platform.support_categories set name = ${name}, message = ${message}, routing = ${routing}, is_active = ${isActive}, sort = ${sort} where id = ${id} returning id`
      : await tx<{ id: string }[]>`insert into platform.support_categories (name, message, routing, is_active, sort) values (${name}, ${message}, ${routing}, ${isActive}, ${sort}) returning id`;
    if (!row) throw new Error("الفئة غير موجودة");
    await tx`delete from platform.support_category_agents where category_id = ${row.id}`;
    for (const a of agentIds) await tx`insert into platform.support_category_agents (category_id, agent_id) select ${row.id}, id from platform.support_agents where id = ${a}`;
  });
  return name;
}

export async function saveAgent(fd: FormData) {
  const id = Number(fd.get("id")) || null;
  const name = clean(fd.get("name")).slice(0, 80);
  if (!name) throw new Error("اكتب اسم الموظف");
  const p = normalizePhone(clean(fd.get("phone")));
  if ("error" in p) throw new Error(p.error);
  const isActive = fd.get("isActive") === "1" || fd.get("isActive") === "on";
  const days = fd.getAll("workDays").map(Number).filter((d) => d >= 0 && d <= 6);
  const workDays = days.length && days.length < 7 ? [...new Set(days)].sort().join(",") : null;
  const from = time(clean(fd.get("fromTime")));
  const to = time(clean(fd.get("toTime")));
  if ((from && !to) || (!from && to)) throw new Error("اكتب بداية ساعات العمل ونهايتها معاً، أو اتركهما فارغتين");
  const [dup] = await baseSql<{ name: string }[]>`select name from platform.support_agents where phone = ${p.phone} and id <> ${id ?? 0}`;
  if (dup) throw new Error(`الرقم ${p.phone} مسجل للموظف «${dup.name}»`);
  if (id) {
    const [row] = await baseSql`update platform.support_agents set name = ${name}, phone = ${p.phone}, is_active = ${isActive}, work_days = ${workDays}, from_time = ${from}, to_time = ${to} where id = ${id} returning id`;
    if (!row) throw new Error("الموظف غير موجود");
  } else {
    await baseSql`insert into platform.support_agents (name, phone, is_active, work_days, from_time, to_time) values (${name}, ${p.phone}, ${isActive}, ${workDays}, ${from}, ${to})`;
  }
  return { name, phone: p.phone };
}

export async function deleteSupportItem(kind: "category" | "agent", id: number) {
  if (kind === "category") await baseSql`delete from platform.support_categories where id = ${id}`;
  else await baseSql`delete from platform.support_agents where id = ${id}`;
}

/** من يدير الدعم: مستخدم في شركة البداية (فريق المنصة) مدير نظام أو له «إدارة الدعم والتواصل». */
export async function canManageSupport(user: { perms: import("@/lib/permissions").PermissionSet }) {
  const { getTenant } = await import("@/lib/auth");
  const { hasSpecial } = await import("@/lib/permissions");
  return (await getTenant()).isHome && hasSpecial(user.perms, "support_manage");
}

/** الفئة وموظفها ونص رسالتها الجاهز (اسم الشركة والمستخدم والشاشة دون الاستعلام). */
export async function supportTarget(categoryId: number, userName: string, path: string) {
  const [found, company] = await Promise.all([agentFor(categoryId), getCompany(db)]);
  const name = found?.category.name ?? "الدعم الفني";
  const text = supportText({ category: name, message: found?.category.message ?? "أحتاج مساعدة في البرنامج", company: company.nameAr, user: userName, path });
  return { found, name, text };
}

/** المسار الذي جاء منه المستخدم: من ?from أو من الصفحة السابقة. */
export function supportPath(from: string | null | undefined, referer: string | null) {
  if (from && from.startsWith("/")) return from;
  try {
    return new URL(referer ?? "").pathname;
  } catch {
    return "/";
  }
}
