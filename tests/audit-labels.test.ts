// سجل التدقيق يقرؤه صاحب العمل: لا اسم خانة إنجليزي (ملاحظة المختبر 5، 2026-12-04).
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { getTableColumns, getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import * as s from "@/db/schema";
import { auditFieldLabel } from "@/lib/records";
import { TABLES } from "@/lib/export";
import { AUDIT_EXTRA_TABLES } from "@/data/audit-tables";

describe("أسماء خانات سجل التدقيق بالعربي", () => {
  it("كل خانة في كل جدول لها اسم عربي", () => {
    const latin = new Set<string>();
    for (const t of Object.values(s)) {
      if (!is(t as PgTable, PgTable)) continue;
      for (const c of Object.values(getTableColumns(t as PgTable))) if (/[a-z]/i.test(auditFieldLabel(c.name))) latin.add(c.name);
    }
    expect([...latin]).toEqual([]);
  });
  it("كل جدول له اسم عربي في السجل", () => {
    const names = new Map([...TABLES, ...AUDIT_EXTRA_TABLES]);
    const missing = Object.values(s).filter((t) => is(t as PgTable, PgTable)).map((t) => getTableName(t as PgTable)).filter((n) => n !== "audit_log" && !names.has(n));
    expect(missing).toEqual([]);
  });
});
