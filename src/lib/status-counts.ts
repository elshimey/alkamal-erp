import "server-only";
import { sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import type { Db, Tx } from "@/db";

/**
 * عدد المستندات في كل حالة (استعلام واحد مجمّع)، لتبويبات الحالات بعددها في القوائم
 * (طلب أحمد 2026-12-04: شاشات الموارد البشرية مثل شاشة الموظفين). `where` يقيّدها بفلتر الصفحة (موظف مثلاً).
 */
export async function statusCounts(db: Db | Tx, table: PgTable, status: AnyPgColumn, where?: SQL): Promise<Record<string, number>> {
  const rows = await db
    .select({ k: sql<string>`${status}::text`, n: sql<number>`count(*)::int` })
    .from(table)
    .where(where)
    .groupBy(status);
  return Object.fromEntries(rows.map((r) => [r.k, Number(r.n)]));
}
