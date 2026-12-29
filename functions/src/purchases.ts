import { FieldValue } from "firebase-admin/firestore";
import { onCall } from "firebase-functions/v2/https";

import { caller, db, HttpsError, invalidateAdminDashboardCache, num, requireAdmin, round2, str, Timestamp, writeAuditLog } from "./common";
import { assertDateWritable } from "./yearEnd";

/** Default margins from the rate notes: PTR = MRP − 23.81 %, PTS = PTR − 10 %. */
export const DEFAULT_RETAIL_MARGIN = 23.81;
export const DEFAULT_WHOLESALE_MARGIN = 10;

/** "MM/YYYY" (or "MM/YY") → last day of that month. */
export function expiryToDate(label: string): Date | null {
  const m = /^(\d{1,2})\s*[/-]\s*(\d{2,4})$/.exec(str(label));
  if (!m) return null;
  const mo = Number(m[1]);
  let y = Number(m[2]);
  if (y < 100) y += 2000;
  if (mo < 1 || mo > 12) return null;
  return new Date(Date.UTC(y, mo, 0, 12));
}
const expiryLabel = (label: string) => {
  const d = expiryToDate(label);
  return d ? `${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(d.getUTCFullYear()).slice(-2)}` : "";
};
export const batchDocId = (productId: string, batchNo: string) => `${productId}__${batchNo.replace(/[^A-Za-z0-9._-]/g, "_")}`;

export function ratesFrom(mrp: number, p: Record<string, any>) {
  const rm = p.retailMarginPct != null && p.retailMarginPct !== "" ? num(p.retailMarginPct) : DEFAULT_RETAIL_MARGIN;
  const wm = p.wholesaleMarginPct != null && p.wholesaleMarginPct !== "" ? num(p.wholesaleMarginPct) : DEFAULT_WHOLESALE_MARGIN;
  const ptr = round2(mrp * (1 - rm / 100));
  return { ptr, pts: round2(ptr * (1 - wm / 100)) };
}
/** Landing cost = discounted purchase cost + transport % (default 1.5%, without GST). */
export const landing = (rate: number, discPct: number, transportPct = 1.5) =>
  round2(rate * (1 - discPct / 100) * (1 + transportPct / 100));

interface InLine { productId: string; batchNo: string; expiry: string; qty: number; free: number; rate: number; mrp: number; discPct: number; gstPct: number }

/**
 * savePurchase — admin enters (or uploads as CSV) a supplier bill.
 * Creates/updates the batch for every line (batches are only ever added through a purchase bill),
 * adds stock, adds the bill to the supplier payable, and raises a batch-wise price-change alert
 * whenever the bill's MRP / purchase rate differs from the product master (accepted from the admin panel).
 */
