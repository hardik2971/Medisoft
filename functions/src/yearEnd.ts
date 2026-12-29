import { FieldValue, WriteBatch } from "firebase-admin/firestore";
import { onCall } from "firebase-functions/v2/https";

import { caller, db, HttpsError, invalidateAdminDashboardCache, istDayKey, num, requireAdmin, round2, str, Timestamp, writeAuditLog } from "./common";
import { expiryToDate } from "./purchases";

const SOLD_STATUSES = new Set(["billed", "ready", "dispatched", "delivered"]);
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export interface FyBounds {
  code: string;
  label: string;
  startYear: number;
  startKey: string;
  endKey: string;
  startDate: Date;
  endDate: Date;
  nextFyCode: string;
  prevFyCode: string;
  prefixYear: string;
}

/** Returns IST financial year code for any date, e.g. "FY2026-27" (01 Apr 2026 – 31 Mar 2027). */
export function fyCodeForDate(d: Date): string {
  const dk = istDayKey(d);
  const y = Number(dk.slice(0, 4));
  const m = Number(dk.slice(5, 7));
  const sy = m >= 4 ? y : y - 1;
  return `FY${sy}-${String(sy + 1).slice(-2)}`;
}

/** Parses "FY2026-27" into IST start/end bounds and adjacent FY codes. */
export function fyBounds(fyCode: string): FyBounds {
  const m = /^FY(\d{4})-(\d{2})$/.exec(str(fyCode));
  const nowDk = istDayKey(new Date());
  const defaultSy = Number(nowDk.slice(5, 7)) >= 4 ? Number(nowDk.slice(0, 4)) : Number(nowDk.slice(0, 4)) - 1;
  const startYear = m ? Number(m[1]) : defaultSy;
  const endYear = startYear + 1;
  const code = `FY${startYear}-${String(endYear).slice(-2)}`;
  const startKey = `${startYear}-04-01`;
  const endKey = `${endYear}-03-31`;
  const startDate = new Date(Date.parse(`${startKey}T00:00:00Z`) - IST_OFFSET_MS);
  const endDate = new Date(Date.parse(`${endKey}T23:59:59.999Z`) - IST_OFFSET_MS);
  return {
    code,
    label: `FY ${startYear}-${String(endYear).slice(-2)}`,
    startYear,
    startKey,
    endKey,
    startDate,
    endDate,
    nextFyCode: `FY${endYear}-${String(endYear + 1).slice(-2)}`,
    prevFyCode: `FY${startYear - 1}-${String(startYear).slice(-2)}`,
    prefixYear: String(startYear).slice(-2),
  };
}

/** Commits arbitrary Firestore batch operations safely in 400-write chunks. */
async function commitChunks(ops: Array<(b: WriteBatch) => void>) {
  for (let i = 0; i < ops.length; i += 400) {
    const batch = db.batch();
    for (const op of ops.slice(i, i + 400)) op(batch);
    await batch.commit();
  }
}

/** Blocks mutations dated inside a closed or stock-frozen financial year. */
export async function assertDateWritable(date: Date, options?: { stockMutation?: boolean }): Promise<string> {
  const fyCode = fyCodeForDate(date);
  const snap = await db.doc(`financialYears/${fyCode}`).get();
  if (!snap.exists) return fyCode;
  const fy = snap.data()!;
  if (fy.status === "closed") {
    throw new HttpsError("failed-precondition", `${str(fy.label) || fyCode} is closed (Read-Only). New or edited entries in a closed financial year are locked.`);
  }
  if (options?.stockMutation && fy.stockFinalized === true) {
    throw new HttpsError("failed-precondition", `Stock for ${str(fy.label) || fyCode} is frozen 🔒. Unfreeze or post in the new financial year.`);
  }
  return fyCode;
}

/** Returns invoice series formatting & counter doc for the order's financial year. */
export async function getFyInvoiceConfig(orderDate: Date): Promise<{
  fyCode: string;
  resetWithPrefix: boolean;
  prefixYear: string;
}> {
  const fyCode = fyCodeForDate(orderDate);
  const snap = await db.doc(`financialYears/${fyCode}`).get();
  const data = snap.exists ? snap.data()! : undefined;
  const resetWithPrefix = data?.resetInvoiceSeries === true;
  return {
    fyCode,
    resetWithPrefix,
    prefixYear: str(data?.invoicePrefixYear) || fyBounds(fyCode).prefixYear,
  };
}

async function ensureFyDoc(fyCode: string) {
  const b = fyBounds(fyCode);
  const ref = db.doc(`financialYears/${b.code}`);
  const snap = await ref.get();
  if (!snap.exists) {
    const allFy = await db.collection("financialYears").get();
    const hasCurrent = allFy.docs.some((d) => d.data().isCurrent === true);
    const data = {
      code: b.code,
      label: b.label,
      startYear: b.startYear,
      startKey: b.startKey,
      endKey: b.endKey,
      startDate: Timestamp.fromDate(b.startDate),
      endDate: Timestamp.fromDate(b.endDate),
      status: "active",
      isCurrent: !hasCurrent,
      stockFinalized: false,
      rolloverCompleted: false,
      resetInvoiceSeries: false,
      invoicePrefixYear: b.prefixYear,
      nextFyCode: b.nextFyCode,
      prevFyCode: null,
      createdAt: FieldValue.serverTimestamp(),
    };
    await ref.set(data);
    return (await ref.get()).data()!;
  }
  return snap.data()!;
}

