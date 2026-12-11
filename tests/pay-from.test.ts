import { describe, expect, it } from "vitest";
import { isPayFromCode, NOT_PAY_FROM } from "@/data/pay-from";
import { CHART_OF_ACCOUNTS } from "@/data/chart-of-accounts";

// «يُصرف منه / يُقبض في»: الصناديق والبنوك والعهد وباقي الأصول والالتزامات، لا الضريبة والمخصصات والذمم (البند 1، 2026-12-11)
describe("حسابات الدفع والقبض", () => {
  it("تقبل الصندوق والبنك والعهدة والدائنين، وترفض الضريبة والمخصصات وذمم العملاء", () => {
    for (const ok of ["110101", "110201", "110503", "2101", "2114", "2201", "1111", "2106"]) expect([ok, isPayFromCode(ok)]).toEqual([ok, true]);
    for (const no of ["1103", "110301", "1104", "1108", "1112", "1114", "120201", "1204", "1207", "2109", "2110", "2111", "2115", "2116", "2203", "4101", "5101", "3101"]) expect([no, isPayFromCode(no)]).toEqual([no, false]);
  });
  it("كل حساب في القائمة المستبعدة موجود في الشجرة الافتراضية", () => {
    const codes = new Set(CHART_OF_ACCOUNTS.map((a) => a.code));
    for (const p of NOT_PAY_FROM) expect([p, codes.has(p)]).toEqual([p, true]);
  });
});