export const savePurchase = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const d = (req.data ?? {}) as Record<string, unknown>;
  const purchaseId = str(d.purchaseId);
  const supplierId = str(d.supplierId);
  const billNo = str(d.billNo).slice(0, 40);
  const billDate = new Date(num(d.billDate, Date.now()));
  const transportPct = d.transportPct != null ? Math.max(0, num(d.transportPct)) : 1.5;
  const poId = !purchaseId ? str(d.poId) : "";
  const advAllocsIn: Array<{ advanceId: string; amount: number }> = !purchaseId && Array.isArray(d.advanceAllocations)
    ? (d.advanceAllocations as Array<Record<string, unknown>>)
        .map((x) => ({ advanceId: str(x?.advanceId), amount: round2(num(x?.amount)) }))
        .filter((x) => x.advanceId && x.amount > 0.005)
    : [];
  const advanceAdjustReq = !purchaseId && !advAllocsIn.length ? Math.max(0, round2(num(d.advanceAdjust))) : 0;
  const items = (Array.isArray(d.items) ? d.items : []) as InLine[];
  if (!supplierId) throw new HttpsError("invalid-argument", "Select the purchase party (supplier).");
  if (!billNo) throw new HttpsError("invalid-argument", "Bill no. is required.");
  if (!items.length) throw new HttpsError("invalid-argument", "Add at least one product.");
  if (items.length > 300) throw new HttpsError("invalid-argument", "Too many lines.");
  for (const [i, it] of items.entries()) {
    if (!str(it.productId)) throw new HttpsError("invalid-argument", `Line ${i + 1}: product missing.`);
    if (!str(it.batchNo)) throw new HttpsError("invalid-argument", `Line ${i + 1}: batch no. missing.`);
    if (!expiryToDate(it.expiry)) throw new HttpsError("invalid-argument", `Line ${i + 1}: expiry must be MM/YY.`);
    if (num(it.qty) <= 0) throw new HttpsError("invalid-argument", `Line ${i + 1}: quantity must be positive.`);
  }
  const dup = await db.collection("purchases").where("supplierId", "==", supplierId).where("billNo", "==", billNo).get();
  if (dup.docs.some((s) => s.id !== purchaseId)) throw new HttpsError("already-exists", `Bill ${billNo} from this supplier is already entered.`);
  const purFyCode = await assertDateWritable(billDate, { stockMutation: true });

  const purRef = purchaseId ? db.doc(`purchases/${purchaseId}`) : db.collection("purchases").doc();
  const result = await db.runTransaction(async (tx) => {
    const oldSnap = purchaseId ? await tx.get(purRef) : null;
    if (purchaseId && !oldSnap!.exists) throw new HttpsError("not-found", "Purchase bill not found.");
    const old = oldSnap?.data();
    const oldItems = ((old?.items ?? []) as Array<Record<string, any>>);
    const oldSupplierId = str(old?.supplierId);

    const supSnap = await tx.get(db.doc(`suppliers/${supplierId}`));
    if (!supSnap.exists) throw new HttpsError("not-found", "Supplier not found.");
    const sup = supSnap.data()!;
    const oldSupSnap = old && oldSupplierId && oldSupplierId !== supplierId ? await tx.get(db.doc(`suppliers/${oldSupplierId}`)) : null;

    const pids = [...new Set([...items.map((i) => str(i.productId)), ...oldItems.map((i) => str(i.productId))].filter(Boolean))];
    const prodSnaps = await tx.getAll(...pids.map((id) => db.doc(`products/${id}`)));
    const prods = new Map(prodSnaps.filter((s) => s.exists).map((s) => [s.id, s.data()!]));

    const bIds = [
      ...new Set([
        ...items.map((i) => batchDocId(str(i.productId), str(i.batchNo).toUpperCase())),
        ...oldItems.map((i) => batchDocId(str(i.productId), str(i.batchNo).toUpperCase())),
      ]),
    ];
    const bSnaps = await tx.getAll(...bIds.map((id) => db.doc(`batches/${id}`)));
    const existingBatch = new Map(bSnaps.map((s) => [s.id, s.exists]));
    const supPaySnap = advanceAdjustReq > 0 || advAllocsIn.length > 0
      ? await tx.get(db.collection("supplierPayments").where("supplierId", "==", supplierId))
      : null;
    const poSnap = poId ? await tx.get(db.doc(`purchaseOrders/${poId}`)) : null;

    const lines = items.map((it) => {
      const p = prods.get(str(it.productId));
      if (!p) throw new HttpsError("not-found", `Product ${it.productId} not found.`);
      const qty = Math.floor(num(it.qty)), free = Math.max(0, Math.floor(num(it.free)));
      const rate = round2(num(it.rate)), mrp = round2(num(it.mrp) || num(p.mrp));
      const discPct = Math.min(100, Math.max(0, num(it.discPct)));
      const gstPct = num(it.gstPct, num(p.purchaseGstPct, num(p.gstPct, 5)));
      const gross = qty * rate, disc = (gross * discPct) / 100, taxable = gross - disc, gst = (taxable * gstPct) / 100;
      return {
        productId: str(it.productId), productName: str(p.name), packing: str(p.packing), batchNo: str(it.batchNo).toUpperCase(),
        expiry: expiryLabel(it.expiry), qty, free, rate, mrp, discPct, gstPct,
        gross: round2(gross), discount: round2(disc), taxable: round2(taxable), gst: round2(gst), amount: round2(taxable + gst),
      };
    });
    const totalRaw = round2(lines.reduce((s, l) => s + l.amount, 0));
    const useRoundOff = d.roundOff !== false;
    const total = useRoundOff ? Math.round(totalRaw) : totalRaw;
    const roundOff = round2(total - totalRaw);
    const alerts: string[] = [];

    // Aggregate net deltas per batch & product so duplicate lines or edited bills never cause conflicting writes.
    const batchDelta = new Map<string, number>();
    const prodDelta = new Map<string, number>();
    const isImportedOld = String(old?.source ?? "").startsWith("NeoSoft");
    if (old && !isImportedOld) {
      for (const oit of oldItems) {
        const q = num(oit.qty) + num(oit.free);
        const bid = batchDocId(str(oit.productId), str(oit.batchNo).toUpperCase());
        batchDelta.set(bid, (batchDelta.get(bid) ?? 0) - q);
        prodDelta.set(str(oit.productId), (prodDelta.get(str(oit.productId)) ?? 0) - q);
      }
    }
    for (const l of lines) {
      const q = l.qty + l.free;
      const bid = batchDocId(l.productId, l.batchNo);
      batchDelta.set(bid, (batchDelta.get(bid) ?? 0) + q);
      prodDelta.set(l.productId, (prodDelta.get(l.productId) ?? 0) + q);
    }

    const handledBatches = new Set<string>();
    const prodWritten = new Set<string>();
    for (const l of lines) {
      const p = prods.get(l.productId)!;
      const bid = batchDocId(l.productId, l.batchNo);
      const r = ratesFrom(l.mrp, p);
      const bDelta = handledBatches.has(bid) ? 0 : (batchDelta.get(bid) ?? 0);
      handledBatches.add(bid);
      tx.set(db.doc(`batches/${bid}`), {
        productId: l.productId, productName: l.productName, batchNo: l.batchNo,
        expiry: Timestamp.fromDate(expiryToDate(l.expiry)!), expiryLabel: l.expiry,
        mrp: l.mrp, ptr: r.ptr, pts: r.pts, purchaseRate: l.rate, discountPct: l.discPct, purchaseGstPct: l.gstPct,
        landingCost: landing(l.rate, l.discPct, transportPct),
        ...(existingBatch.get(bid) ? {} : { netRate: num(p.netRate) }),
        ...(bDelta !== 0 || !existingBatch.get(bid) ? { stock: FieldValue.increment(bDelta) } : {}),
        supplierId, supplierName: str(sup.name), lastPurchaseId: purRef.id, lastPurchaseDate: Timestamp.fromDate(billDate),
        updatedAt: FieldValue.serverTimestamp(), ...(existingBatch.get(bid) ? {} : { createdAt: FieldValue.serverTimestamp() }),
      }, { merge: true });

      const pDelta = prodWritten.has(l.productId) ? 0 : (prodDelta.get(l.productId) ?? 0);
      prodWritten.add(l.productId);
      const pu: Record<string, unknown> = {
        ...(pDelta !== 0 ? { stock: FieldValue.increment(pDelta) } : {}),
        lastPurchaseAt: Timestamp.fromDate(billDate),
      };
      const oldMrp = num(p.mrp), oldRate = num(p.purchaseRate);
      const mrpChanged = oldMrp > 0 && Math.abs(oldMrp - l.mrp) > 0.009;
      const rateChanged = oldRate > 0 && Math.abs(oldRate - l.rate) > 0.009;
      if (!old && (mrpChanged || rateChanged)) {
        const aRef = db.collection("priceAlerts").doc();
        alerts.push(aRef.id);
        tx.set(aRef, {
          type: "purchase_price",
          productId: l.productId, productName: l.productName, batchNo: l.batchNo, expiry: l.expiry,
          purchaseId: purRef.id, billNo, supplierName: str(sup.name),
          old: { mrp: oldMrp, purchaseRate: oldRate, ptr: num(p.ptr), pts: num(p.pts) },
          new: { mrp: l.mrp, purchaseRate: l.rate, ptr: r.ptr, pts: r.pts, discPct: l.discPct, gstPct: l.gstPct },
          status: "pending", createdAt: FieldValue.serverTimestamp(), createdBy: me.name,
        });
      } else if (!old) {
        if (oldMrp <= 0) Object.assign(pu, { mrp: l.mrp, ptr: r.ptr, pts: r.pts });
        if (oldRate <= 0) Object.assign(pu, { purchaseRate: l.rate, purchaseGstPct: l.gstPct, landingCost: landing(l.rate, l.discPct, transportPct) });
      }
      tx.update(db.doc(`products/${l.productId}`), pu);
    }

    for (const [bid, delta] of batchDelta.entries()) {
      if (!handledBatches.has(bid) && delta !== 0 && existingBatch.get(bid)) {
        tx.update(db.doc(`batches/${bid}`), { stock: FieldValue.increment(delta), updatedAt: FieldValue.serverTimestamp() });
      }
    }
    for (const [pid, delta] of prodDelta.entries()) {
      if (!prodWritten.has(pid) && delta !== 0 && prods.has(pid)) {
        tx.update(db.doc(`products/${pid}`), { stock: FieldValue.increment(delta) });
      }
    }

    let adjustedAdvance = 0;
    const advUpdates: Array<{ ref: FirebaseFirestore.DocumentReference; data: Record<string, unknown> }> = [];
    if (advAllocsIn.length > 0 && supPaySnap) {
      const spById = new Map(supPaySnap.docs.map((ds) => [ds.id, { ref: ds.ref, data: ds.data() }]));
      let remBill = total;
      for (const reqAlloc of advAllocsIn) {
        if (remBill <= 0.009) break;
        const found = spById.get(reqAlloc.advanceId);
        if (!found) continue;
        const sp = found.data;
        if (sp.approval === "pending" || sp.approval === "rejected") continue;
        const avail = round2(num(sp.unallocatedAmount));
        const take = round2(Math.min(reqAlloc.amount, avail, remBill));
        if (take <= 0) continue;
        const prevAllocs = Array.isArray(sp.billAllocations) ? sp.billAllocations : [];
        advUpdates.push({
          ref: found.ref,
          data: {
            allocatedAmount: round2(num(sp.allocatedAmount) + take),
            unallocatedAmount: round2(Math.max(0, avail - take)),
            billAllocations: [...prevAllocs, { billId: purRef.id, billNo, amount: take }],
          },
        });
        adjustedAdvance = round2(adjustedAdvance + take);
        remBill = round2(remBill - take);
      }
    } else if (advanceAdjustReq > 0 && supPaySnap) {
      let rem = Math.min(advanceAdjustReq, total);
      const candidates = supPaySnap.docs
        .map((docSnap) => ({ ref: docSnap.ref, data: docSnap.data() }))
        .filter((x) => x.data.approval !== "pending" && x.data.approval !== "rejected" && num(x.data.unallocatedAmount) > 0.009)
        .sort((a, b) => (a.data.date?.toMillis?.() ?? 0) - (b.data.date?.toMillis?.() ?? 0));
      for (const c of candidates) {
        if (rem <= 0.009) break;
        const avail = round2(num(c.data.unallocatedAmount));
        const take = Math.min(rem, avail);
        if (take <= 0) continue;
        const prevAllocs = Array.isArray(c.data.billAllocations) ? c.data.billAllocations : [];
        const nextAllocs = [...prevAllocs, { billId: purRef.id, billNo, amount: round2(take) }];
        advUpdates.push({
          ref: c.ref,
          data: {
            allocatedAmount: round2(num(c.data.allocatedAmount) + take),
            unallocatedAmount: round2(avail - take),
            billAllocations: nextAllocs,
          },
        });
        adjustedAdvance = round2(adjustedAdvance + take);
        rem = round2(rem - take);
      }
    }

    for (const u of advUpdates) tx.update(u.ref, u.data);
    if (poSnap?.exists) {
      tx.delete(poSnap.ref);
    }

    tx.set(purRef, {
      supplierId, supplierName: str(sup.name), billNo, billDate: Timestamp.fromDate(billDate),
      fyCode: purFyCode,
      items: lines, productIds: [...new Set(lines.map((l) => l.productId))],
      gross: round2(lines.reduce((s, l) => s + l.gross, 0)), discount: round2(lines.reduce((s, l) => s + l.discount, 0)),
      taxable: round2(lines.reduce((s, l) => s + l.taxable, 0)), gst: round2(lines.reduce((s, l) => s + l.gst, 0)),
      rawTotal: totalRaw, roundOff, total,
      ...(old?.paidAmount != null || adjustedAdvance > 0 ? { paidAmount: round2(num(old?.paidAmount) + adjustedAdvance) } : {}),
      remarks: str(d.remarks).slice(0, 300), source: old?.source ?? (str(d.source) || "Manual"), priceAlerts: old?.priceAlerts ?? alerts.length,
      createdBy: old?.createdBy ?? me.uid, createdByName: old?.createdByName ?? me.name, createdAt: old?.createdAt ?? FieldValue.serverTimestamp(),
      ...(old ? { updatedAt: FieldValue.serverTimestamp(), updatedBy: me.name } : {}),
    });

    if (old && oldSupSnap?.exists) {
      tx.update(oldSupSnap.ref, { outstanding: FieldValue.increment(-num(old.total)) });
      tx.update(supSnap.ref, { outstanding: FieldValue.increment(total), lastPurchaseAt: Timestamp.fromDate(billDate) });
    } else {
      const supDelta = round2(total - num(old?.total));
      tx.update(supSnap.ref, {
        ...(supDelta !== 0 ? { outstanding: FieldValue.increment(supDelta) } : {}),
        lastPurchaseAt: Timestamp.fromDate(billDate),
      });
    }
    writeAuditLog(tx, {
      vouchType: old?.isReturn ? "PR" : "PU",
      bookCode: old?.isReturn ? "PURRET" : "PUTICAS",
      invoiceNo: billNo,
      docId: purRef.id,
      entryType: old ? "Edit" : "Add",
      partyName: str(sup.name),
      amount: total,
      ...(old ? { prevAmount: num(old.total) } : {}),
      note: `${old ? "Edited" : "Added"} purchase bill (${lines.length} items)`,
      invDate: billDate,
      userId: me.uid,
      userName: me.name,
    });
    return { purchaseId: purRef.id, total, priceAlerts: alerts.length };
  });
  await invalidateAdminDashboardCache();
  return result;
});

