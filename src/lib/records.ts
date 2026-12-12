import "server-only";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { PgTable } from "drizzle-orm/pg-core";
import { db, type Tx } from "@/db";
import * as s from "@/db/schema";
import { hasSpecial, type Entity, type PermissionSet, type Special } from "@/lib/permissions";
import { hashPassword, MIN_PASSWORD_LENGTH } from "@/lib/password";
import { normalizeIban } from "@/lib/banks";
import { PAYABLE_BY_ROLE } from "@/data/purchases";
import { PARTY_ROLES } from "@/data/operations";
import { deleteDriver, updateDriver } from "@/lib/fleet";
import { OWNER_KINDS } from "@/lib/documents";
import { accountOptions } from "@/lib/lookups";
import { isSystemCostAccount } from "@/data/charge-cost-accounts";
import { assertPlateFree, createVehicle } from "@/lib/fleet";
import { normalizePlate } from "@/lib/plates";
import { checkPartyFields } from "@/lib/party-fields";
import { assertPartyUnique } from "@/lib/operations";
import { checkCustomValue, customListOptions } from "@/lib/custom-lists";
import { joinCustom, splitCustom, type CustomList } from "@/data/custom-lists";
import type { QuickKind } from "@/lib/quick-add-types";

// صفحة تعديل وحذف موحّدة للبيانات الأساسية: كل كيان يُعرَّف هنا بحقوله وقواعده،
// وصفحة /records/[kind]/[id] تعرض نموذج التعديل والحذف الآمن وسجل التعديلات.

export type Opt = { value: string; label: string; group?: string; hint?: string };
export interface FieldDef {
  key: string;
  label: string;
  type?: "text" | "number" | "date" | "select" | "bool" | "textarea" | "multi" | "password";
  options?: Opt[] | (() => Promise<Opt[]>);
  /** القيمة المبدئية للصفوف الجديدة في الإضافة الجماعية */
  defaultValue?: string;
  /** قيمة الاختيار رقم (معرّف سجل) */
  numeric?: boolean;
  required?: boolean;
  ltr?: boolean;
  hint?: string;
  /** حقل لا يُحفظ في الجدول مباشرة (يعالجه save) */
  virtual?: boolean;
  /** للعرض فقط (صاحب الوثيقة مثلاً): لا يُعدَّل ولا يُحفظ، وقيمته من load/loadAll */
  readOnly?: boolean;
  /** «+ إضافة» في القائمة من هذا النوع، ونطاقها (رمز الحساب الأب مثلاً) */
  create?: QuickKind;
  scope?: string;
  /** قائمة يضيف لها المستخدم: القيمة الأساسية في الحقل، والعنصر المضاف في classKey */
  custom?: { list: CustomList; classKey: string };
  /** لا يغيّره إلا من له هذه الصلاحية الخاصة (معطّل لغيره، ولا يظهر في التعديل الجماعي) */
  special?: Special;
}

type Row = Record<string, unknown>;
export interface RecordDef {
  /** اسم الكيان بالمفرد */
  noun: string;
  perm: Entity;
  listHref: string;
  listLabel: string;
  table: PgTable & { id: never };
  fields: FieldDef[];
  heading: (row: Row) => string | Promise<string>;
  /** قيم إضافية للنموذج (الأدوار مثلاً) */
  load?: (id: number) => Promise<Row>;
  /** مثل load لكل السجلات دفعة واحدة (للتعديل الجماعي) */
  loadAll?: () => Promise<Map<number, Row>>;
  /** تحقق وتعديلات بعد الحفظ في المعاملة نفسها */
  after?: (tx: Tx, id: number, values: Row, before: Row) => Promise<void>;
  /** حذف السجل وتوابعه؛ الافتراضي حذف الصف فقط */
  remove?: (tx: Tx, id: number, row: Row) => Promise<void>;
  /** رسالة تمنع الحذف قبل محاولته */
  guardDelete?: (row: Row) => string | null;
  /** ما يفعله المستخدم بدل الحذف إن كان للسجل حركات */
  instead: string;
  /** صفحة بديلة أغنى لهذا الكيان */
  redirect?: (id: number) => Promise<string | null>;
  /** حفظ وحذف بدالة الكيان نفسها بدل التعديل المباشر للجدول (السائق: موظفه وحساباته) */
  save?: (id: number, values: Row) => Promise<void>;
  del?: (id: number) => Promise<void>;
  /** إضافة سجل جديد من شيت التعديل الجماعي (يعيد رقمه) */
  create?: (values: Row) => Promise<number>;
}

/** اسم صاحب كل وثيقة (اللوحة أو الاسم أو «الشركة») للعرض في التعديل الجماعي. */
async function documentOwnerLabels(id?: number) {
  const rows = await db
    .select({
      id: s.fleetDocuments.id,
      label: sql<string>`coalesce(
        (select v.plate from vehicles v where v.id = ${s.fleetDocuments.vehicleId}),
        (select e.name_ar from drivers d join employees e on e.id = d.employee_id where d.id = ${s.fleetDocuments.driverId}),
        (select e.name_ar from employees e where e.id = ${s.fleetDocuments.employeeId}),
        (select p.name_ar from parties p where p.id = ${s.fleetDocuments.partyId}),
        'الشركة')`,
    })
    .from(s.fleetDocuments)
    .where(id ? eq(s.fleetDocuments.id, id) : undefined);
  return new Map(rows.map((r) => [r.id, r.label]));
}

const yesNo = { type: "bool" as const };
const table = <T extends PgTable>(t: T) => t as unknown as PgTable & { id: never };

const STATUS_EMP: Opt[] = [
  { value: "active", label: "نشط" },
  { value: "on_leave", label: "إجازة" },
  { value: "terminated", label: "منتهية خدمته" },
];

/** بيانات موظف السائق (الاسم والهوية والتعيين والراتب) لسائق واحد أو للجميع. */
async function driverEmployees(id?: number) {
  const rows = await db
    .select({ id: s.drivers.id, nameAr: s.employees.nameAr, nationalId: s.employees.nationalId, hireDate: s.employees.hireDate, basicSalary: s.employees.basicSalary, birthDate: s.drivers.birthDate })
    .from(s.drivers)
    .innerJoin(s.employees, eq(s.employees.id, s.drivers.employeeId))
    .where(id ? eq(s.drivers.id, id) : undefined);
  return new Map(rows.map(({ id, ...r }) => [id, r as Row]));
}

const currencies = async () => (await db.select().from(s.currencies).orderBy(asc(s.currencies.code))).map((c) => ({ value: c.code, label: `${c.code} ${c.nameAr}` }));

async function renameAccount(tx: Tx, id: number | null | undefined, nameAr: string) {
  if (id) await tx.update(s.accounts).set({ nameAr }).where(eq(s.accounts.id, id));
}
async function deleteAccounts(tx: Tx, ids: (number | null | undefined)[]) {
  const list = ids.filter((x): x is number => !!x);
  if (list.length) await tx.delete(s.accounts).where(inArray(s.accounts.id, list));
}

