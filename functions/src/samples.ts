import { FieldValue } from "firebase-admin/firestore";
import { onCall } from "firebase-functions/v2/https";

import { caller, db, HttpsError, invalidateAdminDashboardCache, istDayKey, istMonthKey, num, round2, str, Timestamp, writeAuditLog } from "./common";
import { allocateLineBatches, batchExpiryMs } from "./orders";
import { assertDateWritable, fyCodeForDate, getFyInvoiceConfig } from "./yearEnd";

interface SampleInItem {
  productId: string;
  batchId?: string;
  qty: number;
  alloc?: Array<{ batchId: string; qty: number }>;
}

/**
 * Create or update a separate MR Sample voucher (`sampleIssues` collection).
 * - Deducts stock ONLY (batches + products), completely isolated from party sales, outstanding, and Dr. Reward.
 * - Records each product's batch-weighted purchase value so P&L Profit Report counts Sample cost accurately.
 */
export const saveSampleIssue = onCall(async (req) => {
  const me = await caller(req);
  const d = (req.data ?? {}) as Record<string, unknown>;
  const id = str(d.id);
  const sampleDate = d.date ? new Date(num(d.date, Date.now())) : new Date();
  if (Number.isNaN(sampleDate.getTime())) throw new HttpsError("invalid-argument", "Invalid sample date.");
  await assertDateWritable(sampleDate);
  const fyCode = fyCodeForDate(sampleDate);
  const fyInvCfg = await getFyInvoiceConfig(sampleDate);

  const reqMrId = me.isAdmin ? (str(d.mrId) || me.uid) : me.uid;
  const doctorId = str(d.doctorId);
  const doctorNameInput = str(d.doctorName).slice(0, 120);
  const note = str(d.note).slice(0, 240);

  const rawItems = Array.isArray(d.items) ? (d.items as SampleInItem[]) : [];
  const items = rawItems
    .map((x) => ({
      productId: str(x.productId),
      batchId: str(x.batchId),
      qty: Math.max(0, Math.floor(num(x.qty))),
      alloc: Array.isArray(x.alloc)
        ? x.alloc
            .map((a) => ({ batchId: str(a?.batchId), qty: Math.max(0, Math.floor(num(a?.qty))) }))
            .filter((a) => a.batchId && a.qty > 0)
        : undefined,
    }))
    .filter((x) => x.productId && x.qty > 0);
  if (items.length === 0) throw new HttpsError("invalid-argument", "Add at least one product with qty > 0.");
  if (!me.isAdmin && items.some((x) => x.qty > 5000)) {
    throw new HttpsError("invalid-argument", "Sample quantity above 5000 per item requires Admin.");
  }

  const existingRef = id ? db.collection("sampleIssues").doc(id) : null;
  const counterRef = db.doc(fyInvCfg.resetWithPrefix ? `counters/samples_${fyCode}` : "counters/samples");
  const ref = existingRef ?? db.collection("sampleIssues").doc();

  const prodIds = [...new Set(items.map((i) => i.productId))];
  const prefBatchIds = [...new Set([
    ...items.map((i) => i.batchId).filter(Boolean),
    ...items.flatMap((i) => (i.alloc ?? []).map((a) => a.batchId)),
  ])];

  let outVoucherNo = "";
  let outTotalQty = 0;
  let outTotalPurchaseValue = 0;

  await db.runTransaction(async (tx) => {
    const oldSnap = existingRef ? await tx.get(existingRef) : null;
    if (existingRef && !oldSnap?.exists) throw new HttpsError("not-found", "Sample voucher not found.");
    const old = oldSnap?.data();
    if (old && !me.isAdmin && str(old.mrId) !== me.uid) {
      throw new HttpsError("permission-denied", "You can only edit your own sample vouchers.");
    }
    if (old) {
      const oldDt = (old.date as Timestamp | undefined)?.toDate?.();
      if (oldDt) await assertDateWritable(oldDt);
    }

    const mrSnap = await tx.get(db.doc(`users/${reqMrId}`));
    if (!mrSnap.exists) throw new HttpsError("not-found", "Selected MR user not found.");
    const mrName = str(mrSnap.data()!.name) || me.name;

    const docSnap = doctorId ? await tx.get(db.doc(`doctors/${doctorId}`)) : null;
    const doctorName = docSnap?.exists ? str(docSnap.data()!.name) : doctorNameInput;

    const oldItems = ((old?.items ?? []) as Array<Record<string, any>>);
    const allPidSet = new Set<string>([...prodIds, ...oldItems.map((it) => str(it.productId)).filter(Boolean)]);
    const allPids = [...allPidSet];

    const prodSnaps = await tx.getAll(...allPids.map((pid) => db.doc(`products/${pid}`)));
    const batchSnapsByProd = await Promise.all(allPids.map((pid) => tx.get(db.collection("batches").where("productId", "==", pid))));
    const oldBatchIds = [...new Set([
      ...prefBatchIds,
      ...oldItems.flatMap((it) => ((it.alloc ?? []) as Array<Record<string, any>>).map((a) => str(a.batchId))).filter(Boolean),
    ])];
    const extraBatchSnaps = oldBatchIds.length ? await tx.getAll(...oldBatchIds.map((bid) => db.doc(`batches/${bid}`))) : [];
    const cntSnap = old ? null : await tx.get(counterRef);

    const prods = new Map(prodSnaps.filter((s) => s.exists).map((s) => [s.id, s.data()!]));
    const batchById = new Map<string, Record<string, any>>();
    const batchesByProd = new Map<string, Array<Record<string, any>>>();
    for (const bs of extraBatchSnaps) {
      if (bs.exists) batchById.set(bs.id, { id: bs.id, ...bs.data()! });
    }
    allPids.forEach((pid, idx) => {
      const arr: Array<Record<string, any>> = [];
      for (const s of batchSnapsByProd[idx].docs) {
        const rec = { id: s.id, ...s.data() };
        batchById.set(s.id, rec);
        arr.push(rec);
      }
      arr.sort((a, b) => batchExpiryMs(a) - batchExpiryMs(b));
      batchesByProd.set(pid, arr);
    });

    // Track in-transaction stock mutations cleanly across multiple lines or edits.
    const prodStockDelta = new Map<string, number>();
    const batchStockDelta = new Map<string, number>();
    const baseProdStock = (pid: string) => num(prods.get(pid)?.stock);
    const baseBatchStock = (bid: string) => num(batchById.get(bid)?.stock);

    // 1. Restore old sample stock if editing
    for (const it of oldItems) {
      const pid = str(it.productId);
      const q = Math.max(0, num(it.qty));
      if (pid && q > 0) prodStockDelta.set(pid, (prodStockDelta.get(pid) ?? 0) + q);
      const allocs = (it.alloc ?? []) as Array<Record<string, any>>;
      if (allocs.length > 0) {
        for (const a of allocs) {
          const bid = str(a.batchId);
          const aq = Math.max(0, num(a.qty));
          if (bid && aq > 0 && batchById.has(bid)) {
            batchStockDelta.set(bid, (batchStockDelta.get(bid) ?? 0) + aq);
          }
        }
      } else if (str(it.batchId) && q > 0 && batchById.has(str(it.batchId))) {
        const bid = str(it.batchId);
        batchStockDelta.set(bid, (batchStockDelta.get(bid) ?? 0) + q);
      }
    }

    // 2. Allocate & deduct new sample lines
    const nowMs = sampleDate.getTime();
    const taken = new Map<string, number>();
    const stockOf = (b: Record<string, any>) => baseBatchStock(b.id) + (batchStockDelta.get(b.id) ?? 0);

    const outItems: Array<Record<string, any>> = [];
    for (const raw of items) {
      const p = prods.get(raw.productId);
      if (!p) throw new HttpsError("not-found", `Product ${raw.productId} not found.`);
      if (p.active === false) throw new HttpsError("failed-precondition", `${str(p.name)} is inactive.`);

      const allBatches = (batchesByProd.get(raw.productId) ?? []).filter(
        (b) => b.active !== false && batchExpiryMs(b) >= nowMs,
      );
      const prodPurchRate = round2(num(p.purchaseRate) || num(p.pts));

      const res = allocateLineBatches({
        pid: raw.productId,
        productName: str(p.name),
        need: raw.qty,
        allBatches,
        rawPicks: raw.alloc && raw.alloc.length > 0 ? (raw.alloc as unknown as Array<Record<string, unknown>>) : null,
        prefBatchId: raw.batchId || undefined,
        taken,
        stockOf,
        fallbackProd: p,
      });

      let linePurchVal = 0;
      const allocWithRate: Array<Record<string, any>> = res.alloc.map((a) => {
        const bid = str(a.batchId);
        const aq = num(a.qty);
        const bRec = batchById.get(bid);
        const bRate = round2(num(bRec?.purchaseRate) || prodPurchRate);
        const val = round2(aq * bRate);
        linePurchVal += val;
        if (bid && aq > 0) batchStockDelta.set(bid, (batchStockDelta.get(bid) ?? 0) - aq);
        return { ...a, purchaseRate: bRate, purchaseValue: val };
      });
      if (res.shortQty > 0) {
        linePurchVal += round2(res.shortQty * prodPurchRate);
      }
      linePurchVal = round2(linePurchVal);
      const effPurchRate = raw.qty > 0 ? round2(linePurchVal / raw.qty) : prodPurchRate;

      prodStockDelta.set(raw.productId, (prodStockDelta.get(raw.productId) ?? 0) - raw.qty);
      outTotalQty += raw.qty;
      outTotalPurchaseValue = round2(outTotalPurchaseValue + linePurchVal);

      outItems.push({
        productId: raw.productId,
        productName: str(p.name),
        company: str(p.company),
        packing: str(p.packing),
        hsn: res.hsn,
        qty: raw.qty,
        shortQty: res.shortQty,
        batchId: str(allocWithRate[0]?.batchId || raw.batchId),
        batchNo: res.batchNo,
        expiry: res.expiry,
        mrp: res.mrp,
        purchaseRate: effPurchRate,
        purchaseValue: linePurchVal,
        alloc: allocWithRate,
      });
    }

    // 3. Apply stock deltas atomically
    for (const [pid, delta] of prodStockDelta.entries()) {
      if (delta === 0) continue;
      tx.set(db.doc(`products/${pid}`), { stock: baseProdStock(pid) + delta, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    for (const [bid, delta] of batchStockDelta.entries()) {
      if (delta === 0) continue;
      tx.set(db.doc(`batches/${bid}`), { stock: baseBatchStock(bid) + delta, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }

    const nextSeq = old ? num(old.sampleNo) : num(cntSnap?.data()?.n, 0) + 1;
    outVoucherNo = old
      ? str(old.voucherNo)
      : (fyInvCfg.resetWithPrefix ? `SMP${fyInvCfg.prefixYear}-${String(nextSeq).padStart(3, "0")}` : `SMP-${String(nextSeq).padStart(3, "0")}`);
    if (!old) tx.set(counterRef, { n: nextSeq }, { merge: true });

    const newSummary = outItems.map((it) => ({
      productId: str(it.productId),
      productName: str(it.productName),
      batchNo: str(it.batchNo),
      qty: num(it.qty),
    }));
    const oldSummary = oldItems.map((it) => ({
      productId: str(it.productId),
      productName: str(it.productName),
      batchNo: str(it.batchNo),
      qty: num(it.qty),
    }));

    const aggByProd = (arr: Array<{ productId: string; productName: string; qty: number }>) => {
      const m = new Map<string, { name: string; qty: number }>();
      for (const r of arr) {
        const cur = m.get(r.productId);
        m.set(r.productId, { name: r.productName || cur?.name || r.productId, qty: (cur?.qty ?? 0) + r.qty });
      }
      return m;
    };

    const historyChanges: string[] = [];
    if (old) {
      const oldAgg = aggByProd(oldSummary);
      const newAgg = aggByProd(newSummary);
      for (const [pid, nInfo] of newAgg.entries()) {
        const oInfo = oldAgg.get(pid);
        if (!oInfo) historyChanges.push(`+ ${nInfo.name}: ${nInfo.qty} qty`);
        else if (oInfo.qty !== nInfo.qty) historyChanges.push(`${nInfo.name}: ${oInfo.qty} -> ${nInfo.qty} qty`);
      }
      for (const [pid, oInfo] of oldAgg.entries()) {
        if (!newAgg.has(pid)) historyChanges.push(`- ${oInfo.name}: ${oInfo.qty} qty removed`);
      }
      if (str(old.dateKey) && str(old.dateKey) !== istDayKey(sampleDate)) {
        historyChanges.push(`Date: ${str(old.dateKey)} -> ${istDayKey(sampleDate)}`);
      }
      if (str(old.mrId) !== reqMrId) {
        historyChanges.push(`MR: ${str(old.mrName) || "MR"} -> ${mrName}`);
      }
      if (str(old.doctorName) !== doctorName) {
        historyChanges.push(`Doctor: ${str(old.doctorName) || "None"} -> ${doctorName || "None"}`);
      }
      if (str(old.note) !== note) {
        historyChanges.push(note ? `Note: ${note}` : "Note cleared");
      }
    }

    const baseHistory = old
      ? (Array.isArray(old.history) && old.history.length > 0
          ? [...(old.history as Array<Record<string, unknown>>)]
          : [{
              action: "created",
              at: (old.createdAt as Timestamp | undefined) ?? (old.date as Timestamp | undefined) ?? Timestamp.now(),
              by: str(old.createdByName) || str(old.mrName) || "System",
              byId: str(old.createdBy) || str(old.mrId),
              mrName: str(old.mrName),
              doctorName: str(old.doctorName),
              note: str(old.note),
              dateKey: str(old.dateKey),
              totalQty: num(old.totalQty),
              changes: [] as string[],
              items: oldSummary,
            }])
      : [];

    const nextHistory = [
      ...baseHistory,
      {
        action: old ? "edited" : "created",
        at: Timestamp.now(),
        by: me.name || me.uid,
        byId: me.uid,
        mrName,
        doctorName,
        note,
        dateKey: istDayKey(sampleDate),
        ...(old ? { prevTotalQty: num(old.totalQty) } : {}),
        totalQty: outTotalQty,
        changes: historyChanges,
        items: newSummary,
      },
    ];

    const payload: Record<string, unknown> = {
      sampleNo: nextSeq,
      voucherNo: outVoucherNo,
      mrId: reqMrId,
      mrName,
      doctorId,
      doctorName,
      note,
      date: Timestamp.fromDate(sampleDate),
      dateKey: istDayKey(sampleDate),
      monthKey: istMonthKey(sampleDate),
      fyCode,
      items: outItems,
      totalQty: outTotalQty,
      totalPurchaseValue: outTotalPurchaseValue,
      history: nextHistory,
      updatedAt: FieldValue.serverTimestamp(),
      ...(old ? {} : { createdBy: me.uid, createdByName: me.name, createdAt: FieldValue.serverTimestamp() }),
    };

    tx.set(ref, payload, { merge: true });
    writeAuditLog(tx, {
      vouchType: "SM",
      bookCode: "SAMPLE",
      invoiceNo: outVoucherNo,
      docId: ref.id,
      entryType: old ? "Edit" : "Add",
      partyName: `${mrName} (Sample)`,
      amount: outTotalPurchaseValue,
      ...(old ? { prevAmount: num(old.totalPurchaseValue) } : {}),
      note: `${outItems.length} item(s), ${outTotalQty} units`,
      invDate: sampleDate,
      userId: me.uid,
      userName: me.name,
    });
  });

  await invalidateAdminDashboardCache();
  return {
    id: ref.id,
    voucherNo: outVoucherNo,
    totalQty: outTotalQty,
    totalPurchaseValue: outTotalPurchaseValue,
  };
});

/** Admin or owning MR: delete a Sample voucher and restore its deducted batch & product stock. */
export const deleteSampleIssue = onCall(async (req) => {
  const me = await caller(req);
  const id = str(req.data?.id);
  if (!id) throw new HttpsError("invalid-argument", "Sample ID required.");

  const ref = db.doc(`sampleIssues/${id}`);
  const preSnap = await ref.get();
  if (!preSnap.exists) throw new HttpsError("not-found", "Sample voucher not found.");
  const preData = preSnap.data()!;
  if (!me.isAdmin && str(preData.mrId) !== me.uid) {
    throw new HttpsError("permission-denied", "You can only delete your own sample vouchers.");
  }
  const preDate = (preData.date as Timestamp | undefined)?.toDate?.() ?? new Date();
  await assertDateWritable(preDate);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "Sample voucher not found.");
    const old = snap.data()!;
    if (!me.isAdmin && str(old.mrId) !== me.uid) {
      throw new HttpsError("permission-denied", "You can only delete your own sample vouchers.");
    }
    const oldItems = ((old.items ?? []) as Array<Record<string, any>>);
    const pids = [...new Set(oldItems.map((it) => str(it.productId)).filter(Boolean))];
    const bids = [...new Set([
      ...oldItems.map((it) => str(it.batchId)).filter(Boolean),
      ...oldItems.flatMap((it) => ((it.alloc ?? []) as Array<Record<string, any>>).map((a) => str(a.batchId))).filter(Boolean),
    ])];

    const prodSnaps = pids.length ? await tx.getAll(...pids.map((pid) => db.doc(`products/${pid}`))) : [];
    const batchSnaps = bids.length ? await tx.getAll(...bids.map((bid) => db.doc(`batches/${bid}`))) : [];
    const prodExists = new Set(prodSnaps.filter((s) => s.exists).map((s) => s.id));
    const batchExists = new Set(batchSnaps.filter((s) => s.exists).map((s) => s.id));

    for (const it of oldItems) {
      const pid = str(it.productId);
      const q = Math.max(0, num(it.qty));
      if (pid && q > 0 && prodExists.has(pid)) {
        tx.update(db.doc(`products/${pid}`), { stock: FieldValue.increment(q), updatedAt: FieldValue.serverTimestamp() });
      }
      const allocs = (it.alloc ?? []) as Array<Record<string, any>>;
      if (allocs.length > 0) {
        for (const a of allocs) {
          const bid = str(a.batchId);
          const aq = Math.max(0, num(a.qty));
          if (bid && aq > 0 && batchExists.has(bid)) {
            tx.update(db.doc(`batches/${bid}`), { stock: FieldValue.increment(aq), updatedAt: FieldValue.serverTimestamp() });
          }
        }
      } else if (str(it.batchId) && q > 0 && batchExists.has(str(it.batchId))) {
        tx.update(db.doc(`batches/${str(it.batchId)}`), { stock: FieldValue.increment(q), updatedAt: FieldValue.serverTimestamp() });
      }
    }

    tx.delete(ref);
    writeAuditLog(tx, {
      vouchType: "SM",
      bookCode: "SAMPLE",
      invoiceNo: str(old.voucherNo) || id.slice(-6).toUpperCase(),
      docId: id,
      entryType: "Delete",
      partyName: `${str(old.mrName) || "MR"} (Sample)`,
      amount: round2(num(old.totalPurchaseValue)),
      note: "Deleted sample voucher & restored stock",
      invDate: (old.date as Timestamp | undefined)?.toDate?.() ?? new Date(),
      userId: me.uid,
      userName: me.name,
    });
  });

  await invalidateAdminDashboardCache();
  return { ok: true };
});