/** Admin: delete a purchase bill, reversing its batch stocks, product stocks and supplier payable. */
export const deletePurchase = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const purchaseId = str(req.data?.purchaseId);
  if (!purchaseId) throw new HttpsError("invalid-argument", "Purchase ID required.");

  const purRef = db.doc(`purchases/${purchaseId}`);
  const prePur = await purRef.get();
  if (!prePur.exists) throw new HttpsError("not-found", "Purchase bill not found.");
  const prePurDate = (prePur.data()?.billDate as Timestamp | undefined)?.toDate?.() ?? new Date();
  await assertDateWritable(prePurDate, { stockMutation: true });

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(purRef);
    if (!snap.exists) throw new HttpsError("not-found", "Purchase bill not found.");
    const pur = snap.data()!;
    const items = (pur.items ?? []) as Array<Record<string, any>>;
    const supplierId = str(pur.supplierId);
    const isImported = String(pur.source ?? "").startsWith("NeoSoft");

    const supSnap = supplierId ? await tx.get(db.doc(`suppliers/${supplierId}`)) : null;
    const pids = !isImported ? [...new Set(items.map((i) => str(i.productId)).filter(Boolean))] : [];
    const bIds = !isImported ? [...new Set(items.filter((i) => str(i.productId) && str(i.batchNo)).map((i) => batchDocId(str(i.productId), str(i.batchNo).toUpperCase())))] : [];
    const prodSnaps = pids.length ? await tx.getAll(...pids.map((id) => db.doc(`products/${id}`))) : [];
    const bSnaps = bIds.length ? await tx.getAll(...bIds.map((id) => db.doc(`batches/${id}`))) : [];

    const existingProds = new Set(prodSnaps.filter((s) => s.exists).map((s) => s.id));
    const existingBatches = new Set(bSnaps.filter((s) => s.exists).map((s) => s.id));

    if (!isImported) {
      const bDelta = new Map<string, number>();
      const pDelta = new Map<string, number>();
      for (const it of items) {
        const pid = str(it.productId);
        if (!pid) continue;
        const q = num(it.qty) + num(it.free);
        if (str(it.batchNo)) {
          const bid = batchDocId(pid, str(it.batchNo).toUpperCase());
          bDelta.set(bid, (bDelta.get(bid) ?? 0) - q);
        }
        pDelta.set(pid, (pDelta.get(pid) ?? 0) - q);
      }
      for (const [bid, d] of bDelta.entries()) {
        if (d !== 0 && existingBatches.has(bid)) tx.update(db.doc(`batches/${bid}`), { stock: FieldValue.increment(d), updatedAt: FieldValue.serverTimestamp() });
      }
      for (const [pid, d] of pDelta.entries()) {
        if (d !== 0 && existingProds.has(pid)) tx.update(db.doc(`products/${pid}`), { stock: FieldValue.increment(d) });
      }
    }
    if (pur.isReturn && pur.cnMode === "manual") {
      if (num(pur.cnUsedAmount) > 0.01) {
        throw new HttpsError("failed-precondition", "This purchase return CN is already adjusted in a payment — edit or delete that payment first.");
      }
    } else if (supSnap?.exists) {
      tx.update(supSnap.ref, { outstanding: FieldValue.increment(-num(pur.total)) });
    }
    writeAuditLog(tx, {
      vouchType: pur.isReturn ? "PR" : "PU",
      bookCode: pur.isReturn ? "PURRET" : "PUTICAS",
      invoiceNo: str(pur.billNo),
      docId: purchaseId,
      entryType: "Delete",
      partyName: str(pur.supplierName),
      amount: 0,
      prevAmount: num(pur.total),
      note: "Deleted purchase bill",
      invDate: pur.billDate as Timestamp | undefined,
      userId: me.uid,
      userName: me.name,
    });
    tx.delete(purRef);
  });
  await invalidateAdminDashboardCache();
  return { ok: true };
});

