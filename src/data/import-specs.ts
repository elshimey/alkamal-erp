// قوالب الاستيراد من Excel على طريقة وافق: لكل بند أعمدته وشروط كل عمود وأمثلة.
// الملف نفسه يُستخدم لبناء القالب المنزّل، ولمطابقة أعمدة الملف المرفوع، ولعرض المعالج.

import type { Entity } from "@/lib/permissions";

export interface ImportField {
  key: string;
  label: string;
  en: string;
  required?: boolean;
  // المطلوب يُعفى منه الصف الذي فيه قيمة في هذا العمود (بند الفاتورة مع رقم الشحنة)
  requiredUnless?: string;
  // شرط القيمة كما يظهر في صف «قواعد التحقق» بالقالب
  rule?: string;
  // أسماء أخرى للعمود تُطابق تلقائياً (من وافق أو أنظمة أخرى)
  aliases?: string[];
  width?: number;
}

export interface ImportSpec {
  entity: string;
  title: string;
  // اسم السجل للرسائل: «فاتورة»، «مركبة»
  noun: string;
  permission: Entity;
  backHref: string;
  intro: string;
  fields: ImportField[];
  // الصفوف المتتالية بنفس القيمة في هذا العمود سجل واحد بعدة سطور (الفاتورة وبنودها)
  groupBy?: string;
  samples: Record<string, string>[];
}

const MUST_MATCH = "يجب أن يطابق تماماً الموجود في النظام (انظر ورقة «القوائم»)";

/** مصاريف على العميل: ثلاثة في الصف (قرار أحمد 2026-11-18)، تُقيد على 1114 وتُفوتر مع المستند. */
export const CHARGE_SLOTS = [1, 2, 3] as const;
const chargeFields = (where: string): ImportField[] =>
  CHARGE_SLOTS.flatMap((n) => [
    { key: `charge${n}`, label: `مصروف على العميل ${n}`, en: `Customer charge ${n}`, rule: n === 1 ? `اختياري: نوع المصروف كما في القائمة (جمارك، تخليص، أرضيات…)، يُضاف ل${where} ويُفوتر للعميل` : undefined, aliases: n === 1 ? ["مصروف على العميل", "مصاريف على العميل"] : undefined, width: 16 },
    { key: `charge${n}Amount`, label: `مبلغ المصروف ${n}`, en: `Charge amount ${n}`, rule: n === 1 ? `بعملة ${where}` : undefined, width: 11 },
    { key: `charge${n}Payer`, label: `دافع المصروف ${n}`, en: `Paid by ${n}`, rule: n === 1 ? "الشركة أو المخلص؛ فارغ = حسب الخانة التالية. ما دفعه السائق يُحمَّل من إيصاله في التطبيق" : undefined, width: 11 },
    { key: `charge${n}From`, label: `حساب أو مخلص المصروف ${n}`, en: `Paid from ${n}`, rule: n === 1 ? "مع الشركة: رقم أو اسم الحساب (صندوق، بنك، عهدة…)؛ مع المخلص: اسمه في جهات الاتصال" : undefined, width: 20 },
  ]);

