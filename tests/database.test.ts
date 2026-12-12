// اختبارات تكامل على قاعدة PostgreSQL حقيقية. تعمل فقط عند ضبط TEST_DATABASE_URL،
// وتمسح تلك القاعدة بالكامل في البداية، فلا تشير بها إلى قاعدة التشغيل.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { newKeyPair } from "@/lib/zatca/der";
import { clearedQr, submitDocument } from "@/lib/zatca/service";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { closeYear, openYear, reopenYear, setPeriodStatus, yearClosePreview } from "@/lib/periods";
import postgres from "postgres";
import * as s from "@/db/schema";
import type { Db } from "@/db";
import { ensureAdminUser, seedReferenceData } from "@/lib/seed";
import { verifyPassword } from "@/lib/password";
import { createJournalEntry } from "@/lib/ledger";
import { getCompany, getInvoiceTemplate, invoiceReadiness, saveCompany, saveInvoiceTemplate } from "@/lib/company";
import { assertPlateFree, assignVehicle, createDriver, deleteDriver, updateDriver, createVehicle, driverOnDate, handoverVehicle, releaseAssignment } from "@/lib/fleet";
import { addCustomValue, checkCustomValue, customListOptions } from "@/lib/custom-lists";
import { splitCustom } from "@/data/custom-lists";
import { buildAlerts, markAlertsRead, withReadState } from "@/lib/alerts";
import { joinPlate, splitPlate } from "@/lib/plates";
import { addDocument, alertKindsFor, documentRows, saveOwnerDocumentFields, approveSubmission, blockingDocumentIssues, dailySummary, documentRegister, expiringDocuments, listSubmissions, ownerDocuments, rejectSubmission, submitRenewal, summaryText } from "@/lib/documents";
import { addSubAccount, assertNewAccountName } from "@/lib/accounts";
import { isSystemCostAccount } from "@/data/charge-cost-accounts";
import { activeContract, assertPartyUnique, createContract, createLocation, createParty, createRoute, priceTrip, setContractStatus } from "@/lib/operations";
import {
  createDirectInvoice,
  currentTrip,
  createInvoice,
  createReceipt,
  deleteInvoice,
  deletedInvoiceMessage,
  invoicingQueue,
  issueInvoice,
  listSalesInvoices,
  summarizeSalesInvoices,
  mergeInvoices,
  removeWaybillsFromDrafts,
  revertInvoice,
  revertReceipt,
  unmergeInvoice,
  updateDirectInvoice,
  updateDraftInvoice,
} from "@/lib/invoices";
import { parseDocFilter } from "@/lib/doc-filters";
import { createExpense, approveExpense, approveExpenseWith, createPayment, postPayment, paymentToInput, supplierOwedSar, createPurchaseInvoice, custodyAccountBalances, payableAccountFor, custodyBalances, deletePurchaseInvoice, listPurchaseInvoices, postPurchaseInvoice, updateDraftPurchase, updatePurchaseInvoiceDraft, rejectExpense, revertExpense, revertPayment, revertPurchaseInvoice, supplierBalances } from "@/lib/purchases";
import { addMaintenanceLines, linkOrderPurchaseInvoice, approveBreakdownRequest, approveMaintenanceOrder, completeMaintenanceOrder, createBreakdownRequest, createMaintenanceOrder, deleteMaintenanceOrder, planSchedule, rejectBreakdownRequest, revertMaintenanceOrder, reviewBreakdownRequest, savePlan, listOrders, orderDoc, updateDraftOrder, createOrdersFrom, listRequests, requestDoc, approveDriverMaintenance, driverMaintenanceRequests } from "@/lib/maintenance";
import { adjustPayrollLines, advanceCapHint, approvePayrollRun, bankTransferRows, createAdvance, createEmployee, createPayrollRun, deletePayrollRun, payAdvance, payPayrollEmployees, payrollRunBalances, payslipDoc, refreshPayrollRun, revertAdvance, revertPayrollPayment, revertPayrollRun, setPayrollLineExcluded, updateAdvance, updateEmployee } from "@/lib/payroll";
import { createViolation, deleteViolation, listViolations, payViolations, revertViolationPayment, violationSummary } from "@/lib/violations";
import { computePayrollLine, gosiRates, monthWorkDays } from "@/data/payroll";
import { accountLedger, balanceSheet, costCenterProfit, incomeStatement, previousRange, trialBalance, vatReturn } from "@/lib/reports";
import { alertCounts, cashFlow, financials, operations, periodRange, receivablesAging, vehicleProfit } from "@/lib/dashboard";
import { acceptTrip, createDriverExpense, createDriverLogin, linkUserToDriver, removeDriverLogin, resetDriverPassword, driverBalances, driverBreakdowns, driverForUser, driverTrips, isDriverOnly, nextStages, recordDriverStage, reportBreakdown, tripDetail, tripCustodySummary, undoDriverStage, updateDriverExpense, voidDriverExpense, driverExpenses } from "@/lib/driver-app";
import { driverNotifications, driverPulse, unreadCount, markNotificationsRead } from "@/lib/driver-notify";
import { lastOfficeEventId, officeEvents } from "@/lib/office-notify";
import { claimDailyJob, days, pushStage, sendDocumentAlerts } from "@/lib/doc-alerts";

import { driverCanSeeDocument, driverDocuments, driverTrailer } from "@/lib/driver-docs";
import { createHandover, handoverByAssignment, handoverDoc, handoverForEdit, handoverItemNames, itemsOfAssignment, saveHandoverEdit } from "@/lib/handovers";
import { cancelTripRequest, convertTripRequestTx, driverTripRequest, driverTripRequests, linkTripRequest, linkableWaybills, listTripRequests, recordRequestStage, rejectTripRequest, startTripRequest, undoRequestStage } from "@/lib/driver-trip-requests";
import { removePushSubscription, savePushSubscription, usersWithPermission } from "@/lib/push";
import { runImport } from "@/lib/importers";
import { applyAdvance, customerCredit, postReceipt } from "@/lib/receipts";
import { createNote, postNote, revertNote } from "@/lib/notes";
import { listCustomers } from "@/lib/customers";
import { countEntries, createManualEntry, deleteManualEntry, listEntries, postManualEntry, reclassCandidates, reclassify, revertManualEntry, updateManualEntry } from "@/lib/journal";
import { cashAccountFor, createCashAccount, listCashAccounts, normalizeIban } from "@/lib/banks";
import { withConfirmMode } from "@/lib/ledger";
import { NEG_CONFIRM } from "@/lib/neg-confirm";
import { statusCounts } from "@/lib/status-counts";
import { accountPickOptions } from "@/lib/account-options";
import { exportAllData } from "@/lib/export";
import { createTransfer, deleteTransfer } from "@/lib/transfers";
import { DEFAULT_ECL_RATES, deleteEcl, eclAging, eclCompute, postEcl, provisionBalance } from "@/lib/ecl";
import { addStatementLines, createStatement, deleteStatementLine, postLineAsExpense, setStatementStatus, statementDetail } from "@/lib/fuel-cards";
import { createPurchaseOrder, createPurchaseRequest, decideRequest, linkOrderInvoice, orderToInvoice, requestToOrderLines, setOrderStatus } from "@/lib/purchasing";
import { createQuotation, deleteQuotation, duplicateQuotation, listQuotations, parseQuoteFilter, quotationLinesFor, quotationToInvoice, setQuotationStatus, updateQuotationFromSheet } from "@/lib/quotations";
import { setupSteps } from "@/lib/setup";
import ExcelJS from "exceljs";
import { customerPhotos, getAttachment, listAttachments, saveDataUrl, setPhotoHidden } from "@/lib/attachments";
import { once, onceForOp } from "@/lib/once";
import { PAGE_SIZE, pageOf } from "@/lib/paging";
import * as rec from "@/lib/reconciliation";
import { accrualPreview, postRevenueAccrual, undoRevenueAccrual } from "@/lib/accruals";
import { averageCost, createProduct, updateProduct, createStockDoc, createWarehouse, listProducts, onHand, postStockDoc, productCard, revertStockDoc, saveCount, stockDoc } from "@/lib/inventory";
import { cancelClaim, claimMarksForDoc, claimOpenItems, claimTotals, customerClaimsHistory, listClaims, rejectClaimItem, saveClaim } from "@/lib/claims";
import { createAsset, deleteAsset, depreciationPreview, disposeAsset, lifeMonthsFrom, listAssets, runDepreciation, undoLastDepreciation } from "@/lib/assets";
import { IMPORT_SPECS } from "@/data/import-specs";
import * as hr from "@/lib/hr";
import * as platform from "@/lib/platform";
import { explainError, recentErrors, recordError } from "@/lib/error-log";
import { DRIVER_DICT } from "@/data/driver-i18n";
import { runInTenant, tenantClient } from "@/db/tenant";
import { parseForm, RECORDS } from "@/lib/records";
import { addExpense, addFuel, approvalHint, approvalIssues, approveWaybill, busyVehicleHint, createWaybill, deleteWaybill, invoiceSelectedWaybills, invoiceWaybillsNow, listWaybills, parseWaybillFilter, patchWaybill, recordStage, rejectWaybill, revertWaybill, saveTransportDoc, setWaybillStatus, updateWaybill, waybillDoc } from "@/lib/waybills";
import { sendTrip, unsendTrip, bulkTrips, invoiceTripIds } from "@/lib/trip-dispatch";
import { parseTransport } from "@/lib/transport-draft";
import { addTaxCode, matchTaxCode, setTaxCodeActive } from "@/lib/tax-codes";
import { addCustomerCharges, addWaybillCharge, parseChargeRows, removeWaybillCharge, unbilledCharges } from "@/lib/customer-charges";

const url = process.env.TEST_DATABASE_URL;
const YEAR = 2026;

describe.skipIf(!url)("قاعدة البيانات", () => {
  let client: ReturnType<typeof postgres>;
  let db: Db;
  const acc: Record<string, number> = {};
  let vehicleCc: number;

  beforeAll(async () => {
    client = postgres(url!, { max: 2, onnotice: () => {} });
    await client`drop schema if exists public cascade`;
    await client`drop schema if exists drizzle cascade`;
    await client`drop schema if exists platform cascade`;
    for (const r of await client`select nspname from pg_namespace where nspname like 't\\_%'`) await client.unsafe(`drop schema "${r.nspname}" cascade`);
    await client`create schema public`;
    db = drizzle(client, { schema: s }) as unknown as Db;
    await migrate(db, { migrationsFolder: "drizzle" });
    await seedReferenceData(db, YEAR);
    await seedReferenceData(db, YEAR); // التكرار آمن
    for (const a of await db.select().from(s.accounts)) acc[a.code] = a.id;
    const v = await createVehicle(db, { plate: "أ ب ج 1234", chassis: "CH-1" });
    vehicleCc = v.costCenterId;
  }, 60_000);

  afterAll(async () => {
    await client?.end();
  });

  it("زرعت شجرة الحسابات مرة واحدة مع الآباء", async () => {
    const rows = await db.select().from(s.accounts);
    expect(rows.length).toBe(117);
    expect(rows.filter((r) => r.parentId === null).length).toBe(7);
  });

  it("بيانات المنشأة: صف واحد، والرقم الضريبي والعنوان الوطني بقواعد الهيئة", async () => {
    expect((await getCompany(db)).nameAr).toBe("الكمال للنقليات");
    const base = { nameAr: "شركة الكمال", nameEn: null, vatNumber: null, crNumber: null, buildingNo: null, street: null, district: null, city: null, postalCode: null, additionalNo: null, phone: null, email: null, website: null, logo: null };
    await expect(saveCompany(db, { ...base, vatNumber: "123456789012345" })).rejects.toThrow("يبدأ بـ 3");
    await expect(saveCompany(db, { ...base, postalCode: "123" })).rejects.toThrow("5 أرقام");
    await expect(saveCompany(db, { ...base, logo: "data:text/html;base64,AAAA" })).rejects.toThrow("الشعار");
    await saveCompany(db, { ...base, vatNumber: "310123456700003", crNumber: "2050197412" });
    const c = await saveCompany(db, { ...base, nameAr: "  الكمال للنقليات  ", vatNumber: "310123456700003", city: "الدمام" });
    expect(c.nameAr).toBe("الكمال للنقليات");
    expect(await db.select().from(s.companyProfile)).toHaveLength(1);
    expect(invoiceReadiness(c).missing).toContain("الشعار");
  });

  it("قالب الفاتورة: صف واحد يُحفظ ويُقرأ مع الافتراضي", async () => {
    expect((await getInvoiceTemplate(db)).layout).toBe("classic");
    await expect(saveInvoiceTemplate(db, { showBank: true })).rejects.toThrow("اسم البنك");
    await saveInvoiceTemplate(db, { layout: "band", accent: "navy", terms: "السداد خلال 30 يوماً" });
    await saveInvoiceTemplate(db, { layout: "minimal", accent: "navy" });
    expect(await getInvoiceTemplate(db)).toMatchObject({ layout: "minimal", accent: "navy", terms: "", showQr: true });
    expect(await db.select().from(s.invoiceTemplate)).toHaveLength(1);
  });

  it("المركبة تنشئ مركز تكلفتها", async () => {
    const [cc] = await db.select().from(s.costCenters).where(eq(s.costCenters.id, vehicleCc));
    expect(cc.code).toBe("V-أ ب ج 1234");
    expect(cc.type).toBe("vehicle");
  });

  it("إعادة الزرع لا تمسح صلاحيات دور أساسي عدّلها مدير الشركة", async () => {
    const [acc] = await db.select().from(s.roles).where(eq(s.roles.key, "accountant"));
    await db.delete(s.rolePermissions).where(eq(s.rolePermissions.roleId, acc.id));
    await db.insert(s.rolePermissions).values({ roleId: acc.id, entity: "waybills", action: "view", scope: "all" });
    await seedReferenceData(db, YEAR);
    const after = await db.select().from(s.rolePermissions).where(eq(s.rolePermissions.roleId, acc.id));
    expect(after.map((p) => `${p.entity}:${p.action}`)).toEqual(["waybills:view"]);
    // دور بلا صلاحيات (شركة جديدة) يأخذ الافتراضية
    await db.delete(s.rolePermissions).where(eq(s.rolePermissions.roleId, acc.id));
    await seedReferenceData(db, YEAR);
    expect((await db.select().from(s.rolePermissions).where(eq(s.rolePermissions.roleId, acc.id))).length).toBeGreaterThan(5);
  });

  it("ينشئ مدير النظام مرة واحدة", async () => {
    const first = await ensureAdminUser(db, "admin", "secret-password");
    const second = await ensureAdminUser(db, "admin", "secret-password");
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
  });

  it("يرحّل قيداً متوازناً ويرقّمه", async () => {
    const e = await createJournalEntry(db, {
      entryDate: `${YEAR}-03-10`,
      description: "ديزل",
      post: true,
      lines: [
        { accountId: acc["5101"], debit: 500, costCenterId: vehicleCc },
        { accountId: acc["110101"], credit: 500 },
      ],
    });
    expect(e.number).toBe(`JE-${YEAR}-000001`);
    const [row] = await db.select().from(s.journalEntries).where(eq(s.journalEntries.id, e.id));
    expect(row.status).toBe("posted");
    expect(row.fiscalPeriodId).not.toBeNull();
  });

  it("قاعدة البيانات ترفض ترحيل قيد غير متوازن حتى لو تجاوز الكود التحقق", async () => {
    const [entry] = await db
      .insert(s.journalEntries)
      .values({ number: "T-1", entryDate: `${YEAR}-03-11` })
      .returning();
    await db.insert(s.journalLines).values([
      { entryId: entry.id, lineNo: 1, accountId: acc["110101"], debit: "100" },
      { entryId: entry.id, lineNo: 2, accountId: acc["3101"], credit: "90" },
    ]);
    await expect(
      db.update(s.journalEntries).set({ status: "posted" }).where(eq(s.journalEntries.id, entry.id)),
    ).rejects.toThrow();
  });

  it("يرفض الترحيل على حساب تجميعي", async () => {
    await expect(
      createJournalEntry(db, {
        entryDate: `${YEAR}-03-12`,
        post: true,
        lines: [
          { accountId: acc["1101"], debit: 10 },
          { accountId: acc["3101"], credit: 10 },
        ],
      }),
    ).rejects.toThrow();
  });

  it("يرفض تكلفة تشغيل بلا مركبة", async () => {
    await expect(
      createJournalEntry(db, {
        entryDate: `${YEAR}-03-12`,
        post: true,
        lines: [
          { accountId: acc["5101"], debit: 10 },
          { accountId: acc["110101"], credit: 10 },
        ],
      }),
    ).rejects.toThrow();
  });

  it("يرفض الدينار على صندوق الريال والعكس", async () => {
    await expect(
      createJournalEntry(db, {
        entryDate: `${YEAR}-03-12`,
        post: true,
        lines: [
          { accountId: acc["110103"], debit: 10 },
          { accountId: acc["3101"], credit: 10 },
        ],
      }),
    ).rejects.toThrow();
    const ok = await createJournalEntry(db, {
      entryDate: `${YEAR}-03-12`,
      post: true,
      lines: [
        { accountId: acc["110103"], debit: 100, currencyCode: "KWD", exchangeRate: 12.25 },
        { accountId: acc["3101"], credit: 1225 },
      ],
    });
    expect(ok.id).toBeGreaterThan(0);
  });

  it("القيد المرحّل لا يُعدَّل ولا يُحذف إلا بعد إرجاعه لمسودة", async () => {
    const e = await createJournalEntry(db, {
      entryDate: `${YEAR}-04-01`,
      post: true,
      lines: [
        { accountId: acc["110101"], debit: 50 },
        { accountId: acc["3101"], credit: 50 },
      ],
    });
    await expect(db.delete(s.journalEntries).where(eq(s.journalEntries.id, e.id))).rejects.toThrow();
    await expect(
      db.update(s.journalLines).set({ debit: "60" }).where(eq(s.journalLines.entryId, e.id)),
    ).rejects.toThrow();
    await db.update(s.journalEntries).set({ status: "draft" }).where(eq(s.journalEntries.id, e.id));
    await db.delete(s.journalEntries).where(eq(s.journalEntries.id, e.id));
    expect(await db.select().from(s.journalEntries).where(eq(s.journalEntries.id, e.id))).toHaveLength(0);
  });

  it("الفترة المقفلة تمنع الترحيل والإرجاع", async () => {
    const e = await createJournalEntry(db, {
      entryDate: `${YEAR}-05-05`,
      post: true,
      lines: [
        { accountId: acc["110101"], debit: 70 },
        { accountId: acc["3101"], credit: 70 },
      ],
    });
    await db
      .update(s.fiscalPeriods)
      .set({ status: "closed" })
      .where(eq(s.fiscalPeriods.month, 5));
    await expect(
      db.update(s.journalEntries).set({ status: "draft" }).where(eq(s.journalEntries.id, e.id)),
    ).rejects.toThrow();
    await expect(
      createJournalEntry(db, {
        entryDate: `${YEAR}-05-06`,
        post: true,
        lines: [
          { accountId: acc["110101"], debit: 1 },
          { accountId: acc["3101"], credit: 1 },
        ],
      }),
    ).rejects.toThrow();
  });

  it("إضافة حساب فرعي تجعل الأب تجميعياً وترفض أباً عليه قيود", async () => {
    const bank = await addSubAccount(db, acc["1102"], "بنك الراجحي");
    expect(bank.code).toBe("110201");
    const [parent] = await db.select().from(s.accounts).where(eq(s.accounts.id, acc["1102"]));
    expect(parent.isPostable).toBe(false);
    await expect(addSubAccount(db, acc["3101"], "فرعي")).rejects.toThrow();
  });

  describe("السائقون والإسناد والوثائق", () => {
    let vehicleId: number;
    let driverA: number;
    let driverB: number;

    beforeAll(async () => {
      const v = await createVehicle(db, { plate: "د هـ و 5678", chassis: "CH-2", odometer: 1000 });
      vehicleId = v.id;
    });

    it("السائق ينشئ موظفه وحساب رواتبه وحساب عهدته", async () => {
      const d = await createDriver(db, { nameAr: "سائق أول", mobile: "0500000010" });
      driverA = d.id;
      expect(d.payableAccountCode).toBe("210701");
      expect(d.custodyAccountCode).toBe("110501");
      const [emp] = await db.select().from(s.employees).where(eq(s.employees.id, d.employeeId));
      expect(emp.jobTitle).toBe("سائق");
      const [custodyParent] = await db.select().from(s.accounts).where(eq(s.accounts.code, "1105"));
      expect(custodyParent.isPostable).toBe(false);
      driverB = (await createDriver(db, { nameAr: "سائق ثانٍ" })).id;
    });

    it("مركبة واحدة لسائق واحد في نفس الوقت", async () => {
      await assignVehicle(db, { vehicleId, driverId: driverA, fromDate: `${YEAR}-06-01`, odometerStart: 1200 });
      await expect(assignVehicle(db, { vehicleId, driverId: driverB, fromDate: `${YEAR}-06-02` })).rejects.toThrow("مسندة");
      const [v] = await db.select().from(s.vehicles).where(eq(s.vehicles.id, vehicleId));
      expect(v.odometer).toBe(1200);
    });

    it("التسليم يغلق الإسناد ويحدّث العداد، ويُعرف من كان يقود في تاريخ معيّن", async () => {
      const [open] = await db.select().from(s.vehicleAssignments).where(eq(s.vehicleAssignments.driverId, driverA));
      await expect(
        releaseAssignment(db, { assignmentId: open.id, toDate: `${YEAR}-06-10`, odometerEnd: 1100 }),
      ).rejects.toThrow();
      await releaseAssignment(db, { assignmentId: open.id, toDate: `${YEAR}-06-10`, odometerEnd: 3500 });
      await assignVehicle(db, { vehicleId, driverId: driverB, fromDate: `${YEAR}-06-11` });
      const [v] = await db.select().from(s.vehicles).where(eq(s.vehicles.id, vehicleId));
      expect(v.odometer).toBe(3500);
      expect(await driverOnDate(db, vehicleId, `${YEAR}-06-05`)).toBe(driverA);
      expect(await driverOnDate(db, vehicleId, `${YEAR}-06-20`)).toBe(driverB);
      expect(await driverOnDate(db, vehicleId, `${YEAR}-05-20`)).toBeNull();
    });

    it("سجل الوثائق: التنبيه حسب أيام النوع، والتجديد، والناقص، والمقطورة", async () => {
      const types = await db.select().from(s.documentTypes);
      const code = (c: string) => types.find((t) => t.code === c)!.id;
      // التأمين ينبّه قبل 60 يوماً (الافتراضي)، والرخصة بعد 91 يوماً خارج المدة
      await addDocument(db, { documentTypeId: code("v_insurance"), owner: { kind: "vehicle", id: vehicleId }, expiryDate: `${YEAR}-08-20` });
      await addDocument(db, { documentTypeId: code("d_license"), owner: { kind: "driver", id: driverA }, expiryDate: `${YEAR}-09-30` });
      let due = await expiringDocuments(db, `${YEAR}-07-01`);
      expect(due.map((d) => d.type.code)).toEqual(["v_insurance"]);
      expect(due[0].owner).toBe("د هـ و 5678");
      // التجديد سجل جديد يُسقط تنبيه القديم ويبقيه في التاريخ
      await addDocument(db, { documentTypeId: code("v_insurance"), owner: { kind: "vehicle", id: vehicleId }, expiryDate: `${YEAR + 1}-08-20` });
      due = await expiringDocuments(db, `${YEAR}-07-01`);
      expect(due).toHaveLength(0);
      const docs = await ownerDocuments(db, "vehicle", vehicleId, `${YEAR}-07-01`);
      const ins = docs.find((d) => d.type.code === "v_insurance")!;
      expect(ins.state).toBe("valid");
      expect(ins.history).toHaveLength(1);
      // الاستمارة إلزامية ولم تُسجَّل: ناقصة؛ والتأمين الخليجي اختياري: غير مُدخل
      expect(docs.find((d) => d.type.code === "v_registration")!.state).toBe("missing");
      expect(docs.find((d) => d.type.code === "v_gcc_insurance")!.state).toBe("none");
      const reg = (await documentRegister(db, `${YEAR}-07-01`)).find((r) => r.kind === "vehicle" && r.id === vehicleId)!;
      expect(reg.counts.valid).toBe(1);
      expect(reg.counts.missing).toBeGreaterThan(3);
      // نوع الوثيقة يجب أن يناسب صاحبها، والشركة بلا صاحب
      await expect(addDocument(db, { documentTypeId: code("d_license"), owner: { kind: "vehicle", id: vehicleId }, expiryDate: `${YEAR}-01-01` })).rejects.toThrow();
      await expect(addDocument(db, { documentTypeId: code("t_registration"), owner: { kind: "trailer", id: vehicleId }, expiryDate: `${YEAR}-01-01` })).rejects.toThrow("رأس");
      const { row } = await addDocument(db, { documentTypeId: code("c_cr"), owner: { kind: "company", id: 0 }, expiryDate: `${YEAR}-07-05` });
      expect([row.vehicleId, row.driverId, row.employeeId, row.partyId]).toEqual([null, null, null, null]);
      expect((await expiringDocuments(db, `${YEAR}-07-01`)).map((d) => d.owner)).toEqual(["الشركة"]);
      await db.delete(s.fleetDocuments).where(eq(s.fleetDocuments.id, row.id));
    });

    it("خانات الوثائق في نافذة الصاحب: إضافة، تصحيح، تجديد", async () => {
      const types = await db.select().from(s.documentTypes);
      const fit = types.find((t) => t.code === "v_inspection")!.id;
      const owner = { kind: "vehicle" as const, id: vehicleId };
      const form = (f: Record<string, string>) => {
        const d = new FormData();
        for (const [k, v] of Object.entries(f)) d.set(`doc.${fit}.${k}`, v);
        return d;
      };
      const mine = () => db.select().from(s.fleetDocuments).where(and(eq(s.fleetDocuments.vehicleId, vehicleId), eq(s.fleetDocuments.documentTypeId, fit)));
      // خانات فارغة لا تُنشئ شيئاً
      await db.transaction((tx) => saveOwnerDocumentFields(tx, owner, form({ number: "", issue: "", expiry: "" })));
      expect(await mine()).toHaveLength(0);
      const nums = await db.transaction((tx) => saveOwnerDocumentFields(tx, owner, form({ number: "F-1", issue: `${YEAR}-01-01`, expiry: `${YEAR}-12-31` })));
      expect(nums.get("v_inspection")).toBe("F-1");
      let docs = await mine();
      expect(docs).toHaveLength(1);
      const first = docs[0].id;
      // نفس الانتهاء ورقم مختلف: تصحيح لنفس الوثيقة
      await db.transaction((tx) => saveOwnerDocumentFields(tx, owner, form({ current: String(first), number: "F-1B", issue: `${YEAR}-01-01`, expiry: `${YEAR}-12-31` })));
      docs = await mine();
      expect(docs.map((d) => d.number)).toEqual(["F-1B"]);
      // انتهاء جديد: تجديد بسجل جديد وتبقى السابقة
      await db.transaction((tx) => saveOwnerDocumentFields(tx, owner, form({ current: String(first), number: "", issue: "", expiry: `${YEAR + 1}-12-31` })));
      docs = await mine();
      expect(docs).toHaveLength(2);
      expect(docs.find((d) => d.id !== first)!.number).toBe("F-1B");
      // أخطاء واضحة باسم الوثيقة
      await expect(db.transaction((tx) => saveOwnerDocumentFields(tx, owner, form({ issue: `${YEAR}-05-01`, expiry: `${YEAR}-01-01` })))).rejects.toThrow("الإصدار بعد");
      await expect(db.transaction((tx) => saveOwnerDocumentFields(tx, { kind: "driver", id: driverA }, form({ current: String(first), expiry: `${YEAR}-06-01` })))).rejects.toThrow();
      await db.delete(s.fleetDocuments).where(and(eq(s.fleetDocuments.vehicleId, vehicleId), eq(s.fleetDocuments.documentTypeId, fit)));
    });
  });

  describe("العملاء والمسارات والعقود", () => {
    it("المسار دولي إذا اختلفت الدولتان، والعقد يسعّر الرحلة", async () => {
      const countries = await db.select().from(s.locations);
      const sa = countries.find((c) => c.countryCode === "SA")!;
      const kw = countries.find((c) => c.countryCode === "KW")!;
      const dammam = await createLocation(db, { parentId: sa.id, nameAr: "الدمام" });
      const riyadh = await createLocation(db, { parentId: sa.id, nameAr: "الرياض" });
      const kuwait = await createLocation(db, { parentId: kw.id, nameAr: "مدينة الكويت" });
      expect(dammam.level).toBe("city");
      expect(kuwait.countryCode).toBe("KW");
      const local = await createRoute(db, { fromLocationId: dammam.id, toLocationId: riyadh.id, distanceKm: 400, driverCommission: 150 });
      const intl = await createRoute(db, { fromLocationId: dammam.id, toLocationId: kuwait.id, distanceKm: 450 });
      expect(local.isInternational).toBe(false);
      expect(intl.isInternational).toBe(true);

      const supplierOnly = await createParty(db, { nameAr: "مورد", roles: ["supplier"] });
      await expect(
        createContract(db, { customerId: supplierOnly.id, number: "X", fromDate: `${YEAR}-01-01`, toDate: `${YEAR}-12-31` }),
      ).rejects.toThrow("ليست عميلاً");

      const customer = await createParty(db, { nameAr: "شركة المراعي", roles: ["customer"] });
      const c1 = await createContract(db, { customerId: customer.id, number: "C-1", fromDate: `${YEAR}-01-01`, toDate: `${YEAR}-12-31` });
      await expect(setContractStatus(db, c1.id, "active")).rejects.toThrow("بند تسعير");
      await db.insert(s.contractRates).values({ contractId: c1.id, method: "route_fixed", routeId: local.id, price: "2800" });
      await setContractStatus(db, c1.id, "active");

      const c2 = await createContract(db, { customerId: customer.id, number: "C-2", fromDate: `${YEAR}-06-01`, toDate: `${YEAR + 1}-05-31` });
      await db.insert(s.contractRates).values({ contractId: c2.id, method: "route_fixed", routeId: local.id, price: "2900" });
      await expect(setContractStatus(db, c2.id, "active")).rejects.toThrow("تتداخل");

      expect((await activeContract(db, customer.id, `${YEAR}-03-01`))?.number).toBe("C-1");
      expect(await activeContract(db, customer.id, `${YEAR + 1}-03-01`)).toBeNull();
      const price = await priceTrip(db, customer.id, `${YEAR}-03-01`, { routeId: local.id });
      expect(price?.amount).toBe(2800);
      expect(await priceTrip(db, customer.id, `${YEAR}-03-01`, { routeId: intl.id })).toBeNull();

      await expect(
        db.insert(s.contractRates).values({ contractId: c1.id, method: "per_km_vehicle_type", price: "2" }),
      ).rejects.toThrow();
    });
  });

  describe("الشحنة", () => {
    const D = `${YEAR}-08-05`;
    let customerId: number;
    let routeId: number;
    let vehicle: { id: number; costCenterId: number };
    let driver: { id: number; payableAccountId: number; custodyAccountId: number };
    let stationId: number;
    let carrierId: number;
    let firstId: number;

    const linesOf = async (entryId: number) => {
      const rows = await db.select({ l: s.journalLines, code: s.accounts.code }).from(s.journalLines).innerJoin(s.accounts, eq(s.accounts.id, s.journalLines.accountId)).where(eq(s.journalLines.entryId, entryId));
      return rows.map(({ l, code }) => ({ code, debit: Number(l.debitBase), credit: Number(l.creditBase), cc: l.costCenterId, party: l.partyId, driver: l.driverId, waybill: l.waybillId, account: l.accountId }));
    };

    beforeAll(async () => {
      const [sa] = await db.select().from(s.locations).where(eq(s.locations.countryCode, "SA"));
      const jeddah = await createLocation(db, { parentId: sa.id, nameAr: "جدة" });
      const makkah = await createLocation(db, { parentId: sa.id, nameAr: "مكة" });
      routeId = (await createRoute(db, { fromLocationId: jeddah.id, toLocationId: makkah.id, distanceKm: 90, driverCommission: 200 })).id;
      customerId = (await createParty(db, { nameAr: "شركة النخيل", roles: ["customer"] })).id;
      const c = await createContract(db, { customerId, number: "C-9", fromDate: `${YEAR}-01-01`, toDate: `${YEAR}-12-31`, creditLimit: 5000 });
      await db.insert(s.contractRates).values({ contractId: c.id, method: "route_fixed", routeId, price: "3000" });
      await setContractStatus(db, c.id, "active");
      stationId = (await createParty(db, { nameAr: "محطة ساسكو", roles: ["fuel_station"] })).id;
      carrierId = (await createParty(db, { nameAr: "ناقل الشمال", roles: ["carrier"] })).id;
      vehicle = await createVehicle(db, { plate: "ر س ت 999", chassis: "CH-9", odometer: 4000 });
      const d = await createDriver(db, { nameAr: "سائق الشحنات" });
      const [emp] = await db.select().from(s.employees).where(eq(s.employees.id, d.employeeId));
      driver = { id: d.id, payableAccountId: emp.payableAccountId!, custodyAccountId: d.custodyAccountId };
      await assignVehicle(db, { vehicleId: vehicle.id, driverId: d.id, fromDate: `${YEAR}-08-01` });
    });

    it("تأخذ السائق المسند والسعر من العقد والعمولة من المسار", async () => {
      const w = await createWaybill(db, { waybillDate: D, customerId, routeId, shipper: "مصنع جدة", consignee: "مستودع مكة", vehicleId: vehicle.id });
      firstId = w.id;
      expect(w.number).toBe(`WB-${YEAR}-000001`);
      expect(w.driverId).toBe(driver.id);
      expect(Number(w.amount)).toBe(3000);
      expect(Number(w.driverCommission)).toBe(200);
      expect(w.execution).toBe("fleet");
      await expect(createWaybill(db, { waybillDate: D, customerId, routeId, shipper: "أ", consignee: "ب", vehicleId: vehicle.id, carrierId })).rejects.toThrow("لا الاثنين");
      // المقطورة (السطحة) أصل مستقل: تُختار في حقلها، ولا تكون هي «المركبة»
      const trailer = await createVehicle(db, { plate: "سطحة 77", chassis: "TRL-77", assetKind: "trailer" });
      await expect(updateWaybill(db, w.id, { trailerId: vehicle.id })).rejects.toThrow("ليست مقطورة");
      await updateWaybill(db, w.id, { trailerId: trailer.id });
      expect((await db.select().from(s.waybills).where(eq(s.waybills.id, w.id)))[0].trailerId).toBe(trailer.id);
      await expect(createWaybill(db, { waybillDate: D, customerId, routeId, shipper: "أ", consignee: "ب", vehicleId: trailer.id })).rejects.toThrow("مقطورة");
    });

    it("المراحل تغيّر الحالة وتسجل العداد", async () => {
      await recordStage(db, firstId, "loading", { odometer: 5000 });
      let [w] = await db.select().from(s.waybills).where(eq(s.waybills.id, firstId));
      expect(w.status).toBe("in_transit");
      expect(w.odometerStart).toBe(5000);
      await recordStage(db, firstId, "delivery", { odometer: 5090 });
      [w] = await db.select().from(s.waybills).where(eq(s.waybills.id, firstId));
      expect(w.status).toBe("delivered");
      expect(w.odometerEnd).toBe(5090);
    });

    it("الاعتماد يرحّل قيد التكلفة على المركبة: الديزل حسب مصدره، والعمولة لراتب السائق، والمصاريف من العهدة", async () => {
      await addFuel(db, firstId, { source: "custody", amount: 400, vatAmount: 60, liters: 200 });
      await addFuel(db, firstId, { source: "station_credit", partyId: stationId, amount: 300 });
      const [loading] = await db.select().from(s.chargeTypes).where(eq(s.chargeTypes.nameAr, "تحميل"));
      await addExpense(db, firstId, { chargeTypeId: loading.id, amount: 100 });

      const { entry } = await approveWaybill(db, firstId, { userId: undefined });
      expect(entry).not.toBeNull();
      const [je] = await db.select().from(s.journalEntries).where(eq(s.journalEntries.id, entry!.id));
      expect(je.status).toBe("posted");
      expect(je.sourceType).toBe("waybill");
      const lines = await linesOf(entry!.id);
      const sum = (f: (l: (typeof lines)[number]) => boolean, k: "debit" | "credit") => lines.filter(f).reduce((a, l) => a + l[k], 0);
      expect(sum(() => true, "debit")).toBe(1060);
      expect(sum(() => true, "credit")).toBe(1060);
      expect(sum((l) => l.code === "5101", "debit")).toBe(700);
      expect(sum((l) => l.code === "1108", "debit")).toBe(60);
      expect(sum((l) => l.code === "5102", "debit")).toBe(200);
      expect(sum((l) => l.code === "5104", "debit")).toBe(100);
      expect(sum((l) => l.account === driver.custodyAccountId, "credit")).toBe(560);
      expect(sum((l) => l.account === driver.payableAccountId, "credit")).toBe(200);
      expect(lines.find((l) => l.code === "2103")).toMatchObject({ credit: 300, party: stationId });
      expect(lines.filter((l) => l.code.startsWith("5")).every((l) => l.cc === vehicle.costCenterId && l.driver === driver.id)).toBe(true);
      expect(lines.every((l) => l.waybill === firstId)).toBe(true);
      const [v] = await db.select().from(s.vehicles).where(eq(s.vehicles.id, vehicle.id));
      expect(v.odometer).toBe(5090);
      await expect(addFuel(db, firstId, { source: "custody", amount: 1 })).rejects.toThrow("معتمدة");
    });

    it("تجاوز الحد الائتماني يمنع الاعتماد إلا بصلاحية وسبب", async () => {
      const w = await createWaybill(db, { waybillDate: D, customerId, routeId, shipper: "أ", consignee: "ب", vehicleId: vehicle.id });
      await expect(approveWaybill(db, w.id)).rejects.toThrow("الحد الائتماني");
      await expect(approveWaybill(db, w.id, { canOverride: true })).rejects.toThrow("سبب التجاوز");
      await approveWaybill(db, w.id, { canOverride: true, overrideReason: "موافقة المدير العام" });
      const [row] = await db.select().from(s.waybills).where(eq(s.waybills.id, w.id));
      expect(row.status).toBe("approved");
      expect(row.overrideReason).toBe("موافقة المدير العام");
    });

    it("الوثيقة المانعة المنتهية تمنع الاعتماد والإسناد، والدولية في الرحلات الدولية فقط", async () => {
      const types = await db.select().from(s.documentTypes);
      const code = (c: string) => types.find((t) => t.code === c)!.id;
      const reg = await addDocument(db, { documentTypeId: code("v_registration"), owner: { kind: "vehicle", id: vehicle.id }, expiryDate: "2020-01-01" });
      const gcc = await addDocument(db, { documentTypeId: code("v_gcc_insurance"), owner: { kind: "vehicle", id: vehicle.id }, expiryDate: "2020-01-01" });
      const w = await createWaybill(db, { waybillDate: D, customerId, routeId, shipper: "أ", consignee: "ب", vehicleId: vehicle.id });
      const docs = (await approvalIssues(db, w)).filter((i) => i.code === "documents");
      expect(docs.map((d) => d.message)).toEqual([expect.stringContaining("رخصة السير")]);
      expect(await blockingDocumentIssues(db, [{ kind: "vehicle", id: vehicle.id }], D, true)).toHaveLength(2);
      await expect(assignVehicle(db, { vehicleId: vehicle.id, driverId: driver.id, fromDate: D })).rejects.toThrow("رخصة السير");
      // التجديد يرفع المنع
      await addDocument(db, { documentTypeId: code("v_registration"), owner: { kind: "vehicle", id: vehicle.id }, expiryDate: `${YEAR + 2}-01-01` });
      expect((await approvalIssues(db, w)).some((i) => i.code === "documents")).toBe(false);
      await deleteWaybill(db, w.id, { reason: "اختبار" });
      expect([reg.row.vehicleId, gcc.row.vehicleId]).toEqual([vehicle.id, vehicle.id]);
      await db.delete(s.fleetDocuments).where(eq(s.fleetDocuments.vehicleId, vehicle.id));
    });

    it("السائق يرفع الوثيقة المجددة، والمكتب يعتمدها فتصبح الحالية بصورتها، أو يرفضها بسبب", async () => {
      const types = await db.select().from(s.documentTypes);
      const code = (c: string) => types.find((t) => t.code === c)!.id;
      const photo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
      const me = { id: driver.id, vehicle: { id: vehicle.id } };
      await expect(submitRenewal(db, me, { documentTypeId: code("v_registration"), photo: null })).rejects.toThrow("صورة");
      await expect(submitRenewal(db, me, { documentTypeId: code("c_cr"), photo })).rejects.toThrow();
      await expect(submitRenewal(db, { ...me, vehicle: null }, { documentTypeId: code("v_registration"), photo })).rejects.toThrow();
      const sub = await submitRenewal(db, me, { documentTypeId: code("v_registration"), number: "R-1", expiryDate: `${YEAR + 1}-06-30`, photo });
      // رفع الوثيقة يصل فوراً لمن يملك تعديل سجل الوثائق
      const [ev] = await officeEvents(db, { isAdmin: true, rows: [] }, 1);
      expect(ev.text).toContain("رفع وثيقة");
      expect(ev.href).toBe("/fleet-documents/submissions");
      expect(await officeEvents(db, { isAdmin: false, rows: [{ entity: "fleet_documents", action: "view", scope: "all" }] })).toHaveLength(0);
      const [pending] = await listSubmissions(db, { status: "pending" });
      expect(pending.sub.id).toBe(sub.id);
      expect(pending.attachmentId).not.toBeNull();
      expect((await dailySummary(db, D)).pending).toBe(1);

      const doc = await approveSubmission(db, sub.id, { expiryDate: `${YEAR + 1}-07-01` });
      expect(doc).toMatchObject({ vehicleId: vehicle.id, number: "R-1", expiryDate: `${YEAR + 1}-07-01` });
      const reg = (await ownerDocuments(db, "vehicle", vehicle.id, D)).find((r) => r.type.code === "v_registration")!;
      expect(reg.current?.doc.id).toBe(doc.id);
      expect(reg.current?.attachmentId).toBe(pending.attachmentId);
      await expect(approveSubmission(db, sub.id, {})).rejects.toThrow("مسبقاً");

      const lic = await submitRenewal(db, me, { documentTypeId: code("d_license"), photo });
      await expect(rejectSubmission(db, lic.id, " ")).rejects.toThrow("سبب");
      await rejectSubmission(db, lic.id, "الصورة غير واضحة");
      // الاعتماد والرفض يصلان للسائق (الثغرة 2)
      const kinds = (await driverNotifications(db, driver.id)).map((n) => n.kind);
      expect(kinds.slice(0, 2)).toEqual(["doc_rejected", "doc_approved"]);
      expect((await driverNotifications(db, driver.id))[0].body).toContain("الصورة غير واضحة");
      const [mine] = await listSubmissions(db, { driverId: driver.id });
      expect(mine.sub).toMatchObject({ status: "rejected", reviewNote: "الصورة غير واضحة" });

      const sum = await dailySummary(db, D);
      expect(sum.pending).toBe(0);
      expect(summaryText(sum, "الكمال")).toContain("ملخص الوثائق اليومي – الكمال");

      // التأمين الطبي يصل للسائق ملف PDF: يُقبل ويصل للاعتماد ثم ينتقل للوثيقة
      const pdf = `data:application/pdf;base64,${Buffer.from("%PDF-1.4 test").toString("base64")}`;
      const med = await submitRenewal(db, me, { documentTypeId: code("d_medical_insurance"), expiryDate: `${YEAR + 1}-03-31`, photo: pdf });
      const [medSub] = await listSubmissions(db, { status: "pending" });
      expect(medSub).toMatchObject({ attachmentMime: "application/pdf" });
      const medDoc = await approveSubmission(db, med.id, {});
      expect(medDoc).toMatchObject({ driverId: driver.id, expiryDate: `${YEAR + 1}-03-31` });
      const medRow = (await ownerDocuments(db, "driver", driver.id, D)).find((r) => r.type.code === "d_medical_insurance")!;
      expect(medRow.current?.attachmentId).toBe(medSub.attachmentId);
      await db.delete(s.fleetDocuments).where(eq(s.fleetDocuments.id, medDoc.id));
      await db.delete(s.documentSubmissions);
      await db.delete(s.fleetDocuments).where(eq(s.fleetDocuments.vehicleId, vehicle.id));
    });

    it("صور الرحلة: العميل يرى صور المراحل فقط، والمخفية لا تظهر", async () => {
      const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
      const load = (await saveDataUrl(db, { entity: "waybills", entityId: firstId, kind: "other", dataUrl: png }))!;
      const pod = (await saveDataUrl(db, { entity: "waybills", entityId: firstId, kind: "pod", dataUrl: png }))!;
      const fuel = (await saveDataUrl(db, { entity: "waybills", entityId: firstId, kind: "fuel_receipt", dataUrl: png }))!;
      expect((await waybillDoc(db, firstId))!.photos.map((p) => p.id)).toEqual([load, pod]);
      await setPhotoHidden(db, firstId, pod, true);
      expect((await customerPhotos(db, [firstId])).map((p) => p.id)).toEqual([load]);
      // إيصال الوقود داخلي لا يُخفى ولا يظهر، وصورة شحنة أخرى لا تُعدَّل من هنا
      await expect(setPhotoHidden(db, firstId, fuel, true)).rejects.toThrow();
      await expect(setPhotoHidden(db, firstId + 999, load, true)).rejects.toThrow();
      await setPhotoHidden(db, firstId, pod, false);
      expect(await customerPhotos(db, [firstId])).toHaveLength(2);
      await db.delete(s.attachments).where(inArray(s.attachments.id, [load, pod, fuel]));
    });

    it("الإرجاع لمسودة يلغي القيد", async () => {
      const [before] = await db.select().from(s.waybills).where(eq(s.waybills.id, firstId));
      await revertWaybill(db, firstId);
      const [after] = await db.select().from(s.waybills).where(eq(s.waybills.id, firstId));
      expect(after.status).toBe("delivered");
      expect(after.journalEntryId).toBeNull();
      expect(await db.select().from(s.journalEntries).where(eq(s.journalEntries.id, before.journalEntryId!))).toHaveLength(0);
    });

    it("الناقل الخارجي: تكلفته على مركز الناقلين ودائنة للناقل", async () => {
      const w = await createWaybill(db, { waybillDate: D, customerId, routeId, shipper: "أ", consignee: "ب", carrierId, carrierCost: 1500, amount: 1 });
      expect(Number(w.driverCommission)).toBe(0);
      const { entry } = await approveWaybill(db, w.id, { canOverride: true, overrideReason: "اختبار" });
      const lines = await linesOf(entry!.id);
      const [ext] = await db.select().from(s.costCenters).where(eq(s.costCenters.code, "EXT"));
      expect(lines.find((l) => l.code === "5105")).toMatchObject({ debit: 1500, cc: ext.id, party: carrierId });
      expect(lines.find((l) => l.code === "2102")).toMatchObject({ credit: 1500, party: carrierId });
    });

    it("بلا عقد ساري لا تُعتمد، والرفض يعيدها مع السبب، والمسودة تُحذف مع سجل", async () => {
      const other = await createParty(db, { nameAr: "عميل بلا عقد", roles: ["customer"] });
      const w = await createWaybill(db, { waybillDate: D, customerId: other.id, routeId, shipper: "أ", consignee: "ب", vehicleId: vehicle.id });
      expect(w.priceNote).toBe("لا يوجد عقد ساري");
      await expect(approveWaybill(db, w.id)).rejects.toThrow("لا يوجد عقد ساري");
      // الاعتماد من القائمة يُرفض قبل أي تغيير: تبقى مسودة بلا مراحل
      await expect(setWaybillStatus(db, w.id, "approved", { canOverride: true })).rejects.toThrow("اكتب سبب التجاوز");
      const [still] = await db.select().from(s.waybills).where(eq(s.waybills.id, w.id));
      expect(still.status).toBe("draft");
      expect(await db.select().from(s.tripStages).where(eq(s.tripStages.waybillId, w.id))).toHaveLength(0);
      await rejectWaybill(db, w.id, "صورة العداد غير واضحة");
      await expect(approveWaybill(db, w.id, { canOverride: true, overrideReason: "x" })).rejects.toThrow("مرفوضة");
      await deleteWaybill(db, w.id, { reason: "مكررة" });
      const logs = await db.select().from(s.deletionLog).where(eq(s.deletionLog.entityId, String(w.id)));
      expect(logs[0].entity).toBe("waybill");
    });

    it("عداد الوصول عند الاعتماد يحدّث المركبة والصيانة الدورية بالكيلومتر", async () => {
      const [{ km: startKm }] = await db.select({ km: s.vehicles.odometer }).from(s.vehicles).where(eq(s.vehicles.id, vehicle.id));
      const plan = await savePlan(db, { vehicleId: vehicle.id, type: "consumable", title: "زيت بالكيلومتر", intervalKm: 10000, lastDoneKm: 100000 });
      await expect(savePlan(db, { vehicleId: vehicle.id, type: "consumable", title: "بلا مدة" })).rejects.toThrow("الأيام أو المسافة");
      await expect(savePlan(db, { vehicleId: vehicle.id, type: "consumable", title: "قصيرة", intervalKm: 50 })).rejects.toThrow("بين 100");
      await db.update(s.vehicles).set({ odometer: 105000 }).where(eq(s.vehicles.id, vehicle.id));
      const byKm = async () => (await planSchedule(db, D)).find((p) => p.id === plan.id)!;
      expect(await byKm()).toMatchObject({ days: null, dueKm: 110000, kmLeft: 5000, state: "ok" });

      const w = await createWaybill(db, { waybillDate: D, customerId, routeId, shipper: "أ", consignee: "ب", vehicleId: vehicle.id });
      await updateWaybill(db, w.id, { odometerStart: 105000 });
      await expect(approveWaybill(db, w.id, { canOverride: true, overrideReason: "اختبار", odometerEnd: 104000 })).rejects.toThrow("أقل من عداد البداية");
      await approveWaybill(db, w.id, { canOverride: true, overrideReason: "اختبار", odometerEnd: 109500 });
      expect((await db.select({ km: s.waybills.odometerEnd }).from(s.waybills).where(eq(s.waybills.id, w.id)))[0].km).toBe(109500);
      expect(await byKm()).toMatchObject({ kmLeft: 500, state: "soon" });
      expect((await alertCounts(db, D)).plansDue).toBeGreaterThanOrEqual(1);

      // إكمال أمر الخطة يسجّل عداد آخر تنفيذ فيبدأ العد من جديد
      const [no] = await createOrdersFrom(db, { plans: [plan.id] }, { orderDate: D });
      const [order] = await db.select().from(s.maintenanceOrders).where(eq(s.maintenanceOrders.number, no));
      await db.update(s.maintenanceOrders).set({ status: "approved" }).where(eq(s.maintenanceOrders.id, order.id));
      await completeMaintenanceOrder(db, order.id, { completedDate: D, odometer: 110200 });
      expect(await byKm()).toMatchObject({ lastDoneKm: 110200, dueKm: 120200, kmLeft: 10000, state: "ok" });

      await db.delete(s.maintenanceOrders).where(eq(s.maintenanceOrders.id, order.id));
      await db.delete(s.maintenancePlans).where(eq(s.maintenancePlans.id, plan.id));
      await revertWaybill(db, w.id);
      await setWaybillStatus(db, w.id, "draft");
      await deleteWaybill(db, w.id, { reason: "اختبار العداد" });
      await db.update(s.vehicles).set({ odometer: startKm, status: "active" }).where(eq(s.vehicles.id, vehicle.id));
    });

    it("الفاتورة التجميعية: سطر لكل شحنة ومصاريفها المحمّلة، والإيراد والضريبة عند الإصدار", async () => {
      const [waiting] = await db.select().from(s.chargeTypes).where(eq(s.chargeTypes.nameAr, "انتظار"));
      await addExpense(db, firstId, { chargeTypeId: waiting.id, amount: 200, billTo: "customer" });
      await approveWaybill(db, firstId, { canOverride: true, overrideReason: "حد ائتماني مؤقت" });
      const queue = await invoicingQueue(db);
      expect(queue.find((q) => q.customerId === customerId)?.count).toBe(3);

      const inv = await createInvoice(db, { customerId, invoiceDate: `${YEAR}-08-31` });
      // المسودة برقم مسودة، والرقم الرسمي عند الاعتماد
      expect(inv.number).toBe(`DRF-${YEAR}-000001`);
      const lines = await db.select().from(s.salesInvoiceLines).where(eq(s.salesInvoiceLines.invoiceId, inv.id));
      expect(lines.filter((l) => l.kind === "waybill")).toHaveLength(3);
      expect(lines.filter((l) => l.kind === "expense").map((l) => Number(l.amount))).toEqual([200]);
      let [row] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, inv.id));
      expect(Number(row.subtotal)).toBe(6201);
      expect(Number(row.vatTotal)).toBe(930.15);
      expect(Number(row.total)).toBe(7131.15);
      expect(row.dueDate).toBe(`${YEAR}-09-30`);
      await expect(createInvoice(db, { customerId, invoiceDate: `${YEAR}-08-31` })).rejects.toThrow("لا توجد شحنات");

      const entry = await issueInvoice(db, inv.id);
      expect(entry.invoiceNumber).toBe(`INV-${YEAR}-000001`);
      const jl = await linesOf(entry.id);
      const sum = (code: string, k: "debit" | "credit") => jl.filter((l) => l.code === code).reduce((a, l) => a + l[k], 0);
      expect(Math.round(sum("1103", "debit") * 100) / 100).toBe(7131.15);
      expect(sum("4101", "credit")).toBe(6001);
      // المصروف على العميل ذمة مستردة: يُقفل 1114 ولا إيراد (لا هامش فوق التكلفة)
      expect(sum("4104", "credit")).toBe(0);
      expect(sum("1114", "credit")).toBe(200);
      expect(Math.round(sum("2109", "credit") * 100) / 100).toBe(930.15);
      expect(jl.filter((l) => l.code === "4101").every((l) => l.cc !== null && l.party === customerId)).toBe(true);
      const [w] = await db.select().from(s.waybills).where(eq(s.waybills.id, firstId));
      expect(w.status).toBe("invoiced");

      await revertInvoice(db, inv.id);
      const [w2] = await db.select().from(s.waybills).where(eq(s.waybills.id, firstId));
      expect(w2.status).toBe("approved");
      // المُرجعة لمسودة تحتفظ برقمها الرسمي ولا تُحذف حفاظاً على التسلسل
      [row] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, inv.id));
      expect(row.number).toBe(`INV-${YEAR}-000001`);
      await expect(deleteInvoice(db, inv.id, { reason: "تجربة" })).rejects.toThrow("رقماً رسمياً");
      await issueInvoice(db, inv.id);
      [row] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, inv.id));
      expect([row.status, row.number]).toEqual(["issued", `INV-${YEAR}-000001`]);
    });

    it("قائمة الفواتير بالبحث والفلترة، وتعديل المسودة من الورقة بقواعدها", async () => {
      const today = `${YEAR}-10-17`;
      const f = (sp: Record<string, string>) => parseDocFilter(sp, ["draft", "issued"], today);
      const [inv] = await listSalesInvoices(db, f({ q: "النخيل" }));
      expect(inv?.i.number).toBe(`INV-${YEAR}-000001`);
      expect(inv.waybills).toBe(3);
      expect(await listSalesInvoices(db, f({ status: "draft" }))).toHaveLength(0);
      expect(await listSalesInvoices(db, f({ pay: "overdue" }))).toHaveLength(1);
      expect(await listSalesInvoices(db, f({ period: "month" }))).toHaveLength(0);
      await expect(updateDraftInvoice(db, inv.i.id, { notes: "x" })).rejects.toThrow("مُصدرة");

      await revertInvoice(db, inv.i.id);
      await updateDraftInvoice(db, inv.i.id, { invoiceDate: `${YEAR}-09-01`, notes: "  دفعة أغسطس " });
      let [row] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, inv.i.id));
      expect([row.invoiceDate, row.dueDate, row.notes, Number(row.total)]).toEqual([`${YEAR}-09-01`, `${YEAR}-10-01`, "دفعة أغسطس", 7131.15]);
      await expect(updateDraftInvoice(db, inv.i.id, { invoiceDate: `${YEAR}-01-01` })).rejects.toThrow("قبل الشحنة");
      await expect(updateDraftInvoice(db, inv.i.id, { dueDate: `${YEAR}-08-01` })).rejects.toThrow("الاستحقاق قبل");
      await expect(updateDraftInvoice(db, inv.i.id, { invoiceDate: `${YEAR + 1}-01-02` })).rejects.toThrow("سنة أخرى");
      await updateDraftInvoice(db, inv.i.id, { invoiceDate: `${YEAR}-08-31`, dueDate: `${YEAR}-09-30`, notes: "" });
      await issueInvoice(db, inv.i.id);
      [row] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, inv.i.id));
      expect([row.status, row.invoiceDate, row.dueDate, row.notes]).toEqual(["issued", `${YEAR}-08-31`, `${YEAR}-09-30`, null]);
    });

    it("سند القبض يرحّل ويُخصص على أقدم فاتورة، ويمنع إرجاع الفاتورة المسددة", async () => {
      const [inv] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.customerId, customerId));
      const r1 = await createReceipt(db, { receiptDate: `${YEAR}-09-05`, customerId, amount: 5000, method: "transfer", cashAccountId: acc["110101"], collector: "أحمد", post: true });
      let [row] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, inv.id));
      expect(Number(row.paidAmount)).toBe(5000);
      await createReceipt(db, { receiptDate: `${YEAR}-09-06`, customerId, amount: 3000, method: "cash", cashAccountId: acc["110101"], post: true });
      [row] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, inv.id));
      expect(Number(row.paidAmount)).toBe(7131.15);
      await expect(revertInvoice(db, inv.id)).rejects.toThrow("دفعات سداد");
      await revertReceipt(db, r1.id);
      [row] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, inv.id));
      expect(Number(row.paidAmount)).toBe(2131.15);
      await expect(createReceipt(db, { receiptDate: `${YEAR}-09-06`, customerId, amount: 1, method: "cash", cashAccountId: acc["1101"] })).rejects.toThrow("تفصيلياً");
    });

    it("فروق العملة المحققة: تحصيل فاتورة بالدينار بسعر أعلى ربح على 7103، وإرجاع السند يلغيه", async () => {
      const [inv] = await db
        .insert(s.salesInvoices)
        .values({ number: `INV-FX-1`, invoiceDate: `${YEAR}-09-01`, dueDate: `${YEAR}-09-30`, customerId, currencyCode: "KWD", exchangeRate: "12.2", subtotal: "1000", total: "1000", status: "issued" })
        .returning();
      const r = await createReceipt(db, { receiptDate: `${YEAR}-09-10`, customerId, amount: 1000, currencyCode: "KWD", exchangeRate: 12.3, method: "transfer", cashAccountId: acc["110103"], invoiceId: inv.id, post: true });
      const [rc] = await db.select().from(s.receipts).where(eq(s.receipts.id, r.id));
      const lines = await db
        .select({ code: s.accounts.code, d: s.journalLines.debitBase, c: s.journalLines.creditBase })
        .from(s.journalLines)
        .innerJoin(s.accounts, eq(s.accounts.id, s.journalLines.accountId))
        .where(eq(s.journalLines.entryId, rc.journalEntryId!));
      const fx = lines.find((l) => l.code === "7103");
      expect(Number(fx?.c)).toBe(100);
      const ar = lines.filter((l) => l.code === "1103").reduce((t, l) => t + Number(l.c) - Number(l.d), 0);
      expect(Math.round(ar * 100) / 100).toBe(12200);
      await revertReceipt(db, r.id);
      await db.delete(s.salesInvoices).where(eq(s.salesInvoices.id, inv.id));
    });

    it("إقفال السنة: ينقل صافي الربح إلى 3103، ويقفل الأشهر، ولا يظهر في قائمة الدخل، ويُلغى", async () => {
      const Y = YEAR - 3;
      await openYear(db, Y);
      const [other] = await db.select().from(s.accounts).where(eq(s.accounts.code, "4201"));
      await createJournalEntry(db, { entryDate: `${Y}-06-01`, post: true, lines: [{ accountId: acc["110101"], debit: 500 }, { accountId: other.id, credit: 500 }] });
      expect(await yearClosePreview(db, Y)).toEqual({ lines: 1, net: 500 });
      const { net } = await closeYear(db, Y);
      expect(net).toBe(500);
      const inc = await incomeStatement(db, { from: `${Y}-01-01`, to: `${Y}-12-31` });
      expect(inc.current.net).toBe(500);
      const bs = await balanceSheet(db, `${Y}-12-31`);
      expect(bs.sections.find((x) => x.key === "equity")?.lines.find((l) => l.code === "3103")?.amount).toBe(500);
      expect(bs.difference).toBe(0);
      await expect(createJournalEntry(db, { entryDate: `${Y}-07-01`, post: true, lines: [{ accountId: acc["110101"], debit: 1 }, { accountId: other.id, credit: 1 }] })).rejects.toThrow();
      const [p] = await db.select().from(s.fiscalPeriods).where(and(eq(s.fiscalPeriods.year, Y), eq(s.fiscalPeriods.month, 3)));
      await expect(setPeriodStatus(db, p.id, "open")).rejects.toThrow("ألغِ إقفال السنة");
      await reopenYear(db, Y);
      expect(await yearClosePreview(db, Y)).toEqual({ lines: 1, net: 500 });
    });

    it("اللوحة الرئيسية: الإيراد والتكلفة من القيود المرحّلة، وربحية المركبة، وأعمار الذمم والتنبيهات", async () => {
      const range = periodRange("month", `${YEAR}-08-31`);
      const fin = await financials(db, range);
      expect(fin.current).toEqual({ revenue: 6001, directCost: 2700, gross: 3301, admin: 0, net: 3301 });
      expect(fin.costs.find((c) => c.key === "fuel")?.amount).toBe(700);
      expect(fin.costs.find((c) => c.key === "carriers")?.amount).toBe(1500);
      const ops = await operations(db, range.from, range.to);
      expect(ops).toMatchObject({ trips: 3, carrier: 1, km: 270, liters: 200, fuelCost: 700, byStatus: { invoiced: 3 } });
      const [truck, ext] = await vehicleProfit(db, range.from, range.to);
      expect(truck).toMatchObject({ vehicleId: vehicle.id, revenue: 6000, cost: 1200, fuel: 700, trips: 2, profit: 4800 });
      expect(ext).toMatchObject({ vehicleId: null, cost: 1500, trips: 1 });
      expect(await receivablesAging(db, `${YEAR}-10-17`)).toMatchObject({ overdueCount: 1, d30: 5000, notDue: 0 });
      expect(await alertCounts(db, `${YEAR}-10-17`)).toMatchObject({ overdue: 1, toApprove: 0, toInvoice: 0, kwdRateDate: null });
    });

    it("فاتورة الورشة: الصيانة على مركز تكلفة المركبة، وضريبة المدخلات، ودائنة لحساب الورش", async () => {
      const workshopId = (await createParty(db, { nameAr: "ورشة الخليج", roles: ["workshop"] })).id;
      const [maint] = await db.select().from(s.accounts).where(eq(s.accounts.code, "5107"));
      await expect(
        createPurchaseInvoice(db, { supplierId: workshopId, supplierInvoiceNo: "W-1", invoiceDate: `${YEAR}-08-20`, lines: [{ accountId: maint.id, description: "تغيير زيت", amount: 800, vatRate: 15 }] }),
      ).rejects.toThrow("يتطلب مركبة");
      await expect(
        createPurchaseInvoice(db, { supplierId: customerId, supplierInvoiceNo: "X", invoiceDate: `${YEAR}-08-20`, lines: [{ accountId: maint.id, description: "x", amount: 1, vehicleId: vehicle.id }] }),
      ).rejects.toThrow("ليست مورداً");
      const inv = await createPurchaseInvoice(db, {
        supplierId: workshopId,
        supplierInvoiceNo: "W-1",
        invoiceDate: `${YEAR}-08-20`,
        lines: [
          { accountId: maint.id, vehicleId: vehicle.id, description: "تغيير زيت", amount: 800, vatRate: 15 },
          { accountId: maint.id, vehicleId: vehicle.id, description: "شغل يد", amount: 200 },
        ],
      });
      expect(inv.number).toBe(`PI-${YEAR}-000001`);
      expect([Number(inv.subtotal), Number(inv.vatTotal), Number(inv.total)]).toEqual([1000, 120, 1120]);
      expect(inv.dueDate).toBe(`${YEAR}-09-19`);
      await expect(createPurchaseInvoice(db, { supplierId: workshopId, supplierInvoiceNo: "W-1", invoiceDate: `${YEAR}-08-21`, lines: [{ accountId: maint.id, vehicleId: vehicle.id, description: "x", amount: 1 }] })).rejects.toThrow("مسجلة مسبقاً");

      const entry = await postPurchaseInvoice(db, inv.id);
      const jl = await linesOf(entry.id);
      const sum = (code: string, k: "debit" | "credit") => jl.filter((l) => l.code === code).reduce((a, l) => a + l[k], 0);
      expect(sum("5107", "debit")).toBe(1000);
      expect(jl.filter((l) => l.code === "5107").every((l) => l.cc === vehicle.costCenterId)).toBe(true);
      expect(sum("1108", "debit")).toBe(120);
      expect(sum("2104", "credit")).toBe(1120);
      expect((await supplierBalances(db)).find((b) => b.id === workshopId)?.balance).toBe(1120);

      // الورقة: المرحّلة لا تُعدّل، والمسودة تقبل رقمها وتاريخها بلا تكرار
      await expect(updateDraftPurchase(db, inv.id, { notes: "x" })).rejects.toThrow("مرحّلة");
      const draft = await createPurchaseInvoice(db, { supplierId: workshopId, supplierInvoiceNo: "W-2", invoiceDate: `${YEAR}-08-22`, lines: [{ accountId: maint.id, vehicleId: vehicle.id, description: "فلتر", amount: 50 }] });
      await expect(updateDraftPurchase(db, draft.id, { supplierInvoiceNo: "W-1" })).rejects.toThrow("مسجلة مسبقاً");
      await updateDraftPurchase(db, draft.id, { supplierInvoiceNo: "W-2b", invoiceDate: `${YEAR}-08-25` });
      const [found] = await listPurchaseInvoices(db, parseDocFilter({ q: "w-2B" }, ["draft", "posted"], `${YEAR}-08-31`));
      expect([found?.i.id, found.i.invoiceDate, found.i.dueDate, found.firstLine]).toEqual([draft.id, `${YEAR}-08-25`, `${YEAR}-09-24`, "فلتر"]);
      await deletePurchaseInvoice(db, draft.id, { reason: "اختبار" });

      // سداد جزئي ثم كامل، والإرجاع ممنوع بعد السداد
      const p1 = await createPayment(db, { paymentDate: `${YEAR}-09-01`, kind: "supplier", partyId: workshopId, amount: 500, method: "transfer", cashAccountId: acc["110101"], post: true });
      let [row] = await db.select().from(s.purchaseInvoices).where(eq(s.purchaseInvoices.id, inv.id));
      expect(Number(row.paidAmount)).toBe(500);
      await expect(revertPurchaseInvoice(db, inv.id)).rejects.toThrow("سندات صرف");
      await createPayment(db, { paymentDate: `${YEAR}-09-02`, kind: "supplier", partyId: workshopId, amount: 700, method: "cash", cashAccountId: acc["110101"], post: true });
      [row] = await db.select().from(s.purchaseInvoices).where(eq(s.purchaseInvoices.id, inv.id));
      expect(Number(row.paidAmount)).toBe(1120);
      expect((await supplierBalances(db)).find((b) => b.id === workshopId)?.balance).toBe(-80);
      // الإرجاع يلغي تخصيص السند الأول فقط؛ الثاني خُصص منه 620 والباقي 80 دفعة مقدمة
      await revertPayment(db, p1.id);
      [row] = await db.select().from(s.purchaseInvoices).where(eq(s.purchaseInvoices.id, inv.id));
      expect(Number(row.paidAmount)).toBe(620);
    });

    it("سداد الناقل يخفض رصيده المسجل من الشحنات، وصرف العهدة يرفع رصيد السائق", async () => {
      const before = (await supplierBalances(db)).find((b) => b.id === carrierId)?.balance ?? 0;
      expect(before).toBeGreaterThan(0);
      const p = await createPayment(db, { paymentDate: `${YEAR}-09-03`, kind: "supplier", partyId: carrierId, amount: 500, method: "transfer", cashAccountId: acc["110101"], post: true });
      const jl = await linesOf(p.journalEntryId ?? (await db.select().from(s.payments).where(eq(s.payments.id, p.id)))[0].journalEntryId!);
      expect(jl.find((l) => l.code === "2102")).toMatchObject({ debit: 500, party: carrierId });
      expect((await supplierBalances(db)).find((b) => b.id === carrierId)?.balance).toBe(before - 500);

      const custody = async () => (await custodyBalances(db)).find((c) => c.id === driver.id)!.balance;
      const c0 = await custody();
      await createPayment(db, { paymentDate: `${YEAR}-09-03`, kind: "custody", driverId: driver.id, amount: 1000, method: "cash", cashAccountId: acc["110101"], post: true });
      expect(await custody()).toBe(c0 + 1000);
    });

    it("المصروف من العهدة: معلّق حتى الاعتماد، ثم مدين على المركبة ودائن على عهدة السائق", async () => {
      const [tolls] = await db.select().from(s.accounts).where(eq(s.accounts.code, "5106"));
      const [office] = await db.select().from(s.accounts).where(eq(s.accounts.code, "6109"));
      const custody = async () => (await custodyBalances(db)).find((c) => c.id === driver.id)!.balance;
      const c0 = await custody();
      const e = await createExpense(db, { expenseDate: `${YEAR}-09-04`, payer: "driver_custody", waybillId: firstId, accountId: tolls.id, description: "رسوم طريق", amount: 100, vatAmount: 15 });
      expect(e).toMatchObject({ status: "pending", driverId: driver.id, vehicleId: vehicle.id, costCenterId: vehicle.costCenterId });
      expect(await custody()).toBe(c0);
      const entry = await approveExpense(db, e.id);
      const jl = await linesOf(entry.id);
      expect(jl.find((l) => l.code === "5106")).toMatchObject({ debit: 100, cc: vehicle.costCenterId, driver: driver.id, waybill: firstId });
      expect(jl.find((l) => l.code === "1108")).toMatchObject({ debit: 15 });
      expect(await custody()).toBe(c0 - 115);
      await revertExpense(db, e.id);
      expect(await custody()).toBe(c0);
      await rejectExpense(db, e.id, "بلا إيصال");
      const [r] = await db.select().from(s.expenses).where(eq(s.expenses.id, e.id));
      expect(r).toMatchObject({ status: "rejected", rejectReason: "بلا إيصال" });

      await expect(createExpense(db, { expenseDate: `${YEAR}-09-04`, payer: "cash", accountId: office.id, description: "ضيافة", amount: 50 })).rejects.toThrow("صندوقاً");
      await expect(createExpense(db, { expenseDate: `${YEAR}-09-04`, payer: "cash", cashAccountId: acc["110101"], accountId: acc["110101"], description: "x", amount: 50 })).rejects.toThrow("ليس حساب تكلفة");
      const cashExp = await createExpense(db, { expenseDate: `${YEAR}-09-04`, payer: "cash", cashAccountId: acc["110101"], accountId: office.id, description: "ضيافة", amount: 50, approve: true });
      expect(cashExp.number).toMatch(/^EX-/);
    });

    it("طلب العطل: المشرف يعتمد ما دون الحد، وما فوقه ينتظر المدير، ويتحول إلى أمر صيانة", async () => {
      const small = await createBreakdownRequest(db, { vehicleId: vehicle.id, driverId: driver.id, reportDate: `${YEAR}-09-10`, description: "تسريب زيت", estimatedCost: 800 });
      expect(small).toMatchObject({ number: `BR-${YEAR}-000001`, status: "pending_supervisor" });
      expect((await reviewBreakdownRequest(db, small.id, { limit: 5000 })).status).toBe("approved");
      const big = await createBreakdownRequest(db, { vehicleId: vehicle.id, reportDate: `${YEAR}-09-10`, description: "عمرة مكينة" });
      await expect(reviewBreakdownRequest(db, big.id)).rejects.toThrow("التكلفة التقديرية");
      expect((await reviewBreakdownRequest(db, big.id, { estimatedCost: 18000, limit: 5000 })).status).toBe("pending_approval");
      // المحوّل للمدير يصل لمن يملك اعتماد الصيانة فقط (الثغرة 4)
      const approver = { isAdmin: false, rows: [{ entity: "maintenance", action: "approve", scope: "all" as const }] };
      expect((await officeEvents(db, approver, 1))[0].text).toContain(`${big.number} يحتاج اعتماد المدير`);
      expect((await officeEvents(db, { isAdmin: false, rows: [{ entity: "maintenance", action: "view", scope: "all" }] })).some((e) => e.text.includes(big.number))).toBe(false);
      await expect(createMaintenanceOrder(db, { vehicleId: vehicle.id, orderDate: `${YEAR}-09-11`, type: "mechanical", provider: "internal", breakdownRequestId: big.id })).rejects.toThrow("غير معتمد");
      await approveBreakdownRequest(db, big.id);
      await rejectBreakdownRequest(db, big.id, "يؤجل للعام القادم");
      const [r] = await db.select().from(s.breakdownRequests).where(eq(s.breakdownRequests.id, big.id));
      expect(r.status).toBe("rejected");

      const order = await createMaintenanceOrder(db, { vehicleId: vehicle.id, orderDate: `${YEAR}-09-11`, type: "mechanical", provider: "internal", breakdownRequestId: small.id });
      const [r2] = await db.select().from(s.breakdownRequests).where(eq(s.breakdownRequests.id, small.id));
      expect(r2.status).toBe("in_progress");
      await deleteMaintenanceOrder(db, order.id, { reason: "أُدخل خطأ" });
      const [r3] = await db.select().from(s.breakdownRequests).where(eq(s.breakdownRequests.id, small.id));
      expect(r3.status).toBe("approved");
    });

    it("أمر الصيانة الخارجي: بند إلزامي، قيد على المركبة دائن للورشة، والمركبة في الصيانة حتى الإكمال", async () => {
      const ws = (await createParty(db, { nameAr: "ورشة الصيانة السريعة", roles: ["workshop"] })).id;
      const plan = await savePlan(db, { vehicleId: vehicle.id, type: "consumable", title: "تغيير زيت", intervalDays: 30, lastDoneDate: `${YEAR}-08-01` });
      expect((await planSchedule(db, `${YEAR}-09-05`)).find((p) => p.id === plan.id)).toMatchObject({ due: `${YEAR}-08-31`, days: -5 });

      const o = await createMaintenanceOrder(db, { vehicleId: vehicle.id, orderDate: `${YEAR}-09-12`, type: "consumable", provider: "external", supplierId: ws, supplierInvoiceNo: "Q-77", planId: plan.id, odometer: 4500 });
      // رقم فاتورة الورشة لا يتكرر لنفس الورشة على أمر آخر (ملاحظة العميل التجريبي 33)
      await expect(createMaintenanceOrder(db, { vehicleId: vehicle.id, orderDate: `${YEAR}-09-12`, type: "consumable", provider: "external", supplierId: ws, supplierInvoiceNo: "Q-77" })).rejects.toThrow("على أمر الصيانة");
      await expect(approveMaintenanceOrder(db, o.id)).rejects.toThrow("بنداً واحداً");
      await addMaintenanceLines(db, o.id, [
        { kind: "part", description: "زيت مكينة", quantity: 4, unitPrice: 75 },
        { kind: "part", description: "فلتر", unitPrice: 60 },
        { kind: "labor", description: "أجرة", unitPrice: 100, vatRate: 0 },
      ]);
      const [row] = await db.select().from(s.maintenanceOrders).where(eq(s.maintenanceOrders.id, o.id));
      expect([Number(row.subtotal), Number(row.vatTotal), Number(row.total)]).toEqual([460, 54, 514]);

      const entry = await approveMaintenanceOrder(db, o.id);
      const jl = await linesOf(entry!.id);
      expect(jl.filter((l) => l.code === "5107").reduce((a, l) => a + l.debit, 0)).toBe(460);
      expect(jl.filter((l) => l.code === "5107").every((l) => l.cc === vehicle.costCenterId)).toBe(true);
      expect(jl.filter((l) => l.code === "1108").reduce((a, l) => a + l.debit, 0)).toBe(54);
      expect(jl.filter((l) => l.code === "2104").reduce((a, l) => a + l.credit, 0)).toBe(514);
      let [v] = await db.select().from(s.vehicles).where(eq(s.vehicles.id, vehicle.id));
      expect(v.status).toBe("maintenance");
      await expect(createPurchaseInvoice(db, { supplierId: ws, supplierInvoiceNo: "Q-77", invoiceDate: `${YEAR}-09-12`, lines: [{ accountId: jl[0].account, vehicleId: vehicle.id, description: "x", amount: 1 }] })).rejects.toThrow("أمر الصيانة");

      await revertMaintenanceOrder(db, o.id);
      [v] = await db.select().from(s.vehicles).where(eq(s.vehicles.id, vehicle.id));
      expect(v.status).toBe("active");
      await approveMaintenanceOrder(db, o.id);
      await completeMaintenanceOrder(db, o.id, { completedDate: `${YEAR}-09-13`, odometer: 6000 });
      [v] = await db.select().from(s.vehicles).where(eq(s.vehicles.id, vehicle.id));
      expect(v).toMatchObject({ status: "active", odometer: 6000 });
      expect((await planSchedule(db, `${YEAR}-09-13`)).find((p) => p.id === plan.id)).toMatchObject({ lastDoneDate: `${YEAR}-09-13`, due: `${YEAR}-10-13` });
    });

    it("الورشة الداخلية: القطع من الصندوق، والإطارات على حسابها", async () => {
      const o = await createMaintenanceOrder(db, { vehicleId: vehicle.id, orderDate: `${YEAR}-09-14`, type: "tires", provider: "internal" });
      // بند ليس من المخزون بلا سعر يُرفض بدل أن يُحفظ بصفر
      await expect(addMaintenanceLines(db, o.id, [{ kind: "labor", description: "أجرة", unitPrice: null }])).rejects.toThrow("إلزامي");
      await addMaintenanceLines(db, o.id, [{ kind: "part", description: "إطار", quantity: 2, unitPrice: 900 }]);
      await expect(approveMaintenanceOrder(db, o.id)).rejects.toThrow("الصندوق");
      const entry = await approveMaintenanceOrder(db, o.id, { cashAccountId: acc["110101"] });
      const jl = await linesOf(entry!.id);
      expect(jl.find((l) => l.code === "5108")).toMatchObject({ debit: 1800, cc: vehicle.costCenterId });
      expect(jl.filter((l) => l.code === "110101").reduce((a, l) => a + l.credit, 0)).toBe(2070);
      await completeMaintenanceOrder(db, o.id, { completedDate: `${YEAR}-09-14` });
    });

    it("أمر صيانة لجهة مسجلة ناقلاً يُقيد دين ورشة على 2104 لا 2102، وحساب البطاقة المختار يبقى أولاً (ملاحظة المختبر 2026-12-04)", async () => {
      const carrierShop = (await createParty(db, { nameAr: "ناقل يصلح أيضاً", roles: ["carrier"] })).id;
      const o = await createMaintenanceOrder(db, { vehicleId: vehicle.id, orderDate: `${YEAR}-09-15`, type: "mechanical", provider: "external", supplierId: carrierShop, supplierInvoiceNo: "C-1" });
      await addMaintenanceLines(db, o.id, [{ kind: "labor", description: "أجرة", unitPrice: 200, vatRate: 0 }]);
      const jl = await linesOf((await approveMaintenanceOrder(db, o.id))!.id);
      expect(jl.filter((l) => l.code === "2104").reduce((a, l) => a + l.credit, 0)).toBe(200);
      expect(jl.some((l) => l.code === "2102")).toBe(false);
      await revertMaintenanceOrder(db, o.id);
      // الجهة نفسها في سند صرف أو فاتورة مورد تبقى على حسب دورها
      const [c] = await db.select({ code: s.accounts.code }).from(s.accounts).where(eq(s.accounts.id, await payableAccountFor(db, carrierShop)));
      expect(c.code).toBe("2102");
      await db.update(s.parties).set({ payableCode: "2101" }).where(eq(s.parties.id, carrierShop));
      const jl2 = await linesOf((await approveMaintenanceOrder(db, o.id))!.id);
      expect(jl2.filter((l) => l.code === "2101").reduce((a, l) => a + l.credit, 0)).toBe(200);
      await revertMaintenanceOrder(db, o.id);
    });

    it("سند صرف لمورد بأكثر من المستحق يسأل قبل الحفظ بالفرق، وبالموافقة يُحفظ (ملاحظة المختبر 2026-12-04)", async () => {
      const sup = (await createParty(db, { nameAr: "مورد اختبار الزيادة", roles: ["supplier"] })).id;
      const [maint] = await db.select().from(s.accounts).where(eq(s.accounts.code, "5107"));
      await createPurchaseInvoice(db, { supplierId: sup, supplierInvoiceNo: "OV-1", invoiceDate: `${YEAR}-09-15`, lines: [{ accountId: maint.id, vehicleId: vehicle.id, description: "قطعة", amount: 300 }], post: true });
      await createJournalEntry(db, { entryDate: `${YEAR}-09-15`, description: "تمويل الصندوق للاختبار", post: true, lines: [{ accountId: acc["110101"], debit: 2000 }, { accountId: acc["3101"], credit: 2000 }] });
      expect(await supplierOwedSar(db, sup)).toBe(300);
      const pay = (amount: number) => createPayment(db, { paymentDate: `${YEAR}-09-16`, kind: "supplier", partyId: sup, amount, method: "transfer", cashAccountId: acc["110101"], post: true });
      const err = await withConfirmMode("ask", () => pay(450)).catch((e: Error) => e.message);
      expect(err).toContain(NEG_CONFIRM);
      expect(err).toContain("المستحق للمورد «مورد اختبار الزيادة» الآن 300.00");
      expect(err).toContain("الفرق 150.00");
      expect(err).toContain("-150.00");
      expect(await supplierOwedSar(db, sup)).toBe(300);
      // ما لا يزيد على المستحق لا يسأل، والموافقة تحفظ الزيادة دفعة مقدمة
      await withConfirmMode("ask", () => pay(100));
      await withConfirmMode("yes", () => pay(350));
      expect(await supplierOwedSar(db, sup)).toBe(-150);
      // المسودة ثم الترحيل من القائمة يسألان أيضاً
      const draft = await createPayment(db, { paymentDate: `${YEAR}-09-16`, kind: "supplier", partyId: sup, amount: 10, method: "cash", cashAccountId: acc["110101"] });
      await expect(withConfirmMode("ask", () => postPayment(db, draft.id))).rejects.toThrow(NEG_CONFIRM);
      await withConfirmMode("yes", () => postPayment(db, draft.id));
    });

    it("بطاقة الموارد البشرية تعكس رصيد العهد في الدفتر ومنه عهدة الرحلة من سندات الصرف (ملاحظة المختبر 2026-12-04)", async () => {
      const before = (await hr.hrDashboard(db, `${YEAR}-09-30`)).custody;
      await createPayment(db, { paymentDate: `${YEAR}-09-17`, kind: "custody", driverId: driver.id, amount: 250, method: "cash", cashAccountId: acc["110101"], post: true });
      const after = (await hr.hrDashboard(db, `${YEAR}-09-30`)).custody;
      const r2 = (x: number) => Math.round(x * 100) / 100;
      expect(r2(after.ledger - before.ledger)).toBe(250);
      expect(r2(after.ledgerDrivers - before.ledgerDrivers)).toBe(250);
      expect(after.open).toBe(before.open);
      const [{ total }] = (await db.execute(sql`select coalesce(sum(l.debit_base - l.credit_base), 0)::float8 as total from journal_lines l join journal_entries e on e.id = l.entry_id and e.status = 'posted' join accounts a on a.id = l.account_id where a.code like '1105%'`)) as unknown as { total: number }[];
      expect(after.ledger).toBe(r2(Number(total)));
    });

    it("أمر صيانة مربوط بفاتورة مورد مرحّلة لا يقيد ديناً ثانياً للورشة (قرار أحمد 2026-12-04)", async () => {
      const shop = (await createParty(db, { nameAr: "ورشة بفاتورة مسجلة", roles: ["workshop"] })).id;
      const other = (await createParty(db, { nameAr: "مورد آخر للربط", roles: ["supplier"] })).id;
      const [maint] = await db.select().from(s.accounts).where(eq(s.accounts.code, "5107"));
      const pi = await createPurchaseInvoice(db, { supplierId: shop, supplierInvoiceNo: "WS-77", invoiceDate: `${YEAR}-09-18`, lines: [{ accountId: maint.id, vehicleId: vehicle.id, description: "إصلاح", amount: 500 }], post: true });
      const otherPi = await createPurchaseInvoice(db, { supplierId: other, supplierInvoiceNo: "OT-1", invoiceDate: `${YEAR}-09-18`, lines: [{ accountId: maint.id, vehicleId: vehicle.id, description: "قطعة", amount: 50 }], post: true });
      const draftPi = await createPurchaseInvoice(db, { supplierId: shop, supplierInvoiceNo: "WS-78", invoiceDate: `${YEAR}-09-18`, lines: [{ accountId: maint.id, vehicleId: vehicle.id, description: "مسودة", amount: 10 }] });
      const owedBefore = await supplierOwedSar(db, shop);
      const base = { vehicleId: vehicle.id, orderDate: `${YEAR}-09-18`, type: "mechanical" as const, provider: "external" as const, supplierId: shop };
      await expect(createMaintenanceOrder(db, { ...base, purchaseInvoiceId: otherPi.id })).rejects.toThrow("لمورد آخر");
      await expect(createMaintenanceOrder(db, { ...base, purchaseInvoiceId: draftPi.id })).rejects.toThrow("غير مرحّلة");
      const o = await createMaintenanceOrder(db, { ...base, purchaseInvoiceId: pi.id, supplierInvoiceNo: "WS-77" });
      await expect(createMaintenanceOrder(db, { ...base, purchaseInvoiceId: pi.id })).rejects.toThrow("مربوطة مسبقاً");
      await addMaintenanceLines(db, o.id, [{ kind: "labor", description: "أجرة الإصلاح", unitPrice: 500, vatRate: 0 }]);
      expect(await approveMaintenanceOrder(db, o.id)).toBeNull();
      const [row] = await db.select().from(s.maintenanceOrders).where(eq(s.maintenanceOrders.id, o.id));
      expect(row.status).toBe("approved");
      expect(row.journalEntryId).toBeNull();
      expect(row.supplierInvoiceNo).toBeNull();
      // ذمة الورشة = الفاتورة وحدها، لا 1,000
      expect(await supplierOwedSar(db, shop)).toBe(owedBefore);
      // الفاتورة تحمل تكلفة الأمر: لا تُرجع حتى يُرجع الأمر
      await expect(revertPurchaseInvoice(db, pi.id)).rejects.toThrow("أرجع الأمر لمسودة");
      await revertMaintenanceOrder(db, o.id);
      await revertPurchaseInvoice(db, pi.id);
      await expect(approveMaintenanceOrder(db, o.id)).rejects.toThrow("غير مرحّلة");
      await expect(deletePurchaseInvoice(db, pi.id, { reason: "اختبار" })).rejects.toThrow("افصلها من الأمر");
      // فك الربط يعيد الأمر لقيده العادي على 2104
      await linkOrderPurchaseInvoice(db, o.id, null);
      const jl = await linesOf((await approveMaintenanceOrder(db, o.id))!.id);
      expect(jl.filter((l) => l.code === "2104").reduce((a, l) => a + l.credit, 0)).toBe(500);
      await revertMaintenanceOrder(db, o.id);
    });

    it("عدد كل حالة لتبويبات قوائم الموارد البشرية (ملاحظة المختبر 2026-12-04)", async () => {
      const counts = await statusCounts(db, s.employeeAdvances, s.employeeAdvances.status);
      const rows = await db.select({ st: s.employeeAdvances.status }).from(s.employeeAdvances);
      for (const k of ["pending", "paid", "settled"]) expect(counts[k] ?? 0).toBe(rows.filter((r) => r.st === k).length);
    });
    it("المسير: الأساسي والبدلات على المركبة أو الإدارة، والتأمينات ونهاية الخدمة والسلف، والعمولات تُصرف ولا تُقيد مرتين", async () => {
      const staff = await createEmployee(db, { nameAr: "محاسب الرواتب", hireDate: "2020-01-01", basicSalary: 8000, housingAllowance: 2000, allowances: 500, isSaudi: true, iban: "SA03 8000 0000 6080 1016 7519" });
      expect(staff.iban).toBe("SA0380000000608010167519");
      await expect(createEmployee(db, { nameAr: "آيبان خطأ", iban: "123" })).rejects.toThrow("الآيبان");
      const [drvRow] = await db.select().from(s.drivers).where(eq(s.drivers.id, driver.id));
      await updateEmployee(db, drvRow.employeeId, { basicSalary: 3000, housingAllowance: 750, hireDate: `${YEAR}-01-01` });

      const adv = await createAdvance(db, { employeeId: drvRow.employeeId, advanceDate: `${YEAR}-08-10`, amount: 1000, installment: 400, writtenConsent: true });
      await expect(createAdvance(db, { employeeId: drvRow.employeeId, advanceDate: `${YEAR}-08-10`, amount: 100, installment: 200 })).rejects.toThrow("القسط");
      const advEntry = await payAdvance(db, adv.id, { cashAccountId: acc["110101"] });
      expect((await linesOf(advEntry.id)).find((l) => l.code === "1107")).toMatchObject({ debit: 1000 });

      const [{ commission }] = await db
        .select({ commission: sql<string>`coalesce(sum(${s.journalLines.creditBase} - ${s.journalLines.debitBase}), 0)` })
        .from(s.journalLines)
        .innerJoin(s.journalEntries, eq(s.journalEntries.id, s.journalLines.entryId))
        .where(sql`${s.journalEntries.status} = 'posted' and ${s.journalLines.accountId} = ${driver.payableAccountId} and ${s.journalLines.waybillId} is not null and ${s.journalEntries.entryDate} between '${sql.raw(`${YEAR}-08-01`)}' and '${sql.raw(`${YEAR}-08-31`)}'`);

      const run = await createPayrollRun(db, { month: `${YEAR}-08` });
      await expect(createPayrollRun(db, { month: `${YEAR}-08-01` })).rejects.toThrow("موجود");
      await adjustPayrollLines(db, run.id, [
        { employeeId: staff.id, absenceDays: 2 },
        { employeeId: drvRow.employeeId, additions: 100 },
      ]);
      await expect(adjustPayrollLines(db, run.id, [{ employeeId: drvRow.employeeId, advanceDeduction: 1500 }])).rejects.toThrow("المتبقي");
      const lines = await db.select().from(s.payrollLines).where(eq(s.payrollLines.runId, run.id));
      const sl = lines.find((l) => l.employeeId === staff.id)!;
      const dl = lines.find((l) => l.employeeId === drvRow.employeeId)!;
      expect(Number(sl.absenceDeduction)).toBe(700);
      expect(Number(sl.gosiEmployee)).toBe(975);
      expect(Number(sl.gosiEmployer)).toBe(1175);
      expect(Number(sl.eosbAccrual)).toBe(875);
      expect(Number(sl.net)).toBe(10500 - 700 - 975);
      expect(Number(dl.commissions)).toBe(Number(commission));
      expect(Number(dl.advanceDeduction)).toBe(400);
      expect(Number(dl.gosiEmployee)).toBe(0);
      expect(Number(dl.gosiEmployer)).toBe(75);
      expect(Number(dl.eosbAccrual)).toBe(156.25);
      expect(Number(dl.net)).toBe(3850 - 400 + Number(commission));
      expect(dl.costCenterId).toBe(vehicle.costCenterId);

      const entry = await approvePayrollRun(db, run.id);
      const jl = await linesOf(entry.id);
      const sum = (f: (l: (typeof jl)[number]) => boolean, k: "debit" | "credit") => jl.filter(f).reduce((a, l) => a + l[k], 0);
      expect(jl.find((l) => l.code === "5103")).toMatchObject({ debit: 3850, cc: vehicle.costCenterId, driver: driver.id });
      expect(sum((l) => l.code === "6101", "debit")).toBe(9800);
      expect(sum((l) => l.code === "2115", "credit")).toBe(975 + 1175 + 75);
      expect(sum((l) => l.code === "1107", "credit")).toBe(400);
      expect(sum((l) => l.code === "2203", "credit")).toBe(875 + 156.25);
      expect(sum((l) => l.code === "5102", "debit")).toBe(0);
      let [a] = await db.select().from(s.employeeAdvances).where(eq(s.employeeAdvances.id, adv.id));
      expect(Number(a.repaidAmount)).toBe(400);
      await expect(revertAdvance(db, adv.id)).rejects.toThrow("مسير");

      // الصرف لكل موظف وحده (طلب أحمد 2026-12-11): المستحق = الرصيد السابق في حساب راتبه + صافي الشهر
      const bank = await bankTransferRows(db, run.id);
      expect(bank.find((r) => r.name === "محاسب الرواتب")).toMatchObject({ iban: "SA0380000000608010167519", net: 8825 });
      let bal = await payrollRunBalances(db, run.id);
      expect(bal.get(staff.id)).toMatchObject({ net: 8825, prev: 0, due: 8825, paid: 0, left: 8825, carriedTo: null });
      const db0 = bal.get(drvRow.employeeId)!;
      expect(db0.net).toBe(Number(dl.net));
      expect(db0.due).toBeCloseTo(db0.prev + db0.net, 2);
      const pay = (date: string, rows: { employeeId: number; amount: number }[]) => payPayrollEmployees(db, run.id, { accountId: acc["110101"], paymentDate: date, rows });
      await expect(pay(`${YEAR}-07-31`, [{ employeeId: staff.id, amount: 100 }])).rejects.toThrow("قبل بداية");
      await expect(pay(`${YEAR}-08-25`, [{ employeeId: staff.id, amount: 9000 }])).rejects.toThrow("أكبر من المستحق");
      await expect(pay(`${YEAR}-08-25`, [{ employeeId: staff.id, amount: 100 }, { employeeId: staff.id, amount: 100 }])).rejects.toThrow("مكرر");
      // صرف جزء قبل نهاية الشهر (القرار: بعد اعتماد المسير بأي تاريخ من بداية الشهر)
      const p1 = await pay(`${YEAR}-08-25`, [{ employeeId: staff.id, amount: 5000 }]);
      const p1l = await linesOf(p1.id);
      expect(p1l.find((l) => l.account === staff.payableAccountId)).toMatchObject({ debit: 5000 });
      expect(p1l.filter((l) => l.code === "110101").reduce((t, l) => t + l.credit, 0)).toBe(5000);
      bal = await payrollRunBalances(db, run.id);
      expect(bal.get(staff.id)).toMatchObject({ paid: 5000, left: 3825 });
      let [rr] = await db.select().from(s.payrollRuns).where(eq(s.payrollRuns.id, run.id));
      expect(rr.status).toBe("approved");
      expect((await bankTransferRows(db, run.id)).find((r) => r.name === "محاسب الرواتب")?.net).toBe(3825);
      // الباقي كله للموظفين: المسير «مصروف»
      const rest = [...bal.values()].filter((b) => b.left > 0).map((b) => ({ employeeId: b.employeeId, amount: b.left }));
      const p2 = await pay(`${YEAR}-09-01`, rest);
      const p2l = await linesOf(p2.id);
      expect(p2l.filter((l) => l.code === "110101").reduce((t, l) => t + l.credit, 0)).toBeCloseTo(rest.reduce((t, r) => t + r.amount, 0), 2);
      bal = await payrollRunBalances(db, run.id);
      expect([...bal.values()].every((b) => b.left === 0)).toBe(true);
      expect(bal.get(staff.id)).toMatchObject({ paid: 8825, left: 0 });
      [rr] = await db.select().from(s.payrollRuns).where(eq(s.payrollRuns.id, run.id));
      expect(rr.status).toBe("paid");
      expect(await bankTransferRows(db, run.id)).toHaveLength(0);
      await expect(pay(`${YEAR}-09-02`, [{ employeeId: staff.id, amount: 1 }])).rejects.toThrow("لا يوجد مستحق");

      // ترحيل 0060: مسير صُرف كله بالطريقة القديمة (قيد واحد على المسير) تُنشأ له دفعة لكل موظف صافيه موجب
      {
        const before = await db.select().from(s.payrollPayments).where(eq(s.payrollPayments.runId, run.id));
        await db.delete(s.payrollPayments).where(eq(s.payrollPayments.runId, run.id));
        await db.update(s.payrollRuns).set({ paymentEntryId: p2.id, bankAccountId: acc["110101"], paymentDate: `${YEAR}-09-01` }).where(eq(s.payrollRuns.id, run.id));
        const backfill = fs.readFileSync(path.join(process.cwd(), "drizzle/0060_payroll_payments.sql"), "utf8").split("--> statement-breakpoint").find((q) => q.includes("INSERT INTO"))!;
        await db.execute(sql.raw(backfill));
        await db.execute(sql.raw(backfill)); // لا يتكرر
        const legacy = await db.select().from(s.payrollPayments).where(eq(s.payrollPayments.runId, run.id));
        const positive = lines.filter((l) => Number(l.net) > 0);
        expect(legacy).toHaveLength(positive.length);
        for (const l of positive) expect(legacy.find((x) => x.employeeId === l.employeeId)).toMatchObject({ amount: Number(l.net).toFixed(3), entryId: p2.id, paymentDate: `${YEAR}-09-01`, accountId: acc["110101"] });
        await db.delete(s.payrollPayments).where(eq(s.payrollPayments.runId, run.id));
        await db.insert(s.payrollPayments).values(before.map(({ id: _id, ...x }) => x));
        await db.update(s.payrollRuns).set({ paymentEntryId: null, bankAccountId: null, paymentDate: null }).where(eq(s.payrollRuns.id, run.id));
        expect((await payrollRunBalances(db, run.id)).get(staff.id)).toMatchObject({ paid: 8825, left: 0 });
      }

      // قسيمة الراتب: السلفة بتاريخها ومبلغها وقسط الشهر والمتبقي، والرصيد كما في المسير
      const slip = (await payslipDoc(db, dl.id))!;
      expect(slip.balance).toMatchObject({ net: Number(dl.net), due: db0.due, prev: db0.prev });
      expect(slip.advances.find((x) => x.number === adv.number)).toMatchObject({ date: `${YEAR}-08-10`, amount: 1000, paidBefore: 0, thisMonth: 400, remaining: 600 });
      const sslip = (await payslipDoc(db, sl.id))!;
      expect(sslip.balance).toMatchObject({ paid: 8825, left: 0 });
      expect(sslip.balance.payments.map((p) => p.amount)).toEqual([5000, 3825]);

      // إلغاء دفعة واحدة يعيد مبلغها باقياً، ولا يُرجع المسير قبل إلغاء كل الدفعات
      await expect(revertPayrollRun(db, run.id)).rejects.toThrow("الصرف");
      await revertPayrollPayment(db, run.id, p2.id);
      bal = await payrollRunBalances(db, run.id);
      expect(bal.get(staff.id)).toMatchObject({ paid: 5000, left: 3825 });
      [rr] = await db.select().from(s.payrollRuns).where(eq(s.payrollRuns.id, run.id));
      expect(rr.status).toBe("approved");
      expect(await db.select().from(s.journalEntries).where(eq(s.journalEntries.id, p2.id))).toHaveLength(0);
      await expect(revertPayrollRun(db, run.id)).rejects.toThrow("الصرف");
      await revertPayrollPayment(db, run.id, p1.id);
      await revertPayrollRun(db, run.id);
      [a] = await db.select().from(s.employeeAdvances).where(eq(s.employeeAdvances.id, adv.id));
      expect(Number(a.repaidAmount)).toBe(0);
      expect(await db.select().from(s.journalEntries).where(eq(s.journalEntries.id, entry.id))).toHaveLength(0);
    });

    it("المسير: من عُيّن خلال الشهر بنسبة أيامه، وقسط السلفة بحد نظام العمل (10% دون موافقة خطية، ونصف الأجر بها)", async () => {
      const emp = await createEmployee(db, { nameAr: "موظف منتصف يوليو", hireDate: `${YEAR}-07-15`, basicSalary: 6000, housingAllowance: 1500, isSaudi: true });
      const a1 = await createAdvance(db, { employeeId: emp.id, advanceDate: `${YEAR}-07-16`, amount: 3000, installment: 2000 });
      await payAdvance(db, a1.id, { cashAccountId: acc["110101"] });
      let run = await createPayrollRun(db, { month: `${YEAR}-07` });
      const line = async () => (await db.select().from(s.payrollLines).where(and(eq(s.payrollLines.runId, run.id), eq(s.payrollLines.employeeId, emp.id))))[0];
      let l = await line();
      // 17 يوماً من 31 = 16.45 من 30
      expect(Number(l.workDays)).toBe(16.45);
      expect(Number(l.basic)).toBe(3290);
      expect(Number(l.housing)).toBe(822.5);
      expect(Number(l.gosiEmployee)).toBe(400.97);
      // دون موافقة خطية: 10% من الأجر 4,112.50
      expect(Number(l.advanceDeduction)).toBe(411.25);
      await expect(adjustPayrollLines(db, run.id, [{ employeeId: emp.id, advanceDeduction: 1000 }])).rejects.toThrow("حد نظام العمل");
      // سلفة بموافقة خطية: كل الاستقطاعات حتى نصف الأجر، فلا يصير الصافي أقل من النصف
      const a2 = await createAdvance(db, { employeeId: emp.id, advanceDate: `${YEAR}-07-20`, amount: 2000, installment: 2000, writtenConsent: true });
      await payAdvance(db, a2.id, { cashAccountId: acc["110101"] });
      // «تحديث المسير» يُبقي القسط المحفوظ في السطر؛ مسير جديد يأخذ السلفة الجديدة
      await deletePayrollRun(db, run.id, { reason: "اختبار" });
      run = await createPayrollRun(db, { month: `${YEAR}-07` });
      l = await line();
      expect(Number(l.advanceDeduction)).toBe(1655.28);
      expect(Number(l.net)).toBe(2056.25);
      await adjustPayrollLines(db, run.id, [{ employeeId: emp.id, advanceDeduction: 1000 }]);
      expect(Number((await line()).advanceDeduction)).toBe(1000);
      await deletePayrollRun(db, run.id, { reason: "اختبار" });
      await updateEmployee(db, emp.id, { status: "terminated" });
    });

    it("التقارير: الميزان متوازن، والمركز المالي يتطابق، وكشف الحساب يطابق الميزان، والدخل من القيود", async () => {
      const from = `${YEAR}-01-01`;
      const to = `${YEAR}-12-31`;
      const tb = await trialBalance(db, { from, to });
      expect(tb.totals.debit).toBe(tb.totals.credit);
      expect(tb.totals.closingDebit).toBe(tb.totals.closingCredit);
      expect(tb.totals.debit).toBeGreaterThan(0);
      const bs = await balanceSheet(db, to);
      expect(bs.difference).toBe(0);
      const inc = await incomeStatement(db, { from, to, ...Object.fromEntries(Object.entries(previousRange(from, to)).map(([k, v]) => [k === "from" ? "compareFrom" : "compareTo", v])) });
      const pl = tb.rows.filter((r) => r.account.level === 1 && /^[4-7]/.test(r.account.code)).reduce((t, r) => t + r.closing - r.opening, 0);
      expect(inc.current.net).toBeCloseTo(-pl, 2);
      expect(inc.previous?.net).toBe(0);
      expect(bs.sections.find((x) => x.key === "equity")!.lines.at(-1)!.amount).toBeCloseTo(inc.current.net, 2);
      const custody = tb.rows.find((r) => r.account.id === driver.custodyAccountId)!;
      const ledger = await accountLedger(db, { accountId: driver.custodyAccountId, from, to });
      expect(ledger.closing).toBe(custody.closing);
      expect(ledger.lines.at(-1)?.balance).toBe(custody.closing);
      const parent = tb.rows.find((r) => r.account.code === "1105")!;
      expect((await accountLedger(db, { accountId: parent.account.id, from, to })).closing).toBe(parent.closing);
      const vat = await vatReturn(db, from, to);
      expect(vat.output).toBe(-tb.rows.find((r) => r.account.code === "2109")!.closing);
      expect(vat.net).toBe(vat.output - vat.input);
      const cc = await costCenterProfit(db, from, to);
      expect(cc.find((c) => c.id === vehicle.costCenterId)!.direct).toBeGreaterThan(0);
      expect(previousRange(`${YEAR}-04-01`, `${YEAR}-06-30`)).toEqual({ from: `${YEAR}-01-01`, to: `${YEAR}-03-31` });
    });

    it("معادلة السطر: الغياب على 30 يوماً، وسقف التأمينات، ونصف شهر قبل خمس سنوات", () => {
      const base = { basic: 50_000, housing: 10_000, otherAllowances: 0, absenceDays: 0, additions: 0, deductions: 0, commissions: 0, advanceDeduction: 0, isSaudi: true, gosiSubject: true, serviceYears: 2 };
      const c = computePayrollLine(base);
      expect(c.gosiEmployee).toBe(4387.5);
      expect(c.eosbAccrual).toBe(2500);
      expect(computePayrollLine({ ...base, gosiSubject: false }).gosiEmployer).toBe(0);
      expect(computePayrollLine({ ...base, isSaudi: false }).gosiEmployee).toBe(0);
    });

    it("من عُيّن خلال الشهر: الأجر والتأمينات والمخصص بنسبة أيام عمله (ملاحظة تجربة الرواتب 2026-12-12)", () => {
      expect(monthWorkDays("2026-09-15", "2026-09-01", "2026-09-30")).toBe(16);
      expect(monthWorkDays("2026-09-01", "2026-09-01", "2026-09-30")).toBe(30);
      expect(monthWorkDays(null, "2026-09-01", "2026-09-30")).toBe(30);
      expect(monthWorkDays("2026-02-15", "2026-02-01", "2026-02-28")).toBe(15);
      expect(monthWorkDays("2026-10-16", "2026-10-01", "2026-10-31")).toBe(15.48);
      const base = { basic: 6000, housing: 1500, otherAllowances: 0, absenceDays: 0, additions: 0, deductions: 0, commissions: 0, advanceDeduction: 0, isSaudi: true, gosiSubject: true, serviceYears: 0.04 };
      const c = computePayrollLine({ ...base, workDays: 16 });
      expect(c.basic).toBe(3200);
      expect(c.housing).toBe(800);
      expect(c.earnings).toBe(4000);
      expect(c.gosiEmployee).toBe(390); // 4000 × 9.75%
      expect(c.gosiEmployer).toBe(470); // 4000 × 11.75%
      expect(c.eosbAccrual).toBe(166.67); // 4000 ÷ 24
      expect(c.net).toBe(3610);
      // غياب يومين: أجر اليوم من الأجر الكامل 7500 ÷ 30
      expect(computePayrollLine({ ...base, workDays: 16, absenceDays: 2 }).absenceDeduction).toBe(500);
      // شهر كامل كما كان
      expect(computePayrollLine(base).earnings).toBe(7500);
    });

    it("نسب التأمينات: النظام الجديد يرتفع كل يوليو حتى 2028، ومن سُجّل قبله يبقى على 9.75% و11.75%", () => {
      const sa = { isSaudi: true, gosiSubject: true };
      expect(gosiRates({ ...sa, month: "2026-09-01" })).toEqual({ employee: 0.0975, employer: 0.1175 });
      expect(gosiRates({ ...sa, gosiNewLaw: true, month: "2025-06-01" })).toEqual({ employee: 0.0975, employer: 0.1175 });
      expect(gosiRates({ ...sa, gosiNewLaw: true, month: "2025-07-01" })).toEqual({ employee: 0.1025, employer: 0.1225 });
      expect(gosiRates({ ...sa, gosiNewLaw: true, month: "2026-06-01" })).toEqual({ employee: 0.1025, employer: 0.1225 });
      expect(gosiRates({ ...sa, gosiNewLaw: true, month: "2026-07-01" })).toEqual({ employee: 0.1075, employer: 0.1275 });
      expect(gosiRates({ ...sa, gosiNewLaw: true, month: "2027-07-01" })).toEqual({ employee: 0.1125, employer: 0.1325 });
      expect(gosiRates({ ...sa, gosiNewLaw: true, month: "2028-07-01" })).toEqual({ employee: 0.1175, employer: 0.1375 });
      expect(gosiRates({ ...sa, gosiNewLaw: true, month: "2030-01-01" })).toEqual({ employee: 0.1175, employer: 0.1375 });
      expect(gosiRates({ isSaudi: false, gosiSubject: true, gosiNewLaw: true, month: "2027-01-01" })).toEqual({ employee: 0, employer: 0.02 });
      expect(gosiRates({ ...sa, gosiSubject: false })).toEqual({ employee: 0, employer: 0 });
      const line = computePayrollLine({ basic: 8000, housing: 2000, otherAllowances: 0, absenceDays: 0, additions: 0, deductions: 0, commissions: 0, advanceDeduction: 0, ...sa, gosiNewLaw: true, month: "2026-09-01", serviceYears: 1 });
      expect(line.gosiEmployee).toBe(1075);
      expect(line.gosiEmployer).toBe(1275);
    });

    it("الشحنات من الجدول: الحالة للأمام والخلف، وفوترة المحدد لكل عميل، وفك الدمج، والبحث والتبويبات", async () => {
      const D2 = `${YEAR}-12-10`;
      const ov = { canOverride: true, overrideReason: "اختبار" };
      const status = async (id: number) => (await db.select().from(s.waybills).where(eq(s.waybills.id, id)))[0];
      const other = (await createParty(db, { nameAr: "مؤسسة الواحة", roles: ["customer"] })).id;
      const mk = (cust: number, extra: Partial<Parameters<typeof createWaybill>[1]> = {}) => createWaybill(db, { waybillDate: D2, customerId: cust, routeId, shipper: "مصنع الجدول", consignee: "مستودع الواحة", vehicleId: vehicle.id, amount: 1000, ...extra });
      const w1 = await mk(customerId, { containerNumber: "TBLU7654321" });
      const w2 = await mk(customerId);
      const w3 = await mk(other);
      const w4 = await mk(other);

      // للأمام خطوة خطوة حتى الاعتماد، ثم للخلف يلغي القيد
      await setWaybillStatus(db, w1.id, "delivered");
      expect((await status(w1.id)).status).toBe("delivered");
      // تغيير الحالة من المكتب لا يسجّل مراحل؛ المراحل يسجلها السائق
      expect(await db.select().from(s.tripStages).where(eq(s.tripStages.waybillId, w1.id))).toEqual([]);
      await setWaybillStatus(db, w1.id, "approved", ov);
      const entryId = (await status(w1.id)).journalEntryId;
      expect(entryId).not.toBeNull();
      await setWaybillStatus(db, w1.id, "in_transit");
      expect(await status(w1.id)).toMatchObject({ status: "in_transit", journalEntryId: null });
      expect(await db.select().from(s.journalEntries).where(eq(s.journalEntries.id, entryId!))).toHaveLength(0);
      await setWaybillStatus(db, w1.id, "draft");
      expect((await status(w1.id)).status).toBe("draft");
      for (const w of [w1, w2, w3]) await setWaybillStatus(db, w.id, "approved", ov);

      // البحث والتبويبات
      const today = `${YEAR}-12-28`;
      const list = (sp: Record<string, string>) => listWaybills(db, parseWaybillFilter({ period: "all", ...sp }, today));
      expect((await list({ q: "TBLU7654" })).rows.map((r) => r.w.id)).toEqual([w1.id]);
      expect((await list({ q: "الواحة" })).rows.map((r) => r.w.id).sort()).toEqual([w1.id, w2.id, w3.id, w4.id].sort());
      expect((await list({ q: "مكة" })).rows.length).toBeGreaterThanOrEqual(4);
      let pending = await list({ status: "pending_invoice", q: "مصنع الجدول" });
      expect(pending.rows.map((r) => r.w.id).sort()).toEqual([w1.id, w2.id, w3.id].sort());
      expect(pending.counts).toMatchObject({ all: 4, draft: 1, approved: 3, pending_invoice: 3 });

      // فوترة المحدد: فاتورة مسودة لكل عميل، والمسودة تُذكر برقمها
      const res = await invoiceSelectedWaybills(db, [w1.id, w2.id, w3.id, w4.id], { invoiceDate: today });
      expect(res.created.map((c) => c.count).sort()).toEqual([1, 2]);
      expect(res.skipped).toEqual([expect.stringContaining(w4.number)]);
      const invA = res.created.find((c) => c.count === 2)!;
      const invB = res.created.find((c) => c.count === 1)!;
      const [a] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, invA.id));
      expect([a.status, a.customerId, Number(a.subtotal), Number(a.vatTotal)]).toEqual(["draft", customerId, 2000, 300]);
      await expect(setWaybillStatus(db, w1.id, "delivered")).rejects.toThrow("الفاتورة المسودة");
      pending = await list({ status: "pending_invoice", q: "مصنع الجدول" });
      expect(pending.rows).toHaveLength(0);
      expect((await list({ q: "TBLU7654" })).rows[0].invoice).toBe(invA.number);

      expect((await list({ status: "merged", q: "مصنع الجدول" })).counts).toMatchObject({ merged: 3, pending_invoice: 0 });
      expect((await list({ q: "TBLU7654" })).rows[0].invoiceWaybills).toBe(2);

      // فك دمج الفاتورة: كل شحنة تصبح فاتورة مسودة مستقلة ولا يُحذف شيء
      const split = await unmergeInvoice(db, invA.id);
      expect(split.created).toHaveLength(1);
      const pieces = await db.select({ id: s.salesInvoices.id, total: s.salesInvoices.subtotal }).from(s.salesInvoices).where(inArray(s.salesInvoices.number, [invA.number, ...split.created]));
      expect(pieces.map((p) => Number(p.total))).toEqual([1000, 1000]);
      await expect(unmergeInvoice(db, invA.id)).rejects.toThrow("غير مدمجة");

      // دمجها من جديد يعيدها فاتورة واحدة، وفك الدمج من الشحنات يعيدها بانتظار الفوترة
      const merged = await mergeInvoices(db, pieces.map((p) => p.id));
      expect(merged.merged).toHaveLength(1);
      await expect(mergeInvoices(db, [merged.id, invB.id])).rejects.toThrow("لعملاء أو عملات مختلفة");
      const back = await removeWaybillsFromDrafts(db, [w1.id, w2.id]);
      expect(back.done).toHaveLength(2);
      expect(await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, merged.id))).toHaveLength(0);
      pending = await list({ status: "pending_invoice", q: "مصنع الجدول" });
      expect(pending.rows.map((r) => r.w.id).sort()).toEqual([w1.id, w2.id].sort());

      // فوترة المحدد: كل شحنة غير مدمجة تأخذ فاتورة صادرة برقم رسمي، والمدمجة تصدر مسودتها
      const now = await invoiceWaybillsNow(db, [w1.id, w3.id], { invoiceDate: today });
      expect(now.skipped).toEqual([]);
      expect(now.issued).toHaveLength(2);
      expect(now.issued.every((i) => i.number.startsWith("INV-"))).toBe(true);
      expect((await db.select({ st: s.waybills.status }).from(s.waybills).where(inArray(s.waybills.id, [w1.id, w3.id]))).map((w) => w.st)).toEqual(["invoiced", "invoiced"]);
      await expect(unmergeInvoice(db, invB.id)).rejects.toThrow("صادرة");
      await expect(setWaybillStatus(db, w3.id, "draft")).rejects.toThrow("مفوترة");

      // تعديل حقول من الورقة: تغيير التاريخ يعيد حساب السعر غير اليدوي، والمرسل يبقى
      const w5 = await mk(customerId, { amount: null, waybillDate: `${YEAR}-08-20` });
      expect(Number(w5.amount)).toBe(3000);
      const p5 = await patchWaybill(db, w5.id, { waybillDate: `${YEAR + 1}-01-15` });
      expect([Number(p5.amount), p5.priceNote, p5.shipper, p5.number]).toEqual([0, "لا يوجد عقد ساري", "مصنع الجدول", w5.number]);
      const p1 = await patchWaybill(db, w4.id, { consignee: "مستلم جديد", customerId });
      expect([p1.customerId, p1.consignee, Number(p1.amount)]).toEqual([customerId, "مستلم جديد", 1000]);

      // الاستيراد: المسار بمدينتيه، والمركبة باللوحة، والسعر من العقد
      const rows = [
        { date: D2, customer: "شركة النخيل", from: "جدة", to: "مكة", vehicle: "ر س ت 999", shipper: "مصنع الاستيراد", consignee: "مستلم", weight: "20" },
        { date: D2, customer: "شركة النخيل", from: "جدة", to: "الرياض", vehicle: "ر س ت 999", shipper: "أ", consignee: "ب" },
      ].map((values, i) => ({ row: i + 5, values: values as Record<string, string> }));
      const report = await runImport(db, IMPORT_SPECS.waybills, rows, { dryRun: false });
      expect(report).toMatchObject({ total: 2, ok: 1 });
      expect(report.issues[0].message).toContain("لا يوجد مسار");
      const [imp] = await db.select().from(s.waybills).where(eq(s.waybills.shipper, "مصنع الاستيراد"));
      expect([imp.status, Number(imp.amount), imp.driverId]).toEqual(["draft", 3000, driver.id]);
      // اسم بند المصروف ناقصاً («رسوم جمركية» ← «رسوم جمركية باسم العميل») يُقبل ما دام يطابق بنداً واحداً، وحساب الضريبة لا يُدفع منه
      const charge = (from: string) => [{ row: 9, values: { ...rows[0].values, charge1: "رسوم جمركية", charge1Amount: "350", charge1Payer: "الشركة", charge1From: from } }];
      expect(await runImport(db, IMPORT_SPECS.waybills, charge("110101"), { dryRun: true })).toMatchObject({ ok: 1, issues: [] });
      const vat = await runImport(db, IMPORT_SPECS.waybills, charge("1108"), { dryRun: true });
      expect(vat.issues[0].message).toContain("لا يُدفع منه");
    });

    it("دمج الشحنات: المسودات المنفصلة لنفس العميل تُدمج وحدها، وكل رفض برقم الشحنة وسببه", async () => {
      const D = `${YEAR}-12-10`;
      const ov = { canOverride: true, overrideReason: "اختبار" };
      const cust = (await createParty(db, { nameAr: "عميل سيناريوهات الدمج", roles: ["customer"] })).id;
      const other = (await createParty(db, { nameAr: "عميل آخر للدمج", roles: ["customer"] })).id;
      const mk = async (c: number, extra: Partial<Parameters<typeof createWaybill>[1]> = {}, approve = true) => {
        const w = await createWaybill(db, { waybillDate: D, customerId: c, routeId, shipper: "أ", consignee: "ب", vehicleId: vehicle.id, amount: 1000, ...extra });
        if (approve) await setWaybillStatus(db, w.id, "approved", ov);
        return w;
      };
      const [a, b, c, e] = [await mk(cust), await mk(cust), await mk(cust), await mk(other)];
      const notApproved = await mk(cust, {}, false);
      const late = await mk(cust, { waybillDate: `${YEAR}-12-25` });
      // موانع الاعتماد تظهر وقت الحفظ (البند 2): العميل بلا عقد
      expect(await approvalHint(db, notApproved.id)).toContain("لا يوجد عقد ساري");
      expect(await approvalHint(db, a.id)).toBe(""); // المعتمدة لا تنبيه لها
      // زر «حوّلها لفاتورة» في الصف: مسودة لكل شحنة (سبب شكوى العميل)
      const invA = await createInvoice(db, { customerId: cust, invoiceDate: D, waybillIds: [a.id] });
      const invB = await createInvoice(db, { customerId: cust, invoiceDate: `${YEAR}-12-12`, waybillIds: [b.id] });

      // دمج المحدد: المسودتان تُدمجان وتُضاف الحرة، وعميل آخر فاتورته وحده، والباقي يُذكر بسببه
      const res = await invoiceSelectedWaybills(db, [a.id, b.id, c.id, e.id, notApproved.id, late.id], { invoiceDate: `${YEAR}-12-20` });
      const mine = res.created.find((x) => x.count === 3)!;
      expect(mine.number).toBe(invB.number); // الأحدث تاريخاً تبقى
      expect(res.created.map((x) => x.count).sort()).toEqual([1, 3]);
      expect(res.skipped).toEqual(expect.arrayContaining([expect.stringContaining(`${notApproved.number}: مسودة`), expect.stringContaining(`${late.number}: تاريخها ${YEAR}-12-25 بعد تاريخ الفاتورة ${YEAR}-12-12`)]));
      expect(await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, invA.id))).toHaveLength(0);
      const [host] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, invB.id));
      expect([host.status, Number(host.subtotal)]).toEqual(["draft", 3000]);

      // كلها في المسودة نفسها: لا شيء يُدمج، ورسالة تقول ذلك
      const again = await invoiceSelectedWaybills(db, [a.id, c.id], { invoiceDate: `${YEAR}-12-20` });
      expect(again.created).toEqual([]);
      expect(again.skipped).toEqual([expect.stringContaining("في هذه المسودة نفسها")]);

      // الفاتورة الصادرة لا تُفتح: شحنتها تُذكر برقم الفاتورة، والحرة تأخذ مسودة جديدة
      await issueInvoice(db, host.id);
      const [issued] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, host.id));
      const d = await mk(cust);
      const after = await invoiceSelectedWaybills(db, [a.id, d.id], { invoiceDate: `${YEAR}-12-20` });
      expect(after.skipped).toEqual([`${a.number}: في الفاتورة الصادرة ${issued.number}`]);
      expect(after.created.map((x) => x.count)).toEqual([1]);

      // الإنشاء المباشر برقم شحنات لا تصلح: الرسالة تذكر كل شحنة وسببها بدل رسالة عامة
      const f = await mk(other);
      const err = await createInvoice(db, { customerId: cust, invoiceDate: `${YEAR}-12-20`, waybillIds: [f.id, a.id, notApproved.id] }).catch((x: Error) => x.message);
      expect(err).toContain(`${f.number}: لعميل آخر`);
      expect(err).toContain(`${a.number}: في الفاتورة ${issued.number}`);
      expect(err).toContain(`${notApproved.number}: مسودة`);

      // دمج الفواتير: صادرة مع مسودة، أو عميلان مختلفان، يُرفضان برسالة واضحة
      const draftD = after.created[0];
      await expect(mergeInvoices(db, [issued.id, draftD.id])).rejects.toThrow(`الدمج للمسودات فقط؛ صادرة: ${issued.number}`);
      const invF = await createInvoice(db, { customerId: other, invoiceDate: `${YEAR}-12-20`, waybillIds: [f.id] });
      await expect(mergeInvoices(db, [draftD.id, invF.id])).rejects.toThrow("لعملاء أو عملات مختلفة");
    });

    it("العميل المسموح له بالسعر اليدوي لا يُمنع بلا عقد، والمركبة التي لم تُسلِّم شحنتها السابقة تُنبَّه عند الحفظ", async () => {
      const D = `${YEAR}-12-04`;
      const cust = (await createParty(db, { nameAr: "عميل بسعر يدوي", roles: ["customer"] })).id;
      const w = await createWaybill(db, { waybillDate: D, customerId: cust, routeId, shipper: "أ", consignee: "ب", vehicleId: vehicle.id, amount: 900 });
      // دون الخانة: المنع برابط «إنشاء عقد الآن» على العميل نفسه
      const before = await approvalIssues(db, w);
      expect(before.map((i) => i.code)).toContain("no_contract");
      expect(before.find((i) => i.code === "no_contract")!.message).toContain(`[إنشاء عقد الآن](/contracts?new=1&customer=${cust})`);
      // الخانة لا يغيّرها من لا يملك «تجاوز الضوابط»: لا تُقرأ من النموذج أصلاً فتبقى كما هي
      const fd = new FormData();
      fd.set("nameAr", "عميل بسعر يدوي");
      fd.set("country", "SA");
      fd.set("allowManualPrice", "on");
      expect("allowManualPrice" in parseForm(RECORDS.parties, fd)).toBe(false);
      expect("allowManualPrice" in parseForm(RECORDS.parties, fd, { isAdmin: false, rows: [] })).toBe(false);
      const special = { isAdmin: false, rows: [{ entity: "special", action: "override_controls", scope: "all" as const }] };
      expect(parseForm(RECORDS.parties, fd, special).allowManualPrice).toBe(true);
      await db.update(s.parties).set({ allowManualPrice: true }).where(eq(s.parties.id, cust));
      expect((await approvalIssues(db, w)).map((i) => i.code)).not.toContain("no_contract");
      // يُعتمد دون سبب تجاوز (لا مانع آخر)
      await setWaybillStatus(db, w.id, "approved", {});
      const [approved] = await db.select().from(s.waybills).where(eq(s.waybills.id, w.id));
      expect(approved.status).toBe("approved");

      // المركبة: شحنة في الطريق ثم شحنة جديدة لها، فالتنبيه يذكر السابقة ولا يمنع الحفظ
      const prev = await createWaybill(db, { waybillDate: D, customerId: cust, routeId, shipper: "أ", consignee: "ب", vehicleId: vehicle.id, amount: 900 });
      await db.update(s.waybills).set({ status: "in_transit" }).where(eq(s.waybills.id, prev.id));
      const next = await createWaybill(db, { waybillDate: `${YEAR}-12-15`, customerId: cust, routeId, shipper: "أ", consignee: "ب", vehicleId: vehicle.id, amount: 900 });
      expect(await busyVehicleHint(db, next.id)).toContain(`لم تُسلِّم شحنتها السابقة ${prev.number}`);
      expect(await approvalHint(db, next.id)).toContain(prev.number);
      // الشحنة الأقدم لا تُنبَّه بالأحدث، والمسلّمة لا تُحسب
      expect(await busyVehicleHint(db, prev.id)).toBe("");
      await db.update(s.waybills).set({ status: "delivered" }).where(eq(s.waybills.id, prev.id));
      expect(await busyVehicleHint(db, next.id)).toBe("");
      // المرسلة للسائق ولم تبدأ تُحسب أيضاً
      await db.update(s.waybills).set({ status: "draft", sentToDriverAt: new Date() }).where(eq(s.waybills.id, prev.id));
      expect(await busyVehicleHint(db, next.id)).toContain(prev.number);
      await db.update(s.waybills).set({ status: "rejected" }).where(eq(s.waybills.id, prev.id));
    });

    it("أخطاء التجربة الثانية (2026-12-12): الجهة المكررة، المركبة في الورشة، التاريخ بعد اليوم، العداد الأقل، قسط السلفة فوق الحد", async () => {
      // الجهة: الاسم نفسه (ولو بمسافات مختلفة) أو الرقم الضريبي نفسه يُرفض برابط البطاقة، والتعديل لا يصطدم بنفسه
      const p1 = await createParty(db, { nameAr: "مؤسسة  التجربة المكررة", vatNumber: "300000000000203", roles: ["customer"] });
      await expect(createParty(db, { nameAr: "مؤسسة التجربة المكررة", roles: ["customer"] })).rejects.toThrow(`/records/parties/${p1.id}`);
      await expect(createParty(db, { nameAr: "اسم آخر تماماً", vatNumber: "300000000000203", roles: ["customer"] })).rejects.toThrow("الرقم الضريبي 300000000000203 مسجل");
      await expect(assertPartyUnique(db, { nameAr: "مؤسسة  التجربة المكررة", vatNumber: "300000000000203", excludeId: p1.id })).resolves.toBeUndefined();

      // المركبة في الصيانة: مانع اعتماد بسبب تجاوز، وكذلك الشحنة بتاريخ بعد اليوم
      const cust = (await createParty(db, { nameAr: "عميل أخطاء التجربة", roles: ["customer"] })).id;
      await db.update(s.parties).set({ allowManualPrice: true }).where(eq(s.parties.id, cust));
      const [veh] = await db.select().from(s.vehicles).where(eq(s.vehicles.id, vehicle.id));
      await db.update(s.vehicles).set({ status: "maintenance" }).where(eq(s.vehicles.id, vehicle.id));
      const w = await createWaybill(db, { waybillDate: `${YEAR}-11-20`, customerId: cust, routeId, shipper: "أ", consignee: "ب", vehicleId: vehicle.id, amount: 900 });
      expect((await approvalIssues(db, w)).map((i) => i.code)).toContain("vehicle");
      expect(await approvalHint(db, w.id)).toContain("في الصيانة");
      await db.update(s.vehicles).set({ status: veh.status }).where(eq(s.vehicles.id, vehicle.id));
      expect((await approvalIssues(db, w)).map((i) => i.code)).not.toContain("vehicle");
      const future = await createWaybill(db, { waybillDate: `${YEAR + 5}-06-30`, customerId: cust, routeId, shipper: "أ", consignee: "ب", vehicleId: vehicle.id, amount: 900 });
      expect((await approvalIssues(db, future)).map((i) => i.code)).toContain("future_date");
      await expect(approveWaybill(db, future.id, {})).rejects.toThrow("بعد اليوم");

      // العداد: لا يقل عن آخر عداد معروف للمركبة (عدادها في البطاقة حين لا شحنة لها بعد هذا التاريخ)
      await db.update(s.vehicles).set({ odometer: 153400 }).where(eq(s.vehicles.id, vehicle.id));
      await db.update(s.waybills).set({ status: "rejected" }).where(eq(s.waybills.id, future.id));
      await expect(approveWaybill(db, w.id, { odometerEnd: 100 })).rejects.toThrow("أقل من آخر عداد معروف للمركبة (153,400)");
      await expect(updateWaybill(db, w.id, { odometerEnd: 100 })).rejects.toThrow("أقل من آخر عداد");
      await db.update(s.vehicles).set({ odometer: veh.odometer }).where(eq(s.vehicles.id, vehicle.id));

      // السلفة: القسط فوق 10% من الأجر دون موافقة خطية يُذكر وقت الحفظ بالخصم الفعلي، وبالموافقة حدّه نصف الأجر
      const emp = await createEmployee(db, { nameAr: "موظف حد السلفة", hireDate: "2020-01-01", basicSalary: 1500 });
      const adv = await createAdvance(db, { employeeId: emp.id, advanceDate: `${YEAR}-11-01`, amount: 3000, installment: 1000 });
      expect(await advanceCapHint(db, adv.id)).toContain("سيُخصم 150 فقط");
      const ok = await createAdvance(db, { employeeId: emp.id, advanceDate: `${YEAR}-11-01`, amount: 3000, installment: 700, writtenConsent: true });
      expect(await advanceCapHint(db, ok.id)).toBe("");
      const over = await createAdvance(db, { employeeId: emp.id, advanceDate: `${YEAR}-11-01`, amount: 3000, installment: 1000, writtenConsent: true });
      expect(await advanceCapHint(db, over.id)).toContain("سيُخصم 750 فقط");
    });

    it("الفاتورة المباشرة: مسودة بلا شحنة برقم مسودة، تُعدّل وتُدمج مع مسودة أخرى ويُفك دمجها، والحذف للمسودة فقط", async () => {
      const D = `${YEAR}-12-20`;
      const line = (description: string, amount: number) => ({ description, quantity: 1, unitPrice: amount, discountPercent: 0, amount, vatRate: 15, vatAmount: amount * 0.15, taxCodeId: null, accountId: acc["4101"], costCenterId: null });
      const head = { customerId, invoiceDate: D, dueDate: `${YEAR}-12-30`, currencyCode: "SAR" };
      await expect(createDirectInvoice(db, { ...head, lines: [] })).rejects.toThrow("بلا بنود");
      await expect(createDirectInvoice(db, { ...head, dueDate: `${YEAR}-12-01`, lines: [line("x", 1)] })).rejects.toThrow("الاستحقاق قبل");
      const a = await createDirectInvoice(db, { ...head, lines: [line("تخزين حاوية", 500)] });
      const b = await createDirectInvoice(db, { ...head, reference: "PO-77", lines: [line("تحميل وتنزيل", 300)] });
      expect([a.number.startsWith("DRF-"), a.status, a.reference]).toEqual([true, "draft", null]);
      await expect(createDirectInvoice(db, { ...head, reference: "PO-77", lines: [line("y", 1)] })).rejects.toThrow("مسجل مسبقاً");

      await updateDirectInvoice(db, a.id, { ...head, notes: "شهر ديسمبر", lines: [line("تخزين حاوية", 500), line("رسوم ميناء", 100)] });
      let [row] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, a.id));
      expect([Number(row.subtotal), Number(row.vatTotal), row.notes]).toEqual([600, 90, "شهر ديسمبر"]);

      const m = await mergeInvoices(db, [a.id, b.id]);
      [row] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, m.id));
      expect(Number(row.subtotal)).toBe(900);
      const split = await unmergeInvoice(db, m.id);
      expect(split.created).toHaveLength(1);
      const totals = (await db.select({ t: s.salesInvoices.subtotal }).from(s.salesInvoices).where(inArray(s.salesInvoices.number, [m.number, ...split.created]))).map((r) => Number(r.t)).sort((x, y) => x - y);
      expect(totals).toEqual([300, 600]);

      await deleteInvoice(db, m.id, { reason: "تجربة" });
      expect(await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, m.id))).toHaveLength(0);
    });

    it("حذف مسودة فاتورة من شحنة يعيد الشحنة ويذكر رقمها، والشحنة المعتمدة تُحذف بخطوة واحدة مع إلغاء قيدها", async () => {
      const w = await createWaybill(db, { waybillDate: D, customerId, routeId, shipper: "أ", consignee: "ب", vehicleId: vehicle.id, driverCommission: 150 });
      await approveWaybill(db, w.id, { canOverride: true, overrideReason: "اختبار الحذف" });
      const [approved] = await db.select().from(s.waybills).where(eq(s.waybills.id, w.id));
      expect(approved.journalEntryId).not.toBeNull();
      const res = await invoiceSelectedWaybills(db, [w.id], { invoiceDate: D });
      const inv = res.created[0];
      // في فاتورة مسودة: لا تُحذف الشحنة قبل حذف المسودة أو إخراجها منها
      await expect(deleteWaybill(db, w.id, { reason: "خطأ" })).rejects.toThrow("الفاتورة المسودة");
      const gone = await deleteInvoice(db, inv.id, { reason: "أُنشئت بالخطأ" });
      expect(gone).toEqual({ number: inv.number, waybills: [w.number] });
      expect(deletedInvoiceMessage(gone)).toContain(w.number);
      const [back] = await db.select().from(s.waybills).where(eq(s.waybills.id, w.id));
      expect(back.status).toBe("approved");
      // المعتمدة: حذفها يلغي قيدها فيحتاج صلاحية الإرجاع
      await expect(deleteWaybill(db, w.id, { reason: "خطأ", canRevert: false })).rejects.toThrow("صلاحية الإرجاع");
      const del = await deleteWaybill(db, w.id, { reason: "أُنشئت بالخطأ", canRevert: true });
      expect(del).toEqual({ number: w.number, costEntryCancelled: true });
      expect(await db.select().from(s.waybills).where(eq(s.waybills.id, w.id))).toHaveLength(0);
      expect(await db.select().from(s.journalEntries).where(eq(s.journalEntries.id, approved.journalEntryId!))).toHaveLength(0);
      const [log] = await db.select().from(s.deletionLog).where(and(eq(s.deletionLog.entity, "waybill"), eq(s.deletionLog.entityId, String(w.id))));
      expect(log.reason).toBe("أُنشئت بالخطأ");
    });

    it("وثيقة النقل: بيانات الأطراف والبضاعة وأجور النقل، والإرسال للسائق، والمدن المسجلة مسبقاً", async () => {
      // المدن السعودية والخليجية مسجلة، ولكل دولة خارجية مدينة باسمها
      const cities = await db.select().from(s.locations).where(eq(s.locations.level, "city"));
      expect(cities.length).toBeGreaterThan(200);
      const kuwait = cities.find((c) => c.countryCode === "KW" && c.nameAr === "الكويت");
      expect(kuwait).toBeDefined();
      expect(cities.find((c) => c.nameAr === "البطحاء")?.isBorderCrossing).toBe(true);
      const [sa] = await db.select().from(s.locations).where(and(eq(s.locations.level, "country"), eq(s.locations.countryCode, "SA")));
      const riyadh = cities.find((c) => c.nameAr === "الرياض" && c.countryCode === "SA")!;
      expect((await createLocation(db, { parentId: sa.id, nameAr: "الرياض" })).id).toBe(riyadh.id);

      const w = await createWaybill(db, { waybillDate: `${YEAR}-12-11`, customerId, routeId, shipper: "مصنع الوثيقة", consignee: "مستودع الكويت", vehicleId: vehicle.id, amount: 500 });
      const input = parseTransport(
        JSON.stringify({
          shipperPhone: "0551112222",
          shipperCity: "جدة",
          consigneeCity: "الكويت",
          deliveryAddress: "الشويخ الصناعية",
          pickupDate: `${YEAR}-12-11`,
          expectedDeliveryDate: `${YEAR}-12-13`,
          freightPayer: "consignee",
          paymentMethod: "cash",
          negotiable: true,
          logistiNumber: "LG-778899",
          logistiStatus: "issued",
          goods: [
            { description: "حديد تسليح", quantity: "٢٠", packageUnit: "bulk", weight: "18", weightUnit: "ton", condition: "good" },
            { description: "كراتين", quantity: "40", packageUnit: "carton", weight: "1,500", weightUnit: "kg", condition: "partial" },
            { description: "", quantity: "", weight: "" },
          ],
        }),
      )!;
      await saveTransportDoc(db, w.id, input);
      const doc = (await waybillDoc(db, w.id))!;
      expect(doc.goods.map((g) => [g.lineNo, g.description, Number(g.quantity)])).toEqual([
        [1, "حديد تسليح", 20],
        [2, "كراتين", 40],
      ]);
      expect(doc.w).toMatchObject({ shipperPhone: "0551112222", consigneeCity: "الكويت", deliveryAddress: "الشويخ الصناعية", freightPayer: "consignee", paymentMethod: "cash", negotiable: true, logistiNumber: "LG-778899", logistiStatus: "issued" });
      // أوزان البضاعة تصبح وزن الشحنة بالطن
      expect(Number(doc.w.weightTons)).toBe(19.5);
      expect(doc.trailerPlate === null || typeof doc.trailerPlate === "string").toBe(true);

      // تعديل الشحنة من الجدول لا يمس بيانات الوثيقة
      await patchWaybill(db, w.id, { consignee: "مستودع الكويت الجديد" });
      expect((await waybillDoc(db, w.id))!.w).toMatchObject({ logistiNumber: "LG-778899", consigneeCity: "الكويت" });

      await expect(saveTransportDoc(db, w.id, { pickupDate: `${YEAR}-12-11`, expectedDeliveryDate: `${YEAR}-12-01` })).rejects.toThrow("قبل تاريخ الاستلام");
      await expect(saveTransportDoc(db, w.id, { logistiNumber: "", logistiStatus: "issued" })).rejects.toThrow("رقم وثيقة لوجستي");
      await expect(saveTransportDoc(db, w.id, { goods: [{ description: "", weight: 5 }] })).rejects.toThrow("الوصف مطلوب");
      expect(() => parseTransport(JSON.stringify({ goods: [{ description: "x", weight: "-3" }] }))).toThrow("الوزن غير صالح");
      await expect(saveTransportDoc(db, w.id, { paymentMethod: "bitcoin" })).rejects.toThrow("طريقة الدفع");

      // الإرسال للسائق: يظهر في رحلته، والناقل الخارجي لا سائق له في التطبيق
      const sent = await sendTrip(db, w.id);
      expect(sent.number).toBe(w.number);
      expect((await waybillDoc(db, w.id))!.w.sentToDriverAt).not.toBeNull();
      const ext = await createWaybill(db, { waybillDate: `${YEAR}-12-11`, customerId, routeId, shipper: "أ", consignee: "ب", carrierId, carrierCost: 300 });
      await expect(sendTrip(db, ext.id)).rejects.toThrow("ناقل خارجي");

      // الوثيقة تبقى قابلة للتعديل بعد الاعتماد (لا تمس القيد)
      await setWaybillStatus(db, w.id, "approved", { canOverride: true, overrideReason: "اختبار" });
      await saveTransportDoc(db, w.id, { logistiStatus: "closed", logistiNumber: "LG-778899" });
      expect((await waybillDoc(db, w.id))!.w.logistiStatus).toBe("closed");
    });
  });
  describe("تطبيق السائق", () => {
    const D = "2026-10-05";
    let customerId: number;
    let routeId: number;
    let me: NonNullable<Awaited<ReturnType<typeof driverForUser>>>;
    let otherDriverId: number;
    let userId: number;

    beforeAll(async () => {
      const [sa] = await db.select().from(s.locations).where(eq(s.locations.countryCode, "SA"));
      const a = await createLocation(db, { parentId: sa.id, nameAr: "الخبر" });
      const b = await createLocation(db, { parentId: sa.id, nameAr: "الأحساء" });
      routeId = (await createRoute(db, { fromLocationId: a.id, toLocationId: b.id, distanceKm: 160, driverCommission: 120 })).id;
      customerId = (await createParty(db, { nameAr: "عميل التطبيق", roles: ["customer"] })).id;
      const c = await createContract(db, { customerId, number: "C-APP", fromDate: `${YEAR}-01-01`, toDate: `${YEAR}-12-31` });
      await db.insert(s.contractRates).values({ contractId: c.id, method: "route_fixed", routeId, price: "1800" });
      await setContractStatus(db, c.id, "active");
      const v = await createVehicle(db, { plate: "ت ط ب 777", chassis: "CH-APP", odometer: 10000 });
      const d = await createDriver(db, { nameAr: "سائق التطبيق", mobile: "0555000777", appLanguage: "ur" });
      await assignVehicle(db, { vehicleId: v.id, driverId: d.id, fromDate: `${YEAR}-10-01` });
      otherDriverId = (await createDriver(db, { nameAr: "سائق آخر" })).id;
      userId = (await createDriverLogin(db, { driverId: d.id, login: "0555000777", password: "driver-pass-1" })).id;
      me = (await driverForUser(db, userId))!;
    });

    it("حساب الدخول يُربط بالسائق بدور السائق فقط، ويرى مركبته ولغته", async () => {
      expect(me.vehicle?.plate).toBe("ت ط ب 777");
      expect(me.appLanguage).toBe("ur");
      const roles = await db.select({ key: s.roles.key }).from(s.userRoles).innerJoin(s.roles, eq(s.roles.id, s.userRoles.roleId)).where(eq(s.userRoles.userId, userId));
      expect(isDriverOnly(roles)).toBe(true);
      expect(isDriverOnly([{ key: "driver" }, { key: "accountant" }])).toBe(false);
      await expect(createDriverLogin(db, { driverId: me.id, login: "x-other", password: "driver-pass-1" })).rejects.toThrow("مسبقاً");
      await expect(createDriverLogin(db, { driverId: otherDriverId, login: "0555000777", password: "driver-pass-1" })).rejects.toThrow("مستخدم");
    });

    it("«وثائقي»: يرى السائق وثائقه ووثائق مركبته ومقطورة آخر رحلة، ويفتح ملفاتها وحده، ويجدد وثيقة المقطورة", async () => {
      const types = await db.select().from(s.documentTypes);
      const code = (c: string) => types.find((t) => t.code === c)!.id;
      const photo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
      const trailer = await createVehicle(db, { plate: "ق ط ر 555", assetKind: "trailer" });
      expect(await driverTrailer(db, me.id)).toBeNull();
      const w = await createWaybill(db, { waybillDate: D, customerId, routeId, shipper: "أ", consignee: "ب", vehicleId: me.vehicle!.id, trailerId: trailer.id, driverId: me.id, userId });
      expect(await driverTrailer(db, me.id)).toEqual({ id: trailer.id, plate: "ق ط ر 555" });

      const tReg = await addDocument(db, { documentTypeId: code("t_registration"), owner: { kind: "trailer", id: trailer.id }, number: "T-1", expiryDate: "2026-10-15" });
      const mine = await addDocument(db, { documentTypeId: code("d_license"), owner: { kind: "driver", id: me.id }, expiryDate: "2026-09-30" });
      const other = await addDocument(db, { documentTypeId: code("d_license"), owner: { kind: "driver", id: otherDriverId }, expiryDate: "2027-01-01" });
      const fileId = await saveDataUrl(db, { entity: "fleet_documents", entityId: tReg.row.id, kind: "document", dataUrl: photo, userId });

      const docs = await driverDocuments(db, me, D);
      const reg = docs.trailerDocs.find((r) => r.typeId === code("t_registration"))!;
      expect(reg).toMatchObject({ number: "T-1", state: "soon", days: 10, fileId: fileId!, isPdf: false });
      expect(docs.mine.find((r) => r.typeId === code("d_license"))).toMatchObject({ state: "expired", days: -5 });
      expect(docs.trailer?.plate).toBe("ق ط ر 555");

      expect(await driverCanSeeDocument(db, me.id, tReg.row.id)).toBe(true);
      expect(await driverCanSeeDocument(db, me.id, mine.row.id)).toBe(true);
      expect(await driverCanSeeDocument(db, me.id, other.row.id)).toBe(false);
      expect(await driverCanSeeDocument(db, otherDriverId, tReg.row.id)).toBe(false);

      // تجديد وثيقة المقطورة من التطبيق يُعتمد على المقطورة نفسها
      await expect(submitRenewal(db, { id: me.id, vehicle: me.vehicle, trailer: null }, { documentTypeId: code("t_registration"), photo })).rejects.toThrow("مقطورة");
      const sub = await submitRenewal(db, { id: me.id, vehicle: me.vehicle, trailer }, { documentTypeId: code("t_registration"), expiryDate: "2027-10-15", photo, userId });
      const renewed = await approveSubmission(db, sub.id, {});
      expect(renewed).toMatchObject({ vehicleId: trailer.id, expiryDate: "2027-10-15" });

      await deleteWaybill(db, w.id, { reason: "اختبار" });
      await db.delete(s.documentSubmissions).where(eq(s.documentSubmissions.id, sub.id));
      await db.delete(s.fleetDocuments).where(inArray(s.fleetDocuments.id, [tReg.row.id, mine.row.id, other.row.id, renewed.id]));
    });

    it("الرحلة تبدأ بالتحميل وتمشي بالمراحل حتى التسليم، والحدود للدولي فقط", async () => {
      const w = await createWaybill(db, { waybillDate: D, customerId, routeId, shipper: "مصنع", consignee: "مستودع", vehicleId: me.vehicle!.id, driverId: me.id, userId });
      await recordStage(db, w.id, "loading", { odometer: 10100, userId });
      expect(w.amount).toBe("1800.000");
      let d = await tripDetail(db, me.id, w.id);
      expect(d.trip.status).toBe("in_transit");
      expect(d.next).toEqual(["delivery"]);
      await expect(recordDriverStage(db, me.id, w.id, "border", {})).rejects.toThrow("غير متاحة");
      await expect(tripDetail(db, otherDriverId, w.id)).rejects.toThrow("ليست لك");
      await expect(recordDriverStage(db, otherDriverId, w.id, "delivery", {})).rejects.toThrow("ليست لك");
      await recordDriverStage(db, me.id, w.id, "delivery", { odometer: 10270, userId });
      d = await tripDetail(db, me.id, w.id);
      expect(d.trip.status).toBe("delivered");
      expect(d.next).toEqual([]);
      expect((await driverTrips(db, me.id, { open: true })).map((x) => x.lastStage)).toEqual(["delivery"]);
      await approveWaybill(db, w.id);
      expect(await driverTrips(db, me.id, { open: true })).toHaveLength(0);
      expect(nextStages({ status: "draft" }, [])).toEqual(["loading"]);
      expect(nextStages({ status: "in_transit" }, ["loading"])).toEqual(["delivery"]);
      expect(nextStages({ status: "delivered" }, ["loading", "delivery"])).toEqual([]);
    });

    it("المكتب ينشئ الشحنة ويرسلها، والسائق يستلمها ثم «تم التحميل» و«تم التسليم» فتتغير حالتها", async () => {
      const w = await createWaybill(db, { waybillDate: D, customerId, routeId, shipper: "مصنع", consignee: "مستودع", vehicleId: me.vehicle!.id, driverId: me.id, userId });
      const open = async () => (await driverTrips(db, me.id, { open: true })).map((x) => x.id);
      expect(await open()).not.toContain(w.id); // لم تُرسل بعد
      await sendTrip(db, w.id);
      expect(await open()).toContain(w.id);
      await acceptTrip(db, me.id, w.id);
      let d = await tripDetail(db, me.id, w.id);
      expect(d.trip.driverAcceptedAt).not.toBeNull();
      expect(d.next).toEqual(["loading"]);
      await recordDriverStage(db, me.id, w.id, "loading", { userId });
      d = await tripDetail(db, me.id, w.id);
      expect(d.trip.status).toBe("in_transit");
      await recordDriverStage(db, me.id, w.id, "delivery", { userId });
      d = await tripDetail(db, me.id, w.id);
      expect(d.trip.status).toBe("delivered");
      await expect(acceptTrip(db, otherDriverId, w.id)).rejects.toThrow("ليست لك");
      // كل فعل للسائق يصل للمكتب فوراً (الثغرة 3): استلم، حمّل، سلّم
      const ops = { isAdmin: false, rows: [{ entity: "waybills", action: "update", scope: "all" as const }] };
      const texts = (await officeEvents(db, ops, 3)).map((e) => e.text);
      expect(texts[0]).toContain(`سلّم الرحلة ${w.number}`);
      expect(texts[1]).toContain(`حمّل الرحلة ${w.number}`);
      expect(texts[2]).toContain(`استلم الرحلة ${w.number}`);
      const before = await lastOfficeEventId(db);
      await acceptTrip(db, me.id, w.id); // الاستلام مرة ثانية لا يكرر الحدث
      expect(await lastOfficeEventId(db)).toBe(before);
      // رفض الشحنة يصل للسائق بسببه (الثغرة 1)
      await rejectWaybill(db, w.id, "الختم غير ظاهر");
      const [n] = await driverNotifications(db, me.id);
      expect(n).toMatchObject({ kind: "trip_rejected", href: `/driver/trips/${w.id}` });
      expect(n.body).toContain("الختم غير ظاهر");
      expect((await driverPulse(db, me.id)).last).toBe(n.id);
      await revertWaybill(db, w.id);
    });

    it("مصروف السائق ينتظر الاعتماد ثم يُخصم من عهدته، والرصيد يجمع العمولة والمستحق", async () => {
      const e = await createDriverExpense(db, me, { date: D, kind: "road", amount: 115, reportedPayer: "custody", userId });
      expect(e.description).toBe("مصاريف طريق ورسوم");
      const approver = { isAdmin: false, rows: [{ entity: "expenses", action: "approve", scope: "all" as const }] };
      expect((await officeEvents(db, approver, 1))[0]).toMatchObject({ href: "/expenses?status=pending" });
      expect(e.status).toBe("pending");
      let b = await driverBalances(db, me, D);
      expect(b.pendingExpenses).toBe(115);
      expect(b.custody).toBe(0);
      expect(b.monthCommission).toBe(120);
      expect(b.payable).toBe(120);
      // المعتمد يفصل الضريبة من الإجمالي الذي أدخله السائق
      await approveExpenseWith(db, e.id, { payer: "driver_custody", vatAmount: 15 });
      b = await driverBalances(db, me, D);
      expect(b.custody).toBe(-115);
      expect(b.pendingCount).toBe(0);
      expect(b.movements.map((m) => m.credit).sort()).toEqual([100, 15].sort());
      const r = await reportBreakdown(db, me, { date: D, description: "صوت في الفرامل", priority: "urgent", userId });
      expect(r.vehicleId).toBe(me.vehicle!.id);
      expect((await driverBreakdowns(db, me.id))[0].r.status).toBe("pending_supervisor");
    });

    it("عهدة الرحلة: تُقيد على السائق عند الإرسال، وتُقفل بعده، ويُعكس قيدها بإلغاء الإرسال ما لم يسجّل السائق شيئاً", async () => {
      const [box] = await db.select().from(s.accounts).where(eq(s.accounts.code, "110101"));
      const w = await createWaybill(db, { waybillDate: D, customerId, routeId, shipper: "مصنع", consignee: "مستودع", vehicleId: me.vehicle!.id, driverId: me.id, tripCustody: 750, userId });
      expect(Number(w.tripCustody)).toBe(750);
      const before = (await driverBalances(db, me, D)).custody;
      await expect(sendTrip(db, w.id)).rejects.toThrow("اختر الصندوق");
      const r = await sendTrip(db, w.id, { cashAccountId: box.id, date: D, userId });
      expect(r.paymentNumber).toMatch(/^PV-/);
      expect((await driverBalances(db, me, D)).custody).toBe(before + 750);
      expect((await tripDetail(db, me.id, w.id)).trip.tripCustody).toBe("750.000");
      // بعد الإرسال: لا تغيير للعهدة أو السائق، ولا حذف، ولا إرسال مكرر
      await expect(patchWaybill(db, w.id, { tripCustody: 900 })).rejects.toThrow("ألغِ الإرسال");
      await expect(patchWaybill(db, w.id, { driverId: otherDriverId })).rejects.toThrow("ألغِ الإرسال");
      await expect(deleteWaybill(db, w.id, { reason: "x" })).rejects.toThrow("ألغِ الإرسال");
      await expect(sendTrip(db, w.id, { cashAccountId: box.id })).rejects.toThrow("من قبل");
      await patchWaybill(db, w.id, { consignee: "مستودع 2" }); // غير ذلك يُعدّل عادي
      // إلغاء الإرسال يعكس العهدة ويحذف سندها
      await unsendTrip(db, w.id, userId);
      expect((await driverBalances(db, me, D)).custody).toBe(before);
      expect(await db.select().from(s.payments).where(eq(s.payments.number, r.paymentNumber!))).toHaveLength(0);
      await patchWaybill(db, w.id, { tripCustody: 900 });
      // بعد أن يسجّل السائق التحميل لا يُلغى الإرسال
      await sendTrip(db, w.id, { cashAccountId: box.id, date: D });
      await recordDriverStage(db, me.id, w.id, "loading", { userId });
      await expect(unsendTrip(db, w.id)).rejects.toThrow("تحميل");
      const bulk = await bulkTrips(db, [w.id], "unsend");
      expect([bulk.done.length, bulk.skipped.length]).toEqual([0, 1]);
      expect((await driverBalances(db, me, D)).custody).toBe(before + 900);
    });

    it("عهدة الرحلة «لم تُصرف بعد»: تُرسل دون سند، وتظهر في «سندات صرف تحت المراجعة» وتُصرف منها مرة واحدة", async () => {
      const { disburseTripCustody } = await import("@/lib/trip-dispatch");
      const { undisbursedCustody } = await import("@/lib/unpaid");
      const [box] = await db.select().from(s.accounts).where(eq(s.accounts.code, "110101"));
      const w = await createWaybill(db, { waybillDate: D, customerId, routeId, shipper: "مصنع", consignee: "مستودع", vehicleId: me.vehicle!.id, driverId: me.id, tripCustody: 300, userId });
      const before = (await driverBalances(db, me, D)).custody;
      await expect(disburseTripCustody(db, w.id, { cashAccountId: box.id })).rejects.toThrow("لم تُرسل");
      const r = await sendTrip(db, w.id, { deferCustody: true, date: D, userId });
      expect(r.paymentNumber).toBeNull();
      expect((await driverBalances(db, me, D)).custody).toBe(before);
      expect((await undisbursedCustody(db)).map((x) => x.id)).toContain(w.id);
      await expect(disburseTripCustody(db, w.id, {})).rejects.toThrow("اختر الصندوق");
      const d = await disburseTripCustody(db, w.id, { cashAccountId: box.id, date: D, userId });
      expect(d.paymentNumber).toMatch(/^PV-/);
      expect((await driverBalances(db, me, D)).custody).toBe(before + 300);
      expect((await undisbursedCustody(db)).map((x) => x.id)).not.toContain(w.id);
      await expect(disburseTripCustody(db, w.id, { cashAccountId: box.id })).rejects.toThrow("من قبل");
      // إلغاء الإرسال يعكس السند المصروف لاحقاً أيضاً
      await unsendTrip(db, w.id, userId);
      expect((await driverBalances(db, me, D)).custody).toBe(before);
    });

    it("ضغطتان متزامنتان على «إرسال للسائق» تصرفان سند عهدة واحداً، وإلغاءان متزامنان يعكسانه مرة واحدة", async () => {
      const [box] = await db.select().from(s.accounts).where(eq(s.accounts.code, "110101"));
      const w = await createWaybill(db, { waybillDate: D, customerId, routeId, shipper: "مصنع", consignee: "مستودع", vehicleId: me.vehicle!.id, driverId: me.id, tripCustody: 400, userId });
      const before = (await driverBalances(db, me, D)).custody;
      const sends = await Promise.allSettled([sendTrip(db, w.id, { cashAccountId: box.id, date: D }), sendTrip(db, w.id, { cashAccountId: box.id, date: D })]);
      expect(sends.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(String((sends.find((r) => r.status === "rejected") as PromiseRejectedResult).reason)).toContain("من قبل");
      expect(await db.select().from(s.payments).where(eq(s.payments.reference, w.number))).toHaveLength(1);
      expect((await driverBalances(db, me, D)).custody).toBe(before + 400);
      const unsends = await Promise.allSettled([unsendTrip(db, w.id), unsendTrip(db, w.id)]);
      expect(unsends.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(await db.select().from(s.payments).where(eq(s.payments.reference, w.number))).toHaveLength(0);
      expect((await driverBalances(db, me, D)).custody).toBe(before);
    });

    it("الفاتورة المباشرة برحلة سائق: شحنة مرتبطة لا تدخل الفوترة، تُرسل من الفاتورة، ولا تُحذف الفاتورة وهي مرسلة", async () => {
      const [box] = await db.select().from(s.accounts).where(eq(s.accounts.code, "110101"));
      const [rev] = await db.select().from(s.accounts).where(eq(s.accounts.code, "4101"));
      const line = { description: "نقل خاص", quantity: 1, unitPrice: 2000, discountPercent: 0, amount: 2000, vatRate: 15, vatAmount: 300, taxCodeId: null, accountId: rev.id, costCenterId: null };
      const head = { customerId, invoiceDate: D, dueDate: D, currencyCode: "SAR", lines: [line], userId };
      const trip = { routeId, vehicleId: me.vehicle!.id, shipper: "مصنع", consignee: "مستلم", tripCustody: 300 };
      const inv = await createDirectInvoice(db, { ...head, trip });
      const t1 = (await currentTrip(db, inv.id))!;
      expect([t1.driverId, t1.tripCustody, t1.sentToDriverAt]).toEqual([me.id, 300, null]);
      const [wb] = await db.select().from(s.waybills).where(eq(s.waybills.id, t1.id));
      expect([Number(wb.amount), wb.sourceInvoiceId]).toEqual([2000, inv.id]);
      expect(await invoiceTripIds(db, [inv.id])).toEqual([t1.id]);
      // تعديل البنود يحدّث مبلغ الرحلة، وتبقى خارج «بانتظار الفوترة» حتى بعد اعتمادها
      await updateDirectInvoice(db, inv.id, { ...head, lines: [{ ...line, unitPrice: 2500, amount: 2500, vatAmount: 375 }] });
      expect(Number((await db.select().from(s.waybills).where(eq(s.waybills.id, t1.id)))[0].amount)).toBe(2500);
      const listed = async () => (await listSalesInvoices(db, parseDocFilter({}, ["draft", "issued"], D))).find((r) => r.i.id === inv.id)!;
      expect([(await listed()).trips, (await listed()).tripsSent]).toEqual([1, 0]);
      await sendTrip(db, t1.id, { cashAccountId: box.id, date: D });
      expect([(await listed()).trips, (await listed()).tripsSent]).toEqual([1, 1]);
      await expect(deleteInvoice(db, inv.id, { reason: "x" })).rejects.toThrow("ألغِ الإرسال");
      await expect(updateDirectInvoice(db, inv.id, { ...head, trip: { ...trip, tripCustody: 500 } })).rejects.toThrow("ألغِ الإرسال");
      await unsendTrip(db, t1.id);
      const queued = async () => (await invoicingQueue(db)).find((x) => x.customerId === customerId)?.count ?? 0;
      const q0 = await queued();
      await setWaybillStatus(db, t1.id, "approved", { canOverride: true, overrideReason: "اختبار" });
      expect(await queued()).toBe(q0);
      await expect(invoiceSelectedWaybills(db, [t1.id], { invoiceDate: D })).resolves.toMatchObject({ created: [] });
      // إزالة الرحلة من الفاتورة بعد اعتمادها تُرفض، وقبل الاعتماد تُحذف الشحنة المرتبطة
      await expect(updateDirectInvoice(db, inv.id, { ...head, trip: null })).rejects.toThrow("أرجعها");
      await setWaybillStatus(db, t1.id, "draft", {});
      await updateDirectInvoice(db, inv.id, { ...head, trip: null });
      expect(await currentTrip(db, inv.id)).toBeNull();
    });

    it("الفاتورة المباشرة بنافذة الشحنة: سطر نقل بالأساسي والمكونات، تُرسل على مرحلة التسليم، وتُعتمد رحلتها مع الإصدار", async () => {
      const [box] = await db.select().from(s.accounts).where(eq(s.accounts.code, "110101"));
      const head = { customerId, invoiceDate: D, dueDate: D, currencyCode: "SAR", lines: [], userId };
      const trip = { priced: true, routeId, vehicleId: me.vehicle!.id, shipper: "مصنع", consignee: "مستلم", driverCommission: 150, amount: 1000, priceComponents: [{ kind: "waiting", quantity: 2, unitPrice: 100 }], weightTons: 20, containerNumber: "MSKU1", tripCustody: 0 };
      await expect(createDirectInvoice(db, { ...head, trip: { ...trip, amount: 0, priceComponents: [] } })).rejects.toThrow("سعر النقل");
      const inv = await createDirectInvoice(db, { ...head, trip });
      const lines = await db.select().from(s.salesInvoiceLines).where(eq(s.salesInvoiceLines.invoiceId, inv.id));
      expect(lines).toHaveLength(1);
      expect([lines[0].trip, lines[0].kind, Number(lines[0].amount), lines[0].lineNo]).toEqual([true, "manual", 1200, 1]);
      expect(lines[0].description).toContain("خدمة نقل");
      expect(lines[0].details).toContain("أساسي 1,000");
      const t1 = (await currentTrip(db, inv.id))!;
      expect([t1.priced, t1.amount, t1.priceComponents?.length, t1.driverCommission, t1.weightTons, t1.containerNumber]).toEqual([true, 1000, 1, 150, 20, "MSKU1"]);
      // التعديل يعيد بناء سطر النقل (لا يتكرر) ويحفظ البند الإضافي معه
      const [rev] = await db.select().from(s.accounts).where(eq(s.accounts.code, "4101"));
      const extra = { description: "تخزين", quantity: 1, unitPrice: 100, discountPercent: 0, amount: 100, vatRate: 15, vatAmount: 15, taxCodeId: null, accountId: rev.id, costCenterId: null };
      await updateDirectInvoice(db, inv.id, { ...head, lines: [extra], trip: { ...trip, amount: 1300 } });
      const after = await db.select().from(s.salesInvoiceLines).where(eq(s.salesInvoiceLines.invoiceId, inv.id)).orderBy(s.salesInvoiceLines.lineNo);
      expect(after.map((l) => [l.trip, Number(l.amount)])).toEqual([[true, 1500], [false, 100]]);
      // تعديل الرأس دون تمرير الرحلة يبقي سطر النقل
      await updateDirectInvoice(db, inv.id, { ...head, lines: [extra], notes: "ملاحظة" });
      expect((await db.select().from(s.salesInvoiceLines).where(and(eq(s.salesInvoiceLines.invoiceId, inv.id), eq(s.salesInvoiceLines.trip, true)))).length).toBe(1);
      // الإرسال على مرحلة التسليم: «في الطريق» ولا يبقى للسائق إلا «تم التسليم»
      await sendTrip(db, t1.id, { cashAccountId: box.id, date: D, atDelivery: true });
      const [sentRow] = await db.select().from(s.waybills).where(eq(s.waybills.id, t1.id));
      expect([sentRow.status, sentRow.deliverOnly, !!sentRow.driverAcceptedAt]).toEqual(["in_transit", true, true]);
      expect((await tripDetail(db, me.id, t1.id)).next).toEqual(["delivery"]);
      // الإصدار يعتمد الرحلة ويقيد عمولة السائق، والإرجاع يعيدها «في الطريق» ويلغي قيدها
      await issueInvoice(db, inv.id, userId);
      const [approved] = await db.select().from(s.waybills).where(eq(s.waybills.id, t1.id));
      expect(approved.status).toBe("approved");
      expect(approved.journalEntryId).not.toBeNull();
      expect((await tripDetail(db, me.id, t1.id)).next).toEqual(["delivery"]);
      await revertInvoice(db, inv.id);
      const [back] = await db.select().from(s.waybills).where(eq(s.waybills.id, t1.id));
      expect([back.status, back.journalEntryId]).toEqual(["in_transit", null]);
      await unsendTrip(db, t1.id);
      const [unsent] = await db.select().from(s.waybills).where(eq(s.waybills.id, t1.id));
      expect([unsent.status, unsent.deliverOnly, unsent.sentToDriverAt]).toEqual(["draft", false, null]);
    });

    it("الفاتورة المباشرة بناقل خارجي: تكلفة الناقل دين له عند الإصدار، وتلغى بالإرجاع", async () => {
      const carrier = (await createParty(db, { nameAr: "ناقل الفاتورة المباشرة", roles: ["carrier"] })).id;
      const inv = await createDirectInvoice(db, { customerId, invoiceDate: D, dueDate: D, currencyCode: "SAR", lines: [], userId, trip: { priced: true, routeId, carrierId: carrier, carrierCost: 700, carrierPlate: "ا ب ج 1", shipper: "مصنع", consignee: "مستلم", amount: 900 } });
      const t1 = (await currentTrip(db, inv.id))!;
      expect([t1.carrierId, t1.carrierCost, t1.vehicleId]).toEqual([carrier, 700, null]);
      await issueInvoice(db, inv.id, userId);
      const [w] = await db.select().from(s.waybills).where(eq(s.waybills.id, t1.id));
      expect(w.status).toBe("approved");
      const jl = await db
        .select({ code: s.accounts.code, credit: s.journalLines.credit, debit: s.journalLines.debit, party: s.journalLines.partyId })
        .from(s.journalLines)
        .innerJoin(s.accounts, eq(s.accounts.id, s.journalLines.accountId))
        .where(eq(s.journalLines.entryId, w.journalEntryId!));
      expect(jl.find((l) => l.code.startsWith("2102"))).toMatchObject({ party: carrier });
      expect(Number(jl.find((l) => l.code.startsWith("2102"))!.credit)).toBe(700);
      expect(Number(jl.find((l) => l.code.startsWith("5105"))!.debit)).toBe(700);
      await revertInvoice(db, inv.id);
      const [back] = await db.select().from(s.waybills).where(eq(s.waybills.id, t1.id));
      expect([back.status, back.journalEntryId]).toEqual(["draft", null]);
    });

    it("عدّ رحلات الفواتير في القائمة يطابق التعريف الأصلي (رحلة الفاتورة المباشرة أو شحنة مفوترة فيها)", async () => {
      const rows = await listSalesInvoices(db, parseDocFilter({}, ["draft", "issued"], D), 2000);
      const ref = await db.execute<{ id: string; trips: number; sent: number }>(sql`
        select i.id,
          (select count(*) from waybills w where w.execution = 'fleet' and (w.source_invoice_id = i.id or w.id in (select waybill_id from sales_invoice_lines where invoice_id = i.id and kind = 'waybill')))::int trips,
          (select count(*) from waybills w where w.execution = 'fleet' and w.sent_to_driver_at is not null and (w.source_invoice_id = i.id or w.id in (select waybill_id from sales_invoice_lines where invoice_id = i.id and kind = 'waybill')))::int sent
        from sales_invoices i`);
      const want = new Map(ref.map((r) => [Number(r.id), [r.trips, r.sent]]));
      expect(rows.some((r) => r.trips > 0)).toBe(true);
      for (const r of rows) expect([r.trips, r.tripsSent]).toEqual(want.get(r.i.id));
    });

    it("صفحات القوائم: الصفحات متتالية بلا تكرار ولا نقص، والعدد والإجماليات لكل الصفحات", async () => {
      const f = parseDocFilter({}, ["draft", "issued"], D);
      const all = await listSalesInvoices(db, f, 2000);
      const sum = await summarizeSalesInvoices(db, f);
      expect(sum.n).toBe(all.length);
      expect(sum.total).toBeCloseTo(all.reduce((a, { i }) => a + Number(i.total) * Number(i.exchangeRate), 0), 2);
      expect(sum.due).toBeCloseTo(all.reduce((a, { i }) => a + (Number(i.total) - Number(i.paidAmount)) * Number(i.exchangeRate), 0), 2);
      const size = 3;
      const paged: number[] = [];
      for (let off = 0; off < all.length + size; off += size) paged.push(...(await listSalesInvoices(db, f, size, off)).map((r) => r.i.id));
      expect(paged).toEqual(all.map((r) => r.i.id));

      const entries = await listEntries(db, {}, 5000);
      expect(await countEntries(db, {})).toBe(entries.length);
      const second = await listEntries(db, {}, 2, 2);
      expect(second.map((x) => x.e.id)).toEqual(entries.slice(2, 4).map((x) => x.e.id));

      const wf = parseWaybillFilter({ period: "all" }, D);
      const wb = await listWaybills(db, wf, 5000);
      expect(wb.total.n).toBe(wb.rows.length);
      expect(wb.total.amount).toBeCloseTo(wb.rows.reduce((a, r) => a + Number(r.w.amount), 0), 2);
      expect((await listWaybills(db, wf, 2, 1)).rows.map((r) => r.w.id)).toEqual(wb.rows.slice(1, 3).map((r) => r.w.id));
      expect(pageOf("3")).toEqual({ page: 3, offset: 2 * PAGE_SIZE });
      expect(pageOf("x").page).toBe(1);
      expect(pageOf("-2").page).toBe(1);
    });

    it("مصاريف السائق الجديدة: لرحلة أو عامة، تعديل وإلغاء «رُفع بالخطأ»، والمعتمد يحدد الدافع ويفصل الضريبة، والإشعارات", async () => {
      const [box] = await db.select().from(s.accounts).where(eq(s.accounts.code, "110101"));
      const [mt] = await db.select().from(s.maintenanceTypes).orderBy(s.maintenanceTypes.sortOrder).limit(1);
      const w = await createWaybill(db, { waybillDate: D, customerId, routeId, shipper: "مصنع", consignee: "مستودع", vehicleId: me.vehicle!.id, driverId: me.id, tripCustody: 1000, userId });
      await markNotificationsRead(db, me.id);
      // الشحنة التي غيّر المكتب حالتها لا تظهر للسائق قبل إرسالها
      await setWaybillStatus(db, w.id, "in_transit", {});
      expect((await driverTrips(db, me.id, { open: true })).some((x) => x.id === w.id)).toBe(false);
      await setWaybillStatus(db, w.id, "draft", { userId });
      await db.delete(s.tripStages).where(eq(s.tripStages.waybillId, w.id));
      // العهدة تُصرف من أي حساب تفصيلي، مثل عهدة موظف إداري، لا الصندوق فقط
      const [admin] = await db.select().from(s.accounts).where(and(sql`${s.accounts.code} like '1%'`, sql`${s.accounts.code} not like '110%'`, eq(s.accounts.isPostable, true))).limit(1);
      await sendTrip(db, w.id, { cashAccountId: admin.id, date: D, userId });
      expect((await driverTrips(db, me.id, { open: true })).some((x) => x.id === w.id)).toBe(true);
      await unsendTrip(db, w.id, userId);
      await sendTrip(db, w.id, { cashAccountId: box.id, date: D, userId });
      expect((await driverNotifications(db, me.id))[0]).toMatchObject({ kind: "trip_sent", href: `/driver/trips/${w.id}` });
      expect(await unreadCount(db, me.id)).toBe(3); // إرسال وإلغاء ثم إرسال
      const before = (await driverBalances(db, me, D)).custody;
      // ديزل من العهدة، وصيانة قال السائق إن الشركة دفعتها
      const diesel = await createDriverExpense(db, me, { date: D, kind: "diesel", amount: 230, reportedPayer: "custody", waybillId: w.id, userId });
      expect(diesel.description).toBe(`ديزل · رحلة ${w.number}`);
      await expect(createDriverExpense(db, me, { date: D, kind: "maintenance", amount: 50, reportedPayer: "company", waybillId: w.id })).rejects.toThrow("نوع الصيانة");
      const fix = await createDriverExpense(db, me, { date: D, kind: "maintenance", amount: 400, reportedPayer: "company", waybillId: w.id, maintenanceTypeId: mt.id });
      let [sum] = await tripCustodySummary(db, me.id, [w.id]);
      // ما دفعته الشركة لا ينتظر من العهدة
      expect(sum).toMatchObject({ custody: 1000, approved: 0, pending: 230, remaining: 770 });
      // تعديل ما ينتظر الاعتماد، ثم «رُفع بالخطأ» يلغيه ولا يحذفه
      await updateDriverExpense(db, me, diesel.id, { date: D, kind: "diesel", amount: 345, reportedPayer: "custody", waybillId: w.id });
      const extra = await createDriverExpense(db, me, { date: D, kind: "road", amount: 20, reportedPayer: "custody", waybillId: w.id });
      await voidDriverExpense(db, me.id, extra.id, null);
      const voided = (await driverExpenses(db, me.id, w.id)).find((x) => x.e.id === extra.id)!;
      expect([voided.e.status, voided.e.voidReason]).toEqual(["voided", "رُفع بالخطأ"]);
      await expect(voidDriverExpense(db, me.id, extra.id)).rejects.toThrow("ينتظر الاعتماد");
      await expect(approveExpense(db, extra.id)).rejects.toThrow("ألغاه السائق");
      // الاعتماد الجماعي لا يخصم ما قالت الشركة إنها دفعته من العهدة
      await expect(approveExpense(db, fix.id)).rejects.toThrow("اعتمده منفرداً");
      await expect(approveExpenseWith(db, fix.id, { payer: "cash" })).rejects.toThrow("الصندوق");
      await expect(approveExpenseWith(db, fix.id, { payer: "cash", cashAccountId: box.id, vatAmount: 100 })).rejects.toThrow("15%");
      await approveExpenseWith(db, fix.id, { payer: "cash", cashAccountId: box.id, vatAmount: 52.17, vendorName: "ورشة النور" });
      const [fixed] = await db.select().from(s.expenses).where(eq(s.expenses.id, fix.id));
      expect([Number(fixed.amount), Number(fixed.vatAmount), fixed.payer, fixed.vendorName]).toEqual([347.83, 52.17, "cash", "ورشة النور"]);
      await approveExpenseWith(db, diesel.id, { payer: "driver_custody", vatAmount: 45 });
      expect((await driverBalances(db, me, D)).custody).toBe(before - 345);
      [sum] = await tripCustodySummary(db, me.id, [w.id]);
      expect(sum).toMatchObject({ approved: 345, pending: 0, remaining: 655 });
      // المصروف المعتمد يمنع إلغاء الإرسال، والرفض يصل للسائق بسببه
      await expect(unsendTrip(db, w.id)).rejects.toThrow("مصروف");
      const mine = (await driverNotifications(db, me.id)).filter((n) => n.kind === "expense_approved" && [fix.number, diesel.number].some((x) => n.body?.startsWith(x)));
      expect(mine).toHaveLength(2);
      const bad = await createDriverExpense(db, me, { date: D, kind: "tires", amount: 90, reportedPayer: "custody" });
      await rejectExpense(db, bad.id, "الإيصال غير واضح");
      expect((await driverNotifications(db, me.id))[0]).toMatchObject({ kind: "expense_rejected", body: `${bad.number}: الإيصال غير واضح` });
      await expect(updateDriverExpense(db, me, bad.id, { date: D, kind: "tires", amount: 80, reportedPayer: "custody" })).rejects.toThrow("ينتظر الاعتماد");
    });

    it("مراحل الرحلة: التراجع عن آخر مرحلة يعيد الحالة، والاعتماد لا يُنهي الرحلة عند السائق", async () => {
      const w = await createWaybill(db, { waybillDate: D, customerId, routeId, shipper: "مصنع", consignee: "مستودع", vehicleId: me.vehicle!.id, driverId: me.id, userId });
      await expect(undoDriverStage(db, me.id, w.id)).rejects.toThrow("لا توجد مرحلة");
      await recordDriverStage(db, me.id, w.id, "loading", { odometer: 1000, userId });
      await recordDriverStage(db, me.id, w.id, "delivery", { userId });
      expect((await tripDetail(db, me.id, w.id)).trip.status).toBe("delivered");
      expect(await undoDriverStage(db, me.id, w.id)).toBe("delivery");
      let d = await tripDetail(db, me.id, w.id);
      expect([d.trip.status, d.next]).toEqual(["in_transit", ["delivery"]]);
      await undoDriverStage(db, me.id, w.id);
      d = await tripDetail(db, me.id, w.id);
      expect([d.trip.status, d.next]).toEqual(["draft", ["loading"]]);
      await expect(undoDriverStage(db, otherDriverId, w.id)).rejects.toThrow("ليست لك");
      await recordDriverStage(db, me.id, w.id, "loading", { userId });
      await setWaybillStatus(db, w.id, "approved", { canOverride: true, overrideReason: "اختبار" });
      // الاعتماد مراجعة قبل الفوترة: يبقى للسائق «تم التسليم» والرحلة مفتوحة عنده
      d = await tripDetail(db, me.id, w.id);
      expect([d.trip.status, d.next]).toEqual(["in_transit", ["delivery"]]);
      expect((await driverTrips(db, me.id, { open: true })).some((x) => x.id === w.id)).toBe(true);
      await recordDriverStage(db, me.id, w.id, "delivery", { userId });
      const [after] = await db.select({ status: s.waybills.status }).from(s.waybills).where(eq(s.waybills.id, w.id));
      expect(after.status).toBe("approved");
      expect((await tripDetail(db, me.id, w.id)).trip.status).toBe("approved");
      expect((await driverTrips(db, me.id, { open: false })).some((x) => x.id === w.id)).toBe(true);
      // التراجع عن التسليم بعد الاعتماد لا يغيّر حالة المستند
      await undoDriverStage(db, me.id, w.id, userId);
      const [still] = await db.select({ status: s.waybills.status }).from(s.waybills).where(eq(s.waybills.id, w.id));
      expect(still.status).toBe("approved");
    });

    it("طلب الصيانة بنوعه، والسلفة من العهدة تُقيد على عهدة السائق وتُقسط وتصل للسائق", async () => {
      const [mt] = await db.select().from(s.maintenanceTypes).orderBy(s.maintenanceTypes.sortOrder).limit(1);
      const r = await reportBreakdown(db, me, { date: D, maintenanceTypeId: mt.id, description: "تسريب", priority: "normal", userId });
      expect([r.description, r.maintenanceTypeId]).toEqual([`${mt.nameAr} – تسريب`, mt.id]);
      const before = (await driverBalances(db, me, D)).custody;
      const req = await hr.requestCommissionAdvance(db, { driverId: me.id, amount: 600, source: "custody", today: D });
      expect(req.source).toBe("custody");
      const adv = await hr.approveAdvanceRequest(db, req.id, { installment: 200, userId });
      expect([Number(adv.installment), Number(adv.amount)]).toEqual([200, 600]);
      // مدين سلف الموظفين، دائن عهدة السائق
      expect((await driverBalances(db, me, D)).custody).toBe(before - 600);
      expect((await driverNotifications(db, me.id))[0]).toMatchObject({ kind: "advance_approved" });
    });
  });

  describe("المخالفات المرورية", () => {
    it("تُقيد على السائق المسند أو على الشركة، وتُخصم في المسير مرة واحدة، وتُسدد للمرور بقيد واحد", async () => {
      const linesOf = async (entryId: number) => {
        const rows = await db.select({ l: s.journalLines, code: s.accounts.code }).from(s.journalLines).innerJoin(s.accounts, eq(s.accounts.id, s.journalLines.accountId)).where(eq(s.journalLines.entryId, entryId));
        return rows.map(({ l, code }) => ({ code, debit: Number(l.debitBase), credit: Number(l.creditBase), cc: l.costCenterId, driver: l.driverId, account: l.accountId }));
      };
      const balance = async (accountId: number) => {
        const [r] = await db
          .select({ b: sql<string>`coalesce(sum(${s.journalLines.creditBase} - ${s.journalLines.debitBase}), 0)` })
          .from(s.journalLines)
          .innerJoin(s.journalEntries, eq(s.journalEntries.id, s.journalLines.entryId))
          .where(sql`${s.journalEntries.status} = 'posted' and ${s.journalLines.accountId} = ${accountId}`);
        return Number(r.b);
      };
      const v = await createVehicle(db, { plate: "م خ ل 909", chassis: "CH-VIO" });
      const d = await createDriver(db, { nameAr: "سائق المخالفات" });
      const [drv] = await db.select().from(s.drivers).where(eq(s.drivers.id, d.id));
      await updateEmployee(db, drv.employeeId, { basicSalary: 3000, hireDate: `${YEAR}-01-01` });
      await assignVehicle(db, { vehicleId: v.id, driverId: d.id, fromDate: `${YEAR}-12-01` });
      const [emp] = await db.select().from(s.employees).where(eq(s.employees.id, drv.employeeId));
      const driverPayable = emp.payableAccountId!;
      const payable2108 = acc["2108"];
      const before2108 = await balance(payable2108);

      // السائق يُعرف من الإسناد
      const v1 = await createViolation(db, { violationDate: `${YEAR}-12-05`, vehicleId: v.id, reference: "TR-1001", violationType: "تجاوز السرعة", amount: 500, chargeTo: "driver" });
      expect(v1.driverId).toBe(d.id);
      expect(await linesOf(v1.journalEntryId)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ account: driverPayable, debit: 500, driver: d.id }),
          expect.objectContaining({ code: "2108", credit: 500 }),
        ]),
      );
      await expect(createViolation(db, { violationDate: `${YEAR}-12-07`, vehicleId: v.id, reference: "TR-1001", violationType: "وقوف", amount: 100, chargeTo: "driver" })).rejects.toThrow("مسجل مسبقاً");
      await expect(createViolation(db, { violationDate: `${YEAR}-11-20`, vehicleId: v.id, violationType: "وقوف", amount: 100, chargeTo: "driver" })).rejects.toThrow("لا يوجد سائق");

      // على الشركة: مصروف على مركز تكلفة المركبة
      const v2 = await createViolation(db, { violationDate: `${YEAR}-12-06`, vehicleId: v.id, violationType: "حمولة زائدة", location: "ميزان الخرج", amount: 300, chargeTo: "company" });
      expect((await linesOf(v2.journalEntryId)).find((l) => l.code === "5113")).toMatchObject({ debit: 300, cc: v.costCenterId });

      // المسير يخصمها، ومخالفة لاحقة تمنع الاعتماد حتى التحديث
      const run = await createPayrollRun(db, { month: `${YEAR}-12` });
      let [line] = await db.select().from(s.payrollLines).where(sql`${s.payrollLines.runId} = ${run.id} and ${s.payrollLines.employeeId} = ${drv.employeeId}`);
      expect(Number(line.violations)).toBe(500);
      expect(Number(line.net)).toBe(2500);
      const v3 = await createViolation(db, { violationDate: `${YEAR}-12-10`, vehicleId: v.id, violationType: "قطع إشارة", amount: 200, chargeTo: "driver" });
      await expect(approvePayrollRun(db, run.id)).rejects.toThrow("تحديث المسير");
      await refreshPayrollRun(db, run.id);
      [line] = await db.select().from(s.payrollLines).where(sql`${s.payrollLines.runId} = ${run.id} and ${s.payrollLines.employeeId} = ${drv.employeeId}`);
      expect(Number(line.violations)).toBe(700);
      expect(Number(line.net)).toBe(2300);
      await approvePayrollRun(db, run.id);
      // ذمة السائق بعد الاعتماد = الصافي بالضبط (الخصم قُيد عند التسجيل ولم يتكرر)
      expect(await balance(driverPayable)).toBe(2300);
      await expect(deleteViolation(db, v1.id, { reason: "خطأ" })).rejects.toThrow("أرجعه لمسودة");
      expect((await listViolations(db, { driverId: d.id, chargeTo: "driver" })).map((x) => x.run)).toEqual([run.number, run.number]);

      // السداد للمرور
      await expect(payViolations(db, [v1.id, v2.id], { paymentDate: `${YEAR}-12-05`, cashAccountId: acc["110101"] })).rejects.toThrow("قبل تاريخ");
      const pay = await payViolations(db, [v1.id, v2.id], { paymentDate: `${YEAR}-12-15`, cashAccountId: acc["110101"] });
      const pl = await linesOf(pay.id);
      expect(pl.filter((l) => l.code === "2108").reduce((a, l) => a + l.debit, 0)).toBe(800);
      expect(pl.find((l) => l.code === "110101")).toMatchObject({ credit: 800 });
      expect(await balance(payable2108)).toBe(before2108 + 200);
      await expect(payViolations(db, [v1.id], { paymentDate: `${YEAR}-12-16`, cashAccountId: acc["110101"] })).rejects.toThrow("مسددة مسبقاً");
      await expect(deleteViolation(db, v2.id, { reason: "خطأ" })).rejects.toThrow("ألغِ السداد");
      expect(await revertViolationPayment(db, v2.id)).toBe(2);
      expect(await balance(payable2108)).toBe(before2108 + 1000);
      const sum = await violationSummary(db);
      expect(sum.unpaidCount).toBeGreaterThanOrEqual(3);

      // الحذف يلغي القيد ويُسجل، والمسير المعاد لمسودة يسمح بحذف ما خصمه
      await deleteViolation(db, v2.id, { reason: "مكررة" });
      expect(await db.select().from(s.journalEntries).where(eq(s.journalEntries.id, v2.journalEntryId))).toHaveLength(0);
      await revertPayrollRun(db, run.id);
      await deleteViolation(db, v3.id, { reason: "أُلغيت من المرور" });
      await expect(approvePayrollRun(db, run.id)).rejects.toThrow("تحديث المسير");
      await refreshPayrollRun(db, run.id);
      [line] = await db.select().from(s.payrollLines).where(sql`${s.payrollLines.runId} = ${run.id} and ${s.payrollLines.employeeId} = ${drv.employeeId}`);
      expect(Number(line.violations)).toBe(500);
      // حذف الموظف من المسودة: لا يعيده «تحديث المسير»، وتُفك مخالفاته فتنتظر مسيراً آخر؛ و«إرجاع» يعيده بها
      const lineOf = async () => db.select().from(s.payrollLines).where(sql`${s.payrollLines.runId} = ${run.id} and ${s.payrollLines.employeeId} = ${drv.employeeId}`);
      await setPayrollLineExcluded(db, run.id, drv.employeeId!, true);
      expect(await lineOf()).toHaveLength(0);
      await refreshPayrollRun(db, run.id);
      expect(await lineOf()).toHaveLength(0);
      expect((await db.select().from(s.trafficViolations).where(eq(s.trafficViolations.id, v1.id)))[0].payrollRunId).toBeNull();
      await setPayrollLineExcluded(db, run.id, drv.employeeId!, false);
      expect(Number((await lineOf())[0].violations)).toBe(500);
      const logs = await db.select().from(s.deletionLog).where(eq(s.deletionLog.entity, "traffic_violation"));
      expect(logs).toHaveLength(2);
    });

    it("معادلة السطر تطرح المخالفات من الصافي", () => {
      const base = { basic: 3000, housing: 0, otherAllowances: 0, absenceDays: 0, additions: 0, deductions: 0, commissions: 150, advanceDeduction: 0, isSaudi: false, gosiSubject: false, serviceYears: 1 };
      expect(computePayrollLine({ ...base, violations: 400 }).net).toBe(computePayrollLine(base).net - 400);
    });
  });

  describe("تحسينات الأسطول: القوائم المضافة والتسليم والوثائق", () => {
    it("قائمة يضيف لها المستخدم: العنصر يتصرف مثل قيمته الأساسية", async () => {
      const added = await addCustomValue(db, "asset_kind", "معدة ثقيلة", "head");
      expect(added.value).toMatch(/^head~\d+$/);
      // الاسم نفسه لا يتكرر، واسم القيمة الأساسية يعيدها هي
      expect((await addCustomValue(db, "asset_kind", "معدة ثقيلة", "head")).value).toBe(added.value);
      expect((await addCustomValue(db, "asset_kind", "مقطورة (سطحة)", "trailer")).value).toBe("trailer");
      await expect(addCustomValue(db, "vehicle_status", "في الحجز", "x")).rejects.toThrow("يتصرف مثل");
      const opts = await customListOptions(db, "asset_kind");
      expect(opts.map((o) => o.value)).toEqual(["head", "trailer", added.value]);
      expect(splitCustom(added.value)).toEqual({ base: "head", classId: Number(added.value.split("~")[1]) });
      expect(splitCustom("owned")).toEqual({ base: "owned", classId: null });
      const free = await addCustomValue(db, "violation_type", "عدم ربط الحمولة");
      expect(free).toEqual({ value: "عدم ربط الحمولة", label: "عدم ربط الحمولة" });
      await expect(checkCustomValue(db, "vehicle_status", "head", splitCustom(added.value).classId)).rejects.toThrow("غير موجود");
    });

    it("اللوحة لا تتكرر ولو اختلفت الكتابة، والشاسيه اختياري", async () => {
      expect(joinPlate("ابج", "١٢٣٤")).toBe("ا ب ج 1234");
      expect(splitPlate("أ ب ج 1234")).toEqual({ letters: "أ ب ج", numbers: "1234" });
      const v = await createVehicle(db, { plate: "ق ل م 4321" });
      expect(v.chassis).toBeNull();
      await createVehicle(db, { plate: "ق ل م 4322" });
      await expect(createVehicle(db, { plate: "قلم4321" })).rejects.toThrow("مسجلة مسبقاً");
      await expect(assertPlateFree(db, "ق ل م  4321", v.id)).resolves.toBeUndefined();
    });

    it("تسليم المركبة لسائق آخر: تسليم واستلام بخطوة واحدة", async () => {
      const v = await createVehicle(db, { plate: "ه ن د 55", odometer: 1000 });
      const d1 = await createDriver(db, { nameAr: "سائق التسليم الأول" });
      const d2 = await createDriver(db, { nameAr: "سائق التسليم الثاني" });
      const a = await assignVehicle(db, { vehicleId: v.id, driverId: d1.id, fromDate: `${YEAR}-11-01` });
      await expect(handoverVehicle(db, { assignmentId: a.id, driverId: d1.id, date: `${YEAR}-11-10` })).rejects.toThrow("غير السائق الحالي");
      const b = await handoverVehicle(db, { assignmentId: a.id, driverId: d2.id, date: `${YEAR}-11-10`, odometer: 1500, notes: "سليمة" });
      const [old] = await db.select().from(s.vehicleAssignments).where(eq(s.vehicleAssignments.id, a.id));
      expect(old).toMatchObject({ toDate: `${YEAR}-11-10`, odometerEnd: 1500 });
      expect(b).toMatchObject({ vehicleId: v.id, driverId: d2.id, fromDate: `${YEAR}-11-10`, odometerStart: 1500, toDate: null });
      expect(b.notes).toContain("سائق التسليم الأول");
      // فشل الاستلام (عداد أقل) يلغي التسليم أيضاً
      const d3 = await createDriver(db, { nameAr: "سائق التسليم الثالث" });
      await expect(handoverVehicle(db, { assignmentId: b.id, driverId: d3.id, date: `${YEAR}-11-20`, odometer: 1200 })).rejects.toThrow();
      const [still] = await db.select().from(s.vehicleAssignments).where(eq(s.vehicleAssignments.id, b.id));
      expect(still.toDate).toBeNull();
    });

    it("محضر استلام وتسليم المركبة: الاستلام ثم لسائق آخر ثم للشركة، مع العدد والأدوات", async () => {
      const v = await createVehicle(db, { plate: "م ح ض 77", odometer: 2000, make: "فولفو", model: "FH" });
      const d1 = await createDriver(db, { nameAr: "سائق المحضر الأول" });
      const d2 = await createDriver(db, { nameAr: "سائق المحضر الثاني" });
      await expect(createHandover(db, { kind: "receive", vehicleId: v.id, driverId: d1.id, date: `${YEAR}-11-01`, items: [{ name: "رافعة", qty: 0 }] })).rejects.toThrow("العدد");
      const r = await createHandover(db, {
        kind: "receive",
        vehicleId: v.id,
        driverId: d1.id,
        date: `${YEAR}-11-01`,
        fuelLevel: "half",
        condition: "good",
        companyRep: "مندوب",
        items: [{ name: "إطار احتياطي", qty: 1, condition: "جيد" }, { name: " " }, { name: "صنف المحضر الخاص", qty: 2 }],
      });
      expect(r.number).toMatch(/^HO-\d{4}-\d{6}$/);
      expect(r).toMatchObject({ kind: "receive", toDriverId: d1.id, fromDriverId: null, odometer: 2000 });
      const items = await itemsOfAssignment(db, r.assignmentId!);
      expect(items.map((i) => i.name)).toEqual(["إطار احتياطي", "صنف المحضر الخاص"]);
      expect(await handoverItemNames(db)).toContain("صنف المحضر الخاص");

      const t = await createHandover(db, { kind: "transfer", assignmentId: r.assignmentId, driverId: d2.id, date: `${YEAR}-11-10`, odometer: 2500, items });
      expect(t).toMatchObject({ kind: "transfer", fromDriverId: d1.id, toDriverId: d2.id, closedAssignmentId: r.assignmentId, odometer: 2500 });
      const doc = await handoverDoc(db, t.id);
      expect(doc).toMatchObject({ plate: "م ح ض 77", fromName: "سائق المحضر الأول", toName: "سائق المحضر الثاني" });
      expect(doc!.items).toHaveLength(2);
      const [closed] = await db.select().from(s.vehicleAssignments).where(eq(s.vehicleAssignments.id, r.assignmentId!));
      expect(closed.toDate).toBe(`${YEAR}-11-10`);

      // فشل المحضر لا يترك إسناداً مغلقاً ولا رقماً مستهلكاً بلا مستند
      await expect(createHandover(db, { kind: "return", assignmentId: t.assignmentId, date: `${YEAR}-11-05` })).rejects.toThrow("قبل تاريخ الاستلام");
      const back = await createHandover(db, { kind: "return", assignmentId: t.assignmentId, date: `${YEAR}-11-20`, odometer: 2600 });
      expect(back).toMatchObject({ kind: "return", fromDriverId: d2.id, toDriverId: null, assignmentId: null });
      await expect(createHandover(db, { kind: "return", assignmentId: t.assignmentId, date: `${YEAR}-11-21` })).rejects.toThrow("مسبقاً");
      const map = await handoverByAssignment(db, [r.assignmentId!, t.assignmentId!]);
      expect(map.opened.get(r.assignmentId!)?.id).toBe(r.id);
      expect(map.closed.get(r.assignmentId!)?.id).toBe(t.id);
      expect(map.closed.get(t.assignmentId!)?.id).toBe(back.id);
    });

    it("محضر لإسناد سابق يُنشأ ويُعدَّل ويُطبع، والتاريخ والعداد يتعدلان في الإسناد دون تداخل", async () => {
      const v = await createVehicle(db, { plate: "ق د م 55", odometer: 1000 });
      const d1 = await createDriver(db, { nameAr: "سائق قديم أول" });
      const d2 = await createDriver(db, { nameAr: "سائق قديم ثان" });
      const d3 = await createDriver(db, { nameAr: "سائق قديم ثالث" });
      // إسنادات سُجّلت قبل المحاضر
      const a1 = await assignVehicle(db, { vehicleId: v.id, driverId: d1.id, fromDate: `${YEAR}-03-01`, odometerStart: 1000 });
      const a2 = await handoverVehicle(db, { assignmentId: a1.id, driverId: d2.id, date: `${YEAR}-03-15`, odometer: 1800 });
      expect((await handoverByAssignment(db, [a1.id, a2.id])).opened.size).toBe(0);

      // هيكل محضر الاستلام الأول: استلام؛ وتسليم الأول لسائق آخر يُعرف من الإسناد التالي في اليوم نفسه
      const draft = await handoverForEdit(db, { assignmentId: a1.id, side: "opened" });
      expect(draft).toMatchObject({ toName: "سائق قديم أول", fromName: null, h: { id: 0, kind: "receive", handoverDate: `${YEAR}-03-01`, odometer: 1000 } });
      const rec = await saveHandoverEdit(db, { assignmentId: a1.id, side: "opened" }, { date: `${YEAR}-03-02`, odometer: 1010, fuelLevel: "full", items: [{ name: "طفاية حريق", qty: 1 }] });
      expect(rec).toMatchObject({ kind: "receive", toDriverId: d1.id, assignmentId: a1.id, closedAssignmentId: null, handoverDate: `${YEAR}-03-02` });
      expect(rec.number).toMatch(/^HO-/);
      let [x1] = await db.select().from(s.vehicleAssignments).where(eq(s.vehicleAssignments.id, a1.id));
      expect(x1).toMatchObject({ fromDate: `${YEAR}-03-02`, odometerStart: 1010 });

      const tr = await handoverForEdit(db, { assignmentId: a1.id, side: "closed" });
      expect(tr).toMatchObject({ fromName: "سائق قديم أول", toName: "سائق قديم ثان", h: { kind: "transfer", odometer: 1800 } });
      expect(tr!.items.map((i) => i.name)).toEqual(["طفاية حريق"]);
      // الطرفان يصلان للمحضر نفسه: إنشاؤه من جهة الإسناد الثاني لا يكرره
      const t1 = await saveHandoverEdit(db, { assignmentId: a1.id, side: "closed" }, { date: `${YEAR}-03-15`, odometer: 1800, items: tr!.items });
      expect(t1).toMatchObject({ kind: "transfer", fromDriverId: d1.id, toDriverId: d2.id, closedAssignmentId: a1.id, assignmentId: a2.id });
      const again = await saveHandoverEdit(db, { assignmentId: a2.id, side: "opened" }, { date: `${YEAR}-03-16`, odometer: 1850, companyRep: "مندوب", items: [{ name: "رافعة", qty: 2 }] });
      expect(again.id).toBe(t1.id);
      [x1] = await db.select().from(s.vehicleAssignments).where(eq(s.vehicleAssignments.id, a1.id));
      const [x2] = await db.select().from(s.vehicleAssignments).where(eq(s.vehicleAssignments.id, a2.id));
      expect(x1).toMatchObject({ toDate: `${YEAR}-03-16`, odometerEnd: 1850 });
      expect(x2).toMatchObject({ fromDate: `${YEAR}-03-16`, odometerStart: 1850 });
      expect((await handoverDoc(db, t1.id))!.items.map((i) => i.name)).toEqual(["رافعة"]);

      // تغيير السائق المستلم يغيّر سائق الإسناد، والتاريخ لا يتداخل مع إسناد آخر
      await saveHandoverEdit(db, { docId: t1.id }, { driverId: d3.id, date: `${YEAR}-03-16`, odometer: 1850 });
      expect((await db.select().from(s.vehicleAssignments).where(eq(s.vehicleAssignments.id, a2.id)))[0].driverId).toBe(d3.id);
      await expect(saveHandoverEdit(db, { docId: t1.id }, { driverId: d1.id, date: `${YEAR}-03-16` })).rejects.toThrow("نفسه المسلِّم");
      await expect(saveHandoverEdit(db, { docId: rec.id }, { date: `${YEAR}-03-20` })).rejects.toThrow("بعد تاريخ تسليم");
      await expect(saveHandoverEdit(db, { docId: rec.id }, { date: `${YEAR}-03-01`, items: [{ name: "رافعة", qty: -1 }] })).rejects.toThrow("العدد");
      // الإسناد المفتوح لا يُطلب محضر تسليمه
      await expect(handoverForEdit(db, { assignmentId: a2.id, side: "closed" })).rejects.toThrow("ما زالت مسندة");
    });

    it("وثائق الموردين، والجدول الموحد بالحالات والناقصة", async () => {
      const sup = await createParty(db, { nameAr: "مورد الوثائق", roles: ["supplier"] });
      const [type] = await db.insert(s.documentTypes).values({ code: "s_cr_test", nameAr: "سجل تجاري للمورد", ownerKind: "supplier", required: true, alertDays: "60,30,7" }).returning();
      let rows = await documentRows(db, `${YEAR}-06-01`);
      expect(rows.find((r) => r.ownerKind === "supplier" && r.ownerId === sup.id && r.type.id === type.id)?.state).toBe("missing");
      await addDocument(db, { documentTypeId: type.id, owner: { kind: "supplier", id: sup.id }, number: "CR-9", expiryDate: `${YEAR}-06-20` });
      await expect(addDocument(db, { documentTypeId: type.id, owner: { kind: "customer", id: sup.id } })).rejects.toThrow("وثيقة مورد");
      rows = await documentRows(db, `${YEAR}-06-01`);
      const mine = rows.filter((r) => r.ownerKind === "supplier" && r.ownerId === sup.id);
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ owner: "مورد الوثائق", state: "soon" });
      expect((await documentRows(db, `${YEAR}-07-01`)).find((r) => r.key === mine[0].key)?.state).toBe("expired");
    });

    it("سداد المخالفات من أي حساب أصول أو التزامات نشط، لا من حساب المخالفات نفسه", async () => {
      const v = await createVehicle(db, { plate: "س د ا 31" });
      const x = await createViolation(db, { violationDate: `${YEAR}-12-05`, vehicleId: v.id, violationType: "وقوف", amount: 150, chargeTo: "company" });
      await expect(payViolations(db, [x.id], { paymentDate: `${YEAR}-12-06`, cashAccountId: acc["2108"] })).rejects.toThrow("اختر الحساب");
      await expect(payViolations(db, [x.id], { paymentDate: `${YEAR}-12-06`, cashAccountId: acc["5113"] })).rejects.toThrow("اختر الحساب");
      const [custody] = await db.select().from(s.accounts).where(sql`${s.accounts.code} like '1105%' and ${s.accounts.isPostable}`).limit(1);
      const pay = await payViolations(db, [x.id], { paymentDate: `${YEAR}-12-06`, cashAccountId: custody.id });
      expect(pay.id).toBeGreaterThan(0);
    });
  });
  describe("دورة الصيانة بمساريها وجرس التنبيهات", () => {
    it("نوع صيانة جديد يتصرف مثل الأساسي، والورشة الداخلية تشتري القطع آجلاً من مورد", async () => {
      const v = await createVehicle(db, { plate: "ص ي ن 71" });
      const kind = await addCustomValue(db, "maintenance_kind", "تبريد", "electrical");
      const { classId } = splitCustom(kind.value);
      const shop = await createParty(db, { nameAr: "مورد قطع آجل", roles: ["supplier"] });
      const o = await createMaintenanceOrder(db, { vehicleId: v.id, orderDate: `${YEAR}-12-10`, type: "electrical", typeClassId: classId, provider: "internal", supplierId: shop.id, supplierInvoiceNo: "P-9" });
      expect(o).toMatchObject({ provider: "internal", supplierId: shop.id, typeClassId: classId, cashAccountId: null });
      await expect(createMaintenanceOrder(db, { vehicleId: v.id, orderDate: `${YEAR}-12-10`, type: "tires", typeClassId: classId, provider: "internal" })).rejects.toThrow("غير موجود");
      await addMaintenanceLines(db, o.id, [{ kind: "part", description: "كمبروسر", unitPrice: 1000, vatRate: 15 }]);
      const entry = await approveMaintenanceOrder(db, o.id);
      const lines = await db.select({ code: s.accounts.code, debit: s.journalLines.debit, credit: s.journalLines.credit }).from(s.journalLines).innerJoin(s.accounts, eq(s.accounts.id, s.journalLines.accountId)).where(eq(s.journalLines.entryId, entry!.id));
      expect(lines.find((l) => Number(l.credit) > 0)?.code.startsWith("21")).toBe(true);
      expect(lines.some((l) => l.code === "5107" && Number(l.debit) === 1000)).toBe(true);
      expect((await orderDoc(db, o.id))?.typeLabel).toBe("تبريد");
    });

    it("طلب صيانة السائق: يُعتمد من العهدة، أو ديناً على الورشة بأمر صيانة مكتمل، ويُرجع", async () => {
      const v = await createVehicle(db, { plate: "ط ر ق 72" });
      const d = await createDriver(db, { nameAr: "سائق الطريق" });
      const raise = (amount: number) => createExpense(db, { expenseDate: `${YEAR}-12-11`, payer: "driver_custody", driverId: d.id, accountId: acc["5107"], vehicleId: v.id, description: "صيانة", amount, driverKind: "maintenance", reportedPayer: "custody" });
      const a = await raise(230);
      const b = await raise(575);
      expect((await driverMaintenanceRequests(db, { status: "pending" })).map((x) => x.e.id)).toEqual(expect.arrayContaining([a.id, b.id]));
      await approveDriverMaintenance(db, a.id, { payer: "custody", type: "tires" });
      const [ea] = await db.select().from(s.expenses).where(eq(s.expenses.id, a.id));
      expect([ea.status, ea.accountId, ea.maintenanceOrderId]).toEqual(["approved", acc["5108"], null]);

      const ws = await createParty(db, { nameAr: "ورشة الطريق", roles: ["workshop"] });
      await expect(approveDriverMaintenance(db, b.id, { payer: "supplier", type: "mechanical" })).rejects.toThrow("الورشة");
      await approveDriverMaintenance(db, b.id, { payer: "supplier", type: "mechanical", supplierId: ws.id, supplierInvoiceNo: "R-1", vatAmount: 75 });
      const [eb] = await db.select().from(s.expenses).where(eq(s.expenses.id, b.id));
      expect(eb).toMatchObject({ status: "approved", journalEntryId: null });
      const [o] = await db.select().from(s.maintenanceOrders).where(eq(s.maintenanceOrders.id, eb.maintenanceOrderId!));
      expect(o).toMatchObject({ status: "completed", provider: "external", supplierId: ws.id, vehicleId: v.id });
      expect([Number(o.subtotal), Number(o.vatTotal), Number(o.total)]).toEqual([500, 75, 575]);

      await revertExpense(db, b.id);
      const [back] = await db.select().from(s.expenses).where(eq(s.expenses.id, b.id));
      expect([back.status, back.maintenanceOrderId]).toEqual(["pending", null]);
      expect(await db.select().from(s.maintenanceOrders).where(eq(s.maintenanceOrders.id, o.id))).toHaveLength(0);
    });

    it("التنبيه المقروء يعود غير مقروء إذا تغيّر عدده", async () => {
      const [u] = await db.select().from(s.users).limit(1);
      const list = [{ key: "pending_expenses", group: "ops" as const, tone: "amber" as const, icon: "fuel" as const, text: "3 مصروف بانتظار الاعتماد", href: "/expenses" }];
      expect((await withReadState(db, u.id, list))[0].read).toBe(false);
      await markAlertsRead(db, u.id, list);
      expect((await withReadState(db, u.id, list))[0].read).toBe(true);
      expect((await withReadState(db, u.id, [{ ...list[0], text: "4 مصروف بانتظار الاعتماد" }]))[0].read).toBe(false);
    });

    it("التنبيهات: حُذفت تنبيهات المسودات، والوثائق في مجموعتها، ووثائق العملاء والموردين لا تُنبَّه", async () => {
      const admin = { isAdmin: true, rows: [] };
      expect(alertKindsFor(admin)).toEqual(["vehicle", "trailer", "driver", "employee", "company"]);
      const counts = await alertCounts(db, `${YEAR + 5}-01-01`, alertKindsFor(admin));
      const list = buildAlerts({ perms: admin }, { ...counts, draftInvoices: 3, draftReceipts: 2, draftPurchases: 1, draftMaintenance: 1, draftPayroll: 1, openMaintenance: 2, unassigned: 4, kwdRateDate: null, docsExpired: 2, pendingDocUploads: 1 }, { cash: 10 }, `${YEAR + 5}-01-01`);
      const keys = list.map((a) => a.key);
      for (const k of ["draft_invoices", "draft_receipts", "draft_purchases", "draft_maintenance", "payroll_draft", "open_maintenance", "unassigned", "kwd_rate"]) expect(keys).not.toContain(k);
      expect(list.find((a) => a.key === "docs_expired")?.group).toBe("docs");
      expect(list.find((a) => a.key === "doc_uploads")?.group).toBe("docs");
      expect(list.filter((a) => a.group === "docs").every((a) => a.key.startsWith("doc"))).toBe(true);
    });

    it("مراحل إشعار الوثيقة: 30 ثم 7 ثم يوم الانتهاء ثم أسبوعياً", () => {
      const at = (left: number) => {
        const d = new Date(`${YEAR + 1}-06-15T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() + left);
        return pushStage(d.toISOString().slice(0, 10), `${YEAR + 1}-06-15`);
      };
      expect([at(31), at(30), at(8), at(7), at(1), at(0), at(-6), at(-7), at(-15)]).toEqual([null, "30", "30", "7", "7", "x0", "x0", "x1", "x2"]);
      expect(pushStage(null, `${YEAR}-01-01`)).toBeNull();
      expect([1, 2, 5, 10, 22].map(days)).toEqual(["يوم واحد", "يومين", "5 أيام", "10 أيام", "22 يوماً"]);
    });

    it("إشعار انتهاء الوثيقة يصل للمكتب ولسائق المركبة مرة لكل مرحلة، والمهمة اليومية مرة في اليوم", async () => {
      const types = await db.select().from(s.documentTypes);
      const code = (c: string) => types.find((t) => t.code === c)!.id;
      const v = await createVehicle(db, { plate: "ت ن ب 4321" });
      const d = await createDriver(db, { nameAr: "سائق الوثائق" });
      await assignVehicle(db, { vehicleId: v.id, driverId: d.id, fromDate: `${YEAR}-01-02` });
      const Y = YEAR + 3;
      const { row: doc } = await addDocument(db, { documentTypeId: code("v_insurance"), owner: { kind: "vehicle", id: v.id }, expiryDate: `${Y}-03-21` });
      const { row: lic } = await addDocument(db, { documentTypeId: code("d_license"), owner: { kind: "driver", id: d.id }, expiryDate: `${Y}-03-25` });
      const stages = async (id: number) => (await db.select().from(s.documentAlertSends).where(eq(s.documentAlertSends.documentId, id))).map((r) => r.stage).sort();
      const mine = async () => (await driverNotifications(db, d.id)).filter((n) => n.kind === "doc_expiring");

      const r1 = await sendDocumentAlerts(db, `${Y}-03-01`);
      expect(r1.office.length).toBeGreaterThan(0);
      expect(await stages(doc.id)).toEqual(["30"]);
      expect(await stages(lic.id)).toEqual(["30"]);
      // وثيقته ووثيقة مركبته في إشعار واحد
      const n1 = await mine();
      expect(n1).toHaveLength(1);
      expect(n1[0].body).toContain("التأمين الإلزامي");
      expect(n1[0].body).toContain("رخصة القيادة");
      const [ev] = await db.select().from(s.officeNotifications).where(eq(s.officeNotifications.id, r1.office[0]));
      expect(ev.kind).toBe("doc_expiring");
      expect((await officeEvents(db, { isAdmin: true, rows: [] })).find((e) => e.key === `ev:${ev.id}`)?.group).toBe("docs");

      await sendDocumentAlerts(db, `${Y}-03-02`); // نفس المرحلة لا تتكرر
      expect(await mine()).toHaveLength(1);
      await sendDocumentAlerts(db, `${Y}-03-15`); // باقٍ 6 أيام للتأمين، و10 للرخصة
      expect(await stages(doc.id)).toEqual(["30", "7"]);
      expect(await stages(lic.id)).toEqual(["30"]);
      await sendDocumentAlerts(db, `${Y}-03-21`);
      expect(await stages(doc.id)).toEqual(["30", "7", "x0"]);
      await sendDocumentAlerts(db, `${Y}-03-24`);
      await sendDocumentAlerts(db, `${Y}-03-28`);
      expect(await stages(doc.id)).toEqual(["30", "7", "x0", "x1"]);

      // التجديد سطر جديد: لا تنبيه حتى يقترب انتهاؤه
      await addDocument(db, { documentTypeId: code("v_insurance"), owner: { kind: "vehicle", id: v.id }, expiryDate: `${Y + 1}-03-21` });
      const before = (await mine()).length;
      await sendDocumentAlerts(db, `${Y}-04-10`);
      expect((await mine()).length - before).toBe(1); // الرخصة فقط (x2)، التأمين المجدد لا شيء
      expect((await mine())[0].body).not.toContain("التأمين");

      expect(await claimDailyJob(db, "doc_alerts_test", `${Y}-05-01`)).toBe(true);
      expect(await claimDailyJob(db, "doc_alerts_test", `${Y}-05-01`)).toBe(false);
      expect(await claimDailyJob(db, "doc_alerts_test", `${Y}-05-02`)).toBe(true);
    });

    it("الإشعار الفوري: اشتراك الجهاز يُحفظ مرة لكل جهاز، ويصل حسب الصلاحية", async () => {
      const [admin] = await db.select().from(s.users).where(eq(s.users.login, "admin"));
      const sub = { endpoint: "https://push.example.com/abc", keys: { p256dh: "BPkey", auth: "authkey" } };
      await expect(savePushSubscription(db, admin.id, "office", { endpoint: "http://bad" })).rejects.toThrow("غير صالح");
      await savePushSubscription(db, admin.id, "office", sub, "Chrome");
      await savePushSubscription(db, admin.id, "office", sub, "Chrome"); // نفس الجهاز لا يتكرر
      expect(await db.select().from(s.pushSubscriptions).where(eq(s.pushSubscriptions.endpoint, sub.endpoint))).toHaveLength(1);
      // مدير النظام يملك كل شيء؛ ولا يصل لمستخدم موقوف
      expect(await usersWithPermission(db, "maintenance", "approve")).toContain(admin.id);
      await removePushSubscription(db, admin.id, sub.endpoint);
      expect(await db.select().from(s.pushSubscriptions)).toHaveLength(0);
    });
  });
  describe("الاستيراد من Excel", () => {
    const rowsOf = (list: Record<string, string>[]) => list.map((values, i) => ({ row: i + 5, values }));
    const line = (o: Record<string, string>) => ({ customer: "مؤسسة الاستيراد", currency: "SAR", invoiceDate: `${YEAR}-11-03`, description: "نقل", quantity: "1", unitPrice: "1000", account: "4101", ...o });

    it("فواتير البيع: التحقق يكشف العميل غير الموجود، ثم يستورد مسودات بسطور حرة", async () => {
      const spec = IMPORT_SPECS["sales-invoices"];
      const rows = rowsOf([
        line({ reference: "OLD-1", quantity: "2", unitPrice: "500", discount: "10" }),
        line({ reference: "OLD-2", taxInclusive: "شامل الضريبة", unitPrice: "1150", costCenter: "أ ب ج 1234" }),
        line({ reference: "OLD-2", description: "رسوم", unitPrice: "100", account: "4103", taxCode: "صفر", taxInclusive: "شامل الضريبة" }),
        line({ reference: "OLD-3", account: "9999" }),
      ]);
      const before = await db.select().from(s.salesInvoices);

      let report = await runImport(db, spec, rows, { dryRun: true });
      expect(report).toMatchObject({ total: 3, ok: 0 });
      expect(report.issues.every((i) => i.missing?.kind === "customer")).toBe(true);
      expect(report.issues[1].rows).toEqual([6, 7]);

      const customers = await runImport(db, IMPORT_SPECS.customers, rowsOf([{ nameAr: "مؤسسة الاستيراد", vatNumber: "300000000000003" }, { nameAr: "مؤسسة الاستيراد" }, { nameAr: "س", vatNumber: "123" }]), { dryRun: false });
      expect(customers.ok).toBe(1);
      expect(customers.issues.map((i) => i.message)).toEqual([expect.stringContaining("مسجل مسبقاً"), expect.stringContaining("الرقم الضريبي 15 رقماً")]);

      report = await runImport(db, spec, rows, { dryRun: true });
      expect(report.ok).toBe(2);
      expect(report.issues).toEqual([{ rows: [8], message: "الحساب «9999» غير موجود في النظام", field: "account", missing: { kind: "account", value: "9999" } }]);
      // التحقق لا يكتب شيئاً
      expect(await db.select().from(s.salesInvoices)).toHaveLength(before.length);

      report = await runImport(db, spec, rows, { dryRun: false });
      expect(report.ok).toBe(2);
      const [inv1] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.reference, "OLD-1"));
      const n = (i: typeof inv1) => [Number(i.subtotal), Number(i.vatTotal), Number(i.total)];
      expect(inv1).toMatchObject({ status: "draft", dueDate: `${YEAR}-12-03` });
      expect(n(inv1)).toEqual([900, 135, 1035]);
      const [inv2] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.reference, "OLD-2"));
      // شامل الضريبة: 1150 = 1000 + 150، والرسوم بنسبة صفر 100
      expect(n(inv2)).toEqual([1100, 150, 1250]);
      const lines2 = await db.select().from(s.salesInvoiceLines).where(eq(s.salesInvoiceLines.invoiceId, inv2.id));
      expect(lines2.map((l) => [l.kind, Number(l.amount), l.costCenterId])).toEqual([
        ["manual", 1000, vehicleCc],
        ["manual", 100, null],
      ]);

      // لا تُستورد الفاتورة مرتين
      report = await runImport(db, spec, rows.slice(0, 1), { dryRun: true });
      expect(report.issues[0].message).toContain("مسجل مسبقاً");

      // الإصدار يرحّل الإيراد على مركز تكلفة المركبة، وتغيير التاريخ لا يمس السطور الحرة
      await updateDraftInvoice(db, inv2.id, { invoiceDate: `${YEAR}-11-04` });
      expect(await db.select().from(s.salesInvoiceLines).where(eq(s.salesInvoiceLines.invoiceId, inv2.id))).toHaveLength(2);
      const entry = await issueInvoice(db, inv2.id);
      const jl = await db.select().from(s.journalLines).where(eq(s.journalLines.entryId, entry.id));
      expect(jl.find((l) => l.accountId === acc["4101"])).toMatchObject({ costCenterId: vehicleCc });
      expect(Number(jl.find((l) => l.accountId === acc["4101"])!.credit)).toBe(1000);
      expect(jl.reduce((t, l) => t + Number(l.debit), 0)).toBe(1250);
    });

    it("تجربة الخطوة 7: كل أخطاء الصف معاً مع العمود، والحساب الرئيسي، وعدم تكرار السندات، وضريبة الصيانة", async () => {
      // صف واحد بثلاثة أخطاء تظهر معاً، كل خطأ بعموده
      let report = await runImport(db, IMPORT_SPECS["sales-invoices"], rowsOf([line({ reference: "S7-1", invoiceDate: "", description: "", quantity: "اثنين" })]), { dryRun: true });
      expect(report.issues.map((i) => [i.field, i.message])).toEqual([
        ["invoiceDate", "التاريخ مطلوب"],
        ["description", "وصف البند مطلوب"],
        ["quantity", "الكمية: «اثنين» ليس رقماً"],
      ]);
      expect([report.total, report.ok]).toEqual([1, 0]);
      // الحساب الرئيسي برسالة واضحة، ورقم التاريخ في Excel يُقبل
      report = await runImport(db, IMPORT_SPECS["sales-invoices"], rowsOf([line({ reference: "S7-2", account: "41" }), line({ reference: "S7-3", invoiceDate: "46300" })]), { dryRun: true });
      expect(report.issues).toHaveLength(1);
      expect(report.issues[0]).toMatchObject({ field: "account", message: expect.stringContaining("حساب رئيسي") });
      expect(report.ok).toBe(1);
      // سند القبض بنفس المرجع لا يُستورد مرتين
      const rc = (o: Record<string, string>) => ({ customer: "مؤسسة الاستيراد", receiptDate: `${YEAR}-11-05`, amount: "10", cashAccount: "110101", kind: "دفعة مقدمة", ...o });
      expect((await runImport(db, IMPORT_SPECS.receipts, rowsOf([rc({ reference: "S7-R1" })]), { dryRun: false })).ok).toBe(1);
      report = await runImport(db, IMPORT_SPECS.receipts, rowsOf([rc({ reference: "S7-R1" })]), { dryRun: true });
      expect(report.issues[0]).toMatchObject({ field: "reference", message: expect.stringContaining("مستورد مسبقاً") });
      // ضريبة أمر الصيانة: اسم وافق المعفى = صفر، والقيمة الغريبة تُرفض بدل 15% صامتة
      const mo = (o: Record<string, string>) => ({ ref: "1", orderDate: `${YEAR}-11-05`, vehicle: "أ ب ج 1234", description: "قطعة", unitPrice: "100", ...o });
      report = await runImport(db, IMPORT_SPECS["maintenance-orders"], rowsOf([mo({ ref: "S7-M1", vat: "مشتريات معفاة من الضريبة (0.00%)" }), mo({ ref: "S7-M2", vat: "س" })]), { dryRun: false });
      expect(report.ok).toBe(1);
      expect(report.issues[0]).toMatchObject({ field: "vat" });
      const [m1] = await db.select().from(s.maintenanceLines).orderBy(desc(s.maintenanceLines.id)).limit(1);
      expect(Number(m1.vatRate)).toBe(0);
      // الأولوية غير المعروفة تُرفض
      report = await runImport(db, IMPORT_SPECS["breakdown-requests"], rowsOf([{ reportDate: `${YEAR}-11-05`, vehicle: "أ ب ج 1234", description: "عطل", priority: "قصوى" }]), { dryRun: true });
      expect(report.issues[0]).toMatchObject({ field: "priority" });
    });

    it("المركبات: حساب الأصل إلزامي ويجب أن يكون أصلاً، واللوحة لا تتكرر", async () => {
      const report = await runImport(
        db,
        IMPORT_SPECS.vehicles,
        rowsOf([
          { plate: "ط ي ك 1", chassis: "IMP-1", assetAccount: "الشاحنات (الرؤوس)", ownership: "مستأجرة", year: "2021" },
          { plate: "ط ي ك 2", chassis: "IMP-2" },
          { plate: "ط ي ك 3", chassis: "IMP-3", assetAccount: "4101" },
          { plate: "ط ي ك 1", chassis: "IMP-4", assetAccount: "120101" },
          { plate: "ط ي ك 5", chassis: "IMP-5", assetAccount: "120102", year: "1900" },
        ]),
        { dryRun: false },
      );
      expect(report.ok).toBe(1);
      expect(report.issues.map((i) => i.message)).toEqual([
        "حساب الأصل مطلوب",
        expect.stringContaining("ليس حساب أصل"),
        "اللوحة ط ي ك 1 مكررة في الملف",
        "سنة الصنع: الحد الأدنى 1980",
      ]);
      const [v] = await db.select().from(s.vehicles).where(eq(s.vehicles.plate, "ط ي ك 1"));
      expect(v).toMatchObject({ assetAccountId: acc["120101"], ownership: "leased", year: 2021 });
      expect(v.costCenterId).toBeGreaterThan(0);
    });
  });
  describe("سندات العملاء والإشعارات", () => {
    let cust: number;
    const invs: { id: number; total: number }[] = [];
    const paid = async (id: number) => Number((await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, id)))[0].paidAmount);
    const base = { method: "transfer" as const, cashAccountId: 0 };

    beforeAll(async () => {
      base.cashAccountId = acc["110101"];
      cust = (await createParty(db, { nameAr: "شركة السندات", roles: ["customer"] })).id;
      for (const [ref, price, date] of [["RC-A", "1000", "12-01"], ["RC-B", "2000", "12-02"]] as const) {
        await runImport(db, IMPORT_SPECS["sales-invoices"], [{ row: 5, values: { customer: "شركة السندات", reference: ref, currency: "SAR", invoiceDate: `${YEAR}-${date}`, description: "نقل", quantity: "1", unitPrice: price, account: "4101" } }], { dryRun: false });
        const [i] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.reference, ref));
        await issueInvoice(db, i.id);
        invs.push({ id: i.id, total: Number(i.total) });
      }
    });

    it("دفعة عن فواتير بتوزيع يدوي وتعديل خصم: الفاتورة الأولى مسددة جزئياً والقيد متوازن", async () => {
      expect(invs.map((i) => i.total)).toEqual([1150, 2300]);
      await expect(createReceipt(db, { ...base, receiptDate: `${YEAR}-12-05`, customerId: cust, amount: 500, allocations: [{ invoiceId: invs[0].id, amount: 2000 }], post: true })).rejects.toThrow();
      const r = await createReceipt(db, {
        ...base,
        receiptDate: `${YEAR}-12-05`,
        customerId: cust,
        amount: 990,
        allocations: [{ invoiceId: invs[0].id, amount: 1000 }],
        adjustments: [{ accountId: acc["4105"], amount: 10, description: "خصم مسموح به" }],
        post: true,
      });
      expect(await paid(invs[0].id)).toBe(1000);
      expect(await paid(invs[1].id)).toBe(0);
      const [row] = await db.select().from(s.receipts).where(eq(s.receipts.id, r.id));
      const jl = await db.select().from(s.journalLines).where(eq(s.journalLines.entryId, row.journalEntryId!));
      expect(Number(jl.find((l) => l.accountId === acc["4105"])!.debit)).toBe(10);
      expect(Number(jl.find((l) => l.accountId === acc["1103"])!.credit)).toBe(1000);
      await revertReceipt(db, r.id);
      expect(await paid(invs[0].id)).toBe(0);
      expect(await db.select().from(s.receiptAdjustments).where(eq(s.receiptAdjustments.receiptId, r.id))).toHaveLength(0);
      // إعادة الترحيل تستخدم التوزيع المحفوظ
      await postReceipt(db, r.id);
      expect(await paid(invs[0].id)).toBe(1000);
    });

    it("دفعة مقدمة ثم تطبيقها على فاتورة، واسترداد لا يتجاوز الرصيد الدائن", async () => {
      const adv = await createReceipt(db, { ...base, kind: "advance", receiptDate: `${YEAR}-12-06`, customerId: cust, amount: 500, post: true });
      expect((await customerCredit(db, cust)).advances).toBe(500);
      await applyAdvance(db, adv.id, [{ invoiceId: invs[0].id, amount: 150 }], { date: `${YEAR}-12-07` });
      expect(await paid(invs[0].id)).toBe(1150);
      await applyAdvance(db, adv.id, [{ invoiceId: invs[1].id, amount: 100 }], { date: `${YEAR}-12-07` });
      expect(await paid(invs[1].id)).toBe(100);
      await expect(applyAdvance(db, adv.id, [{ invoiceId: invs[1].id, amount: 300 }], { date: `${YEAR}-12-07` })).rejects.toThrow();
      const credit = await customerCredit(db, cust);
      expect(credit.advances).toBe(250);
      await expect(createReceipt(db, { ...base, kind: "refund", receiptDate: `${YEAR}-12-08`, customerId: cust, amount: 400, post: true })).rejects.toThrow();
      await createReceipt(db, { ...base, kind: "refund", receiptDate: `${YEAR}-12-08`, customerId: cust, amount: 250, post: true });
      expect((await customerCredit(db, cust)).available).toBe(0);
      // إرجاع الدفعة المقدمة يلغي تطبيقاتها
      await revertReceipt(db, adv.id);
      expect(await paid(invs[0].id)).toBe(1000);
      await postReceipt(db, adv.id);
      await applyAdvance(db, adv.id, [{ invoiceId: invs[0].id, amount: 150 }, { invoiceId: invs[1].id, amount: 100 }], { date: `${YEAR}-12-07` });
    });

    it("إشعار دائن على فاتورة يخفض الإيراد والضريبة ورصيدها، والزائد رصيد دائن للعميل", async () => {
      await expect(createNote(db, { kind: "sales_credit", noteDate: `${YEAR}-12-09`, partyId: cust, invoiceId: invs[1].id, reason: "", lines: [{ description: "خصم", accountId: acc["4101"], amount: 100, vatRate: 15 }] })).rejects.toThrow("سبب");
      await expect(createNote(db, { kind: "sales_credit", noteDate: `${YEAR}-12-09`, partyId: cust, invoiceId: invs[1].id, reason: "خصم", lines: [{ description: "خصم", accountId: acc["6113"], amount: 100, vatRate: 15 }] })).rejects.toThrow("لا يصلح");
      const n = await createNote(db, { kind: "sales_credit", noteDate: `${YEAR}-12-09`, partyId: cust, invoiceId: invs[1].id, reason: "مرتجع جزئي", lines: [{ description: "تخفيض أجرة", accountId: acc["4101"], amount: 2000, vatRate: 15 }], post: true });
      expect([Number(n.subtotal), Number(n.vatTotal), Number(n.total)]).toEqual([2000, 300, 2300]);
      // رصيد الفاتورة 2200 فيُطبق منها 2200 ويبقى 100 رصيداً دائناً
      expect(await paid(invs[1].id)).toBe(2300);
      const [row] = await db.select().from(s.adjustmentNotes).where(eq(s.adjustmentNotes.id, n.id));
      expect(Number(row.appliedAmount)).toBe(2200);
      const jl = await db.select().from(s.journalLines).where(eq(s.journalLines.entryId, row.journalEntryId!));
      expect(Number(jl.find((l) => l.accountId === acc["4101"])!.debit)).toBe(2000);
      expect(Number(jl.find((l) => l.accountId === acc["2109"])!.debit)).toBe(300);
      expect(Number(jl.find((l) => l.accountId === acc["1103"])!.credit)).toBe(2300);
      expect((await customerCredit(db, cust)).available).toBe(100);
      const [c] = (await listCustomers(db, { today: `${YEAR}-12-31` })).filter((x) => x.p.id === cust);
      expect(c).toMatchObject({ outstanding: 0, credit: 100, openCount: 0 });
      await revertNote(db, n.id);
      expect(await paid(invs[1].id)).toBe(100);
      await postNote(db, n.id);
    });

    it("استيراد سندات القبض: يربط الفاتورة بالرقم المستورد ويرفض الفاتورة غير الموجودة", async () => {
      await runImport(db, IMPORT_SPECS["sales-invoices"], [{ row: 5, values: { customer: "شركة السندات", reference: "RC-C", currency: "SAR", invoiceDate: `${YEAR}-12-10`, description: "نقل", quantity: "1", unitPrice: "100", account: "4101" } }], { dryRun: false });
      const [c] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.reference, "RC-C"));
      await issueInvoice(db, c.id);
      const row = (o: Record<string, string>, i: number) => ({ row: i + 5, values: { customer: "شركة السندات", receiptDate: "15/12/2026", amount: "115", cashAccount: "110101", ...o } });
      const report = await runImport(db, IMPORT_SPECS.receipts, [row({ invoice: "RC-C", method: "نقد" }, 0), row({ invoice: "NOPE" }, 1), row({ kind: "دفعة مقدمة", cashAccount: "4101" }, 2), row({ kind: "دفعة مقدمة", amount: "50" }, 3)], { dryRun: false, post: true });
      expect(report.ok).toBe(2);
      expect(report.issues.map((i) => i.missing?.kind ?? i.message)).toEqual(["invoice", expect.stringContaining("لا يُقبض فيه")]);
      expect(await paid(c.id)).toBe(115);
    });

    it("إشعار مدين للمورد يخفض ذمته وضريبة المدخلات ورصيد فاتورته", async () => {
      const sup = (await createParty(db, { nameAr: "مورد الإشعارات", roles: ["supplier"] })).id;
      const pi = await createPurchaseInvoice(db, { supplierId: sup, supplierInvoiceNo: "N-1", invoiceDate: `${YEAR}-12-01`, lines: [{ accountId: acc["6113"], description: "لوازم", amount: 1000, vatRate: 15 }] });
      await postPurchaseInvoice(db, pi.id);
      const n = await createNote(db, { kind: "purchase_debit", noteDate: `${YEAR}-12-03`, partyId: sup, invoiceId: pi.id, reason: "مرتجع", lines: [{ description: "مرتجع لوازم", accountId: acc["6113"], amount: 200, vatRate: 15 }], post: true });
      const [p] = await db.select().from(s.purchaseInvoices).where(eq(s.purchaseInvoices.id, pi.id));
      expect(Number(p.paidAmount)).toBe(230);
      const [row] = await db.select().from(s.adjustmentNotes).where(eq(s.adjustmentNotes.id, n.id));
      const jl = await db.select().from(s.journalLines).where(eq(s.journalLines.entryId, row.journalEntryId!));
      expect(Number(jl.find((l) => l.accountId === acc["2101"])!.debit)).toBe(230);
      expect(Number(jl.find((l) => l.accountId === acc["1108"])!.credit)).toBe(30);
      // إشعار دائن من المورد يزيد ذمته ولا يمس رصيد الفاتورة
      const c = await createNote(db, { kind: "purchase_credit", noteDate: `${YEAR}-12-04`, partyId: sup, invoiceId: pi.id, reason: "فرق سعر", lines: [{ description: "فرق", accountId: acc["6113"], amount: 100, vatRate: 0 }], post: true });
      const [cr] = await db.select().from(s.adjustmentNotes).where(eq(s.adjustmentNotes.id, c.id));
      expect(Number(cr.appliedAmount)).toBe(0);
      const jl2 = await db.select().from(s.journalLines).where(eq(s.journalLines.entryId, cr.journalEntryId!));
      expect(Number(jl2.find((l) => l.accountId === acc["2101"])!.credit)).toBe(100);
    });
  });
  describe("المحاسبة: القيود والبنوك والأصول", () => {
    const linesOf = (entryId: number) => db.select().from(s.journalLines).where(eq(s.journalLines.entryId, entryId));

    it("الصرف والقبض من صندوق أو بنك نشط فقط", async () => {
      expect((await cashAccountFor(db, acc["110101"], "اختر")).code).toBe("110101");
      await expect(cashAccountFor(db, acc["1101"], "اختر صندوقاً")).rejects.toThrow("اختر صندوقاً");
      await expect(cashAccountFor(db, acc["3104"], "اختر صندوقاً")).rejects.toThrow("اختر صندوقاً");
      // «عرض كل الشجرة» (قرار أحمد 2026-11-23): أي حساب تفصيلي في الأصول أو الالتزامات، عدا العملاء 1103 و1114
      const [partner] = await db.select().from(s.accounts).where(eq(s.accounts.id, acc["2101"]));
      expect((await cashAccountFor(db, partner.id, "اختر")).id).toBe(partner.id);
      await expect(cashAccountFor(db, acc["1103"], "اختر صندوقاً")).rejects.toThrow("اختر صندوقاً");
      await expect(cashAccountFor(db, null, "اختر صندوقاً")).rejects.toThrow("اختر صندوقاً");
      await db.update(s.accounts).set({ isActive: false }).where(eq(s.accounts.id, acc["110101"]));
      try {
        await expect(cashAccountFor(db, acc["110101"], "اختر")).rejects.toThrow("موقوف");
      } finally {
        await db.update(s.accounts).set({ isActive: true }).where(eq(s.accounts.id, acc["110101"]));
      }
    });

    it("القيد اليدوي: مسودة تُعدّل ثم تُرحّل وتُرجع وتُحذف مع سجل الحذف", async () => {
      await expect(createManualEntry(db, { entryDate: `${YEAR}-07-01`, description: "غير متوازن", lines: [{ accountId: acc["110101"], debit: 100 }, { accountId: acc["3104"], credit: 90 }] })).rejects.toThrow();
      await expect(createManualEntry(db, { entryDate: `${YEAR}-07-01`, description: "بلا مركز", lines: [{ accountId: acc["5110"], debit: 100 }, { accountId: acc["110101"], credit: 100 }], post: true })).rejects.toThrow("مركز");
      const e = await createManualEntry(db, { entryDate: `${YEAR}-07-01`, description: "تمويل من الشريك", reference: "JV-1", lines: [{ accountId: acc["110101"], debit: 500 }, { accountId: acc["3104"], credit: 500 }] });
      expect((await db.select().from(s.journalEntries).where(eq(s.journalEntries.id, e.id)))[0]).toMatchObject({ status: "draft", reference: "JV-1" });
      await updateManualEntry(db, e.id, { entryDate: `${YEAR}-07-02`, description: "تمويل من الشريك", reference: "JV-1", lines: [{ accountId: acc["110101"], debit: 800 }, { accountId: acc["3104"], credit: 800 }] });
      expect((await linesOf(e.id)).map((l) => Number(l.debit) + Number(l.credit))).toEqual([800, 800]);
      await postManualEntry(db, e.id);
      await expect(updateManualEntry(db, e.id, { entryDate: `${YEAR}-07-02`, description: "x", lines: [{ accountId: acc["110101"], debit: 1 }, { accountId: acc["3104"], credit: 1 }] })).rejects.toThrow();
      const found = await listEntries(db, { q: "JV-1" });
      expect(found.map((x) => x.e.id)).toContain(e.id);
      expect(found.find((x) => x.e.id === e.id)).toMatchObject({ total: "800.000", lines: 2 });
      await revertManualEntry(db, e.id);
      await deleteManualEntry(db, e.id, { reason: "تجربة" });
      expect(await db.select().from(s.journalEntries).where(eq(s.journalEntries.id, e.id))).toHaveLength(0);
      const [log] = await db.select().from(s.deletionLog).where(eq(s.deletionLog.entityId, String(e.id)));
      expect(log.reason).toBe("تجربة");
    });

    it("إعادة التصنيف المجمّع: قيد تصحيح يعكس السطور ويقيدها على الحساب والمركز الجديد", async () => {
      const v2 = await createVehicle(db, { plate: "ر س ت 4321", chassis: "CH-RC" });
      const mk = (amount: number) => createManualEntry(db, { entryDate: `${YEAR}-07-05`, description: "ديزل", lines: [{ accountId: acc["5110"], debit: amount, costCenterId: vehicleCc, description: "خطأ حساب" }, { accountId: acc["110101"], credit: amount }], post: true });
      await mk(100);
      await mk(250);
      const cands = await reclassCandidates(db, { accountId: acc["5110"], q: "خطأ حساب" });
      expect(cands).toHaveLength(2);
      const fix = await reclassify(db, { lineIds: cands.map((c) => c.id), targetAccountId: acc["6110"], targetCostCenterId: v2.costCenterId, date: `${YEAR}-07-06` });
      const jl = await linesOf(fix.id);
      const sum = (code: string, side: "debit" | "credit") => jl.filter((l) => l.accountId === acc[code]).reduce((t, l) => t + Number(l[side]), 0);
      expect(sum("5110", "credit")).toBe(350);
      expect(sum("6110", "debit")).toBe(350);
      expect(jl.filter((l) => l.accountId === acc["6110"]).every((l) => l.costCenterId === v2.costCenterId)).toBe(true);
      await expect(reclassify(db, { lineIds: [cands[0].id], targetAccountId: acc["5110"], date: `${YEAR}-07-06` })).rejects.toThrow("نفسه");
    });

    it("الحسابات البنكية: آيبان بخانة تحقق، وحساب فرعي برصيد افتتاحي مقابل الأرباح المبقاة", async () => {
      expect(normalizeIban("sa03 8000 0000 6080 1016 7519")).toBe("SA0380000000608010167519");
      expect(() => normalizeIban("SA0380000000608010167518")).toThrow("التحقق");
      expect(() => normalizeIban("SA038000000060801016751")).toThrow("24");
      await expect(createCashAccount(db, { kind: "bank", nameAr: "بنك بلا اسم" })).rejects.toThrow("اسم البنك");
      const a = await createCashAccount(db, { kind: "bank", nameAr: "الأهلي – جاري", bankName: "البنك الأهلي", iban: "SA0380000000608010167519", openingBalance: 25000, openingDate: `${YEAR}-07-01` });
      expect(a.code.startsWith("1102")).toBe(true);
      const row = (await listCashAccounts(db)).find((r) => r.a.id === a.id)!;
      expect(row.balance).toBe(25000);
      expect(row.bank?.iban).toBe("SA0380000000608010167519");
      const [eq3103] = await db.select({ c: sql<string>`sum(${s.journalLines.credit})` }).from(s.journalLines).where(eq(s.journalLines.accountId, acc["3103"]));
      expect(Number(eq3103.c)).toBeGreaterThanOrEqual(25000);
    });

    it("الأصول الثابتة: إهلاك شهري على مركز المركبة، وإعادة بناء الشهر لأصل متأخر، والاستبعاد بربح", async () => {
      const [vehicle] = await db.select().from(s.vehicles).where(eq(s.vehicles.costCenterId, vehicleCc));
      await expect(createAsset(db, { nameAr: "شاحنة", assetAccountId: acc["120101"], acquisitionDate: `${YEAR}-07-10`, cost: 120000, usefulLifeMonths: 60 })).rejects.toThrow("مركبة");
      // العمر بالسنوات أو بالنسبة، والأصل بلا عمر يُرفض
      expect(lifeMonthsFrom({ years: 5 })).toBe(60);
      expect(lifeMonthsFrom({ ratePct: 20 })).toBe(60);
      expect(lifeMonthsFrom({ ratePct: 12.5 })).toBe(96);
      expect(lifeMonthsFrom({})).toBe(0);
      await expect(createAsset(db, { nameAr: "بلا عمر", assetAccountId: acc["120105"], acquisitionDate: `${YEAR}-07-10`, cost: 100, usefulLifeMonths: 0 })).rejects.toThrow("العمر الإنتاجي");
      await expect(createAsset(db, { nameAr: "x", assetAccountId: acc["5110"], acquisitionDate: `${YEAR}-07-10`, cost: 1, usefulLifeMonths: 6 })).rejects.toThrow("حساب أصل");
      const truck = await createAsset(db, { nameAr: "شاحنة أكتروس", assetAccountId: acc["120101"], vehicleId: vehicle.id, acquisitionDate: `${YEAR}-07-10`, cost: 120000, usefulLifeMonths: 60, offsetAccountId: acc["3104"] });
      expect(truck.costCenterId).toBe(vehicleCc);
      expect(truck.depreciationStart).toBe(`${YEAR}-07-01`);
      const [acq] = await db.select().from(s.journalEntries).where(eq(s.journalEntries.id, (await db.select().from(s.fixedAssets).where(eq(s.fixedAssets.id, truck.id)))[0].acquisitionEntryId!));
      expect(acq.status).toBe("posted");

      const first = await runDepreciation(db, `${YEAR}-08-15`);
      expect(first.map((x) => [x.periodEnd, x.amount])).toEqual([[`${YEAR}-07-31`, 2000], [`${YEAR}-08-31`, 2000]]);
      expect(await runDepreciation(db, `${YEAR}-08-31`)).toEqual([]);

      // أصل إداري أُضيف لاحقاً بتاريخ أغسطس: يُعاد بناء قيد أغسطس شاملاً الأصلين
      const laptop = await createAsset(db, { nameAr: "أجهزة حاسب", assetAccountId: acc["120105"], acquisitionDate: `${YEAR}-08-03`, cost: 12000, usefulLifeMonths: 12 });
      // المعاينة قبل الترحيل (ملف المختبر 2026-12-08): أغسطس متأخر للأصل الجديد وسبتمبر للأصلين، ولا تكتب شيئاً
      const before = (await db.select().from(s.assetDepreciation)).length;
      const pv = await depreciationPreview(db, `${YEAR}-09`);
      expect(pv.months.map((m) => [m.periodEnd, m.assets, m.total])).toEqual([[`${YEAR}-08-31`, 1, 1000], [`${YEAR}-09-30`, 2, 3000]]);
      expect(pv.total).toBe(4000);
      expect(pv.lines.reduce((x, l) => x + l.debit, 0)).toBe(4000);
      expect(pv.lines.reduce((x, l) => x + l.credit, 0)).toBe(4000);
      expect(pv.lines.find((l) => l.code === "5110")!.debit).toBe(2000);
      expect(pv.lines.find((l) => l.code === "6110")!.debit).toBe(2000);
      expect((await db.select().from(s.assetDepreciation)).length).toBe(before);
      const second = await runDepreciation(db, `${YEAR}-09-30`);
      expect((await depreciationPreview(db, `${YEAR}-09`)).months).toEqual([]);
      expect(second.map((x) => [x.periodEnd, x.amount])).toEqual([[`${YEAR}-08-31`, 3000], [`${YEAR}-09-30`, 3000]]);
      const aug = await db.select().from(s.assetDepreciation).where(eq(s.assetDepreciation.periodEnd, `${YEAR}-08-31`));
      expect(new Set(aug.map((d) => d.entryId)).size).toBe(1);
      const augLines = await linesOf(aug[0].entryId);
      expect(augLines.find((l) => l.accountId === acc["5110"])!.costCenterId).toBe(vehicleCc);
      expect(Number(augLines.find((l) => l.accountId === acc["6110"])!.debit)).toBe(1000);
      expect(Number(augLines.find((l) => l.accountId === acc["120201"])!.credit)).toBe(2000);

      let reg = await listAssets(db);
      expect(reg.find((r) => r.a.id === truck.id)).toMatchObject({ accumulated: 6000, book: 114000, monthly: 2000 });
      await expect(deleteAsset(db, laptop.id, { reason: "خطأ" })).rejects.toThrow("إهلاك");

      expect(await undoLastDepreciation(db)).toBe(`${YEAR}-09-30`);
      reg = await listAssets(db);
      expect(reg.find((r) => r.a.id === truck.id)!.accumulated).toBe(4000);

      await expect(disposeAsset(db, truck.id, { date: `${YEAR}-07-31`, proceeds: 0 })).rejects.toThrow("بعد تاريخ");
      const d = await disposeAsset(db, truck.id, { date: `${YEAR}-09-15`, proceeds: 120000, proceedsAccountId: acc["110101"] });
      expect([d.book, d.result]).toEqual([116000, 4000]);
      const dl = await linesOf(d.entry.id);
      expect(Number(dl.find((l) => l.accountId === acc["120101"])!.credit)).toBe(120000);
      expect(Number(dl.find((l) => l.accountId === acc["120201"])!.debit)).toBe(4000);
      expect(Number(dl.find((l) => l.accountId === acc["4202"])!.credit)).toBe(4000);
      // المستبعد لا يُهلك بعد شهر استبعاده
      const again = await runDepreciation(db, `${YEAR}-10-31`);
      const sep = await db.select().from(s.assetDepreciation).where(eq(s.assetDepreciation.periodEnd, `${YEAR}-10-31`));
      expect(sep.map((x) => x.assetId)).toEqual([laptop.id]);
      expect(again.at(-1)!.amount).toBe(1000);
    });

    it("استيراد القيود والمخالفات من Excel", async () => {
      const row = (o: Record<string, string>, i: number) => ({ row: i + 5, values: { reference: "IMP-1", entryDate: `${YEAR}-07-20`, description: "قيد مستورد", ...o } });
      const rows = [row({ account: "110101", debit: "300" }, 0), row({ account: "3104", credit: "300" }, 1), row({ reference: "IMP-2", account: "110101", debit: "10" }, 2), row({ reference: "IMP-2", account: "3104", credit: "9" }, 3)];
      const report = await runImport(db, IMPORT_SPECS["journal-entries"], rows, { dryRun: false, post: true });
      expect(report.ok).toBe(1);
      expect(report.issues).toHaveLength(1);
      const [imp] = await db.select().from(s.journalEntries).where(eq(s.journalEntries.reference, "IMP-1"));
      expect(imp.status).toBe("posted");
      const dup = await runImport(db, IMPORT_SPECS["journal-entries"], rows.slice(0, 2), { dryRun: false });
      expect(dup.ok).toBe(0);

      const [vehicle] = await db.select().from(s.vehicles).where(eq(s.vehicles.costCenterId, vehicleCc));
      const vr = (o: Record<string, string>, i: number) => ({ row: i + 5, values: { violationDate: `${YEAR}-07-21`, vehicle: vehicle.plate, violationType: "تجاوز سرعة", amount: "300", chargeTo: "الشركة", ...o } });
      const vrep = await runImport(db, IMPORT_SPECS.violations, [vr({ reference: "TV-IMP-1" }, 0), vr({ vehicle: "لا توجد" }, 1), vr({ chargeTo: "؟" }, 2)], { dryRun: false });
      expect(vrep.ok).toBe(1);
      expect(vrep.issues).toHaveLength(2);
      const [tv] = await db.select().from(s.trafficViolations).where(eq(s.trafficViolations.reference, "TV-IMP-1"));
      expect(Number(tv.amount)).toBe(300);
    });
  });
  describe("المخزون وقطع الغيار", () => {
    let wh1: number;
    let wh2: number;
    let oil: number;
    let sup: number;
    const linesOf = (entryId: number) => db.select().from(s.journalLines).where(eq(s.journalLines.entryId, entryId));
    const buy = async (no: string, quantity: number, amount: number, post = true) => {
      const pi = await createPurchaseInvoice(db, { supplierId: sup, supplierInvoiceNo: no, invoiceDate: `${YEAR}-08-01`, lines: [{ productId: oil, warehouseId: wh1, quantity, description: "", amount, vatRate: 15 }] });
      if (post) await postPurchaseInvoice(db, pi.id);
      return pi;
    };

    it("الأصناف: المخزني على حساب المخزون والخدمة على مصروفها، والرمز لا يتكرر", async () => {
      [wh1] = (await db.select().from(s.warehouses)).map((w) => w.id);
      wh2 = (await createWarehouse(db, { nameAr: "مستودع الورشة" })).id;
      const p = await createProduct(db, { code: "OIL-1", nameAr: "زيت محرك", kind: "stock", unit: "جالون", purchasePrice: 90, reorderLevel: 5 });
      oil = p.id;
      expect(p.accountId).toBe(acc["1110"]);
      const svc = await createProduct(db, { nameAr: "شغل يد", kind: "service" });
      expect([svc.code, svc.accountId]).toEqual(["S-0002", acc["5107"]]);
      await expect(createProduct(db, { code: "OIL-1", nameAr: "مكرر", kind: "stock" })).rejects.toThrow("مستخدم");
      await expect(createProduct(db, { nameAr: "خطأ", kind: "stock", accountId: acc["5107"] })).rejects.toThrow("مخزون");
      // صنف بلا رصيد يتغير نوعه، وحسابه يعود لافتراضي النوع الجديد
      const tmp = await createProduct(db, { code: "TMP-1", nameAr: "قطعة مؤقتة", kind: "stock" });
      const asService = await updateProduct(db, tmp.id, { nameAr: "قطعة مؤقتة", kind: "service", accountId: tmp.accountId });
      expect([asService.kind, asService.accountId]).toEqual(["service", acc["5107"]]);
      sup = (await createParty(db, { nameAr: "مورد قطع الغيار", roles: ["supplier"] })).id;
      // بند الخدمة (كما يأتي من أمر الشراء) يُرحَّل دون مستودع ولا كمية، على حساب مصروفه (الجولة 4)
      const veh = (await db.select({ id: s.vehicles.id }).from(s.vehicles).limit(1))[0]?.id;
      const sv = await createPurchaseInvoice(db, { supplierId: sup, supplierInvoiceNo: "SVC-1", invoiceDate: `${YEAR}-08-01`, lines: [{ productId: svc.id, vehicleId: veh, description: "", amount: 200, vatRate: 15 }] });
      await postPurchaseInvoice(db, sv.id);
      const [sp] = await db.select().from(s.purchaseInvoices).where(eq(s.purchaseInvoices.id, sv.id));
      expect(sp.status).toBe("posted");
      expect((await linesOf(sp.journalEntryId!)).some((l) => l.accountId === acc["5107"] && Number(l.debit) === 200)).toBe(true);
    });

    it("فاتورة المورد بصنف مخزني تُدخل الكمية بتكلفتها ومتوسط مرجح، والإرجاع يُخرجها", async () => {
      await expect(createPurchaseInvoice(db, { supplierId: sup, supplierInvoiceNo: "X", invoiceDate: `${YEAR}-08-01`, lines: [{ productId: oil, description: "", amount: 10 }] })).rejects.toThrow("المستودع والكمية");
      const a = await buy("ST-1", 10, 1000);
      const [pa] = await db.select().from(s.purchaseInvoices).where(eq(s.purchaseInvoices.id, a.id));
      const jl = await linesOf(pa.journalEntryId!);
      expect(Number(jl.find((l) => l.accountId === acc["1110"])!.debit)).toBe(1000);
      await buy("ST-2", 10, 1200);
      expect(await onHand(db, oil, wh1)).toBe(20);
      expect(await averageCost(db, oil)).toBe(110);
      // والرصيد في المستودع لا يتغير نوع الصنف (لا أثر رجعي ولا قيمة معلّقة)
      await expect(updateProduct(db, oil, { nameAr: "زيت محرك", kind: "service" })).rejects.toThrow("اصرفه أولاً");
      const draft = await buy("ST-3", 5, 500, false);
      expect(await onHand(db, oil, wh1)).toBe(20);
      await postPurchaseInvoice(db, draft.id);
      await revertPurchaseInvoice(db, draft.id);
      expect(await onHand(db, oil, wh1)).toBe(20);
    });

    it("أمر الصيانة يصرف القطعة من المستودع بمتوسط التكلفة على مركز المركبة ولا يمس ذمة الورشة", async () => {
      const [vehicle] = await db.select().from(s.vehicles).where(eq(s.vehicles.costCenterId, vehicleCc));
      const o = await createMaintenanceOrder(db, { vehicleId: vehicle.id, orderDate: `${YEAR}-08-05`, type: "mechanical", provider: "internal" });
      await expect(addMaintenanceLines(db, o.id, [{ kind: "part", productId: oil, warehouseId: wh1, description: "", quantity: 50, unitPrice: 0 }])).rejects.toThrow("رصيد");
      await addMaintenanceLines(db, o.id, [{ kind: "part", productId: oil, warehouseId: wh1, description: "", quantity: 5, unitPrice: 0 }]);
      const e = await approveMaintenanceOrder(db, o.id);
      const jl = await linesOf(e!.id);
      expect(jl).toHaveLength(2);
      expect(jl.find((l) => l.accountId === acc["5107"])).toMatchObject({ debit: "550.000", costCenterId: vehicleCc });
      expect(Number(jl.find((l) => l.accountId === acc["1110"])!.credit)).toBe(550);
      expect(await onHand(db, oil, wh1)).toBe(15);
      const [mo] = await db.select().from(s.maintenanceOrders).where(eq(s.maintenanceOrders.id, o.id));
      expect(Number(mo.total)).toBe(550);
      // لا يُرجع الاستلام بعد الصرف منه إن نقص الرصيد
      const [st2] = await db.select().from(s.purchaseInvoices).where(eq(s.purchaseInvoices.supplierInvoiceNo, "ST-2"));
      await createStockDoc(db, { kind: "transfer", docDate: `${YEAR}-08-06`, warehouseId: wh1, toWarehouseId: wh2, lines: [{ productId: oil, quantity: 8 }], post: true });
      await expect(revertPurchaseInvoice(db, st2.id)).rejects.toThrow("أرجع الصرف");
      expect([await onHand(db, oil, wh1), await onHand(db, oil, wh2)]).toEqual([7, 8]);
      await revertMaintenanceOrder(db, o.id);
      expect(await onHand(db, oil, wh1)).toBe(12);
    });

    it("التسوية بالنقص والجرد يرحّلان الفروقات مقابل المصروف، والإرجاع يعكسها", async () => {
      await expect(createStockDoc(db, { kind: "adjustment", docDate: `${YEAR}-08-10`, warehouseId: wh1, lines: [{ productId: oil, quantity: -2 }] })).rejects.toThrow("سبب");
      const adj = await createStockDoc(db, { kind: "adjustment", docDate: `${YEAR}-08-10`, warehouseId: wh1, reason: "تالف", lines: [{ productId: oil, quantity: -2 }], post: true });
      const d1 = (await stockDoc(db, adj.id))!;
      const jl = await linesOf(d1.d.journalEntryId!);
      expect(Number(jl.find((l) => l.accountId === acc["6113"])!.debit)).toBe(220);
      expect(await onHand(db, oil, wh1)).toBe(10);
      const cnt = await createStockDoc(db, { kind: "count", docDate: `${YEAR}-08-31`, warehouseId: wh1, lines: [] });
      const doc = (await stockDoc(db, cnt.id))!;
      const line = doc.lines.find((l) => l.l.productId === oil)!;
      expect(Number(line.l.systemQty)).toBe(10);
      await saveCount(db, cnt.id, { [line.l.id]: 11 });
      await postStockDoc(db, cnt.id);
      expect(await onHand(db, oil, wh1)).toBe(11);
      const after = (await stockDoc(db, cnt.id))!;
      expect(Number(after.lines.find((l) => l.l.productId === oil)!.l.quantity)).toBe(1);
      expect(Number((await linesOf(after.d.journalEntryId!)).find((l) => l.accountId === acc["1110"])!.debit)).toBe(110);
      await revertStockDoc(db, cnt.id);
      expect(await onHand(db, oil, wh1)).toBe(10);
      const [row] = (await listProducts(db, { q: "OIL-1" })).filter((r) => r.p.id === oil);
      expect(row).toMatchObject({ qty: 18, avgCost: 110 });
      expect((await productCard(db, oil, wh1)).at(-1)!.balance).toBe(10);
    });

    it("استيراد الأصناف برصيد افتتاحي مقابل الأرباح المبقاة", async () => {
      const rows = [
        { row: 5, values: { code: "TYR-1", nameAr: "إطار 315/80", kind: "مخزني", unit: "حبة", purchasePrice: "900", openingQty: "4" } },
        { row: 6, values: { nameAr: "غسيل", kind: "خدمة" } },
        { row: 7, values: { code: "TYR-1", nameAr: "مكرر" } },
      ];
      const report = await runImport(db, IMPORT_SPECS.products, rows as { row: number; values: Record<string, string> }[], { dryRun: false });
      expect(report.ok).toBe(2);
      expect(report.issues).toHaveLength(1);
      const [tyre] = await db.select().from(s.products).where(eq(s.products.code, "TYR-1"));
      expect(await onHand(db, tyre.id, wh1)).toBe(4);
      expect(await averageCost(db, tyre.id)).toBe(900);
    });

    it("صرفان متزامنان من آخر الكمية: يمر واحد ويُرفض الآخر، فلا يصبح الرصيد سالباً", async () => {
      const filter = await createProduct(db, { code: "FLT-RACE", nameAr: "فلتر زيت", kind: "stock", unit: "حبة", purchasePrice: 40 });
      const pi = await createPurchaseInvoice(db, { supplierId: sup, supplierInvoiceNo: "RACE-1", invoiceDate: `${YEAR}-08-01`, lines: [{ productId: filter.id, warehouseId: wh1, quantity: 3, description: "", amount: 120, vatRate: 15 }] });
      await postPurchaseInvoice(db, pi.id);
      // مستندان من نوعين مختلفين (لا يتشاركان تسلسل الترقيم) يصرفان الكمية نفسها في اللحظة نفسها
      const results = await Promise.allSettled([
        createStockDoc(db, { kind: "adjustment", docDate: `${YEAR}-08-11`, warehouseId: wh1, reason: "تالف", lines: [{ productId: filter.id, quantity: -3 }], post: true }),
        createStockDoc(db, { kind: "transfer", docDate: `${YEAR}-08-11`, warehouseId: wh1, toWarehouseId: wh2, lines: [{ productId: filter.id, quantity: 3 }], post: true }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(String((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason)).toContain("رصيد");
      expect(await onHand(db, filter.id, wh1)).toBe(0);
      expect((await onHand(db, filter.id, wh1)) + (await onHand(db, filter.id, wh2))).toBe(results[0].status === "fulfilled" ? 0 : 3);
    });
  });

  it("التدفق النقدي في اللوحة: يصنّف بالحساب المقابل ويتجاهل التحويل بين الصناديق", async () => {
    const day = `${YEAR}-06-30`;
    const find = (r: Awaited<ReturnType<typeof cashFlow>>, key: string) => r.sections.flatMap((x) => x.items).find((l) => l.key === key);
    const before = await cashFlow(db, day, day);
    const entry = (description: string, lines: { accountId: number; debit?: number; credit?: number }[]) => createJournalEntry(db, { entryDate: day, description, post: true, lines });
    await entry("إيداع الشريك", [
      { accountId: acc["110101"], debit: 1000 },
      { accountId: acc["3104"], credit: 1000 },
    ]);
    await entry("مصروف نثري", [
      { accountId: acc["6113"], debit: 200 },
      { accountId: acc["110101"], credit: 200 },
    ]);
    await entry("تحويل بين الصناديق", [
      { accountId: acc["110102"], debit: 300 },
      { accountId: acc["110101"], credit: 300 },
    ]);
    const after = await cashFlow(db, day, day);
    expect(after.opening).toBe(before.opening);
    expect(after.closing - before.closing).toBe(800);
    expect(after.inflow - before.inflow).toBe(1000);
    expect(after.outflow - before.outflow).toBe(200);
    expect((find(after, "owners")?.in ?? 0) - (find(before, "owners")?.in ?? 0)).toBe(1000);
    expect(after.sections.find((x) => x.key === "financing")?.items.map((l) => l.key)).toContain("owners");
    expect((find(after, "expenses")?.out ?? 0) - (find(before, "expenses")?.out ?? 0)).toBe(200);
    const office = after.accounts.find((a) => a.code === "110102")!;
    expect(office.in - (before.accounts.find((a) => a.code === "110102")?.in ?? 0)).toBe(300);
  });

  it("الصيانة بآلية الفواتير: بحث وفلترة، تعديل المسودة، أوامر من الخطط والبلاغات، واستيراد الأوامر ببنودها", async () => {
    const v = await createVehicle(db, { plate: "ص ي ن 4321", chassis: "CH-MNT" });
    const ws = await createParty(db, { nameAr: "ورشة المنطقة الصناعية", roles: ["workshop"] });
    const day = `${YEAR}-07-15`;

    const plan = await savePlan(db, { vehicleId: v.id, type: "consumable", title: "زيت وفلاتر", intervalDays: 45 });
    const [fromPlan] = await createOrdersFrom(db, { plans: [plan.id] }, { orderDate: day });
    await expect(createOrdersFrom(db, { plans: [plan.id] }, { orderDate: day })).rejects.toThrow("أمر مفتوح");
    const req = await createBreakdownRequest(db, { vehicleId: v.id, reportDate: day, description: "صوت في القير", estimatedCost: 900 });
    await reviewBreakdownRequest(db, req.id, { limit: 5000 });
    const [fromReq] = await createOrdersFrom(db, { requests: [req.id] }, { orderDate: day });
    expect((await requestDoc(db, req.id))?.order?.number).toBe(fromReq);
    expect((await listRequests(db, { q: "القير" })).map((x) => x.r.id)).toEqual([req.id]);

    const mine = await listOrders(db, { vehicleId: v.id });
    expect(mine.map((x) => x.o.number).sort()).toEqual([fromPlan, fromReq].sort());
    expect(mine.every((x) => x.o.status === "draft" && x.lines === 0)).toBe(true);
    const planOrder = mine.find((x) => x.o.number === fromPlan)!.o;
    expect(planOrder).toMatchObject({ type: "consumable", planId: plan.id, provider: "internal" });

    await updateDraftOrder(db, planOrder.id, { odometer: "120500", notes: " بعد الرحلة " });
    expect((await orderDoc(db, planOrder.id))?.o).toMatchObject({ odometer: 120500, notes: "بعد الرحلة" });
    await expect(updateDraftOrder(db, planOrder.id, { odometer: "-3" })).rejects.toThrow("العداد");

    const spec = IMPORT_SPECS["maintenance-orders"];
    const rows = [
      { ref: "A", orderDate: "16/07/" + YEAR, vehicle: "ص ي ن 4321", type: "ميكانيكا", workshop: "ورشة المنطقة الصناعية", supplierInvoiceNo: "IND-55", lineKind: "قطعة غيار", description: "كلتش", quantity: "1", unitPrice: "1500", vat: "15%" },
      { ref: "A", orderDate: "16/07/" + YEAR, vehicle: "ص ي ن 4321", type: "ميكانيكا", workshop: "ورشة المنطقة الصناعية", supplierInvoiceNo: "IND-55", lineKind: "شغل يد", description: "تركيب", unitPrice: "300", vat: "بدون" },
      { ref: "B", orderDate: `${YEAR}-07-16`, vehicle: "غير موجودة", description: "x", unitPrice: "1" },
      { ref: "C", orderDate: `${YEAR}-07-16`, vehicle: "ص ي ن 4321", workshop: "ورشة لا وجود لها", description: "x", unitPrice: "1" },
    ].map((values, i) => ({ row: i + 5, values: values as Record<string, string> }));
    const dry = await runImport(db, spec, rows, { dryRun: true });
    expect(dry).toMatchObject({ total: 3, ok: 1 });
    expect(dry.issues.map((x) => x.rows)).toEqual([[7], [8]]);
    expect((await listOrders(db, { vehicleId: v.id })).length).toBe(2);
    const real = await runImport(db, spec, rows.slice(0, 2), { dryRun: false });
    expect(real.ok).toBe(1);
    const [imported] = await listOrders(db, { q: "IND-55" });
    expect(imported).toMatchObject({ supplier: "ورشة المنطقة الصناعية", lines: 2 });
    expect([Number(imported.o.subtotal), Number(imported.o.vatTotal), Number(imported.o.total)]).toEqual([1800, 225, 2025]);
    expect(imported.o.supplierId).toBe(ws.id);
    expect((await listOrders(db, { vehicleId: v.id, sort: "amount_desc" }))[0].o.id).toBe(imported.o.id);
    // عدادات الحالات والإجمالي بالريال لكل الصفحات من الاستعلام نفسه (سطر واحد يكفي)
    const every = await listOrders(db, { vehicleId: v.id });
    const [head] = await listOrders(db, { vehicleId: v.id }, 1);
    expect([head.n, head.nDraft + head.nApproved + head.nCompleted <= head.n]).toEqual([every.length, true]);
    expect(head.nDraft).toBe(every.filter((x) => x.o.status === "draft").length);
    expect(head.sumSar).toBeCloseTo(every.reduce((t, x) => t + Number(x.o.total) * Number(x.o.exchangeRate), 0), 2);

    const reqImport = await runImport(db, IMPORT_SPECS["breakdown-requests"], [{ row: 5, values: { reportDate: day, vehicle: "ص ي ن 4321", description: "إضاءة خلفية", priority: "عاجلة" } }], { dryRun: false });
    expect(reqImport.ok).toBe(1);
    expect((await listRequests(db, { vehicleId: v.id, priority: "urgent" })).length).toBe(1);
    const planImport = await runImport(db, IMPORT_SPECS["maintenance-plans"], [{ row: 5, values: { vehicle: "ص ي ن 4321", title: "فحص إطارات", type: "إطارات", intervalDays: "30" } }], { dryRun: false });
    expect(planImport.ok).toBe(1);
    expect((await planSchedule(db, day)).find((p) => p.vehicleId === v.id && p.title === "فحص إطارات")?.type).toBe("tires");
  });

  it("الموارد البشرية: العهد بقيودها، والجزاءات والحوافز والإجازات والغياب في المسير، والتقييم والترقية، ومقدم العمولة بسقفه", async () => {
    const jl = async (entryId: number) =>
      (await db.select({ l: s.journalLines, code: s.accounts.code }).from(s.journalLines).innerJoin(s.accounts, eq(s.accounts.id, s.journalLines.accountId)).where(eq(s.journalLines.entryId, entryId))).map(({ l, code }) => ({ code, account: l.accountId, debit: Number(l.debitBase), credit: Number(l.creditBase) }));
    const emp = await createEmployee(db, { nameAr: "موظفة الموارد", hireDate: `${YEAR}-01-01`, basicSalary: 6000 });

    // صرف العهدة النقدية طريق واحد (قرار أحمد 2026-12-11): سند صرف «صرف عهدة» للموظف، لا مستند عهدة نقدية
    await expect(hr.createCustody(db, { kind: "cash", employeeId: emp.id, docDate: `${YEAR}-11-02`, description: "مصاريف المكتب", amount: 1000 })).rejects.toThrow("سند صرف");
    await expect(createPayment(db, { paymentDate: `${YEAR}-11-02`, kind: "custody", amount: 1000, method: "cash", cashAccountId: acc["110101"] })).rejects.toThrow("السائق أو الموظف");
    const pv = await createPayment(db, { paymentDate: `${YEAR}-11-02`, kind: "custody", employeeId: emp.id, amount: 1000, method: "cash", cashAccountId: acc["110101"], post: true });
    const [withAcc] = await db.select().from(s.employees).where(eq(s.employees.id, emp.id));
    expect(withAcc.custodyAccountId).toBeTruthy();
    expect(pv).toMatchObject({ driverId: null, partyId: null, debitAccountId: withAcc.custodyAccountId });
    const [pvRow] = await db.select().from(s.payments).where(eq(s.payments.id, pv.id));
    expect(await jl(pvRow.journalEntryId!)).toEqual(
      expect.arrayContaining([expect.objectContaining({ account: withAcc.custodyAccountId, debit: 1000 }), expect.objectContaining({ code: "110101", credit: 1000 })]),
    );
    expect((await paymentToInput(db, pvRow)).employeeId).toBe(emp.id);
    // ما صُرف منها مصروف من المصروفات (دائن العهدة)، لا من إغلاق العهدة
    const spentExp = await createExpense(db, { expenseDate: `${YEAR}-11-10`, payer: "cash", cashAccountId: withAcc.custodyAccountId!, accountId: acc["6105"], description: "إيجار قصير", amount: 300, approve: true });
    expect(await jl(spentExp.journalEntryId ?? (await db.select().from(s.expenses).where(eq(s.expenses.id, spentExp.id)))[0].journalEntryId!)).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "6105", debit: 300 }), expect.objectContaining({ account: withAcc.custodyAccountId, credit: 300 })]),
    );
    // عهدة نقدية افتتاحية (قبل البرنامج) تبقى، وتُغلق بالمُعاد فقط
    const cash = await hr.createCustody(db, { kind: "cash", employeeId: emp.id, docDate: `${YEAR}-01-02`, description: "عهدة قبل البرنامج", amount: 1000, isOpening: true });
    expect(cash).toMatchObject({ status: "delivered", journalEntryId: null });
    await expect(hr.deliverCustody(db, cash.id, { cashAccountId: acc["110101"] })).rejects.toThrow("مسلّمة");
    await expect(updateEmployee(db, emp.id, { status: "terminated" })).rejects.toThrow("عهدة");
    await expect(hr.closeCustody(db, cash.id, { outcome: "settled", date: `${YEAR}-11-20`, returnedAmount: 200, cashAccountId: acc["110101"], spentAmount: 300 })).rejects.toThrow("المصروفات");
    await expect(hr.closeCustody(db, cash.id, { outcome: "settled", date: `${YEAR}-11-20`, returnedAmount: 1200, cashAccountId: acc["110101"] })).rejects.toThrow("أكبر");
    await hr.closeCustody(db, cash.id, { outcome: "settled", date: `${YEAR}-11-20`, returnedAmount: 200, cashAccountId: acc["110101"] });
    let doc = (await hr.custodyDoc(db, cash.id))!;
    expect(doc.c.status).toBe("settled");
    expect(await jl(doc.c.closeEntryId!)).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "110101", debit: 200 }), expect.objectContaining({ account: withAcc.custodyAccountId, credit: 200 })]),
    );
    expect(await hr.revertCustody(db, cash.id)).toBe("delivered");
    expect(await db.select().from(s.journalEntries).where(eq(s.journalEntries.id, doc.c.closeEntryId!))).toHaveLength(0);
    await hr.closeCustody(db, cash.id, { outcome: "returned", date: `${YEAR}-11-21`, cashAccountId: acc["110101"] });
    doc = (await hr.custodyDoc(db, cash.id))!;
    expect(doc.c.status).toBe("returned");
    const phone = await hr.createCustody(db, { kind: "in_kind", employeeId: emp.id, docDate: `${YEAR}-01-01`, description: "جوال", amount: 2500, serialNo: "IMEI-1", isOpening: true });
    expect(phone).toMatchObject({ status: "delivered", journalEntryId: null });
    expect((await hr.openCustodyByEmployee(db)).find((x) => x.employeeId === emp.id)).toMatchObject({ n: 1 });

    // الجزاء والحافز والإنذار، والإجازة بدون راتب والغياب، في مسير نوفمبر
    const penalty = await hr.createHrAction(db, { kind: "penalty", employeeId: emp.id, actionDate: `${YEAR}-11-05`, amount: 300, reason: "تأخر متكرر" });
    const incentive = await hr.createHrAction(db, { kind: "incentive", employeeId: emp.id, actionDate: `${YEAR}-11-06`, amount: 500, reason: "إنجاز الإقفال" });
    const warning = await hr.createHrAction(db, { kind: "warning", employeeId: emp.id, actionDate: `${YEAR}-11-07`, reason: "إنذار أول" });
    expect(warning.points).toBe(2);
    await expect(hr.createHrAction(db, { kind: "penalty", employeeId: emp.id, actionDate: `${YEAR}-11-05`, reason: "بلا مبلغ" })).rejects.toThrow("مبلغ");
    for (const a of [penalty, incentive, warning]) await hr.approveHrAction(db, a.id);

    const [annual] = await db.select().from(s.leaveTypes).where(eq(s.leaveTypes.isAnnual, true));
    const [unpaid] = await db.select().from(s.leaveTypes).where(eq(s.leaveTypes.paid, false));
    const long = await hr.createLeave(db, { employeeId: emp.id, typeId: annual.id, fromDate: `${YEAR}-03-01`, toDate: `${YEAR}-03-25` });
    await expect(hr.approveLeave(db, long.id)).rejects.toThrow("الرصيد");
    await hr.cancelLeave(db, long.id);
    const lv = await hr.createLeave(db, { employeeId: emp.id, typeId: unpaid.id, fromDate: `${YEAR}-11-29`, toDate: `${YEAR}-12-02` });
    await expect(hr.createLeave(db, { employeeId: emp.id, typeId: annual.id, fromDate: `${YEAR}-12-01`, toDate: `${YEAR}-12-01` })).rejects.toThrow("تتداخل");
    await hr.approveLeave(db, lv.id);
    await hr.saveAttendance(db, `${YEAR}-11-10`, [{ employeeId: emp.id, status: "absent" }]);
    await hr.saveAttendance(db, `${YEAR}-11-11`, [{ employeeId: emp.id, status: "late", lateMinutes: 25 }]);
    expect((await hr.attendanceMonth(db, `${YEAR}-11`)).find((x) => x.id === emp.id)).toMatchObject({ absent: 1, late: 1, lateMinutes: 25 });
    const bal = await hr.leaveBalances(db, YEAR);
    expect(bal.rows.find((r) => r.id === emp.id)!.balances.find((b) => b.typeId === annual.id)).toMatchObject({ quota: 21, used: 0, left: 21 });

    const run = await createPayrollRun(db, { month: `${YEAR}-11` });
    const [line] = await db.select().from(s.payrollLines).where(sql`${s.payrollLines.runId} = ${run.id} and ${s.payrollLines.employeeId} = ${emp.id}`);
    expect([Number(line.incentives), Number(line.penalties), Number(line.leaveDays), Number(line.absenceDeduction)]).toEqual([500, 300, 3, 600]);
    expect(Number(line.net)).toBe(6000 + 500 - 600 - 300);
    const drv = await createDriver(db, { nameAr: "سائق المقدم" });
    const [drvEmp] = await db.select().from(s.drivers).where(eq(s.drivers.id, drv.id));
    await expect(hr.saveAttendance(db, `${YEAR}-11-12`, [{ employeeId: drvEmp.employeeId, status: "present" }])).rejects.toThrow("الإداريين");
    const entry = await approvePayrollRun(db, run.id);
    const pl = await jl(entry.id);
    expect(pl.find((l) => l.code === "2116")).toMatchObject({ credit: 300 });
    await expect(hr.cancelHrAction(db, penalty.id)).rejects.toThrow("المعتمد");
    await expect(hr.saveAttendance(db, `${YEAR}-11-12`, [{ employeeId: emp.id, status: "present" }])).rejects.toThrow("معتمد");
    await expect(hr.cancelLeave(db, lv.id)).rejects.toThrow("المسير");

    // التقييم: 8 من 10 في كل المعايير = 80، ناقص نقطتي الإنذار
    const criteria = await hr.listCriteria(db, true);
    const ev = await hr.saveEvaluation(db, { employeeId: emp.id, month: `${YEAR}-11`, scores: Object.fromEntries(criteria.map((c) => [String(c.id), 8])) });
    expect([Number(ev.baseScore), Number(ev.deduction), Number(ev.finalScore), ev.warnings]).toEqual([80, 2, 78, 1]);
    await hr.approveEvaluation(db, ev.id);
    await expect(hr.saveEvaluation(db, { employeeId: emp.id, month: `${YEAR}-11`, scores: {} })).rejects.toThrow("معتمد");
    const settings = await hr.getHrSettings(db);
    await hr.saveHrSettings(db, { ...settings, advanceCapDomestic: 1000, advanceCapInternational: 2000, promotionScore: 75, promotionMonths: 1, advanceOpenDay: 1, advanceCloseDay: 20 });
    expect((await hr.promotionCandidates(db)).map((c) => c.employeeId)).toContain(emp.id);
    await hr.promoteEmployee(db, { employeeId: emp.id, effectiveDate: `${YEAR}-12-01`, toTitle: "رئيسة قسم", toBasic: 7000 });
    expect((await db.select().from(s.employees).where(eq(s.employees.id, emp.id)))[0]).toMatchObject({ jobTitle: "رئيسة قسم", basicSalary: "7000.000" });
    expect((await hr.promotionCandidates(db)).map((c) => c.employeeId)).not.toContain(emp.id);

    // مقدم العمولة: داخل النافذة وبالسقف، والاعتماد ينشئ سلفة مصروفة تُستقطع كاملة
    await expect(hr.requestCommissionAdvance(db, { driverId: drv.id, amount: 100, today: `${YEAR}-11-25` })).rejects.toThrow("مفتوحة");
    const req = await hr.requestCommissionAdvance(db, { driverId: drv.id, amount: 600, today: `${YEAR}-11-10` });
    await expect(hr.requestCommissionAdvance(db, { driverId: drv.id, amount: 500, today: `${YEAR}-11-11` })).rejects.toThrow("المتاح");
    expect(await hr.advanceWindow(db, drv.id, `${YEAR}-11-12`)).toMatchObject({ open: true, cap: 1000, used: 600, remaining: 400 });
    const adv = await hr.approveAdvanceRequest(db, req.id, { cashAccountId: acc["110101"] });
    const [paid] = await db.select().from(s.employeeAdvances).where(eq(s.employeeAdvances.id, adv.id));
    expect(paid).toMatchObject({ status: "paid", amount: "600.000", installment: "600.000" });
    expect((await hr.listAdvanceRequests(db, { status: "approved" })).find((x) => x.r.id === req.id)?.advance).toBe(paid.number);

    // السائق في إجازة معتمدة لا يُسند لرحلة
    const dl = await hr.createLeave(db, { employeeId: drvEmp.employeeId, typeId: annual.id, fromDate: `${YEAR}-12-10`, toDate: `${YEAR}-12-14` });
    await hr.approveLeave(db, dl.id);
    expect(await hr.driverLeaveOn(db, drv.id, `${YEAR}-12-12`)).toMatchObject({ number: dl.number });
    expect(await hr.driverLeaveOn(db, drv.id, `${YEAR}-12-15`)).toBeNull();
    const dash = await hr.hrDashboard(db, `${YEAR}-12-12`);
    expect(dash.onLeave.map((x) => x.name)).toContain("سائق المقدم");
  });

  it("ورقة الموارد البشرية: تعديل ما لم يُعتمد فقط بفحص الإنشاء نفسه (الإجازة والجزاء والعهدة والسلفة)", async () => {
    const emp = await createEmployee(db, { nameAr: "موظف الورقة", hireDate: `${YEAR}-01-01`, basicSalary: 5000 });
    const emp2 = await createEmployee(db, { nameAr: "موظف الورقة الثاني", hireDate: `${YEAR}-01-01`, basicSalary: 4000 });
    const [annual] = await db.select().from(s.leaveTypes).where(eq(s.leaveTypes.isAnnual, true));

    // الإجازة: تعديل المنتظرة، والتداخل يستثني الطلب نفسه، والمعتمدة لا تُعدَّل
    const lv = await hr.createLeave(db, { employeeId: emp.id, typeId: annual.id, fromDate: `${YEAR}-06-01`, toDate: `${YEAR}-06-03` });
    const moved = await hr.updateLeave(db, lv.id, { employeeId: emp.id, typeId: annual.id, fromDate: `${YEAR}-06-02`, toDate: `${YEAR}-06-05`, reason: "سفر" });
    expect(moved).toMatchObject({ number: lv.number, days: 4, reason: "سفر", status: "pending" });
    const other = await hr.createLeave(db, { employeeId: emp.id, typeId: annual.id, fromDate: `${YEAR}-06-10`, toDate: `${YEAR}-06-10` });
    await expect(hr.updateLeave(db, other.id, { employeeId: emp.id, typeId: annual.id, fromDate: `${YEAR}-06-05`, toDate: `${YEAR}-06-06` })).rejects.toThrow("تتداخل");
    await expect(hr.updateLeave(db, lv.id, { employeeId: emp.id, typeId: annual.id, fromDate: `${YEAR}-06-09`, toDate: `${YEAR}-06-08` })).rejects.toThrow();
    await hr.approveLeave(db, lv.id);
    await expect(hr.updateLeave(db, lv.id, { employeeId: emp.id, typeId: annual.id, fromDate: `${YEAR}-06-02`, toDate: `${YEAR}-06-02` })).rejects.toThrow("المنتظر");

    // الجزاء: المسودة تُعدَّل (والجزاء بلا مبلغ مرفوض كالإنشاء)، والمعتمد لا
    const pen = await hr.createHrAction(db, { kind: "penalty", employeeId: emp.id, actionDate: `${YEAR}-06-05`, amount: 100, reason: "تأخر" });
    const pen2 = await hr.updateHrAction(db, pen.id, { kind: "penalty", employeeId: emp2.id, actionDate: `${YEAR}-06-06`, amount: 150, reason: "تأخر متكرر" });
    expect(pen2).toMatchObject({ number: pen.number, employeeId: emp2.id, amount: "150.000", reason: "تأخر متكرر" });
    await expect(hr.updateHrAction(db, pen.id, { kind: "penalty", employeeId: emp2.id, actionDate: `${YEAR}-06-06`, reason: "بلا مبلغ" })).rejects.toThrow("مبلغ");
    await hr.approveHrAction(db, pen.id);
    await expect(hr.updateHrAction(db, pen.id, { kind: "penalty", employeeId: emp2.id, actionDate: `${YEAR}-06-06`, amount: 10, reason: "x" })).rejects.toThrow("مسودة");

    // العهدة: المسودة تُعدَّل، والمعتمدة والافتتاحية لا (لا قيد يُمس)
    const cu = await hr.createCustody(db, { kind: "in_kind", employeeId: emp.id, docDate: `${YEAR}-06-01`, description: "جوال", amount: 500 });
    expect(await hr.updateCustody(db, cu.id, { kind: "in_kind", employeeId: emp.id, docDate: `${YEAR}-06-02`, description: "جوال وشاحن", amount: 700 })).toMatchObject({ amount: "700.000", description: "جوال وشاحن", journalEntryId: null });
    // العهدة النقدية من سند الصرف وحده: تحويل المسودة إلى نقدية من الورقة مرفوض أيضاً
    await expect(hr.updateCustody(db, cu.id, { kind: "cash", employeeId: emp.id, docDate: `${YEAR}-06-02`, description: "نقد", amount: 700 })).rejects.toThrow("سند صرف");
    await hr.approveCustody(db, cu.id);
    await expect(hr.updateCustody(db, cu.id, { kind: "in_kind", employeeId: emp.id, docDate: `${YEAR}-06-02`, description: "x", amount: 1 })).rejects.toThrow("مسودة");
    const op = await hr.createCustody(db, { kind: "in_kind", employeeId: emp.id, docDate: `${YEAR}-01-01`, description: "جوال", amount: 900, isOpening: true });
    await expect(hr.updateCustody(db, op.id, { kind: "in_kind", employeeId: emp.id, docDate: `${YEAR}-01-01`, description: "جوال", amount: 1 })).rejects.toThrow("مسودة");

    // السلفة: المنتظرة تُعدَّل بفحص القسط، والمصروفة لا
    const ad = await createAdvance(db, { employeeId: emp.id, advanceDate: `${YEAR}-06-01`, amount: 1000, installment: 500 });
    expect(await updateAdvance(db, ad.id, { employeeId: emp2.id, advanceDate: `${YEAR}-06-02`, amount: 1200, installment: 400 })).toMatchObject({ employeeId: emp2.id, amount: "1200.000", installment: "400.000", status: "pending" });
    await expect(updateAdvance(db, ad.id, { employeeId: emp2.id, advanceDate: `${YEAR}-06-02`, amount: 100, installment: 200 })).rejects.toThrow("القسط");
    await payAdvance(db, ad.id, { cashAccountId: acc["110101"] });
    await expect(updateAdvance(db, ad.id, { employeeId: emp2.id, advanceDate: `${YEAR}-06-02`, amount: 1200, installment: 400 })).rejects.toThrow("مصروفة");
  });

  it("التسوية البنكية: تأشير الحركات حتى يصبح الفرق صفراً، والرسوم تُرحّل وتُطابق، والمعلق ينتقل للتسوية التالية", async () => {
    const bank = await createCashAccount(db, { kind: "bank", nameAr: "الراجحي – تسوية", bankName: "مصرف الراجحي", openingBalance: 10000, openingDate: `${YEAR}-11-01` });
    const move = (date: string, amount: number) =>
      createJournalEntry(db, {
        entryDate: date,
        description: amount > 0 ? "إيداع" : "شيك",
        post: true,
        lines: [
          { accountId: bank.id, ...(amount > 0 ? { debit: amount } : { credit: -amount }) },
          { accountId: acc["110101"], ...(amount > 0 ? { credit: amount } : { debit: -amount }) },
        ],
      });
    await move(`${YEAR}-11-10`, 3000);
    await move(`${YEAR}-11-20`, -1200);
    await move(`${YEAR}-11-28`, -500); // شيك لم يُصرف بعد
    await move(`${YEAR}-12-05`, 700); // بعد تاريخ الكشف
    const r = await rec.createReconciliation(db, { accountId: bank.id, statementDate: `${YEAR}-11-30`, statementBalance: 11775 });
    await expect(rec.createReconciliation(db, { accountId: bank.id, statementDate: `${YEAR}-11-30`, statementBalance: 1 })).rejects.toThrow("مسودة");
    let v = (await rec.reconciliationView(db, r.id))!;
    expect(v.items.length).toBe(4); // الافتتاحي + 3 حركات حتى 30 نوفمبر
    expect(v.book).toBe(11300);
    const ids = v.items.filter((i) => i.description !== "شيك" || i.credit === 1200).map((i) => i.id);
    await rec.saveCleared(db, r.id, ids);
    v = (await rec.reconciliationView(db, r.id))!;
    let t = rec.reconciliationTotals(v);
    expect([t.cleared, t.difference, t.outstandingOut]).toEqual([11800, -25, 500]);
    await expect(rec.completeReconciliation(db, r.id)).rejects.toThrow("الفرق");
    await rec.addBankAdjustment(db, r.id, { kind: "fee", amount: 25 });
    v = (await rec.reconciliationView(db, r.id))!;
    t = rec.reconciliationTotals(v);
    expect(t.difference).toBe(0);
    await rec.completeReconciliation(db, r.id);
    // التسوية التالية: المطابق سابقاً رصيد ثابت، والشيك المعلق والإيداع الجديد للتأشير
    const r2 = await rec.createReconciliation(db, { accountId: bank.id, statementDate: `${YEAR}-12-31`, statementBalance: 11975 });
    v = (await rec.reconciliationView(db, r2.id))!;
    expect(v.priorCleared).toBe(11775);
    expect(v.items.map((i) => i.credit || i.debit).sort((a, b) => a - b)).toEqual([500, 700]);
    await rec.saveCleared(db, r2.id, v.items.map((i) => i.id));
    await rec.completeReconciliation(db, r2.id);
    await expect(rec.reopenReconciliation(db, r.id)).rejects.toThrow("لاحقة");
    await rec.reopenReconciliation(db, r2.id);
    await rec.deleteReconciliation(db, r2.id);
    await rec.reopenReconciliation(db, r.id);
  });

  it("الإيراد المستحق غير المفوتر: قيد آخر الشهر على 1112 والإيراد بالمركبة، وعكسه أول الشهر التالي", async () => {
    const Y = YEAR - 1;
    await openYear(db, Y);
    const [w] = (await db.execute(sql`
      insert into waybills (number, waybill_date, customer_id, route_id, shipper, consignee, delivery_address, is_international, currency_code, execution, vehicle_id, driver_id, carrier_id, amount, tax_code_id, status)
      select 'WB-ACR-1', ${`${Y}-06-20`}, customer_id, route_id, 'شاحن', 'مستلم', 'الرياض', false, 'SAR', execution, vehicle_id, driver_id, carrier_id, 4000, tax_code_id, 'approved'
      from waybills where vehicle_id is not null limit 1 returning id`)) as unknown as { id: number }[];
    // رحلة بسعر صفر لعميل آخر لا تُنشئ سطراً صفرياً يرفض القيد (الجولة 4 من ملاحظات العميل التجريبي)
    await db.execute(sql`
      insert into waybills (number, waybill_date, customer_id, route_id, shipper, consignee, delivery_address, is_international, currency_code, execution, vehicle_id, driver_id, carrier_id, amount, tax_code_id, status)
      select 'WB-ACR-0', ${`${Y}-06-21`}, (select id from parties where id <> w.customer_id order by id limit 1), route_id, 'شاحن', 'مستلم', 'الرياض', false, 'SAR', execution, vehicle_id, driver_id, carrier_id, 0, tax_code_id, 'approved'
      from waybills w where w.id = ${w.id}`);
    const p = await accrualPreview(db, `${Y}-06`);
    expect([p.count, p.total]).toEqual([2, 4000]);
    const { entry, reversal } = await postRevenueAccrual(db, `${Y}-06`);
    await expect(postRevenueAccrual(db, `${Y}-06`)).rejects.toThrow("رُحّل");
    const lines = await db
      .select({ code: s.accounts.code, d: s.journalLines.debitBase, c: s.journalLines.creditBase, cc: s.journalLines.costCenterId, entryId: s.journalLines.entryId })
      .from(s.journalLines)
      .innerJoin(s.accounts, eq(s.accounts.id, s.journalLines.accountId))
      .where(sql`${s.journalLines.entryId} in (${entry.id}, ${reversal.id})`);
    const rev = lines.find((l) => l.entryId === entry.id && l.code === "4101")!;
    expect([Number(rev.c), rev.cc]).toEqual([4000, expect.any(Number)]);
    expect(Number(lines.find((l) => l.entryId === entry.id && l.code === "1112")!.d)).toBe(4000);
    expect(Number(lines.find((l) => l.entryId === reversal.id && l.code === "1112")!.c)).toBe(4000);
    const [rv] = await db.select().from(s.journalEntries).where(eq(s.journalEntries.id, reversal.id));
    expect(rv.entryDate).toBe(`${Y}-07-01`);
    await undoRevenueAccrual(db, `${Y}-06`);
    expect((await db.select().from(s.journalEntries).where(sql`${s.journalEntries.id} in (${entry.id}, ${reversal.id})`)).length).toBe(0);
    await db.execute(sql`delete from waybills where id = ${w.id}`);
  });

  it("المنصة: كل شركة ببيانات منفصلة، والتجربة تتوقف وحدها، والتفعيل يبقي البيانات، والبدء من جديد يمسحها", async () => {
    const tdb = drizzle(tenantClient(client), { schema: s }) as unknown as Db;
    await platform.ensurePlatform(client);
    await platform.ensurePlatform(client); // التكرار آمن
    // سجل الأخطاء: الخطأ نفسه (ولو اختلفت أرقامه) سطر واحد في اليوم مع عدد تكراره
    for (const n of [12, 34]) await recordError(new Error(`تعذّر حساب ${n}`), { path: "/invoices", sql: client });
    await recordError(new Error("خطأ آخر"), { sql: client });
    const errorsLogged = await recentErrors(10, client);
    expect(errorsLogged.map((e) => [e.message, e.count, e.path])).toEqual([
      ["خطأ آخر", 1, null],
      ["تعذّر حساب 12", 2, "/invoices"],
    ]);
    // البريد والصفحة يذكران المستخدم، والرسائل المعروفة لها شرح وما يُفعل
    await recordError(new Error("خطأ بمستخدم"), { sql: client, user: { name: "أحمد", login: "ahmed", roles: ["المدير"] } });
    expect((await recentErrors(1, client))[0].stack).toMatch(/^المستخدم: أحمد \(اسم الدخول: ahmed، الدور: المدير\)/);
    for (const d of Object.values(DRIVER_DICT)) expect(explainError(d.notLinked).bug).toBe(false);
    expect(explainError("Cannot read properties of undefined").bug).toBe(true);
    // قفل الدخول: 10 محاولات خاطئة في 15 دقيقة توقف الاسم مؤقتاً، بلا فرق بين الحروف، والدخول الناجح يمسح العدّاد
    for (let i = 0; i < platform.LOGIN_MAX_FAILURES - 1; i++) await platform.recordLoginFailure(client, "Guess_Me");
    expect(await platform.loginThrottled(client, "guess_me")).toBe(false);
    await platform.recordLoginFailure(client, "guess_me");
    expect(await platform.loginThrottled(client, "GUESS_ME")).toBe(true);
    expect(await platform.loginThrottled(client, "someone_else")).toBe(false);
    await platform.clearLoginFailures(client, "guess_me");
    expect(await platform.loginThrottled(client, "guess_me")).toBe(false);
    expect(await platform.schemaForCompany(client, "HOME")).toBe("public");
    expect(await platform.schemaForCompany(client, "nope")).toBeNull();
    // نسيت كلمة المرور: الطلب يصل لشركة الرمز، والرمز المجهول لمالك المنصة، و3 طلبات في الساعة كحد
    await platform.createAccessRequest(client, { company: "home", login: "ADMIN", name: "مدير", contact: "0511111111" });
    await platform.createAccessRequest(client, { company: "unknown", name: "نسي اسمه", contact: "0522222222" });
    for (let i = 0; i < 4; i++) await platform.createAccessRequest(client, { company: "home", login: "admin", name: "مكرر", contact: "0533333333" });
    const home = await platform.openAccessRequests(client, "public");
    expect(home.filter((r) => r.login === "admin")).toHaveLength(3);
    const orphan = await platform.openAccessRequests(client, null);
    expect(orphan.map((r) => r.name)).toContain("نسي اسمه");
    for (const r of [...home, ...orphan]) await platform.resolveAccessRequest(client, r.id, r.schema_name);
    expect(await platform.openAccessRequests(client, "public")).toHaveLength(0);
    // استرجاع بالبريد: الرابط يعيّن كلمة المرور مرة واحدة، والحساب بلا بريد لا يُرسل له شيء
    const pr = await import("@/lib/password-reset");
    process.env.MAIL_TRANSPORT = "log";
    const logged: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((m: string) => void logged.push(String(m)));
    expect(await pr.requestPasswordReset(client, "home", "admin", "https://x.test")).toBeNull();
    await client`update public.users set email = 'boss@example.com' where login = 'admin'`;
    expect(await pr.requestPasswordReset(client, "other", "BOSS@example.com", "https://x.test")).toBeNull();
    expect(await pr.requestPasswordReset(client, "home", "BOSS@example.com", "https://x.test")).toBe("bo•••@example.com");
    spy.mockRestore();
    delete process.env.MAIL_TRANSPORT;
    const resetToken = logged.join("\n").match(/\/login\/reset\/(\S+)/)![1];
    expect((await pr.resetTarget(client, resetToken))?.login).toBe("admin");
    await expect(pr.completePasswordReset(client, resetToken, "short")).rejects.toThrow("أحرف");
    const [before] = await client`select password_hash from public.users where login = 'admin'`;
    // المحاولات الخاطئة السابقة (باسم «رمز الشركة:اسم الدخول») تُمسح مع الاسترجاع فيدخل فوراً
    for (let i = 0; i < 10; i++) await platform.recordLoginFailure(client, "home:Admin");
    expect(await platform.loginThrottled(client, "home:admin")).toBe(true);
    await pr.completePasswordReset(client, resetToken, "brand-new-pass");
    expect(await platform.loginThrottled(client, "home:admin")).toBe(false);
    const [after] = await client`select password_hash from public.users where login = 'admin'`;
    expect(await verifyPassword("brand-new-pass", after.password_hash)).toBe(true);
    await expect(pr.completePasswordReset(client, resetToken, "another-pass")).rejects.toThrow("غير صالح");
    await client`update public.users set password_hash = ${before.password_hash}, email = null where login = 'admin'`;

    const base = { name: "شركة التجربة", slug: "acme", trialDays: 15, adminName: "مدير أكمي", adminLogin: "acme_admin", adminPassword: "acme-pass-1" };
    await expect(platform.createTenant(client, tdb, { ...base, slug: "Bad-Slug" })).rejects.toThrow("رمز الشركة");
    const t = await platform.createTenant(client, tdb, base);
    expect(t.schema_name).toBe("t_acme");
    await expect(platform.createTenant(client, tdb, { ...base, adminLogin: "other" })).rejects.toThrow("رمز الشركة مستخدم");
    expect(await platform.schemaForCompany(client, "Acme")).toBe("t_acme");
    // الرمز رقمي مسموح، ويمكن تغييره دون المساس بالبيانات
    await expect(platform.setCompanyCode(client, t.id, "home")).rejects.toThrow("مستخدم");
    await platform.setCompanyCode(client, t.id, "1001");
    expect(await platform.schemaForCompany(client, "1001")).toBe("t_acme");
    expect(await platform.schemaForCompany(client, "acme")).toBeNull();
    await platform.setCompanyCode(client, t.id, "acme");
    expect((await platform.listTenants(client)).find((x) => x.slug === "acme")).toMatchObject({ admin_login: "acme_admin", admin_name: "مدير أكمي" });
    // إنشاء انقطع في منتصفه (مهلة الخادم): يظهر «لم يكتمل»، وإعادة الإنشاء بنفس الرمز تمسح بقاياه
    await client`insert into platform.tenants (slug, name, schema_name, status) values ('halfco', 'نصف', 't_halfco', 'active')`;
    await client.unsafe(`create schema t_halfco`);
    expect((await platform.listTenants(client)).find((x) => x.slug === "halfco")).toMatchObject({ broken: true });
    const half = await platform.createTenant(client, tdb, { ...base, slug: "halfco", adminLogin: "half_admin" });
    expect((await platform.listTenants(client)).find((x) => x.slug === "halfco")).toMatchObject({ broken: false, admin_login: "half_admin" });
    await platform.deleteTenant(client, half.id, "halfco");
    await expect(platform.resetTenantAdminPassword(client, tdb, t.id, "short")).rejects.toThrow("أحرف");
    expect(await platform.resetTenantAdminPassword(client, tdb, t.id, "new-pass-2026")).toMatchObject({ login: "acme_admin" });
    await runInTenant("t_acme", async () => {
      const [u] = await tdb.select().from(s.users).where(eq(s.users.login, "acme_admin"));
      expect(await verifyPassword("new-pass-2026", u.passwordHash)).toBe(true);
    });

    // بيانات الشركة الجديدة منفصلة: شجرة حسابات خاصة، لا قيود، ومركبة لا تظهر عند الكمال
    const publicVehicles = (await db.select().from(s.vehicles)).length;
    await runInTenant("t_acme", async () => {
      expect((await tdb.select().from(s.accounts)).length).toBeGreaterThan(50);
      expect(await tdb.select().from(s.journalEntries)).toHaveLength(0);
      const [u] = await tdb.select().from(s.users);
      expect(u).toMatchObject({ login: "acme_admin", name: "مدير أكمي" });
      expect((await getCompany(tdb))?.nameAr).toBe("شركة التجربة");
      await createVehicle(tdb, { plate: "ACME 1", chassis: "AC-1" });
      expect(await tdb.select().from(s.vehicles)).toHaveLength(1);
      // نفس اسم الدخول مسموح في شركة أخرى، ومرفوض داخل نفس الشركة ولو اختلفت الحروف الكبيرة
      await tdb.insert(s.users).values({ name: "x", login: "admin", passwordHash: "x" });
      await expect(tdb.insert(s.users).values({ name: "y", login: "ACME_ADMIN", passwordHash: "x" })).rejects.toThrow();
      await tdb.delete(s.users).where(eq(s.users.login, "admin"));
      // معاملة كاملة داخل الشركة
      await tdb.transaction(async (tx) => {
        await tx.update(s.users).set({ locale: "en" }).where(eq(s.users.login, "acme_admin"));
      });
    });
    expect(await db.select().from(s.vehicles)).toHaveLength(publicVehicles);

    // التجربة: فعّالة ثم تتوقف وحدها بانتهاء المدة
    expect((await platform.tenantState(client, "t_acme"))?.daysLeft).toBe(15);
    expect((await platform.tenantState(client, "t_acme"))?.blocked).toBeNull();
    await client`update platform.tenants set trial_ends_at = now() - interval '1 hour' where id = ${t.id}`;
    expect((await platform.tenantState(client, "t_acme"))?.blocked).toContain("انتهت الفترة التجريبية");
    await platform.extendTrial(client, t.id, 15);
    expect((await platform.tenantState(client, "t_acme"))?.daysLeft).toBe(15);
    await platform.setSuspended(client, t.id, true);
    expect((await platform.tenantState(client, "t_acme"))?.blocked).toContain("أوقف");
    await platform.setSuspended(client, t.id, false);
    await platform.activateTenant(client, t.id);
    const state = await platform.tenantState(client, "t_acme");
    expect(state?.tenant.status).toBe("active");
    expect(state?.blocked).toBeNull();
    await runInTenant("t_acme", async () => expect(await tdb.select().from(s.vehicles)).toHaveLength(1));
    await expect(platform.activateTenant(client, (await client`select id from platform.tenants where schema_name = 'public'`)[0].id)).rejects.toThrow("شركة البداية");

    // البدء من جديد: تُمسح البيانات ويبقى المستخدم بدوره وبيانات المنشأة
    await expect(platform.resetTenant(client, tdb, "t_acme", "wrong")).rejects.toThrow("للتأكيد");
    await platform.resetTenant(client, tdb, "t_acme", "acme");
    await runInTenant("t_acme", async () => {
      expect(await tdb.select().from(s.vehicles)).toHaveLength(0);
      expect((await tdb.select().from(s.accounts)).length).toBeGreaterThan(50);
      const users = await tdb.select({ login: s.users.login, key: s.roles.key }).from(s.users).innerJoin(s.userRoles, eq(s.userRoles.userId, s.users.id)).innerJoin(s.roles, eq(s.roles.id, s.userRoles.roleId));
      expect(users).toEqual([{ login: "acme_admin", key: "admin" }]);
      expect((await getCompany(tdb))?.nameAr).toBe("شركة التجربة");
    });
    expect(await platform.schemaForCompany(client, "acme")).toBe("t_acme");
    expect((await platform.listTenants(client)).map((x) => x.slug)).toEqual(["home", "acme"]);

    // الحذف النهائي
    await expect(platform.deleteTenant(client, t.id, "nope")).rejects.toThrow("للتأكيد");
    await platform.deleteTenant(client, t.id, "acme");
    expect(await client`select 1 from pg_namespace where nspname = 't_acme'`).toHaveLength(0);
    expect(await platform.schemaForCompany(client, "acme")).toBeNull();
    expect(await client`select 1 from platform.logins where schema_name = 't_acme'`).toHaveLength(0);
  }, 20_000);

  it("يعدّل السائق ويحذفه ويربط حسابه ويدير دخوله", async () => {
    const d = await createDriver(db, { nameAr: "سائق للتعديل" });
    await updateDriver(db, d.id, { nameAr: "سائق معدل", mobile: "0509999999", appLanguage: "ur", commissionClass: "international", custodyLimit: 500, status: "on_leave" });
    const [row] = await db.select({ name: s.employees.nameAr, status: s.drivers.status, lang: s.drivers.appLanguage, acc: s.accounts.nameAr }).from(s.drivers).innerJoin(s.employees, eq(s.employees.id, s.drivers.employeeId)).innerJoin(s.accounts, eq(s.accounts.id, s.drivers.custodyAccountId)).where(eq(s.drivers.id, d.id));
    expect(row).toEqual({ name: "سائق معدل", status: "on_leave", lang: "ur", acc: "عهدة – سائق معدل" });

    const user = await createDriverLogin(db, { driverId: d.id, login: "edit-driver", password: "pass-12345" });
    await resetDriverPassword(db, d.id, "new-pass-123");
    await updateDriver(db, d.id, { nameAr: "سائق معدل", status: "terminated" });
    const [u] = await db.select({ active: s.users.isActive }).from(s.users).where(eq(s.users.id, user.id));
    expect(u.active).toBe(false);
    await removeDriverLogin(db, d.id);
    expect(await driverForUser(db, user.id)).toBeNull();

    // ربط حساب موجود بسائق
    const [other] = await db.insert(s.users).values({ name: "حساب منفصل", login: "loose-driver", passwordHash: "x" }).returning({ id: s.users.id });
    await linkUserToDriver(db, other.id, d.id);
    expect((await driverForUser(db, other.id))?.id).toBe(d.id);

    // سائق بلا حركات يُحذف مع حساباته، ومن له حركة لا يُحذف
    await deleteDriver(db, d.id);
    expect(await db.select().from(s.drivers).where(eq(s.drivers.id, d.id))).toHaveLength(0);
    const busy = await db.select({ id: s.waybills.driverId }).from(s.waybills).where(sql`${s.waybills.driverId} is not null`).limit(1);
    if (busy[0]?.id) await expect(deleteDriver(db, busy[0].id)).rejects.toThrow("له حركات");
  });

  it("يسجل كل إنشاء وتعديل وحذف في سجل التعديلات مع المستخدم", async () => {
    const [admin] = await db.select({ id: s.users.id }).from(s.users).limit(1);
    const v = await db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.user_id', ${String(admin.id)}, true)`);
      const [row] = await tx.insert(s.vehicleTypes).values({ nameAr: "نوع للسجل" }).returning();
      await tx.update(s.vehicleTypes).set({ nameAr: "نوع معدل" }).where(eq(s.vehicleTypes.id, row.id));
      await tx.delete(s.vehicleTypes).where(eq(s.vehicleTypes.id, row.id));
      return row;
    });
    const log = await db.select().from(s.auditLog).where(and(eq(s.auditLog.entity, "vehicle_types"), eq(s.auditLog.entityId, String(v.id)))).orderBy(s.auditLog.id);
    expect(log.map((l) => l.action)).toEqual(["create", "update", "delete"]);
    expect(log.every((l) => l.userId === admin.id)).toBe(true);
    expect(log[1].changes).toEqual({ name_ar: ["نوع للسجل", "نوع معدل"] });
    // كلمة المرور لا تُحفظ في السجل
    await db.update(s.users).set({ passwordHash: "changed" }).where(eq(s.users.id, admin.id));
    const [pw] = await db.select().from(s.auditLog).where(and(eq(s.auditLog.entity, "users"), eq(s.auditLog.action, "update"))).orderBy(desc(s.auditLog.id)).limit(1);
    expect(JSON.stringify(pw.changes)).not.toContain("changed");
  });

  it("يحفظ صور السائق، ولا يكرر العملية المرسلة مرتين بعد انقطاع الشبكة", async () => {
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const id = await saveDataUrl(db, { entity: "waybills", entityId: 999001, kind: "pod", dataUrl: png });
    expect(await saveDataUrl(db, { entity: "waybills", entityId: 999001, kind: "pod", dataUrl: "" })).toBeNull();
    await expect(saveDataUrl(db, { entity: "waybills", entityId: 999001, kind: "pod", dataUrl: `data:image/jpeg;base64,${"A".repeat(2_100_000)}` })).rejects.toThrow("كبيرة");
    const list = await listAttachments(db, "waybills", [999001]);
    expect(list.map((a) => [a.id, a.kind])).toEqual([[id, "pod"]]);
    const file = await getAttachment(db, id!);
    expect(file?.mime).toBe("image/png");
    expect(file?.data.subarray(1, 4).toString()).toBe("PNG");

    let runs = 0;
    const op = "op-test-12345678";
    await onceForOp(db, op, async () => void runs++);
    await onceForOp(db, op, async () => void runs++);
    // فشل العملية لا يسجلها، فتُعاد لاحقاً
    await expect(onceForOp(db, "op-fail-12345678", async () => { throw new Error("x"); })).rejects.toThrow("x");
    await onceForOp(db, "op-fail-12345678", async () => void runs++);
    expect(runs).toBe(2);

    // نماذج المكتب: الإرسال المكرر (حتى متزامناً) ينفذ مرة واحدة ويعيد نتيجة المرة الأولى
    let made = 0;
    const make = () => once(db, "op-office-1234567", async () => ({ id: ++made }));
    const [a, b] = await Promise.allSettled([make(), make()]);
    expect(made).toBe(1);
    expect([a, b].filter((r) => r.status === "fulfilled").map((r) => (r as PromiseFulfilledResult<{ id: number }>).value)).toContainEqual({ id: 1 });
    expect(await make()).toEqual({ id: 1 });
    expect(made).toBe(1);
  });

  it("يصدّر كل البيانات إلى Excel بأسماء عربية ويستبدل المعرّفات بالأسماء، ويحسب خطوات الإعداد", async () => {
    const file = await exportAllData(db, "شركة الاختبار");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(file as unknown as ArrayBuffer);
    const names = wb.worksheets.map((w) => w.name);
    expect(names[0]).toBe("الفهرس");
    expect(names).toContain("شجرة الحسابات");
    expect(names).toContain("سطور القيود");
    const users = wb.getWorksheet("المستخدمون")!;
    const head = (users.getRow(1).values as unknown[]).map(String);
    expect(head).toContain("اسم الدخول");
    expect(head.join()).not.toContain("password");
    const lines = wb.getWorksheet("سطور القيود")!;
    const lh = (lines.getRow(1).values as unknown[]).map(String);
    const accCol = lh.indexOf("الحساب");
    expect(accCol).toBeGreaterThan(0);
    if (lines.rowCount > 1) expect(String(lines.getRow(2).getCell(accCol).value)).toMatch(/^\d+ \S/);

    const steps = await setupSteps(db);
    expect(steps.map((x) => x.key)).toEqual(["company", "template", "banks", "vehicles", "drivers", "customers", "routes", "opening", "users"]);
    expect(steps.find((x) => x.key === "vehicles")!.done).toBe(true);
  });

  it("عهدة موظف المكتب: دافعاً للمصروف ومصروف الشحنة وحساب قبض في السند، وربط الحساب المفتوح يدوياً دون تكرار", async () => {
    const { payFromAccounts } = await import("@/lib/invoices");
    const { payFromAccountFor } = await import("@/lib/banks");
    // فُتح الحساب يدوياً من الشجرة قبل ربطه بالموظف (كما في تشغيل العميل الأول)
    const manual = await addSubAccount(db, acc["1105"], "عهدة - سيف  المكتب");
    const emp = await createEmployee(db, { nameAr: "سيف المكتب", hireDate: `${YEAR}-01-01`, basicSalary: 5000 });
    const [drv] = await db.select().from(s.drivers).limit(1);

    const opts = await payFromAccounts(db);
    expect(opts.some((a) => a.id === manual.id)).toBe(true);
    expect(opts.some((a) => a.id === acc["110101"])).toBe(true);
    if (drv) {
      expect(opts.some((a) => a.id === drv.custodyAccountId)).toBe(false);
      await expect(payFromAccountFor(db, drv.custodyAccountId, "x")).rejects.toThrow("عهدة السائق");
      await expect(createExpense(db, { expenseDate: `${YEAR}-11-03`, payer: "cash", cashAccountId: drv.custodyAccountId, accountId: acc["6105"], description: "x", amount: 10 })).rejects.toThrow("عهدة السائق");
    }
    await expect(payFromAccountFor(db, acc["1103"], "اختر")).rejects.toThrow("اختر");

    // المصروف من عهدة الموظف: مدين المصروف، دائن عهدته
    const e = await createExpense(db, { expenseDate: `${YEAR}-11-03`, payer: "cash", cashAccountId: manual.id, accountId: acc["6105"], description: "رسوم بوابة", amount: 120, approve: true });
    const [row] = await db.select().from(s.expenses).where(eq(s.expenses.id, e.id));
    const lines = await db.select().from(s.journalLines).where(eq(s.journalLines.entryId, row.journalEntryId!));
    expect(Number(lines.find((l) => l.accountId === manual.id)?.credit)).toBe(120);

    // العهدة النقدية الافتتاحية تربط الحساب الموجود باسمه بدل فتح حساب مكرر
    const before = (await db.select().from(s.accounts).where(sql`${s.accounts.code} like '1105%'`)).length;
    await hr.createCustody(db, { kind: "cash", employeeId: emp.id, docDate: `${YEAR}-01-01`, description: "رصيد افتتاحي", amount: 5000, isOpening: true });
    const [linked] = await db.select().from(s.employees).where(eq(s.employees.id, emp.id));
    expect(linked.custodyAccountId).toBe(manual.id);
    expect((await db.select().from(s.accounts).where(sql`${s.accounts.code} like '1105%'`)).length).toBe(before);
    expect((await hr.unlinkedCustodyAccounts(db)).some((a) => a.id === manual.id)).toBe(false);

    // الربط اليدوي: حساب مربوط بغيره مرفوض، والفارغ يفتح حساباً جديداً باسمه
    const other = await createEmployee(db, { nameAr: "حمد الحسابات", hireDate: `${YEAR}-01-01`, basicSalary: 4000 });
    await expect(hr.linkEmployeeCustody(db, other.id, manual.id)).rejects.toThrow("غير مربوط");
    const opened = await hr.linkEmployeeCustody(db, other.id, null);
    const [openedAcc] = await db.select().from(s.accounts).where(eq(s.accounts.id, opened));
    expect(openedAcc).toMatchObject({ nameAr: "عهدة – حمد الحسابات" });
    expect(openedAcc.code.startsWith("1105")).toBe(true);
    if (drv) {
      const [drvEmp] = await db.select().from(s.drivers).where(eq(s.drivers.id, drv.id));
      await expect(hr.linkEmployeeCustody(db, drvEmp.employeeId, null)).rejects.toThrow("السائق");
    }

    // سند القبض يُستلم في عهدة الموظف الذي حصّل النقد من العميل
    const payer = await createParty(db, { nameAr: "عميل يدفع نقداً للموظف", roles: ["customer"] });
    const rc = await createReceipt(db, { kind: "advance", receiptDate: `${YEAR}-11-04`, customerId: payer.id, amount: 700, method: "cash", cashAccountId: manual.id, post: true });
    const [rcRow] = await db.select().from(s.receipts).where(eq(s.receipts.id, rc.id));
    const rcLines = await db.select().from(s.journalLines).where(eq(s.journalLines.entryId, rcRow.journalEntryId!));
    expect(Number(rcLines.find((l) => l.accountId === manual.id)?.debit)).toBe(700);
    if (drv) await expect(createReceipt(db, { kind: "advance", receiptDate: `${YEAR}-11-04`, customerId: payer.id, amount: 1, method: "cash", cashAccountId: drv.custodyAccountId })).rejects.toThrow("عهدة السائق");
  });

  it("الدفعة الخامسة: التحويل بين الحسابات، مخصص الديون، بطاقات الوقود، الشراء، عروض الأسعار", async () => {
    const [admin] = await db.select({ id: s.users.id }).from(s.users).limit(1);
    await openYear(db, YEAR + 1);
    await openYear(db, YEAR + 2);
    const bal = async (code: string) => {
      const [r] = await db.execute(sql`select coalesce(sum(l.debit_base - l.credit_base), 0)::float8 as v from journal_lines l join journal_entries e on e.id = l.entry_id where e.status = 'posted' and l.account_id = ${acc[code]}`);
      return Number((r as { v: number }).v);
    };
    // تحويل بالريال مع رسوم
    const bank = await createCashAccount(db, { kind: "bank", nameAr: "بنك التحويل", bankName: "الأهلي", openingBalance: 50000, openingDate: `${YEAR + 1}-01-01` });
    const box = (await db.select().from(s.accounts).where(eq(s.accounts.code, "110101")))[0];
    const before = await bal(box.code);
    const t1 = await createTransfer(db, { date: `${YEAR + 1}-05-01`, fromAccountId: bank.id, toAccountId: box.id, amount: 1000, fee: 10, userId: admin.id });
    expect(await bal(box.code)).toBeCloseTo(before + 1000);
    const lines = await db.select().from(s.journalLines).where(eq(s.journalLines.entryId, t1.journalEntryId));
    expect(lines.find((l) => l.accountId === acc["6108"])?.debit).toBe("10.000");
    // من ريال إلى صندوق بالدينار: السعر الضمني من المبلغين
    const kwd = (await db.select().from(s.accounts).where(eq(s.accounts.currencyCode, "KWD")))[0];
    if (kwd) {
      const t2 = await createTransfer(db, { date: `${YEAR + 1}-05-02`, fromAccountId: bank.id, toAccountId: kwd.id, amount: 1225, receivedAmount: 100 });
      const l2 = await db.select().from(s.journalLines).where(eq(s.journalLines.entryId, t2.journalEntryId));
      expect(l2.find((l) => l.accountId === kwd.id)).toMatchObject({ debit: "100.000", exchangeRate: "12.250000", debitBase: "1225.000" });
      await expect(createTransfer(db, { date: `${YEAR + 1}-05-02`, fromAccountId: bank.id, toAccountId: kwd.id, amount: 100 })).rejects.toThrow("المبلغ المستلم");
    }
    await deleteTransfer(db, t1.id);
    expect(await bal(box.code)).toBeCloseTo(before);
    await expect(createTransfer(db, { date: `${YEAR + 1}-05-01`, fromAccountId: bank.id, toAccountId: acc["5101"], amount: 5 })).rejects.toThrow("بنكاً أو صندوقاً");

    // مخصص الخسائر الائتمانية: يطابق المطلوب، ولا يتكرر في نفس التاريخ
    const asOf = `${YEAR + 2}-12-31`;
    const { required, customers, total: eclBase } = eclCompute(await eclAging(db, asOf), DEFAULT_ECL_RATES);
    // الوعاء = مجموع أرصدة العملاء المدينة في الدفتر (1103) بعد الإشعارات والتحصيل غير المطبق
    const [ar] = (await db.execute(sql`
      select coalesce(sum(greatest(b, 0)), 0)::float8 as v from (
        select sum(l.debit_base - l.credit_base) as b from journal_lines l join journal_entries e on e.id = l.entry_id join accounts a on a.id = l.account_id
        where a.code like '1103%' and e.status = 'posted' and e.entry_date <= ${asOf} and l.party_id is not null group by l.party_id) x`)) as unknown as { v: number }[];
    expect(eclBase).toBeCloseTo(Number(ar.v), 2);
    if (required > 0) {
      expect(customers.length).toBeGreaterThan(0);
      const e = await postEcl(db, asOf, DEFAULT_ECL_RATES, admin.id);
      expect(await provisionBalance(db, asOf)).toBeCloseTo(required);
      await expect(postEcl(db, asOf, DEFAULT_ECL_RATES)).rejects.toThrow();
      await deleteEcl(db, e.id);
      expect(await provisionBalance(db, asOf)).toBeCloseTo(0);
    }

    // كشف بطاقات الوقود: سطر غير مسجل يُقيد ديزلاً على المركبة من رصيد البطاقات
    const st = await createStatement(db, { periodFrom: `${YEAR + 1}-06-01`, periodTo: `${YEAR + 1}-06-30`, closingBalance: 0, lines: [{ date: `${YEAR + 1}-06-05`, plate: "أب ج1234", amount: 115, liters: 50, station: "الدريس" }], userId: admin.id });
    let d = await statementDetail(db, st.id);
    expect(d.lines[0].vehicle).toBe("أ ب ج 1234");
    expect(d.summary.unresolved).toBe(1);
    await expect(setStatementStatus(db, st.id, "reconciled")).rejects.toThrow("غير مطابق");
    const fe = await postLineAsExpense(db, d.lines[0].l.id, admin.id);
    const fl = await db.select().from(s.journalLines).where(eq(s.journalLines.entryId, fe.id));
    expect(fl.find((l) => l.accountId === acc["5101"])).toMatchObject({ debit: "100.000", costCenterId: vehicleCc });
    expect(fl.find((l) => l.accountId === acc["1106"])?.credit).toBe("115.000");
    d = await statementDetail(db, st.id);
    expect(d.summary.unresolved).toBe(0);
    await setStatementStatus(db, st.id, "reconciled");
    await expect(addStatementLines(db, st.id, [{ date: `${YEAR + 1}-06-06`, amount: 50 }])).rejects.toThrow("مقفل");
    // كشف فارغ ثم سطور من شيته: خارج الفترة يُرفض، والسطر غير المقيد يُحذف للتصحيح
    const st2 = await createStatement(db, { periodFrom: `${YEAR + 1}-07-01`, periodTo: `${YEAR + 1}-07-31`, lines: [], userId: admin.id });
    await expect(addStatementLines(db, st2.id, [{ date: `${YEAR + 1}-09-01`, amount: 80 }])).rejects.toThrow("خارج فترة");
    await addStatementLines(db, st2.id, [{ date: `${YEAR + 1}-07-03`, plate: "أب ج1234", amount: 80 }]);
    await addStatementLines(db, st2.id, [{ date: `${YEAR + 1}-07-04`, plate: "أب ج1234", amount: 90 }]);
    d = await statementDetail(db, st2.id);
    expect(d.lines.map((x) => x.l.lineNo)).toEqual([1, 2]);
    await deleteStatementLine(db, d.lines[0].l.id);
    expect((await statementDetail(db, st2.id)).lines).toHaveLength(1);

    // طلب شراء ← أمر شراء ← فاتورة مورد مسودة
    const supplier = await createParty(db, { nameAr: "مورد قطع غيار الشراء", roles: ["supplier"] });
    const [veh] = await db.select().from(s.vehicles).where(eq(s.vehicles.costCenterId, vehicleCc));
    const pr = await createPurchaseRequest(db, { date: `${YEAR + 1}-07-01`, vehicleId: veh.id, notes: "إطارات", lines: [{ description: "إطار 315/80", quantity: 4, estimatedPrice: 900 }], userId: admin.id });
    await expect(createPurchaseOrder(db, { date: `${YEAR + 1}-07-02`, supplierId: supplier.id, requestId: pr.id, lines: [] })).rejects.toThrow();
    await decideRequest(db, pr.id, "approve", { userId: admin.id });
    const oLines = (await requestToOrderLines(db, pr.id)).map((l) => ({ ...l, accountId: acc["5108"] }));
    const po = await createPurchaseOrder(db, { date: `${YEAR + 1}-07-02`, supplierId: supplier.id, requestId: pr.id, lines: oLines, userId: admin.id });
    expect((await db.select().from(s.purchaseRequests).where(eq(s.purchaseRequests.id, pr.id)))[0].status).toBe("ordered");
    await expect(orderToInvoice(db, po.id, { supplierInvoiceNo: "S-1", invoiceDate: `${YEAR + 1}-07-05` })).rejects.toThrow("اعتمد");
    await setOrderStatus(db, po.id, "approved", admin.id);
    const pinv = await orderToInvoice(db, po.id, { supplierInvoiceNo: "S-1", invoiceDate: `${YEAR + 1}-07-05`, userId: admin.id });
    expect(Number(pinv.total)).toBeCloseTo(4 * 900 * 1.15);
    expect((await db.select().from(s.purchaseOrders).where(eq(s.purchaseOrders.id, po.id)))[0].status).toBe("invoiced");
    // حذف فاتورة المسودة يعيد الأمر معتمداً، ثم تُدخل فاتورته من نافذة الفاتورة بالربط
    await deletePurchaseInvoice(db, pinv.id, { reason: "اختبار", userId: admin.id });
    expect((await db.select().from(s.purchaseOrders).where(eq(s.purchaseOrders.id, po.id)))[0]).toMatchObject({ status: "approved", purchaseInvoiceId: null });
    const other = await createParty(db, { nameAr: "مورد آخر", roles: ["supplier"] });
    await db.transaction(async (tx) => {
      const wrong = await createPurchaseInvoice(tx, { supplierId: other.id, supplierInvoiceNo: "S-X", invoiceDate: `${YEAR + 1}-07-06`, lines: [{ accountId: acc["5108"], vehicleId: veh.id, description: "إطار", amount: 100, vatRate: 15 }], userId: admin.id });
      await expect(linkOrderInvoice(tx, po.id, wrong)).rejects.toThrow("يختلف");
      tx.rollback();
    }).catch(() => undefined);
    const linked = await db.transaction(async (tx) => {
      const row = await createPurchaseInvoice(tx, { supplierId: supplier.id, supplierInvoiceNo: "S-2", invoiceDate: `${YEAR + 1}-07-06`, lines: [{ accountId: acc["5108"], vehicleId: veh.id, description: "إطار 315/80", amount: 3600, vatRate: 15 }], userId: admin.id });
      await linkOrderInvoice(tx, po.id, row);
      return row;
    });
    expect((await db.select().from(s.purchaseOrders).where(eq(s.purchaseOrders.id, po.id)))[0]).toMatchObject({ status: "invoiced", purchaseInvoiceId: linked.id });
    await expect(db.transaction((tx) => linkOrderInvoice(tx, po.id, linked))).rejects.toThrow("من قبل");
    // تعديل المسودة من النافذة: الرقم والربط بالأمر يبقيان، والمورد لا يتغير عن مورد الأمر
    await expect(updatePurchaseInvoiceDraft(db, linked.id, { supplierId: other.id, supplierInvoiceNo: "S-2", invoiceDate: `${YEAR + 1}-07-06`, lines: [{ accountId: acc["5108"], vehicleId: veh.id, description: "إطار", amount: 100, vatRate: 15 }] })).rejects.toThrow("مورد الأمر");
    const edited = await updatePurchaseInvoiceDraft(db, linked.id, { supplierId: supplier.id, supplierInvoiceNo: "S-2B", invoiceDate: `${YEAR + 1}-07-07`, lines: [{ accountId: acc["5108"], vehicleId: veh.id, description: "إطار 315/80", amount: 3000, vatRate: 15 }], userId: admin.id });
    const [ei] = await db.select().from(s.purchaseInvoices).where(eq(s.purchaseInvoices.id, linked.id));
    expect([ei.number, ei.supplierInvoiceNo, Number(ei.total)]).toEqual([linked.number, "S-2B", 3450]);
    expect(edited.id).toBe(linked.id);
    expect((await db.select().from(s.purchaseOrders).where(eq(s.purchaseOrders.id, po.id)))[0].purchaseInvoiceId).toBe(linked.id);

    // عرض سعر ← فاتورة مبيعات مسودة بنفس السطور
    const customer = await createParty(db, { nameAr: "عميل عرض السعر", roles: ["customer"] });
    const q = await createQuotation(db, { date: `${YEAR + 1}-08-01`, validUntil: `${YEAR + 1}-08-15`, customerId: customer.id, lines: [{ description: "نقل حاوية الدمام ← الرياض", quantity: 3, unitPrice: 1500, vatRate: 15 }, { description: "نقل للكويت", quantity: 1, unitPrice: 6000, vatRate: 0 }], userId: admin.id });
    expect(Number(q.total)).toBeCloseTo(4500 * 1.15 + 6000);
    const sinv = await quotationToInvoice(db, q.id, { invoiceDate: `${YEAR + 1}-08-03`, userId: admin.id });
    const [si] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, sinv.id));
    expect(Number(si.total)).toBeCloseTo(Number(q.total));
    expect(si.status).toBe("draft");
    await expect(quotationToInvoice(db, q.id, { invoiceDate: `${YEAR + 1}-08-03` })).rejects.toThrow("مسبقاً");
  });

  it("عروض الأسعار: نوع الشحن يحدد الضريبة، والورقة تعدل البنود، والنسخ والإلغاء والبحث والاستيراد", async () => {
    const [admin] = await db.select().from(s.users).limit(1);
    const customer = await createParty(db, { nameAr: "عميل الشحن الدولي", roles: ["customer"] });
    const d = `${YEAR + 1}-10-01`;
    // دولي بلا ضريبة محددة = صفر، داخلي = 15%
    const intl = await createQuotation(db, { date: d, validUntil: `${YEAR + 1}-10-11`, customerId: customer.id, shippingType: "international", reference: "PO-778", lines: [{ description: "نقل الدمام ← الكويت", quantity: 2, unitPrice: 4000, vatRate: null }], userId: admin.id });
    expect([Number(intl.vatTotal), Number(intl.total)]).toEqual([0, 8000]);
    const dom = await createQuotation(db, { date: d, validUntil: `${YEAR + 1}-10-11`, customerId: customer.id, shippingType: "domestic", lines: [{ description: "نقل الرياض ← جدة", quantity: 1, unitPrice: 1000, vatRate: null }], userId: admin.id });
    expect(Number(dom.total)).toBeCloseTo(1150);

    // الورقة: تغيير نوع الشحن ينقل البنود على الضريبة الافتراضية، وتعديل الكمية يعيد الحساب
    const [l] = await quotationLinesFor(db, [intl.id]);
    await updateQuotationFromSheet(db, intl.id, { header: { shippingType: "domestic" }, lines: { [l.id]: { quantity: 3 } } });
    let [row] = await db.select().from(s.quotations).where(eq(s.quotations.id, intl.id));
    expect([row.shippingType, Number(row.subtotal), Number(row.vatTotal)]).toEqual(["domestic", 12000, 1800]);
    await updateQuotationFromSheet(db, intl.id, { header: { shippingType: "international" }, lines: {} });
    [row] = await db.select().from(s.quotations).where(eq(s.quotations.id, intl.id));
    expect(Number(row.vatTotal)).toBe(0);

    // البحث في المرجع ووصف البند والمبلغ، والفلتر بالحالة
    const f = (q: string, extra: Record<string, string> = {}) => listQuotations(db, parseQuoteFilter({ q, period: "all", ...extra }, d));
    expect((await f("PO-778")).map((x) => x.q.id)).toEqual([intl.id]);
    expect((await f("جدة")).map((x) => x.q.id)).toEqual([dom.id]);
    expect((await f("1150")).map((x) => x.q.id)).toContain(dom.id);

    // الصفحات: عمود العدد والمجموع يشملان كل الصفحات، والإزاحة تأتي بالصفحة التالية
    const all = await listQuotations(db, parseQuoteFilter({ period: "all" }, d));
    const [first] = await listQuotations(db, parseQuoteFilter({ period: "all" }, d), 1, 0);
    const [second] = await listQuotations(db, parseQuoteFilter({ period: "all" }, d), 1, 1);
    expect(first.n).toBe(all.length);
    expect(first.sumAll).toBeCloseTo(all.reduce((t, x) => t + Number(x.q.total), 0), 2);
    expect(second.q.id).toBe(all[1].q.id);

    // النسخ يحتفظ بمدة الصلاحية ويبدأ مسودة
    const copy = await duplicateQuotation(db, intl.id, { date: `${YEAR + 1}-11-01`, userId: admin.id });
    expect(copy).toMatchObject({ status: "draft", quoteDate: `${YEAR + 1}-11-01`, validUntil: `${YEAR + 1}-11-11`, shippingType: "international" });

    // الملغى لا يُعدل ولا يُحول لفاتورة؛ الإعادة لمسودة تسمح بذلك
    await setQuotationStatus(db, dom.id, "cancelled");
    expect((await f("", { status: "cancelled" })).map((x) => x.q.id)).toEqual([dom.id]);
    await expect(updateQuotationFromSheet(db, dom.id, { header: { notes: "x" }, lines: {} })).rejects.toThrow();
    await expect(quotationToInvoice(db, dom.id, { invoiceDate: d })).rejects.toThrow();
    await setQuotationStatus(db, dom.id, "draft");
    const inv = await quotationToInvoice(db, dom.id, { invoiceDate: d, userId: admin.id });
    await expect(deleteQuotation(db, dom.id)).rejects.toThrow();
    await expect(setQuotationStatus(db, dom.id, "draft")).rejects.toThrow();
    const [si] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, inv.id));
    expect(Number(si.vatTotal)).toBeCloseTo(150);
    await deleteQuotation(db, copy.id);

    // الاستيراد: بنود العرض الواحد تُجمع برقم العرض، ولا يُستورد الرقم مرتين
    const rows = ([
      { customer: "عميل الشحن الدولي", reference: "IMP-Q1", date: d, shippingType: "دولي", description: "نقل للكويت", quantity: "1", unitPrice: "5000" },
      { customer: "عميل الشحن الدولي", reference: "IMP-Q2", date: d, shippingType: "داخلي", description: "نقل داخلي", quantity: "2", unitPrice: "500" },
      { customer: "عميل الشحن الدولي", reference: "IMP-Q2", date: d, shippingType: "داخلي", description: "تحميل", quantity: "1", unitPrice: "100", taxCode: "صفر" },
      { customer: "عميل غير موجود", reference: "IMP-Q3", date: d, description: "x", quantity: "1", unitPrice: "1" },
    ] as Record<string, string>[]).map((values, i) => ({ row: i + 5, values }));
    let report = await runImport(db, IMPORT_SPECS.quotations, rows, { dryRun: false, userId: admin.id });
    expect(report).toMatchObject({ total: 3, ok: 2 });
    const [q2] = await db.select().from(s.quotations).where(eq(s.quotations.reference, "IMP-Q2"));
    expect([q2.shippingType, Number(q2.subtotal), Number(q2.vatTotal), q2.validUntil]).toEqual(["domestic", 1100, 150, `${YEAR + 1}-10-16`]);
    report = await runImport(db, IMPORT_SPECS.quotations, rows.slice(0, 1), { dryRun: true });
    expect(report.issues[0].message).toContain("مستورد مسبقاً");
  });

  it("الفوترة الإلكترونية: الاعتماد يسلسل العداد والبصمة، والرفض يتقدم بالسلسلة، وخطأ الخادم والانقطاع لا يغيّرانها", async () => {
    const [admin] = await db.select().from(s.users).limit(1);
    await db.update(s.companyProfile).set({ vatNumber: "310123456700003", crNumber: "2050197412", street: "طريق الملك فهد", buildingNo: "6701", district: "الفيصلية", city: "الدمام", postalCode: "32263" });
    const customer = await createParty(db, { nameAr: "عميل الفوترة الإلكترونية", vatNumber: "300000000000103", roles: ["customer"] });
    const q = await createQuotation(db, { date: `${YEAR + 1}-09-01`, validUntil: `${YEAR + 1}-09-15`, customerId: customer.id, lines: [{ description: "نقل الدمام ← الرياض", quantity: 2, unitPrice: 500, vatRate: 15 }, { description: "نقل للكويت", quantity: 1, unitPrice: 3000, vatRate: 0 }], userId: admin.id });
    const inv = await quotationToInvoice(db, q.id, { invoiceDate: `${YEAR + 1}-09-01`, userId: admin.id });
    await issueInvoice(db, inv.id);

    await expect(submitDocument(db, { invoiceId: inv.id })).rejects.toThrow("أكمل بيانات العميل");
    await db.update(s.parties).set({ street: "الصناعية", buildingNo: "1234", district: "السلي", city: "الرياض", postalCode: "12211" }).where(eq(s.parties.id, customer.id));
    await expect(submitDocument(db, { invoiceId: inv.id })).rejects.toThrow("غير مربوط");

    const key = newKeyPair();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zatca-"));
    fs.writeFileSync(path.join(dir, "k.pem"), key);
    execFileSync("openssl", ["req", "-new", "-x509", "-key", "k.pem", "-out", "c.pem", "-days", "1", "-subj", "/CN=TEST"], { cwd: dir });
    await db.insert(s.zatcaSettings).values({ id: 1, environment: "simulation", privateKey: key, certificate: fs.readFileSync(path.join(dir, "c.pem"), "utf8"), token: "t", secret: "s" });

    const reply = (status: number, body: object) => vi.fn(async (_url: string, init: RequestInit) => new Response(JSON.stringify(typeof body === "function" ? (body as (b: unknown) => object)(JSON.parse(String(init.body))) : body), { status }));
    const settings = async () => (await db.select().from(s.zatcaSettings))[0];

    vi.stubGlobal("fetch", reply(200, ((b: { invoice: string }) => ({ clearanceStatus: "CLEARED", clearedInvoice: b.invoice, validationResults: { status: "PASS" } })) as unknown as object));
    const first = await submitDocument(db, { invoiceId: inv.id }, admin.id);
    expect(first).toMatchObject({ status: "cleared", icv: 1 });
    expect(first.xml).toContain("<cbc:UUID>");
    expect((await settings()).lastHash).toBe(first.invoiceHash);
    expect((await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, inv.id)))[0].zatcaStatus).toBe("accepted");
    expect(await clearedQr(db, inv.id)).toBeTruthy();
    await expect(submitDocument(db, { invoiceId: inv.id })).rejects.toThrow("مسبقاً");
    await expect(revertInvoice(db, inv.id)).rejects.toThrow();

    const note = await createNote(db, { kind: "sales_credit", noteDate: `${YEAR + 1}-09-02`, partyId: customer.id, invoiceId: inv.id, reason: "خصم تجاري", lines: [{ description: "خصم", accountId: acc["4101"], amount: 100, vatRate: 15 }], post: true });
    vi.stubGlobal("fetch", reply(400, { clearanceStatus: "NOT_CLEARED", validationResults: { status: "ERROR", errorMessages: [{ code: "BR-KSA-01", message: "خطأ تجريبي" }] } }));
    const rejected = await submitDocument(db, { noteId: note.id });
    expect(rejected).toMatchObject({ status: "rejected", icv: 2, previousHash: first.invoiceHash });
    expect(rejected.xml).toContain("<cbc:InvoiceTypeCode name=\"0100000\">381</cbc:InvoiceTypeCode>");
    expect(rejected.errors).toEqual(["BR-KSA-01: خطأ تجريبي"]);

    vi.stubGlobal("fetch", reply(500, {}));
    expect((await submitDocument(db, { noteId: note.id })).status).toBe("error");
    expect((await settings()).lastIcv).toBe(2);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    await expect(submitDocument(db, { noteId: note.id })).rejects.toThrow("تعذر الاتصال");
    expect((await settings()).lastIcv).toBe(2);

    vi.stubGlobal("fetch", reply(200, { clearanceStatus: "CLEARED", validationResults: { status: "WARNING", warningMessages: [{ code: "W1", message: "تنبيه" }] } }));
    const ok = await submitDocument(db, { noteId: note.id });
    expect(ok).toMatchObject({ status: "cleared_warnings", icv: 3, previousHash: rejected.invoiceHash, warnings: ["W1: تنبيه"] });
    await expect(revertNote(db, note.id)).rejects.toThrow("اعتمدته");
    vi.unstubAllGlobals();
  });

  describe("تسعير الشحنة وأنواع الضرائب ومصاريف العميل (1114)", () => {
    const D = `${YEAR + 1}-10-05`;
    let customerId: number;
    let localRoute: number;
    let intlRoute: number;
    let vehicle: { id: number; costCenterId: number };
    let driverId: number;
    const entryLines = async (entryId: number) => {
      const rows = await db.select({ l: s.journalLines, code: s.accounts.code }).from(s.journalLines).innerJoin(s.accounts, eq(s.accounts.id, s.journalLines.accountId)).where(eq(s.journalLines.entryId, entryId));
      return rows.map(({ l, code }) => ({ code, debit: Number(l.debitBase), credit: Number(l.creditBase), cc: l.costCenterId, tax: l.taxCodeId }));
    };
    const tax = async (code: string) => (await db.select().from(s.taxCodes).where(eq(s.taxCodes.code, code)))[0];

    beforeAll(async () => {
      const [sa] = await db.select().from(s.locations).where(eq(s.locations.countryCode, "SA"));
      const [kw] = await db.select().from(s.locations).where(eq(s.locations.countryCode, "KW"));
      const tabuk = await createLocation(db, { parentId: sa.id, nameAr: "تبوك" });
      const hail = await createLocation(db, { parentId: sa.id, nameAr: "حائل" });
      const jahra = await createLocation(db, { parentId: kw.id, nameAr: "الجهراء" });
      localRoute = (await createRoute(db, { fromLocationId: tabuk.id, toLocationId: hail.id, distanceKm: 300, driverCommission: 100 })).id;
      intlRoute = (await createRoute(db, { fromLocationId: hail.id, toLocationId: jahra.id, distanceKm: 600, driverCommission: 300 })).id;
      customerId = (await createParty(db, { nameAr: "شركة الكثبان", roles: ["customer"] })).id;
      vehicle = await createVehicle(db, { plate: "ك ث ب 4411", chassis: "CH-4411" });
      const d = await createDriver(db, { nameAr: "سائق الكثبان" });
      driverId = d.id;
      await assignVehicle(db, { vehicleId: vehicle.id, driverId: d.id, fromDate: `${YEAR + 1}-10-01` });
    });

    it("أسماء الضرائب كما في وافق، والدولية «نسبة صفر» تلقائياً، والمطابقة بالاسم مع (15.00%)", async () => {
      expect((await tax("VAT15-OUT")).nameAr).toBe("ضريبة القيمة المضافة على الإيرادات");
      expect((await tax("ZERO")).nameAr).toBe("توريدات داخل المملكة خاضعة للضريبة بنسبة صفر");
      expect((await tax("ZERO")).exemptionCode).toBe("VATEX-SA-34-1");
      expect((await tax("REVERSE")).nameAr).toBe("إحتساب عكسي");
      const all = await db.select().from(s.taxCodes);
      expect(all).toHaveLength(10);
      expect(matchTaxCode(all, "ضريبة القيمة المضافة على الإيرادات (15.00%)")?.code).toBe("VAT15-OUT");
      expect(matchTaxCode(all, "احتساب عكسي")?.code).toBe("REVERSE");
      expect(matchTaxCode(all, "مشتريات معفاه من الضريبه (0.00%)")?.code).toBe("PUR-EXEMPT");
      const custom = await addTaxCode(db, { name: "نقل عبور", behavior: "zero" });
      expect([Number(custom.rate), custom.category, custom.side]).toEqual([0, "Z", "sales"]);
      await expect(addTaxCode(db, { name: "صادرات", behavior: "export" })).rejects.toThrow("موجود");
      await expect(setTaxCodeActive(db, (await tax("ZERO")).id, false)).rejects.toThrow("الأساسية");
      await setTaxCodeActive(db, custom.id, false);

      const intl = await createWaybill(db, { waybillDate: D, customerId, routeId: intlRoute, shipper: "أ", consignee: "ب", vehicleId: vehicle.id, amount: 5000 });
      const local = await createWaybill(db, { waybillDate: D, customerId, routeId: localRoute, shipper: "أ", consignee: "ب", vehicleId: vehicle.id, amount: 1000 });
      expect(intl.taxCodeId).toBe((await tax("ZERO")).id);
      expect(local.taxCodeId).toBe((await tax("VAT15-OUT")).id);
      // اختيار نوع آخر يدوياً، ويبقى عند التعديل ما دام المسار نفسه
      const exp = await createWaybill(db, { waybillDate: D, customerId, routeId: intlRoute, shipper: "أ", consignee: "ب", vehicleId: vehicle.id, amount: 100, taxCodeId: (await tax("EXPORT")).id });
      expect(exp.taxCodeId).toBe((await tax("EXPORT")).id);
      await expect(createWaybill(db, { waybillDate: D, customerId, routeId: intlRoute, shipper: "أ", consignee: "ب", vehicleId: vehicle.id, amount: 100, taxCodeId: (await tax("VAT15-IN")).id })).rejects.toThrow("ليس من ضرائب المبيعات");
      await deleteWaybill(db, exp.id, { reason: "تجربة" });
      await deleteWaybill(db, local.id, { reason: "تجربة" });
      await deleteWaybill(db, intl.id, { reason: "تجربة" });
    });

    it("مكونات السعر: الإجمالي = الأساسي + المكونات − الخصم، وتظهر تفاصيل تحت سطر الفاتورة، ومصاريف العميل على 1114", async () => {
      const [weight] = await customListOptions(db, "price_component").then((o) => o.filter((x) => x.value === "extra_weight"));
      expect(weight.label).toBe("وزن زائد (طن)");
      const w = await createWaybill(db, {
        waybillDate: D,
        customerId,
        routeId: intlRoute,
        shipper: "مصنع حائل",
        consignee: "مستودع الجهراء",
        vehicleId: vehicle.id,
        amount: 3000,
        priceComponents: [
          { kind: "extra_weight", quantity: 2, unitPrice: 200 },
          { kind: "discount", unitPrice: 50 },
        ],
      });
      expect([Number(w.amount), Number(w.baseAmount)]).toEqual([3350, 3000]);
      await expect(createWaybill(db, { waybillDate: D, customerId, routeId: intlRoute, shipper: "أ", consignee: "ب", vehicleId: vehicle.id, amount: 10, priceComponents: [{ kind: "discount", unitPrice: 50 }] })).rejects.toThrow("الخصم أكبر");
      // التعديل من الجدول يرسل الإجمالي دون المكونات: تبقى المكونات ويُعاد حساب الأساسي
      await updateWaybill(db, w.id, { amount: 3450 });
      let [row] = await db.select().from(s.waybills).where(eq(s.waybills.id, w.id));
      expect([Number(row.amount), Number(row.baseAmount)]).toEqual([3450, 3100]);

      // مصروف على العميل قبل الاعتماد (من العهدة) يُقيد مع الاعتماد على 1114 دون مركز تكلفة
      const [waiting] = await db.select().from(s.chargeTypes).where(eq(s.chargeTypes.nameAr, "انتظار"));
      await addWaybillCharge(db, w.id, { chargeTypeId: waiting.id, amount: 300, billTo: "customer", payer: "driver_custody" });
      const { entry } = await approveWaybill(db, w.id, { canOverride: true, overrideReason: "تجربة" });
      const jl = await entryLines(entry!.id);
      expect(jl.find((l) => l.code === "1114")).toMatchObject({ debit: 300, cc: null });

      const inv = await createInvoice(db, { customerId, invoiceDate: D });
      const lines = async () => db.select().from(s.salesInvoiceLines).where(eq(s.salesInvoiceLines.invoiceId, inv.id)).orderBy(s.salesInvoiceLines.lineNo);
      let ls = await lines();
      const wl = ls.find((l) => l.kind === "waybill")!;
      expect(Number(wl.amount)).toBe(3450);
      expect(wl.details).toContain("أساسي 3,100");
      expect(wl.details).toContain("وزن زائد (طن) 2 × 200 = 400");
      expect(wl.taxCodeId).toBe((await tax("ZERO")).id);
      expect(wl.costCenterId).toBe(vehicle.costCenterId);
      const el = ls.find((l) => l.kind === "expense")!;
      expect([Number(el.amount), Number(el.costAmount), el.accountId, el.costCenterId]).toEqual([300, 300, acc["1114"], null]);

      // بعد الاعتماد: مصروف من الصندوق برسوم باسم العميل → قيد مستقل، ويدخل المسودة «غير خاضع للضريبة»
      const [customs] = await db.select().from(s.chargeTypes).where(eq(s.chargeTypes.nameAr, "رسوم جمركية باسم العميل"));
      expect(customs.onBehalf).toBe(true);
      const added = await addWaybillCharge(db, w.id, { chargeTypeId: customs.id, amount: 120, billTo: "customer", payer: "cash", cashAccountId: acc["110101"] });
      expect(added.invoice).toBeTruthy();
      const [we] = await db.select().from(s.waybillExpenses).where(eq(s.waybillExpenses.id, added.row.id));
      const standalone = await entryLines(we.journalEntryId!);
      expect(standalone.find((l) => l.code === "1114")?.debit).toBe(120);
      expect(standalone.find((l) => l.code === "110101")?.credit).toBe(120);
      ls = await lines();
      const oos = ls.find((l) => l.waybillExpenseId === added.row.id)!;
      expect([oos.taxCodeId, Number(oos.vatAmount)]).toEqual([(await tax("OOS")).id, 0]);

      // تعديل السعر والوصف في المسودة: سعر الشحنة يتبعه، والمصروف لا يقل عن تكلفته، والزيادة إيراد 4104
      const head = { customerId, invoiceDate: D, dueDate: D, currencyCode: "SAR", lines: [] };
      await expect(updateDirectInvoice(db, inv.id, { ...head, fixedEdits: [{ lineId: el.id, amount: 250, description: el.description }] })).rejects.toThrow();
      await updateDirectInvoice(db, inv.id, {
        ...head,
        fixedEdits: [
          { lineId: wl.id, amount: 3500, description: "نقل حائل ← الجهراء" },
          { lineId: el.id, amount: 350, description: el.description },
        ],
      });
      [row] = await db.select().from(s.waybills).where(eq(s.waybills.id, w.id));
      expect([Number(row.amount), Number(row.baseAmount)]).toEqual([3500, 3150]);

      const issued = await issueInvoice(db, inv.id);
      const il = await entryLines(issued.id);
      const sum = (code: string, k: "debit" | "credit") => il.filter((l) => l.code === code).reduce((a, l) => a + l[k], 0);
      expect(sum("1114", "credit")).toBe(420);
      expect(sum("4104", "credit")).toBe(50);
      expect(sum("4102", "credit")).toBe(3500);
      expect(sum("2109", "credit")).toBe(0);
      expect(sum("1103", "debit")).toBe(3970);
      // ما دُفع على العميل أُغلق بالفوترة، فلا شيء في المتابعة لهذا العميل
      expect((await unbilledCharges(db)).filter((r) => r.waybillId === w.id)).toHaveLength(0);
      // بعد الإصدار يُرفض المصروف (الطريق إشعار مدين)
      await expect(addWaybillCharge(db, w.id, { chargeTypeId: waiting.id, amount: 10, billTo: "customer" })).rejects.toThrow("إشعار مدين");

      const v = await vatReturn(db, D, D);
      expect(v.sales.find((b) => b.behavior === "zero")?.amount).toBe(3850);
      expect(v.sales.find((b) => b.behavior === "out_of_scope")?.amount).toBe(120);
    });

    it("مصروف السائق المحمّل على العميل: يُقيد على 1114 ويظهر في مصاريف الشحنة، ويخرج عند الإرجاع", async () => {
      const w = await createWaybill(db, { waybillDate: D, customerId, routeId: localRoute, shipper: "أ", consignee: "ب", vehicleId: vehicle.id, amount: 900 });
      const [tolls] = await db.select().from(s.accounts).where(eq(s.accounts.code, "5104"));
      await expect(createExpense(db, { expenseDate: D, payer: "driver_custody", driverId, accountId: tolls.id, description: "رسوم", amount: 80, billToCustomer: true })).rejects.toThrow("الشحنة");
      const e = await createExpense(db, { expenseDate: D, payer: "driver_custody", waybillId: w.id, accountId: tolls.id, description: "رسوم ميناء", amount: 80, billToCustomer: true, approve: true });
      const [after] = await db.select().from(s.expenses).where(eq(s.expenses.id, e.id));
      const jl = await entryLines(after.journalEntryId!);
      expect(jl.find((l) => l.code === "1114")).toMatchObject({ debit: 80, cc: null });
      expect(jl.some((l) => l.code === "5104")).toBe(false);
      const [linked] = await db.select().from(s.waybillExpenses).where(eq(s.waybillExpenses.sourceExpenseId, e.id));
      expect([Number(linked.amount), linked.billTo, linked.journalEntryId]).toEqual([80, "customer", after.journalEntryId]);
      await expect(removeWaybillCharge(db, w.id, linked.id)).rejects.toThrow("مصروفات السائق");
      expect((await unbilledCharges(db)).some((r) => r.id === linked.id)).toBe(true);
      await revertExpense(db, e.id);
      expect(await db.select().from(s.waybillExpenses).where(eq(s.waybillExpenses.sourceExpenseId, e.id))).toHaveLength(0);
    });

    it("إيصال السائق يُحمَّل على العميل برقمه من الشحنة أو الفاتورة: يُخصم من العهدة مرة ويُفوتر مرة", async () => {
      const { billTripExpensesToCustomer, tripExpensesForBilling } = await import("@/lib/purchases");
      const w = await createWaybill(db, { waybillDate: D, customerId, routeId: intlRoute, shipper: "أ", consignee: "ب", vehicleId: vehicle.id, amount: 1500 });
      const [tolls] = await db.select().from(s.accounts).where(eq(s.accounts.code, "5104"));
      // إيصال معتمد على الشركة، وآخر معلّق
      const approved = await createExpense(db, { expenseDate: D, payer: "driver_custody", driverId, waybillId: w.id, accountId: tolls.id, description: "رسوم ميناء", amount: 60, approve: true });
      const pending = await createExpense(db, { expenseDate: D, payer: "driver_custody", driverId, waybillId: w.id, accountId: tolls.id, description: "أرضيات", amount: 40 });
      expect((await tripExpensesForBilling(db, [w.id])).map((r) => r.e.id).sort()).toEqual([approved.id, pending.id].sort());
      await approveWaybill(db, w.id, { canOverride: true, overrideReason: "تجربة" });
      const inv = await createInvoice(db, { customerId, invoiceDate: D });
      // شحنة ليست من الفاتورة تُرفض
      await expect(billTripExpensesToCustomer(db, [approved.id], [w.id + 999])).rejects.toThrow("ليس من هذه الشحنات");

      await billTripExpensesToCustomer(db, [approved.id, pending.id], [w.id]);
      const [a] = await db.select().from(s.expenses).where(eq(s.expenses.id, approved.id));
      expect(a.billToCustomer).toBe(true);
      const jl = await entryLines(a.journalEntryId!);
      // قيد واحد: مدين 1114 بدل 5104، ودائن العهدة مرة واحدة
      expect(jl.find((l) => l.code === "1114")?.debit).toBe(60);
      expect(jl.some((l) => l.code === "5104")).toBe(false);
      expect(jl.filter((l) => l.credit > 0)).toHaveLength(1);
      const lines = (await db.select().from(s.salesInvoiceLines).where(eq(s.salesInvoiceLines.invoiceId, inv.id))).filter((l) => l.kind === "expense");
      expect(lines.map((l) => Number(l.amount))).toEqual([60]);
      // المعلّق يُعلَّم فقط، ويدخل الفاتورة عند اعتماده
      const [p] = await db.select().from(s.expenses).where(eq(s.expenses.id, pending.id));
      expect([p.status, p.billToCustomer]).toEqual(["pending", true]);
      // التكرار لا يضيف شيئاً، والقائمة لا تعرضهما بعد ذلك
      await billTripExpensesToCustomer(db, [approved.id], [w.id]);
      expect((await db.select().from(s.salesInvoiceLines).where(eq(s.salesInvoiceLines.invoiceId, inv.id))).filter((l) => l.kind === "expense")).toHaveLength(1);
      expect(await tripExpensesForBilling(db, [w.id])).toHaveLength(0);
    });

    it("مصاريف العميل من نافذة الشحنة ومسودة الفاتورة: تُفحص أولاً، وتُضاف كلها أو لا شيء، وتدخل الفاتورة سطوراً", async () => {
      const [customs] = await db.select().from(s.chargeTypes).where(eq(s.chargeTypes.nameAr, "رسوم جمركية باسم العميل"));
      // الفحص قبل الحفظ: الصف الفارغ يُتجاهل، والناقص يُرفض برقمه
      expect(parseChargeRows(JSON.stringify([{ chargeTypeId: "", amount: "" }]), 1)).toEqual([]);
      expect(() => parseChargeRows(JSON.stringify([{ chargeTypeId: String(customs.id), amount: "50", payer: "cash", cashAccountId: "" }]), 1)).toThrow("المصروف 1: اختر الحساب الذي دفعت منه الشركة");
      expect(() => parseChargeRows(JSON.stringify([{ chargeTypeId: String(customs.id), amount: "0" }]), 1)).toThrow("اكتب المبلغ");

      const w = await createWaybill(db, { waybillDate: D, customerId, routeId: intlRoute, shipper: "أ", consignee: "ب", vehicleId: vehicle.id, amount: 2000 });
      // من نافذة الشحنة قبل الاعتماد: يُقيد مع قيدها
      await addCustomerCharges(db, parseChargeRows(JSON.stringify([{ chargeTypeId: String(customs.id), amount: "80", payer: "driver_custody" }]), w.id));
      await approveWaybill(db, w.id, { canOverride: true, overrideReason: "تجربة" });
      const inv = await createInvoice(db, { customerId, invoiceDate: D });
      const expenseLines = async () => (await db.select().from(s.salesInvoiceLines).where(eq(s.salesInvoiceLines.invoiceId, inv.id))).filter((l) => l.kind === "expense");
      expect((await expenseLines()).map((l) => Number(l.amount))).toEqual([80]);

      // من مسودة الفاتورة: صفان والثاني ناقص (المخلص)، فلا يُضاف أي منهما
      const bad = [
        { waybillId: w.id, charge: { chargeTypeId: customs.id, amount: 40, payer: "cash" as const, cashAccountId: acc["110101"] } },
        { waybillId: w.id, charge: { chargeTypeId: customs.id, amount: 25, payer: "customs_broker" as const } },
      ];
      await expect(addCustomerCharges(db, bad)).rejects.toThrow("اختر المخلص");
      expect(await expenseLines()).toHaveLength(1);

      // صف سليم: يُقيد فوراً على 1114 ويدخل المسودة سطراً مستقلاً
      const [added] = await addCustomerCharges(db, [bad[0]]);
      expect(added.invoice).toBe(inv.number);
      expect((await expenseLines()).map((l) => Number(l.amount)).sort()).toEqual([40, 80]);
      const [row] = await db.select().from(s.waybillExpenses).where(eq(s.waybillExpenses.id, added.row.id));
      expect(row.billTo).toBe("customer");
      const jl = await entryLines(row.journalEntryId!);
      expect(jl.find((l) => l.code === "1114")?.debit).toBe(40);

      // شحنة جديدة ومصاريفها في معاملة واحدة: خطأ في المصروف لا يترك شحنة دونه
      const { createWaybillTx } = await import("@/lib/waybills");
      const count = async () => (await db.select().from(s.waybills)).length;
      const n = await count();
      await expect(
        db.transaction(async (tx) => {
          const c = await createWaybillTx(tx, { waybillDate: D, customerId, routeId: intlRoute, shipper: "أ", consignee: "ب", vehicleId: vehicle.id, amount: 900 });
          await addCustomerCharges(tx, [{ waybillId: c.id, charge: { chargeTypeId: customs.id, amount: 30, payer: "customs_broker" } }]);
        }),
      ).rejects.toThrow("اختر المخلص");
      expect(await count()).toBe(n);
    });

    it("مصروف «على الشركة» من نافذة الشحنة أو الفاتورة: تكلفة على الرحلة ومركبتها، لا 1114 ولا سطر فاتورة", async () => {
      const [customs] = await db.select().from(s.chargeTypes).where(eq(s.chargeTypes.nameAr, "رسوم جمركية باسم العميل"));
      const rows = parseChargeRows(JSON.stringify([{ chargeTypeId: String(customs.id), amount: "90", billTo: "company", payer: "cash", cashAccountId: String(acc["110101"]) }]), 1);
      expect(rows[0].charge.billTo).toBe("company");
      expect(parseChargeRows(JSON.stringify([{ chargeTypeId: String(customs.id), amount: "5", payer: "unpaid" }]), 1)[0].charge.billTo).toBe("customer");

      const w = await createWaybill(db, { waybillDate: D, customerId, routeId: intlRoute, shipper: "أ", consignee: "ب", vehicleId: vehicle.id, amount: 1500 });
      await approveWaybill(db, w.id, { canOverride: true, overrideReason: "تجربة" });
      const inv = await createInvoice(db, { customerId, invoiceDate: D });
      const [added] = await addCustomerCharges(db, rows.map((r) => ({ ...r, waybillId: w.id })));
      // لا يدخل الفاتورة
      expect(added.invoice).toBeNull();
      expect((await db.select().from(s.salesInvoiceLines).where(eq(s.salesInvoiceLines.invoiceId, inv.id))).filter((l) => l.kind === "expense")).toHaveLength(0);
      const [row] = await db.select().from(s.waybillExpenses).where(eq(s.waybillExpenses.id, added.row.id));
      expect(row.billTo).toBe("company");
      const jl = await entryLines(row.journalEntryId!);
      // مدين تكلفة الرحلة على مركز تكلفة المركبة، ودائن الصندوق
      expect(jl.some((l) => l.code === "1114")).toBe(false);
      const debit = jl.find((l) => l.debit > 0)!;
      expect(debit.debit).toBe(90);
      expect(debit.code.startsWith("5")).toBe(true);
      expect(jl.find((l) => l.credit > 0)?.code).toBe("110101");
      // ولا يظهر في تقرير مصاريف العملاء غير المفوترة
      expect((await unbilledCharges(db)).some((c) => c.id === row.id)).toBe(false);
    });

    it("ديزل من قسم المصاريف (طلب أحمد 2026-12-08): على الشركة = 5101 على المركبة والسائق وضريبة مدخلات 1108، و«لم يُدفع بعد» بالإجمالي", async () => {
      const { approveCharges, payAccrued } = await import("@/lib/unpaid");
      const { fleetProfitability } = await import("@/lib/reports");
      const fuelOf = async () => (await fleetProfitability(db, { from: "2000-01-01", to: "2100-12-31", by: "vehicle", id: vehicle.id })).rows[0]?.direct["5101"] ?? 0;
      const before = await fuelOf();
      const [diesel] = await db.select().from(s.chargeTypes).where(eq(s.chargeTypes.nameAr, "ديزل"));
      expect(diesel.costAccountId).toBe(acc["5101"]);
      expect(Number(diesel.vatRate)).toBe(15);
      // نوع الضريبة الفارغ يأخذ افتراضي البند، و«بدون» يلغيها
      const parsed = parseChargeRows(
        JSON.stringify([
          { chargeTypeId: String(diesel.id), amount: "1000", billTo: "company", payer: "cash", cashAccountId: String(acc["110101"]) },
          { chargeTypeId: String(diesel.id), amount: "200", billTo: "company", payer: "cash", cashAccountId: String(acc["110101"]), vatRate: "0" },
          { chargeTypeId: String(diesel.id), amount: "400", billTo: "company", payer: "unpaid" },
        ]),
        1,
      );
      expect(parsed.map((r) => r.charge.vatRate)).toEqual([null, 0, null]);

      const w = await createWaybill(db, { waybillDate: D, customerId, routeId: intlRoute, shipper: "أ", consignee: "ب", vehicleId: vehicle.id, amount: 3000 });
      // الأول قبل الاعتماد (يُقيد مع قيد الشحنة)، والباقي بعده (قيد مستقل لكل مصروف)
      await addCustomerCharges(db, [{ ...parsed[0], waybillId: w.id }]);
      await approveWaybill(db, w.id, { canOverride: true, overrideReason: "تجربة" });
      const added = await addCustomerCharges(db, parsed.slice(1).map((r) => ({ ...r, waybillId: w.id })));
      const rows = await db.select().from(s.waybillExpenses).where(eq(s.waybillExpenses.waybillId, w.id)).orderBy(s.waybillExpenses.id);
      expect(rows.map((r) => [Number(r.amount), Number(r.vatAmount)])).toEqual([[1000, 150], [200, 0], [400, 60]]);

      // قيد اعتماد الشحنة: مدين 5101 بالصافي على مركز المركبة، و1108 بالضريبة برمز المدخلات، ودائن الصندوق بالإجمالي
      const [wb] = await db.select().from(s.waybills).where(eq(s.waybills.id, w.id));
      const jl = await entryLines(wb.journalEntryId!);
      const fuelLine = jl.find((l) => l.code === "5101")!;
      expect(fuelLine.debit).toBe(1000);
      expect(fuelLine.cc).toBe(vehicle.costCenterId);
      const vatLine = jl.find((l) => l.code === "1108")!;
      expect(vatLine.debit).toBe(150);
      expect(vatLine.tax).toBe((await tax("VAT15-IN")).id);
      expect(jl.filter((l) => l.code === "110101").reduce((a, l) => a + l.credit, 0)).toBe(1150);
      expect(jl.reduce((a, l) => a + l.debit - l.credit, 0)).toBeCloseTo(0, 2);

      // «بدون ضريبة» بعد الاعتماد: 5101 بالمبلغ كله، ولا 1108
      const noVat = await entryLines(rows[1].journalEntryId!);
      expect(noVat.find((l) => l.code === "5101")?.debit).toBe(200);
      expect(noVat.some((l) => l.code === "1108")).toBe(false);

      // «لم يُدفع بعد»: لا قيد، ثم الاعتماد يقيد الالتزام بالإجمالي 460، والسداد بالإجمالي
      expect(added[1].row.journalEntryId).toBeNull();
      await approveCharges(db, [rows[2].id]);
      const [approved] = await db.select().from(s.waybillExpenses).where(eq(s.waybillExpenses.id, rows[2].id));
      const acl = await entryLines(approved.journalEntryId!);
      expect(acl.find((l) => l.code === "5101")?.debit).toBe(400);
      expect(acl.find((l) => l.code === "1108")?.debit).toBe(60);
      expect(acl.filter((l) => l.code === "2106").reduce((a, l) => a + l.credit, 0)).toBe(460);
      const pay = await payAccrued(db, { kind: "charge", id: rows[2].id, cashAccountId: acc["110101"] });
      expect(Number(pay.amount)).toBe(460);

      // تقرير ربحية المركبات: عمود الديزل 5101 للمركبة زاد بالصافي 1000 + 200 + 400 (الضريبة لا تدخل)
      const after = await fuelOf();
      expect(Math.round((after - before) * 100) / 100).toBe(1600);
    });

    it("مصروف على العميل «لم يُدفع بعد»: لا قيد حتى يُعتمد، والفاتورة لا تصدر قبله، ثم يُسدد بسند صرف يقفل الالتزام", async () => {
      const { addInvoiceChargesTx, PENDING_CHARGES_MESSAGE } = await import("@/lib/invoices");
      const { approveCharges, payAccrued, unpaidCharges, invoicePendingCharges } = await import("@/lib/unpaid");
      const [customs] = await db.select().from(s.chargeTypes).where(eq(s.chargeTypes.nameAr, "رسوم جمركية باسم العميل"));
      const port = (await createParty(db, { nameAr: "ميناء الدمام (مستفيد)", roles: ["supplier"] })).id;
      const head = { customerId, invoiceDate: D, dueDate: D, currencyCode: "SAR", lines: [], hasCharges: true };
      expect(parseChargeRows(JSON.stringify([{ chargeTypeId: String(customs.id), amount: "70", payer: "unpaid" }]), undefined, { invoiceLevel: true })[0].charge.payer).toBe("unpaid");
      const inv = await db.transaction(async (tx) => {
        const saved = await createDirectInvoice(tx as unknown as Db, head);
        await addInvoiceChargesTx(tx, saved.id, [
          { chargeTypeId: customs.id, amount: 500, payer: "unpaid", partyId: port },
          { chargeTypeId: customs.id, amount: 70, payer: "unpaid" },
        ]);
        return saved;
      });
      const rows = await db.select().from(s.waybillExpenses).where(eq(s.waybillExpenses.invoiceId, inv.id)).orderBy(s.waybillExpenses.id);
      expect(rows.map((r) => r.journalEntryId)).toEqual([null, null]);
      expect(await invoicePendingCharges(db, inv.id)).toHaveLength(2);
      await expect(issueInvoice(db, inv.id)).rejects.toThrow(PENDING_CHARGES_MESSAGE);

      await approveCharges(db, rows.map((r) => r.id));
      const [withPayee, accrued] = await db.select().from(s.waybillExpenses).where(eq(s.waybillExpenses.invoiceId, inv.id)).orderBy(s.waybillExpenses.id);
      const a = await entryLines(withPayee.journalEntryId!);
      expect(a.find((l) => l.code === "1114")?.debit).toBe(500);
      expect(a.find((l) => l.code === "2101")?.credit).toBe(500);
      const b = await entryLines(accrued.journalEntryId!);
      expect(b.find((l) => l.code === "2106")?.credit).toBe(70);
      await expect(approveCharges(db, [withPayee.id])).rejects.toThrow("مسبقاً");
      // بعد الاعتماد تصدر الفاتورة ولو لم يُسدد (قرار أحمد 1)، ويُقفل 1114
      const entry = await issueInvoice(db, inv.id);
      expect((await entryLines(entry.id)).filter((l) => l.code === "1114").reduce((x, l) => x + l.credit, 0)).toBe(570);
      expect((await unpaidCharges(db)).filter((c) => c.invoiceId === inv.id).map((c) => c.approved)).toEqual([true, true]);

      const p = await payAccrued(db, { kind: "charge", id: withPayee.id, cashAccountId: acc["110101"], date: D });
      const pl = await entryLines(p.journalEntryId ?? (await db.select().from(s.payments).where(eq(s.payments.id, p.id)))[0].journalEntryId!);
      expect(pl.find((l) => l.code === "2101")?.debit).toBe(500);
      expect(pl.find((l) => l.code === "110101")?.credit).toBe(500);
      await expect(payAccrued(db, { kind: "charge", id: withPayee.id, cashAccountId: acc["110101"] })).rejects.toThrow("من قبل");
      const p2 = await payAccrued(db, { kind: "charge", id: accrued.id, cashAccountId: acc["110101"], date: D });
      const [v2] = await db.select().from(s.payments).where(eq(s.payments.id, p2.id));
      expect(v2.status).toBe("posted");
      expect((await entryLines(v2.journalEntryId!)).find((l) => l.code === "2106")?.debit).toBe(70);
      expect((await unpaidCharges(db)).filter((c) => c.invoiceId === inv.id)).toHaveLength(0);
    });

    it("المصروف المباشر «لم يُدفع بعد»: يُقيد عند الاعتماد على المستفيد أو 2106، ويُسدد من سندات صرف تحت المراجعة", async () => {
      const { payAccrued, unpaidExpenses } = await import("@/lib/unpaid");
      const shop = (await createParty(db, { nameAr: "ورشة الطريق (آجل)", roles: ["workshop"] })).id;
      const [rent] = await db.select().from(s.accounts).where(eq(s.accounts.code, "6105"));
      const target = rent ?? (await db.select().from(s.accounts).where(sql`${s.accounts.code} like '6%' and ${s.accounts.isPostable}`).limit(1))[0];
      const e = await createExpense(db, { expenseDate: D, payer: "unpaid", partyId: shop, accountId: target.id, description: "إصلاح مكيف المكتب", amount: 200, vatAmount: 30 });
      expect(e.journalEntryId).toBeNull();
      expect((await unpaidExpenses(db)).find((x) => x.id === e.id)?.approved).toBe(false);
      await expect(payAccrued(db, { kind: "expense", id: e.id, cashAccountId: acc["110101"] })).rejects.toThrow("اعتمد");
      const entry = await approveExpense(db, e.id);
      const el = await entryLines(entry.id);
      expect(el.filter((l) => l.code === "2104").reduce((s2, l) => s2 + l.credit, 0)).toBe(230);
      const p = await payAccrued(db, { kind: "expense", id: e.id, cashAccountId: acc["110101"], date: D });
      expect(p.kind).toBe("expense");
      expect((await unpaidExpenses(db)).find((x) => x.id === e.id)).toBeUndefined();
      // المسدد لا يُرجع قبل إرجاع سنده
      await expect(revertExpense(db, e.id)).rejects.toThrow("سُدد");
      // دون مستفيد: 2106
      const e2 = await createExpense(db, { expenseDate: D, payer: "unpaid", accountId: target.id, description: "كهرباء", amount: 90, approve: true });
      const [row2] = await db.select().from(s.expenses).where(eq(s.expenses.id, e2.id));
      expect((await entryLines(row2.journalEntryId!)).find((l) => l.code === "2106")?.credit).toBe(90);
    });

    it("نموذج المصروف الواحد: السائق يُحفظ مع أي دافع ولا يظهر في تطبيقه، ومركز التكلفة اليدوي دون مركبة فقط", async () => {
      const [fuel] = await db.select().from(s.accounts).where(eq(s.accounts.code, "5101"));
      const [office] = await db.select().from(s.accounts).where(sql`${s.accounts.code} like '6%' and ${s.accounts.isPostable}`).limit(1);
      // الشركة دفعت ديزل السائق: السائق محفوظ للتحليل، والقيد على مركز المركبة، ولا يظهر في تطبيق السائق
      const e = await createExpense(db, { expenseDate: D, payer: "cash", cashAccountId: acc["110101"], driverId, vehicleId: vehicle.id, accountId: fuel.id, description: "ديزل", amount: 300, approve: true });
      const [row] = await db.select().from(s.expenses).where(eq(s.expenses.id, e.id));
      expect(row.driverId).toBe(driverId);
      expect(row.costCenterId).toBe(vehicle.costCenterId);
      const lines = await entryLines(row.journalEntryId!);
      expect(lines.find((l) => l.code === "110101")?.credit).toBe(300);
      expect((await driverExpenses(db, driverId)).some((x) => x.e.id === e.id)).toBe(false);
      // حسابات التشغيل تشترط المركبة حتى مع مركز تكلفة يدوي
      const [admin] = await db.insert(s.costCenters).values({ code: `ADM-${Date.now()}`, nameAr: "الإدارة", type: "admin" }).returning();
      await expect(createExpense(db, { expenseDate: D, payer: "cash", cashAccountId: acc["110101"], costCenterId: admin.id, accountId: fuel.id, description: "ديزل", amount: 10 })).rejects.toThrow("يتطلب المركبة");
      // مصروف إداري على مركز الإدارة
      const e2 = await createExpense(db, { expenseDate: D, payer: "cash", cashAccountId: acc["110101"], costCenterId: admin.id, accountId: office.id, description: "قرطاسية", amount: 40, approve: true });
      const [row2] = await db.select().from(s.expenses).where(eq(s.expenses.id, e2.id));
      expect(row2.costCenterId).toBe(admin.id);
      expect((await entryLines(row2.journalEntryId!)).find((l) => l.code === office.code)?.debit).toBe(40);
      // مركز تكلفة مركبة لا يُختار يدوياً
      await expect(createExpense(db, { expenseDate: D, payer: "cash", cashAccountId: acc["110101"], costCenterId: vehicle.costCenterId, accountId: office.id, description: "x", amount: 5 })).rejects.toThrow("باختيار المركبة");
    });

    it("تعديل المصروف وسند الصرف ومصروف العميل تحت المراجعة: المعتمد يُعاد ترحيله، والمسدد والمربوط يُمنع", async () => {
      const { updateExpense, expenseToInput, updatePayment, paymentToInput } = await import("@/lib/purchases");
      const { approveCharges, payAccrued, updateUnpaidCharge } = await import("@/lib/unpaid");
      const { addInvoiceChargesTx } = await import("@/lib/invoices");
      const [office] = await db.select().from(s.accounts).where(sql`${s.accounts.code} like '6%' and ${s.accounts.isPostable}`).limit(1);
      const row = async (id: number) => (await db.select().from(s.expenses).where(eq(s.expenses.id, id)))[0];
      // معلّق: يُعدَّل ويبقى معلّقاً بلا قيد
      const pend = await createExpense(db, { expenseDate: D, payer: "unpaid", accountId: office.id, description: "صيانة مكيف", amount: 100 });
      const p1 = await updateExpense(db, pend.id, { ...expenseToInput(await row(pend.id)), amount: 150, description: "صيانة مكيف معدّلة" });
      expect([p1.status, Number(p1.amount), p1.journalEntryId, p1.description]).toEqual(["pending", 150, null, "صيانة مكيف معدّلة"]);
      // معتمد: القيد القديم يُلغى ويُرحّل جديد بالمبلغ الجديد
      const appr = await createExpense(db, { expenseDate: D, payer: "cash", cashAccountId: acc["110101"], accountId: office.id, description: "قرطاسية", amount: 300, approve: true });
      const oldEntry = (await row(appr.id)).journalEntryId!;
      const a1 = await updateExpense(db, appr.id, { ...expenseToInput(await row(appr.id)), amount: 350 });
      expect(a1.status).toBe("approved");
      expect(a1.journalEntryId).not.toBe(oldEntry);
      expect((await db.select().from(s.journalEntries).where(eq(s.journalEntries.id, oldEntry))).length).toBe(0);
      expect((await entryLines(a1.journalEntryId!)).find((l) => l.code === "110101")?.credit).toBe(350);
      // المسدد بسند صرف لا يُعدَّل
      const paid = await createExpense(db, { expenseDate: D, payer: "unpaid", accountId: office.id, description: "كهرباء", amount: 80, approve: true });
      const pv = await payAccrued(db, { kind: "expense", id: paid.id, cashAccountId: acc["110101"], date: D });
      await expect(updateExpense(db, paid.id, { ...expenseToInput(await row(paid.id)), amount: 90 })).rejects.toThrow("سُدد");
      // سند سداد المصروف المستحق: التاريخ والمرجع فقط، لا المبلغ
      const [pvRow] = await db.select().from(s.payments).where(eq(s.payments.id, pv.id));
      await expect(updatePayment(db, pv.id, { ...(await paymentToInput(db, pvRow)), amount: 70 })).rejects.toThrow("مربوط");
      const pv2 = await updatePayment(db, pv.id, { ...(await paymentToInput(db, pvRow)), reference: "CHQ-9" });
      expect([pv2.status, pv2.reference, Number(pv2.amount)]).toEqual(["posted", "CHQ-9", 80]);
      // سند صرف عهدة مرحّل: تعديل المبلغ يعيد الترحيل
      const cv = await createPayment(db, { paymentDate: D, kind: "custody", driverId, amount: 400, method: "cash", cashAccountId: acc["110101"], post: true });
      const [cvRow] = await db.select().from(s.payments).where(eq(s.payments.id, cv.id));
      const cv2 = await updatePayment(db, cv.id, { ...(await paymentToInput(db, cvRow)), amount: 450 });
      expect(cv2.status).toBe("posted");
      expect((await entryLines(cv2.journalEntryId!)).find((l) => l.code === "110101")?.credit).toBe(450);
      // مصروف على العميل «لم يُدفع بعد» في مسودة فاتورة: يُعدَّل قبل الاعتماد ويتحدث سطره
      const [customs] = await db.select().from(s.chargeTypes).where(eq(s.chargeTypes.nameAr, "رسوم جمركية باسم العميل"));
      const inv = await db.transaction(async (tx) => {
        const saved = await createDirectInvoice(tx as unknown as Db, { customerId, invoiceDate: D, dueDate: D, currencyCode: "SAR", lines: [], hasCharges: true });
        await addInvoiceChargesTx(tx, saved.id, [{ chargeTypeId: customs.id, amount: 70, payer: "unpaid" }]);
        return saved;
      });
      const [ch] = await db.select().from(s.waybillExpenses).where(eq(s.waybillExpenses.invoiceId, inv.id));
      await updateUnpaidCharge(db, ch.id, { amount: 95, note: "أرضيات", partyId: null });
      const lines = await db.select().from(s.salesInvoiceLines).where(eq(s.salesInvoiceLines.waybillExpenseId, ch.id));
      expect(lines.map((l) => Number(l.amount))).toEqual([95]);
      expect(lines[0].description).toContain("أرضيات");
      expect(Number((await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.id, inv.id)))[0].subtotal)).toBe(95);
      await approveCharges(db, [ch.id]);
      await expect(updateUnpaidCharge(db, ch.id, { amount: 99, note: null, partyId: null })).rejects.toThrow("معتمد");
    });

    it("مركز تكلفة يدوي (المقطورات) واستيراد الأصول الثابتة من Excel (ملاحظات التشغيل 9 و10 و11 و17)", async () => {
      const { createCostCenter } = await import("@/lib/cost-centers");
      const trailers = await createCostCenter(db, { nameAr: "المقطورات اختبار" });
      expect([trailers.type, trailers.code.startsWith("CC-")]).toEqual(["other", true]);
      await expect(createCostCenter(db, { nameAr: "المقطورات  اختبار" })).rejects.toThrow("موجود");
      await expect(createCostCenter(db, { nameAr: "س", code: trailers.code })).rejects.toThrow("مستخدم");
      await expect(createCostCenter(db, { nameAr: "ص", code: "v-1" })).rejects.toThrow("محجوز");
      await expect(createCostCenter(db, { nameAr: "ع", type: "vehicle" })).rejects.toThrow("نوع المركز");
      const ws = await createCostCenter(db, { nameAr: "ورشة الدمام اختبار", code: "wsd", type: "workshop" });
      expect([ws.code, ws.type]).toEqual(["WSD", "workshop"]);

      const [{ plate }] = await db.select({ plate: s.vehicles.plate }).from(s.vehicles).where(eq(s.vehicles.id, vehicle.id));
      const data: Record<string, string>[] = [
        { nameAr: "سطحة اختبار 1", category: "120102", costCenter: "المقطورات اختبار", acquisitionDate: "01/06/2023", cost: "95,000", lifeYears: "8", openingDepreciation: "29687.5", depreciationStart: "2026-01-01" },
        { nameAr: "رأس اختبار", category: "الشاحنات (الرؤوس)", vehicle: plate, acquisitionDate: "2022-01-10", cost: "420000", salvageValue: "40000", lifeYears: "10" },
        { nameAr: "خطأ الفئة", category: "1201", costCenter: "المقطورات اختبار", acquisitionDate: "2023-01-01", cost: "10", lifeYears: "1" },
        { nameAr: "خطأ الاثنين", category: "120102", vehicle: plate, costCenter: "المقطورات اختبار", acquisitionDate: "2023-01-01", cost: "10", lifeYears: "1" },
        { nameAr: "", category: "120102", acquisitionDate: "x", cost: "a", lifeYears: "1" },
      ];
      const rows = data.map((values, i) => ({ row: i + 5, values }));
      const spec = IMPORT_SPECS["fixed-assets"];
      const dry = await runImport(db, spec, rows, { dryRun: true });
      expect(dry.ok).toBe(2);
      // كل أخطاء الصف الأخير معاً
      expect(dry.issues.filter((i) => i.rows.includes(9)).map((i) => i.field)).toEqual(["nameAr", "acquisitionDate", "cost"]);
      expect(dry.issues.find((i) => i.rows.includes(7))?.message).toContain("فرعياً");
      expect(dry.issues.find((i) => i.rows.includes(8))?.message).toContain("لا الاثنين");
      const report = await runImport(db, spec, rows, { dryRun: false });
      expect(report.ok).toBe(2);
      const assets = await db.select().from(s.fixedAssets).where(inArray(s.fixedAssets.nameAr, ["سطحة اختبار 1", "رأس اختبار"]));
      const trl = assets.find((a) => a.nameAr === "سطحة اختبار 1")!;
      const head = assets.find((a) => a.nameAr === "رأس اختبار")!;
      expect([trl.costCenterId, trl.vehicleId, Number(trl.cost), Number(trl.openingDepreciation), trl.usefulLifeMonths, trl.acquisitionDate, trl.depreciationStart]).toEqual([trailers.id, null, 95000, 29687.5, 96, "2023-06-01", "2026-01-01"]);
      expect([head.costCenterId, head.vehicleId, Number(head.salvageValue), head.usefulLifeMonths]).toEqual([vehicle.costCenterId, vehicle.id, 40000, 120]);
      // لا يُستورد مرتين
      const again = await runImport(db, spec, rows.slice(0, 1), { dryRun: false });
      expect([again.ok, again.issues[0]?.message]).toEqual([0, expect.stringContaining("مسجل مسبقاً")]);
    });

    it("مركز التقارير: الأرصدة وكشف الجهة وأعمار الديون والمبيعات والمشتريات حسب الجهة والأستاذ العام (الخطوة 4ب)", async () => {
      const R = await import("@/lib/reports");
      const { contactStatement } = await import("@/lib/contacts");
      const cust = await createParty(db, { nameAr: "عميل تقارير 4ب", roles: ["customer"] });
      const sup = await createParty(db, { nameAr: "مورد تقارير 4ب", roles: ["supplier"] });
      const old = `${YEAR + 1}-06-01`;
      // فاتورة متأخرة أكثر من 90 يوماً بـ 1000 + 150 ضريبة، وسند قبض 400 يُطبَّق عليها
      const inv = await createDirectInvoice(db, { customerId: cust.id, invoiceDate: old, dueDate: old, currencyCode: "SAR", lines: [{ description: "نقل", quantity: 1, unitPrice: 1000, discountPercent: 0, amount: 1000, vatRate: 15, vatAmount: 150, taxCodeId: null, accountId: acc["4101"], costCenterId: null }] });
      await issueInvoice(db, inv.id);
      await createReceipt(db, { receiptDate: D, customerId: cust.id, amount: 400, method: "cash", cashAccountId: acc["110101"], post: true });
      const bill = await createPurchaseInvoice(db, { supplierId: sup.id, supplierInvoiceNo: `R4B-${Date.now()}`, invoiceDate: D, lines: [{ accountId: acc["6105"], description: "إيجار", amount: 200, vatRate: 15 }] });
      await postPurchaseInvoice(db, bill.id);

      const yearFrom = `${YEAR + 1}-01-01`;
      const cb = (await R.partyBalances(db, { side: "customer", from: yearFrom, to: D })).find((x) => x.id === cust.id)!;
      expect([cb.opening, cb.debit, cb.credit, cb.closing]).toEqual([0, 1150, 400, 750]);
      // الرصيد الافتتاحي يُحمل من قبل الفترة
      const later = (await R.partyBalances(db, { side: "customer", from: `${YEAR + 1}-09-01`, to: D })).find((x) => x.id === cust.id)!;
      expect([later.opening, later.debit, later.credit, later.closing]).toEqual([1150, 0, 400, 750]);
      const sb = (await R.partyBalances(db, { side: "supplier", from: yearFrom, to: D })).find((x) => x.id === sup.id)!;
      expect([sb.credit, sb.closing]).toEqual([230, 230]);
      expect((await R.partyBalances(db, { side: "supplier", from: yearFrom, to: D })).some((x) => x.id === cust.id)).toBe(false);

      const ag = (await R.partyAging(db, { side: "customer", asOf: D })).find((x) => x.id === cust.id)!;
      expect([ag.over, ag.current, ag.open, ag.ledger, ag.unlinked]).toEqual([750, 0, 750, 750, 0]);
      const sag = (await R.partyAging(db, { side: "supplier", asOf: D })).find((x) => x.id === sup.id)!;
      expect([sag.open, sag.ledger, sag.unlinked]).toEqual([230, 230, 0]);

      const sales = (await R.salesByCustomer(db, yearFrom, D)).find((x) => x.id === cust.id)!;
      expect([sales.invoices, sales.revenue, sales.vat, sales.total]).toEqual([1, 1000, 150, 1150]);
      const buys = (await R.purchasesBySupplier(db, yearFrom, D)).find((x) => x.id === sup.id)!;
      expect([buys.bills, buys.net, buys.vat, buys.total]).toEqual([1, 200, 30, 230]);

      const st = await contactStatement(db, cust.id, yearFrom, D, "customer");
      expect([st.rows.length, st.closing, st.rows[0].source_type]).toEqual([3, 750, "sales_invoice"]); // سطرا الفاتورة (المبلغ والضريبة) وسطر القبض
      expect((await contactStatement(db, cust.id, yearFrom, D, "supplier")).rows).toHaveLength(0);

      const gl = await R.generalLedger(db, { from: D, to: D, prefix: "6105" });
      const rent = gl.find((g) => g.account.code === "6105")!;
      expect(gl.every((g) => g.account.code.startsWith("6105"))).toBe(true);
      expect(rent.lines.some((l) => l.debit === 200 && l.source_type === "purchase_invoice")).toBe(true);
      expect(rent.closing).toBeCloseTo(rent.opening + rent.debit - rent.credit, 2);

      const audit = await R.auditTrail(db, { from: "2000-01-01", to: "2999-12-31", entity: "parties" });
      expect(audit.some((a) => Number(a.entityId) === cust.id && a.action === "create")).toBe(true);
      expect(Array.isArray(await R.stockMovement(db, { from: yearFrom, to: D }))).toBe(true);
    });

    it("ربحية المركبات والسائقين: السائق من المستند ثم الإسناد، وعمود لكل حساب 5xxx، والمصاريف الأخرى، والرحلات والمسارات (الخطوة 5)", async () => {
      const { fleetProfitability } = await import("@/lib/reports");
      const D2 = `${YEAR + 1}-11-20`;
      const v = await createVehicle(db, { plate: "ر ب ح 7711" });
      const a = await createDriver(db, { nameAr: "سائق الربحية أ" });
      const b = await createDriver(db, { nameAr: "سائق الربحية ب" });
      await assignVehicle(db, { vehicleId: v.id, driverId: a.id, fromDate: `${YEAR + 1}-11-01` });
      const post = (lines: Parameters<typeof createJournalEntry>[1]["lines"]) => createJournalEntry(db, { entryDate: D2, post: true, lines });
      // إيراد على المركبة دون سائق مسجل → السائق المسند في تاريخه (أ)
      await post([{ accountId: acc["110101"], debit: 1000 }, { accountId: acc["4101"], credit: 1000, costCenterId: v.costCenterId }]);
      // ديزل بسائق مسجل على المستند (ب) يغلب الإسناد
      await post([{ accountId: acc["5101"], debit: 300, costCenterId: v.costCenterId, driverId: b.id }, { accountId: acc["110101"], credit: 300 }]);
      // مصروف عام على مركز المركبة → «مصاريف أخرى»، ومصروف إداري بلا مركبة ولا سائق لا يدخل
      await post([{ accountId: acc["6105"], debit: 50, costCenterId: v.costCenterId }, { accountId: acc["110101"], credit: 50 }]);
      await post([{ accountId: acc["6105"], debit: 70 }, { accountId: acc["110101"], credit: 70 }]);
      const w = await createWaybill(db, { waybillDate: D2, customerId, routeId: localRoute, shipper: "أ", consignee: "ب", vehicleId: v.id, driverId: a.id });
      await db.update(s.waybills).set({ status: "delivered" }).where(eq(s.waybills.id, w.id));

      const byVehicle = await fleetProfitability(db, { from: D2, to: D2, by: "vehicle", id: v.id });
      expect(byVehicle.rows).toHaveLength(1);
      const vr = byVehicle.rows[0];
      expect([vr.trips, vr.revenue, vr.direct["5101"], vr.directTotal, vr.otherTotal, vr.profit, vr.margin]).toEqual([1, 1000, 300, 300, 50, 650, 65]);
      expect(byVehicle.columns.map((c) => c.code)).toEqual(["5101"]);
      expect(vr.other.map((o) => [o.code, o.amount])).toEqual([["6105", 50]]);

      const byDriver = await fleetProfitability(db, { from: D2, to: D2, by: "driver" });
      const ra = byDriver.rows.find((r) => r.id === a.id)!;
      const rb = byDriver.rows.find((r) => r.id === b.id)!;
      expect([ra.revenue, ra.directTotal, ra.otherTotal, ra.profit, ra.trips]).toEqual([1000, 0, 50, 950, 1]);
      expect([rb.revenue, rb.direct["5101"], rb.profit, rb.trips]).toEqual([0, 300, -300, 0]);
      expect(ra.routes).toEqual([{ name: "تبوك ← حائل", trips: 1 }]);
      expect(ra.customers).toHaveLength(1);
      // المصروف الإداري (70) لا يُنسب لأحد
      expect(byDriver.rows.some((r) => r.other.some((o) => o.amount === 70))).toBe(false);
      // فلتر سائق واحد
      expect((await fleetProfitability(db, { from: D2, to: D2, by: "driver", id: b.id })).rows.map((r) => r.id)).toEqual([b.id]);
      // عدة سائقين محددين (مربعات التحديد)، و«دون سائق» لا يدخل مع التحديد
      const many = (await fleetProfitability(db, { from: D2, to: D2, by: "driver", ids: [a.id, b.id] })).rows.map((r) => r.id);
      expect(new Set(many)).toEqual(new Set([a.id, b.id]));
      expect((await fleetProfitability(db, { from: D2, to: D2, by: "driver", ids: [] })).rows.length).toBe(byDriver.rows.length);
    });

    it("مفتاح «تضمين الإهلاك» في تقارير الربحية: مطفأ يستبعد حسابات الإهلاك من الأعمدة والربح، ومصدر الرقم يطابق (طلب أحمد 2026-12-08)", async () => {
      const R = await import("@/lib/reports");
      const SL = await import("@/lib/source-lines");
      const { DEPRECIATION_CODES } = await import("@/data/depreciation");
      const D4 = `${YEAR + 1}-10-15`;
      const v = await createVehicle(db, { plate: "ه ل ك 4410" });
      const post = (lines: Parameters<typeof createJournalEntry>[1]["lines"]) => createJournalEntry(db, { entryDate: D4, post: true, lines });
      await post([{ accountId: acc["110101"], debit: 1000 }, { accountId: acc["4101"], credit: 1000, costCenterId: v.costCenterId }]);
      await post([{ accountId: acc["5101"], debit: 300, costCenterId: v.costCenterId }, { accountId: acc["110101"], credit: 300 }]);
      // إهلاك المركبة 5110 وإهلاك إداري 6110 على مركزها، مقابل مجمع الإهلاك
      await post([{ accountId: acc["5110"], debit: 200, costCenterId: v.costCenterId }, { accountId: acc["6110"], debit: 40, costCenterId: v.costCenterId }, { accountId: acc["120201"], credit: 240 }]);

      const withDep = (await R.fleetProfitability(db, { from: D4, to: D4, by: "vehicle", id: v.id })).rows[0];
      expect([withDep.direct["5110"], withDep.directTotal, withDep.otherTotal, withDep.profit]).toEqual([200, 500, 40, 460]);
      const noDep = await R.fleetProfitability(db, { from: D4, to: D4, by: "vehicle", id: v.id, depreciation: false });
      const nd = noDep.rows[0];
      expect(noDep.columns.map((c) => c.code)).toEqual(["5101"]);
      expect([nd.direct["5110"], nd.directTotal, nd.otherTotal, nd.profit, nd.margin]).toEqual([undefined, 300, 0, 700, 70]);
      // الفرق بين الربحين = الإهلاك نفسه
      expect(nd.profit - withDep.profit).toBe(240);

      const cc = (await R.costCenterProfit(db, D4, D4)).find((c) => c.id === v.costCenterId)!;
      const ccNo = (await R.costCenterProfit(db, D4, D4, { depreciation: false })).find((c) => c.id === v.costCenterId)!;
      expect([cc.direct, cc.other, cc.profit]).toEqual([500, 40, 460]);
      expect([ccNo.revenue, ccNo.direct, ccNo.other, ccNo.profit]).toEqual([1000, 300, 0, 700]);

      // «مصدر الرقم» باستبعاد الحسابات نفسها = الربح قبل الإهلاك، والرابط يحمل الاستبعاد
      const xc = [...DEPRECIATION_CODES];
      expect((await SL.sourceLines(db, { title: "ت", from: D4, to: D4, codes: ["4", "5", "6", "7"], excludeCodes: xc, vehicleId: v.id, mode: "net", sign: -1, noClose: true })).value).toBe(700);
      const href = SL.sourceHref({ title: "ت", to: D4, codes: ["5"], excludeCodes: xc, mode: "net", sign: 1 });
      expect(SL.parseSource(Object.fromEntries(new URL(href, "http://x").searchParams), D4).excludeCodes).toEqual(xc);
    });

    it("مصدر الرقم: مجموع القيود أو المستندات بنفس شروط الرقم يساوي ما في اللوحة والتقارير، والرابط يُقرأ كما كُتب", async () => {
      const R = await import("@/lib/reports");
      const SL = await import("@/lib/source-lines");
      const { fleetProfitability } = R;
      const D3 = `${YEAR + 1}-11-22`;
      const from = `${YEAR + 1}-11-01`;
      const to = `${YEAR + 1}-11-30`;
      const v = await createVehicle(db, { plate: "م ص د 5512" });
      const drv = await createDriver(db, { nameAr: "سائق مصدر الرقم" });
      await assignVehicle(db, { vehicleId: v.id, driverId: drv.id, fromDate: from });
      const cust = await createParty(db, { nameAr: "عميل مصدر الرقم", roles: ["customer"] });
      const post = (lines: Parameters<typeof createJournalEntry>[1]["lines"]) => createJournalEntry(db, { entryDate: D3, post: true, lines });
      await post([{ accountId: acc["110101"], debit: 2000 }, { accountId: acc["4101"], credit: 2000, costCenterId: v.costCenterId }]);
      await post([{ accountId: acc["5101"], debit: 450, costCenterId: v.costCenterId }, { accountId: acc["110101"], credit: 450 }]);
      await post([{ accountId: acc["6105"], debit: 90, costCenterId: v.costCenterId }, { accountId: acc["110101"], credit: 90 }]);
      const inv = await createDirectInvoice(db, { customerId: cust.id, invoiceDate: D3, dueDate: D3, currencyCode: "SAR", lines: [{ description: "نقل", quantity: 1, unitPrice: 800, discountPercent: 0, amount: 800, vatRate: 15, vatAmount: 120, taxCodeId: null, accountId: acc["4101"], costCenterId: v.costCenterId }] });
      await issueInvoice(db, inv.id);
      const val = async (f: Omit<import("@/lib/source-lines").SourceFilter, "title" | "mode" | "sign"> & { mode?: "net" | "bal"; sign?: 1 | -1 }) =>
        (await SL.sourceLines(db, { title: "اختبار", mode: "net", sign: 1, ...f })).value;

      // ربحية المركبة: كل خانة = قيودها على مركز تكلفتها
      const fp = (await fleetProfitability(db, { from, to, by: "vehicle", id: v.id })).rows[0];
      expect(await val({ from, to, codes: ["4"], vehicleId: v.id, sign: -1, noClose: true })).toBe(fp.revenue);
      expect(await val({ from, to, codes: ["=5101"], vehicleId: v.id, noClose: true })).toBe(fp.direct["5101"]);
      expect(await val({ from, to, codes: ["6", "7"], vehicleId: v.id, noClose: true })).toBe(fp.otherTotal);
      expect(await val({ from, to, codes: ["4", "5", "6", "7"], vehicleId: v.id, sign: -1, noClose: true })).toBe(fp.profit);
      // السائق بالإسناد في تاريخ القيد كما في التقرير
      const fd = (await fleetProfitability(db, { from, to, by: "driver", id: drv.id })).rows[0];
      expect(await val({ from, to, codes: ["4", "5", "6", "7"], driverId: drv.id, fleet: "d", sign: -1, noClose: true })).toBe(fd.profit);
      // مجموع كل المركبات = مجموع صفوف التقرير
      const all = (await fleetProfitability(db, { from, to, by: "vehicle" })).rows;
      expect(await val({ from, to, codes: ["4"], fleet: "v", sign: -1, noClose: true })).toBeCloseTo(all.reduce((a, r) => a + r.revenue, 0), 2);

      // قائمة الدخل: كل حساب ومجموع ومجمل الربح
      const is = await R.incomeStatement(db, { from, to });
      const rev = is.sections.find((x) => x.key === "revenue")!;
      expect(await val({ from, to, codes: ["4101"], sign: -1, noClose: true })).toBe(rev.lines.find((l) => l.code === "4101")!.current);
      expect(await val({ from, to, codes: ["4", "5"], sign: -1, noClose: true })).toBe(is.current.gross);

      // المركز المالي: رصيد العملاء في التاريخ، والجهة 0 = السطور المربوطة بجهة
      const pb = (await R.partyBalances(db, { side: "customer", from, to })).find((x) => x.id === cust.id)!;
      expect(await val({ to, codes: ["=1103"], partyId: cust.id, mode: "bal" })).toBe(pb.closing);
      expect(await val({ from, to, codes: ["=1103"], partyId: cust.id, side: "d" })).toBe(pb.debit);
      const allCust = await R.partyBalances(db, { side: "customer", from, to });
      expect(await val({ to, codes: ["=1103"], partyId: 0, mode: "bal" })).toBeCloseTo(allCust.reduce((a, r) => a + r.closing, 0), 2);

      // التدفق النقدي: الطرف المقابل للصناديق والبنوك
      const cf = await cashFlow(db, from, to);
      const codes = cf.sections.flatMap((x) => x.items.flatMap((l) => l.codes));
      expect(await val({ from, to, codes, touch: ["1101", "1102"], side: "c", sign: -1, noClose: true })).toBeCloseTo(cf.inflow, 2);
      expect(await val({ from, to, codes, touch: ["1101", "1102"], side: "d", noClose: true })).toBeCloseTo(cf.outflow, 2);

      // أعمار الديون وأكبر العملاء من المستندات نفسها
      const docs = await SL.sourceDocs(db, { title: "فواتير", to: D3, doc: "open", partyId: cust.id, mode: "net", sign: 1 });
      expect(docs.map((d) => d.amount)).toEqual([920]);
      expect(docs[0].href).toBe(`/invoices/${inv.id}`);
      const invs = await SL.sourceDocs(db, { title: "فواتير", from, to, doc: "inv", partyId: cust.id, mode: "net", sign: 1 });
      expect(invs.reduce((a, d) => a + d.amount, 0)).toBe(800);
      // خانات الإقرار من الفواتير والإشعارات معاً (كان نوع الإشعار يوقف الاستعلام: سجل أخطاء شركة 101، 2026-12-03)
      const vatIn = await SL.sourceDocs(db, { title: "مبيعات", from, to, doc: "vat_sales", tax: "standard", dir: "in", partyId: cust.id, mode: "net", sign: 1 });
      expect(vatIn.filter((d) => d.href === `/invoices/${inv.id}`).map((d) => d.amount)).toEqual([800]);
      await SL.sourceDocs(db, { title: "مبيعات", from, to, doc: "vat_sales", tax: "zero", dir: "out", mode: "net", sign: 1 });

      // الرابط يُقرأ كما كُتب، والقيم الغريبة تُهمل
      const href = SL.sourceHref({ title: "إيراد م", from, to, codes: ["4", "=5101"], costCenterId: 0, partyId: 0, driverId: 0, fleet: "d", touch: ["1101"], side: "c", noClose: true, mode: "bal", sign: -1, expected: 12.5 });
      const back = SL.parseSource(Object.fromEntries(new URL(href, "http://x").searchParams), D3);
      expect(back).toMatchObject({ title: "إيراد م", from, to, codes: ["4", "=5101"], costCenterId: 0, partyId: 0, driverId: 0, fleet: "d", touch: ["1101"], side: "c", noClose: true, mode: "bal", sign: -1, expected: 12.5 });
      expect(SL.parseSource({ c: "4;drop table", from: "x", veh: "-3" }, D3)).toMatchObject({ codes: [], from: undefined, vehicleId: undefined, to: D3 });
    });

    it("جدول أقساط الدائنين: توليد ولصق، تكلفة التمويل يوم الاستحقاق، سداد كامل وجزئي ومبكر، الفرق مع الرصيد، وإعادة تصنيف 2201 (ملاحظة التشغيل 16)", async () => {
      const ins = await import("@/lib/installments");
      const sched = await import("@/lib/installment-schedule");
      const Y = YEAR + 1;
      // التوليد: يوم 31 في فبراير يصبح آخر يوم، والأصل = القسط − التكلفة
      const gen = sched.generateSchedule({ firstDate: `${Y}-01-31`, count: 3, amount: 1100, cost: 100 });
      expect(gen.map((r) => [r.dueDate, r.principal, r.cost])).toEqual([[`${Y}-01-31`, 1000, 100], [`${Y}-02-28`, 1000, 100], [`${Y}-03-31`, 1000, 100]]);
      // اللصق من Excel: عناوين تُتجاهل، والتاريخ بصيغة يوم/شهر، والخطأ برقم صفه
      const pasted = sched.parsePastedSchedule(`التاريخ\tالأصل\tالتكلفة\n05/04/${Y}\t2,000\t150\nأمس\t10\n`);
      expect(pasted.rows).toEqual([{ dueDate: `${Y}-04-05`, principal: 2000, cost: 150 }]);
      expect(pasted.errors).toEqual(["الصف 3: «أمس» ليس تاريخاً"]);
      expect([sched.installmentStage(`${Y}-05-10`, `${Y}-05-06`), sched.installmentStage(`${Y}-05-10`, `${Y}-05-07`), sched.installmentStage(`${Y}-05-10`, `${Y}-05-10`), sched.installmentStage(`${Y}-05-10`, `${Y}-05-18`)]).toEqual([null, "b3", "x0", "x1"]);

      // قرض طويل الأجل 2201 على مركبة: الدين مقيد من قبل (استلام القرض 3000)
      const v = await createVehicle(db, { plate: "ق س ط 5511" });
      await createJournalEntry(db, { entryDate: `${Y}-01-01`, post: true, lines: [{ accountId: acc["110101"], debit: 3000 }, { accountId: acc["2201"], credit: 3000 }] });
      await expect(ins.createInstallmentPlan(db, { name: "قرض", accountId: acc["5101"], rows: gen })).rejects.toThrow("من الالتزامات");
      const plan = await ins.createInstallmentPlan(db, { name: "قرض البنك", accountId: acc["2201"], vehicleId: v.id, rows: gen });
      let d = (await ins.installmentPlan(db, plan.id, `${Y}-01-15`))!;
      expect([d.balance, d.owed, d.difference, d.remaining]).toEqual([3000, 3000, 0, 3300]);

      // يوم الاستحقاق: التكلفة تُقيد ولو لم يُسدد (مدين 7101 على مركز المركبة)
      expect((await ins.accrueDueCosts(db, `${Y}-01-31`)).done).toBeGreaterThanOrEqual(1);
      d = (await ins.installmentPlan(db, plan.id, `${Y}-02-01`))!;
      expect([d.items[0].accrued, d.items[0].state, d.balance, d.owed, d.difference]).toEqual([true, "overdue", 3100, 3100, 0]);
      const [costLine] = await db.select().from(s.journalLines).where(and(eq(s.journalLines.entryId, d.items[0].costEntryId!), eq(s.journalLines.accountId, acc["7101"])));
      expect([Number(costLine.debit), costLine.costCenterId]).toEqual([100, v.costCenterId]);
      // التنبيه: المتأخر يُرسل مرة واحدة فقط لنفس المرحلة
      const sent = await ins.sendInstallmentAlerts(db, `${Y}-02-01`);
      expect(sent.installments).toBe(1);
      expect((await ins.sendInstallmentAlerts(db, `${Y}-02-01`)).installments).toBe(0);
      expect((await alertCounts(db, `${Y}-02-01`)).installmentsOverdue).toBe(1);

      // سداد جزئي يبقى باقيه على القسط، ثم الباقي
      const cash = acc["110101"];
      await expect(ins.payInstallment(db, { installmentId: d.items[0].id, amount: 2000, cashAccountId: cash, date: `${Y}-02-02` })).rejects.toThrow("الباقي من القسط");
      const p1 = await ins.payInstallment(db, { installmentId: d.items[0].id, amount: 600, cashAccountId: cash, date: `${Y}-02-02` });
      expect(p1.remaining).toBe(500);
      const [pv] = await db.select().from(s.payments).where(eq(s.payments.id, p1.id));
      expect([pv.kind, pv.status, pv.debitAccountId]).toEqual(["installment", "posted", acc["2201"]]);
      await ins.payInstallment(db, { installmentId: d.items[0].id, cashAccountId: cash, date: `${Y}-02-03` });
      d = (await ins.installmentPlan(db, plan.id, `${Y}-02-03`))!;
      expect([d.items[0].state, d.balance, d.owed, d.difference]).toEqual(["paid", 2000, 2000, 0]);
      // إرجاع سند القسط العادي يعيده مستحقاً
      await revertPayment(db, p1.id);
      expect((await ins.installmentPlan(db, plan.id, `${Y}-02-03`))!.items[0].remaining).toBe(600);
      await postPayment(db, p1.id);

      // سداد قبل الاستحقاق: التكلفة تُقيد بتاريخ السداد
      await ins.payInstallment(db, { installmentId: d.items[1].id, cashAccountId: cash, date: `${Y}-02-10` });
      const [e2] = await db.select().from(s.journalEntries).where(eq(s.journalEntries.id, (await db.select().from(s.installments).where(eq(s.installments.id, d.items[1].id)))[0].costEntryId!));
      expect(e2.entryDate).toBe(`${Y}-02-10`);

      // إعادة تصنيف الجزء المتداول: كل الباقي (1000) خلال 12 شهراً، بقيد يُعكس اليوم التالي
      const rc = await ins.reclassifyCurrentPortion(db, { planId: plan.id, date: `${Y}-02-28` });
      expect(rc.amount).toBe(1000);
      await expect(ins.reclassifyCurrentPortion(db, { planId: plan.id, date: `${Y}-02-28` })).rejects.toThrow("أُعيد التصنيف");
      const [rcLine] = await db.select().from(s.journalLines).where(and(eq(s.journalLines.entryId, rc.entry.id), eq(s.journalLines.accountId, acc["2114"])));
      expect(Number(rcLine.credit)).toBe(1000);
      expect((await db.select().from(s.journalEntries).where(eq(s.journalEntries.id, rc.reversal.id)))[0].entryDate).toBe(`${Y}-03-01`);
      expect((await ins.installmentPlan(db, plan.id, `${Y}-03-02`))!.difference).toBe(0);
      await ins.undoReclassification(db, plan.id, `${Y}-02-28`);
      expect(await ins.reclassEntries(db, plan.id)).toHaveLength(0);

      // السداد المبكر: الدائن يطلب 1050 عن باقٍ 1000 (قبل تكلفة القسط الثالث) → 50 على 7101، والقسط يُقفل
      const po = await ins.payoffPlan(db, { planId: plan.id, amount: 1050, cashAccountId: cash, date: `${Y}-03-05` });
      expect([po.owed, po.diff, po.cancelled]).toEqual([1000, 50, 1]);
      d = (await ins.installmentPlan(db, plan.id, `${Y}-03-05`))!;
      expect([d.status, d.balance, d.remaining, d.items[2].state]).toEqual(["settled", 0, 0, "settled"]);
      await expect(revertPayment(db, po.payment.id)).rejects.toThrow("سند سداد مبكر");
      // الجدول المسدد لا يقيد تكلفة أقساطه الملغاة
      expect((await ins.accrueDueCosts(db, `${Y}-04-30`, { planId: plan.id })).done).toBe(0);
      await ins.undoPayoff(db, plan.id);
      d = (await ins.installmentPlan(db, plan.id, `${Y}-03-05`))!;
      expect([d.status, d.balance, d.items[2].state, d.difference]).toEqual(["active", 1000, "due", 0]);
      expect(await db.select().from(s.payments).where(eq(s.payments.id, po.payment.id))).toHaveLength(0);

      // تعديل قسط لم يُسدد، والحذف ممنوع ما دام عليه سداد
      await ins.updateInstallment(db, { id: d.items[2].id, dueDate: `${Y}-04-15`, principal: 1000, cost: 80 });
      expect((await ins.installmentPlan(db, plan.id, `${Y}-03-05`))!.items[2].total).toBe(1080);
      await expect(ins.updateInstallment(db, { id: d.items[0].id, dueDate: `${Y}-01-31`, principal: 900, cost: 100 })).rejects.toThrow("عليه سداد");
      await expect(ins.deleteInstallmentPlan(db, plan.id, { reason: "خطأ" })).rejects.toThrow("سندات سداد");

      // دين لمورد على 2101 دون تكلفة: الرصيد للجهة نفسها، والفرق يظهر إن لم يُقيد الدين
      const sup = await createParty(db, { nameAr: "دائن الأقساط", roles: ["supplier"] });
      const sp = await ins.createInstallmentPlan(db, { name: "أقساط المورد", accountId: acc["2101"], partyId: sup.id, rows: [{ dueDate: `${Y}-06-01`, principal: 500, cost: 0 }] });
      const sd = (await ins.installmentPlan(db, sp.id, `${Y}-05-01`))!;
      expect([sd.balance, sd.owed, sd.difference]).toEqual([0, 500, -500]);
      await ins.deleteInstallmentPlan(db, sp.id, { reason: "تجربة" });
      expect(await ins.installmentPlan(db, sp.id)).toBeNull();
    });

    it("فاتورة بمصاريف العميل وحدها دون بنود تُقبل وتصدر (ملاحظة التشغيل 15)", async () => {
      const { addInvoiceChargesTx } = await import("@/lib/invoices");
      const [customs] = await db.select().from(s.chargeTypes).where(eq(s.chargeTypes.nameAr, "رسوم جمركية باسم العميل"));
      const head = { customerId, invoiceDate: D, dueDate: D, currencyCode: "SAR", lines: [] };
      await expect(createDirectInvoice(db, head)).rejects.toThrow("بلا بنود");
      const inv = await db.transaction(async (tx) => {
        const saved = await createDirectInvoice(tx as unknown as Db, { ...head, hasCharges: true });
        await addInvoiceChargesTx(tx, saved.id, [{ chargeTypeId: customs.id, amount: 600, payer: "cash", cashAccountId: acc["110101"] }]);
        return saved;
      });
      // تعديلها دون بنود يبقى مقبولاً لأن فيها مصروفاً
      await updateDirectInvoice(db, inv.id, head);
      const entry = await issueInvoice(db, inv.id);
      const il = await entryLines(entry.id);
      expect(il.find((l) => l.code === "1114")?.credit).toBe(600);
      expect(il.filter((l) => l.code === "1103").reduce((a, l) => a + l.debit, 0)).toBe(600);
    });

    it("الفاتورة المباشرة دون شحنة: نفس قسم مصاريف العميل، قيد 1114 عند الحفظ، سطر مستقل يُقفله عند الإصدار", async () => {
      const { addInvoiceCharges, removeInvoiceLine } = await import("@/lib/invoices");
      const [customs] = await db.select().from(s.chargeTypes).where(eq(s.chargeTypes.nameAr, "رسوم جمركية باسم العميل"));
      const [clearing] = await db.insert(s.chargeTypes).values({ nameAr: "أجور تخليص مستردة" }).returning();
      const vat = await tax("VAT15-OUT");
      const line = { description: "نقل خاص", quantity: 1, unitPrice: 1000, discountPercent: 0, amount: 1000, vatRate: 15, vatAmount: 150, taxCodeId: vat.id, accountId: acc["4101"], costCenterId: null };
      const head = { customerId, invoiceDate: D, dueDate: D, currencyCode: "SAR", lines: [line] };
      const inv = await createDirectInvoice(db, head);
      // في الفاتورة المباشرة الصف بلا شحنة مقبول (المصروف على الفاتورة نفسها)
      expect(parseChargeRows(JSON.stringify([{ chargeTypeId: String(customs.id), amount: "200", payer: "cash", cashAccountId: String(acc["110101"]) }]), undefined, { invoiceLevel: true })[0].waybillId).toBe(0);
      expect(() => parseChargeRows(JSON.stringify([{ chargeTypeId: String(customs.id), amount: "200", payer: "cash", cashAccountId: String(acc["110101"]) }]))).toThrow("اختر الشحنة");
      // ما دفعه السائق لا يُكتب يدوياً، والخطأ لا يترك شيئاً
      await expect(
        addInvoiceCharges(db, inv.id, [
          { chargeTypeId: customs.id, amount: 200, payer: "cash", cashAccountId: acc["110101"] },
          { chargeTypeId: clearing.id, amount: 100, payer: "driver_custody" },
        ]),
      ).rejects.toThrow("من إيصاله");
      expect(await db.select().from(s.waybillExpenses).where(eq(s.waybillExpenses.invoiceId, inv.id))).toHaveLength(0);

      await addInvoiceCharges(db, inv.id, [
        { chargeTypeId: customs.id, amount: 200, payer: "cash", cashAccountId: acc["110101"], note: "بيان 55" },
        { chargeTypeId: clearing.id, amount: 100, payer: "cash", cashAccountId: acc["110101"] },
      ]);
      const expenseLines = async (id = inv.id) => (await db.select().from(s.salesInvoiceLines).where(eq(s.salesInvoiceLines.invoiceId, id))).filter((l) => l.kind === "expense").sort((a, b) => a.lineNo - b.lineNo);
      // الرسوم باسم العميل «غير خاضع»، والأجور بضريبة البند الأول
      expect((await expenseLines()).map((l) => [Number(l.amount), Number(l.vatAmount), Number(l.costAmount)])).toEqual([
        [200, 0, 200],
        [100, 15, 100],
      ]);
      const charges = await db.select().from(s.waybillExpenses).where(eq(s.waybillExpenses.invoiceId, inv.id));
      const jl = await entryLines(charges[0].journalEntryId!);
      expect(jl.find((l) => l.code === "1114")?.debit).toBe(200);
      expect(jl.find((l) => l.code === "110101")?.credit).toBe(200);
      expect((await unbilledCharges(db)).filter((r) => r.invoiceId === inv.id).map((r) => r.waybill)).toEqual([inv.number, inv.number]);

      // التعديل يبقي المصاريف، ولا يثبّت العميل لأنها ليست شحنات
      const other = (await createParty(db, { nameAr: "عميل الفاتورة المباشرة", roles: ["customer"] })).id;
      await updateDirectInvoice(db, inv.id, { ...head, customerId: other, lines: [{ ...line, amount: 1200, unitPrice: 1200, vatAmount: 180 }] });
      expect((await expenseLines()).map((l) => Number(l.amount))).toEqual([200, 100]);

      // حذف سطر المصروف يحذفه مع قيده
      await removeInvoiceLine(db, inv.id, (await expenseLines())[1].id);
      expect(await db.select().from(s.journalEntries).where(eq(s.journalEntries.id, charges.find((c) => c.chargeTypeId === clearing.id)!.journalEntryId!))).toHaveLength(0);

      // الإصدار: مدين العميل، ودائن 1114 بالمدفوع
      const entry = await issueInvoice(db, inv.id);
      const il = await entryLines(entry.id);
      expect(il.find((l) => l.code === "1114")?.credit).toBe(200);
      expect(il.filter((l) => l.code === "1103").reduce((a, l) => a + l.debit, 0)).toBe(1200 + 180 + 200);
      expect((await unbilledCharges(db)).some((r) => r.invoiceId === inv.id)).toBe(false);
      await expect(addInvoiceCharges(db, inv.id, [{ chargeTypeId: customs.id, amount: 5, payer: "cash", cashAccountId: acc["110101"] }])).rejects.toThrow("إشعار مدين");

      // حذف مسودة بمصروف يحذف المصروف وقيده، فلا يبقى شيء على 1114
      const draft = await createDirectInvoice(db, head);
      await addInvoiceCharges(db, draft.id, [{ chargeTypeId: customs.id, amount: 70, payer: "cash", cashAccountId: acc["110101"] }]);
      const [c] = await db.select().from(s.waybillExpenses).where(eq(s.waybillExpenses.invoiceId, draft.id));
      await deleteInvoice(db, draft.id, { reason: "تجربة" });
      expect(await db.select().from(s.waybillExpenses).where(eq(s.waybillExpenses.id, c.id))).toHaveLength(0);
      expect(await db.select().from(s.journalEntries).where(eq(s.journalEntries.id, c.journalEntryId!))).toHaveLength(0);
    });

    it("فاتورة المورد بالاحتساب العكسي: المورد بالصافي، والضريبة مدين 1108 ودائن 2109؛ والإشعار يحفظ نوع الضريبة", async () => {
      const supplier = (await createParty(db, { nameAr: "مورد خارجي", roles: ["supplier"] })).id;
      const [admin] = await db.select().from(s.accounts).where(and(eq(s.accounts.type, "expense"), eq(s.accounts.isPostable, true), eq(s.accounts.requiresCostCenter, false), sql`${s.accounts.code} like '6%'`)).limit(1);
      const reverse = await tax("REVERSE");
      const pi = await createPurchaseInvoice(db, { supplierId: supplier, supplierInvoiceNo: "RC-1", invoiceDate: D, lines: [{ accountId: admin.id, description: "اشتراك برنامج", amount: 1000, taxCodeId: reverse.id }], post: true });
      expect([Number(pi.subtotal), Number(pi.vatTotal), Number(pi.total)]).toEqual([1000, 0, 1000]);
      const [posted] = await db.select().from(s.purchaseInvoices).where(eq(s.purchaseInvoices.id, pi.id));
      const jl = await entryLines(posted.journalEntryId!);
      expect(jl.find((l) => l.code === "1108")).toMatchObject({ debit: 150, tax: reverse.id });
      expect(jl.find((l) => l.code === "2109")).toMatchObject({ credit: 150, tax: reverse.id });
      expect(jl.filter((l) => l.credit > 0 && l.code !== "2109").reduce((a, l) => a + l.credit, 0)).toBe(1000);
      await expect(createPurchaseInvoice(db, { supplierId: supplier, supplierInvoiceNo: "RC-2", invoiceDate: D, lines: [{ accountId: admin.id, description: "x", amount: 1, taxCodeId: (await tax("VAT15-OUT")).id }] })).rejects.toThrow("ليس من ضرائب المشتريات");
      const v = await vatReturn(db, D, D);
      expect(v.purchases.find((b) => b.behavior === "reverse")).toMatchObject({ amount: 1000, vat: 150 });

      const [revenue] = await db.select().from(s.accounts).where(eq(s.accounts.code, "4102"));
      const note = await createNote(db, { kind: "sales_debit", noteDate: D, partyId: customerId, reason: "رسوم إضافية", lines: [{ description: "انتظار", accountId: revenue.id, amount: 100, vatRate: 15, taxCodeId: (await tax("ZERO")).id }], post: true });
      const [nl] = await db.select().from(s.adjustmentNoteLines).where(eq(s.adjustmentNoteLines.noteId, note.id));
      expect([nl.taxCodeId, Number(nl.vatRate), Number(nl.vatAmount)]).toEqual([(await tax("ZERO")).id, 0, 0]);
      expect((await vatReturn(db, D, D)).sales.find((b) => b.behavior === "zero")?.adjust).toBe(100);
    });
    it("الاستيراد الجماعي: الشحنة بكل حقولها وثلاثة مصاريف على العميل، والفاتورة برقم الشحنة وبرحلتها ومصاريفها", async () => {
      const broker = await createParty(db, { nameAr: "مخلص الاستيراد", roles: ["customs_broker"] });
      const base = { date: D, customer: "شركة الكثبان", from: "تبوك", to: "حائل", vehicle: "ك ث ب 4411", shipper: "مرسل الملف", consignee: "مستلم الملف", amount: "1000" };
      const rows = [
        {
          ...base,
          commission: "150",
          tripCustody: "400",
          deliveryAddress: "حائل الصناعية",
          deliveryNote: "DN-77",
          customs: "CUS-88",
          comp3: "انتظار",
          comp3Qty: "2",
          comp3Price: "50",
          charge1: "رسوم جمركية باسم العميل",
          charge1Amount: "350",
          charge1Payer: "الشركة",
          charge1From: "110101",
          // الدافع الفارغ يُعرف من الاسم
          charge2: "انتظار",
          charge2Amount: "25",
          charge2From: "مخلص الاستيراد",
        },
        { ...base, shipper: "مرسل مرفوض", charge1: "انتظار", charge1Amount: "10", charge1Payer: "السائق", charge1From: "110101" },
        { ...base, shipper: "مرسل مرفوض", charge1: "انتظار", charge1Amount: "10", charge1From: "4101" },
        { ...base, shipper: "مرسل مرفوض", charge1: "نوع غير موجود", charge1Amount: "10", charge1From: "110101", charge2Amount: "" },
      ].map((values, i) => ({ row: i + 5, values: values as Record<string, string> }));
      const report = await runImport(db, IMPORT_SPECS.waybills, rows, { dryRun: false });
      expect(report).toMatchObject({ total: 4, ok: 1 });
      expect(report.issues.map((i) => [i.rows[0], i.field])).toEqual([
        [6, "charge1Payer"],
        [7, "charge1From"],
        [8, "charge1"],
      ]);
      expect(report.issues[0].message).toContain("إيصاله");
      const [w] = await db.select().from(s.waybills).where(eq(s.waybills.shipper, "مرسل الملف"));
      expect([w.status, Number(w.amount), Number(w.driverCommission), Number(w.tripCustody), w.deliveryAddress, w.deliveryNoteNumber, w.customsDeclaration]).toEqual(["draft", 1100, 150, 400, "حائل الصناعية", "DN-77", "CUS-88"]);
      const charges = await db.select().from(s.waybillExpenses).where(eq(s.waybillExpenses.waybillId, w.id)).orderBy(s.waybillExpenses.id);
      expect(charges.map((c) => [c.billTo, c.payer, Number(c.amount), c.cashAccountId, c.partyId])).toEqual([
        ["customer", "cash", 350, acc["110101"], null],
        ["customer", "customs_broker", 25, null, broker.id],
      ]);
      // عند الاعتماد تُقيد على 1114
      const { entry } = await approveWaybill(db, w.id, { canOverride: true, overrideReason: "تجربة" });
      expect((await entryLines(entry!.id)).filter((l) => l.code === "1114").reduce((t, l) => t + l.debit, 0)).toBe(375);

      // الفاتورة: صف برقم الشحنة (دون سعر) وصف بند عادي ومصروف على الفاتورة
      const inv = (values: Record<string, string>, i: number) => ({ row: i + 5, values: { customer: "شركة الكثبان", currency: "SAR", invoiceDate: D, ...values } });
      const bad = await runImport(
        db,
        IMPORT_SPECS["sales-invoices"],
        [inv({ reference: "IMP-B1", waybill: w.number, unitPrice: "5" }, 0), inv({ reference: "IMP-B2", waybill: "WB-لا يوجد" }, 1), inv({ reference: "IMP-B3", waybill: w.number, tripVehicle: "ك ث ب 4411", tripFrom: "تبوك", tripTo: "حائل", tripShipper: "أ", tripConsignee: "ب" }, 2)],
        { dryRun: true },
      );
      expect(bad.issues.map((i) => i.message)).toEqual([expect.stringContaining("اترك الكمية والسعر"), expect.stringContaining("غير موجود"), expect.stringContaining("للفاتورة المباشرة فقط")]);
      const ok = await runImport(
        db,
        IMPORT_SPECS["sales-invoices"],
        [
          inv({ reference: "IMP-W1", waybill: w.number, charge1: "رسوم جمركية باسم العميل", charge1Amount: "60", charge1From: "مخلص الاستيراد" }, 0),
          inv({ reference: "IMP-W1", description: "تحميل إضافي", quantity: "1", unitPrice: "200", account: "4101" }, 1),
          inv({ reference: "IMP-T1", description: "نقل مباشر", quantity: "1", unitPrice: "900", account: "4101", tripVehicle: "ك ث ب 4411", tripFrom: "تبوك", tripTo: "حائل", tripShipper: "مرسل الرحلة", tripConsignee: "مستلم الرحلة", tripCustody: "100" }, 2),
        ],
        { dryRun: false },
      );
      expect(ok).toMatchObject({ total: 2, ok: 2, issues: [] });
      const [i1] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.reference, "IMP-W1"));
      const l1 = await db.select().from(s.salesInvoiceLines).where(eq(s.salesInvoiceLines.invoiceId, i1.id));
      expect(l1.filter((l) => l.kind === "waybill").map((l) => [l.waybillId, Number(l.amount)])).toEqual([[w.id, 1100]]);
      expect(l1.filter((l) => l.kind === "manual").map((l) => Number(l.amount))).toEqual([200]);
      // مصاريف الشحنة (375) ومصروف الفاتورة (60) كلها سطور تُقفل 1114
      expect(l1.filter((l) => l.kind === "expense").reduce((t, l) => t + Number(l.amount), 0)).toBe(435);
      const [invCharge] = await db.select().from(s.waybillExpenses).where(eq(s.waybillExpenses.invoiceId, i1.id));
      expect([Number(invCharge.amount), invCharge.payer, invCharge.partyId]).toEqual([60, "customs_broker", broker.id]);
      const [i2] = await db.select().from(s.salesInvoices).where(eq(s.salesInvoices.reference, "IMP-T1"));
      const [trip] = await db.select().from(s.waybills).where(eq(s.waybills.sourceInvoiceId, i2.id));
      expect([trip.vehicleId, trip.shipper, trip.consignee, Number(trip.tripCustody), trip.driverId]).toEqual([vehicle.id, "مرسل الرحلة", "مستلم الرحلة", 100, driverId]);
      // الشحنة نفسها لا تُفوتر مرتين
      const again = await runImport(db, IMPORT_SPECS["sales-invoices"], [inv({ reference: "IMP-W2", waybill: w.number }, 0)], { dryRun: true });
      expect(again.issues[0].message).toContain(`${w.number}: في الفاتورة `);
    });
  });

  describe("رحلة يبدؤها السائق (الخطوة 6)", () => {
    // قبل يومين من اليوم: الربط يعرض شحنات آخر 30 يوماً من وقت الطلب (كان تاريخاً ثابتاً فخرج من النافذة بعد 2026-12-05)
    const D = new Date(Date.now() - 2 * 86400_000).toISOString().slice(0, 10);
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    let customerId: number;
    let routeId: number;
    let userId: number;
    let me: NonNullable<Awaited<ReturnType<typeof driverForUser>>>;

    beforeAll(async () => {
      const [sa] = await db.select().from(s.locations).where(eq(s.locations.countryCode, "SA"));
      const a = await createLocation(db, { parentId: sa.id, nameAr: "ينبع" });
      const b = await createLocation(db, { parentId: sa.id, nameAr: "رابغ" });
      routeId = (await createRoute(db, { fromLocationId: a.id, toLocationId: b.id, distanceKm: 200, driverCommission: 90 })).id;
      customerId = (await createParty(db, { nameAr: "عميل رحلات السائق", roles: ["customer"] })).id;
      const c = await createContract(db, { customerId, number: "C-REQ", fromDate: `${YEAR}-01-01`, toDate: `${YEAR}-12-31` });
      await db.insert(s.contractRates).values({ contractId: c.id, method: "route_fixed", routeId, price: "2000" });
      await setContractStatus(db, c.id, "active");
      const v = await createVehicle(db, { plate: "ر ح ل 606", chassis: "CH-REQ", odometer: 50000 });
      const d = await createDriver(db, { nameAr: "سائق يبدأ الرحلة", mobile: "0555000606" });
      await assignVehicle(db, { vehicleId: v.id, driverId: d.id, fromDate: `${YEAR}-10-01` });
      userId = (await createDriverLogin(db, { driverId: d.id, login: "0555000606", password: "driver-pass-1" })).id;
      me = (await driverForUser(db, userId))!;
    });

    it("السائق يبدأ بصورة فاتورة الطرف الأول، ويسجل التحميل والتسليم، ويتراجع ويلغي قبل التحويل، بلا أي قيد", async () => {
      const entries = async () => (await db.select({ n: sql<number>`count(*)::int` }).from(s.journalEntries))[0].n;
      const before = await entries();
      await expect(startTripRequest(db, me, { photos: [], userId })).rejects.toThrow("إجبارية");
      await expect(startTripRequest(db, { ...me, vehicle: null }, { photos: [png], userId })).rejects.toThrow("مركبة");
      const r = await startTripRequest(db, me, { photos: [png, png], latitude: 24.7136, longitude: 46.6753, userId });
      expect([r.vehicleId, r.status, r.latitude]).toEqual([me.vehicle!.id, "pending", "24.713600"]);
      const ops = { isAdmin: false, rows: [{ entity: "waybills", action: "create", scope: "all" as const }] };
      expect((await officeEvents(db, ops, 1))[0]).toMatchObject({ href: `/waybills/driver-requests?open=${r.id}` });
      const pics = await listAttachments(db, "driver_trip_requests", [r.id]);
      expect(pics.map((p) => p.kind)).toEqual(["first_party_invoice", "first_party_invoice"]);

      await expect(recordRequestStage(db, me, r.id, "delivery", { photos: [png], userId })).rejects.toThrow("غير متاحة");
      await expect(recordRequestStage(db, me, r.id, "loading", { photos: [], userId })).rejects.toThrow("إجبارية");
      await recordRequestStage(db, me, r.id, "loading", { photos: [png], odometer: 50100, userId });
      expect((await driverTripRequest(db, me.id, r.id)).next).toBe("delivery");
      await undoRequestStage(db, me.id, r.id);
      expect((await driverTripRequest(db, me.id, r.id)).next).toBe("loading");
      await expect(driverTripRequest(db, me.id + 9999, r.id)).rejects.toThrow("ليست لك");

      const mistake = await startTripRequest(db, me, { photos: [png], userId });
      await cancelTripRequest(db, me.id, mistake.id);
      expect((await driverTripRequests(db, me.id)).map((x) => x.id)).toEqual([r.id]);
      await expect(recordRequestStage(db, me, mistake.id, "loading", { photos: [png], userId })).rejects.toThrow("أغلقها");
      expect(await entries()).toBe(before);
    });

    it("التحويل لشحنة جديدة ينقل المراحل والصور، وفاتورة الطرف الأول لا تظهر للعميل، ثم الاعتماد والفوترة كأي شحنة", async () => {
      const r = await startTripRequest(db, me, { photos: [png], userId });
      await recordRequestStage(db, me, r.id, "loading", { photos: [png], odometer: 50200, userId });
      await recordRequestStage(db, me, r.id, "delivery", { photos: [png, png], odometer: 50400, userId });
      const w = await db.transaction(async (tx) => {
        const { createWaybillTx } = await import("@/lib/waybills");
        const created = await createWaybillTx(tx, { waybillDate: D, customerId, routeId, shipper: "مصنع ينبع", consignee: "مستودع رابغ", vehicleId: me.vehicle!.id, driverId: me.id, userId });
        await convertTripRequestTx(tx, r.id, created.id, userId);
        return created;
      });
      const [row] = await db.select().from(s.waybills).where(eq(s.waybills.id, w.id));
      expect([row.status, row.odometerStart, row.odometerEnd, row.amount]).toEqual(["delivered", 50200, 50400, "2000.000"]);
      expect(row.notes).toContain("رحلة بدأها السائق");
      // تظهر في تطبيق السائق بمراحله، والطلب مغلق
      const d = await tripDetail(db, me.id, w.id);
      expect(d.stages.map((x) => x.stage)).toEqual(["loading", "delivery"]);
      expect((await driverTripRequests(db, me.id)).some((x) => x.id === r.id)).toBe(false);
      const [n] = await driverNotifications(db, me.id);
      expect(n).toMatchObject({ kind: "request_accepted", body: row.number, href: `/driver/trips/${w.id}` });
      const pics = await listAttachments(db, "waybills", [w.id]);
      expect(pics.map((p) => p.kind).sort()).toEqual(["first_party_invoice", "other", "pod", "pod"]);
      expect((await customerPhotos(db, [w.id])).map((p) => p.kind).sort()).toEqual(["other", "pod", "pod"]);
      await expect(linkTripRequest(db, r.id, w.id)).rejects.toThrow("مسبقاً");
      // ثم الدورة العادية: اعتماد (قيد التكلفة والعمولة) وفاتورة فورية (قيد الإيراد)
      await approveWaybill(db, w.id);
      const res = await invoiceWaybillsNow(db, [w.id], { invoiceDate: D });
      expect(res.issued).toHaveLength(1);
    });

    it("الربط بشحنة أنشأها المكتب لنفس السائق والمركبة، والرفض يصل للسائق بسببه", async () => {
      const office = await createWaybill(db, { waybillDate: D, customerId, routeId, shipper: "مصنع", consignee: "مستودع", vehicleId: me.vehicle!.id, driverId: me.id, userId });
      const r = await startTripRequest(db, me, { photos: [png], userId });
      await recordRequestStage(db, me, r.id, "loading", { photos: [png], userId });
      expect((await linkableWaybills(db, r.id)).map((x) => x.id)).toContain(office.id);
      const other = await createDriver(db, { nameAr: "سائق ثالث" });
      const v2 = await createVehicle(db, { plate: "ث ل ث 303", chassis: "CH-3", odometer: 1 });
      const foreign = await createWaybill(db, { waybillDate: D, customerId, routeId, shipper: "م", consignee: "م", vehicleId: v2.id, driverId: other.id, userId });
      await expect(linkTripRequest(db, r.id, foreign.id)).rejects.toThrow("لسائق آخر");
      await linkTripRequest(db, r.id, office.id, userId);
      const [row] = await db.select().from(s.waybills).where(eq(s.waybills.id, office.id));
      expect(row.status).toBe("in_transit");
      expect((await driverTrips(db, me.id, { open: true })).map((x) => x.id)).toContain(office.id);
      expect((await linkableWaybills(db, r.id)).map((x) => x.id)).not.toContain(office.id);

      const bad = await startTripRequest(db, me, { photos: [png], userId });
      await expect(rejectTripRequest(db, bad.id, " ")).rejects.toThrow("سبب");
      await rejectTripRequest(db, bad.id, "رحلة مكررة", userId);
      const [n] = await driverNotifications(db, me.id);
      expect(n).toMatchObject({ kind: "request_rejected", body: "رحلة مكررة" });
      expect((await driverTripRequests(db, me.id)).find((x) => x.id === bad.id)?.status).toBe("rejected");
      const { counts } = await listTripRequests(db);
      expect(counts.converted).toBe(2);
      expect(counts.rejected).toBe(1);
      expect(counts.cancelled).toBe(1);
    });
  });

  describe("تأكيد قبل الرصيد السالب والإشعار الزائد (ملاحظات العميل التجريبي 2026-11-30)", () => {
    it("سند صرف يجعل الصندوق بالسالب يُمنع من النافذة ولو بالموافقة (قرار أحمد 2026-12-01)، وبلا نافذة لا يتغير شيء", async () => {
      const box = await createCashAccount(db, { kind: "cash", nameAr: "صندوق فحص السالب", openingBalance: 100, openingDate: `${YEAR}-10-01` });
      const sup = await createParty(db, { nameAr: "مورد فحص السالب", roles: ["supplier"] });
      const pay = (amount: number) => createPayment(db, { paymentDate: `${YEAR}-10-02`, kind: "supplier", partyId: sup.id, amount, method: "cash", cashAccountId: box.id, post: true });
      await expect(withConfirmMode("ask", () => pay(150))).rejects.toThrow("لا يُحفظ دفع يجعل الصندوق أو البنك بالسالب");
      // رُفض كاملاً: لا سند ولا قيد
      const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(s.payments).where(eq(s.payments.partyId, sup.id));
      expect(n).toBe(0);
      // الصندوق يبقى موجباً فلا يُمنع، لكن المورد لا مستحق له فيُسأل عن الزيادة (2026-12-04)، و«نعم، احفظ» لا تتجاوز منع الصندوق
      await expect(withConfirmMode("ask", () => pay(60))).rejects.toThrow("زيادة على المستحق");
      await withConfirmMode("yes", () => pay(60));
      await expect(withConfirmMode("yes", () => pay(90))).rejects.not.toThrow(NEG_CONFIRM);
      await pay(100); // الشيتات والاستيراد دون وضع: كما كانت
      const opts = await accountPickOptions(db, [{ id: box.id, code: box.code, nameAr: box.nameAr }]);
      expect(opts[0].balance).toBe(-60);
    });

    it("عهدة سائق بالسالب لا تُسأل (صرف من جيبه)، وأرصدة كل حسابات 1105 تُعرض ومجموعها رصيد 1105", async () => {
      const rows = await custodyAccountBalances(db);
      const [{ total }] = (await db.execute(sql`select coalesce(sum(l.debit_base - l.credit_base), 0)::float8 as total from journal_lines l join journal_entries e on e.id = l.entry_id and e.status = 'posted' join accounts a on a.id = l.account_id where a.code like '1105%'`)) as unknown as { total: number }[];
      expect(Math.round(rows.reduce((t, r) => t + r.balance, 0) * 100) / 100).toBe(Math.round(Number(total) * 100) / 100);
    });
  });
  describe("ملاحظات العميل التجريبي النهائية (2026-12-01)", () => {
    it("حساب الذمة المختار في بطاقة المورد يغلب دوره (محطة وقود تُسجل فواتير ورشتها على 2101)", async () => {
      const p = await createParty(db, { nameAr: "محطة وورشة اختبار الذمة", roles: ["fuel_station", "supplier"] });
      const code = async () => (await db.select({ code: s.accounts.code }).from(s.accounts).where(eq(s.accounts.id, await payableAccountFor(db, p.id))))[0].code;
      expect(await code()).toBe("2103");
      await db.update(s.parties).set({ payableCode: "2101" }).where(eq(s.parties.id, p.id));
      expect(await code()).toBe("2101");
    });

    it("عمولة شهر بلا مسير تدخل المسير التالي «من أشهر سابقة» مرة واحدة، وما صُرف بسند لا يُصرف ثانية", async () => {
      const Y = YEAR;
      const [wb] = await db.select({ id: s.waybills.id }).from(s.waybills).limit(1);
      const credit = (driverAcc: number, date: string, amount: number) =>
        createJournalEntry(db, { entryDate: date, description: "عمولة", post: true, lines: [{ accountId: acc["110101"], debit: amount }, { accountId: driverAcc, credit: amount, waybillId: wb.id }] });
      const payAcc = async (driverId: number) => {
        const [x] = await db.select({ acc: s.employees.payableAccountId }).from(s.drivers).innerJoin(s.employees, eq(s.employees.id, s.drivers.employeeId)).where(eq(s.drivers.id, driverId));
        return x.acc!;
      };
      const d1 = { ...(await createDriver(db, { nameAr: "سائق العمولة المرحّلة" })) };
      const d2 = { ...(await createDriver(db, { nameAr: "سائق صُرفت عمولته بسند" })) };
      const a1 = await payAcc(d1.id);
      const a2 = await payAcc(d2.id);
      await credit(a1, `${Y}-09-15`, 520);
      await credit(a1, `${Y}-10-10`, 300);
      await credit(a2, `${Y}-09-15`, 200);
      // عمولة d2 لأكتوبر صُرفت نقداً خارج المسير
      await createJournalEntry(db, { entryDate: `${Y}-09-20`, description: "صرف عمولة", post: true, lines: [{ accountId: a2, debit: 200 }, { accountId: acc["110101"], credit: 200 }] });
      const lineOf = async (runId: number, driverId: number) => {
        const [dr] = await db.select().from(s.drivers).where(eq(s.drivers.id, driverId));
        const [l] = await db.select().from(s.payrollLines).where(and(eq(s.payrollLines.runId, runId), eq(s.payrollLines.employeeId, dr.employeeId)));
        return l;
      };
      const oct = await createPayrollRun(db, { month: `${Y}-10` });
      const l1 = await lineOf(oct.id, d1.id);
      expect([Number(l1.commissions), Number(l1.carriedCommissions)]).toEqual([820, 520]);
      const l2 = await lineOf(oct.id, d2.id);
      expect(Number(l2.carriedCommissions)).toBe(0);
      // المسير التالي لا يلتقطها مرة ثانية
      const [dec] = await db.select().from(s.payrollRuns).where(eq(s.payrollRuns.month, `${Y}-12-01`));
      if (dec?.status === "draft") {
        await refreshPayrollRun(db, dec.id);
        expect(Number((await lineOf(dec.id, d1.id)).commissions)).toBe(0);
      }

      // الصرف الجزئي: الباقي يبقى له في هذا المسير، ومن دخل مسيراً أحدث معتمداً يُصرف باقيه من هناك
      await approvePayrollRun(db, oct.id);
      const [d1r] = await db.select().from(s.drivers).where(eq(s.drivers.id, d1.id));
      const paid = await payPayrollEmployees(db, oct.id, { accountId: acc["110101"], paymentDate: `${Y}-10-28`, rows: [{ employeeId: d1r.employeeId, amount: 500 }] });
      const bal = await payrollRunBalances(db, oct.id);
      expect(bal.get(d1r.employeeId)).toMatchObject({ net: 820, due: 820, paid: 500, left: 320, carriedTo: null });
      const [nov] = await db.select().from(s.payrollRuns).where(eq(s.payrollRuns.month, `${Y}-11-01`));
      if (nov && nov.status !== "draft") {
        const inNov = new Set((await db.select({ e: s.payrollLines.employeeId }).from(s.payrollLines).where(eq(s.payrollLines.runId, nov.id))).map((x) => x.e));
        for (const b of bal.values()) if (inNov.has(b.employeeId)) expect([b.carriedTo?.id, b.left]).toEqual([nov.id, 0]);
        const other = [...bal.values()].find((b) => inNov.has(b.employeeId) && b.due > 0);
        if (other) await expect(payPayrollEmployees(db, oct.id, { accountId: acc["110101"], paymentDate: `${Y}-10-28`, rows: [{ employeeId: other.employeeId, amount: 1 }] })).rejects.toThrow("رُحّل");
      }
      await revertPayrollPayment(db, oct.id, paid.id);
      expect((await payrollRunBalances(db, oct.id)).get(d1r.employeeId)).toMatchObject({ paid: 0, left: 820 });
    });

    it("إنذار يُعتمد بعد اعتماد التقييم يعيد احتساب الدرجة ويكتب السبب، وإلغاؤه يعيدها", async () => {
      const emp = await createEmployee(db, { nameAr: "موظف التقييم اللاحق", hireDate: "2029-01-01", basicSalary: 4000 });
      const criteria = await hr.listCriteria(db, true);
      const ev = await hr.saveEvaluation(db, { employeeId: emp.id, month: "2030-10", scores: Object.fromEntries(criteria.map((c) => [String(c.id), 9])) });
      await hr.approveEvaluation(db, ev.id);
      const before = Number(ev.finalScore);
      const w = await hr.createHrAction(db, { kind: "warning", employeeId: emp.id, actionDate: "2030-10-20", points: 2, reason: "تأخير" });
      await hr.approveHrAction(db, w.id);
      let [row] = await db.select().from(s.evaluations).where(eq(s.evaluations.id, ev.id));
      expect([row.status, Number(row.finalScore), row.warnings]).toEqual(["approved", before - 2, 1]);
      expect(row.notes).toContain("أُعيد احتسابها بسبب إنذار لاحق");
      await hr.cancelHrAction(db, w.id);
      [row] = await db.select().from(s.evaluations).where(eq(s.evaluations.id, ev.id));
      expect(Number(row.finalScore)).toBe(before);
    });

    it("تقييم معتمد قديم لا يطابق إنذاراته يُصحَّح وحده عند فتح صفحة التقييم", async () => {
      const emp = await createEmployee(db, { nameAr: "موظف التقييم القديم", hireDate: "2029-01-01", basicSalary: 4000 });
      const criteria = await hr.listCriteria(db, true);
      const ev = await hr.saveEvaluation(db, { employeeId: emp.id, month: "2030-11", scores: Object.fromEntries(criteria.map((c) => [String(c.id), 9])) });
      await hr.approveEvaluation(db, ev.id);
      const before = Number(ev.finalScore);
      const w = await hr.createHrAction(db, { kind: "warning", employeeId: emp.id, actionDate: "2030-11-20", points: 2, reason: "تأخير" });
      await hr.approveHrAction(db, w.id);
      // كما في بيانات ما قبل التحديث: الإنذار معتمد والتقييم بدرجته القديمة
      await db.update(s.evaluations).set({ finalScore: String(before), warnings: 0, notes: null }).where(eq(s.evaluations.id, ev.id));
      await hr.syncApprovedEvaluations(db, "2030-11");
      const [row] = await db.select().from(s.evaluations).where(eq(s.evaluations.id, ev.id));
      expect([Number(row.finalScore), row.warnings]).toEqual([before - 2, 1]);
      expect(row.notes).toContain("أُعيد احتسابها");
      // مرة ثانية لا تغيّر شيئاً
      await hr.syncApprovedEvaluations(db, "2030-11");
      const [again] = await db.select().from(s.evaluations).where(eq(s.evaluations.id, ev.id));
      expect(Number(again.finalScore)).toBe(before - 2);
    });

    it("مراجعة بلاغ العطل واعتماده بوقتين وملاحظتين", async () => {
      const v = await createVehicle(db, { plate: "ع ط ل 4545", chassis: "CH-4545", odometer: 1 });
      const small = await createBreakdownRequest(db, { vehicleId: v.id, reportDate: "2030-10-01", description: "تسريب زيت", estimatedCost: 300 });
      const r1 = await reviewBreakdownRequest(db, small.id, { note: "تمت المعاينة" });
      expect(r1.status).toBe("approved");
      expect(r1.reviewNote).toBe("تمت المعاينة");
      expect(r1.reviewedAt).not.toBeNull();
      expect(r1.approvedAt).not.toBeNull();
      const big = await createBreakdownRequest(db, { vehicleId: v.id, reportDate: "2030-10-01", description: "محرك", estimatedCost: 50_000 });
      const r2 = await reviewBreakdownRequest(db, big.id, {});
      expect([r2.status, r2.approvedAt]).toEqual(["pending_approval", null]);
      await approveBreakdownRequest(db, big.id, undefined, "موافق");
      const [row] = await db.select().from(s.breakdownRequests).where(eq(s.breakdownRequests.id, big.id));
      expect(row.approvalNote).toBe("موافق");
      expect(row.approvedAt).not.toBeNull();
    });
  });

  describe("صور المركبات والسائقين وشريط الرئيسية (الهوية «الشكل ج» المرحلة 3)", () => {
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const form = (o: Record<string, string>) => {
      const f = new FormData();
      for (const [k, v] of Object.entries(o)) f.set(k, v);
      return f;
    };
    it("الصورة الجديدة تحل محل القديمة، والإزالة تعيد الافتراضية، والفارغ لا يغيّر شيئاً", async () => {
      const { entityPhotos, savePhotoFromForm } = await import("@/lib/photos");
      const [v] = await db.select({ id: s.vehicles.id }).from(s.vehicles).limit(1);
      await db.transaction((tx) => savePhotoFromForm(tx as never, { entity: "vehicles", entityId: v.id, data: form({ photo: png }), userId: undefined as never }));
      const first = (await entityPhotos(db, "vehicles", [v.id])).get(v.id);
      expect(first).toMatch(/^\/files\/\d+$/);
      await db.transaction((tx) => savePhotoFromForm(tx as never, { entity: "vehicles", entityId: v.id, data: form({ photo: png }), userId: undefined as never }));
      const second = (await entityPhotos(db, "vehicles", [v.id])).get(v.id);
      expect(second).not.toBe(first);
      const count = async () => (await db.select({ id: s.attachments.id }).from(s.attachments).where(and(eq(s.attachments.entity, "vehicles"), eq(s.attachments.entityId, v.id), eq(s.attachments.kind, "photo")))).length;
      expect(await count()).toBe(1);
      await db.transaction((tx) => savePhotoFromForm(tx as never, { entity: "vehicles", entityId: v.id, data: form({}), userId: undefined as never }));
      expect(await count()).toBe(1);
      await db.transaction((tx) => savePhotoFromForm(tx as never, { entity: "vehicles", entityId: v.id, data: form({ photoRemove: "1" }), userId: undefined as never }));
      expect(await count()).toBe(0);
      await expect(db.transaction((tx) => savePhotoFromForm(tx as never, { entity: "vehicles", entityId: v.id, data: form({ photo: "data:application/pdf;base64,AAAA" }), userId: undefined as never }))).rejects.toThrow("JPG");
    });
    it("صورة الفئة: المقطورة والسطحة، والدينا، والباقي صورة الشاحنة", async () => {
      const { vehicleCategoryPhoto } = await import("@/lib/photos");
      expect(vehicleCategoryPhoto("تريلا", false)).toBe("/images/vehicles/semi.webp");
      expect(vehicleCategoryPhoto(null, true)).toBe("/images/vehicles/flat.webp");
      expect(vehicleCategoryPhoto("سطحة", false)).toBe("/images/vehicles/flat.webp");
      expect(vehicleCategoryPhoto("دينا", false)).toBe("/images/vehicles/dyna.webp");
      expect(vehicleCategoryPhoto("فئة جديدة", false)).toBe("/images/vehicles/semi.webp");
    });
  });

  describe("حساب بند المصروف (ملف المختبر 2026-12-08، البند 10)", () => {
    it("حسابات النظام لا تُختار، واسم الحساب المكرر يُرفض بذكر الموجود", async () => {
      for (const c of ["5102", "5103", "5110", "5111", "5113", "511001"]) expect(isSystemCostAccount(c)).toBe(true);
      for (const c of ["5101", "5104", "5108", "5115"]) expect(isSystemCostAccount(c)).toBe(false);
      const [a] = await db.select({ nameAr: s.accounts.nameAr, code: s.accounts.code }).from(s.accounts).where(eq(s.accounts.code, "5101"));
      await expect(assertNewAccountName(db, `  ${a.nameAr} `)).rejects.toThrow(new RegExp(`يوجد حساب بالاسم نفسه: ${a.code}`));
      await expect(assertNewAccountName(db, "حساب لا يوجد مثله أبداً")).resolves.toBeUndefined();
    });
  });

  describe("المطالبة المالية حسب العميل (قرار أحمد 2026-12-11)", () => {
    it("البنود المفتوحة بتعريف واحد، والحفظ دون قيد، ولا بند في مطالبتين، والتعديل نسخة جديدة، والرفض والإلغاء يحرران البند", async () => {
      const custs = (await db.execute(sql`select distinct customer_id as id from (
          select customer_id from sales_invoices where status = 'draft' or (status = 'issued' and paid_amount < total)
          union select customer_id from waybills where status = 'approved' and source_invoice_id is null) x`)) as unknown as { id: number }[];
      expect(custs.length).toBeGreaterThan(0);
      let unbilled = 0;
      let target = 0;
      for (const { id } of custs) {
        const o = await claimOpenItems(db, Number(id));
        if (!target && o.items.length >= 2) target = Number(id);
        for (const x of o.items) {
          expect(x.total).toBeCloseTo(x.amount + x.vat + x.charges.reduce((t, c) => t + c.total, 0), 2);
          if (x.kind === "invoice") expect(x.total).toBeGreaterThan(0);
        }
        // الفاتورة المسددة بالكامل والمستند بلا سعر لا يظهران
        expect(o.items.some((x) => o.unpriced.some((u) => u.number === x.number))).toBe(false);
        const t = claimTotals(o.items, o.credits);
        expect(t.due).toBeCloseTo(Math.max(0, t.gross - o.credits.unapplied - o.credits.advances), 2);
        unbilled += o.items.filter((x) => x.kind === "waybill").length + o.unpriced.filter((u) => u.kind === "waybill").length;
      }
      // الشحنات المعتمدة غير المفوترة = تعريف تنبيه الرئيسية نفسه
      const [{ n: dash }] = (await db.execute(sql`select count(*)::int as n from waybills w where w.status = 'approved' and w.source_invoice_id is null
          and not exists (select 1 from sales_invoice_lines l where l.waybill_id = w.id and l.kind = 'waybill')`)) as unknown as { n: number }[];
      expect(unbilled).toBe(dash);
      // الفاتورة الصادرة تظهر بباقيها
      const [inv] = (await db.execute(sql`select id, customer_id, (total - paid_amount) * exchange_rate as rest from sales_invoices where status = 'issued' and paid_amount < total limit 1`)) as unknown as { id: number; customer_id: number; rest: string }[];
      if (inv) {
        const o = await claimOpenItems(db, Number(inv.customer_id));
        expect(o.items.find((x) => x.kind === "invoice" && x.id === Number(inv.id))?.total).toBeCloseTo(Number(inv.rest), 2);
      }

      expect(target).toBeGreaterThan(0);
      const open0 = await claimOpenItems(db, target);
      const [k1, k2] = open0.items.map((x) => x.key);
      const [{ n: before }] = (await db.execute(sql`select count(*)::int as n from journal_entries`)) as unknown as { n: number }[];
      const c1 = await saveClaim(db, { customerId: target, keys: [k1], claimDate: `${YEAR}-12-11` });
      expect(c1.number).toMatch(/^CLM-/);
      expect(c1.status).toBe("sent");
      const [{ n: after }] = (await db.execute(sql`select count(*)::int as n from journal_entries`)) as unknown as { n: number }[];
      expect(after).toBe(before);
      // البند صار «طولب به» ولا يدخل مطالبة ثانية
      const it1 = (await claimOpenItems(db, target)).items.find((x) => x.key === k1)!;
      expect(it1.inClaim?.number).toBe(c1.number);
      await expect(saveClaim(db, { customerId: target, keys: [k1], claimDate: `${YEAR}-12-11` })).rejects.toThrow(/ضمن المطالبة/);
      const c2 = await saveClaim(db, { customerId: target, keys: [k2], claimDate: `${YEAR}-12-11` });
      // التعديل: نسخة جديدة تحل محل الأولى، ولا تأخذ بنداً في مطالبة مفتوحة أخرى
      await expect(saveClaim(db, { customerId: target, keys: [k1, k2], claimDate: `${YEAR}-12-11`, replaceId: c1.id })).rejects.toThrow(/ضمن المطالبة/);
      const c1b = await saveClaim(db, { customerId: target, keys: [k1], claimDate: `${YEAR}-12-11`, replaceId: c1.id });
      const hist = await customerClaimsHistory(db, target);
      expect(hist.find((h) => h.id === c1.id)?.status).toBe("replaced");
      expect(hist.find((h) => h.id === c1.id)?.replacedBy).toBe(c1b.number);
      await expect(saveClaim(db, { customerId: target, keys: [k1], claimDate: `${YEAR}-12-11`, replaceId: c1.id })).rejects.toThrow(/مستبدلة/);
      // رفض العميل لبند يحرره ويبقى سببه
      const item = hist.find((h) => h.id === c1b.id)!.items[0];
      await expect(rejectClaimItem(db, item.id, "  ")).rejects.toThrow(/سبب/);
      await rejectClaimItem(db, item.id, "السعر غير متفق عليه");
      const it1b = (await claimOpenItems(db, target)).items.find((x) => x.key === k1)!;
      expect(it1b.inClaim).toBeNull();
      expect(it1b.rejected?.rejectReason).toBe("السعر غير متفق عليه");
      // الإلغاء يحرر كل البنود
      await cancelClaim(db, c2.id);
      await expect(cancelClaim(db, c2.id)).rejects.toThrow(/ملغاة/);
      expect((await claimOpenItems(db, target)).items.find((x) => x.key === k2)!.inClaim).toBeNull();
      // العلامة على صفحة المستند، والمستبدلة لا تظهر
      const o1 = open0.items[0];
      const marks = await claimMarksForDoc(db, o1.kind === "waybill" ? { waybillId: o1.id } : { invoiceId: o1.id });
      expect(marks.map((m) => m.number)).toContain(c1b.number);
      expect(marks.map((m) => m.number)).not.toContain(c1.number);
      expect((await listClaims(db, target)).some((x) => x.c.id === c1b.id)).toBe(true);
      // البند يتبع شحنته: شحنة مطالب بها ثم دخلت مسودة فاتورة = المسودة مطالب بها
      const viaWb = open0.items.find((x) => x.kind !== "waybill" && x.waybillIds.length > 0);
      if (viaWb) {
        const c3 = await saveClaim(db, { customerId: target, keys: [viaWb.key], claimDate: `${YEAR}-12-11` });
        await db.update(s.customerClaimItems).set({ kind: "waybill", invoiceId: null }).where(eq(s.customerClaimItems.claimId, c3.id));
        expect((await claimOpenItems(db, target)).items.find((x) => x.key === viaWb.key)!.inClaim?.number).toBe(c3.number);
        await cancelClaim(db, c3.id);
      }
    });
  });
});