/** Admin: accept (update product master rates from the new batch) or ignore a price-change alert. */
export const decidePriceAlert = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const id = str(req.data?.alertId);
  const accept = req.data?.accept === true;
  await db.runTransaction(async (tx) => {
    const ref = db.doc(`priceAlerts/${id}`);
    const a = await tx.get(ref);
    if (!a.exists) throw new HttpsError("not-found", "Alert not found.");
    const al = a.data()!;
    if (al.status !== "pending") return;
    if (accept) {
      const pRef = db.doc(`products/${al.productId}`);
      const p = (await tx.get(pRef)).data() ?? {};
      const n = al.new ?? {};
      const r = ratesFrom(num(n.mrp), p);
      tx.update(pRef, {
        mrp: num(n.mrp), ptr: r.ptr, pts: r.pts, purchaseRate: num(n.purchaseRate), purchaseGstPct: num(n.gstPct, num(p.purchaseGstPct, 5)),
        landingCost: landing(num(n.purchaseRate), num(n.discPct), 1.5),
        batchNo: str(al.batchNo), expiry: str(al.expiry), updatedAt: FieldValue.serverTimestamp(),
      });
    }
    tx.update(ref, { status: accept ? "accepted" : "ignored", decidedBy: me.name, decidedAt: FieldValue.serverTimestamp() });
  });
  await invalidateAdminDashboardCache();
  return { ok: true };
});

