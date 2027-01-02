import { FieldValue } from "firebase-admin/firestore";
import { onCall } from "firebase-functions/v2/https";

import { caller, db, HttpsError, invalidateAdminDashboardCache, istDayKey, istMonthKey, num, requireAdmin, round2, str, Timestamp, writeAuditLog } from "./common";
import { billBelongsToAccount, bookAccount, entryBase, resolveCnAllocs } from "./books";
import { assertDateWritable, fyCodeForDate, getFyInvoiceConfig } from "./yearEnd";

interface InItem { productId: string; batchId?: string; qty: number; free: number; discPct: number; gstPct?: number; rate?: number; customRate?: boolean; ptrToNet?: boolean; alloc?: Array<{ batchId: string; qty: number }> }

/**
 * Tax Party (`tax_party` / GSTIN present) + Retail with Bank Transfer (`retail_bank`) -> SLT001, SLT002...
 * Retail Party (`retail_party`) -> SLR001, SLR002...
 */
function invoiceSeriesForParty(
  party: Record<string, unknown> | undefined,
  fyInvCfg?: { fyCode: string; resetWithPrefix: boolean; prefixYear: string },
): { prefix: "SLT" | "SLR"; counterDoc: string } {
  const gstNo = str(party?.gstNo);
  const taxCat = str(party?.taxCategory);
  const isTaxOrBank = !!gstNo || taxCat === "tax_party" || taxCat === "retail_bank";
  const base = isTaxOrBank ? "slt" : "slr";
  return {
    prefix: isTaxOrBank ? "SLT" : "SLR",
    counterDoc: fyInvCfg?.resetWithPrefix ? `counters/invoices_${base}_${fyInvCfg.fyCode}` : `counters/invoices_${base}`,
  };
}

function formatBillNo(
  prefix: "SLT" | "SLR",
  n: number,
  fyInvCfg?: { resetWithPrefix: boolean; prefixYear: string },
): string {
  const numPart = String(n).padStart(3, "0");
  return fyInvCfg?.resetWithPrefix ? `${prefix}${fyInvCfg.prefixYear}-${numPart}` : `${prefix}${numPart}`;
}

function parseGeneratedBillNo(
  billNo: string,
  fyInvCfg?: { fyCode: string; resetWithPrefix: boolean },
): { prefix: "SLT" | "SLR"; seq: number; counterDoc: string; seriesPrefix: string; regex: RegExp } | null {
  const s = str(billNo);
  const resetMatch = /^(SLT|SLR)(\d+)-(\d+)$/.exec(s);
  if (resetMatch) {
    const p = resetMatch[1] as "SLT" | "SLR";
    const yr = resetMatch[2];
    const base = p.toLowerCase();
    return {
      prefix: p,
      seq: Number(resetMatch[3]),
      counterDoc: fyInvCfg ? `counters/invoices_${base}_${fyInvCfg.fyCode}` : `counters/invoices_${base}`,
      seriesPrefix: `${p}${yr}-`,
      regex: new RegExp(`^${p}${yr}-(\\d+)$`),
    };
  }
  const stdMatch = /^(SLT|SLR)(\d+)$/.exec(s);
  if (stdMatch) {
    const p = stdMatch[1] as "SLT" | "SLR";
    const base = p.toLowerCase();
    return {
      prefix: p,
      seq: Number(stdMatch[2]),
      counterDoc: fyInvCfg?.resetWithPrefix ? `counters/invoices_${base}_${fyInvCfg.fyCode}` : `counters/invoices_${base}`,
      seriesPrefix: p,
      regex: new RegExp(`^${p}(\\d+)$`),
    };
  }
  return null;
}

/**
 * placeOrder — create or update (pending only) a sales order.
 * Rates are ALWAYS taken from the product master server-side, so a rate change in the master
 * automatically applies to every new order regardless of what the app had cached.
 * Also maintains `partyProductHistory/{partyId_productId}` (last 5 purchases) for "last history".
 */
export const batchExpiryMs = (b: Record<string, any>): number => {
  const lbl = str(b.expiryLabel);
  const mt = /^(\d{1,2})\s*[/-]\s*(\d{2,4})$/.exec(lbl);
  if (mt) {
    const mo = Number(mt[1]);
    const yr = Number(mt[2].length === 2 ? `20${mt[2]}` : mt[2]);
    if (mo >= 1 && mo <= 12) return new Date(Date.UTC(yr, mo, 0, 23, 59, 59, 999)).getTime();
  }
  return b.expiry?.toMillis?.() ?? Infinity;
};

/**
 * Allocate ordered qty across non-expired batches. Allows going negative on out-of-stock
 * batches when explicitly picked or when no positive-stock batch covers the full qty.
 */
export function allocateLineBatches(params: {
  pid: string;
  productName: string;
  need: number;
  allBatches: Array<Record<string, any>>;
  rawPicks: Array<Record<string, unknown>> | null;
  prefBatchId?: string;
  taken: Map<string, number>;
  stockOf: (b: Record<string, any>) => number;
  fallbackProd: Record<string, any>;
}): { alloc: Array<Record<string, any>>; shortQty: number; batchNo: string; expiry: string; mrp: number; hsn: string; mfg: string } {
  const { pid, productName, allBatches, rawPicks, prefBatchId, taken, stockOf, fallbackProd } = params;
  let need = params.need;
  const alloc: Array<Record<string, any>> = [];
  const batchById = new Map(allBatches.map((b) => [b.id, b]));

  if (rawPicks && rawPicks.length > 0) {
    // Honor explicit batch picks up to each batch's available stock whenever other non-expired
    // positive-stock batches exist, so exhausting/old batches spill excess qty to newer batches.
    const unusedAfterPick = (bid: string) =>
      allBatches.some((x) => x.id !== bid && stockOf(x) - (taken.get(x.id) ?? 0) > 0);
    let pickedTotal = 0;
    for (const pk of rawPicks) {
      const bid = str(pk?.batchId);
      const q = Math.max(0, Math.floor(num(pk?.qty)));
      if (!bid || q <= 0 || pickedTotal >= need) continue;
      const b = batchById.get(bid);
      if (!b) throw new HttpsError("failed-precondition", `Selected batch for ${productName || pid} is unavailable or expired.`);
      const avail = Math.max(0, stockOf(b) - (taken.get(bid) ?? 0));
      const desired = Math.min(q, need - pickedTotal);
      const take = avail >= desired ? desired : (unusedAfterPick(bid) ? avail : desired);
      if (take <= 0) continue;
      pickedTotal += take;
      taken.set(bid, (taken.get(bid) ?? 0) + take);
      const existingIdx = alloc.findIndex((a) => a.batchId === bid);
      if (existingIdx >= 0) alloc[existingIdx].qty += take;
      else alloc.push({ batchId: bid, batchNo: str(b.batchNo), expiry: str(b.expiryLabel), mrp: num(b.mrp), qty: take });
    }
    need -= pickedTotal;
    if (need > 0) {
      for (const b of allBatches) {
        if (need <= 0) break;
        const avail = stockOf(b) - (taken.get(b.id) ?? 0);
        if (avail <= 0) continue;
        const q = Math.min(avail, need);
        taken.set(b.id, (taken.get(b.id) ?? 0) + q);
        const existingIdx = alloc.findIndex((a) => a.batchId === b.id);
        if (existingIdx >= 0) alloc[existingIdx].qty += q;
        else alloc.push({ batchId: b.id, batchNo: str(b.batchNo), expiry: str(b.expiryLabel), mrp: num(b.mrp), qty: q });
        need -= q;
      }
      if (need > 0 && allBatches.length > 0) {
        const target = (alloc.length ? batchById.get(str(alloc[0].batchId)) : undefined) ?? allBatches[0];
        const existingIdx = alloc.findIndex((a) => a.batchId === target.id);
        taken.set(target.id, (taken.get(target.id) ?? 0) + need);
        if (existingIdx >= 0) alloc[existingIdx].qty += need;
        else alloc.push({ batchId: target.id, batchNo: str(target.batchNo), expiry: str(target.expiryLabel), mrp: num(target.mrp), qty: need });
        need = 0;
      }
    }
  } else {
    const ordered = prefBatchId
      ? [...allBatches.filter((b) => b.id === prefBatchId), ...allBatches.filter((b) => b.id !== prefBatchId)]
      : allBatches;
    for (const b of ordered) {
      if (need <= 0) break;
      const avail = stockOf(b) - (taken.get(b.id) ?? 0);
      if (avail <= 0) continue;
      const q = Math.min(avail, need);
      taken.set(b.id, (taken.get(b.id) ?? 0) + q);
      alloc.push({ batchId: b.id, batchNo: str(b.batchNo), expiry: str(b.expiryLabel), mrp: num(b.mrp), qty: q });
      need -= q;
    }
    // Deduct remaining unstocked qty from preferred / non-expired batch (allows negative stock).
    if (need > 0 && ordered.length > 0) {
      const target = ordered[0];
      const existingIdx = alloc.findIndex((a) => a.batchId === target.id);
      taken.set(target.id, (taken.get(target.id) ?? 0) + need);
      if (existingIdx >= 0) alloc[existingIdx].qty += need;
      else alloc.push({ batchId: target.id, batchNo: str(target.batchNo), expiry: str(target.expiryLabel), mrp: num(target.mrp), qty: need });
      need = 0;
    }
  }

  const first = alloc[0] ?? {};
  return {
    alloc,
    shortQty: need > 0 ? need : 0,
    batchNo: alloc.map((a) => a.batchNo).join(", ") || str(fallbackProd.batchNo),
    expiry: str(first.expiry) || str(fallbackProd.expiry),
    mrp: num(first.mrp) || num(fallbackProd.mrp),
    hsn: str(fallbackProd.hsn),
    mfg: str(fallbackProd.company),
  };
}

function computeBatchStandardRate(params: {
  batch: Record<string, any> | undefined;
  prod: Record<string, any>;
  rateType: string;
  ptrToNet: boolean;
  origQty: number;
  schemeBuy: number;
  schemeFree: number;
}): number {
  const { batch, prod, rateType, ptrToNet, origQty, schemeBuy, schemeFree } = params;
  const bMrp = num(batch?.mrp) || num(prod.mrp);
  const bPtr = num(batch?.ptr) || (bMrp > 0 && num(prod.retailMarginPct) > 0 ? round2(bMrp * (1 - num(prod.retailMarginPct) / 100)) : 0) || num(prod.ptr);
  const bPts = num(batch?.pts) || (bPtr > 0 && num(prod.wholesaleMarginPct) > 0 ? round2(bPtr * (1 - num(prod.wholesaleMarginPct) / 100)) : 0) || num(prod.pts);
  const bNet = num(batch?.netRate) || num(prod.netRate);

  let nextRate = rateType === "net" ? bNet : rateType === "pts" ? bPts : bPtr;
  if (ptrToNet) {
    nextRate = schemeBuy > 0 && bPtr > 0 ? round2((bPtr * schemeBuy) / (schemeBuy + schemeFree)) : (bNet || bPtr);
  } else if (schemeBuy > 0 && origQty > 0 && origQty < schemeBuy && nextRate > 0) {
    nextRate = round2((nextRate * schemeBuy) / (schemeBuy + schemeFree));
  }
  return round2(nextRate);
}

/**
 * Expands any line allocated across multiple batches into one separate invoice row per batch
 * so each batch carries its own Batch No, Expiry, MRP, Qty/Free split, Rate, and GST/Net Amount.
 */
