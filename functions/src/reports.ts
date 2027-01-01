import { onCall } from "firebase-functions/v2/https";

import { caller, db, HttpsError, istDayKey, istStartOfDay, num, round2, str, ts } from "./common";
import {
  reportCashBankBook,
  reportEntryAuditLog,
  reportFinancialStatements,
  reportGstGovt,
  reportLedgerListwise,
  reportOutstanding,
} from "./reportAccounting";
import {
  reportProductLedger,
  reportPurchaseParty,
  reportPurchaseProdParty,
  reportPurchaseReturnParty,
  reportStockStatement,
} from "./reportPurchaseStock";
import {
  reportLegacyDoctorCommission,
  reportLegacyMrManufacturer,
  reportLegacySalesByDate,
  reportLegacyVisitSummary,
  reportMonthPartySale,
  reportMonthProdPartyFY,
  reportMonthSalesmanSale,
  reportNoBillParties,
  reportOutstandingCollection,
  reportProdPartyList,
  reportSaleReturnParty,
  reportSaleReturnProdParty,
  reportSalesmanCommission,
  reportSalesmanProductSale,
  reportSalesmanTopProducts,
  reportTaxCategoryPartySale,
} from "./reportSales";
import { ReportParams, ReportResult, SOLD_STATUSES } from "./reportUtils";

const ADMIN_ONLY_REPORTS = new Set<string>([
  "unregPartySale",
  "regPartySale",
  "purchaseParty",
  "purchaseProdParty",
  "purchaseReturnParty",
  "cashBook",
  "bankBook",
  "entryDetails",
  "billEditLog",
  "gstGovt",
  "financialStatements",
]);

type Builder = (p: ReportParams) => Promise<ReportResult>;

const builders: Record<string, Builder> = {
  // ---- New 27-report suite ----
  salesmanProductSale: reportSalesmanProductSale,               // #1
  monthPartySale: reportMonthPartySale,                         // #2
  monthSalesmanSale: reportMonthSalesmanSale,                   // #3
  unregPartySale: (p) => reportTaxCategoryPartySale(p, false),  // #4 (Admin Only)
  regPartySale: (p) => reportTaxCategoryPartySale(p, true),     // #5 (Admin Only)
  saleReturnProdParty: reportSaleReturnProdParty,               // #6
  saleReturnParty: reportSaleReturnParty,                       // #7
  purchaseParty: reportPurchaseParty,                           // #8 (Admin Only)
  purchaseProdParty: reportPurchaseProdParty,                   // #9 (Admin Only)
  purchaseReturnParty: reportPurchaseReturnParty,               // #10 (Admin Only)
  prodPartyList: reportProdPartyList,                           // #11
  monthProdPartyFY: reportMonthProdPartyFY,                     // #12
  salesmanCommission: reportSalesmanCommission,                 // #13
  salesmanTopProducts: reportSalesmanTopProducts,               // #14
  noBillParties: reportNoBillParties,                           // #15
  ledgerListwise: reportLedgerListwise,                         // #16
  cashBook: (p) => reportCashBankBook(p, "cash"),               // #17 (Admin Only)
  bankBook: (p) => reportCashBankBook(p, "bank"),               // #18 (Admin Only)
  stockSummary: (p) => reportStockStatement(p, false),          // #19
  stockBatchwise: (p) => reportStockStatement(p, true),         // #20
  productLedger: reportProductLedger,                           // #21
  partyOutstanding: (p) => reportOutstanding(p, false),         // #22
  salesmanOutstanding: (p) => reportOutstanding(p, true),       // #23
  entryDetails: (p) => reportEntryAuditLog(p, false),           // #24 (Admin Only)
  billEditLog: (p) => reportEntryAuditLog(p, true),             // #25 (Admin Only)
  gstGovt: reportGstGovt,                                       // #26 (Admin Only)
  financialStatements: reportFinancialStatements,               // #27 (Admin Only)

  // ---- Legacy Flutter App report aliases (kept compatible) ----
  salesByDate: reportLegacySalesByDate,
  partyProduct: reportProdPartyList,
  mrProduct: reportSalesmanProductSale,
  mrManufacturer: reportLegacyMrManufacturer,
  topProducts: reportSalesmanTopProducts,
  nonBilledParties: reportNoBillParties,
  doctorCommission: reportLegacyDoctorCommission,
  doctorIncentive: reportLegacyDoctorCommission,
  partyAnalysis: reportMonthPartySale,
  outstanding: (p) => reportOutstanding(p, true),
  outstandingCollection: reportOutstandingCollection,
  visitSummary: reportLegacyVisitSummary,
};