export const RECORDS: Record<string, RecordDef> = {
  vehicles: {
    noun: "المركبة",
    perm: "vehicles",
    listHref: "/vehicles",
    listLabel: "المركبات",
    table: table(s.vehicles),
    heading: (r) => `المركبة ${r.plate}`,
    fields: [
      { key: "plate", label: "اللوحة", required: true },
      { key: "chassis", label: "رقم الشاسيه", ltr: true, hint: "اختياري" },
      { key: "serialNumber", label: "الرقم التسلسلي", ltr: true },
      { key: "vehicleTypeId", label: "فئة المركبة (للتسعير)", hint: "تريلا، دينا، سطحة… تُستخدم في تسعير العقود «ريال/كم حسب فئة المركبة»", type: "select", numeric: true, create: "vehicle_type", options: async () => (await db.select().from(s.vehicleTypes).orderBy(asc(s.vehicleTypes.nameAr))).map((t) => ({ value: String(t.id), label: t.nameAr })) },
      { key: "assetAccountId", label: "حساب الأصل", type: "select", numeric: true, create: "account", scope: "1201", options: () => accountOptions("1201") },
      { key: "make", label: "الماركة" },
      { key: "model", label: "الطراز" },
      { key: "year", label: "سنة الصنع", type: "number" },
      { key: "color", label: "اللون" },
      { key: "plateType", label: "نوع اللوحة", type: "select", custom: { list: "plate_type", classKey: "plateTypeClassId" }, create: "plate_type", options: () => customListOptions(db, "plate_type"), hint: "يظهر في وثيقة النقل" },
      { key: "registrationType", label: "نوع التسجيل" },
      { key: "ownership", label: "الملكية", type: "select", custom: { list: "ownership", classKey: "ownershipClassId" }, create: "ownership", options: () => customListOptions(db, "ownership") },
      { key: "ownershipDate", label: "تاريخ التملك", type: "date" },
      { key: "customsDocument", label: "البيان الجمركي" },
      { key: "odometer", label: "العداد (كم)", type: "number" },
      { key: "assetKind", label: "نوع الأصل", type: "select", required: true, defaultValue: "head", custom: { list: "asset_kind", classKey: "assetClassId" }, create: "asset_kind", options: () => customListOptions(db, "asset_kind"), hint: "المقطورة تُختار في حقل «المقطورة» بالشحنة ولها وثائقها" },
      { key: "status", label: "الحالة", type: "select", custom: { list: "vehicle_status", classKey: "statusClassId" }, create: "vehicle_status", options: () => customListOptions(db, "vehicle_status") },
    ],
    create: (v) => db.transaction((tx) => insertVehicle(tx, v)),
    after: async (tx, id, v, before) => {
      // اللوحة تُحفظ بالصيغة الموحدة «ا ب ج 1234» مهما كُتبت في النافذة أو الشيت
      const plate = normalizePlate(String(v.plate));
      if (plate !== v.plate) {
        await tx.update(s.vehicles).set({ plate }).where(eq(s.vehicles.id, id));
        v.plate = plate;
      }
      await assertPlateFree(tx, plate, id);
      for (const f of RECORDS.vehicles.fields) if (f.custom) await checkCustomValue(tx, f.custom.list, v[f.key] as string | null, v[f.custom.classKey] as number | null);
      if (v.assetKind !== before.assetKind) {
        const [doc] = await tx
          .select({ id: s.fleetDocuments.id })
          .from(s.fleetDocuments)
          .where(eq(s.fleetDocuments.vehicleId, id))
          .limit(1);
        if (doc) throw new Error("لها وثائق مسجلة بنوعها الحالي؛ احذفها أولاً ثم غيّر نوع الأصل");
      }
      if (v.plate !== before.plate) {
        await tx.update(s.costCenters).set({ code: `V-${v.plate}`, nameAr: `المركبة ${v.plate}` }).where(eq(s.costCenters.id, before.costCenterId as number));
      }
    },
    remove: async (tx, id, row) => {
      await tx.delete(s.vehicles).where(eq(s.vehicles.id, id));
      await tx.delete(s.costCenters).where(eq(s.costCenters.id, row.costCenterId as number));
    },
    instead: "غيّر حالتها إلى «مباعة» أو «متوقفة»",
  },

  parties: {
    noun: "جهة التعامل",
    perm: "parties",
    listHref: "/parties",
    listLabel: "العملاء والموردون",
    table: table(s.parties),
    heading: (r) => String(r.nameAr),
    fields: [
      { key: "nameAr", label: "الاسم", required: true },
      { key: "nameEn", label: "الاسم بالإنجليزية", ltr: true },
      { key: "kind", label: "النوع", type: "select", options: [{ value: "company", label: "منشأة" }, { value: "individual", label: "فرد" }] },
      { key: "roles", label: "الأدوار", type: "multi", virtual: true, options: Object.entries(PARTY_ROLES).map(([value, label]) => ({ value, label })) },
      { key: "vatNumber", label: "الرقم الضريبي", ltr: true },
      { key: "crNumber", label: "السجل التجاري", ltr: true },
      { key: "nationalAddress", label: "العنوان الوطني", type: "textarea" },
      { key: "buildingNo", label: "رقم المبنى (4 أرقام)", ltr: true },
      { key: "street", label: "الشارع" },
      { key: "district", label: "الحي" },
      { key: "city", label: "المدينة" },
      { key: "postalCode", label: "الرمز البريدي (5 أرقام)", ltr: true },
      { key: "additionalNo", label: "الرقم الإضافي", ltr: true },
      { key: "country", label: "الدولة (رمز من حرفين)", ltr: true, required: true },
      { key: "mobile", label: "الجوال", ltr: true },
      { key: "email", label: "البريد", ltr: true },
      { key: "defaultCurrency", label: "العملة الافتراضية", type: "select", options: currencies },
      { key: "payableCode", label: "حساب الذمة (للمورد)", hint: "فارغ = حسب الدور (المحطة 2103، الورشة 2104…). اختر 2101 لمورد مسجل محطة وقود حتى لا تختلط فواتيره بالديزل", type: "select", options: [...PAYABLE_BY_ROLE.map((r) => ({ value: r.code, label: `${r.code} ذمم ${r.label}` }))] },
      { key: "allowManualPrice", label: "يُسمح بالسعر اليدوي دون عقد", hint: "للعميل الذي يُسعَّر يدوياً كل مرة: لا تُمنع شحنته بـ«لا يوجد عقد ساري». يغيّرها من له صلاحية «تجاوز الضوابط»", ...yesNo, special: "override_controls" },
      { key: "isActive", label: "نشط", ...yesNo },
    ],
    load: async (id) => ({ roles: (await db.select({ role: s.partyRoles.role }).from(s.partyRoles).where(eq(s.partyRoles.partyId, id))).map((r) => r.role) }),
    loadAll: async () => {
      const m = new Map<number, Row>();
      for (const r of await db.select({ id: s.partyRoles.partyId, role: s.partyRoles.role }).from(s.partyRoles)) {
        const row = m.get(r.id) ?? { roles: [] as string[] };
        (row.roles as string[]).push(r.role);
        m.set(r.id, row);
      }
      return m;
    },
    after: async (tx, id, v) => {
      const roles = (v.roles as string[]).filter((r) => r in PARTY_ROLES) as (typeof s.partyRoleType.enumValues)[number][];
      if (!roles.length) throw new Error("اختر دوراً واحداً على الأقل");
      const checked = checkPartyFields({ vatNumber: v.vatNumber as string | null, mobile: v.mobile as string | null, email: v.email as string | null, country: v.country as string | null });
      await assertPartyUnique(tx, { nameAr: String(v.nameAr ?? ""), vatNumber: checked.vatNumber, excludeId: id });
      await tx.update(s.parties).set(checked).where(eq(s.parties.id, id));
      await tx.delete(s.partyRoles).where(eq(s.partyRoles.partyId, id));
      await tx.insert(s.partyRoles).values(roles.map((role) => ({ partyId: id, role })));
    },
    instead: "ألغِ علامة «نشط» فيختفي من القوائم مع بقاء حركاته",
  },

  locations: {
    noun: "الموقع",
    perm: "routes",
    listHref: "/routes",
    listLabel: "المواقع والمسارات",
    table: table(s.locations),
    heading: (r) => String(r.nameAr),
    fields: [
      { key: "nameAr", label: "الاسم", required: true },
      { key: "isBorderCrossing", label: "منفذ حدودي", ...yesNo },
      { key: "isActive", label: "يظهر في القوائم", ...yesNo },
    ],
    instead: "ألغِ علامة «يظهر في القوائم»",
  },

  routes: {
    noun: "المسار",
    perm: "routes",
    listHref: "/routes",
    listLabel: "المواقع والمسارات",
    table: table(s.routes),
    heading: async (r) => {
      const a = alias(s.locations, "a");
      const b = alias(s.locations, "b");
      const [x] = await db.select({ from: a.nameAr, to: b.nameAr }).from(a).innerJoin(b, eq(b.id, r.toLocationId as number)).where(eq(a.id, r.fromLocationId as number));
      return `المسار ${x?.from ?? ""} ← ${x?.to ?? ""}`;
    },
    fields: [
      { key: "distanceKm", label: "المسافة (كم)", type: "number" },
      { key: "driverCommission", label: "عمولة السائق", type: "number" },
      { key: "estimatedDieselLiters", label: "الديزل التقديري (لتر)", type: "number" },
      { key: "isInternational", label: "دولي", ...yesNo },
      { key: "isActive", label: "نشط", ...yesNo },
    ],
    instead: "ألغِ علامة «نشط»",
  },

  accounts: {
    noun: "الحساب",
    perm: "accounts",
    listHref: "/accounts",
    listLabel: "دليل الحسابات",
    table: table(s.accounts),
    heading: (r) => `${r.code} ${r.nameAr}`,
    fields: [
      { key: "nameAr", label: "اسم الحساب", required: true },
      { key: "nameEn", label: "الاسم بالإنجليزية", ltr: true },
      { key: "currencyCode", label: "عملة إلزامية", type: "select", options: currencies, hint: "فارغ = أي عملة" },
      { key: "requiresCostCenter", label: "يتطلب مركز تكلفة", ...yesNo },
      { key: "note", label: "ملاحظة", type: "textarea" },
      { key: "isActive", label: "نشط", ...yesNo },
    ],
    guardDelete: (r) => (r.isSystem ? "هذا حساب أساسي في النظام تعتمد عليه القيود التلقائية ولا يُحذف" : null),
    instead: "ألغِ علامة «نشط» فلا يظهر في الاختيار",
  },

  fleet_documents: {
    noun: "الوثيقة",
    perm: "fleet_documents",
    listHref: "/fleet-documents",
    listLabel: "سجل الوثائق",
    table: table(s.fleetDocuments),
    heading: async (r) => {
      const [t] = await db.select({ nameAr: s.documentTypes.nameAr }).from(s.documentTypes).where(eq(s.documentTypes.id, r.documentTypeId as number));
      return `${t?.nameAr ?? "وثيقة"} ${r.number ?? ""}`;
    },
    load: async (id) => ({ ownerLabel: (await documentOwnerLabels(id)).get(id) ?? "" }),
    loadAll: async () => new Map([...(await documentOwnerLabels())].map(([id, ownerLabel]) => [id, { ownerLabel }])),
    fields: [
      { key: "ownerLabel", label: "صاحب الوثيقة", readOnly: true },
      {
        key: "documentTypeId",
        label: "النوع",
        type: "select",
        numeric: true,
        required: true,
        hint: "يجب أن يناسب صاحب الوثيقة",
        options: async () => (await db.select().from(s.documentTypes).orderBy(asc(s.documentTypes.sortOrder))).map((t) => ({ value: String(t.id), label: `${t.nameAr} (${OWNER_KINDS[t.ownerKind].label})` })),
      },
      { key: "number", label: "الرقم", ltr: true },
      { key: "issueDate", label: "تاريخ الإصدار", type: "date" },
      { key: "expiryDate", label: "تاريخ الانتهاء", type: "date", hint: "فارغ = لا تنتهي" },
      { key: "authority", label: "جهة الإصدار" },
      { key: "cost", label: "التكلفة", type: "number" },
      { key: "notes", label: "ملاحظات", type: "textarea" },
    ],
    after: async (tx, id, v) => {
      const [row] = await tx
        .select({ kind: s.documentTypes.ownerKind, asset: s.vehicles.assetKind, doc: s.fleetDocuments })
        .from(s.fleetDocuments)
        .innerJoin(s.documentTypes, eq(s.documentTypes.id, s.fleetDocuments.documentTypeId))
        .leftJoin(s.vehicles, eq(s.vehicles.id, s.fleetDocuments.vehicleId))
        .where(eq(s.fleetDocuments.id, id));
      const d = row.doc;
      const owner = d.vehicleId ? (row.asset === "trailer" ? "trailer" : "vehicle") : d.driverId ? "driver" : d.employeeId ? "employee" : d.partyId ? (row.kind === "supplier" ? "supplier" : "customer") : "company";
      if (row.kind !== owner) throw new Error(`هذا النوع وثيقة ${OWNER_KINDS[row.kind].label}، وصاحب الوثيقة ${OWNER_KINDS[owner].label}`);
      if (v.issueDate && v.expiryDate && String(v.issueDate) > String(v.expiryDate)) throw new Error("تاريخ الإصدار بعد تاريخ الانتهاء");
    },
    instead: "",
  },

  employees: {
    noun: "الموظف",
    perm: "employees",
    listHref: "/employees",
    listLabel: "الموظفون",
    table: table(s.employees),
    heading: (r) => String(r.nameAr),
    redirect: async (id) => {
      const [d] = await db.select({ id: s.drivers.id }).from(s.drivers).where(eq(s.drivers.employeeId, id));
      return d ? `/drivers/${d.id}` : null;
    },
    fields: [
      { key: "nameAr", label: "الاسم", required: true },
      { key: "jobTitle", label: "الوظيفة" },
      { key: "nationalId", label: "الهوية / الإقامة", ltr: true },
      { key: "mobile", label: "الجوال (لإرسال قسيمة الراتب)", ltr: true },
      { key: "hireDate", label: "تاريخ التعيين", type: "date" },
      { key: "basicSalary", label: "الراتب الأساسي", type: "number", required: true },
      { key: "housingAllowance", label: "بدل السكن", type: "number", required: true },
      { key: "allowances", label: "بدلات أخرى", type: "number", required: true },
      { key: "isSaudi", label: "سعودي", ...yesNo },
      { key: "gosiSubject", label: "مسجل بالتأمينات", ...yesNo },
      { key: "gosiNewLaw", label: "سُجّل بالتأمينات لأول مرة بعد 3 يوليو 2024 (النظام الجديد)", ...yesNo },
      { key: "bankName", label: "البنك" },
      { key: "iban", label: "الآيبان", ltr: true },
      { key: "status", label: "الحالة", type: "select", options: STATUS_EMP },
    ],
    after: async (tx, id, v, before) => {
      if (v.iban) v.iban = normalizeIban(String(v.iban));
      if (v.mobile !== before.mobile) {
        const { mobile } = checkPartyFields({ mobile: v.mobile as string | null });
        await tx.update(s.employees).set({ mobile }).where(eq(s.employees.id, id));
      }
      if (v.status === "terminated" && before.status !== "terminated") {
        const [open] = await tx
          .select({ number: s.custodyDocs.number })
          .from(s.custodyDocs)
          .where(and(eq(s.custodyDocs.employeeId, id), sql`${s.custodyDocs.status} in ('approved','delivered')`))
          .limit(1);
        if (open) throw new Error(`على الموظف عهدة غير مسواة (${open.number})؛ سوّها قبل إنهاء خدمته`);
      }
      if (v.nameAr !== before.nameAr) {
        await renameAccount(tx, before.payableAccountId as number, `رواتب مستحقة – ${v.nameAr}`);
        await renameAccount(tx, before.custodyAccountId as number, `عهدة – ${v.nameAr}`);
      }
      if (v.iban !== before.iban) await tx.update(s.employees).set({ iban: (v.iban as string) || null }).where(eq(s.employees.id, id));
    },
    remove: async (tx, id, row) => {
      await tx.delete(s.employees).where(eq(s.employees.id, id));
      await deleteAccounts(tx, [row.payableAccountId as number, row.custodyAccountId as number]);
    },
    instead: "غيّر حالته إلى «منتهية خدمته»",
  },

  contracts: {
    noun: "العقد",
    perm: "contracts",
    listHref: "/contracts",
    listLabel: "العقود",
    table: table(s.contracts),
    heading: (r) => `العقد ${r.number}`,
    fields: [
      { key: "number", label: "رقم العقد", required: true, ltr: true },
      {
        key: "customerId",
        label: "العميل",
        type: "select",
        numeric: true,
        required: true,
        options: async () =>
          (await db.select({ id: s.parties.id, name: s.parties.nameAr }).from(s.parties).innerJoin(s.partyRoles, and(eq(s.partyRoles.partyId, s.parties.id), eq(s.partyRoles.role, "customer"))).orderBy(asc(s.parties.nameAr))).map((p) => ({ value: String(p.id), label: p.name })),
      },
      { key: "fromDate", label: "من تاريخ", type: "date", required: true },
      { key: "toDate", label: "إلى تاريخ", type: "date", required: true },
      { key: "currencyCode", label: "العملة", type: "select", options: currencies, required: true },
      { key: "creditLimit", label: "حد الائتمان", type: "number" },
      { key: "paymentTermsDays", label: "مدة السداد (يوم)", type: "number", required: true },
      { key: "notes", label: "ملاحظات", type: "textarea" },
    ],
    remove: async (tx, id) => {
      await tx.delete(s.contractRates).where(eq(s.contractRates.contractId, id));
      await tx.delete(s.contracts).where(eq(s.contracts.id, id));
    },
    instead: "أوقف العقد من صفحته",
  },

  drivers: {
    noun: "السائق",
    perm: "drivers",
    listHref: "/drivers",
    listLabel: "السائقون",
    table: table(s.drivers),
    heading: () => "السائق",
    redirect: async (id) => `/drivers/${id}`,
    fields: [
      { key: "nameAr", label: "الاسم", required: true, virtual: true },
      { key: "mobile", label: "الجوال", ltr: true },
      { key: "nationality", label: "الجنسية" },
      { key: "nationalId", label: "الهوية", ltr: true, virtual: true },
      { key: "residencyNumber", label: "رقم الإقامة", ltr: true },
      { key: "licenseNumber", label: "رقم الرخصة", ltr: true },
      { key: "transportCardNumber", label: "بطاقة النقل", ltr: true },
      { key: "commissionClass", label: "فئة العمولة", type: "select", options: [{ value: "domestic", label: "داخلي" }, { value: "international", label: "دولي" }] },
      { key: "appLanguage", label: "لغة التطبيق", type: "select", options: [{ value: "ar", label: "العربية" }, { value: "ur", label: "الأردية" }, { value: "hi", label: "الهندية" }, { value: "en", label: "الإنجليزية" }] },
      { key: "hireDate", label: "تاريخ التعيين", type: "date", virtual: true },
      { key: "basicSalary", label: "الراتب الأساسي", type: "number", virtual: true },
      { key: "custodyLimit", label: "سقف العهدة", type: "number" },
      { key: "status", label: "الحالة", type: "select", options: STATUS_EMP },
    ],
    load: async (id) => (await driverEmployees(id)).get(id) ?? {},
    loadAll: () => driverEmployees(),
    save: (id, v) =>
      updateDriver(db, id, {
        nameAr: String(v.nameAr ?? ""),
        mobile: (v.mobile as string) ?? null,
        nationality: (v.nationality as string) ?? null,
        nationalId: (v.nationalId as string) ?? null,
        residencyNumber: (v.residencyNumber as string) ?? null,
        licenseNumber: (v.licenseNumber as string) ?? null,
        transportCardNumber: (v.transportCardNumber as string) ?? null,
        birthDate: v.birthDate ? String(v.birthDate) : null,
        appLanguage: (v.appLanguage as "ar") ?? undefined,
        commissionClass: (v.commissionClass as "domestic") ?? undefined,
        hireDate: v.hireDate ? String(v.hireDate) : null,
        basicSalary: v.basicSalary != null ? Number(v.basicSalary) : undefined,
        custodyLimit: v.custodyLimit != null ? Number(v.custodyLimit) : null,
        status: (v.status as "active") ?? "active",
      }),
    del: async (id) => {
      await deleteDriver(db, id);
    },
    instead: "غيّر حالته إلى «منتهية خدمته»",
  },

  products: {
    noun: "الصنف",
    perm: "inventory",
    listHref: "/products",
    listLabel: "الأصناف والخدمات",
    table: table(s.products),
    heading: (r) => String(r.nameAr),
    redirect: async (id) => `/products?open=${id}`,
    fields: [
      { key: "code", label: "الرمز", required: true, ltr: true },
      { key: "nameAr", label: "الاسم", required: true },
      { key: "nameEn", label: "الاسم بالإنجليزية", ltr: true },
      { key: "kind", label: "النوع", type: "select", required: true, options: [{ value: "stock", label: "صنف مخزني" }, { value: "service", label: "خدمة" }] },
      { key: "category", label: "الفئة" },
      { key: "unit", label: "الوحدة" },
      { key: "barcode", label: "الباركود", ltr: true },
      { key: "purchasePrice", label: "سعر الشراء", type: "number", required: true },
      { key: "salePrice", label: "سعر البيع", type: "number", required: true },
      { key: "reorderLevel", label: "حد إعادة الطلب", type: "number", required: true },
      { key: "isActive", label: "نشط", ...yesNo },
    ],
    instead: "ألغِ علامة «نشط»",
  },

  bank_accounts: {
    noun: "الحساب البنكي",
    perm: "accounts",
    listHref: "/bank-accounts",
    listLabel: "البنوك والصناديق",
    table: table(s.bankAccounts),
    heading: (r) => String(r.bankName),
    fields: [
      { key: "accountName", label: "اسم الحساب في الدليل", required: true, virtual: true },
      { key: "bankName", label: "البنك", required: true },
      { key: "accountNumber", label: "رقم الحساب", ltr: true },
      { key: "iban", label: "الآيبان", ltr: true },
      { key: "swift", label: "السويفت", ltr: true },
      { key: "branch", label: "الفرع" },
      { key: "isActive", label: "نشط", ...yesNo },
    ],
    load: async (id) => {
      const [r] = await db.select({ name: s.accounts.nameAr }).from(s.bankAccounts).innerJoin(s.accounts, eq(s.accounts.id, s.bankAccounts.accountId)).where(eq(s.bankAccounts.id, id));
      return { accountName: r?.name ?? "" };
    },
    after: async (tx, id, v, before) => {
      await renameAccount(tx, before.accountId as number, String(v.accountName));
      if (v.iban) await tx.update(s.bankAccounts).set({ iban: normalizeIban(String(v.iban)) }).where(eq(s.bankAccounts.id, id));
    },
    remove: async (tx, id, row) => {
      await tx.delete(s.bankAccounts).where(eq(s.bankAccounts.id, id));
      await deleteAccounts(tx, [row.accountId as number]);
    },
    instead: "ألغِ علامة «نشط»",
  },

  cost_centers: {
    noun: "مركز التكلفة",
    perm: "cost_centers",
    listHref: "/cost-centers",
    listLabel: "مراكز التكلفة",
    table: table(s.costCenters),
    heading: (r) => `${r.code} ${r.nameAr}`,
    guardDelete: (r) => (r.type === "vehicle" ? "مركز تكلفة المركبة يُحذف مع المركبة نفسها" : null),
    fields: [
      { key: "nameAr", label: "الاسم", required: true },
      { key: "isActive", label: "نشط", ...yesNo },
    ],
    instead: "ألغِ علامة «نشط»",
  },

  vehicle_types: {
    noun: "فئة المركبة",
    perm: "vehicles",
    listHref: "/vehicles",
    listLabel: "المركبات",
    table: table(s.vehicleTypes),
    heading: (r) => `فئة المركبة: ${r.nameAr}`,
    fields: [{ key: "nameAr", label: "الاسم", required: true }],
    instead: "اتركه؛ لا يضر وجوده",
  },

  charge_types: {
    noun: "بند المصروف",
    perm: "waybills",
    listHref: "/settings",
    listLabel: "الإعدادات",
    table: table(s.chargeTypes),
    heading: (r) => String(r.nameAr),
    fields: [
      { key: "nameAr", label: "الاسم", required: true },
      // رسوم تُدفع باسم العميل (جمارك، رسوم ميناء) تُفوتر «غير خاضع للضريبة»
      { key: "onBehalf", label: "يُدفع باسم العميل (غير خاضع للضريبة)", ...yesNo },
      // حين يكون على الشركة: الديزل 5101 فيظهر في ربحية المركبة والسائق (الترحيل 0054)
      { key: "costAccountId", label: "يُقيد على الشركة في حساب", hint: "الرواتب والعمولات والإهلاك والمخالفات تُقيد من شاشاتها فلا تظهر هنا", type: "select", numeric: true, create: "account", scope: "5", options: async () => (await accountOptions("5")).filter((o) => !isSystemCostAccount(o.code ?? "")) },
      {
        key: "vatRate",
        label: "نوع الضريبة الافتراضي",
        type: "select",
        options: [
          { value: "0.00", label: "بدون ضريبة" },
          { value: "15.00", label: "15% (ضريبة مدخلات تُسترد)" },
        ],
      },
      { key: "isActive", label: "نشط", ...yesNo },
    ],
    instead: "ألغِ علامة «نشط»",
  },

  warehouses: {
    noun: "المستودع",
    perm: "inventory",
    listHref: "/inventory",
    listLabel: "المخزون",
    table: table(s.warehouses),
    heading: (r) => String(r.nameAr),
    fields: [
      { key: "code", label: "الرمز", required: true, ltr: true },
      { key: "nameAr", label: "الاسم", required: true },
      { key: "location", label: "الموقع" },
      { key: "isActive", label: "نشط", ...yesNo },
    ],
    instead: "ألغِ علامة «نشط»",
  },

  users: {
    noun: "المستخدم",
    perm: "users",
    listHref: "/users",
    listLabel: "المستخدمون",
    table: table(s.users),
    heading: (r) => String(r.name),
    redirect: async (id) => {
      const [d] = await db.select({ id: s.drivers.id }).from(s.drivers).where(eq(s.drivers.userId, id));
      return d ? `/drivers/${d.id}` : null;
    },
    fields: [
      { key: "name", label: "الاسم", required: true },
      { key: "login", label: "اسم الدخول", required: true, ltr: true },
      { key: "email", label: "البريد الإلكتروني", ltr: true, hint: "يصله رابط استرجاع كلمة المرور إن نسيها" },
      { key: "roles", label: "الأدوار", type: "multi", virtual: true, options: async () => (await db.select().from(s.roles).where(ne(s.roles.key, "driver")).orderBy(asc(s.roles.id))).map((r) => ({ value: String(r.id), label: r.nameAr })) },
      { key: "password", label: "كلمة مرور جديدة", type: "password", virtual: true, ltr: true, hint: `اتركها فارغة لتبقى كما هي، أو ${MIN_PASSWORD_LENGTH} أحرف على الأقل` },
      { key: "isActive", label: "نشط (يستطيع الدخول)", ...yesNo },
    ],
    load: async (id) => ({ roles: (await db.select({ id: s.userRoles.roleId }).from(s.userRoles).where(eq(s.userRoles.userId, id))).map((r) => String(r.id)) }),
    after: async (tx, id, v) => {
      const roleIds = (v.roles as string[]).map(Number).filter(Boolean);
      if (!roleIds.length) throw new Error("اختر دوراً واحداً على الأقل");
      if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v.email))) throw new Error("البريد الإلكتروني غير صحيح");
      await tx.delete(s.userRoles).where(eq(s.userRoles.userId, id));
      await tx.insert(s.userRoles).values(roleIds.map((roleId) => ({ userId: id, roleId })));
      const pw = String(v.password ?? "");
      if (pw) {
        if (pw.length < MIN_PASSWORD_LENGTH) throw new Error(`كلمة المرور ${MIN_PASSWORD_LENGTH} أحرف على الأقل`);
        await tx.update(s.users).set({ passwordHash: await hashPassword(pw) }).where(eq(s.users.id, id));
        await tx.delete(s.sessions).where(eq(s.sessions.userId, id));
      }
      if (!v.isActive) await tx.delete(s.sessions).where(eq(s.sessions.userId, id));
      // يبقى مدير نظام نشط واحد على الأقل
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(s.users)
        .innerJoin(s.userRoles, eq(s.userRoles.userId, s.users.id))
        .innerJoin(s.roles, eq(s.roles.id, s.userRoles.roleId))
        .where(and(eq(s.roles.key, "admin"), eq(s.users.isActive, true)));
      if (!n) throw new Error("يجب أن يبقى مدير نظام نشط واحد على الأقل");
    },
    remove: async (tx, id) => {
      await tx.delete(s.users).where(eq(s.users.id, id));
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(s.users)
        .innerJoin(s.userRoles, eq(s.userRoles.userId, s.users.id))
        .innerJoin(s.roles, eq(s.roles.id, s.userRoles.roleId))
        .where(and(eq(s.roles.key, "admin"), eq(s.users.isActive, true)));
      if (!n) throw new Error("يجب أن يبقى مدير نظام نشط واحد على الأقل");
    },
    instead: "ألغِ علامة «نشط» فيتوقف دخوله مع بقاء سجلاته",
  },
};