function splitOrderLineByBatches(params: {
  it: Record<string, any>;
  res: { alloc: Array<Record<string, any>>; shortQty: number; batchNo: string; expiry: string; mrp: number; hsn: string; mfg: string };
  prod: Record<string, any>;
  batchById: Map<string, Record<string, any>>;
  rateType: string;
  schemeBuy: number;
  schemeFree: number;
  allowStandardRateUpdate: boolean;
}): { rows: Array<Record<string, any>>; rateUpdated: boolean; splitOccurred: boolean } {
  const { it, res, prod, batchById, rateType, schemeBuy, schemeFree, allowStandardRateUpdate } = params;
  const origQty = Math.max(0, Math.floor(num(it.qty)));
  const origFree = Math.max(0, Math.floor(num(it.free)));
  const discPct = Math.min(100, Math.max(0, num(it.discPct)));
  const gstPct = Math.max(0, Math.min(28, num(it.gstPct, 5)));
  const customMode = it.customRate === true || rateType === "custom";
  const ptrToNet = it.ptrToNet === true;

  if (res.alloc.length <= 1) {
    const merged: Record<string, any> = { ...it, ...res };
    const pickedBatchId = str((res.alloc?.[0] as Record<string, unknown> | undefined)?.batchId ?? it.batchId);
    const pickedBatch = pickedBatchId ? batchById.get(pickedBatchId) : undefined;
    let rateUpdated = false;
    if (pickedBatch) {
      merged.batchId = pickedBatchId;
      merged.mrp = num(pickedBatch.mrp) || num(res.mrp) || num(it.mrp) || num(prod.mrp);
    }
    if (pickedBatch && allowStandardRateUpdate && !customMode) {
      const nextRate = computeBatchStandardRate({ batch: pickedBatch, prod, rateType, ptrToNet, origQty, schemeBuy, schemeFree });
      if (nextRate > 0) {
        const lg = origQty * nextRate;
        const ld = (lg * discPct) / 100;
        const lt = lg - ld;
        const lGst = (lt * gstPct) / 100;
        merged.rate = nextRate;
        merged.gross = round2(lg);
        merged.discount = round2(ld);
        merged.taxable = round2(lt);
        merged.gst = round2(lGst);
        merged.amount = round2(lt + lGst);
        rateUpdated = true;
      }
    }
    return { rows: [merged], rateUpdated, splitOccurred: false };
  }

  let remPaid = origQty;
  let remFree = origFree;
  const rows: Array<Record<string, any>> = [];
  const lastIdx = res.alloc.length - 1;
  let rateUpdated = false;

  res.alloc.forEach((a, idx) => {
    const aQty = Math.max(0, Math.floor(num(a.qty)));
    const cPaid = idx === lastIdx ? remPaid : Math.min(aQty, remPaid);
    remPaid = Math.max(0, remPaid - cPaid);
    const spare = Math.max(0, aQty - cPaid);
    const cFree = idx === lastIdx ? remFree : Math.min(spare, remFree);
    remFree = Math.max(0, remFree - cFree);
    if (cPaid <= 0 && cFree <= 0) return;

    const bId = str(a.batchId);
    const bDoc = bId ? batchById.get(bId) : undefined;
    const bMrp = num(bDoc?.mrp) || num(a.mrp) || num(prod.mrp);
    let rowRate = num(it.rate);
    if (bDoc && allowStandardRateUpdate && !customMode) {
      const stdRate = computeBatchStandardRate({ batch: bDoc, prod, rateType, ptrToNet, origQty, schemeBuy, schemeFree });
      if (stdRate > 0) {
        if (Math.abs(stdRate - rowRate) > 0.005) rateUpdated = true;
        rowRate = stdRate;
      }
    }
    const lg = cPaid * rowRate;
    const ld = (lg * discPct) / 100;
    const lt = lg - ld;
    const lGst = (lt * gstPct) / 100;

    rows.push({
      ...it,
      batchId: bId,
      batchNo: str(a.batchNo) || str(bDoc?.batchNo),
      expiry: str(a.expiry) || str(bDoc?.expiryLabel),
      mrp: bMrp,
      hsn: res.hsn || str(prod.hsn),
      mfg: res.mfg || str(prod.company),
      qty: cPaid,
      free: cFree,
      shortQty: idx === lastIdx ? res.shortQty : 0,
      alloc: [{ batchId: bId, batchNo: str(a.batchNo) || str(bDoc?.batchNo), expiry: str(a.expiry) || str(bDoc?.expiryLabel), mrp: bMrp, qty: aQty }],
      rate: rowRate,
      gross: round2(lg),
      discount: round2(ld),
      taxable: round2(lt),
      gst: round2(lGst),
      amount: round2(lt + lGst),
    });
  });

  if (rows.length === 0) {
    return { rows: [{ ...it, ...res }], rateUpdated: false, splitOccurred: false };
  }
  return { rows, rateUpdated, splitOccurred: rows.length > 1 };
}