const batchExpMs = (b: Record<string, unknown>): number => {
  const d = expiryToDate(str(b.expiryLabel));
  if (d) return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0, 23, 59, 59, 999);
  const exp = b.expiry as { toMillis?: () => number } | undefined;
  return exp?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
};

interface DrBillSummary {
  orderId: string;
  billNo: string;
  dateKey: string;
  fyCode: string;
  earned: number;
  settledAmount: number;
  advanceCut: number;
  balance: number;
}

interface DrBalanceComputed {
  doctorId: string;
  doctorName: string;
  areaName: string;
  commissionPct: number;
  totalSales: number;
  totalEarned: number;
  totalSettled: number;
  totalAdvanceGiven: number;
  totalAdvanceCut: number;
  closingPayable: number;
  closingAdvanceBalance: number;
  unpaidBills: DrBillSummary[];
}

interface PartyBalanceComputed {
  entityId: string;
  entityName: string;
  areaName: string;
  mrName: string;
  closingBalance: number;
  openBills: Array<{ billId: string; billNo: string; dateKey: string; total: number; paid: number; due: number }>;
}

interface AccountBalanceComputed {
  entityId: string;
  entityName: string;
  book: string;
  closingBalance: number;
}

async function computeYearEndState(fyCode: string) {
  const fyDoc = await ensureFyDoc(fyCode);
  const bounds = fyBounds(fyCode);
  const prevFyCode = str(fyDoc.prevFyCode);
  const endTs = Timestamp.fromDate(bounds.endDate);
  const startTs = Timestamp.fromDate(bounds.startDate);

  const [
    batchSnap,
    prodSnap,
    drSnap,
    partySnap,
    supSnap,
    ruleSnap,
    accSnap,
    snapItemsSnap,
    ordersUpToEndSnap,
    postOrdersSnap,
    postPaymentsSnap,
    drSettlementsSnap,
    bookEntriesSnap,
    prevDrBalSnap,
  ] = await Promise.all([
    db.collection("batches").get(),
    db.collection("products").get(),
    db.collection("doctors").where("active", "==", true).get(),
    db.collection("parties").where("active", "==", true).get(),
    db.collection("suppliers").where("active", "==", true).get(),
    db.collection("doctorCommissions").get(),
    db.collection("cashBankAccounts").get(),
    db.collection(`yearEndStockSnapshots/${bounds.code}/items`).get(),
    db.collection("orders").where("createdAt", "<=", endTs).get(),
    db.collection("orders").where("createdAt", ">", endTs).get(),
    db.collection("payments").where("date", ">", endTs).get(),
    db.collection("doctorSettlements").where("date", "<=", endTs).get(),
    db.collection("bookEntries").where("date", "<=", endTs).get(),
    prevFyCode ? db.collection("yearEndDoctorBalances").where("fyCode", "==", prevFyCode).get() : Promise.resolve(null),
  ]);

  const prodMap = new Map(prodSnap.docs.map((d) => [d.id, d.data()]));
  const existingSnapByBatch = new Map(snapItemsSnap.docs.map((d) => [d.id, d.data()]));
  const endCutoffMs = bounds.endDate.getTime();

  // ---- 1) Stock Tally Items ----
  let expiredCount = 0;
  let negativeCount = 0;
  let zeroCount = 0;
  let totalStockValue = 0;
  let nonExpiredCount = 0;

  const stockItems = batchSnap.docs
    .filter((d) => {
      const archivedInFy = str(d.data().archivedInFy);
      return !archivedInFy || archivedInFy === bounds.code;
    })
    .map((d) => {
      const b = d.data();
      const pid = str(b.productId);
      const prod = prodMap.get(pid);
      const sysQty = Math.trunc(num(b.stock));
      const savedSnap = existingSnapByBatch.get(d.id);
      const verifiedQty = savedSnap != null ? Math.trunc(num(savedSnap.verifiedQty, sysQty)) : sysQty;
      const verified = savedSnap != null && savedSnap.verified !== false;
      const expired = batchExpMs(b) <= endCutoffMs;
      const landingCost = round2(num(b.landingCost, num(prod?.landingCost, num(b.purchaseRate, num(prod?.purchaseRate)))));
      const closingValue = round2(Math.max(0, verifiedQty) * landingCost);

      if (expired) expiredCount += 1;
      else nonExpiredCount += 1;
      if (verifiedQty < 0) negativeCount += 1;
      if (verifiedQty === 0) zeroCount += 1;
      if (!expired) totalStockValue = round2(totalStockValue + closingValue);

      return {
        batchId: d.id,
        productId: pid,
        productName: str(b.productName || prod?.name || pid),
        packing: str(prod?.packing),
        company: str(prod?.company),
        batchNo: str(b.batchNo),
        expiryLabel: str(b.expiryLabel),
        expired,
        systemQty: sysQty,
        verifiedQty,
        diffQty: verifiedQty - sysQty,
        verified,
        mrp: round2(num(b.mrp, num(prod?.mrp))),
        ptr: round2(num(b.ptr, num(prod?.ptr))),
        pts: round2(num(b.pts, num(prod?.pts))),
        netRate: round2(num(b.netRate, num(prod?.netRate))),
        purchaseRate: round2(num(b.purchaseRate, num(prod?.purchaseRate))),
        landingCost,
        closingValue,
      };
    })
    .sort((a, b) => a.productName.localeCompare(b.productName) || a.batchNo.localeCompare(b.batchNo));

  // ---- 2) Pre-check counts ----
  const pendingOrders = ordersUpToEndSnap.docs.filter((d) => str(d.data().status) === "pending").map((d) => ({
    orderId: d.id,
    orderNo: num(d.data().orderNo),
    partyName: str(d.data().partyName),
    mrName: str(d.data().mrName),
    total: round2(num(d.data().total)),
    dateKey: str(d.data().dateKey),
  }));

  const unapprovedPaymentsCount = (await db.collection("payments").where("approval", "==", "pending").get()).docs.filter((d) => {
    const dt = (d.data().date as Timestamp | undefined)?.toDate?.();
    return !dt || dt.getTime() <= endCutoffMs;
  }).length;

  // ---- 3) Party Outstanding Snapshot ----
  const postSoldByParty = new Map<string, number>();
  const postApprovedPayByParty = new Map<string, number>();
  for (const d of postOrdersSnap.docs) {
    const o = d.data();
    if (!o.isReturn && SOLD_STATUSES.has(str(o.status))) {
      const pid = str(o.partyId);
      postSoldByParty.set(pid, round2((postSoldByParty.get(pid) ?? 0) + num(o.total)));
    }
  }
  for (const d of postPaymentsSnap.docs) {
    const p = d.data();
    if (p.approval === "approved" || p.approval == null) {
      const pid = str(p.partyId);
      postApprovedPayByParty.set(pid, round2((postApprovedPayByParty.get(pid) ?? 0) + num(p.amount)));
    }
  }

  const openBillsByParty = new Map<string, Array<{ billId: string; billNo: string; dateKey: string; total: number; paid: number; due: number }>>();
  for (const d of ordersUpToEndSnap.docs) {
    const o = d.data();
    if (o.isReturn || !SOLD_STATUSES.has(str(o.status))) continue;
    const pid = str(o.partyId);
    const total = round2(num(o.total));
    const paid = round2(num(o.paidAmount));
    const due = round2(total - paid);
    if (due > 0.01) {
      const list = openBillsByParty.get(pid) ?? [];
      list.push({
        billId: d.id,
        billNo: str(o.billNo) || `#${num(o.orderNo)}`,
        dateKey: str(o.dateKey),
        total,
        paid,
        due,
      });
      openBillsByParty.set(pid, list);
    }
  }

  const partyBalances: PartyBalanceComputed[] = partySnap.docs
    .map((d) => {
      const p = d.data();
      const liveOut = round2(num(p.outstanding));
      const closing = round2(liveOut - (postSoldByParty.get(d.id) ?? 0) + (postApprovedPayByParty.get(d.id) ?? 0));
      const openBills = (openBillsByParty.get(d.id) ?? []).sort((a, b) => a.dateKey.localeCompare(b.dateKey));
      return {
        entityId: d.id,
        entityName: str(p.name),
        areaName: str(p.areaName),
        mrName: str(p.mrName),
        closingBalance: closing,
        openBills,
      };
    })
    .filter((x) => Math.abs(x.closingBalance) > 0.01 || x.openBills.length > 0)
    .sort((a, b) => b.closingBalance - a.closingBalance);

  // ---- 4) Supplier Balances Snapshot ----
  const postPurchasesSnap = await db.collection("purchases").where("billDate", ">", endTs).get();
  const postSupPaySnap = await db.collection("supplierPayments").where("date", ">", endTs).get();
  const postPurBySup = new Map<string, number>();
  const postPayBySup = new Map<string, number>();
  for (const d of postPurchasesSnap.docs) {
    const p = d.data();
    const sid = str(p.supplierId);
    postPurBySup.set(sid, round2((postPurBySup.get(sid) ?? 0) + num(p.total)));
  }
  for (const d of postSupPaySnap.docs) {
    const sp = d.data();
    const sid = str(sp.supplierId);
    postPayBySup.set(sid, round2((postPayBySup.get(sid) ?? 0) + num(sp.amount)));
  }

  const supplierBalances = supSnap.docs
    .map((d) => {
      const s = d.data();
      const livePayable = round2(num(s.payable));
      const closing = round2(livePayable - (postPurBySup.get(d.id) ?? 0) + (postPayBySup.get(d.id) ?? 0));
      return {
        entityId: d.id,
        entityName: str(s.name),
        areaName: str(s.city || s.state),
        mrName: "",
        closingBalance: closing,
        openBills: [],
      };
    })
    .filter((x) => Math.abs(x.closingBalance) > 0.01)
    .sort((a, b) => b.closingBalance - a.closingBalance);

  // ---- 5) Cash / Bank Account Balances ----
  const bookEntriesInRange = bookEntriesSnap.docs.filter((d) => {
    const dt = (d.data().date as Timestamp | undefined)?.toDate?.();
    if (!dt) return false;
    return !prevFyCode || dt.getTime() >= startTs.toMillis();
  });
  const accDelta = new Map<string, number>();
  for (const d of bookEntriesInRange) {
    const e = d.data();
    const accId = str(e.accountBookId);
    if (!accId) continue;
    const sign = e.type === "receipt" ? 1 : -1;
    accDelta.set(accId, round2((accDelta.get(accId) ?? 0) + sign * num(e.amount)));
  }

  const accountBalances: AccountBalanceComputed[] = accSnap.docs
    .filter((d) => d.data().active !== false)
    .map((d) => {
      const a = d.data();
      const fyOpeningMap = (a.fyOpeningBalances ?? {}) as Record<string, unknown>;
      const opening = prevFyCode && fyOpeningMap[bounds.code] != null ? round2(num(fyOpeningMap[bounds.code])) : round2(num(a.openingBalance));
      const closing = round2(opening + (accDelta.get(d.id) ?? 0));
      return {
        entityId: d.id,
        entityName: str(a.name || d.id),
        book: str(a.book || "cash"),
        closingBalance: closing,
      };
    });

  // ---- 6) Doctor Year-End Balances (Payable & Advance B/F with FIFO) ----
  const drMap = new Map(drSnap.docs.map((d) => [d.id, d.data()]));
  const partyMap = new Map(partySnap.docs.map((d) => [d.id, d.data()]));
  const partyToDrs = new Map<string, Set<string>>();
  const linkDr = (drId: string, partyId: string) => {
    if (!drId || !partyId || !drMap.has(drId) || !partyMap.has(partyId)) return;
    const set = partyToDrs.get(partyId) ?? new Set<string>();
    set.add(drId);
    partyToDrs.set(partyId, set);
  };
  for (const d of drSnap.docs) {
    const data = d.data();
    if (str(data.relatedPartyId)) linkDr(d.id, str(data.relatedPartyId));
    if (Array.isArray(data.relatedPartyIds)) for (const pid of data.relatedPartyIds) linkDr(d.id, str(pid));
  }
  for (const ps of partySnap.docs) {
    if (str(ps.data().relatedDoctorId)) linkDr(str(ps.data().relatedDoctorId), ps.id);
  }

  const rules = new Map<string, number>();
  for (const d of ruleSnap.docs) {
    const r = d.data();
    const drKey = str(r.drCode || r.doctorId);
    const pctVal = r.pct != null ? num(r.pct) : num(r.commissionPct);
    if (drKey) rules.set(`${drKey}|${str(r.partyId)}|${str(r.productId)}`, pctVal);
  }

  const prevDrById = new Map((prevDrBalSnap?.docs ?? []).map((d) => [str(d.data().doctorId), d.data()]));

  // Orders & settlements inside current calculation scope (if prevFy snapshot exists, only >= fy.startDate; otherwise all <= fy.endDate)
  const scopedOrders = ordersUpToEndSnap.docs
    .filter((d) => {
      const o = d.data();
      if (o.status === "cancelled" || (!SOLD_STATUSES.has(str(o.status)) && !o.isReturn)) return false;
      if (!prevFyCode) return true;
      const dt = ((o.billedAt as Timestamp | undefined) ?? (o.createdAt as Timestamp | undefined))?.toDate?.();
      return dt ? dt.getTime() >= startTs.toMillis() : false;
    })
    .sort((a, b) => {
      const ad = ((a.data().billedAt as Timestamp | undefined) ?? (a.data().createdAt as Timestamp | undefined))?.toMillis?.() ?? 0;
      const bd = ((b.data().billedAt as Timestamp | undefined) ?? (b.data().createdAt as Timestamp | undefined))?.toMillis?.() ?? 0;
      return ad - bd || num(a.data().orderNo) - num(b.data().orderNo);
    });

  const scopedSettlements = drSettlementsSnap.docs
    .filter((d) => {
      if (!prevFyCode) return true;
      const dt = (d.data().date as Timestamp | undefined)?.toDate?.();
      return dt ? dt.getTime() >= startTs.toMillis() : false;
    })
    .sort((a, b) => ((a.data().date as Timestamp | undefined)?.toMillis?.() ?? 0) - ((b.data().date as Timestamp | undefined)?.toMillis?.() ?? 0));

  const ordersByDr = new Map<string, Array<{ doc: FirebaseFirestore.QueryDocumentSnapshot; bill: DrBillSummary; taxable: number; isReturn: boolean }>>();
  for (const os of scopedOrders) {
    const o = os.data();
    const linked = partyToDrs.get(str(o.partyId));
    if (!linked || !linked.size) continue;
    const sign = o.isReturn ? -1 : 1;
    const dt = ((o.billedAt as Timestamp | undefined) ?? (o.createdAt as Timestamp | undefined))?.toDate?.() ?? new Date();
    const dk = istDayKey(dt);
    const ordFy = str(o.fyCode) || fyCodeForDate(dt);

    for (const drId of linked) {
      const dr = drMap.get(drId);
      if (!dr) continue;
      let billTaxable = 0;
      let billEarned = 0;
      for (const it of ((o.items ?? []) as Array<Record<string, unknown>>)) {
        const lt = sign * num(it.taxable);
        const pct = rules.get(`${drId}|${str(o.partyId)}|${str(it.productId)}`) ?? num(dr.commissionPct);
        billTaxable += lt;
        billEarned += (lt * pct) / 100;
      }
      const bt = round2(billTaxable);
      const be = round2(billEarned);
      const list = ordersByDr.get(drId) ?? [];
      list.push({
        doc: os,
        isReturn: Boolean(o.isReturn) || be < 0,
        taxable: bt,
        bill: {
          orderId: os.id,
          billNo: str(o.billNo) || `#${num(o.orderNo)}`,
          dateKey: dk,
          fyCode: ordFy,
          earned: be,
          settledAmount: 0,
          advanceCut: 0,
          balance: be,
        },
      });
      ordersByDr.set(drId, list);
    }
  }

  const settlementsByDr = new Map<string, Array<FirebaseFirestore.DocumentData>>();
  for (const s of scopedSettlements) {
    const data = s.data();
    const drId = str(data.doctorId);
    if (!drId) continue;
    const list = settlementsByDr.get(drId) ?? [];
    list.push(data);
    settlementsByDr.set(drId, list);
  }

  const allDrIds = new Set<string>([...ordersByDr.keys(), ...settlementsByDr.keys(), ...prevDrById.keys()]);
  const doctorBalances: DrBalanceComputed[] = [];

  for (const drId of allDrIds) {
    const dr = drMap.get(drId);
    if (!dr) continue;
    const prevSnap = prevDrById.get(drId);
    const prevUnpaid = ((prevSnap?.unpaidBills ?? []) as Array<Record<string, unknown>>).map((ub) => ({
      orderId: str(ub.orderId),
      billNo: str(ub.billNo),
      dateKey: str(ub.dateKey),
      fyCode: str(ub.fyCode || prevFyCode),
      earned: round2(num(ub.balance, num(ub.earned))),
      settledAmount: 0,
      advanceCut: 0,
      balance: round2(num(ub.balance)),
      isReturn: false,
    }));

    const currEntries = ordersByDr.get(drId) ?? [];
    const totalSales = round2(currEntries.reduce((s, x) => s + x.taxable, 0));
    const totalEarned = round2(currEntries.reduce((s, x) => s + x.bill.earned, 0));

    const combinedBills = [
      ...prevUnpaid,
      ...currEntries.map((x) => ({ ...x.bill, isReturn: x.isReturn })),
    ];

    // Apply settlements & advances FIFO (matches MR App doctor_incentive_ledger.dart)
    const explicitByBill = new Map<string, number>();
    let unallocPool = 0;
    let totalSettled = 0;
    let advPool = round2(num(prevSnap?.closingAdvanceBalance));
    let totalAdvanceGiven = round2(num(prevSnap?.closingAdvanceBalance));

    for (const s of settlementsByDr.get(drId) ?? []) {
      const amt = round2(num(s.amount));
      if (amt <= 0) continue;
      if (s.type === "advance") {
        advPool = round2(advPool + amt);
        totalAdvanceGiven = round2(totalAdvanceGiven + amt);
      } else {
        totalSettled = round2(totalSettled + amt);
        let allocated = 0;
        for (const a of ((s.billAllocations ?? []) as Array<Record<string, unknown>>)) {
          const oid = str(a.orderId);
          const aa = round2(num(a.amount));
          if (!oid || aa <= 0) continue;
          explicitByBill.set(oid, round2((explicitByBill.get(oid) ?? 0) + aa));
          allocated = round2(allocated + aa);
        }
        const leftover = round2(amt - allocated);
        if (leftover > 0.01) unallocPool = round2(unallocPool + leftover);
      }
    }

    // Apply explicit & unallocated settlements FIFO
    for (const b of combinedBills) {
      if (b.isReturn || b.earned <= 0) continue;
      const expAmt = explicitByBill.get(b.orderId) ?? 0;
      const direct = Math.min(b.earned, expAmt);
      let used = round2(direct);
      const excess = round2(expAmt - direct);
      if (excess > 0.01) unallocPool = round2(unallocPool + excess);

      const remAfterDirect = round2(b.earned - used);
      if (remAfterDirect > 0.01 && unallocPool > 0.01) {
        const take = Math.min(remAfterDirect, unallocPool);
        used = round2(used + take);
        unallocPool = round2(unallocPool - take);
      }
      b.settledAmount = round2(used);
      b.balance = round2(b.earned - b.settledAmount);
    }

    // Apply return credits FIFO to positive bills
    let retCredit = round2(combinedBills.filter((b) => b.isReturn && b.earned < 0).reduce((s, b) => s + Math.abs(b.earned), 0));
    if (retCredit > 0.01) {
      for (const b of combinedBills) {
        if (b.isReturn || b.balance <= 0.01 || retCredit <= 0.01) continue;
        const take = Math.min(b.balance, retCredit);
        b.balance = round2(b.balance - take);
        retCredit = round2(retCredit - take);
      }
    }

    // Cut advances FIFO across unsettled positive bills
    let totalAdvanceCut = 0;
    for (const b of combinedBills) {
      if (b.isReturn || b.balance <= 0.01 || advPool <= 0.01) continue;
      const cut = Math.min(b.balance, advPool);
      b.advanceCut = round2(cut);
      b.balance = round2(b.balance - b.advanceCut);
      advPool = round2(advPool - b.advanceCut);
      totalAdvanceCut = round2(totalAdvanceCut + b.advanceCut);
    }

    const unpaidBills: DrBillSummary[] = combinedBills
      .filter((b) => !b.isReturn && b.balance > 0.01)
      .map((b) => ({
        orderId: b.orderId,
        billNo: b.billNo,
        dateKey: b.dateKey,
        fyCode: b.fyCode,
        earned: b.earned,
        settledAmount: b.settledAmount,
        advanceCut: b.advanceCut,
        balance: b.balance,
      }));

    let closingPayable = round2(unpaidBills.reduce((s, b) => s + b.balance, 0));
    let closingAdvanceBalance = round2(advPool + unallocPool + retCredit);
    if (closingPayable > 0.01 && closingAdvanceBalance > 0.01) {
      const netOff = Math.min(closingPayable, closingAdvanceBalance);
      closingPayable = round2(closingPayable - netOff);
      closingAdvanceBalance = round2(closingAdvanceBalance - netOff);
    }

    if (totalEarned > 0.01 || totalSettled > 0.01 || totalAdvanceGiven > 0.01 || closingPayable > 0.01 || closingAdvanceBalance > 0.01) {
      doctorBalances.push({
        doctorId: drId,
        doctorName: str(dr.name),
        areaName: str(dr.areaName),
        commissionPct: num(dr.commissionPct),
        totalSales,
        totalEarned,
        totalSettled,
        totalAdvanceGiven,
        totalAdvanceCut,
        closingPayable,
        closingAdvanceBalance,
        unpaidBills,
      });
    }
  }

  doctorBalances.sort((a, b) => b.closingPayable - a.closingPayable || b.closingAdvanceBalance - a.closingAdvanceBalance || a.doctorName.localeCompare(b.doctorName));

  return {
    fy: fyDoc,
    bounds,
    preCheck: {
      pendingOrdersCount: pendingOrders.length,
      pendingOrders: pendingOrders.slice(0, 50),
      unapprovedPaymentsCount,
      expiredBatchCount: expiredCount,
      negativeStockCount: negativeCount,
      zeroStockCount: zeroCount,
      nonExpiredBatchCount: nonExpiredCount,
      totalStockValue,
    },
    stockItems,
    partyBalances,
    supplierBalances,
    accountBalances,
    doctorBalances,
  };
}

