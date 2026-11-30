// فحص بيانات جهة الاتصال قبل الحفظ (ملاحظة العميل التجريبي: الرقم الضريبي «123» والجوال «abc» كانا يُقبلان
// ويُطبعان على عرض السعر ثم ترفضهما الفوترة الإلكترونية). يُستخدم في كل طرق الحفظ: النافذة والشيت والإضافة
// السريعة والتعديل والاستيراد.

export const VAT_MESSAGE = "الرقم الضريبي 15 رقماً يبدأ بـ 3 وينتهي بـ 3 (مثل 300000000000003)";

/** يرجع القيم موحدة (بلا مسافات) أو يرفض برسالة واضحة. الرقم الضريبي السعودي فقط يُفحص بصيغته. */
export function checkPartyFields(p: { vatNumber?: string | null; mobile?: string | null; email?: string | null; country?: string | null }) {
  const vatNumber = p.vatNumber?.replace(/[\s-]/g, "") || null;
  const country = (p.country || "SA").toUpperCase();
  if (vatNumber) {
    if (country === "SA" && !/^3\d{13}3$/.test(vatNumber)) throw new Error(VAT_MESSAGE);
    if (country !== "SA" && !/^[A-Za-z0-9]{5,20}$/.test(vatNumber)) throw new Error("الرقم الضريبي أرقام وأحرف إنجليزية فقط");
  }
  const mobile = p.mobile?.replace(/[\s\-()]/g, "") || null;
  if (mobile && !/^\+?\d{7,15}$/.test(mobile)) throw new Error("الجوال أرقام فقط (من 7 إلى 15 رقماً، ويمكن أن يبدأ بـ +)");
  const email = p.email?.trim() || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("البريد الإلكتروني غير صحيح");
  return { vatNumber, mobile, email };
}