/** getReport({ type, from, to, ...filters }) — MRs are restricted to their own data & non-admin reports. */
export const getReport = onCall({ memory: "1GiB", timeoutSeconds: 120 }, async (req) => {
  const me = await caller(req);
  const d = (req.data ?? {}) as Record<string, unknown>;
  const type = str(d.type);
  const build = builders[type];
  if (!build) throw new HttpsError("invalid-argument", `Unknown report: ${type}`);
  if (ADMIN_ONLY_REPORTS.has(type) && !me.isAdmin) {
    throw new HttpsError("permission-denied", "This report is restricted to Admin only.");
  }

  const from = new Date(num(d.from, Date.now() - 30 * 864e5));
  const to = new Date(num(d.to, Date.now()));
  if (to.getTime() - from.getTime() > 400 * 864e5) {
    throw new HttpsError("invalid-argument", "Range too large (max ~13 months).");
  }

  const OUTSTANDING_REPORTS = new Set(["outstanding", "partyOutstanding", "salesmanOutstanding"]);
  let allowAllOutstanding = me.canSeeAll;
  if (!me.canSeeAll && OUTSTANDING_REPORTS.has(type)) {
    const scSnap = await db.doc("settings/saleControls").get();
    const mrRule = ((scSnap.data()?.mrRules ?? {}) as Record<string, any>)[me.uid] ?? {};
    if (mrRule.showAllOutstanding === true) allowAllOutstanding = true;
  }

  const params: ReportParams = {
    from,
    to,
    mrId: allowAllOutstanding ? (str(d.mrId) || undefined) : me.uid,
    manufacturer: str(d.manufacturer) || undefined,
    partyId: str(d.partyId) || undefined,
    supplierId: str(d.supplierId) || undefined,
    productId: str(d.productId) || undefined,
    bookId: str(d.bookId) || undefined,
    ledgerKind: str(d.ledgerKind) || undefined,
    ledgerId: str(d.ledgerId) || undefined,
    returnType: str(d.returnType) || undefined,
    bookType: str(d.bookType) || undefined,
    vouchType: str(d.vouchType) || undefined,
    entryType: str(d.entryType) || undefined,
    isCash: str(d.isCash) || undefined,
    subTab: str(d.subTab) || undefined,
    nonMovingOnly: d.nonMovingOnly === true,
    hideZeroStock: d.hideZeroStock === true,
    includeReturns: d.includeReturns === true,
    includeStockInPnl: d.includeStockInPnl === true,
    commPctOverride: d.commPctOverride != null && d.commPctOverride !== "" ? num(d.commPctOverride) : undefined,
    inactiveDays: d.inactiveDays != null && d.inactiveDays !== "" ? num(d.inactiveDays) : undefined,
    mobile: d.mobile === true,
  };

  return build(params);
});

/** Dashboard KPIs for the caller's scope. */
export const getDashboard = onCall(async (req) => {
  const me = await caller(req);
  const mrId = me.canSeeAll ? undefined : me.uid;
  const now = new Date();
  const todayStart = istStartOfDay(now);
  const todayKey = istDayKey(now);
  const monthKey = todayKey.slice(0, 7);
  const monthStart = new Date(Date.parse(todayKey.slice(0, 8) + "01T00:00:00Z") - 5.5 * 3600e3);
  const weekStart = new Date(todayStart.getTime() - 6 * 864e5);
  const rangeStart = monthStart < weekStart ? monthStart : weekStart;

  let oq: FirebaseFirestore.Query = db
    .collection("orders")
    .where("createdAt", ">=", ts(rangeStart))
    .where("createdAt", "<=", ts(now));
  if (mrId) oq = oq.where("mrId", "==", mrId);

  let vq: FirebaseFirestore.Query = db.collection("visits").where("visitAt", ">=", ts(todayStart));
  if (mrId) vq = vq.where("mrId", "==", mrId);

  const pq = (mrId
    ? db.collection("parties").select("outstanding", "active", "mrId")
    : db.collection("parties").select("outstanding", "active"));
  const tq = mrId
    ? db.collection("targets").where("mrId", "==", mrId).where("monthKey", "==", monthKey)
    : db.collection("targets").where("monthKey", "==", monthKey);

  const [ordersS, partiesS, visitsToday, targetS, scSnap] = await Promise.all([
    oq.select("status", "isReturn", "total", "createdAt", "dateKey", "partyId").get(),
    pq.get(),
    vq.count().get(),
    tq.select("amount").get(),
    mrId ? db.doc("settings/saleControls").get() : Promise.resolve(null),
  ]);

  let showAllOutstanding = me.canSeeAll;
  if (mrId && scSnap) {
    const mrRule = ((scSnap.data()?.mrRules ?? {}) as Record<string, any>)[mrId] ?? {};
    if (mrRule.showAllOutstanding === true) showAllOutstanding = true;
  }

  const allOrders = ordersS.docs
    .map((d) => ({ id: d.id, ...d.data() } as Record<string, any>))
    .filter((o) => o.status !== "cancelled");
  const parties = partiesS.docs
    .map((d) => d.data())
    .filter((p) => p.active !== false && (showAllOutstanding || !mrId || str(p.mrId) === mrId));

  const orders = allOrders.filter((o) => o.isReturn === true || SOLD_STATUSES.has(str(o.status)));
  const monthOrders = orders.filter((o) => (o.createdAt as FirebaseFirestore.Timestamp).toDate() >= monthStart);
  const todayOrders = orders.filter((o) => o.dateKey === todayKey);

  const trend = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart.getTime() + i * 864e5 + 6 * 3600e3);
    const k = istDayKey(d);
    return { label: `${k.slice(8, 10)}/${k.slice(5, 7)}/${k.slice(2, 4)}`, total: round2(orders.filter((o) => o.dateKey === k).reduce((s, o) => s + num(o.total), 0)) };
  });

  // Monthly target (set by admin) vs billed sales this month.
  const targetAmount = targetS.docs.reduce((s, d) => s + num(d.data().amount), 0);
  const achieved = round2(monthOrders.filter((o) => SOLD_STATUSES.has(str(o.status))).reduce((s, o) => s + num(o.total), 0));

  return {
    target: { month: monthKey, amount: targetAmount, achieved, pct: targetAmount > 0 ? round2((achieved / targetAmount) * 100) : 0 },
    todaySales: round2(todayOrders.reduce((s, o) => s + num(o.total), 0)),
    monthSales: round2(monthOrders.reduce((s, o) => s + num(o.total), 0)),
    ordersToday: allOrders.filter((o) => o.dateKey === todayKey).length,
    pendingOrders: allOrders.filter((o) => o.status === "pending").length,
    visitsToday: visitsToday.data().count,
    outstanding: round2(parties.reduce((s, p) => s + Math.max(0, num(p.outstanding)), 0)),
    activeParties: new Set(monthOrders.map((o) => o.partyId)).size,
    trend,
  };
});
