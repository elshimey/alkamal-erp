import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClaimDocument } from "@/components/claim-document";
import type { ClaimSnapshot } from "@/data/claims";
import type { CompanyProfile } from "@/lib/company";

// المطالبة القديمة (بالتواريخ) جدولها لما لم يُفوتر فقط، فتظهر أصفاراً حين كل الشحنات مفوترة (ملاحظة أحمد 2026-12-12)،
// والسطر فوق الجدول يشرح أن الفواتير الصادرة في الرصيد أسفله.
describe("المطالبة القديمة", () => {
  it("تشرح فوق الجدول أن الفواتير الصادرة في الرصيد أسفله", () => {
    const snap: ClaimSnapshot = {
      customer: { id: 1, name: "عميل", vatNumber: null, mobile: null, email: null },
      from: "2026-12-01",
      to: "2026-12-08",
      drafts: [],
      waybills: [],
      unpriced: [],
      ledger: { balance: 42780, payments: 50800 },
      totals: { drafts: 0, waybills: 0, pending: 0, due: 42780 },
    };
    const company = { nameAr: "شركة" } as unknown as CompanyProfile;
    const html = renderToStaticMarkup(createElement(ClaimDocument, { company, number: "CLM-2026-000001", date: "2026-12-08", snap }));
    expect(html).toContain('data-testid="claim-v1-note"');
    expect(html).toContain("الفواتير الصادرة غير المسددة تظهر في سطر «الرصيد المستحق من فواتير صادرة» أسفل الجدول");
    expect(html.indexOf("claim-v1-note")).toBeLessThan(html.indexOf("claim-summary"));
    expect(html).toContain("42,780.00");
  });
});