const YEAR_END_OPTS = { memory: "1GiB" as const, timeoutSeconds: 180 };

/** Admin: returns full Year-End pre-check, stock tally, and Year-End balances preview for a Financial Year. */
export const getYearEndPreview = onCall(YEAR_END_OPTS, async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const fyCode = str((req.data as Record<string, unknown> | undefined)?.fyCode) || fyCodeForDate(new Date());
  const state = await computeYearEndState(fyCode);
  return {
    fy: {
      ...state.fy,
      code: state.bounds.code,
      label: state.bounds.label,
      startKey: state.bounds.startKey,
      endKey: state.bounds.endKey,
      nextFyCode: state.bounds.nextFyCode,
    },
    preCheck: state.preCheck,
    stockItems: state.stockItems,
    partyBalances: state.partyBalances,
    supplierBalances: state.supplierBalances,
    accountBalances: state.accountBalances,
    doctorBalances: state.doctorBalances,
  };
});

/** Admin: updates verified physical stock quantities on batches before freezing stock. */
export const saveYearEndStockTally = onCall(YEAR_END_OPTS, async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const d = (req.data ?? {}) as Record<string, unknown>;
  const fyCode = fyBounds(str(d.fyCode) || fyCodeForDate(new Date())).code;
  const fy = await ensureFyDoc(fyCode);
  if (fy.status === "closed") throw new HttpsError("failed-precondition", `${fyCode} is already closed.`);
  if (fy.stockFinalized === true) throw new HttpsError("failed-precondition", `Stock for ${fyCode} is frozen 🔒.`);

  const rawUpdates = Array.isArray(d.updates) ? (d.updates as Array<Record<string, unknown>>) : [];
  if (!rawUpdates.length) throw new HttpsError("invalid-argument", "No stock updates provided.");

  const batchSnap = await db.collection("batches").get();
  const batchById = new Map(batchSnap.docs.map((x) => [x.id, x.data()]));
  const updatedBatchStocks = new Map<string, number>();
  const touchedProds = new Set<string>();
  const ops: Array<(b: WriteBatch) => void> = [];

  for (const u of rawUpdates) {
    const batchId = str(u.batchId);
    const bData = batchById.get(batchId);
    if (!batchId || !bData) continue;
    const verifiedQty = Math.trunc(num(u.verifiedQty));
    const sysQty = Math.trunc(num(bData.stock));
    updatedBatchStocks.set(batchId, verifiedQty);
    if (str(bData.productId)) touchedProds.add(str(bData.productId));

    ops.push((b) => {
      b.update(db.doc(`batches/${batchId}`), { stock: verifiedQty, updatedAt: FieldValue.serverTimestamp(), lastTallyFy: fyCode });
      b.set(db.doc(`yearEndStockSnapshots/${fyCode}/items/${batchId}`), {
        fyCode,
        batchId,
        productId: str(bData.productId),
        productName: str(bData.productName),
        batchNo: str(bData.batchNo),
        expiryLabel: str(bData.expiryLabel),
        systemQty: sysQty,
        verifiedQty,
        diffQty: verifiedQty - sysQty,
        verified: u.verified !== false,
        landingCost: round2(num(bData.landingCost)),
        closingValue: round2(Math.max(0, verifiedQty) * num(bData.landingCost)),
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: me.name,
      }, { merge: true });
    });
  }

  for (const pid of touchedProds) {
    let prodStock = 0;
    for (const dSnap of batchSnap.docs) {
      const bd = dSnap.data();
      if (str(bd.productId) !== pid || bd.archivedInFy) continue;
      prodStock += updatedBatchStocks.has(dSnap.id) ? updatedBatchStocks.get(dSnap.id)! : Math.trunc(num(bd.stock));
    }
    ops.push((b) => b.update(db.doc(`products/${pid}`), { stock: prodStock, updatedAt: FieldValue.serverTimestamp() }));
  }

  await commitChunks(ops);
  await invalidateAdminDashboardCache();
  return { updated: updatedBatchStocks.size };
});