export type RecordKind = keyof typeof RECORDS;
export const isRecordKind = (k: string): k is RecordKind => Object.hasOwn(RECORDS, k);
export const recordHref = (kind: RecordKind, id: number) => `/records/${kind}/${id}`;

/** إضافة مركبة بكل حقولها (من النافذة أو الشيت)، مع القوائم المضافة؛ يعيد رقمها. */
export async function insertVehicle(tx: Tx, v: Row) {
  if (!v.assetAccountId) throw new Error("حساب الأصل: إلزامي");
  if (v.year != null && ((v.year as number) < 1980 || (v.year as number) > 2100)) throw new Error("سنة الصنع غير صالحة");
  const c = normalizeCustom(RECORDS.vehicles, v);
  for (const f of RECORDS.vehicles.fields) if (f.custom) await checkCustomValue(tx, f.custom.list, c[f.key] as string | null, c[f.custom.classKey] as number | null);
  const row = await createVehicle(tx, {
    plate: String(c.plate),
    chassis: (c.chassis as string | null) ?? null,
    assetAccountId: c.assetAccountId as number,
    vehicleTypeId: (c.vehicleTypeId as number | null) ?? null,
    assetKind: c.assetKind === "trailer" ? "trailer" : "head",
    ownership: c.ownership === "leased" ? "leased" : "owned",
    odometer: (c.odometer as number | null) ?? 0,
  });
  await tx
    .update(s.vehicles)
    .set({
      serialNumber: c.serialNumber as string | null,
      make: c.make as string | null,
      model: c.model as string | null,
      year: c.year as number | null,
      color: c.color as string | null,
      plateType: c.plateType as string | null,
      registrationType: c.registrationType as string | null,
      ownershipDate: c.ownershipDate as string | null,
      customsDocument: c.customsDocument as string | null,
      status: ((c.status as string | null) ?? "active") as "active",
      assetClassId: c.assetClassId as number | null,
      statusClassId: c.statusClassId as number | null,
      ownershipClassId: c.ownershipClassId as number | null,
      plateTypeClassId: c.plateTypeClassId as number | null,
    })
    .where(eq(s.vehicles.id, row.id));
  return row.id;
}

