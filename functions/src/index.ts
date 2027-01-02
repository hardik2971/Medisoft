/**
 * NeoSoft MR — Cloud Functions API (region asia-south1 / Mumbai).
 *
 * Callable endpoints (used by the Flutter app through `cloud_functions`):
 *   resolveLogin   – username → email for sign-in with legacy NeoSoft usernames
 *   createUser     – admin: create salesman/manager/admin login + profile
 *   updateUser     – admin: role, areas, enable/disable
 *   placeOrder     – create/update pending order with server-side pricing + last-5 product history
 *   setOrderStatus – admin: pending → billed (adds outstanding) / cancelled
 *   recordPayment  – receipt against a party (reduces outstanding)
 *   getReport      – salesByDate | partyProduct | mrProduct | topProducts | nonBilledParties |
 *                    doctorCommission | partyAnalysis | outstanding | visitSummary
 *   getDashboard   – KPI tiles and 7-day trend
 */


import "./common"; // initialises admin SDK + global options first

export { createUser, resolveLogin, updateUser } from "./users";
export { createPaymentCollectionRequest, deleteOrder, placeOrder, recordPayment, saveSaleReturn, setOrderStatus } from "./orders";
export { deleteSampleIssue, saveSampleIssue } from "./samples";
export { getDashboard, getReport } from "./reports";
export { getAdminDashboard } from "./admin";
export { decidePriceAlert, deletePurchase, deletePurchaseOrder, saveBatch, savePurchase, savePurchaseOrder, savePurchaseReturn } from "./purchases";
export { getTargets } from "./targets";
export { deleteDoctorSettlement, recordDoctorSettlement } from "./doctors";
export { adjustSupplierAdvance, decideCollectionRequest, decidePaymentApproval, deleteBookEntry, deleteReceipt, onExpenseCreated, onExpenseDeleted, onExpenseUpdated, postBookEntry, updateBookEntry, updateReceipt } from "./books";
export { onNotificationCreated, registerFcmToken } from "./notifications";
export { closeYearEndAndRollover, freezeYearEndStock, getYearEndPreview, reopenFinancialYear, saveYearEndStockTally } from "./yearEnd";