/** Admin: permanently freezes verified closing stock for the financial year and writes immutable stock snapshots. */
export const freezeYearEndStock = onCall(YEAR_END_OPTS, async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const fyCode = fyBounds(str((req.data as Record<string, unknown> | undefined)?.fyCode) || fyCodeForDate(new Date())).code;
  const state = await computeYearEndState(fyCode);
  if (state.fy.status === "closed") throw new HttpsError("failed-precondition", `${fyCode} is already closed.`);

  const ops: Array<(b: WriteBatch) => void> = [];
  for (const item of state.stockItems) {
    ops.push((b) => {
      b.set(db.doc(`yearEndStockSnapshots/${fyCode}/items/${item.batchId}`), {
        fyCode,
        ...item,
        frozenAt: FieldValue.serverTimestamp(),
        frozenBy: me.name,
      });
      b.update(db.doc(`batches/${item.batchId}`), {
        stock: item.verifiedQty,
        [`fyClosingStock.${fyCode}`]: item.verifiedQty,
        frozenInFys: FieldValue.arrayUnion(fyCode),
        updatedAt: FieldValue.serverTimestamp(),
      });
    });
  }

  ops.push((b) => {
    b.set(db.doc(`financialYears/${fyCode}`), {
      stockFinalized: true,
      status: "closing",
      frozenAt: FieldValue.serverTimestamp(),
      frozenBy: me.name,
      "totals.stockItems": state.stockItems.length,
      "totals.totalStockValue": state.preCheck.totalStockValue,
    }, { merge: true });
    writeAuditLog(b as never, {
      vouchType: "PU",
      bookCode: "YE-FREEZE",
      invoiceNo: fyCode,
      docId: fyCode,
      entryType: "Add",
      partyName: `Stock Frozen (${state.stockItems.length} batches)`,
      amount: state.preCheck.totalStockValue,
      note: `Year-end stock frozen for ${fyCode}`,
      userId: me.uid,
      userName: me.name,
    });
  });

  await commitChunks(ops);
  await invalidateAdminDashboardCache();
  return { fyCode, frozenCount: state.stockItems.length, totalStockValue: state.preCheck.totalStockValue };
});

