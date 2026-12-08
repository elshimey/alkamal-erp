import { describe, expect, it } from "vitest";
import { chooseAgent, isAgentAvailable, normalizePhone, supportText, waFor, type SupportAgent } from "@/data/support";

const agent = (id: number, over: Partial<SupportAgent> = {}): SupportAgent => ({ id, name: `م${id}`, phone: `+96650000000${id}`, isActive: true, workDays: null, fromTime: null, toTime: null, ...over });
// الأحد 2026-12-06 الساعة 10:00 بتوقيت الرياض = 07:00 UTC
const sunday10 = new Date("2026-12-06T07:00:00Z");

describe("رقم الواتساب بصيغة دولية", () => {
  it("يقبل المسافات والشرطات والأرقام العربية و00", () => {
    expect(normalizePhone("+966 53 544 3598")).toEqual({ phone: "+966535443598" });
    expect(normalizePhone("00201025773707")).toEqual({ phone: "+201025773707" });
    expect(normalizePhone("+٢٠١٠٠١٨٦٢٩٧٠")).toEqual({ phone: "+201001862970" });
  });
  it("يشرح ما ينقص", () => {
    expect(normalizePhone("0535443598")).toMatchObject({ error: expect.stringContaining("+966535443598 للسعودية") });
    expect(normalizePhone("01025773707")).toMatchObject({ error: expect.stringContaining("+201025773707 لمصر") });
    expect(normalizePhone("966535443598")).toMatchObject({ error: expect.stringContaining("+966535443598") });
    expect(normalizePhone("+0535")).toMatchObject({ error: expect.stringContaining("رمز الدولة") });
    expect(normalizePhone("+96653")).toMatchObject({ error: expect.stringContaining("ناقص") });
    expect(normalizePhone("abc")).toMatchObject({ error: expect.stringContaining("أرقام فقط") });
    expect(normalizePhone("")).toMatchObject({ error: expect.any(String) });
  });
});

describe("توجيه المحادثة لموظف", () => {
  it("المتاح في أيامه وساعته أولاً، والموقوف لا يُختار أبداً", () => {
    const off = agent(1, { isActive: false });
    const notToday = agent(2, { workDays: "1,2,3" });
    const ok = agent(3, { workDays: "0", fromTime: "09:00", toTime: "17:00" });
    expect(isAgentAvailable(notToday, sunday10)).toBe(false);
    expect(isAgentAvailable(ok, sunday10)).toBe(true);
    expect(chooseAgent([off, notToday, ok], "first", 0, sunday10)?.id).toBe(3);
  });
  it("الدوام الليلي الذي يعبر منتصف الليل", () => {
    expect(isAgentAvailable(agent(1, { fromTime: "22:00", toTime: "06:00" }), new Date("2026-12-06T23:30:00Z"))).toBe(true); // 02:30 الرياض
    expect(isAgentAvailable(agent(1, { fromTime: "22:00", toTime: "06:00" }), sunday10)).toBe(false);
  });
  it("بالتناوب بين المتاحين، ولا أحد متاح = أول نشط، ولا نشط = لا أحد (الرقم الاحتياطي)", () => {
    const a = [agent(1), agent(2), agent(3)];
    expect([0, 1, 2, 3].map((t) => chooseAgent(a, "rotate", t, sunday10)?.id)).toEqual([1, 2, 3, 1]);
    const closed = [agent(1, { fromTime: "20:00", toTime: "21:00" }), agent(2, { fromTime: "20:00", toTime: "21:00" })];
    expect(chooseAgent(closed, "first", 0, sunday10)?.id).toBe(1);
    expect(chooseAgent([agent(1, { isActive: false })], "rotate", 5, sunday10)).toBeNull();
  });
});

describe("نص الرسالة", () => {
  it("الشاشة دون رابط الاستعلام، والرابط wa.me بالأرقام فقط", () => {
    const t = supportText({ category: "الإبلاغ عن مشكلة", message: "", company: "شركة س", user: "علي", path: "/invoices?id=5&token=x" });
    expect(t).toContain("الشاشة: /invoices");
    expect(t).not.toContain("token");
    expect(waFor("+966535443598", t)).toMatch(/^https:\/\/wa\.me\/966535443598\?text=/);
  });
});
