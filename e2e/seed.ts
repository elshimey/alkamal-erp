// يجهّز قاعدة اختبارات المتصفح (E2E_DATABASE_URL) من الصفر: يمسحها، يرحّلها، ويضيف بيانات أساسية
// لشركتين (الكمال وشركة «بيتا») حتى تجرّب الاختبارات الدورات كما يستخدمها العميل.
// لا تشغّله أبداً على قاعدة التشغيل: يمسح كل ما فيها.
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq } from "drizzle-orm";
import postgres from "postgres";
import * as s from "@/db/schema";
import type { Db } from "@/db";
import { runInTenant, tenantClient } from "@/db/tenant";
import { ensureAdminUser, seedReferenceData } from "@/lib/seed";
import { createTenant, ensurePlatform } from "@/lib/platform";
import { createContract, createLocation, createParty, createRoute, setContractStatus } from "@/lib/operations";
import { assignVehicle, createDriver, createVehicle } from "@/lib/fleet";
import { createDriverLogin } from "@/lib/driver-app";
import { addInvoiceChargesTx, createDirectInvoice } from "@/lib/invoices";
import { createWaybill, setWaybillStatus } from "@/lib/waybills";
import { createJournalEntry } from "@/lib/ledger";
import { hashPassword } from "@/lib/password";
import { E2E } from "./data";