/** Admin: record a Purchase Return (Damaged/Expired) back to supplier, reducing stock and supplier payable. */
export const savePurchaseReturn = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const d = (req.data ?? {}) as Record<string, unknown>;
  const purchaseId = str(d.purchaseId);
  const supplierId = str(d.supplierId);
  const returnType = d.returnType === "expired" ? "expired" : "damaged";
  const billNoIn = str(d.billNo).slice(0, 40);
  const billDate = d.billDate ? new Date(num(d.billDate, Date.now())) : new Date();
  const remarks = str(d.remarks).slice(0, 300);
  const rawItems = (Array.isArray(d.items) ? d.items : []) as Array<Record<string, unknown>>;
  if (!supplierId) throw new HttpsError("invalid-argument", "Select purchase party.");
  if (!rawItems.length) throw new HttpsError("invalid-argument", "Add at least one item or charge.");
  const prFyCode = await assertDateWritable(billDate, { stockMutation: true });

  const purRef = purchaseId ? db.doc(`purchases/${purchaseId}`) : db.collection("purchases").doc();
  const result = await db.runTransaction(async (tx) => {
    const oldSnap = purchaseId ? await tx.get(purRef) : null;
    if (purchaseId && !oldSnap!.exists) throw new HttpsError("not-found", "Purchase return not found.");
    const old = oldSnap?.data();
    if (old && !old.isReturn) throw new HttpsError("failed-precondition", "Regular purchase bills must be edited via Edit purchase bill.");
    const oldItems = (old?.items ?? []) as Array<Record<string, any>>;
    const oldSupplierId = str(old?.supplierId);

    const supRef = db.doc(`suppliers/${supplierId}`);
    const counterRef = db.doc("counters/purchaseReturns");
    const [supSnap, oldSupSnap, counterSnap] = await Promise.all([
      tx.get(supRef),
      old && oldSupplierId && oldSupplierId !== supplierId ? tx.get(db.doc(`suppliers/${oldSupplierId}`)) : Promise.resolve(null),
      !old && !billNoIn ? tx.get(counterRef) : Promise.resolve(null),
    ]);
    if (!supSnap.exists) throw new HttpsError("not-found", "Supplier not found.");
    const sup = supSnap.data()!;
    const retNo = num(counterSnap?.data()?.next, 1);
    const billNo = billNoIn || (old ? str(old.billNo) : `PR-${retNo}`);

    const pids = [...new Set([...rawItems, ...oldItems].map((i) => str(i.productId)).filter(Boolean))];
    const prodSnaps = pids.length ? await tx.getAll(...pids.map((id) => db.doc(`products/${id}`))) : [];
    const prods = new Map(prodSnaps.filter((s) => s.exists).map((s) => [s.id, s.data()!]));
    const bIds = [
      ...new Set(
        [...rawItems, ...oldItems]
          .filter((i) => !i.isCharge && str(i.productId) && str(i.batchNo))
          .map((i) => batchDocId(str(i.productId), str(i.batchNo).toUpperCase())),
      ),
    ];
    const bSnaps = bIds.length ? await tx.getAll(...bIds.map((id) => db.doc(`batches/${id}`))) : [];
    const existingBatches = new Set(bSnaps.filter((s) => s.exists).map((s) => s.id));

    const lines = rawItems.map((it) => {
      const pid = str(it.productId);
      const isCharge = it.isCharge === true || !pid;
      if (isCharge) {
        const desc = str(it.productName || it.description || it.name).slice(0, 120) || "Other Charge";
        const qty = Math.max(1, Math.floor(num(it.qty, 1)));
        const rate = round2(Math.max(0, num(it.rate)));
        const gstPct = Math.max(0, num(it.gstPct, 0));
        const gross = qty * rate, taxable = gross, gst = (taxable * gstPct) / 100;
        return {
          productId: "", productName: desc, packing: "", batchNo: "", expiry: "",
          isCharge: true, qty: -qty, free: 0, rate, mrp: 0, discPct: 0, gstPct,
          gross: -round2(gross), discount: 0, taxable: -round2(taxable), gst: -round2(gst), amount: -round2(taxable + gst),
        };
      }
      const p = prods.get(pid);
      if (!p) throw new HttpsError("not-found", `Product ${pid} not found.`);
      const qty = Math.max(1, Math.floor(num(it.qty)));
      const rate = round2(Math.max(0, num(it.rate, num(p.purchaseRate))));
      const discPct = Math.min(100, Math.max(0, num(it.discPct)));
      const gstPct = num(it.gstPct, num(p.purchaseGstPct, num(p.gstPct, 5)));
      const gross = qty * rate, disc = (gross * discPct) / 100, taxable = gross - disc, gst = (taxable * gstPct) / 100;
      const bNo = str(it.batchNo).toUpperCase();
      return {
        productId: pid, productName: str(p.name), packing: str(p.packing),
        batchNo: bNo, expiry: expiryLabel(str(it.expiry)) || str(it.expiry),
        isCharge: false, qty: -qty, free: 0, rate, mrp: num(it.mrp, num(p.mrp)), discPct, gstPct,
        gross: -round2(gross), discount: -round2(disc), taxable: -round2(taxable), gst: -round2(gst), amount: -round2(taxable + gst),
      };
    });

    const total = round2(lines.reduce((s, l) => s + l.amount, 0));
    const cnUsed = round2(num(old?.cnUsedAmount));
    if (old && old.cnMode === "manual" && cnUsed > 0.01) {
      if (oldSupplierId && oldSupplierId !== supplierId) {
        throw new HttpsError("failed-precondition", "Cannot change supplier — part of this purchase return CN is already adjusted in a payment.");
      }
      if (Math.abs(total) + 0.01 < cnUsed) {
        throw new HttpsError("failed-precondition", `Return total cannot be less than ₹${cnUsed} already adjusted in supplier payments.`);
      }
    }

    if (counterSnap) tx.set(counterRef, { next: retNo + 1 }, { merge: true });

    const batchDelta = new Map<string, number>();
    const prodDelta = new Map<string, number>();
    const isImportedOld = String(old?.source ?? "").startsWith("NeoSoft");
    if (old && !isImportedOld) {
      for (const oit of oldItems) {
        if (oit.isCharge || !str(oit.productId)) continue;
        const pid = str(oit.productId);
        const q = Math.abs(num(oit.qty)) + Math.abs(num(oit.free));
        const bno = str(oit.batchNo).toUpperCase();
        if (bno) {
          const bid = batchDocId(pid, bno);
          batchDelta.set(bid, (batchDelta.get(bid) ?? 0) + q);
        }
        prodDelta.set(pid, (prodDelta.get(pid) ?? 0) + q);
      }
    }
    for (const l of lines) {
      if (l.isCharge || !l.productId) continue;
      const q = Math.abs(l.qty);
      if (l.batchNo) {
        const bid = batchDocId(l.productId, l.batchNo);
        batchDelta.set(bid, (batchDelta.get(bid) ?? 0) - q);
      }
      prodDelta.set(l.productId, (prodDelta.get(l.productId) ?? 0) - q);
    }
    for (const [bid, delta] of batchDelta.entries()) {
      if (delta !== 0 && existingBatches.has(bid)) {
        tx.update(db.doc(`batches/${bid}`), { stock: FieldValue.increment(delta), updatedAt: FieldValue.serverTimestamp() });
      }
    }
    for (const [pid, delta] of prodDelta.entries()) {
      if (delta !== 0 && prods.has(pid)) {
        tx.update(db.doc(`products/${pid}`), { stock: FieldValue.increment(delta) });
      }
    }

    if (old && old.cnMode !== "manual") {
      if (oldSupSnap?.exists) {
        tx.update(oldSupSnap.ref, { outstanding: FieldValue.increment(-num(old.total)) });
        tx.update(supSnap.ref, { outstanding: FieldValue.increment(total) });
      } else {
        const supDelta = round2(total - num(old.total));
        if (supDelta !== 0) tx.update(supSnap.ref, { outstanding: FieldValue.increment(supDelta) });
      }
    }

    tx.set(purRef, {
      supplierId, supplierName: str(sup.name), billNo, billDate: Timestamp.fromDate(billDate),
      fyCode: prFyCode,
      isReturn: true, returnType,
      items: lines, productIds: [...new Set(lines.map((l) => l.productId).filter(Boolean))],
      gross: round2(lines.reduce((s, l) => s + l.gross, 0)),
      discount: round2(lines.reduce((s, l) => s + l.discount, 0)),
      taxable: round2(lines.reduce((s, l) => s + l.taxable, 0)),
      gst: round2(lines.reduce((s, l) => s + l.gst, 0)),
      rawTotal: total, roundOff: false, total,
      cnMode: old?.cnMode ?? "manual",
      cnAmount: Math.abs(total),
      cnUsedAmount: cnUsed,
      remarks, source: old?.source ?? "Purchase return",
      createdBy: old?.createdBy ?? me.uid, createdByName: old?.createdByName ?? me.name, createdAt: old?.createdAt ?? FieldValue.serverTimestamp(),
      ...(old ? { updatedAt: FieldValue.serverTimestamp(), updatedBy: me.name } : {}),
    });
    writeAuditLog(tx, {
      vouchType: "PR",
      bookCode: "PURRET",
      invoiceNo: billNo,
      docId: purRef.id,
      entryType: old ? "Edit" : "Add",
      partyName: str(sup.name),
      amount: Math.abs(total),
      ...(old ? { prevAmount: Math.abs(num(old.total)) } : {}),
      note: `${old ? "Edited" : "Added"} purchase return (${returnType})`,
      invDate: billDate,
      userId: me.uid,
      userName: me.name,
    });
    return { purchaseId: purRef.id, billNo, total };
  });
  await invalidateAdminDashboardCache();
  return result;
});