/** قيم القوائم المضافة: «head~12» في النموذج → head في الحقل و12 في عمود العنصر. */
export function normalizeCustom(def: RecordDef, values: Row): Row {
  const out = { ...values };
  for (const f of def.fields) {
    if (!f.custom || !(f.key in out)) continue;
    const { base, classId } = splitCustom(out[f.key]);
    out[f.key] = base;
    out[f.custom.classKey] = classId;
  }
  return out;
}

/** عكس normalizeCustom: قيم السجل كما تُعرض في النموذج والشيت. */
export function withCustom(def: RecordDef, row: Row): Row {
  const out = { ...row };
  for (const f of def.fields) if (f.custom) out[f.key] = joinCustom(row[f.key], row[f.custom.classKey]) || null;
  return out;
}

export async function resolveOptions(f: FieldDef): Promise<Opt[]> {
  return typeof f.options === "function" ? f.options() : (f.options ?? []);
}

export async function loadRecord(kind: RecordKind, id: number) {
  const def = RECORDS[kind];
  const t = def.table as unknown as typeof s.vehicles;
  const [row] = (await db.select().from(t).where(eq(t.id, id))) as Row[];
  if (!row) return null;
  return { ...row, ...(def.load ? await def.load(id) : {}) } as Row;
}

/** يقرأ قيم النموذج حسب نوع كل حقل؛ الحقل الفارغ = null. */
export function parseForm(def: RecordDef, data: FormData, perms?: PermissionSet): Row {
  const out: Row = {};
  for (const f of def.fields) {
    if (f.readOnly) continue;
    // الخانة ذات الصلاحية الخاصة: من لا يملكها لا يغيّرها (غير مرسلة = تبقى قيمتها كما هي)
    if (f.special && !(perms && hasSpecial(perms, f.special))) continue;
    if (f.type === "multi") {
      out[f.key] = data.getAll(f.key).map(String);
      continue;
    }
    if (f.type === "bool") {
      out[f.key] = data.get(f.key) === "on";
      continue;
    }
    const raw = String(data.get(f.key) ?? "").trim();
    if (!raw) {
      if (f.required) throw new Error(`${f.label}: إلزامي`);
      out[f.key] = f.type === "password" ? "" : null;
      continue;
    }
    if (f.type === "number") {
      const n = Number(raw.replace(/,/g, ""));
      if (!Number.isFinite(n)) throw new Error(`${f.label}: رقم غير صحيح`);
      out[f.key] = n;
    } else if (f.type === "select" && f.numeric) {
      out[f.key] = Number(raw);
    } else if (f.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      throw new Error(`${f.label}: تاريخ غير صحيح`);
    } else out[f.key] = raw;
  }
  return out;
}

