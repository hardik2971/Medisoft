import { FieldPath } from "firebase-admin/firestore";
import { db, istDayKey, num, round2, str, ts } from "./common";

export type Row = FirebaseFirestore.DocumentData & { id: string };

export interface ColDef {
  key: string;
  label: string;
  type?: "money" | "qty" | "pct" | "date" | "bool";
  align?: "right" | "center";
}

export interface ReportRow extends Record<string, unknown> {
  _kind?: "group" | "sub" | "row" | "subtotal" | "grand";
  _highlight?: "yellow" | "red" | "emerald";
  _groupTitle?: string;
}

export interface TAccountSection {
  title: string;
  leftTitle: string;
  rightTitle: string;
  leftRows: Array<{ label: string; amount: number; bold?: boolean }>;
  rightRows: Array<{ label: string; amount: number; bold?: boolean }>;
  leftTotal: number;
  rightTotal: number;
}

export interface ReportResult {
  columns: ColDef[];
  rows: ReportRow[];
  summary?: Array<{ label: string; value: number | string; type?: "money" | "qty" | "pct" }>;
  chart?: Array<{ label: string; value: number }>;
  headerMeta?: Array<{ label: string; value: string }>;
  tAccount?: { sections: TAccountSection[] };
  gstJson?: unknown;
  doctors?: Array<Record<string, unknown>>;
}

export interface ReportParams {
  from: Date;
  to: Date;
  mrId?: string;
  manufacturer?: string;
  partyId?: string;
  supplierId?: string;
  productId?: string;
  bookId?: string;
  ledgerKind?: string;
  ledgerId?: string;
  returnType?: string;
  bookType?: string;
  vouchType?: string;
  entryType?: string;
  isCash?: string;
  subTab?: string;
  nonMovingOnly?: boolean;
  hideZeroStock?: boolean;
  includeReturns?: boolean;
  includeStockInPnl?: boolean;
  commPctOverride?: number;
  inactiveDays?: number;
  mobile?: boolean;
}

export const SOLD_STATUSES = new Set(["billed", "ready", "dispatched", "delivered"]);

export const snapDocs = (s: FirebaseFirestore.QuerySnapshot): Row[] =>
  s.docs.map((d) => ({ id: d.id, ...d.data() }));

export const sumKey = (rows: Array<Record<string, unknown>>, key: string) =>
  round2(rows.reduce((s, r) => s + num(r[key]), 0));

export const inc = (m: Map<string, number>, k: string, v: number) =>
  m.set(k, (m.get(k) ?? 0) + v);

export const byIdMap = (rows: Row[]) => new Map(rows.map((r) => [r.id, r]));

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function formatMonthYear(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number);
  if (!y || !m || m < 1 || m > 12) return monthKey || "—";
  return `${MONTHS[m - 1]}-${y}`;
}

export function tsToMs(v: unknown): number {
  if (!v) return 0;
  if (typeof v === "number") return v;
  if (typeof v === "object" && v !== null) {
    const o = v as { toMillis?: () => number; seconds?: number };
    if (typeof o.toMillis === "function") return o.toMillis();
    if (typeof o.seconds === "number") return o.seconds * 1000;
  }
  const p = Date.parse(String(v));
  return Number.isFinite(p) ? p : 0;
}

export function fmtDmy(v: unknown): string {
  const ms = tsToMs(v);
  if (!ms) return "—";
  const dKey = istDayKey(new Date(ms));
  return `${dKey.slice(8, 10)}/${dKey.slice(5, 7)}/${dKey.slice(0, 4)}`;
}

export function isRegisteredTaxParty(p?: Row | null): boolean {
  if (!p) return false;
  if (str(p.gstNo)) return true;
  return str(p.taxCategory) === "tax_party";
}

export function splitGst(_taxable: number, gstTotal: number, partyGstin: string, companyStateCode = "24") {
  const g = round2(gstTotal);
  const pCode = str(partyGstin).slice(0, 2);
  const cCode = str(companyStateCode) || "24";
  const isInterState = /^\d{2}$/.test(pCode) && pCode !== cCode;
  if (isInterState) {
    return { cgst: 0, sgst: 0, igst: g, totalGst: g, isInterState: true };
  }
  const half = round2(g / 2);
  return { cgst: half, sgst: round2(g - half), igst: 0, totalGst: g, isInterState: false };
}

export function billNumberOf(o: Row): string {
  return str(o.billNo) || `#${num(o.orderNo)}`;
}

export function billPreGstAmount(o: Row): number {
  const sub = num(o.subTotal);
  if (sub !== 0) return round2(sub);
  const items = (o.items ?? []) as Array<Record<string, unknown>>;
  if (items.length) {
    return round2(items.reduce((s, it) => s + num(it.taxable, num(it.qty) * num(it.rate) - num(it.discount)), 0));
  }
  return round2(num(o.total) - num(o.gst));
}

