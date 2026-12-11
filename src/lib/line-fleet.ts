import { sql } from "drizzle-orm";

/**
 * المركبة والسائق لسطر القيد في التقارير (طلب أحمد 2026-12-11: «المركبة والسائق» بدل «مركز التكلفة»).
 * يحتاج الاستعلام: l = journal_lines، e = journal_entries، v = المركبة من مركز التكلفة، w = الشحنة المرتبطة.
 * السائق بنفس نسبة تقرير الربحية: سائق السطر ثم سائق الشحنة ثم المسند للمركبة في تاريخ القيد.
 */
export const LINE_DRIVER_ID = sql`coalesce(l.driver_id, w.driver_id,
  (select va.driver_id from vehicle_assignments va
    where va.vehicle_id = v.id and va.from_date <= e.entry_date and (va.to_date is null or va.to_date >= e.entry_date)
    order by va.from_date desc limit 1))`;

export const FLEET_JOINS = sql`left join vehicles v on v.cost_center_id = l.cost_center_id
  left join waybills w on w.id = l.waybill_id`;

export const FLEET_COLS = sql`v.plate as plate,
  (select em.name_ar from drivers dr join employees em on em.id = dr.employee_id where dr.id = ${LINE_DRIVER_ID}) as driver`;