/** الأعمدة الرقمية العشرية تُخزن نصاً في drizzle */
const MONEY_KEYS = new Set(["basicSalary", "housingAllowance", "allowances", "driverCommission", "cost", "creditLimit", "purchasePrice", "salePrice", "reorderLevel", "custodyLimit"]);

/** extra: خطوة إضافية في المعاملة نفسها (حفظ الوثائق من نافذة السجل مثلاً). */
export async function saveRecord(kind: RecordKind, id: number, values: Row, extra?: (tx: Tx) => Promise<void>) {
  const def = RECORDS[kind];
  if (def.save) return def.save(id, values);
  const t = def.table as unknown as typeof s.vehicles;
  values = normalizeCustom(def, values);
  await db.transaction(async (tx) => {
    const [before] = (await tx.select().from(t).where(eq(t.id, id)).for("update")) as Row[];
    if (!before) throw new Error(`${def.noun} غير موجود`);
    const set: Row = {};
    for (const f of def.fields) {
      if (f.virtual || f.readOnly) continue;
      const v = values[f.key];
      set[f.key] = MONEY_KEYS.has(f.key) && v != null ? String(v) : v;
      if (f.custom) set[f.custom.classKey] = values[f.custom.classKey] ?? null;
    }
    if ("updatedAt" in before) set.updatedAt = new Date();
    if (Object.keys(set).length) await tx.update(t).set(set as never).where(eq(t.id, id));
    if (def.after) await def.after(tx, id, values, before);
    if (extra) await extra(tx);
  });
}