async function main() {
  const url = process.env.E2E_DATABASE_URL;
  if (!url || !/_e2e\b/.test(url)) throw new Error("E2E_DATABASE_URL يجب أن يشير لقاعدة اسمها ينتهي بـ _e2e");
  const client = postgres(url, { max: 2, onnotice: () => {} });
  await client`drop schema if exists public cascade`;
  await client`drop schema if exists drizzle cascade`;
  await client`drop schema if exists platform cascade`;
  for (const r of await client`select nspname from pg_namespace where nspname like 't\\_%'`) await client.unsafe(`drop schema "${r.nspname}" cascade`);
  await client`create schema public`;
  const db = drizzle(client, { schema: s }) as unknown as Db;
  await migrate(db, { migrationsFolder: "drizzle" });
  const year = Number(new Date().toISOString().slice(0, 4));
  await seedReferenceData(db, year);
  await ensurePlatform(client);
  await ensureAdminUser(db, E2E.admin.login, E2E.admin.password);
  {
    const [role] = await db.insert(s.roles).values({ nameAr: E2E.payOnly.role }).returning();
    await db.insert(s.rolePermissions).values(["view", "create", "update", "approve"].map((action) => ({ roleId: role.id, entity: "payments", action })));
    const [u] = await db.insert(s.users).values({ name: "محاسب السندات", login: E2E.payOnly.login, passwordHash: await hashPassword(E2E.payOnly.password) }).returning();
    await db.insert(s.userRoles).values({ userId: u.id, roleId: role.id });
  }

  // بيانات الكمال الأساسية: مسار وعميل بعقد ساري ومركبة مسندة لسائق له دخول للتطبيق
  const [sa] = await db.select().from(s.locations).where(eq(s.locations.countryCode, "SA"));
  const from = await createLocation(db, { parentId: sa.id, nameAr: "مدينة الاختبار أ" });
  const to = await createLocation(db, { parentId: sa.id, nameAr: "مدينة الاختبار ب" });
  const route = await createRoute(db, { fromLocationId: from.id, toLocationId: to.id, distanceKm: 300, driverCommission: 150 });
  const customer = await createParty(db, { nameAr: E2E.customer, roles: ["customer"] });
  const contract = await createContract(db, { customerId: customer.id, number: "E2E-1", fromDate: `${year}-01-01`, toDate: `${year}-12-31` });
  await db.insert(s.contractRates).values({ contractId: contract.id, method: "route_fixed", routeId: route.id, price: String(E2E.price) });
  await setContractStatus(db, contract.id, "active");
  const vehicle = await createVehicle(db, { plate: E2E.plate, chassis: "E2E-CH-1", odometer: 1000 });
  const driver = await createDriver(db, { nameAr: E2E.driver.name, mobile: E2E.driver.login, appLanguage: "ar" });
  await assignVehicle(db, { vehicleId: vehicle.id, driverId: driver.id, fromDate: `${year}-01-01` });
  await createDriverLogin(db, { driverId: driver.id, login: E2E.driver.login, password: E2E.driver.password });

  // قيد إيراد مرحّل على مركبة الاختبار: «مصدر الرقم» في الرئيسية والتقارير يفتح قيوده (drilldown.spec.ts)
  const acc = async (code: string) => (await db.select().from(s.accounts).where(eq(s.accounts.code, code)))[0].id;
  await createJournalEntry(db, {
    entryDate: new Date().toISOString().slice(0, 10),
    post: true,
    description: "إيراد اختبار مصدر الرقم",
    // بمصدر حتى لا يُحسب «قيداً افتتاحياً» فتختفي خطوته من معالج الإعداد (جولة الإعداد في tours.spec.ts)
    source: { type: "e2e_seed", id: 1 },
    lines: [
      { accountId: await acc("110101"), debit: 1500 },
      { accountId: await acc("4101"), credit: 1500, costCenterId: vehicle.costCenterId },
    ],
  });

  // تمويل الصندوق من جاري المالك: صرف الرواتب (payroll-pay.spec.ts) يأتي بعد اختبارات تصرف من الصندوق،
  // والصندوق لا يصير سالباً أبداً فيُرفض الصرف. القيد في حقوق الملكية فلا يمس الإيراد ولا الربح.
  await createJournalEntry(db, {
    entryDate: new Date().toISOString().slice(0, 10),
    post: true,
    description: "تمويل الصندوق لاختبارات الصرف",
    source: { type: "e2e_seed", id: 2 },
    lines: [
      { accountId: await acc("110101"), debit: 5000 },
      { accountId: await acc("3104"), credit: 5000 },
    ],
  });

  // فاتورة مسودة عليها مصروف «لم يُدفع بعد» لعميل مستقل: رسالة منع إصدارها تحمل رابط «سندات صرف تحت المراجعة»
  // (msg-links.spec.ts). عميل مستقل حتى لا تُدمج فيها شحنات العميل الأساسي.
  const today = new Date().toISOString().slice(0, 10);
  const linkCustomer = await createParty(db, { nameAr: E2E.linkCustomer, roles: ["customer"] });
  const [customs] = await db.select().from(s.chargeTypes).where(eq(s.chargeTypes.nameAr, "رسوم جمركية باسم العميل"));
  const pending = await createDirectInvoice(db, { customerId: linkCustomer.id, invoiceDate: today, dueDate: today, currencyCode: "SAR", lines: [], hasCharges: true });
  await db.transaction((tx) => addInvoiceChargesTx(tx, pending.id, [{ chargeTypeId: customs.id, amount: 90, payer: "unpaid" }]));

  // شحنتان معتمدتان لعميل مستقل ومركبة وسائق مستقلين (دون دخول للتطبيق): تُدمج وتُجمّع تحت صف الفاتورة (merged-groups.spec.ts)
  const mergeCustomer = await createParty(db, { nameAr: E2E.mergeCustomer, roles: ["customer"] });
  const mergeContract = await createContract(db, { customerId: mergeCustomer.id, number: "E2E-2", fromDate: `${year}-01-01`, toDate: `${year}-12-31` });
  await db.insert(s.contractRates).values({ contractId: mergeContract.id, method: "route_fixed", routeId: route.id, price: "1800" });
  await setContractStatus(db, mergeContract.id, "active");
  const mergeVehicle = await createVehicle(db, { plate: E2E.mergePlate, chassis: "E2E-CH-2", odometer: 500 });
  const mergeDriver = await createDriver(db, { nameAr: "سائق الدمج", mobile: "0555000999", appLanguage: "ar" });
  await assignVehicle(db, { vehicleId: mergeVehicle.id, driverId: mergeDriver.id, fromDate: `${year}-01-01` });
  for (let k = 0; k < 2; k++) {
    const w = await createWaybill(db, { waybillDate: today, customerId: mergeCustomer.id, routeId: route.id, shipper: "مرسل الدمج", consignee: "مستلم الدمج", vehicleId: mergeVehicle.id, driverId: mergeDriver.id });
    await setWaybillStatus(db, w.id, "approved", { canOverride: true, overrideReason: "تجهيز اختبار الدمج" });
  }

  // شحنة معتمدة لعميل مستقل: تُحوَّل لفاتورة مسودة تُحذف ثم تُحذف الشحنة المعتمدة بخطوة واحدة (delete-shipment.spec.ts)
  const deleteCustomer = await createParty(db, { nameAr: E2E.deleteCustomer, roles: ["customer"] });
  const dw = await createWaybill(db, { waybillDate: today, customerId: deleteCustomer.id, routeId: route.id, shipper: "مرسل الحذف", consignee: "مستلم الحذف", vehicleId: mergeVehicle.id, driverId: mergeDriver.id });
  await setWaybillStatus(db, dw.id, "approved", { canOverride: true, overrideReason: "تجهيز اختبار الحذف" });

  // شركة ثانية ببيانات سرية: لا يجب أن تظهر لمستخدمي الكمال ولا العكس
  const tdb = drizzle(tenantClient(client), { schema: s }) as unknown as Db;
  await createTenant(client, tdb, { name: "شركة بيتا", slug: E2E.beta.code, trialDays: 15, adminName: "مدير بيتا", adminLogin: E2E.beta.login, adminPassword: E2E.beta.password });
  await runInTenant(`t_${E2E.beta.code}`, () => createParty(tdb, { nameAr: E2E.beta.secretCustomer, roles: ["customer"] }));

  await client.end();
  console.log("✓ قاعدة اختبارات المتصفح جاهزة");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