export async function loadOrders(from: Date, to: Date, mrId?: string, includePending = false): Promise<Row[]> {
  let q: FirebaseFirestore.Query = db
    .collection("orders")
    .where("createdAt", ">=", ts(from))
    .where("createdAt", "<=", ts(to));
  if (mrId) q = q.where("mrId", "==", mrId);
  return snapDocs(await q.get()).filter(
    (o) => o.status !== "cancelled" && (includePending || o.isReturn === true || SOLD_STATUSES.has(str(o.status))),
  );
}

export async function loadOrdersAll(includePending = false): Promise<Row[]> {
  return snapDocs(await db.collection("orders").get()).filter(
    (o) => o.status !== "cancelled" && (includePending || o.isReturn === true || SOLD_STATUSES.has(str(o.status))),
  );
}

export async function loadPurchases(from?: Date, to?: Date): Promise<Row[]> {
  let q: FirebaseFirestore.Query = db.collection("purchases");
  if (from) q = q.where("billDate", ">=", ts(from));
  if (to) q = q.where("billDate", "<=", ts(to));
  return snapDocs(await q.get());
}

export async function loadSampleIssues(from?: Date, to?: Date): Promise<Row[]> {
  let q: FirebaseFirestore.Query = db.collection("sampleIssues");
  if (from) q = q.where("date", ">=", ts(from));
  if (to) q = q.where("date", "<=", ts(to));
  return snapDocs(await q.get());
}

export async function loadParties(mrId?: string): Promise<Row[]> {
  let q: FirebaseFirestore.Query = db.collection("parties");
  if (mrId) q = q.where("mrId", "==", mrId);
  return snapDocs(await q.get()).filter((p) => p.active !== false);
}

export const loadSuppliers = async (): Promise<Row[]> =>
  snapDocs(await db.collection("suppliers").get()).filter((s) => s.active !== false);

export const loadProducts = async (): Promise<Row[]> =>
  snapDocs(await db.collection("products").get());

export const loadBatches = async (): Promise<Row[]> =>
  snapDocs(await db.collection("batches").get());

export const loadUsers = async (): Promise<Row[]> =>
  snapDocs(await db.collection("users").get());

export const loadCashBankAccounts = async (): Promise<Row[]> =>
  snapDocs(await db.collection("cashBankAccounts").get());

export const loadExpenseCategories = async (): Promise<Row[]> =>
  snapDocs(await db.collection("expenseCategories").get());

export const loadLedgers = async (): Promise<Row[]> =>
  snapDocs(await db.collection("ledgers").get());

export async function loadBookEntries(from?: Date, to?: Date): Promise<Row[]> {
  let q: FirebaseFirestore.Query = db.collection("bookEntries");
  if (from) q = q.where("date", ">=", ts(from));
  if (to) q = q.where("date", "<=", ts(to));
  return snapDocs(await q.get());
}

export async function loadExpenses(from?: Date, to?: Date): Promise<Row[]> {
  let q: FirebaseFirestore.Query = db.collection("expenses");
  if (from) q = q.where("date", ">=", ts(from));
  if (to) q = q.where("date", "<=", ts(to));
  return snapDocs(await q.get());
}

export async function loadPayments(from?: Date, to?: Date): Promise<Row[]> {
  let q: FirebaseFirestore.Query = db.collection("payments");
  if (from) q = q.where("date", ">=", ts(from));
  if (to) q = q.where("date", "<=", ts(to));
  return snapDocs(await q.get()).filter((p) => p.approval !== "rejected" && p.approval !== "pending");
}

export async function loadSupplierPayments(from?: Date, to?: Date): Promise<Row[]> {
  let q: FirebaseFirestore.Query = db.collection("supplierPayments");
  if (from) q = q.where("date", ">=", ts(from));
  if (to) q = q.where("date", "<=", ts(to));
  return snapDocs(await q.get()).filter((p) => p.approval !== "rejected" && p.approval !== "pending");
}

export async function loadAuditLogs(from: Date, to: Date): Promise<Row[]> {
  const q = db
    .collection("auditLogs")
    .where("entryDate", ">=", ts(from))
    .where("entryDate", "<=", ts(to));
  return snapDocs(await q.get());
}

export async function loadCompanySettings(): Promise<Row> {
  const s = await db.collection("settings").where(FieldPath.documentId(), "in", ["company", "general"]).get();
  const map = new Map(s.docs.map((d) => [d.id, d.data()]));
  return { id: "company", ...(map.get("general") ?? {}), ...(map.get("company") ?? {}) };
}
