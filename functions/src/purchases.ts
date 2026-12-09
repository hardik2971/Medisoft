import { FieldValue } from "firebase-admin/firestore";
import { onCall } from "firebase-functions/v2/https";

import { caller, db, HttpsError, num, requireAdmin, round2, str, Timestamp } from "./common";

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
export const landing = (rate: number, discPct: number, gstPct: number) => round2(rate * (1 - discPct / 100) * (1 + gstPct / 100));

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
  const supplierId = str(d.supplierId);
  const billNo = str(d.billNo).slice(0, 40);
  const billDate = new Date(num(d.billDate, Date.now()));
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
  const dup = await db.collection("purchases").where("supplierId", "==", supplierId).where("billNo", "==", billNo).limit(1).get();
  if (!dup.empty) throw new HttpsError("already-exists", `Bill ${billNo} from this supplier is already entered.`);

  const purRef = db.collection("purchases").doc();
  const result = await db.runTransaction(async (tx) => {
    const supSnap = await tx.get(db.doc(`suppliers/${supplierId}`));
    if (!supSnap.exists) throw new HttpsError("not-found", "Supplier not found.");
    const sup = supSnap.data()!;
    const pids = [...new Set(items.map((i) => str(i.productId)))];
    const prodSnaps = await tx.getAll(...pids.map((id) => db.doc(`products/${id}`)));
    const prods = new Map(prodSnaps.filter((s) => s.exists).map((s) => [s.id, s.data()!]));
    const bIds = [...new Set(items.map((i) => batchDocId(str(i.productId), str(i.batchNo))))];
    const bSnaps = await tx.getAll(...bIds.map((id) => db.doc(`batches/${id}`)));
    const existingBatch = new Map(bSnaps.map((s) => [s.id, s.exists]));

    const lines = items.map((it) => {
      const p = prods.get(str(it.productId));
      if (!p) throw new HttpsError("not-found", `Product ${it.productId} not found.`);
      const qty = Math.floor(num(it.qty)), free = Math.max(0, Math.floor(num(it.free)));
      const rate = round2(num(it.rate)), mrp = round2(num(it.mrp) || num(p.mrp));
      const discPct = Math.min(100, Math.max(0, num(it.discPct)));
      const gstPct = num(it.gstPct, num(p.purchaseGstPct, num(p.gstPct)));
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

    for (const l of lines) {
      const p = prods.get(l.productId)!;
      const bid = batchDocId(l.productId, l.batchNo);
      const r = ratesFrom(l.mrp, p);
      tx.set(db.doc(`batches/${bid}`), {
        productId: l.productId, productName: l.productName, batchNo: l.batchNo,
        expiry: Timestamp.fromDate(expiryToDate(l.expiry)!), expiryLabel: l.expiry,
        mrp: l.mrp, ptr: r.ptr, pts: r.pts, purchaseRate: l.rate, discountPct: l.discPct, purchaseGstPct: l.gstPct,
        landingCost: landing(l.rate, l.discPct, l.gstPct),
        ...(existingBatch.get(bid) ? {} : { netRate: num(p.netRate) }),
        stock: FieldValue.increment(l.qty + l.free), supplierId, supplierName: str(sup.name), lastPurchaseId: purRef.id,
        updatedAt: FieldValue.serverTimestamp(), ...(existingBatch.get(bid) ? {} : { createdAt: FieldValue.serverTimestamp() }),
      }, { merge: true });

      const pu: Record<string, unknown> = { stock: FieldValue.increment(l.qty + l.free), lastPurchaseAt: Timestamp.fromDate(billDate) };
      const oldMrp = num(p.mrp), oldRate = num(p.purchaseRate);
      const mrpChanged = oldMrp > 0 && Math.abs(oldMrp - l.mrp) > 0.009;
      const rateChanged = oldRate > 0 && Math.abs(oldRate - l.rate) > 0.009;
      if (mrpChanged || rateChanged) {
        const aRef = db.collection("priceAlerts").doc();
        alerts.push(aRef.id);
        tx.set(aRef, {
          productId: l.productId, productName: l.productName, batchNo: l.batchNo, expiry: l.expiry,
          purchaseId: purRef.id, billNo, supplierName: str(sup.name),
          old: { mrp: oldMrp, purchaseRate: oldRate, ptr: num(p.ptr), pts: num(p.pts) },
          new: { mrp: l.mrp, purchaseRate: l.rate, ptr: r.ptr, pts: r.pts, discPct: l.discPct, gstPct: l.gstPct },
          status: "pending", createdAt: FieldValue.serverTimestamp(), createdBy: me.name,
        });
      } else {
        // First purchase for a product (no rates yet) sets the master directly.
        if (oldMrp <= 0) Object.assign(pu, { mrp: l.mrp, ptr: r.ptr, pts: r.pts });
        if (oldRate <= 0) Object.assign(pu, { purchaseRate: l.rate, purchaseGstPct: l.gstPct, landingCost: landing(l.rate, l.discPct, l.gstPct) });
      }
      tx.update(db.doc(`products/${l.productId}`), pu);
    }

    tx.set(purRef, {
      supplierId, supplierName: str(sup.name), billNo, billDate: Timestamp.fromDate(billDate),
      items: lines, productIds: [...new Set(lines.map((l) => l.productId))],
      gross: round2(lines.reduce((s, l) => s + l.gross, 0)), discount: round2(lines.reduce((s, l) => s + l.discount, 0)),
      taxable: round2(lines.reduce((s, l) => s + l.taxable, 0)), gst: round2(lines.reduce((s, l) => s + l.gst, 0)),
      rawTotal: totalRaw, roundOff, total,
      remarks: str(d.remarks).slice(0, 300), source: str(d.source) || "Manual", priceAlerts: alerts.length,
      createdBy: me.uid, createdByName: me.name, createdAt: FieldValue.serverTimestamp(),
    });
    tx.update(supSnap.ref, { outstanding: FieldValue.increment(total), lastPurchaseAt: Timestamp.fromDate(billDate) });
    return { purchaseId: purRef.id, total, priceAlerts: alerts.length };
  });
  return result;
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
        mrp: num(n.mrp), ptr: r.ptr, pts: r.pts, purchaseRate: num(n.purchaseRate), purchaseGstPct: num(n.gstPct, num(p.purchaseGstPct)),
        landingCost: landing(num(n.purchaseRate), num(n.discPct), num(n.gstPct, num(p.purchaseGstPct))),
        batchNo: str(al.batchNo), expiry: str(al.expiry), updatedAt: FieldValue.serverTimestamp(),
      });
    }
    tx.update(ref, { status: accept ? "accepted" : "ignored", decidedBy: me.name, decidedAt: FieldValue.serverTimestamp() });
  });
  return { ok: true };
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
    const purchaseGstPct = num(d.purchaseGstPct, num(p.purchaseGstPct, num(p.gstPct, 12)));
    const landingCost = d.landingCost != null && num(d.landingCost) >= 0 ? round2(num(d.landingCost)) : landing(purchaseRate, discountPct, purchaseGstPct);
    const stock = Math.max(0, Math.floor(num(d.stock)));
    const supplierId = str(d.supplierId);
    const supplierName = str(d.supplierName);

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
      updatedAt: FieldValue.serverTimestamp(),
      ...(existingSnap.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
    }, { merge: true });

    tx.update(pRef, { stock: totalStock, batchCount, updatedAt: FieldValue.serverTimestamp() });
  });

  return { id: targetId };
});
