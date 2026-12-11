// بيانات الدخول والأسماء المشتركة بين تجهيز القاعدة والاختبارات (قاعدة اختبار فقط، لا أسرار حقيقية)
export const E2E = {
  company: "home",
  admin: { login: "admin", password: "e2e-admin-pass" },
  // دور مخصص بصلاحية سندات الصرف دون العهد: لا يصرف عهدة (فصل المهام)
  payOnly: { login: "pay_only", password: "e2e-payonly-pass", role: "سندات الصرف فقط" },
  driver: { name: "سائق الاختبار", login: "0555000111", password: "e2e-driver-pass" },
  beta: { code: "beta", login: "beta_admin", password: "e2e-beta-pass", secretCustomer: "عميل بيتا السري" },
  customer: "عميل الاختبار",
  linkCustomer: "عميل رابط المراجعة",
  mergeCustomer: "عميل الشحنات المدمجة",
  mergePlate: "د ر س 5678",
  deleteCustomer: "عميل حذف الشحنة",
  plate: "ا ب ج 1234",
  price: 2500,
};
