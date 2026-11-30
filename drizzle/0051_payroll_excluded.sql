-- مسير الرواتب: الموظف المحذوف من مسودة المسير لا يعود إليه عند «تحديث المسير» حتى يُرجَع.
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "excluded_employee_ids" integer[] DEFAULT '{}'::integer[] NOT NULL;