export async function deleteRecord(kind: RecordKind, id: number) {
  const def = RECORDS[kind];
  if (def.del) return def.del(id);
  const t = def.table as unknown as typeof s.vehicles;
  await db.transaction(async (tx) => {
    const [row] = (await tx.select().from(t).where(eq(t.id, id)).for("update")) as Row[];
    if (!row) throw new Error(`${def.noun} غير موجود`);
    const guard = def.guardDelete?.(row);
    if (guard) throw new Error(guard);
    if (def.remove) await def.remove(tx, id, row);
    else await tx.delete(t).where(eq(t.id, id));
  });
}

// ───────────── سجل التعديلات ─────────────

const FIELD_LABELS: Record<string, string> = {};
for (const def of Object.values(RECORDS)) for (const f of def.fields) FIELD_LABELS[f.key.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase())] ??= f.label;
Object.assign(FIELD_LABELS, {
  status: "الحالة",
  name_ar: "الاسم",
  password_hash: "كلمة المرور",
  user_id: "حساب الدخول",
  total: "الإجمالي",
  notes: "ملاحظات",
  number: "الرقم",
  approved_by: "اعتمده",
  approved_at: "تاريخ الاعتماد",
  posted_at: "تاريخ الترحيل",
  journal_entry_id: "القيد",
});
export const fieldLabel = (k: string) => FIELD_LABELS[k] ?? k;

export async function recordHistory(targets: [string, number | string][], limit = 50) {
  const where = sql.join(
    targets.map(([e, i]) => sql`(${s.auditLog.entity} = ${e} and ${s.auditLog.entityId} = ${String(i)})`),
    sql` or `,
  );
  return db
    .select({ id: s.auditLog.id, action: s.auditLog.action, changes: s.auditLog.changes, at: s.auditLog.at, user: s.users.name })
    .from(s.auditLog)
    .leftJoin(s.users, eq(s.users.id, s.auditLog.userId))
    .where(where)
    .orderBy(sql`${s.auditLog.at} desc, ${s.auditLog.id} desc`)
    .limit(limit);
}

/** اسم جدول قاعدة البيانات للكيان (لسجل التعديلات) */
export const TABLE_NAME: Record<RecordKind, string> = {
  vehicles: "vehicles",
  parties: "parties",
  locations: "locations",
  routes: "routes",
  accounts: "accounts",
  fleet_documents: "fleet_documents",
  employees: "employees",
  contracts: "contracts",
  bank_accounts: "bank_accounts",
  cost_centers: "cost_centers",
  vehicle_types: "vehicle_types",
  charge_types: "charge_types",
  warehouses: "warehouses",
  users: "users",
  drivers: "drivers",
  products: "products",
};