export const placeOrder = onCall(async (req) => {
  const me = await caller(req);
  const d = (req.data ?? {}) as Record<string, unknown>;
  const partyId = str(d.partyId);
  // "net" = net rate, "retail" = PTR, "pts" = PTS (price to stockist, admin only), "custom" = Prev rate (last party rate / MRP / custom)
  const rateType = d.rateType === "retail" || d.rateType === "ptr" ? "retail" : d.rateType === "pts" ? "pts" : d.rateType === "custom" ? "custom" : "net";
  if (!me.isAdmin && rateType === "pts") {
    throw new HttpsError("permission-denied", "Only admin can create PTS orders.");
  }
  const orderId = str(d.orderId);
  const items = (Array.isArray(d.items) ? d.items : []) as InItem[];
  if (!partyId) throw new HttpsError("invalid-argument", "Party is required.");
  if (items.length === 0) throw new HttpsError("invalid-argument", "Add at least one product.");
  if (items.length > 200) throw new HttpsError("invalid-argument", "Too many lines in one order.");

  // Admins (web admin panel) may place / re-assign an order on behalf of a salesman.
  let onBehalf: { mrId: string; mrName: string } | null = null;
  const forMr = str(d.mrId);
  if (forMr && forMr !== me.uid) {
    if (!me.canSeeAll) throw new HttpsError("permission-denied", "Only admins can order for another salesman.");
    const u = await db.doc(`users/${forMr}`).get();
    if (!u.exists) {
      if (!me.isAdmin) throw new HttpsError("not-found", "Salesman not found.");
      onBehalf = { mrId: forMr, mrName: str(d.mrName) || me.name };
    } else {
      onBehalf = { mrId: forMr, mrName: str(u.data()!.name) };
    }
  }

  // MRs can only edit pending orders and cannot generate direct bills.
  const directBill = !orderId && d.directBill === true;
  if (directBill && !me.isAdmin) throw new HttpsError("permission-denied", "Only admin can generate direct sale bills.");
  if (orderId && !me.isAdmin) {
    const cur = (await db.doc(`orders/${orderId}`).get()).data();
    if (cur && cur.status !== "pending")
      throw new HttpsError("failed-precondition", cur.status === "cancelled" ? "This order is cancelled and can no longer be edited." : `Bill ${cur.billNo || ""} is already generated — the order can no longer be edited.`.replace("Bill  is", "The bill is"));
  }

  const reqBillDateMs = me.isAdmin ? num(d.billDate) : 0;
  const reqEffectiveDate = reqBillDateMs > 0 ? new Date(reqBillDateMs) : new Date();
  await assertDateWritable(reqEffectiveDate, { stockMutation: directBill });
  if (orderId) {
    const preOrd = (await db.doc(`orders/${orderId}`).get()).data();
    if (preOrd && SOLD.has(str(preOrd.status))) {
      const exDt = (preOrd.billedAt as Timestamp | undefined)?.toDate?.() ?? (preOrd.createdAt as Timestamp | undefined)?.toDate?.() ?? new Date();
      await assertDateWritable(exDt, { stockMutation: true });
    }
  }
  const fyInvCfg = await getFyInvoiceConfig(reqEffectiveDate);

  const partyRef = db.doc(`parties/${partyId}`);
  const productRefs = [...new Set(items.map((i) => str(i.productId)))].map((id) => db.doc(`products/${id}`));
  const batchRefs = [...new Set(items.map((i) => str(i.batchId)).filter(Boolean))].map((id) => db.doc(`batches/${id}`));

  const result = await db.runTransaction(async (tx) => {
    const partySnap = await tx.get(partyRef);
    if (!partySnap.exists) throw new HttpsError("not-found", "Party not found.");
    const party = partySnap.data()!;
    if (party.approval === "rejected") throw new HttpsError("failed-precondition", "This party was rejected by admin.");
    // Party scheme, e.g. "10+1" → 1 free for every 10 ordered.
    const sm = /^\s*(\d+)\s*\+\s*(\d+)\s*$/.exec(str(party.scheme));
    const schemeBuy = sm ? Number(sm[1]) : 0, schemeFree = sm ? Number(sm[2]) : 0;
    const prodSnaps = await tx.getAll(...productRefs);
    const prods = new Map(prodSnaps.filter((s) => s.exists).map((s) => [s.id, s.data()!]));
    const batchSnaps = batchRefs.length ? await tx.getAll(...batchRefs) : [];
    const batches = new Map(batchSnaps.filter((s) => s.exists).map((s) => [s.id, s.data()!]));

    let existing: FirebaseFirestore.DocumentData | undefined;
    const orderRef = orderId ? db.doc(`orders/${orderId}`) : db.collection("orders").doc();
    if (orderId) {
      const os = await tx.get(orderRef);
      if (!os.exists) throw new HttpsError("not-found", "Order not found.");
      existing = os.data();
      if (!me.isAdmin && existing!.status !== "pending") throw new HttpsError("failed-precondition", existing!.status === "cancelled" ? "This order is cancelled and can no longer be edited." : `Bill ${existing!.billNo || ""} is already generated — the order can no longer be edited.`.replace("Bill  is", "The bill is"));
      if (!me.isAdmin && existing!.mrId !== me.uid && str(existing!.bookedById) !== me.uid) throw new HttpsError("permission-denied", "You can only update your own orders.");
    }
    if (party.approval === "pending" && (directBill || (!!existing && SOLD.has(str(existing.status))))) {
      throw new HttpsError("failed-precondition", "This party is awaiting admin approval — approve the party first before generating a bill.");
    }

    const oldPartyId = str(existing?.partyId);
    const oldPartySnap = existing && oldPartyId && oldPartyId !== partyId ? await tx.get(db.doc(`parties/${oldPartyId}`)) : null;
    const oldHistIds = existing && oldPartyId && oldPartyId !== partyId ? [...new Set((existing.productIds ?? []) as string[])] : [];
    const oldHistSnaps = oldHistIds.length ? await tx.getAll(...oldHistIds.map((id) => db.doc(`partyProductHistory/${oldPartyId}_${id}`))) : [];

    // History & sale-control docs must be read before any write in the transaction.
    // Include products removed from an edited order so their history entry for it is dropped too.
    const histIds = oldPartyId && oldPartyId !== partyId
      ? [...new Set(productRefs.map((r) => r.id))]
      : [...new Set([...productRefs.map((r) => r.id), ...((existing?.productIds ?? []) as string[])])];
    const relatedDoctorId = str(party.relatedDoctorId);
    const siblingPartySnap = relatedDoctorId
      ? await tx.get(db.collection("parties").where("relatedDoctorId", "==", relatedDoctorId).limit(10))
      : null;
    const siblingIds = (siblingPartySnap?.docs ?? []).map((s) => s.id).filter((id) => id !== partyId);
    const histSnaps = await tx.getAll(...histIds.map((id) => db.doc(`partyProductHistory/${partyId}_${id}`)));
    const sibHistSnaps = siblingIds.length
      ? await tx.getAll(...productRefs.flatMap((r) => siblingIds.map((sid) => db.doc(`partyProductHistory/${sid}_${r.id}`))))
      : [];
    const saleControlSnap = await tx.get(db.doc("settings/saleControls"));
    const counterRef = db.doc("counters/orders");
    const counterSnap = orderId ? null : await tx.get(counterRef);
    const invSeries = invoiceSeriesForParty(party, fyInvCfg);
    const invCounterRef = db.doc(invSeries.counterDoc);
    const invCounterSnap = directBill ? await tx.get(invCounterRef) : null;

    // If editing an already-billed/dispatched/delivered app order OR generating a direct bill, preload batch & product stocks.
    const wasSold = !!existing && SOLD.has(str(existing.status));
    const allocateNow = directBill || (wasSold && !existing?.source);
    const oldItems = (existing?.items ?? []) as Array<Record<string, any>>;
    const allSoldPids = allocateNow ? [...new Set([...items.map((i) => str(i.productId)), ...oldItems.map((i) => str(i.productId))].filter(Boolean))] : [];
    const soldProdSnaps = allSoldPids.length ? await tx.getAll(...allSoldPids.map((id) => db.doc(`products/${id}`))) : [];
    const soldBatchSnaps = allSoldPids.length ? await Promise.all(allSoldPids.map((id) => tx.get(db.collection("batches").where("productId", "==", id)))) : [];
    const extraOldBatchIds = wasSold && !existing?.source
      ? [...new Set(oldItems.flatMap((it) => ((it.alloc ?? []) as Array<Record<string, any>>).map((a) => str(a.batchId))).filter(Boolean))]
      : [];
    const fetchedBatchIds = new Set(soldBatchSnaps.flatMap((s) => s.docs.map((d) => d.id)));
    const missingBatchIds = extraOldBatchIds.filter((id) => !fetchedBatchIds.has(id));
    const extraBatchSnaps = missingBatchIds.length ? await tx.getAll(...missingBatchIds.map((id) => db.doc(`batches/${id}`))) : [];

    const histByProd = new Map(histIds.map((id, idx) => [id, histSnaps[idx]?.data()]));
    const sibBestRateByProd = new Map<string, number>();
    for (const hs of sibHistSnaps) {
      const hd = hs.data();
      const pid = str(hd?.productId);
      const r = num(((hd?.entries as Array<Record<string, unknown>> | undefined)?.[0])?.rate);
      if (pid && r > 0 && !sibBestRateByProd.has(pid)) sibBestRateByProd.set(pid, r);
    }
    const effectiveMrId = onBehalf?.mrId || str(party.mrId) || str(existing?.mrId) || me.uid;
    const effectiveMrName = onBehalf?.mrName || (str(party.mrId) ? str(party.mrName) : "") || str(existing?.mrName) || me.name;
    const isSampleParty = str(party.partyType).toLowerCase() === "sample";
    if (isSampleParty) {
      const targetDt = reqBillDateMs > 0 ? reqEffectiveDate : (existing?.createdAt ? (existing.createdAt as Timestamp).toDate() : new Date());
      const targetMk = istMonthKey(targetDt);
      const [y, m] = targetMk.split("-").map(Number);
      const mStart = new Date(Date.UTC(y, m - 1, 1, 0, 0, 0) - 5.5 * 3600e3);
      const mEnd = new Date(Date.UTC(y, m, 0, 23, 59, 59, 999) - 5.5 * 3600e3);
      const existingMonthSnap = await tx.get(
        db.collection("orders")
          .where("mrId", "==", effectiveMrId)
          .where("createdAt", ">=", Timestamp.fromDate(mStart))
          .where("createdAt", "<=", Timestamp.fromDate(mEnd)),
      );
      const duplicateSample = existingMonthSnap.docs.find((sd) => {
        if (sd.id === orderRef.id) return false;
        const sdata = sd.data();
        if (sdata.status === "cancelled" || sdata.isReturn === true) return false;
        return str(sdata.partyId) === partyId || sdata.isSampleParty === true;
      });
      if (duplicateSample) {
        throw new HttpsError("failed-precondition", `Only 1 Sample bill per salesman per month (${targetMk}) is allowed.`);
      }
    }
    const sc = (saleControlSnap.data() ?? {}) as Record<string, any>;
    const globalMode = str(sc.mode) === "onlySelected" ? "onlySelected" : "all";
    const globalAllowed = new Set<string>(Array.isArray(sc.allowedProductIds) ? sc.allowedProductIds.map(String) : []);
    const globalBlockedCos = new Set<string>(Array.isArray(sc.blockedCompanies) ? sc.blockedCompanies.map((c: unknown) => str(c).toLowerCase()) : []);
    const mrRule = (sc.mrRules?.[me.isAdmin ? effectiveMrId : me.uid] ?? {}) as Record<string, any>;
    if (!me.isAdmin) {
      const partyMode = str(mrRule.partyMode);
      if (partyMode === "own" && str(party.mrId) !== me.uid) {
        throw new HttpsError("permission-denied", "You do not have access to this party.");
      }
      if (partyMode === "selected") {
        const allowedParties = new Set<string>(Array.isArray(mrRule.allowedPartyIds) ? mrRule.allowedPartyIds.map(String) : []);
        if (!allowedParties.has(partyId)) {
          throw new HttpsError("permission-denied", "This party is not enabled for your account.");
        }
      }
    }
    const mrMode = str(mrRule.mode) === "onlySelected" ? "onlySelected" : "all";
    const mrBlockedProds = new Set<string>(Array.isArray(mrRule.blockedProductIds) ? mrRule.blockedProductIds.map(String) : []);
    const mrAllowedProds = new Set<string>(Array.isArray(mrRule.allowedProductIds) ? mrRule.allowedProductIds.map(String) : []);
    const mrBlockedCos = new Set<string>(Array.isArray(mrRule.blockedCompanies) ? mrRule.blockedCompanies.map((c: unknown) => str(c).toLowerCase()) : []);
    const mrAllowedCos = new Set<string>(Array.isArray(mrRule.allowedCompanies) ? mrRule.allowedCompanies.map((c: unknown) => str(c).toLowerCase()) : []);

    const salePriceChanges: Array<{ productId: string; productName: string; oldRate: number; prevRate: number; stdRate: number; newRate: number; comparedWith: "previous" | "standard" }> = [];
    const lines = items.map((it) => {
      const pid = str(it.productId);
      const p = prods.get(pid);
      if (!p) throw new HttpsError("not-found", `Product ${it.productId} not found.`);
      if (p.active === false) throw new HttpsError("failed-precondition", `${p.name} is discontinued.`);
      const pBlockedMrs = new Set<string>(Array.isArray(p.blockedMrIds) ? p.blockedMrIds.map(String) : []);
      const co = str(p.company).toLowerCase();
      if (!me.isAdmin) {
        if (
          p.saleBlocked === true ||
          pBlockedMrs.has(effectiveMrId) ||
          pBlockedMrs.has(me.uid) ||
          (co && globalBlockedCos.has(co)) ||
          (globalMode === "onlySelected" && !globalAllowed.has(pid)) ||
          mrBlockedProds.has(pid) ||
          (co && mrBlockedCos.has(co)) ||
          (mrMode === "onlySelected" && !mrAllowedProds.has(pid) && !(co && mrAllowedCos.has(co)))
        ) {
          throw new HttpsError("failed-precondition", `${p.name} is blocked or not enabled for sale.`);
        }
      }
      const bid = str(it.batchId);
      const b = bid ? batches.get(bid) : undefined;
      if (bid && b && str(b.productId) !== pid) {
        throw new HttpsError("invalid-argument", `Batch does not belong to product ${str(p.name)}.`);
      }
      const validBatch = b && str(b.productId) === pid ? b : undefined;
      const rawQty = Math.max(0, Math.floor(num(it.qty)));
      const isPtrToNet = it.ptrToNet === true;
      const useCustom = rateType === "custom" || it.customRate === true;
      const underSchemeMin = schemeBuy > 0 && rawQty > 0 && rawQty < schemeBuy && !useCustom;
      const reqFree = Math.max(0, Math.floor(num(it.free)));
      if (rawQty === 0 && reqFree === 0) {
        throw new HttpsError("invalid-argument", `${str(p.name)}: Qty and Free cannot both be 0.`);
      }
      if (!me.isAdmin && rawQty === 0 && reqFree > 0) {
        throw new HttpsError("permission-denied", `${str(p.name)}: Free-only lines without paid qty require Admin.`);
      }
      const schAutoFree = schemeBuy > 0 && rawQty >= schemeBuy ? Math.floor(rawQty / schemeBuy) * schemeFree : 0;
      const free = (isPtrToNet || underSchemeMin) ? 0 : Math.max(reqFree, schAutoFree);
      const qty = rawQty;
      const batchPtr = validBatch
        ? (num(validBatch.ptr) || (num(validBatch.mrp) > 0 && num(p.retailMarginPct) > 0 ? round2(num(validBatch.mrp) * (1 - num(p.retailMarginPct) / 100)) : 0) || num(p.ptr))
        : num(p.ptr);
      const baseStandardRate = validBatch
        ? num(rateType === "net" ? (num(validBatch.netRate) || p.netRate) : rateType === "pts" ? (num(validBatch.pts) || p.pts) : batchPtr)
        : num(rateType === "net" ? p.netRate : rateType === "pts" ? p.pts : p.ptr);
      const discPct = Math.min(100, Math.max(0, num(it.discPct)));
      let rate: number;
      const ownLast = num(((histByProd.get(pid)?.entries as Array<Record<string, unknown>> | undefined)?.[0])?.rate);
      const prevPartyRate = round2(ownLast > 0 ? ownLast : (sibBestRateByProd.get(pid) ?? 0));
      if (isPtrToNet) {
        if (schemeBuy > 0 && batchPtr > 0) {
          rate = round2((batchPtr * schemeBuy) / (schemeBuy + schemeFree));
        } else {
          rate = (validBatch ? (num(validBatch.netRate) || num(p.netRate)) : num(p.netRate)) || batchPtr;
        }
      } else if (underSchemeMin) {
        rate = round2((baseStandardRate * schemeBuy) / (schemeBuy + schemeFree));
      } else if (useCustom) {
        const typed = num(it.rate);
        if (typed > 0) {
          rate = round2(typed);
        } else {
          const mrp = validBatch ? (num(validBatch.mrp) || num(p.mrp)) : num(p.mrp);
          rate = prevPartyRate > 0 ? round2(prevPartyRate) : round2(mrp);
        }
      } else {
        rate = baseStandardRate;
      }
      const compareBase = prevPartyRate > 0 ? prevPartyRate : baseStandardRate;
      if (compareBase > 0 && Math.abs(rate - compareBase) > 0.01 && (prevPartyRate > 0 || useCustom)) {
        salePriceChanges.push({
          productId: pid,
          productName: str(p.name),
          oldRate: compareBase,
          prevRate: prevPartyRate,
          stdRate: baseStandardRate,
          newRate: rate,
          comparedWith: prevPartyRate > 0 ? "previous" : "standard",
        });
      }
      const blockBelowMargin = sc.blockBelowMargin !== false;
      const minMarginPct = Math.max(0, num(sc.minMarginPct, 0));
      const baseCost = num(validBatch?.landingCost) || num(p.landingCost) || num(validBatch?.purchaseRate) || num(p.purchaseRate);
      if (!me.isAdmin && blockBelowMargin && baseCost > 0 && qty + free > 0) {
        const stdFree = schemeBuy > 0 && !isPtrToNet && !underSchemeMin && !useCustom ? Math.floor(qty / schemeBuy) * schemeFree : 0;
        const extraFree = Math.max(0, free - stdFree);
        const effectiveUnitRate = round2((qty * rate * (1 - discPct / 100)) / (qty + extraFree));
        const minAllowedRate = round2(baseCost * (1 + minMarginPct / 100));
        if ((useCustom || discPct > 0 || extraFree > 0 || minMarginPct > 0) && effectiveUnitRate < minAllowedRate - 0.01) {
          throw new HttpsError(
            "failed-precondition",
            `${str(p.name)}: Effective rate Rs.${effectiveUnitRate} is below the minimum ${minMarginPct}% margin rate (Rs.${minAllowedRate}).`,
          );
        }
      }
      const defaultProdGst = p.gstPct != null ? num(p.gstPct) : 5;
      const gstPct = me.isAdmin && it.gstPct != null ? Math.max(0, Math.min(28, num(it.gstPct))) : defaultProdGst;
      const gross = qty * rate;
      const disc = (gross * discPct) / 100;
      const taxable = gross - disc;
      const gst = (taxable * gstPct) / 100;
      return {
        productId: pid, productName: str(p.name), packing: str(p.packing),
        ...(validBatch ? {
          batchId: bid,
          batchNo: str(validBatch.batchNo),
          expiry: str(validBatch.expiryLabel),
          mrp: num(validBatch.mrp) || num(p.mrp),
        } : {}),
        ...(useCustom ? { customRate: true } : {}),
        ...(isPtrToNet ? { ptrToNet: true } : {}),
        qty, free, rate, discPct, gstPct,
        gross: round2(gross), discount: round2(disc), taxable: round2(taxable), gst: round2(gst), amount: round2(taxable + gst),
      };
    });

    const billDateMs = me.isAdmin ? num(d.billDate) : 0;
    const createdAt = billDateMs > 0 ? Timestamp.fromMillis(billDateMs) : (existing?.createdAt ?? Timestamp.now());
    const created = (createdAt as Timestamp).toDate();
    const orderNo = existing?.orderNo ?? num(counterSnap?.data()?.next, 1);

    let finalLines: Array<Record<string, any>> = lines;
    if (allocateNow) {
      const now = Date.now();
      const batchExpMs = (b: Record<string, any>): number => {
        const lbl = str(b.expiryLabel);
        const mt = /^(\d{1,2})\s*[/-]\s*(\d{2,4})$/.exec(lbl);
        if (mt) {
          const mo = Number(mt[1]);
          const yr = Number(mt[2].length === 2 ? `20${mt[2]}` : mt[2]);
          if (mo >= 1 && mo <= 12) return new Date(Date.UTC(yr, mo, 0, 23, 59, 59, 999)).getTime();
        }
        return b.expiry?.toMillis?.() ?? Infinity;
      };
      const oldAllocated = new Map<string, number>();
      const prodDelta = new Map<string, number>();
      for (const oit of oldItems) {
        const pid = str(oit.productId);
        if (pid) prodDelta.set(pid, (prodDelta.get(pid) ?? 0) + num(oit.qty) + num(oit.free));
        for (const a of (oit.alloc ?? []) as Array<Record<string, any>>) {
          const bid = str(a.batchId);
          if (bid) oldAllocated.set(bid, (oldAllocated.get(bid) ?? 0) + num(a.qty));
        }
      }
      const soldProdMap = new Map(soldProdSnaps.filter((s) => s.exists).map((s) => [s.id, s.data()!]));
      const allBatchDocs = new Map<string, Record<string, any>>();
      for (const snap of soldBatchSnaps) {
        for (const d of snap.docs) allBatchDocs.set(d.id, { id: d.id, ...d.data() });
      }
      for (const s of extraBatchSnaps) {
        if (s.exists) allBatchDocs.set(s.id, { id: s.id, ...s.data() });
      }

      const poolByProd = new Map<string, Array<Record<string, any>>>();
      for (const b of allBatchDocs.values()) {
        const restoredStock = num(b.stock) + (oldAllocated.get(b.id) ?? 0);
        if (batchExpMs(b) < now) continue;
        const pid = str(b.productId);
        const arr = poolByProd.get(pid) ?? [];
        arr.push({ ...b, _restoredStock: restoredStock });
        poolByProd.set(pid, arr);
      }
      for (const arr of poolByProd.values()) {
        arr.sort((a, b) => (num(a._restoredStock) > 0 ? 0 : 1) - (num(b._restoredStock) > 0 ? 0 : 1) || batchExpMs(a) - batchExpMs(b));
      }

      const newAllocated = new Map<string, number>();
      finalLines = lines.flatMap((it, idx) => {
        const pid = str(it.productId);
        const p = soldProdMap.get(pid) ?? prods.get(pid) ?? {};
        const need = num(it.qty) + num(it.free);
        prodDelta.set(pid, (prodDelta.get(pid) ?? 0) - need);
        const rawPicks = Array.isArray(items[idx]?.alloc) && items[idx].alloc!.length > 0 ? items[idx].alloc! : null;
        const res = allocateLineBatches({
          pid,
          productName: str(it.productName),
          need,
          allBatches: poolByProd.get(pid) ?? [],
          rawPicks,
          prefBatchId: str((it as Record<string, any>).batchId),
          taken: newAllocated,
          stockOf: (b) => num(b._restoredStock),
          fallbackProd: p,
        });
        return splitOrderLineByBatches({
          it,
          res,
          prod: p,
          batchById: allBatchDocs,
          rateType,
          schemeBuy,
          schemeFree,
          allowStandardRateUpdate: rateType !== "custom",
        }).rows;
      });

      const batchDelta = new Map<string, number>();
      for (const [bid, q] of oldAllocated.entries()) batchDelta.set(bid, (batchDelta.get(bid) ?? 0) + q);
      for (const [bid, q] of newAllocated.entries()) batchDelta.set(bid, (batchDelta.get(bid) ?? 0) - q);
      for (const [bid, delta] of batchDelta.entries()) {
        if (delta !== 0 && allBatchDocs.has(bid)) tx.update(db.doc(`batches/${bid}`), { stock: FieldValue.increment(delta) });
      }
      for (const [pid, delta] of prodDelta.entries()) {
        if (delta !== 0 && (soldProdMap.has(pid) || prods.has(pid))) tx.update(db.doc(`products/${pid}`), { stock: FieldValue.increment(delta) });
      }
    }

    const finalGross = round2(finalLines.reduce((s, l) => s + num(l.gross), 0));
    const finalDiscount = round2(finalLines.reduce((s, l) => s + num(l.discount), 0));
    const finalGst = round2(finalLines.reduce((s, l) => s + num(l.gst), 0));
    const finalRawTotal = round2(finalLines.reduce((s, l) => s + num(l.amount), 0));
    const finalTotal = Math.round(finalRawTotal);
    const finalRoundOff = round2(finalTotal - finalRawTotal);

    const directBillNo = directBill ? formatBillNo(invSeries.prefix, num(invCounterSnap?.data()?.next, 1), fyInvCfg) : "";
    const orderStatus = directBill ? "billed" : (str(existing?.status) || "pending");
    const order = {
      orderNo,
      fyCode: fyCodeForDate(created),
      partyId,
      partyName: str(party.name),
      areaName: str(party.areaName),
      mrId: effectiveMrId,
      mrName: effectiveMrName,
      bookedById: str(existing?.bookedById) || me.uid,
      bookedByName: str(existing?.bookedByName) || me.name,
      rateType,
      items: finalLines,
      productIds: [...new Set(finalLines.map((l) => l.productId))],
      scheme: str(party.scheme),
      ...(isSampleParty ? { isSampleParty: true } : {}),
      subTotal: round2(finalGross - finalDiscount),
      discount: finalDiscount,
      gst: finalGst,
      rawTotal: finalRawTotal,
      roundOff: finalRoundOff,
      total: finalTotal,
      status: orderStatus,
      ...(directBillNo ? { billNo: directBillNo, billedAt: createdAt, statusBy: me.uid, statusAt: FieldValue.serverTimestamp() } : existing?.billNo ? { billNo: existing.billNo } : {}),
      ...(!directBill && billDateMs > 0 && existing?.billedAt ? { billedAt: createdAt } : !directBill && existing?.billedAt ? { billedAt: existing.billedAt } : {}),
      ...(existing?.dispatchedAt ? { dispatchedAt: existing.dispatchedAt } : {}),
      ...(existing?.deliveredAt ? { deliveredAt: existing.deliveredAt } : {}),
      ...(existing?.transport ? { transport: existing.transport } : {}),
      ...(existing?.lrNo ? { lrNo: existing.lrNo } : {}),
      ...(existing?.paidAmount != null ? { paidAmount: existing.paidAmount } : {}),
      ...(existing?.source ? { source: existing.source } : {}),
      ...(existing?.bookCode ? { bookCode: existing.bookCode } : {}),
      ...(existing?.isReturn ? { isReturn: existing.isReturn } : {}),
      remarks: str(d.remarks).slice(0, 500),
      dateKey: billDateMs > 0 ? istDayKey(created) : (str(existing?.dateKey) || istDayKey(created)),
      monthKey: billDateMs > 0 ? istMonthKey(created) : (str(existing?.monthKey) || istMonthKey(created)),
      orderedAt: existing?.orderedAt ?? existing?.createdAt ?? createdAt,
      createdAt,
      updatedAt: FieldValue.serverTimestamp(),
      ...(orderId ? { updatedBy: me.name } : {}),
      timeline: existing
        ? [...((existing.timeline as Array<Record<string, unknown>>) ?? []), { status: orderStatus, at: Timestamp.now(), by: me.name, note: "Bill modified by Admin" }]
        : [{ status: orderStatus, at: createdAt, by: me.name, ...(directBill ? { note: "Direct sale bill by Admin" } : {}) }],
    };

    if (!orderId) {
      tx.set(counterRef, { next: orderNo + 1 }, { merge: true });
      if (directBill && invCounterSnap) {
        tx.set(invCounterRef, { next: num(invCounterSnap.data()?.next, 1) + 1 }, { merge: true });
      }
    }
    for (const scItem of salePriceChanges) {
      tx.set(db.doc(`priceAlerts/saleprice_${orderRef.id}_${scItem.productId}`), {
        type: "sale_price",
        status: "pending",
        orderId: orderRef.id,
        orderNo,
        partyId,
        partyName: str(party.name),
        productId: scItem.productId,
        productName: scItem.productName,
        oldRate: scItem.oldRate,
        prevRate: scItem.prevRate,
        stdRate: scItem.stdRate,
        comparedWith: scItem.comparedWith,
        newRate: scItem.newRate,
        mrId: order.mrId,
        mrName: order.mrName,
        createdAt: FieldValue.serverTimestamp(),
        createdBy: order.mrName,
      });
    }
    tx.set(orderRef, order);

    if (directBill || wasSold) {
      if (oldPartySnap?.exists) {
        tx.update(oldPartySnap.ref, { outstanding: FieldValue.increment(-num(existing?.total)) });
        tx.update(partyRef, { lastOrderAt: createdAt, lastOrderTotal: finalTotal, outstanding: FieldValue.increment(finalTotal) });
      } else {
        const diff = round2(finalTotal - num(existing?.total));
        tx.update(partyRef, {
          lastOrderAt: createdAt,
          lastOrderTotal: finalTotal,
          ...(diff !== 0 ? { outstanding: FieldValue.increment(diff) } : {}),
        });
      }
    } else {
      tx.update(partyRef, { lastOrderAt: createdAt, lastOrderTotal: finalTotal });
    }

    oldHistSnaps.forEach((hs) => {
      if (!hs.exists) return;
      const prev = ((hs.data()?.entries ?? []) as Array<Record<string, unknown>>).filter((e) => e.orderId !== orderRef.id);
      if (prev.length === 0) tx.delete(hs.ref);
      else tx.set(hs.ref, { ...hs.data(), lastDate: prev[0]?.date ?? createdAt, entries: prev });
    });

    histSnaps.forEach((hs, idx) => {
      const pid = histIds[idx];
      const line = finalLines.find((l) => l.productId === pid);
      const prev = ((hs.data()?.entries ?? []) as Array<Record<string, unknown>>).filter((e) => e.orderId !== orderRef.id);
      const entries = line
        ? [{ orderId: orderRef.id, orderNo, date: createdAt, qty: line.qty, free: line.free, rate: line.rate, discPct: line.discPct, gstPct: line.gstPct, amount: line.amount }, ...prev].slice(0, 5)
        : prev;
      if (entries.length === 0) {
        if (hs.exists) tx.delete(hs.ref);
        return;
      }
      tx.set(hs.ref, {
        partyId, productId: pid, productName: line?.productName ?? hs.data()?.productName ?? "",
        lastDate: entries[0]?.date ?? createdAt, entries,
      });
    });

    writeAuditLog(tx, {
      vouchType: existing?.isReturn ? "SR" : "SL",
      bookCode: str(existing?.bookCode) || (party.gstNo ? "SLTICAS" : "SLRETA"),
      invoiceNo: directBillNo || str(existing?.billNo) || `#${orderNo}`,
      docId: orderRef.id,
      entryType: existing ? "Edit" : "Add",
      partyName: str(party.name),
      amount: finalTotal,
      ...(existing ? { prevAmount: num(existing.total) } : {}),
      note: directBill ? `Direct sale bill (${finalLines.length} items)` : existing ? `Bill edited (${finalLines.length} items)` : `Order placed (${finalLines.length} items)`,
      invDate: createdAt instanceof Timestamp ? createdAt : Timestamp.fromDate(created),
      userId: me.uid,
      userName: me.name,
      machineName: me.isAdmin ? "Admin Web" : "Salesman App",
    });

    return { orderId: orderRef.id, orderNo, ...(directBillNo ? { billNo: directBillNo } : {}), total: finalTotal };
  });

  await invalidateAdminDashboardCache();
  return result;
});