/** Admin: closes the frozen Financial Year, snapshots Party/Supplier/Account/Doctor balances, carries non-expired stock & pending orders into New FY, and resets invoice counters with FY prefix. */
export const closeYearEndAndRollover = onCall({ memory: "1GiB" as const, timeoutSeconds: 300 }, async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const fyCode = fyBounds(str((req.data as Record<string, unknown> | undefined)?.fyCode) || fyCodeForDate(new Date())).code;
  const state = await computeYearEndState(fyCode);
  if (state.fy.status === "closed" && state.fy.rolloverCompleted) {
    throw new HttpsError("failed-precondition", `${fyCode} has already been rolled over to ${state.bounds.nextFyCode}.`);
  }
  if (state.fy.stockFinalized !== true) {
    throw new HttpsError("failed-precondition", "Freeze stock first before closing the financial year.");
  }

  const nextBounds = fyBounds(state.bounds.nextFyCode);
  const ops: Array<(b: WriteBatch) => void> = [];

  // 1) Archive expired batches and carry forward all non-expired batches (including 0 & negative stock) into New FY Opening Stock
  const prodOpeningStock = new Map<string, number>();
  let copiedBatchCount = 0;
  let archivedExpiredCount = 0;
  for (const item of state.stockItems) {
    if (item.expired) {
      archivedExpiredCount += 1;
      ops.push((b) =>
        b.update(db.doc(`batches/${item.batchId}`), {
          archivedInFy: fyCode,
          updatedAt: FieldValue.serverTimestamp(),
        }),
      );
    } else {
      copiedBatchCount += 1;
      prodOpeningStock.set(item.productId, (prodOpeningStock.get(item.productId) ?? 0) + item.verifiedQty);
      ops.push((b) =>
        b.update(db.doc(`batches/${item.batchId}`), {
          stock: item.verifiedQty,
          [`fyOpeningStock.${nextBounds.code}`]: item.verifiedQty,
          updatedAt: FieldValue.serverTimestamp(),
        }),
      );
    }
  }
  for (const [pid, qty] of prodOpeningStock.entries()) {
    ops.push((b) => b.update(db.doc(`products/${pid}`), { stock: qty, [`fyOpeningStock.${nextBounds.code}`]: qty, updatedAt: FieldValue.serverTimestamp() }));
  }

  // 2) Write Year-End Party, Supplier & Account balance snapshots
  for (const p of state.partyBalances) {
    ops.push((b) =>
      b.set(db.doc(`yearEndBalances/${fyCode}_party_${p.entityId}`), {
        fyCode,
        nextFyCode: nextBounds.code,
        kind: "party",
        entityId: p.entityId,
        entityName: p.entityName,
        areaName: p.areaName,
        mrName: p.mrName,
        closingBalance: p.closingBalance,
        openBills: p.openBills,
        closedAt: FieldValue.serverTimestamp(),
      }),
    );
  }
  for (const s of state.supplierBalances) {
    ops.push((b) =>
      b.set(db.doc(`yearEndBalances/${fyCode}_supplier_${s.entityId}`), {
        fyCode,
        nextFyCode: nextBounds.code,
        kind: "supplier",
        entityId: s.entityId,
        entityName: s.entityName,
        areaName: s.areaName,
        closingBalance: s.closingBalance,
        openBills: [],
        closedAt: FieldValue.serverTimestamp(),
      }),
    );
  }
  for (const acc of state.accountBalances) {
    ops.push((b) => {
      b.set(db.doc(`yearEndBalances/${fyCode}_account_${acc.entityId}`), {
        fyCode,
        nextFyCode: nextBounds.code,
        kind: "account",
        entityId: acc.entityId,
        entityName: acc.entityName,
        book: acc.book,
        closingBalance: acc.closingBalance,
        openBills: [],
        closedAt: FieldValue.serverTimestamp(),
      });
      b.update(db.doc(`cashBankAccounts/${acc.entityId}`), {
        [`fyOpeningBalances.${nextBounds.code}`]: acc.closingBalance,
        updatedAt: FieldValue.serverTimestamp(),
      });
    });
  }

  // 3) Write Year-End Doctor Incentive Balances (Payable & Advance B/F)
  for (const dr of state.doctorBalances) {
    ops.push((b) =>
      b.set(db.doc(`yearEndDoctorBalances/${fyCode}_${dr.doctorId}`), {
        fyCode,
        nextFyCode: nextBounds.code,
        ...dr,
        closedAt: FieldValue.serverTimestamp(),
      }),
    );
  }

  // 4) Carry pending orders automatically into New FY
  for (const po of state.preCheck.pendingOrders) {
    ops.push((b) =>
      b.update(db.doc(`orders/${po.orderId}`), {
        fyCode: nextBounds.code,
        carriedFromFy: fyCode,
        updatedAt: FieldValue.serverTimestamp(),
      }),
    );
  }

  const totalPartyOutstanding = round2(state.partyBalances.reduce((s, p) => s + p.closingBalance, 0));
  const totalDoctorPayable = round2(state.doctorBalances.reduce((s, d) => s + d.closingPayable, 0));
  const totalDoctorAdvance = round2(state.doctorBalances.reduce((s, d) => s + d.closingAdvanceBalance, 0));

  // 5) Close Old FY, Create & Activate New FY, Reset New FY Invoice Counters (SLT{yy}-001 / SLR{yy}-001)
  ops.push((b) => {
    b.set(db.doc(`financialYears/${fyCode}`), {
      status: "closed",
      isCurrent: false,
      rolloverCompleted: true,
      nextFyCode: nextBounds.code,
      closedAt: FieldValue.serverTimestamp(),
      closedBy: me.name,
      totals: {
        stockItems: state.stockItems.length,
        copiedBatches: copiedBatchCount,
        archivedExpiredBatches: archivedExpiredCount,
        totalStockValue: state.preCheck.totalStockValue,
        partyCount: state.partyBalances.length,
        totalPartyOutstanding,
        doctorCount: state.doctorBalances.length,
        totalDoctorPayable,
        totalDoctorAdvance,
        accountCount: state.accountBalances.length,
      },
    }, { merge: true });

    b.set(db.doc(`financialYears/${nextBounds.code}`), {
      code: nextBounds.code,
      label: nextBounds.label,
      startYear: nextBounds.startYear,
      startKey: nextBounds.startKey,
      endKey: nextBounds.endKey,
      startDate: Timestamp.fromDate(nextBounds.startDate),
      endDate: Timestamp.fromDate(nextBounds.endDate),
      status: "active",
      isCurrent: true,
      stockFinalized: false,
      rolloverCompleted: false,
      resetInvoiceSeries: true,
      invoicePrefixYear: nextBounds.prefixYear,
      prevFyCode: fyCode,
      nextFyCode: nextBounds.nextFyCode,
      createdAt: FieldValue.serverTimestamp(),
      openedBy: me.name,
    }, { merge: true });

    b.set(db.doc(`counters/invoices_slt_${nextBounds.code}`), { next: 1 }, { merge: true });
    b.set(db.doc(`counters/invoices_slr_${nextBounds.code}`), { next: 1 }, { merge: true });

    writeAuditLog(b as never, {
      vouchType: "SL",
      bookCode: "YE-CLOSE",
      invoiceNo: `${fyCode}->${nextBounds.code}`,
      docId: fyCode,
      entryType: "Add",
      partyName: `Year-End Rollover ${fyCode} → ${nextBounds.code}`,
      amount: state.preCheck.totalStockValue,
      note: `Copied ${copiedBatchCount} batches, ${state.doctorBalances.length} dr bal, ${state.partyBalances.length} party bal`,
      userId: me.uid,
      userName: me.name,
    });
  });

  await commitChunks(ops);
  await invalidateAdminDashboardCache();
  return {
    closedFy: fyCode,
    newFy: nextBounds.code,
    copiedBatches: copiedBatchCount,
    archivedExpiredBatches: archivedExpiredCount,
    carriedPendingOrders: state.preCheck.pendingOrders.length,
    doctorCount: state.doctorBalances.length,
    partyCount: state.partyBalances.length,
  };
});