/** Admin: create or update an individual batch (separated from Product master) and sync product total stock. */
export const saveBatch = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const d = (req.data ?? {}) as Record<string, unknown>;
  const batchIdIn = str(d.batchId);
  const productId = str(d.productId);
  const batchNo = str(d.batchNo).toUpperCase();
  const expIn = str(d.expiry);
  const expDate = expiryToDate(expIn);
  if (!productId) throw new HttpsError("invalid-argument", "Select a product.");
  if (!batchNo) throw new HttpsError("invalid-argument", "Batch no. is required.");
  if (!expDate) throw new HttpsError("invalid-argument", "Expiry must be MM/YY.");

  const expLbl = expiryLabel(expIn);
  const targetId = batchIdIn || batchDocId(productId, batchNo);
  await assertDateWritable(new Date(), { stockMutation: true });

  await db.runTransaction(async (tx) => {
    const pRef = db.doc(`products/${productId}`);
    const pSnap = await tx.get(pRef);
    if (!pSnap.exists) throw new HttpsError("not-found", "Product not found.");
    const p = pSnap.data()!;
    const bRef = db.doc(`batches/${targetId}`);
    const existingSnap = await tx.get(bRef);
    const allBatchesSnap = await tx.get(db.collection("batches").where("productId", "==", productId));

    const mrp = round2(num(d.mrp, num(p.mrp)));
    if (mrp <= 0) throw new HttpsError("invalid-argument", "MRP must be positive.");
    const rm = d.retailMarginPct != null ? num(d.retailMarginPct) : num(p.retailMarginPct, DEFAULT_RETAIL_MARGIN);
    const wm = d.wholesaleMarginPct != null ? num(d.wholesaleMarginPct) : num(p.wholesaleMarginPct, DEFAULT_WHOLESALE_MARGIN);
    const ptr = d.ptr != null && num(d.ptr) > 0 ? round2(num(d.ptr)) : round2(mrp * (1 - rm / 100));
    const pts = d.pts != null && num(d.pts) > 0 ? round2(num(d.pts)) : round2(ptr * (1 - wm / 100));
    const netRate = round2(num(d.netRate, num(p.netRate)));
    const purchaseRate = round2(num(d.purchaseRate, num(p.purchaseRate)));
    const discountPct = Math.min(100, Math.max(0, num(d.discountPct, num(p.discountPct))));
    const purchaseGstPct = num(d.purchaseGstPct, num(p.purchaseGstPct, num(p.gstPct, 5)));
    const landingCost = d.landingCost != null && num(d.landingCost) >= 0 ? round2(num(d.landingCost)) : landing(purchaseRate, discountPct, 1.5);
    const stock = Math.max(0, Math.floor(num(d.stock)));
    const supplierId = str(d.supplierId);
    const supplierName = str(d.supplierName);
    const purchaseDateMs = d.purchaseDate != null ? num(d.purchaseDate, 0) : 0;

    let totalStock = stock;
    let batchCount = 1;
    allBatchesSnap.docs.forEach((docSnap) => {
      if (docSnap.id === targetId) return;
      totalStock += Math.max(0, Math.floor(num(docSnap.data().stock)));
      batchCount += 1;
    });

    tx.set(bRef, {
      productId,
      productName: str(p.name),
      batchNo,
      expiry: Timestamp.fromDate(expDate),
      expiryLabel: expLbl,
      mrp,
      retailMarginPct: rm,
      wholesaleMarginPct: wm,
      ptr,
      pts,
      netRate,
      purchaseRate,
      discountPct,
      purchaseGstPct,
      landingCost,
      stock,
      ...(supplierId ? { supplierId } : {}),
      ...(supplierName ? { supplierName } : {}),
      ...(purchaseDateMs > 0 ? { lastPurchaseDate: Timestamp.fromDate(new Date(purchaseDateMs)) } : {}),
      updatedAt: FieldValue.serverTimestamp(),
      ...(existingSnap.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
    }, { merge: true });

    tx.update(pRef, { stock: totalStock, batchCount, updatedAt: FieldValue.serverTimestamp() });
  });

  await invalidateAdminDashboardCache();
  return { id: targetId };
});