/** Order flow: pending → billed → ready → dispatched → delivered (or cancelled). */
export const ORDER_FLOW = ["pending", "billed", "ready", "dispatched", "delivered"] as const;
const SOLD = new Set(["billed", "ready", "dispatched", "delivered"]);
const wasSoldStatus = (s: string) => SOLD.has(s);

/**
 * Admin: move an order along the flow.
 * - pending → any sold status: assigns an invoice no., allocates stock batch-wise (nearest expiry first,
 *   expired batches skipped), reduces product stock and adds the bill to the party outstanding.
 * - sold → pending / cancelled: restores the allocated stock and reverses the outstanding.
 * Every change is appended to `timeline` (with optional transport / LR no. / note for dispatch).
 */
export const setOrderStatus = onCall(async (req) => {
  const me = await caller(req);
  const orderId = str(req.data?.orderId);
  const status = str(req.data?.status);
  if (![...ORDER_FLOW, "cancelled"].includes(status)) throw new HttpsError("invalid-argument", "Bad status.");
  let mrCanAdvanceStage = true;
  if (!me.isAdmin) {
    const scSnap = await db.doc("settings/saleControls").get();
    const rule = ((scSnap.data()?.mrRules ?? {}) as Record<string, any>)[me.uid] ?? {};
    mrCanAdvanceStage = rule.canAdvanceStage === true;
    if (status === "billed") {
      if (rule.canGenerateBill !== true) throw new HttpsError("permission-denied", "Admin permission required to generate bills.");
    } else if (status === "cancelled" || status === "pending") {
      throw new HttpsError("permission-denied", "Only admin can cancel or reopen bills.");
    } else if (!mrCanAdvanceStage && new Set(["ready", "dispatched", "delivered"]).has(status)) {
      throw new HttpsError("permission-denied", "Admin permission required to advance order stages.");
    }
  }
  const note = str(req.data?.note).slice(0, 300);
  const transport = str(req.data?.transport).slice(0, 100);
  const lrNo = str(req.data?.lrNo).slice(0, 60);
  const hasDeliveryMr = me.isAdmin && req.data?.deliveryMrId !== undefined;
  const nextDeliveryMrId = hasDeliveryMr ? str(req.data?.deliveryMrId) : "";
  const delMrSnap = hasDeliveryMr && nextDeliveryMrId ? await db.doc(`users/${nextDeliveryMrId}`).get() : null;
  if (hasDeliveryMr && nextDeliveryMrId && !delMrSnap?.exists && !str(req.data?.deliveryMrName)) {
    throw new HttpsError("not-found", "Delivery salesman not found.");
  }
  const nextDeliveryMrName = hasDeliveryMr && nextDeliveryMrId
    ? (delMrSnap?.exists ? str(delMrSnap.data()!.name) : str(req.data?.deliveryMrName))
    : "";

  const reqBillDateMs = me.isAdmin ? num(req.data?.billDate) : 0;
  const billEffectiveDate = reqBillDateMs > 0 ? new Date(reqBillDateMs) : new Date();
  const fyInvCfg = await getFyInvoiceConfig(billEffectiveDate);
  const preStatusSnap = await db.doc(`orders/${orderId}`).get();
  if (!preStatusSnap.exists) throw new HttpsError("not-found", "Order not found.");
  const preStatusData = preStatusSnap.data()!;
  const preDate = (preStatusData.billedAt as Timestamp | undefined)?.toDate?.() ?? (preStatusData.createdAt as Timestamp | undefined)?.toDate?.() ?? new Date();
  if (SOLD.has(str(preStatusData.status))) {
    await assertDateWritable(preDate, { stockMutation: !SOLD.has(status) });
  } else if (SOLD.has(status)) {
    await assertDateWritable(billEffectiveDate, { stockMutation: true });
  }

  let resultBillNo = "";
  let deliveryMrIdUpdated = false;
  await db.runTransaction(async (tx) => {
    const ref = db.doc(`orders/${orderId}`);
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError("not-found", "Order not found.");
    const o = s.data()!;
    if (!me.isAdmin && status === "billed" && str(o.mrId) !== me.uid && str(o.bookedById) !== me.uid && str(o.deliveryMrId) !== me.uid) {
      throw new HttpsError("permission-denied", "You can only generate bills for your own or assigned orders.");
    }
    if (!me.isAdmin && new Set(["ready", "dispatched", "delivered"]).has(status) && str(o.deliveryMrId) !== me.uid) {
      throw new HttpsError(
        "permission-denied",
        str(o.deliveryMrId)
          ? "Only the assigned delivery salesman or Admin can update post-bill stages."
          : "Assign a delivery salesman first — only Admin or the assigned delivery salesman can mark Product Ready.",
      );
    }
    resultBillNo = str(o.billNo);

    const writeDeliveryNotification = (billLabel: string) => {
      if (!hasDeliveryMr || !nextDeliveryMrId || nextDeliveryMrId === str(o.deliveryMrId)) return;
      const notifRef = db.collection("notifications").doc();
      const isOwnOrder = nextDeliveryMrId === str(o.mrId);
      const netAmt = isOwnOrder ? Math.round(num(o.total)) : 0;
      tx.set(notifRef, {
        userId: nextDeliveryMrId,
        userName: nextDeliveryMrName,
        type: "delivery_assigned",
        orderId,
        orderNo: num(o.orderNo),
        billNo: billLabel,
        partyId: str(o.partyId),
        partyName: str(o.partyName),
        areaName: str(o.areaName),
        total: netAmt,
        title: `Delivery assigned · ${billLabel}`,
        message: isOwnOrder
          ? `You have to deliver order ${billLabel} for ${str(o.partyName)}${o.areaName ? ` (${str(o.areaName)})` : ""} · Rs. ${netAmt.toLocaleString("en-IN")}.`
          : `You have to deliver ${billLabel} for ${str(o.partyName)}${o.areaName ? ` (${str(o.areaName)})` : ""}.`,
        read: false,
        createdAt: FieldValue.serverTimestamp(),
        createdBy: me.name,
      });
    };

    if (o.status === status) {
      if (hasDeliveryMr && nextDeliveryMrId !== str(o.deliveryMrId)) {
        const billLabel = resultBillNo || `#${num(o.orderNo)}`;
        tx.update(ref, {
          deliveryMrId: nextDeliveryMrId,
          deliveryMrName: nextDeliveryMrName,
          updatedAt: FieldValue.serverTimestamp(),
          updatedBy: me.name,
          timeline: FieldValue.arrayUnion({
            status: o.status,
            at: Timestamp.now(),
            by: me.name,
            note: nextDeliveryMrId ? `Delivery assigned -> ${nextDeliveryMrName}` : "Delivery salesman cleared",
          }),
        });
        writeDeliveryNotification(billLabel);
        deliveryMrIdUpdated = true;
      }
      return;
    }
    if (o.status === "cancelled" && !me.isAdmin) throw new HttpsError("failed-precondition", "A cancelled order can't be reopened.");
    if (wasSoldStatus(o.status) && status === "pending" && !me.isAdmin) throw new HttpsError("failed-precondition", "The bill is already generated — the order can't go back to editable. Cancel it instead.");
    const wasSold = SOLD.has(o.status), willSold = SOLD.has(status);
    const appOrder = !o.source; // NeoSoft-imported bills are already reflected in stock
    let items = (o.items ?? []) as Array<Record<string, any>>;
    const rawAllocations = Array.isArray(req.data?.allocations) ? (req.data.allocations as Array<unknown>) : null;
    const update: Record<string, unknown> = {};

    // ---------- reads (all before writes)
    const allocate = appOrder && !wasSold && willSold;
    const restore = appOrder && wasSold && !willSold;
    const pids = [...new Set(items.map((i) => str(i.productId)))];
    const prodSnaps = allocate ? await tx.getAll(...pids.map((id) => db.doc(`products/${id}`))) : [];
    const batchSnaps = allocate ? await Promise.all(pids.map((id) => tx.get(db.collection("batches").where("productId", "==", id)))) : [];
    const needNewBillNo = willSold && !o.billNo;
    const partySnap = willSold && o.partyId ? await tx.get(db.doc(`parties/${o.partyId}`)) : null;
    if (willSold && partySnap?.exists) {
      const partyData = partySnap.data()!;
      if (partyData.approval === "pending") {
        throw new HttpsError("failed-precondition", "This party is awaiting admin approval — check & approve the party before generating a bill.");
      }
      if (partyData.approval === "rejected") {
        throw new HttpsError("failed-precondition", "This party was rejected by admin.");
      }
    }
    const billSeries = needNewBillNo ? invoiceSeriesForParty(partySnap?.data(), fyInvCfg) : null;
    const counterSnap = billSeries ? await tx.get(db.doc(billSeries.counterDoc)) : null;

    // ---------- stock
    if (allocate) {
      const now = Date.now();
      const prods = new Map(prodSnaps.map((p) => [p.id, (p.data() ?? {}) as Record<string, any>]));
      const batchById = new Map<string, Record<string, any>>();
      for (const s of batchSnaps) {
        for (const d of s.docs) batchById.set(d.id, { id: d.id, ...d.data() });
      }
      const pool = new Map(pids.map((id, i) => [id, batchSnaps[i].docs
        .map((d) => ({ id: d.id, ...d.data() }) as Record<string, any>)
        .filter((b) => batchExpiryMs(b) >= now)
        .sort((a, b) => (num(a.stock) > 0 ? 0 : 1) - (num(b.stock) > 0 ? 0 : 1) || batchExpiryMs(a) - batchExpiryMs(b))]));
      const taken = new Map<string, number>();
      const oRateType = str(o.rateType);
      const schMatch = /^\s*(\d+)\s*\+\s*(\d+)\s*$/.exec(str(o.scheme));
      const schBuy = schMatch ? Number(schMatch[1]) : 0;
      const schFree = schMatch ? Number(schMatch[2]) : 0;
      let rateUpdated = false;
      let splitOccurred = false;
      items = items.flatMap((it, idx) => {
        const pid = str(it.productId);
        const p = prods.get(pid) ?? {};
        const picks = rawAllocations && Array.isArray(rawAllocations[idx]) && (rawAllocations[idx] as Array<unknown>).length > 0
          ? (rawAllocations[idx] as Array<Record<string, unknown>>)
          : null;
        const res = allocateLineBatches({
          pid,
          productName: str(it.productName),
          need: num(it.qty) + num(it.free),
          allBatches: pool.get(pid) ?? [],
          rawPicks: picks,
          prefBatchId: str(it.batchId),
          taken,
          stockOf: (b) => num(b.stock),
          fallbackProd: p,
        });
        const allowStd = oRateType === "net" || oRateType === "retail" || oRateType === "ptr" || oRateType === "pts" || it.ptrToNet === true;
        const splitRes = splitOrderLineByBatches({
          it,
          res,
          prod: p,
          batchById,
          rateType: oRateType === "ptr" ? "retail" : oRateType,
          schemeBuy: schBuy,
          schemeFree: schFree,
          allowStandardRateUpdate: allowStd,
        });
        if (splitRes.rateUpdated) rateUpdated = true;
        if (splitRes.splitOccurred) splitOccurred = true;
        return splitRes.rows;
      });
      taken.forEach((q, id) => tx.update(db.doc(`batches/${id}`), { stock: FieldValue.increment(-q) }));
      items.forEach((it) => tx.update(db.doc(`products/${it.productId}`), { stock: FieldValue.increment(-(num(it.qty) + num(it.free))) }));
      update.items = items;
      update.productIds = [...new Set(items.map((it) => str(it.productId)))];
      if (rateUpdated || splitOccurred) {
        const grossSum = round2(items.reduce((s, l) => s + num(l.gross, num(l.qty) * num(l.rate)), 0));
        const discSum = round2(items.reduce((s, l) => s + num(l.discount, (num(l.qty) * num(l.rate) * num(l.discPct)) / 100), 0));
        const gstSum = round2(items.reduce((s, l) => s + num(l.gst), 0));
        const rawTotal = round2(items.reduce((s, l) => s + num(l.amount), 0));
        const nextTotal = Math.round(rawTotal);
        update.subTotal = round2(grossSum - discSum);
        update.discount = discSum;
        update.gst = gstSum;
        update.rawTotal = rawTotal;
        update.total = nextTotal;
        update.roundOff = round2(nextTotal - rawTotal);
      }
    }
    if (restore) {
      items.forEach((it) => {
        ((it.alloc ?? []) as Array<Record<string, any>>).forEach((a) => tx.update(db.doc(`batches/${a.batchId}`), { stock: FieldValue.increment(num(a.qty)) }));
        tx.update(db.doc(`products/${it.productId}`), { stock: FieldValue.increment(num(it.qty) + num(it.free)) });
      });
      update.items = items.map((it) => ({ ...it, alloc: [], shortQty: 0 }));
    }

    if (counterSnap && billSeries) {
      const n = num(counterSnap.data()?.next, 1);
      tx.set(counterSnap.ref, { next: n + 1 }, { merge: true });
      update.billNo = formatBillNo(billSeries.prefix, n, fyInvCfg);
      resultBillNo = update.billNo as string;
      const billTs = reqBillDateMs > 0 ? Timestamp.fromMillis(reqBillDateMs) : Timestamp.now();
      const billDt = billTs.toDate();
      update.billedAt = billTs;
      update.createdAt = billTs;
      update.dateKey = istDayKey(billDt);
      update.monthKey = istMonthKey(billDt);
      update.fyCode = fyCodeForDate(billDt);
      if (!o.orderedAt && o.createdAt) update.orderedAt = o.createdAt;
    }

    const orderTotal = update.total != null ? num(update.total) : num(o.total);
    let delta = 0;
    if (!wasSold && willSold) delta = orderTotal;
    if (wasSold && !willSold) delta = -orderTotal;
    if (delta !== 0 || (counterSnap && billSeries)) {
      tx.update(db.doc(`parties/${o.partyId}`), {
        ...(delta !== 0 ? { outstanding: FieldValue.increment(delta) } : {}),
        ...(counterSnap && billSeries ? { lastOrderAt: update.billedAt } : {}),
      });
    }
    if (hasDeliveryMr && nextDeliveryMrId !== str(o.deliveryMrId)) {
      update.deliveryMrId = nextDeliveryMrId;
      update.deliveryMrName = nextDeliveryMrName;
      writeDeliveryNotification(str(update.billNo ?? o.billNo) || `#${num(o.orderNo)}`);
      deliveryMrIdUpdated = true;
    }
    if (status === "dispatched") Object.assign(update, { transport, lrNo, dispatchedAt: Timestamp.now() });
    if (status === "delivered") update.deliveredAt = Timestamp.now();
    tx.update(ref, {
      ...update, status, statusBy: me.uid, statusAt: FieldValue.serverTimestamp(),
      timeline: FieldValue.arrayUnion({ status, at: Timestamp.now(), by: me.name, note: [note, transport && `Transport: ${transport}`, lrNo && `LR: ${lrNo}`].filter(Boolean).join(" · ") }),
    });
    writeAuditLog(tx, {
      vouchType: o.isReturn ? "SR" : "SL",
      bookCode: str(o.bookCode) || "SLTICAS",
      invoiceNo: str(update.billNo ?? o.billNo) || `#${num(o.orderNo)}`,
      docId: orderId,
      entryType: "Edit",
      partyName: str(o.partyName),
      amount: orderTotal,
      prevAmount: num(o.total),
      note: `Status -> ${status}${note ? ` (${note})` : ""}`,
      invDate: (update.billedAt as Timestamp | undefined) ?? (o.createdAt as Timestamp | undefined),
      userId: me.uid,
      userName: me.name,
      machineName: me.isAdmin ? "Admin Web" : "Salesman App",
    });
  });
  await invalidateAdminDashboardCache();
  return { ok: true, orderId, billNo: resultBillNo, ...(deliveryMrIdUpdated ? { deliveryMrIdUpdated: true } : {}) };
});

