// ملاحظات العميل التجريبي 2026-11-30: مطابقة لوحة كشف الوقود، وفحص الرقم الضريبي والجوال، وأسماء مصادر القيود.
import { describe, expect, it } from "vitest";
import { matchPlate } from "@/lib/plates";
import { checkPartyFields } from "@/lib/party-fields";
import { ENTRY_SOURCE_GROUPS, ENTRY_SOURCES, sourceLabel } from "@/data/journal";
import { isNegConfirm, NEG_CONFIRM, stripNeg } from "@/lib/neg-confirm";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

describe("مطابقة لوحة كشف بطاقات الوقود", () => {
  const vehicles = [
    { id: 1, plate: "ا ط ص 3682" },
    { id: 2, plate: "3680" },
    { id: 3, plate: "ب ج د 1234" },
    { id: 4, plate: "ر س ع 1234" },
  ];
  it("الأرقام وحدها تكفي إن كانت لمركبة واحدة", () => {
    expect(matchPlate(vehicles, "3682")).toBe(1);
    expect(matchPlate(vehicles, "3680")).toBe(2);
  });
  it("الحروف العربية أو اللاتينية بأي ترتيب ومسافات", () => {
    expect(matchPlate(vehicles, "3682 اطص")).toBe(1);
    expect(matchPlate(vehicles, "ATX 3682")).toBe(1);
    expect(matchPlate(vehicles, "٣٦٨٢")).toBe(1);
  });
  it("الأرقام المكررة لأكثر من مركبة لا تُخمَّن", () => {
    expect(matchPlate(vehicles, "1234")).toBeNull();
    expect(matchPlate(vehicles, "ب ج د 1234")).toBe(3);
    expect(matchPlate(vehicles, "9999")).toBeNull();
    expect(matchPlate(vehicles, "")).toBeNull();
  });
});

describe("فحص بيانات جهة الاتصال", () => {
  it("الرقم الضريبي السعودي 15 رقماً يبدأ وينتهي بـ 3", () => {
    expect(() => checkPartyFields({ vatNumber: "123" })).toThrow("15 رقماً");
    expect(checkPartyFields({ vatNumber: "310 1234 5670 0003" }).vatNumber).toBe("310123456700003");
    expect(checkPartyFields({ vatNumber: "KW12345", country: "KW" }).vatNumber).toBe("KW12345");
  });
  it("الجوال أرقام فقط والبريد بصيغته", () => {
    expect(() => checkPartyFields({ mobile: "abc" })).toThrow("الجوال");
    expect(checkPartyFields({ mobile: "+966 50-123 4567" }).mobile).toBe("+966501234567");
    expect(() => checkPartyFields({ email: "x@" })).toThrow("البريد");
  });
});

describe("مصدر القيد بالعربي دائماً", () => {
  it("كل نوع مصدر في الكود له اسم عربي", () => {
    const dir = "src/lib";
    const types = new Set<string>();
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".ts"))) {
      const text = readFileSync(join(dir, f), "utf8");
      for (const m of text.matchAll(/source: \{ type: "([a-z_]+)"/g)) types.add(m[1]);
    }
    const src = readFileSync("src/lib/installments.ts", "utf8").match(/const SRC = \{[^}]+\}/)?.[0] ?? "";
    for (const m of src.matchAll(/"([a-z_]+)"/g)) types.add(m[1]);
    for (const m of readFileSync("src/lib/accruals.ts", "utf8").matchAll(/"(revenue_accrual[a-z_]*)"/g)) types.add(m[1]);
    types.add("year_close");
    const missing = [...types].filter((t) => !ENTRY_SOURCES[t]);
    expect(missing).toEqual([]);
    expect(sourceLabel(null)).toBe("يدوي");
    expect(sourceLabel("something_new")).toBe("مستند آلي");
  });
  it("كل مصدر قيد في تبويب واحد فقط في القيود اليومية", () => {
    const grouped = Object.values(ENTRY_SOURCE_GROUPS).flatMap((g) => g.sources);
    expect(Object.keys(ENTRY_SOURCES).filter((k) => !grouped.includes(k))).toEqual([]);
    expect(grouped.length).toBe(new Set(grouped).size);
  });
  it("علامة التأكيد لا تظهر للمستخدم", () => {
    const msg = `${NEG_CONFIRM}الرصيد لا يكفي`;
    expect(isNegConfirm(msg)).toBe(true);
    expect(stripNeg(msg)).toBe("الرصيد لا يكفي");
  });
});