/**
 * أسماء خانات سجل التدقيق بالعربي حتى لما لا يعرض في نماذج البيانات الأساسية (ملاحظة العميل التجريبي 15، إعادة التحقق):
 * الاسم الكامل أولاً، ثم التركيب من كلماته: «X_at» وقت X، و«X_by» X بواسطة، و«X_id» و«X_date» تاريخ X.
 */
const AUDIT_FIELDS: Record<string, string> = {
  created_at: "وقت الإنشاء", updated_at: "وقت التعديل", created_by: "أنشأه", updated_by: "عدّله",
  reviewed_at: "وقت المراجعة", reviewed_by: "راجعه", rejected_by: "رفضه", rejected_at: "وقت الرفض", posted_by: "رحّله",
  payroll_run_id: "المسير", legacy_number: "الرقم القديم", entry_id: "القيد", waybill_id: "الشحنة", invoice_id: "الفاتورة",
  source_type: "نوع المصدر", source_id: "المستند المصدر", source_invoice_id: "الفاتورة المصدر", excluded_employee_ids: "موظفون مستبعدون",
  final_score: "الدرجة النهائية", base_score: "الدرجة قبل الخصم", deduction: "الخصم", scores: "درجات المعايير",
  amount: "المبلغ", subtotal: "قبل الضريبة", vat_amount: "مبلغ الضريبة", currency_code: "العملة", exchange_rate: "سعر الصرف",
  paid_amount: "المسدد", due_date: "تاريخ الاستحقاق", description: "البيان", reason: "السبب", kind: "النوع",
};
// بقية خانات الجداول كلها (إعادة فحص المختبر 5، 2026-12-04: ظهر في السجل الحي «behavior» و«closed_at» و«consignee»...)؛
// اختبار tests/audit-labels.test.ts يمنع أي خانة جديدة بلا اسم عربي.
const AUDIT_FIELDS_MORE: Record<string, string> = {
  gosi_new_law: "نظام التأمينات الجديد", work_days: "أيام العمل في الشهر", written_consent: "موافقة خطية على الاستقطاع",
  replaced_by_id: "استُبدلت بالمطالبة", cancelled_at: "تاريخ الإلغاء", cancelled_by: "ألغاها", claim_id: "المطالبة",
  absence_days: "أيام الغياب", absence_deduction: "خصم الغياب", accumulated_account_id: "حساب مجمع الإهلاك", acquisition_date: "تاريخ الاقتناء",
  acquisition_entry_id: "قيد الاقتناء", active: "نشط", additions: "الإضافات", advance_cap_domestic: "سقف مقدم العمولة (داخلي)",
  advance_cap_international: "سقف مقدم العمولة (دولي)", advance_close_day: "يوم إغلاق طلب المقدم", advance_deduction: "خصم السلفة",
  advance_open_day: "يوم فتح طلب المقدم", alert_days: "أيام التنبيه", app: "التطبيق", applied_amount: "المبلغ المطبق", asset_class_id: "فئة الأصل",
  asset_id: "الأصل", assignment_id: "الإسناد", at: "الوقت", auth: "مفتاح التحقق", auto_send: "إرسال تلقائي", base: "الأساس", base_amount: "المبلغ الأساسي",
  basic: "الراتب الأساسي", behavior: "يتصرف مثل", bill_to: "على من", bill_to_customer: "على العميل", birth_date: "تاريخ الميلاد", blocking: "حاجبة",
  body: "النص", breakdown_request_id: "طلب العطل", carried_commissions: "عمولات أشهر سابقة", carrier_driver_mobile: "جوال سائق الناقل",
  cash_account_id: "حساب الدفع", certificate: "الشهادة", certificate_expires_at: "انتهاء الشهادة", changes: "التغييرات", charge_to: "على من",
  charge_type_id: "نوع المصروف", claim_date: "تاريخ المطالبة", class_id: "يتصرف مثل", cleared_xml: "ملف الفاتورة المعتمد", close_date: "تاريخ الإغلاق", close_entry_id: "قيد الإغلاق",
  close_notes: "ملاحظات الإغلاق", closed_assignment_id: "الإسناد المغلق", closed_at: "وقت الإغلاق", closed_by: "أغلقه", closing_balance: "الرصيد الختامي",
  collector: "المحصّل", commissions: "العمولات", company_rep: "مندوب الشركة", compliance_request_id: "رقم طلب الامتثال", compliance_secret: "سر الامتثال",
  compliance_token: "رمز الامتثال", condition: "الحالة العامة", consignee: "المستلم", consignee_city: "مدينة المستلم", consignee_notes: "ملاحظات المستلم",
  consignee_phone: "جوال المستلم", container_number: "رقم الحاوية", counted_qty: "الكمية المعدودة", country_code: "الدولة", credit: "دائن",
  credit_base: "دائن بالريال", csr: "طلب الشهادة", customs_declaration: "البيان الجمركي", data: "البيانات", day: "اليوم", debit: "مدين",
  debit_account_id: "الحساب المدين", debit_base: "مدين بالريال", decided_at: "وقت القرار", decided_by: "قرره", decimals: "المنازل العشرية",
  deductions: "الخصومات", deliver_only: "على مرحلة التسليم", delivery_address: "عنوان التسليم", depreciation_start: "بداية الإهلاك", details: "التفاصيل",
  dimensions: "الأبعاد", discount_percent: "نسبة الخصم", disposal_date: "تاريخ الاستبعاد", doc_date: "تاريخ المستند", doc_id: "المستند", doc_type: "نوع المستند",
  draft_number: "رقم المسودة", driver_accepted_at: "وقت استلام السائق", effective_date: "تاريخ السريان", egs_serial: "رقم جهاز الفوترة",
  empty_return: "عودة فارغة", endpoint: "عنوان الإشعار", entity: "النوع", entity_id: "رقم السجل", environment: "البيئة", eosb_accrual: "مخصص نهاية الخدمة",
  errors: "الأخطاء", establishment_no: "رقم المنشأة", estimated_cost: "التكلفة التقديرية", estimated_price: "السعر التقديري", execution: "التنفيذ",
  exemption_code: "رمز الإعفاء", exemption_reason: "سبب الإعفاء", expected_date: "التاريخ المتوقع", expected_delivery_date: "تاريخ التسليم المتوقع",
  expires_at: "وقت الانتهاء", fee: "الرسوم", fiscal_period_id: "الفترة", freight_instructions: "تعليمات الشحن", freight_payer: "دافع أجرة النقل",
  from_basic: "من الأساسي", fuel_level: "مستوى الوقود", gosi_employee: "التأمينات (حصة الموظف)", gosi_employer: "التأمينات (حصة الشركة)",
  group_key: "المجموعة", hidden_from_customer: "مخفية عن العميل", housing: "بدل السكن", href: "الرابط", http_status: "رد الخادم", icv: "عداد الفاتورة",
  id: "الرقم", incentives: "الحوافز", installment: "القسط", installment_id: "القسط", invoice_hash: "بصمة الفاتورة", is_annual: "سنوية", is_base: "أساسية",
  is_opening: "افتتاحي", is_postable: "يقبل القيود", is_system: "من النظام", job: "المهمة", journal_line_id: "سطر القيد", key: "المفتاح", label: "الاسم",
  last_done_date: "تاريخ آخر تنفيذ", last_done_km: "عداد آخر تنفيذ", last_hash: "آخر بصمة", last_icv: "آخر عداد", last_login_at: "آخر دخول",
  late_minutes: "دقائق التأخير", latitude: "خط العرض", level: "المستوى", line_no: "رقم السطر", list: "القائمة", liters: "اللترات", locale: "اللغة",
  logisti_number: "رقم بيان", logisti_status: "حالة بيان", logo: "الشعار", longitude: "خط الطول", mime: "نوع الملف", move_date: "تاريخ الحركة",
  needed_by: "مطلوب قبل", negotiable: "قابل للتفاوض", net: "الصافي", next_number: "الرقم التالي", normal_balance: "طبيعة الرصيد",
  offset_account_id: "الحساب المقابل", onboarded_at: "وقت الربط", op_id: "رقم العملية", opening_depreciation: "الإهلاك السابق", options: "الخيارات",
  other_allowances: "بدلات أخرى", override_reason: "سبب التجاوز", owner_kind: "نوع المالك", ownership_class_id: "الملكية", p256dh: "مفتاح الإشعار",
  package_unit: "وحدة التعبئة", parent_id: "الحساب الأب", party_id: "الجهة", payer: "الدافع", payoff_date: "تاريخ السداد المبكر",
  payoff_entry_id: "قيد السداد المبكر", payoff_payment_id: "سند السداد المبكر", penalties: "الجزاءات", phone: "الجوال", pickup_date: "تاريخ التحميل",
  plate_type_class_id: "نوع اللوحة", position: "الترتيب", prefix: "البادئة", previous_hash: "البصمة السابقة", principal: "أصل القسط", priority: "الأولوية",
  private_key: "المفتاح الخاص", promotion_months: "أشهر الترقية", promotion_score: "درجة الترقية", provider: "الجهة المنفذة", provider_id: "المزود",
  purchase_invoice_id: "فاتورة المورد", qr: "رمز الاستجابة", quotation_id: "عرض السعر", quote_date: "تاريخ العرض", read_at: "وقت القراءة",
  received_amount: "المبلغ المستلم", reconciliation_id: "التسوية", reject_reason: "سبب الرفض", repaid_amount: "المسدد", report_date: "تاريخ البلاغ",
  reported_payer: "الدافع كما أبلغ السائق", required: "مطلوبة", result: "النتيجة", return_waybill_id: "شحنة العودة", returned_amount: "المبلغ المعاد",
  revenue_account_id: "حساب الإيراد", role: "الدور", role_id: "الدور", sales_invoice_id: "فاتورة المبيعات", sales_rep_commission: "عمولة المندوب",
  sales_rep_id: "مندوب المبيعات", salvage_value: "قيمة الخردة", sandbox_test: "تجربة", scope: "النطاق", secret: "السر", sent_at: "وقت الإرسال",
  sent_to_driver_at: "وقت الإرسال للسائق", seq: "التسلسل", serial_no: "الرقم التسلسلي", shipper: "المرسل", shipper_address: "عنوان المرسل",
  shipper_city: "مدينة المرسل", shipper_notes: "ملاحظات المرسل", shipper_phone: "جوال المرسل", shipping_type: "نوع الشحن", side: "الجهة",
  sig: "التوقيع", size: "الحجم", snapshot: "نسخة البيانات", sort: "الترتيب", sort_order: "الترتيب", source: "المصدر", source_expense_id: "المصروف المصدر",
  stage: "المرحلة", statement_balance: "رصيد الكشف", statement_date: "تاريخ الكشف", statement_id: "الكشف", station: "المحطة", status_class_id: "الحالة",
  submitted_by: "رفعه", supplier_invoice_no: "رقم فاتورة المورد (خارجي)", system_qty: "الكمية في النظام", terms: "الشروط", text: "النص",
  to_basic: "إلى الأساسي", token: "الرمز", transfer_date: "تاريخ التحويل", transport_license_no: "رقم رخصة النقل", txn_date: "تاريخ الحركة",
  type_class_id: "النوع", useful_life_months: "العمر الإنتاجي بالأشهر", user_agent: "المتصفح", uuid: "المعرّف", valid_until: "صالح حتى", value: "القيمة",
  vendor_name: "اسم المورد", violations_as_warnings: "المخالفة تُحسب إنذاراً", void_reason: "سبب الإلغاء", website: "الموقع الإلكتروني",
  weight_tons: "الوزن بالطن", xml: "ملف الفاتورة", yearly_days: "الأيام في السنة", zatca_response: "رد هيئة الزكاة", zatca_status: "حالة هيئة الزكاة",
};
const AUDIT_WORDS: Record<string, string> = {
  account: "الحساب", action: "الإجراء", advance: "السلفة", amount: "المبلغ", approval: "الاعتماد", approved: "الاعتماد", bank: "البنك",
  branch: "الفرع", carrier: "الناقل", category: "الفئة", center: "المركز", code: "الرمز", commission: "العمولة", company: "الشركة",
  completed: "الإكمال", contract: "العقد", cost: "التكلفة", currency: "العملة", custody: "العهدة", customer: "العميل", date: "التاريخ",
  days: "الأيام", delivery: "التسليم", description: "الوصف", diesel: "الديزل", discount: "الخصم", distance: "المسافة", document: "الوثيقة",
  driver: "السائق", due: "الاستحقاق", employee: "الموظف", end: "النهاية", entry: "القيد", expense: "المصروف", expiry: "الانتهاء",
  from: "من", fuel: "الوقود", handover: "المحضر", hire: "التعيين", interval: "الفترة", invoice: "الفاتورة", issued: "الإصدار",
  item: "الصنف", km: "كم", kind: "النوع", last: "آخر", leave: "الإجازة", line: "السطر", location: "الموقع", maintenance: "الصيانة",
  method: "الطريقة", month: "الشهر", name: "الاسم", note: "الملاحظة", notes: "الملاحظات", number: "الرقم", odometer: "العداد",
  order: "الأمر", paid: "المسدد", payable: "الذمة", payment: "الدفع", payroll: "المسير", period: "الفترة", plan: "الخطة",
  plate: "اللوحة", points: "النقاط", posted: "الترحيل", price: "السعر", product: "الصنف", qty: "الكمية", quantity: "الكمية",
  rate: "السعر", reason: "السبب", receipt: "سند القبض", reference: "المرجع", rejection: "الرفض", request: "الطلب", requested: "الطلب",
  review: "المراجعة", reviewed: "المراجعة", route: "المسار", run: "المسير", score: "الدرجة", start: "البداية", status: "الحالة",
  supplier: "المورد", tax: "الضريبة", title: "المسمى", to: "إلى", total: "الإجمالي", trailer: "المقطورة", trip: "الرحلة", type: "النوع",
  unit: "الوحدة", user: "المستخدم", vat: "الضريبة", vehicle: "المركبة", violation: "المخالفة", violations: "المخالفات",
  warehouse: "المستودع", warning: "الإنذار", warnings: "الإنذارات", waybill: "الشحنة", weight: "الوزن", workshop: "الورشة", year: "السنة",
};
export function auditFieldLabel(k: string) {
  if (FIELD_LABELS[k]) return FIELD_LABELS[k];
  if (AUDIT_FIELDS[k]) return AUDIT_FIELDS[k];
  if (AUDIT_FIELDS_MORE[k]) return AUDIT_FIELDS_MORE[k];
  const parts = k.split("_");
  const last = parts.at(-1);
  const words = (ws: string[]) => (ws.every((w) => AUDIT_WORDS[w]) ? ws.map((w) => AUDIT_WORDS[w]).join(" ") : null);
  if (last === "at" && parts.length > 1) return (w => w && `وقت ${w}`)(words(parts.slice(0, -1))) ?? k;
  if (last === "by" && parts.length > 1) return (w => w && `${w} بواسطة`)(words(parts.slice(0, -1))) ?? k;
  if (last === "id" && parts.length > 1) return words(parts.slice(0, -1)) ?? k;
  if (last === "ids" && parts.length > 1) return words(parts.slice(0, -1)) ?? k;
  return words(parts) ?? k;
}