/** Record a receipt against a party; reduces outstanding. */
export const recordPayment = onCall(async (req) => {
  const me = await caller(req);
  const partyId = str(req.data?.partyId);
  const amount = round2(num(req.data?.amount));
  const rawCnAllocs = Array.isArray(req.data?.cnAllocations)
    ? (req.data.cnAllocations as Array<Record<string, unknown>>)
        .map((r) => ({ id: str(r?.id ?? r?.cnId), amount: round2(num(r?.amount)) }))
        .filter((a) => a.id && a.amount > 0)
    : [];
  if (amount <= 0 && rawCnAllocs.length === 0) {
    throw new HttpsError("invalid-argument", "Amount must be positive (or select a CN to adjust).");
  }
  if (amount > 100_000_000) {
    throw new HttpsError("invalid-argument", "Amount exceeds maximum allowed limit.");
  }
  const payNow = new Date();
  const payFyCode = await assertDateWritable(payNow);
  const partyRef = db.doc(`parties/${partyId}`);
  const payRef = db.collection("payments").doc();
  const mode = amount <= 0 && rawCnAllocs.length > 0 ? "CN Adjustment" : (str(req.data?.mode) || "Cash");
  const reference = str(req.data?.reference).slice(0, 100);
  const requireApproval = req.data?.requireApproval === true || !me.isAdmin;
  const requestedColReqId = str(req.data?.collectionRequestId);
  const rawAllocs = Array.isArray(req.data?.billAllocations)
    ? (req.data.billAllocations as Array<Record<string, unknown>>)
        .map((r) => ({ id: str(r?.id ?? r?.billId), amount: round2(num(r?.amount)) }))
        .filter((a) => a.id && a.amount > 0)
    : [];
  // Every party receipt also posts to the Cash Book (cash) or the Bank Book (cheque / UPI / NEFT …).
  const book = /^cash$/i.test(mode) ? "cash" : "bank";
  const acc = await bookAccount(book);
  const entryRef = db.collection("bookEntries").doc(`pay-${payRef.id}`);
  let savedAllocs: Array<{ billId: string; billNo: string; amount: number }> = [];
  await db.runTransaction(async (tx) => {
    const p = await tx.get(partyRef);
    if (!p.exists) throw new HttpsError("not-found", "Party not found.");
    const billSnaps = rawAllocs.length ? await tx.getAll(...rawAllocs.map((a) => db.doc(`orders/${a.id}`))) : [];
    const cnSnaps = rawCnAllocs.length ? await tx.getAll(...rawCnAllocs.map((a) => db.doc(`orders/${a.id}`))) : [];
    const explicitReqSnap = requestedColReqId ? await tx.get(db.doc(`paymentCollectionRequests/${requestedColReqId}`)) : null;
    const matchedReqSnap = (!explicitReqSnap?.exists && partyId)
      ? await tx.get(db.collection("paymentCollectionRequests").where("partyId", "==", partyId).where("toMrId", "==", me.uid).where("status", "==", "requested").limit(3))
      : null;
    const remSnap = !requireApproval
      ? await tx.get(db.collection("notifications").where("partyId", "==", partyId).where("type", "==", "payment_reminder").where("resolved", "==", false))
      : null;
    const linkedReqs: FirebaseFirestore.DocumentSnapshot[] = [];
    if (explicitReqSnap?.exists && str(explicitReqSnap.data()?.status) === "requested") {
      const reqData = explicitReqSnap.data()!;
      if (str(reqData.partyId) !== partyId) {
        throw new HttpsError("invalid-argument", "Collection request does not match this party.");
      }
      if (!me.isAdmin && str(reqData.toMrId) !== me.uid && str(reqData.fromMrId) !== me.uid) {
        throw new HttpsError("permission-denied", "This collection request is not assigned to you.");
      }
      linkedReqs.push(explicitReqSnap);
    } else if (matchedReqSnap && !matchedReqSnap.empty) {
      linkedReqs.push(...matchedReqSnap.docs);
    }
    const primaryReq = linkedReqs[0];
    const primaryReqData = primaryReq?.data();
    const { cnAllocations, cnTotal } = resolveCnAllocs(rawCnAllocs, cnSnaps, "party", partyId, p.data(), new Map());
    const billAllocations: Array<{ billId: string; billNo: string; amount: number }> = [];
    rawAllocs.forEach((a, i) => {
      const bs = billSnaps[i];
      if (!bs?.exists) return;
      const b = bs.data()!;
      if (!billBelongsToAccount(b, "party", partyId, p.data())) throw new HttpsError("invalid-argument", "Bill does not belong to party.");
      billAllocations.push({ billId: a.id, billNo: str(b.billNo) || `#${num(b.orderNo)}`, amount: a.amount });
      if (!requireApproval) tx.update(bs.ref, { paidAmount: FieldValue.increment(a.amount) });
    });
    if (!requireApproval) {
      for (const ca of cnAllocations) {
        tx.update(db.doc(`orders/${ca.cnId}`), { cnUsedAmount: FieldValue.increment(ca.amount) });
      }
      remSnap?.docs.forEach((nDoc) => {
        tx.update(nDoc.ref, { resolved: true, read: true, resolvedAt: FieldValue.serverTimestamp(), resolvedBy: me.name, resolvedPaymentId: payRef.id });
      });
    }
    savedAllocs = billAllocations;
    const settledTot = round2(amount + cnTotal);
    const pureCnOnly = amount <= 0 && cnTotal > 0;
    tx.set(payRef, {
      partyId, partyName: p.data()!.name, amount,
      mode, reference,
      book, accountBookId: acc.id,
      fyCode: payFyCode,
      approval: requireApproval ? "pending" : "approved",
      ...(primaryReq ? {
        collectionRequestId: primaryReq.id,
        requestedByMrId: str(primaryReqData?.fromMrId),
        requestedByMrName: str(primaryReqData?.fromMrName),
      } : {}),
      ...(billAllocations.length ? { billAllocations } : {}),
      ...(cnAllocations.length ? { cnAllocations, cnTotal } : {}),
      date: FieldValue.serverTimestamp(), mrId: me.uid, mrName: me.name,
      ...(requireApproval || pureCnOnly ? {} : { bookEntryId: entryRef.id }),
    });
    for (const rDoc of linkedReqs) {
      tx.update(rDoc.ref, {
        status: requireApproval ? "pending_approval" : "approved",
        paymentId: payRef.id,
        collectedAmount: amount,
        mode,
        reference,
        ...(billAllocations.length ? { billAllocations } : {}),
        collectedByMrId: me.uid,
        collectedByMrName: me.name,
        collectedAt: FieldValue.serverTimestamp(),
        ...(requireApproval ? {} : { decidedBy: me.name, decidedAt: FieldValue.serverTimestamp() }),
      });
    }
    if (!requireApproval) {
      if (!pureCnOnly) {
        tx.set(entryRef, {
          ...entryBase(book, acc.id, "receipt", amount, new Date()), accountKind: "party", accountId: partyId, accountName: str(p.data()!.name),
          accountGroup: "Sundry Debtors", narration: `Received by ${me.name}`, chequeNo: reference, mode, voucherNo: "", source: "Party receipt",
          ...(billAllocations.length ? { billAllocations } : {}),
          ...(cnAllocations.length ? { cnAllocations, cnTotal } : {}),
          paymentId: payRef.id, createdBy: me.uid, createdByName: me.name, createdAt: FieldValue.serverTimestamp(),
        });
      }
      tx.update(partyRef, { outstanding: FieldValue.increment(-settledTot), lastPaymentAt: FieldValue.serverTimestamp() });
    }
    tx.set(db.doc(`priceAlerts/pay_${payRef.id}`), {
      type: "payment_collection",
      status: "pending",
      paymentId: payRef.id,
      partyId,
      partyName: str(p.data()!.name),
      mrId: me.uid,
      mrName: me.name,
      amount,
      mode,
      approval: requireApproval ? "pending" : "approved",
      createdAt: FieldValue.serverTimestamp(),
      createdBy: me.name,
    });
    writeAuditLog(tx, {
      vouchType: book === "cash" ? "CB" : "BK",
      bookCode: book === "cash" ? "CASH" : "BANK",
      invoiceNo: payRef.id.slice(-6).toUpperCase(),
      docId: payRef.id,
      entryType: "Add",
      partyName: str(p.data()!.name),
      amount,
      note: `Receipt (${mode})${requireApproval ? " [Pending]" : ""}`,
      userId: me.uid,
      userName: me.name,
      machineName: me.isAdmin ? "Admin Web" : "Salesman App",
    });
  });
  await invalidateAdminDashboardCache();
  return { paymentId: payRef.id, approval: requireApproval ? "pending" : "approved", billAllocations: savedAllocs };
});