/** SuperAdmin only: emergency unlock / re-open of a closed or frozen financial year. */
export const reopenFinancialYear = onCall(YEAR_END_OPTS, async (req) => {
  const me = await caller(req);
  if (me.role !== "superadmin") {
    throw new HttpsError("permission-denied", "Only SuperAdmin can unlock or re-open a closed financial year.");
  }
  const d = (req.data ?? {}) as Record<string, unknown>;
  const fyCode = fyBounds(str(d.fyCode)).code;
  const reason = str(d.reason) || "SuperAdmin emergency unlock";
  const ref = db.doc(`financialYears/${fyCode}`);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", `${fyCode} not found.`);

  await db.runTransaction(async (tx) => {
    tx.update(ref, {
      status: "closing",
      stockFinalized: false,
      reopenedAt: FieldValue.serverTimestamp(),
      reopenedBy: me.name,
      reopenReason: reason,
    });
    writeAuditLog(tx, {
      vouchType: "CB",
      bookCode: "YE-UNLOCK",
      invoiceNo: fyCode,
      docId: fyCode,
      entryType: "Edit",
      partyName: `Re-opened ${fyCode}`,
      amount: 0,
      note: reason,
      userId: me.uid,
      userName: me.name,
    });
  });

  await invalidateAdminDashboardCache();
  return { ok: true, fyCode };
});