export const IMPORT_SPECS: Record<string, ImportSpec> = {
  "sales-invoices": {
    entity: "sales-invoices",
    title: "استيراد فواتير البيع",
    noun: "فاتورة",
    permission: "sales_invoices",
    backHref: "/invoices",
    intro: "كل صف بند واحد. الفاتورة ذات عدة بنود تُكرر صفوفها بنفس رقم الفاتورة. الصف الذي فيه «رقم الشحنة» يُدخل شحنة معتمدة بسعرها ومصاريفها دون وصف أو سعر. بيانات الرحلة تُكتب في أول صف للفاتورة المباشرة التي ينفذها سائق من الأسطول. تُستورد الفواتير مسودات لتراجعها ثم تصدرها.",
    groupBy: "reference",
    fields: [
      { key: "customer", label: "اسم العميل", en: "Customer name", required: true, rule: MUST_MATCH, aliases: ["العميل", "customer"], width: 26 },
      { key: "reference", label: "رقم الفاتورة", en: "Invoice number", required: true, rule: "يجمع بنود الفاتورة الواحدة، ولا يُستورد الرقم مرتين", aliases: ["رقم المرجع", "invoice no"], width: 16 },
      { key: "currency", label: "العملة", en: "Currency", required: true, rule: "رمز العملة: SAR أو KWD أو USD", width: 10 },
      { key: "invoiceDate", label: "التاريخ", en: "Date", required: true, rule: "yyyy-mm-dd أو dd/mm/yyyy", aliases: ["تاريخ الفاتورة", "invoice date"], width: 13 },
      { key: "dueDate", label: "تاريخ الاستحقاق", en: "Due date", rule: "فارغ = بعد 30 يوماً من التاريخ", aliases: ["تاريخ الإستحقاق"], width: 13 },
      { key: "taxInclusive", label: "الأسعار شاملة أو خالية من الضريبة", en: "Price is inc. or exc. tax", rule: "شامل الضريبة أو خالٍ من الضريبة (inc. tax / exc. tax)، فارغ = خالٍ", width: 16 },
      { key: "notes", label: "ملاحظات", en: "Notes", width: 24 },
      { key: "waybill", label: "رقم الشحنة", en: "Shipment number", rule: "اختياري: رقم شحنة معتمدة غير مفوترة لنفس العميل؛ تدخل بسعرها ومصاريفها، وتُترك خانات البند فارغة", aliases: ["الشحنة", "shipment no", "waybill"], width: 14 },
      { key: "description", label: "وصف البند", en: "Item description", required: true, requiredUnless: "waybill", rule: "مطلوب إلا مع رقم الشحنة", aliases: ["وصف المنتج", "الوصف"], width: 30 },
      { key: "quantity", label: "الكمية", en: "Item qty", required: true, requiredUnless: "waybill", rule: "رقم أكبر من صفر", aliases: ["كمية المنتج"], width: 9 },
      { key: "unitPrice", label: "السعر", en: "Item Price", required: true, requiredUnless: "waybill", rule: "سعر الوحدة بعملة الفاتورة", aliases: ["سعر المنتج"], width: 12 },
      { key: "account", label: "حساب البند", en: "Item Account", required: true, requiredUnless: "waybill", rule: "رقم أو اسم حساب إيراد في شجرة الحسابات", aliases: ["حساب المنتج", "الحساب"], width: 24 },
      { key: "taxCode", label: "معدل الضريبة", en: "Item tax rate name", rule: "اسم نوع الضريبة كما في وافق (انظر «القوائم»)، أو 15% أو صفر أو معفى؛ فارغ = 15%", aliases: ["إسم معدل الضريبة للمنتج", "اسم معدل الضريبة للمنتج", "الضريبة"], width: 14 },
      { key: "costCenter", label: "مركز التكلفة أو المركبة", en: "Item Cost Center", rule: "رقم لوحة المركبة أو رمز/اسم مركز التكلفة", aliases: ["مركز تكلفة المنتج", "مركز التكلفة", "المركبة"], width: 18 },
      { key: "discount", label: "الخصم %", en: "Item discount (%)", rule: "نسبة من 0 إلى 100", aliases: ["الخصم على المنتج"], width: 9 },
      { key: "tripVehicle", label: "مركبة الرحلة", en: "Trip vehicle", rule: "اختياري للفاتورة المباشرة: لوحة المركبة فتُنشأ رحلة للسائق (لا مع رقم الشحنة)", width: 12 },
      { key: "tripDriver", label: "سائق الرحلة", en: "Trip driver", rule: "فارغ = المسند للمركبة", width: 16 },
      { key: "tripFrom", label: "مدينة تحميل الرحلة", en: "Trip from", rule: "مطلوبة مع مركبة الرحلة، كما في المسارات", width: 14 },
      { key: "tripTo", label: "مدينة تسليم الرحلة", en: "Trip to", rule: "مطلوبة مع مركبة الرحلة", width: 14 },
      { key: "tripShipper", label: "مرسل الرحلة", en: "Trip shipper", rule: "مطلوب مع مركبة الرحلة", width: 16 },
      { key: "tripConsignee", label: "مستلم الرحلة", en: "Trip consignee", rule: "مطلوب مع مركبة الرحلة", width: 16 },
      { key: "tripCustody", label: "عهدة الرحلة", en: "Trip custody", rule: "تُصرف للسائق عند الإرسال", width: 10 },
      ...chargeFields("الفاتورة"),
    ],
    samples: [
      { customer: "شركة مثال للتجارة", reference: "INV-001", currency: "SAR", invoiceDate: "2026-10-01", dueDate: "2026-10-31", taxInclusive: "خالٍ من الضريبة", description: "نقل حاوية الرياض ← الدمام", quantity: "2", unitPrice: "1500", account: "4101", taxCode: "ضريبة القيمة المضافة على الإيرادات", costCenter: "", discount: "" },
      { customer: "شركة مثال للتجارة", reference: "INV-002", currency: "SAR", invoiceDate: "2026-10-05", dueDate: "", taxInclusive: "شامل الضريبة", description: "نقل دولي إلى الكويت", quantity: "1", unitPrice: "5750", account: "إيراد النقل الدولي", taxCode: "توريدات داخل المملكة خاضعة للضريبة بنسبة صفر", costCenter: "", discount: "" },
      { customer: "شركة مثال للتجارة", reference: "INV-002", currency: "SAR", invoiceDate: "2026-10-05", dueDate: "", taxInclusive: "شامل الضريبة", description: "رسوم تخليص", quantity: "1", unitPrice: "300", account: "4103", taxCode: "ضريبة القيمة المضافة على الإيرادات", costCenter: "", discount: "5" },
    ],
  },

  quotations: {
    entity: "quotations",
    title: "استيراد عروض الأسعار",
    noun: "عرض",
    permission: "sales_invoices",
    backHref: "/quotations",
    intro: "كل صف بند واحد. العرض ذو عدة بنود تُكرر صفوفه بنفس رقم العرض. نوع الشحن يحدد الضريبة: دولي صفري وداخلي 15%. تُستورد العروض مسودات.",
    groupBy: "reference",
    fields: [
      { key: "customer", label: "اسم العميل", en: "Customer name", required: true, rule: MUST_MATCH, aliases: ["العميل", "customer"], width: 26 },
      { key: "reference", label: "رقم العرض", en: "Quotation number", required: true, rule: "يجمع بنود العرض الواحد، ويُحفظ مرجعاً للعرض، ولا يُستورد الرقم مرتين", aliases: ["رقم المرجع", "المرجع", "quote no", "quotation no"], width: 16 },
      { key: "date", label: "التاريخ", en: "Date", required: true, rule: "yyyy-mm-dd أو dd/mm/yyyy", aliases: ["تاريخ العرض", "quote date"], width: 13 },
      { key: "validUntil", label: "صالح حتى", en: "Valid until", rule: "فارغ = بعد 15 يوماً من التاريخ", aliases: ["تاريخ الانتهاء", "expiry date", "تاريخ الإنتهاء"], width: 13 },
      { key: "shippingType", label: "نوع الشحن", en: "Shipping type", rule: "دولي (ضريبة صفرية) أو داخلي (15%)، فارغ = دولي", aliases: ["النوع"], width: 12 },
      { key: "currency", label: "العملة", en: "Currency", rule: "رمز العملة: SAR أو KWD أو USD، فارغ = SAR", width: 10 },
      { key: "notes", label: "ملاحظات", en: "Notes", width: 24 },
      { key: "terms", label: "الشروط", en: "Terms", width: 24 },
      { key: "description", label: "وصف البند", en: "Item description", required: true, aliases: ["وصف المنتج", "الوصف", "البند"], width: 30 },
      { key: "quantity", label: "الكمية", en: "Item qty", required: true, rule: "رقم أكبر من صفر", aliases: ["كمية المنتج"], width: 9 },
      { key: "unitPrice", label: "السعر", en: "Item Price", required: true, rule: "سعر الوحدة قبل الضريبة", aliases: ["سعر المنتج"], width: 12 },
      { key: "taxCode", label: "معدل الضريبة", en: "Item tax rate", rule: "اسم نوع الضريبة كما في وافق أو 15% أو صفر؛ فارغ = حسب نوع الشحن", aliases: ["الضريبة", "اسم معدل الضريبة للمنتج"], width: 14 },
    ],
    samples: [
      { customer: "شركة مثال للتجارة", reference: "Q-001", date: "2026-10-01", validUntil: "2026-10-15", shippingType: "دولي", currency: "SAR", notes: "", terms: "", description: "نقل الدمام ← الكويت شاحنة سطحة", quantity: "2", unitPrice: "4500", taxCode: "" },
      { customer: "شركة مثال للتجارة", reference: "Q-002", date: "2026-10-05", validUntil: "", shippingType: "داخلي", currency: "SAR", notes: "", terms: "", description: "نقل الرياض ← جدة", quantity: "1", unitPrice: "2200", taxCode: "" },
      { customer: "شركة مثال للتجارة", reference: "Q-002", date: "2026-10-05", validUntil: "", shippingType: "داخلي", currency: "SAR", notes: "", terms: "", description: "تحميل وتنزيل", quantity: "1", unitPrice: "300", taxCode: "ضريبة القيمة المضافة على الإيرادات" },
    ],
  },

  waybills: {
    entity: "waybills",
    title: "استيراد الشحنات",
    noun: "شحنة",
    permission: "waybills",
    backHref: "/waybills",
    intro: "كل صف شحنة واحدة. المسار يُعرف بمدينة التحميل ومدينة التسليم، والسعر الفارغ يُحسب من عقد العميل الساري، والسائق الفارغ هو المسند للمركبة. تُستورد الشحنات مسودات.",
    fields: [
      { key: "date", label: "التاريخ", en: "Date", required: true, rule: "yyyy-mm-dd أو dd/mm/yyyy", aliases: ["تاريخ الشحنة", "تاريخ الرحلة"], width: 13 },
      { key: "customer", label: "العميل", en: "Customer", required: true, rule: MUST_MATCH, aliases: ["اسم العميل"], width: 24 },
      { key: "from", label: "من", en: "From", required: true, rule: "مدينة التحميل كما في المسارات", aliases: ["مدينة التحميل", "من مدينة"], width: 14 },
      { key: "to", label: "إلى", en: "To", required: true, rule: "مدينة أو دولة التسليم كما في المسارات", aliases: ["مدينة التسليم", "إلى مدينة", "الوجهة"], width: 14 },
      { key: "vehicle", label: "المركبة", en: "Plate", rule: "لوحة مركبة من الأسطول، أو اترك فارغاً واكتب الناقل", aliases: ["اللوحة", "رقم اللوحة"], width: 12 },
      { key: "trailer", label: "المقطورة", en: "Trailer", rule: "لوحة المقطورة (السطحة) إن وُجدت", aliases: ["السطحة", "لوحة المقطورة"], width: 12 },
      { key: "driver", label: "السائق", en: "Driver", rule: "فارغ = المسند للمركبة في التاريخ", width: 16 },
      { key: "commission", label: "عمولة السائق", en: "Driver commission", rule: "فارغ = من المسار", aliases: ["العمولة"], width: 11 },
      { key: "tripCustody", label: "عهدة الرحلة", en: "Trip custody", rule: "تُصرف للسائق عند الإرسال", aliases: ["العهدة"], width: 10 },
      { key: "carrier", label: "الناقل الخارجي", en: "Carrier", rule: "بدل المركبة عند النقل بناقل خارجي", aliases: ["الناقل"], width: 18 },
      { key: "carrierCost", label: "تكلفة الناقل", en: "Carrier cost", rule: "إلزامية مع الناقل الخارجي", width: 12 },
      { key: "carrierPlate", label: "لوحة الناقل", en: "Carrier plate", width: 12 },
      { key: "carrierDriver", label: "سائق الناقل", en: "Carrier driver", width: 16 },
      { key: "shipper", label: "المرسل", en: "Shipper", required: true, aliases: ["الشاحن"], width: 18 },
      { key: "consignee", label: "المستلم", en: "Consignee", required: true, aliases: ["المرسل إليه"], width: 18 },
      { key: "deliveryAddress", label: "عنوان التسليم", en: "Delivery address", width: 22 },
      { key: "amount", label: "المبلغ", en: "Amount", rule: "السعر الأساسي قبل الضريبة؛ فارغ = من العقد", width: 12 },
      { key: "comp1", label: "مكون السعر 1", en: "Price item 1", rule: "اختياري: وزن زائد، كيلومترات زائدة، انتظار، خصم… أو ما أضفته", aliases: ["مكون السعر"], width: 16 },
      { key: "comp1Qty", label: "كمية المكون 1", en: "Qty 1", rule: "فارغ = 1", width: 10 },
      { key: "comp1Price", label: "سعر المكون 1", en: "Price 1", rule: "سعر الوحدة", width: 10 },
      { key: "comp2", label: "مكون السعر 2", en: "Price item 2", width: 16 },
      { key: "comp2Qty", label: "كمية المكون 2", en: "Qty 2", width: 10 },
      { key: "comp2Price", label: "سعر المكون 2", en: "Price 2", width: 10 },
      { key: "comp3", label: "مكون السعر 3", en: "Price item 3", width: 16 },
      { key: "comp3Qty", label: "كمية المكون 3", en: "Qty 3", width: 10 },
      { key: "comp3Price", label: "سعر المكون 3", en: "Price 3", width: 10 },
      { key: "taxCode", label: "نوع الضريبة", en: "Tax", rule: "فارغ = حسب المسار؛ أو الاسم كما في وافق", aliases: ["الضريبة", "معدل الضريبة"], width: 22 },
      { key: "weight", label: "الوزن (طن)", en: "Weight", width: 10 },
      { key: "container", label: "رقم الحاوية", en: "Container", width: 14 },
      { key: "deliveryNote", label: "رقم مذكرة التسليم", en: "Delivery note", aliases: ["مذكرة التسليم"], width: 14 },
      { key: "customs", label: "رقم البيان الجمركي", en: "Customs declaration", aliases: ["البيان الجمركي"], width: 14 },
      ...chargeFields("الشحنة"),
      { key: "notes", label: "ملاحظات", en: "Notes", width: 22 },
    ],
    samples: [
      { date: "2026-10-01", customer: "شركة مثال للتجارة", from: "الدمام", to: "الكويت", vehicle: "أ ب ج 1234", driver: "", carrier: "", carrierCost: "", shipper: "مصنع المثال", consignee: "مستودع الكويت", amount: "", weight: "24", container: "MSCU1234567", charge1: "رسوم جمركية", charge1Amount: "350", charge1Payer: "الشركة", charge1From: "110101", notes: "" },
    ],
  },

  vehicles: {
    entity: "vehicles",
    title: "استيراد المركبات",
    noun: "مركبة",
    permission: "vehicles",
    backHref: "/vehicles",
    intro: "كل صف مركبة. لكل مركبة يُنشأ مركز تكلفتها تلقائياً، ويجب ربطها بحساب الأصل في شجرة الحسابات.",
    fields: [
      { key: "plate", label: "اللوحة", en: "Plate", required: true, rule: "لا تتكرر (تُكتشف المسجلة مسبقاً والمكررة في الملف)", aliases: ["رقم اللوحة"], width: 14 },
      { key: "chassis", label: "رقم الشاسيه", en: "Chassis", rule: "اختياري، ولا يتكرر", aliases: ["الشاسيه", "vin"], width: 20 },
      { key: "assetAccount", label: "حساب الأصل", en: "Asset account", required: true, rule: "رقم أو اسم حساب الأصل، مثل 120101 الشاحنات (الرؤوس)", aliases: ["الحساب", "account"], width: 24 },
      { key: "vehicleType", label: "فئة المركبة (للتسعير)", en: "Type", rule: MUST_MATCH, aliases: ["النوع", "نوع المركبة", "فئة المركبة"], width: 16 },
      { key: "make", label: "الماركة", en: "Make", width: 12 },
      { key: "model", label: "الطراز", en: "Model", width: 12 },
      { key: "year", label: "سنة الصنع", en: "Year", rule: "مثل 2022", width: 9 },
      { key: "ownership", label: "الملكية", en: "Ownership", rule: "مملوكة أو مستأجرة، فارغ = مملوكة", width: 11 },
      { key: "odometer", label: "العداد (كم)", en: "Odometer", rule: "رقم", aliases: ["العداد"], width: 11 },
    ],
    samples: [
      { plate: "أ ب ج 1234", chassis: "WDB9634031L000001", assetAccount: "120101", vehicleType: "", make: "مرسيدس", model: "أكتروس", year: "2022", ownership: "مملوكة", odometer: "120000" },
      { plate: "د هـ و 5678", chassis: "TRL0000000000002", assetAccount: "المقطورات", vehicleType: "", make: "", model: "", year: "2020", ownership: "مستأجرة", odometer: "" },
    ],
  },

  customers: {
    entity: "customers",
    title: "استيراد العملاء",
    noun: "عميل",
    permission: "parties",
    backHref: "/parties",
    intro: "كل صف عميل. الاسم لا يتكرر، ويُستخدم كما هو عند استيراد فواتير البيع.",
    fields: [
      { key: "nameAr", label: "اسم العميل", en: "Name", required: true, rule: "لا يتكرر", aliases: ["الاسم", "الاسم بالعربي", "customer name"], width: 28 },
      { key: "nameEn", label: "الاسم بالإنجليزي", en: "English name", width: 24 },
      { key: "kind", label: "النوع", en: "Type", rule: "منشأة أو فرد، فارغ = منشأة", width: 10 },
      { key: "vatNumber", label: "الرقم الضريبي", en: "VAT number", rule: "15 رقماً", aliases: ["رقم ضريبة القيمة المضافة"], width: 18 },
      { key: "crNumber", label: "السجل التجاري", en: "CR number", width: 14 },
      { key: "city", label: "المدينة", en: "City", rule: "للعنوان الوطني (مطلوب للفوترة الإلكترونية)", width: 12 },
      { key: "district", label: "الحي", en: "District", width: 12 },
      { key: "street", label: "الشارع", en: "Street", width: 16 },
      { key: "buildingNo", label: "رقم المبنى", en: "Building no.", rule: "4 أرقام", width: 10 },
      { key: "postalCode", label: "الرمز البريدي", en: "Postal code", rule: "5 أرقام", width: 10 },
      { key: "additionalNo", label: "الرقم الإضافي", en: "Additional no.", width: 10 },
      { key: "mobile", label: "الجوال", en: "Mobile", aliases: ["رقم الجوال", "phone"], width: 14 },
      { key: "email", label: "البريد الإلكتروني", en: "Email", width: 22 },
      { key: "country", label: "الدولة", en: "Country", rule: "رمز من حرفين: SA أو KW، فارغ = SA", width: 9 },
      { key: "currency", label: "العملة الافتراضية", en: "Currency", rule: "SAR أو KWD، فارغ = SAR", width: 11 },
    ],
    samples: [
      { nameAr: "شركة مثال للتجارة", nameEn: "Example Trading Co.", kind: "منشأة", vatNumber: "300000000000003", crNumber: "1010000000", city: "الرياض", district: "العليا", street: "طريق الملك فهد", buildingNo: "1234", postalCode: "12211", additionalNo: "5678", mobile: "0500000000", email: "info@example.com", country: "SA", currency: "SAR" },
    ],
  },

  receipts: {
    entity: "receipts",
    title: "استيراد سندات القبض",
    noun: "سند",
    permission: "receipts",
    backHref: "/receipts",
    intro: "كل صف سند قبض. اكتب رقم الفاتورة ليُخصص المبلغ عليها، أو اتركه فارغاً ليوزع على أقدم فواتير العميل، أو اختر «دفعة مقدمة».",
    fields: [
      { key: "customer", label: "العميل", en: "Customer", required: true, rule: MUST_MATCH, aliases: ["اسم العميل", "contact", "customer name"], width: 26 },
      { key: "receiptDate", label: "التاريخ", en: "Date", required: true, rule: "مثل 2026-10-05 أو 05/10/2026", aliases: ["تاريخ السند", "payment date"], width: 13 },
      { key: "amount", label: "المبلغ", en: "Amount", required: true, rule: "أكبر من صفر", aliases: ["المبلغ المستلم", "amount received"], width: 12 },
      { key: "cashAccount", label: "تم الدفع من خلال", en: "Paid through", required: true, rule: "رقم أو اسم الصندوق/البنك مثل 110101", aliases: ["الحساب", "الصندوق", "البنك", "paid through account", "account"], width: 22 },
      { key: "currency", label: "العملة", en: "Currency", rule: "فارغ = SAR", width: 9 },
      { key: "kind", label: "النوع", en: "Type", rule: "دفعة عن فواتير أو دفعة مقدمة، فارغ = عن فواتير", aliases: ["نوع الدفعة"], width: 16 },
      { key: "invoice", label: "رقم الفاتورة", en: "Invoice number", rule: "رقم الفاتورة في النظام أو رقمها المستورد", aliases: ["الفاتورة", "invoice", "invoice no"], width: 18 },
      { key: "method", label: "طريقة الدفع", en: "Method", rule: "نقد، تحويل، شيك، بطاقة؛ فارغ = تحويل", aliases: ["payment method"], width: 12 },
      { key: "reference", label: "المرجع", en: "Reference", aliases: ["رقم المرجع", "reference number"], width: 14 },
      { key: "notes", label: "الوصف", en: "Description", aliases: ["البيان", "ملاحظات", "notes"], width: 24 },
    ],
    samples: [
      { customer: "شركة مثال للتجارة", receiptDate: "2026-10-10", amount: "3450", cashAccount: "110201", currency: "SAR", kind: "دفعة عن فواتير", invoice: "INV-001", method: "تحويل", reference: "TRX-889", notes: "سداد فاتورة أكتوبر" },
      { customer: "شركة مثال للتجارة", receiptDate: "2026-10-12", amount: "5000", cashAccount: "110101", currency: "SAR", kind: "دفعة مقدمة", invoice: "", method: "نقد", reference: "", notes: "" },
    ],
  },

  "journal-entries": {
    entity: "journal-entries",
    title: "استيراد القيود اليومية",
    noun: "قيد",
    permission: "journal_entries",
    backHref: "/journal",
    groupBy: "reference",
    intro: "كل صف سطر قيد. السطور التي تحمل رقم القيد نفسه تكوّن قيداً واحداً يجب أن يتوازن مدينه ودائنه.",
    fields: [
      { key: "reference", label: "رقم القيد", en: "Journal number", required: true, rule: "يجمع سطور القيد الواحد، ولا يُستورد مرتين", aliases: ["الرقم المرجعي", "reference", "journal no", "رقم المرجع"], width: 14 },
      { key: "entryDate", label: "التاريخ", en: "Date", required: true, rule: "مثل 2026-10-05 أو 05/10/2026", aliases: ["تاريخ القيد", "journal date"], width: 13 },
      { key: "description", label: "وصف القيد", en: "Journal description", rule: "يكفي في السطر الأول", aliases: ["البيان", "الوصف", "description", "notes"], width: 26 },
      { key: "account", label: "الحساب", en: "Account", required: true, rule: "رقم الحساب أو اسمه كما في الشجرة", aliases: ["رمز الحساب", "اسم الحساب", "account code", "account name"], width: 22 },
      { key: "lineDescription", label: "وصف السطر", en: "Line description", aliases: ["line description", "وصف"], width: 22 },
      { key: "debit", label: "مدين", en: "Debit", rule: "مدين أو دائن في كل سطر", width: 12 },
      { key: "credit", label: "دائن", en: "Credit", width: 12 },
      { key: "costCenter", label: "مركز التكلفة", en: "Cost center", rule: "لوحة المركبة أو رمز المركز", aliases: ["المركبة", "cost center"], width: 16 },
      { key: "party", label: "الجهة", en: "Contact", rule: "اسم العميل أو المورد كما في النظام", aliases: ["جهة الاتصال", "contact", "العميل", "المورد"], width: 22 },
    ],
    samples: [
      { reference: "JV-001", entryDate: "2026-10-31", description: "استحقاق إيجار المكتب لشهر أكتوبر", account: "6105", lineDescription: "إيجار أكتوبر", debit: "5000", credit: "", costCenter: "", party: "" },
      { reference: "JV-001", entryDate: "2026-10-31", description: "", account: "110101", lineDescription: "", debit: "", credit: "5000", costCenter: "", party: "" },
    ],
  },

  violations: {
    entity: "violations",
    title: "استيراد المخالفات المرورية",
    noun: "مخالفة",
    permission: "violations",
    backHref: "/violations",
    intro: "كل صف مخالفة. السائق يُحدد تلقائياً من سجل الإسناد في تاريخ المخالفة، ورقم المخالفة يمنع تكرارها.",
    fields: [
      { key: "violationDate", label: "تاريخ المخالفة", en: "Date", required: true, rule: "مثل 2026-10-05 أو 05/10/2026", aliases: ["التاريخ"], width: 13 },
      { key: "vehicle", label: "المركبة", en: "Vehicle plate", required: true, rule: "اللوحة كما في النظام", aliases: ["اللوحة", "رقم اللوحة", "plate"], width: 14 },
      { key: "reference", label: "رقم المخالفة", en: "Violation number", rule: "لا يتكرر", aliases: ["رقم المخالفة لدى المرور", "reference"], width: 16 },
      { key: "violationType", label: "نوع المخالفة", en: "Type", required: true, aliases: ["المخالفة", "النوع", "type"], width: 20 },
      { key: "location", label: "الموقع", en: "Location", aliases: ["المكان", "location"], width: 18 },
      { key: "amount", label: "المبلغ", en: "Amount", required: true, rule: "أكبر من صفر", aliases: ["قيمة المخالفة", "amount"], width: 11 },
      { key: "chargeTo", label: "على من", en: "Charge to", required: true, rule: "السائق أو الشركة", aliases: ["يتحملها", "charge to"], width: 11 },
      { key: "notes", label: "ملاحظات", en: "Notes", width: 20 },
    ],
    samples: [
      { violationDate: "2026-10-12", vehicle: "أ ب ج 1234", reference: "TR-55120", violationType: "تجاوز السرعة", location: "طريق الرياض الدمام", amount: "300", chargeTo: "السائق", notes: "" },
    ],
  },
  products: {
    entity: "products",
    title: "استيراد الأصناف والخدمات",
    noun: "صنف",
    permission: "inventory",
    backHref: "/products",
    intro: "كل صف صنف. الرصيد الافتتاحي (اختياري) يُدخل الكمية للمستودع بتكلفة الشراء مقابل الأرباح المبقاة.",
    fields: [
      { key: "code", label: "رمز الصنف", en: "SKU", rule: "لا يتكرر؛ فارغ = يُولّد تلقائياً", aliases: ["الرمز", "sku", "code", "رقم الصنف"], width: 14 },
      { key: "nameAr", label: "اسم الصنف", en: "Name", required: true, aliases: ["الاسم", "name", "اسم المنتج"], width: 28 },
      { key: "kind", label: "النوع", en: "Type", rule: "مخزني أو خدمة، فارغ = مخزني", aliases: ["type"], width: 10 },
      { key: "category", label: "الفئة", en: "Category", aliases: ["التصنيف", "category"], width: 16 },
      { key: "unit", label: "الوحدة", en: "Unit", rule: "فارغ = حبة", aliases: ["unit"], width: 9 },
      { key: "purchasePrice", label: "سعر الشراء", en: "Purchase price", aliases: ["التكلفة", "cost", "purchase price"], width: 12 },
      { key: "salePrice", label: "سعر البيع", en: "Selling price", aliases: ["selling price", "price"], width: 12 },
      { key: "reorderLevel", label: "حد إعادة الطلب", en: "Reorder level", aliases: ["الحد الأدنى"], width: 12 },
      { key: "barcode", label: "الباركود", en: "Barcode", width: 16 },
      { key: "openingQty", label: "الرصيد الافتتاحي", en: "Opening quantity", rule: "للصنف المخزني؛ بتكلفة سعر الشراء", aliases: ["الكمية", "quantity"], width: 12 },
      { key: "warehouse", label: "المستودع", en: "Warehouse", rule: "فارغ = المستودع الرئيسي", width: 16 },
    ],
    samples: [
      { code: "OIL-15W40", nameAr: "زيت محرك 15W40 – جالون", kind: "مخزني", category: "زيوت", unit: "جالون", purchasePrice: "85", salePrice: "", reorderLevel: "10", barcode: "", openingQty: "40", warehouse: "المستودع الرئيسي" },
      { code: "", nameAr: "شغل يد ميكانيكا", kind: "خدمة", category: "خدمات الورشة", unit: "ساعة", purchasePrice: "", salePrice: "", reorderLevel: "", barcode: "", openingQty: "", warehouse: "" },
    ],
  },
  "maintenance-orders": {
    entity: "maintenance-orders",
    title: "استيراد أوامر الصيانة",
    noun: "أمر",
    permission: "maintenance",
    backHref: "/maintenance",
    intro: "كل صف بند (قطعة غيار أو شغل يد)، والصفوف بنفس «رقم الأمر» أمر واحد. تُستورد الأوامر مسودات، ثم تعتمدها من القائمة جماعياً. صرف القطع من المستودع يُضاف من شاشة الأمر.",
    groupBy: "ref",
    fields: [
      { key: "ref", label: "رقم الأمر", en: "Order reference", required: true, rule: "يجمع بنود الأمر الواحد؛ لا يُحفظ كرقم", aliases: ["رقم المرجع", "المرجع", "reference"], width: 12 },
      { key: "orderDate", label: "التاريخ", en: "Date", required: true, rule: "مثل 2026-10-05 أو 05/10/2026", aliases: ["تاريخ الأمر"], width: 13 },
      { key: "vehicle", label: "المركبة", en: "Vehicle plate", required: true, rule: "اللوحة كما في النظام", aliases: ["اللوحة", "plate"], width: 14 },
      { key: "type", label: "نوع الصيانة", en: "Type", rule: "ميكانيكا، كهرباء، استهلاكية، سمكرة ودهان، إطارات، أخرى", aliases: ["النوع"], width: 16 },
      { key: "workshop", label: "الورشة الخارجية", en: "Workshop", rule: "فارغ = ورشة داخلية؛ الاسم كما في الموردين", aliases: ["الورشة", "المورد", "supplier"], width: 20 },
      { key: "supplierInvoiceNo", label: "رقم فاتورة الورشة", en: "Workshop invoice", aliases: ["رقم الفاتورة", "invoice number"], width: 14 },
      { key: "cashAccount", label: "الصندوق (للورشة الداخلية)", en: "Cash account", rule: "رقم الحساب أو اسمه", aliases: ["الصندوق"], width: 14 },
      { key: "odometer", label: "قراءة العداد", en: "Odometer", aliases: ["العداد"], width: 11 },
      { key: "lineKind", label: "نوع البند", en: "Line type", rule: "قطعة غيار أو شغل يد؛ فارغ = قطعة غيار", aliases: ["البند"], width: 12 },
      { key: "description", label: "الوصف", en: "Description", required: true, aliases: ["وصف البند", "description"], width: 26 },
      { key: "quantity", label: "الكمية", en: "Quantity", rule: "فارغ = 1", aliases: ["qty"], width: 8 },
      { key: "unitPrice", label: "سعر الوحدة", en: "Unit price", required: true, rule: "قبل الضريبة", aliases: ["السعر", "price"], width: 11 },
      { key: "vat", label: "الضريبة", en: "VAT", rule: "15% أو بدون، أو اسم ضريبة المشتريات كما في وافق؛ فارغ = 15%", aliases: ["ضريبة"], width: 9 },
      { key: "notes", label: "ملاحظات", en: "Notes", width: 18 },
    ],
    samples: [
      { ref: "1", orderDate: "2026-10-12", vehicle: "أ ب ج 1234", type: "ميكانيكا", workshop: "ورشة الخليج", supplierInvoiceNo: "W-7781", cashAccount: "", odometer: "185400", lineKind: "قطعة غيار", description: "طقم فحمات فرامل", quantity: "2", unitPrice: "350", vat: "15%", notes: "" },
      { ref: "1", orderDate: "2026-10-12", vehicle: "أ ب ج 1234", type: "ميكانيكا", workshop: "ورشة الخليج", supplierInvoiceNo: "W-7781", cashAccount: "", odometer: "185400", lineKind: "شغل يد", description: "تركيب وضبط الفرامل", quantity: "1", unitPrice: "200", vat: "15%", notes: "" },
    ],
  },
  "breakdown-requests": {
    entity: "breakdown-requests",
    title: "استيراد بلاغات الأعطال",
    noun: "بلاغ",
    permission: "maintenance",
    backHref: "/maintenance/requests",
    intro: "كل صف بلاغ عطل. يدخل بانتظار مراجعة المشرف، ويُعتمد حسب تكلفته التقديرية.",
    fields: [
      { key: "reportDate", label: "التاريخ", en: "Date", required: true, rule: "مثل 2026-10-05 أو 05/10/2026", width: 13 },
      { key: "vehicle", label: "المركبة", en: "Vehicle plate", required: true, rule: "اللوحة كما في النظام", aliases: ["اللوحة", "plate"], width: 14 },
      { key: "description", label: "وصف العطل", en: "Description", required: true, aliases: ["العطل", "الوصف"], width: 30 },
      { key: "priority", label: "الأولوية", en: "Priority", rule: "منخفضة أو عادية أو عاجلة؛ فارغ = عادية", width: 11 },
      { key: "estimatedCost", label: "التكلفة التقديرية", en: "Estimated cost", aliases: ["التكلفة"], width: 13 },
    ],
    samples: [{ reportDate: "2026-10-12", vehicle: "أ ب ج 1234", description: "تسريب زيت من المحرك", priority: "عاجلة", estimatedCost: "1200" }],
  },
  "fixed-assets": {
    entity: "fixed-assets",
    title: "استيراد الأصول الثابتة",
    noun: "أصل",
    permission: "fixed_assets",
    backHref: "/fixed-assets",
    intro: "كل صف أصل. الإهلاك على مركز المركبة، أو على مركز التكلفة المكتوب (المقطورات، الإدارة…). للأصل القديم اكتب الإهلاك السابق حتى بداية الإهلاك هنا. «قيد الاقتناء مقابل» فارغ = بلا قيد (الشراء مقيد سابقاً أو في الأرصدة الافتتاحية). نفس الاسم وتاريخ الاقتناء لا يُستورد مرتين.",
    fields: [
      { key: "nameAr", label: "اسم الأصل", en: "Asset name", required: true, aliases: ["الاسم", "الأصل", "name"], width: 28 },
      { key: "category", label: "الفئة", en: "Asset account", required: true, rule: "رقم حساب الأصل (1201…) أو اسمه؛ " + MUST_MATCH, aliases: ["حساب الأصل", "الحساب", "account", "category"], width: 18 },
      { key: "vehicle", label: "المركبة", en: "Vehicle plate", rule: "اللوحة كما في النظام؛ الإهلاك على مركزها", aliases: ["اللوحة", "plate"], width: 14 },
      { key: "costCenter", label: "مركز التكلفة", en: "Cost center", rule: "للأصل بلا مركبة: رمز المركز أو اسمه", aliases: ["المركز", "cost center"], width: 16 },
      { key: "acquisitionDate", label: "تاريخ الاقتناء", en: "Acquisition date", required: true, rule: "مثل 2024-03-15 أو 15/03/2024", aliases: ["تاريخ الشراء", "التاريخ", "date"], width: 13 },
      { key: "depreciationStart", label: "بداية الإهلاك", en: "Depreciation start", rule: "فارغ = شهر الاقتناء", width: 13 },
      { key: "cost", label: "التكلفة", en: "Cost", required: true, aliases: ["قيمة الشراء", "cost"], width: 12 },
      { key: "salvageValue", label: "قيمة الخردة", en: "Salvage value", rule: "فارغ = صفر", aliases: ["الخردة"], width: 11 },
      { key: "lifeYears", label: "العمر الإنتاجي (سنوات)", en: "Useful life (years)", required: true, aliases: ["العمر", "العمر الانتاجي", "useful life"], width: 12 },
      { key: "openingDepreciation", label: "إهلاك سابق", en: "Accumulated depreciation", rule: "مجمع الإهلاك حتى بداية الإهلاك؛ فارغ = صفر", aliases: ["مجمع الإهلاك", "الإهلاك السابق"], width: 13 },
      { key: "offsetAccount", label: "قيد الاقتناء مقابل", en: "Offset account", rule: "اختياري: رقم الحساب (بنك، مورد، 3104…)", aliases: ["الحساب المقابل"], width: 14 },
      { key: "notes", label: "ملاحظات", en: "Notes", width: 20 },
    ],
    samples: [
      { nameAr: "شاحنة مرسيدس أكتروس 2022", category: "120101", vehicle: "أ ب ج 1234", costCenter: "", acquisitionDate: "2022-01-10", depreciationStart: "2026-01-01", cost: "420000", salvageValue: "40000", lifeYears: "10", openingDepreciation: "152000", offsetAccount: "", notes: "" },
      { nameAr: "سطحة 3 محاور", category: "120102", vehicle: "", costCenter: "المقطورات", acquisitionDate: "2023-06-01", depreciationStart: "", cost: "95000", salvageValue: "", lifeYears: "8", openingDepreciation: "", offsetAccount: "", notes: "" },
    ],
  },
  "maintenance-plans": {
    entity: "maintenance-plans",
    title: "استيراد خطط الصيانة الدورية",
    noun: "خطة",
    permission: "maintenance",
    backHref: "/maintenance/plans",
    intro: "كل صف خطة لمركبة. نفس المركبة واسم الصيانة مرة ثانية يعدّل الخطة القائمة.",
    fields: [
      { key: "vehicle", label: "المركبة", en: "Vehicle plate", required: true, rule: "اللوحة كما في النظام", aliases: ["اللوحة", "plate"], width: 14 },
      { key: "title", label: "اسم الصيانة", en: "Title", required: true, aliases: ["الصيانة"], width: 22 },
      { key: "type", label: "النوع", en: "Type", rule: "ميكانيكا، كهرباء، استهلاكية، سمكرة ودهان، إطارات، أخرى", width: 16 },
      { key: "intervalDays", label: "كل (يوم)", en: "Interval days", rule: "عدد الأيام بين كل تنفيذ؛ اكتبه أو الكيلومترات أو الاثنين", aliases: ["المدة", "الأيام"], width: 10 },
      { key: "intervalKm", label: "كل (كم)", en: "Interval km", rule: "المسافة بين كل تنفيذ بالكيلومتر", aliases: ["الكيلومترات", "المسافة"], width: 10 },
      { key: "lastDone", label: "آخر تنفيذ", en: "Last done", rule: "تاريخ؛ فارغ = مستحقة الآن", width: 13 },
      { key: "lastDoneKm", label: "عداد آخر تنفيذ", en: "Last done km", rule: "عداد المركبة عند آخر تنفيذ", width: 12 },
    ],
    samples: [{ vehicle: "أ ب ج 1234", title: "تغيير زيت وفلاتر", type: "استهلاكية", intervalDays: "45", intervalKm: "10000", lastDone: "2026-09-01", lastDoneKm: "152000" }],
  },
};

export const DELETE_ROW_MARK = "احذف الصف";