/** MR-to-MR: Request another salesman to collect payment for a party/bill; notifies target MR and surfaces in Admin. */
export const createPaymentCollectionRequest = onCall(async (req) => {
  const me = await caller(req);
  const partyId = str(req.data?.partyId);
  const toMrId = str(req.data?.toMrId);
  const note = str(req.data?.note).slice(0, 200);
  const rawAllocs = Array.isArray(req.data?.billAllocations)
    ? (req.data.billAllocations as Array<Record<string, unknown>>)
        .map((r) => ({ id: str(r?.id ?? r?.billId), amount: round2(num(r?.amount)) }))
        .filter((a) => a.id && a.amount > 0)
    : [];
  let amount = round2(num(req.data?.amount));
  if (amount <= 0 && rawAllocs.length > 0) {
    amount = round2(rawAllocs.reduce((s, a) => s + a.amount, 0));
  }
  if (!partyId || !toMrId) {
    throw new HttpsError("invalid-argument", "Party and target salesman are required.");
  }
  if (amount <= 0) {
    throw new HttpsError("invalid-argument", "Collection amount must be greater than zero.");
  }
  if (amount > 100_000_000) {
    throw new HttpsError("invalid-argument", "Collection amount exceeds maximum allowed limit.");
  }

  const partyRef = db.doc(`parties/${partyId}`);
  const toUserRef = db.doc(`users/${toMrId}`);
  const reqRef = db.collection("paymentCollectionRequests").doc();
  const notifRef = db.collection("notifications").doc();

  await db.runTransaction(async (tx) => {
    const [pSnap, uSnap] = await Promise.all([tx.get(partyRef), tx.get(toUserRef)]);
    if (!pSnap.exists) throw new HttpsError("not-found", "Party not found.");
    if (!uSnap.exists || uSnap.data()?.active === false) {
      throw new HttpsError("not-found", "Target salesman not found or inactive.");
    }
    const billSnaps = rawAllocs.length ? await tx.getAll(...rawAllocs.map((a) => db.doc(`orders/${a.id}`))) : [];
    const billAllocations: Array<{ billId: string; billNo: string; amount: number }> = [];
    rawAllocs.forEach((a, i) => {
      const bs = billSnaps[i];
      if (!bs?.exists) return;
      const b = bs.data()!;
      if (!billBelongsToAccount(b, "party", partyId, pSnap.data())) {
        throw new HttpsError("invalid-argument", "Bill does not belong to party.");
      }
      billAllocations.push({ billId: a.id, billNo: str(b.billNo) || `#${num(b.orderNo)}`, amount: a.amount });
    });

    const pData = pSnap.data()!;
    const uData = uSnap.data()!;
    const partyName = str(pData.name);
    const areaName = str(pData.areaName);
    const toMrName = str(uData.name || uData.username || "Salesman");
    const msg = `${me.name} requested you to collect ₹${amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })} from ${partyName}${areaName ? ` (${areaName})` : ""}${note ? ` · ${note}` : ""}. Active until approved.`;

    tx.set(reqRef, {
      partyId,
      partyName,
      areaName,
      fromMrId: me.uid,
      fromMrName: me.name,
      toMrId,
      toMrName,
      amount,
      ...(billAllocations.length ? { billAllocations } : {}),
      note,
      status: "requested",
      notificationId: notifRef.id,
      createdAt: FieldValue.serverTimestamp(),
    });

    tx.set(notifRef, {
      userId: toMrId,
      userName: toMrName,
      type: "payment_reminder",
      requestId: reqRef.id,
      fromMrId: me.uid,
      fromMrName: me.name,
      partyId,
      partyName,
      areaName,
      total: amount,
      amount,
      title: `Collection request · ${partyName}`,
      message: msg,
      read: false,
      resolved: false,
      createdAt: FieldValue.serverTimestamp(),
      createdBy: me.name,
    });
  });

  return { id: reqRef.id, status: "requested" };
});