/** Admin: create or update a Purchase Order (draft or confirmed) for a configured Purchase Company. */
export const savePurchaseOrder = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const d = (req.data ?? {}) as Record<string, unknown>;
  const poId = str(d.poId);
  const companyId = str(d.companyId);
  const companyName = str(d.companyName).slice(0, 140);
  const supplierId = str(d.supplierId);
  const supplierName = str(d.supplierName).slice(0, 140);
  const fromDateMs = num(d.fromDate, Date.now());
  const toDateMs = num(d.toDate, Date.now());
  const status = str(d.status) === "confirmed" ? "confirmed" : "draft";
  const poFormat = str(d.poFormat) === "simple" ? "simple" : str(d.poFormat) === "detailed" ? "detailed" : (/effi/i.test(companyName) ? "simple" : "detailed");
  const remarks = str(d.remarks).slice(0, 300);
  const rawItems = (Array.isArray(d.items) ? d.items : []) as Array<Record<string, unknown>>;

  if (!companyId || !companyName) throw new HttpsError("invalid-argument", "Select a purchase company.");
  const items = rawItems
    .map((it) => ({
      productId: str(it?.productId),
      productName: str(it?.productName),
      composition: str(it?.composition),
      packing: str(it?.packing),
      manufacturer: str(it?.manufacturer),
      mrp: round2(num(it?.mrp)),
      purchaseRate: round2(num(it?.purchaseRate)),
      expiry: str(it?.expiry),
      recentStock: Math.floor(num(it?.recentStock)),
      soldQty: Math.max(0, Math.floor(num(it?.soldQty))),
      soldFree: Math.max(0, Math.floor(num(it?.soldFree))),
      orderQty: Math.max(0, Math.floor(num(it?.orderQty))),
    }))
    .filter((it) => it.productId && it.orderQty > 0);
  if (!items.length) throw new HttpsError("invalid-argument", "Enter order quantity for at least one product.");
  if (items.length > 500) throw new HttpsError("invalid-argument", "Too many items in one purchase order.");

  const poRef = poId ? db.doc(`purchaseOrders/${poId}`) : db.collection("purchaseOrders").doc();
  let poNo = "";

  await db.runTransaction(async (tx) => {
    const oldSnap = poId ? await tx.get(poRef) : null;
    if (poId && !oldSnap!.exists) throw new HttpsError("not-found", "Purchase order not found.");
    const old = oldSnap?.data();
    const counterRef = db.doc("counters/purchaseOrders");
    const counterSnap = !old ? await tx.get(counterRef) : null;

    if (old) {
      poNo = str(old.poNo);
    } else {
      const next = num(counterSnap?.data()?.next, 1);
      poNo = `PO-${next}`;
      tx.set(counterRef, { next: next + 1 }, { merge: true });
    }

    const totalQty = items.reduce((s, x) => s + x.orderQty, 0);
    tx.set(poRef, {
      poNo,
      companyId,
      companyName,
      supplierId,
      supplierName,
      fromDate: Timestamp.fromDate(new Date(fromDateMs)),
      toDate: Timestamp.fromDate(new Date(toDateMs)),
      status,
      poFormat,
      items,
      itemCount: items.length,
      totalQty,
      remarks,
      ...(old?.convertedPurchaseId ? { convertedPurchaseId: old.convertedPurchaseId, convertedBillNo: old.convertedBillNo, convertedAt: old.convertedAt } : {}),
      createdBy: old?.createdBy ?? me.uid,
      createdByName: old?.createdByName ?? me.name,
      createdAt: old?.createdAt ?? FieldValue.serverTimestamp(),
      ...(status === "confirmed" ? { confirmedAt: old?.confirmedAt ?? FieldValue.serverTimestamp(), confirmedBy: old?.confirmedBy ?? me.name } : {}),
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: me.name,
    }, { merge: true });

    writeAuditLog(tx, {
      vouchType: "PO",
      bookCode: companyName.slice(0, 12).toUpperCase() || "PO",
      invoiceNo: poNo,
      docId: poRef.id,
      entryType: old ? "Edit" : "Add",
      partyName: supplierName || companyName,
      amount: totalQty,
      note: `Purchase Order ${status} (${items.length} products, ${totalQty} qty)`,
      invDate: new Date(toDateMs),
      userId: me.uid,
      userName: me.name,
    });
  });

  return { poId: poRef.id, poNo, status };
});

/** Admin: delete a Purchase Order. */
export const deletePurchaseOrder = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const poId = str(req.data?.poId);
  if (!poId) throw new HttpsError("invalid-argument", "Purchase order ID required.");
  await db.runTransaction(async (tx) => {
    const ref = db.doc(`purchaseOrders/${poId}`);
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "Purchase order not found.");
    const old = snap.data()!;
    writeAuditLog(tx, {
      vouchType: "PO",
      bookCode: str(old.companyName).slice(0, 12).toUpperCase() || "PO",
      invoiceNo: str(old.poNo),
      docId: poId,
      entryType: "Delete",
      partyName: str(old.supplierName || old.companyName),
      amount: 0,
      note: "Purchase Order deleted",
      userId: me.uid,
      userName: me.name,
    });
    tx.delete(ref);
  });
  return { ok: true };
});