/** Admin: delete a sales order/invoice cleanly, restoring batch & product stock and reversing party outstanding. */
export const deleteOrder = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const orderId = str(req.data?.orderId);
  if (!orderId) throw new HttpsError("invalid-argument", "Order ID required.");

  const ref = db.doc(`orders/${orderId}`);
  const preDel = await ref.get();
  if (!preDel.exists) throw new HttpsError("not-found", "Order not found.");
  const preDelData = preDel.data()!;
  const preDelDate = (preDelData.billedAt as Timestamp | undefined)?.toDate?.() ?? (preDelData.createdAt as Timestamp | undefined)?.toDate?.() ?? new Date();
  await assertDateWritable(preDelDate, { stockMutation: SOLD.has(str(preDelData.status)) || Boolean(preDelData.isReturn) });
  const fyInvCfg = await getFyInvoiceConfig(preDelDate);
  const preBillInfo = !preDelData.isReturn ? parseGeneratedBillNo(str(preDelData.billNo), fyInvCfg) : null;
  const preOrderNo = num(preDelData.orderNo);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "Order not found.");
    const o = snap.data()!;
    const partyId = str(o.partyId);
    const partySnap = partyId ? await tx.get(db.doc(`parties/${partyId}`)) : null;
    const items = (o.items ?? []) as Array<Record<string, any>>;
    const pids = [...new Set(items.map((it) => str(it.productId)).filter(Boolean))];
    const prodSnaps = pids.length ? await tx.getAll(...pids.map((id) => db.doc(`products/${id}`))) : [];
    const existingProds = new Set(prodSnaps.filter((s) => s.exists).map((s) => s.id));
    const batchIds = [...new Set(items.flatMap((it) => [str(it.batchId), ...((it.alloc ?? []) as Array<Record<string, any>>).map((a) => str(a.batchId))]).filter(Boolean))];
    const bSnaps = batchIds.length ? await tx.getAll(...batchIds.map((id) => db.doc(`batches/${id}`))) : [];
    const existingBatches = new Set(bSnaps.filter((s) => s.exists).map((s) => s.id));

    const billInfo = !o.isReturn ? parseGeneratedBillNo(str(o.billNo), fyInvCfg) : null;
    const invCounterRef = billInfo ? db.doc(billInfo.counterDoc) : null;
    const seriesOrdersSnap = billInfo && preBillInfo && billInfo.seriesPrefix === preBillInfo.seriesPrefix
      ? await tx.get(
          db.collection("orders")
            .where("billNo", ">=", billInfo.seriesPrefix)
            .where("billNo", "<=", `${billInfo.seriesPrefix}\uf8ff`)
            .select("billNo"),
        )
      : null;
    const orderNoVal = num(o.orderNo);
    const higherOrdSnap = orderNoVal > 0 && orderNoVal === preOrderNo
      ? await tx.get(db.collection("orders").where("orderNo", ">", orderNoVal).limit(1).select("orderNo"))
      : null;
    const topOrdSnap = higherOrdSnap && higherOrdSnap.empty
      ? await tx.get(db.collection("orders").orderBy("orderNo", "desc").limit(2).select("orderNo"))
      : null;

    const appOrder = !o.source;
    const wasSold = SOLD.has(str(o.status));
    if (appOrder && o.isReturn) {
      for (const it of items) {
        const lineType = str(it.returnType) || str(o.returnType);
        if (lineType !== "normal") continue;
        const pid = str(it.productId);
        const q = Math.abs(num(it.qty));
        if (pid && existingProds.has(pid) && q > 0) tx.update(db.doc(`products/${pid}`), { stock: FieldValue.increment(-q) });
        const bid = str(it.batchId);
        if (bid && existingBatches.has(bid) && q > 0) tx.update(db.doc(`batches/${bid}`), { stock: FieldValue.increment(-q) });
      }
    } else if (appOrder && wasSold) {
      for (const it of items) {
        const pid = str(it.productId);
        const totalOut = num(it.qty) + num(it.free);
        if (pid && existingProds.has(pid) && totalOut > 0) tx.update(db.doc(`products/${pid}`), { stock: FieldValue.increment(totalOut) });
        for (const a of (it.alloc ?? []) as Array<Record<string, any>>) {
          const bid = str(a.batchId);
          const q = num(a.qty);
          if (bid && existingBatches.has(bid) && q > 0) tx.update(db.doc(`batches/${bid}`), { stock: FieldValue.increment(q) });
        }
      }
    }

    if (o.isReturn && o.cnMode === "manual") {
      if (num(o.cnUsedAmount) > 0.01) {
        throw new HttpsError("failed-precondition", "This sale return CN is already adjusted in a receipt — edit or delete that receipt first.");
      }
    } else if ((wasSold || o.isReturn) && partySnap?.exists) {
      tx.update(partySnap.ref, { outstanding: FieldValue.increment(-num(o.total)) });
    }
    writeAuditLog(tx, {
      vouchType: o.isReturn ? "SR" : "SL",
      bookCode: str(o.bookCode) || "SLTICAS",
      invoiceNo: str(o.billNo) || `#${num(o.orderNo)}`,
      docId: orderId,
      entryType: "Delete",
      partyName: str(o.partyName),
      amount: 0,
      prevAmount: num(o.total),
      note: `Deleted ${o.isReturn ? "Sales Return" : "Sales Order"}`,
      invDate: (o.billedAt as Timestamp | undefined) ?? (o.createdAt as Timestamp | undefined),
      userId: me.uid,
      userName: me.name,
    });
    if (billInfo && invCounterRef && seriesOrdersSnap) {
      let maxRemainingSeq = 0;
      for (const sd of seriesOrdersSnap.docs) {
        if (sd.id === orderId) continue;
        const m = billInfo.regex.exec(str(sd.data().billNo));
        if (m) {
          const q = Number(m[1]);
          if (q > maxRemainingSeq) maxRemainingSeq = q;
        }
      }
      if (billInfo.seq > maxRemainingSeq) {
        tx.set(invCounterRef, { next: maxRemainingSeq + 1 }, { merge: true });
      }
    }
    if (topOrdSnap) {
      let maxRemainingOrd = 0;
      for (const td of topOrdSnap.docs) {
        if (td.id === orderId) continue;
        const q = num(td.data().orderNo);
        if (q > maxRemainingOrd) maxRemainingOrd = q;
      }
      if (orderNoVal > maxRemainingOrd) {
        tx.set(db.doc("counters/orders"), { next: maxRemainingOrd + 1 }, { merge: true });
      }
    }
    tx.delete(ref);
  });
  await invalidateAdminDashboardCache();
  return { ok: true };
});

/** Save a Sales Return (Normal, Expired, or Damaged). Only Normal returns add qty back to sellable stock. */
export const saveSaleReturn = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const d = (req.data ?? {}) as Record<string, unknown>;
  const partyId = str(d.partyId);
  const returnType = d.returnType === "expired" ? "expired" : d.returnType === "damaged" ? "damaged" : "normal";
  const billDate = d.billDate ? new Date(num(d.billDate, Date.now())) : new Date();
  const remarks = str(d.remarks).slice(0, 500);
  const rawItems = (Array.isArray(d.items) ? d.items : []) as Array<Record<string, unknown>>;
  if (!partyId) throw new HttpsError("invalid-argument", "Party is required.");
  if (!rawItems.length) throw new HttpsError("invalid-argument", "Add at least one returned item.");
  const retFyCode = await assertDateWritable(billDate, { stockMutation: returnType === "normal" });

  const result = await db.runTransaction(async (tx) => {
    const partyRef = db.doc(`parties/${partyId}`);
    const partySnap = await tx.get(partyRef);
    if (!partySnap.exists) throw new HttpsError("not-found", "Party not found.");
    const party = partySnap.data()!;
    if (party.approval === "pending" || party.approval === "rejected") {
      throw new HttpsError("failed-precondition", "Cannot record a sale return for a pending or rejected party.");
    }

    const pids = [...new Set(rawItems.map((i) => str(i.productId)).filter(Boolean))];
    const bids = [...new Set(rawItems.map((i) => str(i.batchId)).filter(Boolean))];
    const prodSnaps = await tx.getAll(...pids.map((id) => db.doc(`products/${id}`)));
    const batchSnaps = bids.length ? await tx.getAll(...bids.map((id) => db.doc(`batches/${id}`))) : [];
    const prods = new Map(prodSnaps.filter((s) => s.exists).map((s) => [s.id, s.data()!]));
    const batches = new Map(batchSnaps.filter((s) => s.exists).map((s) => [s.id, s.data()!]));
    const counterSnap = await tx.get(db.doc("counters/orders"));
    const retNo = num(counterSnap.data()?.next, 1);

    const retLines = rawItems.map((it) => {
      const pid = str(it.productId);
      const p = prods.get(pid);
      if (!p) throw new HttpsError("not-found", `Product ${pid} not found.`);
      const lineRetType = it.returnType === "expired" ? "expired" : it.returnType === "damaged" ? "damaged" : it.returnType === "normal" ? "normal" : returnType;
      const qty = Math.max(1, Math.floor(num(it.qty)));
      const rate = round2(Math.max(0, num(it.rate, num(p.netRate))));
      const discPct = Math.min(100, Math.max(0, num(it.discPct)));
      const gstPct = num(it.gstPct, num(p.gstPct));
      const gross = qty * rate;
      const disc = (gross * discPct) / 100;
      const taxable = gross - disc;
      const gst = (taxable * gstPct) / 100;
      const bid = str(it.batchId);
      const b = bid ? batches.get(bid) : undefined;
      if (bid && b && str(b.productId) !== pid) {
        throw new HttpsError("invalid-argument", `Batch does not belong to product ${str(p.name)}.`);
      }
      return {
        productId: pid,
        productName: str(p.name),
        packing: str(p.packing),
        ...(bid && b ? { batchId: bid } : {}),
        batchNo: str(it.batchNo || b?.batchNo || ""),
        expiry: str(it.expiry || b?.expiryLabel || ""),
        mrp: num(b?.mrp, num(p.mrp)),
        returnType: lineRetType,
        qty: -qty,
        free: 0,
        rate,
        discPct,
        gstPct,
        gross: -round2(gross),
        discount: -round2(disc),
        taxable: -round2(taxable),
        gst: -round2(gst),
        amount: -round2(taxable + gst),
      };
    });

    const distinctTypes = [...new Set(retLines.map((l) => l.returnType))];
    const orderReturnType = distinctTypes.length === 1 ? distinctTypes[0] : "mixed";

    const subTotal = round2(retLines.reduce((s, l) => s + l.taxable, 0));
    const discount = round2(retLines.reduce((s, l) => s + l.discount, 0));
    const gst = round2(retLines.reduce((s, l) => s + l.gst, 0));
    const total = round2(retLines.reduce((s, l) => s + l.amount, 0));
    const createdAt = Timestamp.fromDate(billDate);
    const retRef = db.collection("orders").doc();
    const billNo = `SR-${retNo}`;

    const prodDelta = new Map<string, number>();
    const batchDelta = new Map<string, number>();
    for (const l of retLines) {
      if (l.returnType !== "normal") continue;
      const q = Math.abs(l.qty);
      prodDelta.set(l.productId, (prodDelta.get(l.productId) ?? 0) + q);
      if (l.batchId && batches.has(l.batchId)) {
        batchDelta.set(l.batchId, (batchDelta.get(l.batchId) ?? 0) + q);
      }
    }
    for (const [pid, q] of prodDelta.entries()) {
      if (q > 0) tx.update(db.doc(`products/${pid}`), { stock: FieldValue.increment(q) });
    }
    for (const [bid, q] of batchDelta.entries()) {
      if (q > 0) tx.update(db.doc(`batches/${bid}`), { stock: FieldValue.increment(q), updatedAt: FieldValue.serverTimestamp() });
    }

    tx.set(db.doc("counters/orders"), { next: retNo + 1 }, { merge: true });
    tx.set(retRef, {
      orderNo: retNo,
      billNo,
      partyId,
      partyName: str(party.name),
      areaName: str(party.areaName),
      mrId: str(party.mrId) || me.uid,
      mrName: str(party.mrName) || me.name,
      isReturn: true,
      returnType: orderReturnType,
      status: "billed",
      items: retLines,
      productIds: [...new Set(retLines.map((l) => l.productId))],
      subTotal,
      discount,
      gst,
      total,
      cnMode: "manual",
      cnAmount: Math.abs(total),
      cnUsedAmount: 0,
      remarks,
      dateKey: istDayKey(billDate),
      monthKey: istMonthKey(billDate),
      fyCode: retFyCode,
      createdAt,
      billedAt: createdAt,
      updatedAt: FieldValue.serverTimestamp(),
      createdBy: me.uid,
      createdByName: me.name,
    });

    tx.set(db.doc(`priceAlerts/ret_${retRef.id}`), {
      type: "sale_return",
      status: "pending",
      returnType: orderReturnType,
      orderId: retRef.id,
      orderNo: retNo,
      billNo,
      partyId,
      partyName: str(party.name),
      mrId: str(party.mrId) || me.uid,
      mrName: str(party.mrName) || me.name,
      total: Math.abs(total),
      itemCount: retLines.length,
      createdAt: FieldValue.serverTimestamp(),
      createdBy: me.name,
    });
    writeAuditLog(tx, {
      vouchType: "SR",
      bookCode: "SLTICR",
      invoiceNo: billNo,
      docId: retRef.id,
      entryType: "Add",
      partyName: str(party.name),
      amount: Math.abs(total),
      note: `Sales Return (${orderReturnType})`,
      invDate: createdAt,
      userId: me.uid,
      userName: me.name,
    });
    return { orderId: retRef.id, billNo, total };
  });
  await invalidateAdminDashboardCache();
  return result;
});
