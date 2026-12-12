import { FieldValue } from "firebase-admin/firestore";
import { onCall } from "firebase-functions/v2/https";

import { caller, db, HttpsError, istDayKey, istMonthKey, num, requireAdmin, round2, str, Timestamp } from "./common";
import { bookAccount, entryBase } from "./books";

interface InItem { productId: string; batchId?: string; qty: number; free: number; discPct: number; rate?: number; customRate?: boolean; ptrToNet?: boolean }

/**
 * placeOrder — create or update (pending only) a sales order.
 * Rates are ALWAYS taken from the product master server-side, so a rate change in the master
 * automatically applies to every new order regardless of what the app had cached.
 * Also maintains `partyProductHistory/{partyId_productId}` (last 5 purchases) for "last history".
 */
export const placeOrder = onCall(async (req) => {
  const me = await caller(req);
  const d = (req.data ?? {}) as Record<string, unknown>;
  const partyId = str(d.partyId);
  // "net" = net rate, "retail" = PTR, "pts" = PTS (price to stockist), "custom" = Prev rate (last party rate / MRP / custom)
  const rateType = d.rateType === "retail" || d.rateType === "ptr" ? "retail" : d.rateType === "pts" ? "pts" : d.rateType === "custom" ? "custom" : "net";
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
    if (!u.exists) throw new HttpsError("not-found", "Salesman not found.");
    onBehalf = { mrId: forMr, mrName: str(u.data()!.name) };
  }

  // MRs can only edit pending orders; Admins can modify any bill at any time.
  if (orderId && !me.isAdmin) {
    const cur = (await db.doc(`orders/${orderId}`).get()).data();
    if (cur && cur.status !== "pending")
      throw new HttpsError("failed-precondition", cur.status === "cancelled" ? "This order is cancelled and can no longer be edited." : `Bill ${cur.billNo || ""} is already generated — the order can no longer be edited.`.replace("Bill  is", "The bill is"));
  }

  const partyRef = db.doc(`parties/${partyId}`);
  const productRefs = [...new Set(items.map((i) => str(i.productId)))].map((id) => db.doc(`products/${id}`));
  const batchRefs = [...new Set(items.map((i) => str(i.batchId)).filter(Boolean))].map((id) => db.doc(`batches/${id}`));

  const result = await db.runTransaction(async (tx) => {
    const partySnap = await tx.get(partyRef);
    if (!partySnap.exists) throw new HttpsError("not-found", "Party not found.");
    const party = partySnap.data()!;
    if (party.approval === "pending") throw new HttpsError("failed-precondition", "This party is awaiting admin approval.");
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
      if (!me.isAdmin && existing!.mrId !== me.uid) throw new HttpsError("permission-denied", "You can only update your own orders.");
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

    // If editing an already-billed/dispatched/delivered app order, preload batch & product stocks to adjust cleanly.
    const wasSold = !!existing && SOLD.has(str(existing.status));
    const appOrder = existing ? !existing.source : true;
    const oldItems = (existing?.items ?? []) as Array<Record<string, any>>;
    const allSoldPids = wasSold && appOrder ? [...new Set([...items.map((i) => str(i.productId)), ...oldItems.map((i) => str(i.productId))].filter(Boolean))] : [];
    const soldProdSnaps = allSoldPids.length ? await tx.getAll(...allSoldPids.map((id) => db.doc(`products/${id}`))) : [];
    const soldBatchSnaps = allSoldPids.length ? await Promise.all(allSoldPids.map((id) => tx.get(db.collection("batches").where("productId", "==", id)))) : [];
    const extraOldBatchIds = wasSold && appOrder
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
    const effectiveMrId = onBehalf?.mrId || str(existing?.mrId) || me.uid;
    const sc = (saleControlSnap.data() ?? {}) as Record<string, any>;
    const globalMode = str(sc.mode) === "onlySelected" ? "onlySelected" : "all";
    const globalAllowed = new Set<string>(Array.isArray(sc.allowedProductIds) ? sc.allowedProductIds.map(String) : []);
    const globalBlockedCos = new Set<string>(Array.isArray(sc.blockedCompanies) ? sc.blockedCompanies.map((c: unknown) => str(c).toLowerCase()) : []);
    const mrRule = (sc.mrRules?.[effectiveMrId] ?? {}) as Record<string, any>;
    const mrMode = str(mrRule.mode) === "onlySelected" ? "onlySelected" : "all";
    const mrBlockedProds = new Set<string>(Array.isArray(mrRule.blockedProductIds) ? mrRule.blockedProductIds.map(String) : []);
    const mrAllowedProds = new Set<string>(Array.isArray(mrRule.allowedProductIds) ? mrRule.allowedProductIds.map(String) : []);
    const mrBlockedCos = new Set<string>(Array.isArray(mrRule.blockedCompanies) ? mrRule.blockedCompanies.map((c: unknown) => str(c).toLowerCase()) : []);
    const mrAllowedCos = new Set<string>(Array.isArray(mrRule.allowedCompanies) ? mrRule.allowedCompanies.map((c: unknown) => str(c).toLowerCase()) : []);

    const lines = items.map((it) => {
      const pid = str(it.productId);
      const p = prods.get(pid);
      if (!p) throw new HttpsError("not-found", `Product ${it.productId} not found.`);
      if (p.active === false) throw new HttpsError("failed-precondition", `${p.name} is discontinued.`);
      const pBlockedMrs = new Set<string>(Array.isArray(p.blockedMrIds) ? p.blockedMrIds.map(String) : []);
      const co = str(p.company).toLowerCase();
      if (
        p.saleBlocked === true ||
        pBlockedMrs.has(effectiveMrId) ||
        (co && globalBlockedCos.has(co)) ||
        (globalMode === "onlySelected" && !globalAllowed.has(pid)) ||
        mrBlockedProds.has(pid) ||
        (co && mrBlockedCos.has(co)) ||
        (mrMode === "onlySelected" && !mrAllowedProds.has(pid) && !(co && mrAllowedCos.has(co)))
      ) {
        throw new HttpsError("failed-precondition", `${p.name} is blocked or not enabled for sale.`);
      }
      const bid = str(it.batchId);
      const b = bid ? batches.get(bid) : undefined;
      const validBatch = b && str(b.productId) === pid ? b : undefined;
      const qty = Math.max(1, Math.floor(num(it.qty, 1)));
      const isPtrToNet = it.ptrToNet === true && schemeBuy > 0;
      const free = isPtrToNet ? 0 : Math.max(0, Math.floor(num(it.free)), schemeBuy > 0 ? Math.floor(qty / schemeBuy) * schemeFree : 0);
      const discPct = Math.min(100, Math.max(0, num(it.discPct)));
      const useCustom = rateType === "custom" || it.customRate === true;
      let rate: number;
      if (isPtrToNet) {
        const ptr = validBatch ? (num(validBatch.ptr) || num(p.ptr)) : num(p.ptr);
        rate = round2((ptr * schemeBuy) / (schemeBuy + schemeFree));
      } else if (useCustom) {
        const typed = num(it.rate);
        if (typed > 0) {
          rate = round2(typed);
        } else {
          const ownLast = num(((histByProd.get(pid)?.entries as Array<Record<string, unknown>> | undefined)?.[0])?.rate);
          const lastRate = ownLast > 0 ? ownLast : (sibBestRateByProd.get(pid) ?? 0);
          const mrp = validBatch ? (num(validBatch.mrp) || num(p.mrp)) : num(p.mrp);
          rate = lastRate > 0 ? round2(lastRate) : round2(mrp);
        }
      } else {
        rate = validBatch
          ? num(rateType === "net" ? (num(validBatch.netRate) || p.netRate) : rateType === "pts" ? (num(validBatch.pts) || p.pts) : (num(validBatch.ptr) || p.ptr))
          : num(rateType === "net" ? p.netRate : rateType === "pts" ? p.pts : p.ptr);
      }
      const gstPct = num(p.gstPct);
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
        gross: round2(gross), discount: round2(disc), gst: round2(gst), amount: round2(taxable + gst),
      };
    });

    const gross = round2(lines.reduce((s, l) => s + l.gross, 0));
    const discount = round2(lines.reduce((s, l) => s + l.discount, 0));
    const gst = round2(lines.reduce((s, l) => s + l.gst, 0));
    const total = round2(lines.reduce((s, l) => s + l.amount, 0));
    const createdAt = existing?.createdAt ?? Timestamp.now();
    const created = (createdAt as Timestamp).toDate();
    const orderNo = existing?.orderNo ?? num(counterSnap?.data()?.next, 1);

    let finalLines: Array<Record<string, any>> = lines;
    if (wasSold && appOrder) {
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
        if (restoredStock <= 0 || batchExpMs(b) < now) continue;
        const pid = str(b.productId);
        const arr = poolByProd.get(pid) ?? [];
        arr.push({ ...b, _restoredStock: restoredStock });
        poolByProd.set(pid, arr);
      }
      for (const arr of poolByProd.values()) arr.sort((a, b) => batchExpMs(a) - batchExpMs(b));

      const newAllocated = new Map<string, number>();
      finalLines = lines.map((it) => {
        const pid = str(it.productId);
        const p = soldProdMap.get(pid) ?? prods.get(pid) ?? {};
        let need = num(it.qty) + num(it.free);
        prodDelta.set(pid, (prodDelta.get(pid) ?? 0) - need);
        const alloc: Array<Record<string, any>> = [];
        const allBatches = poolByProd.get(pid) ?? [];
        const prefId = str((it as Record<string, any>).batchId);
        const ordered = prefId
          ? [...allBatches.filter((b) => b.id === prefId), ...allBatches.filter((b) => b.id !== prefId)]
          : allBatches;
        for (const b of ordered) {
          if (need <= 0) break;
          const avail = num(b._restoredStock) - (newAllocated.get(b.id) ?? 0);
          if (avail <= 0) continue;
          const q = Math.min(avail, need);
          newAllocated.set(b.id, (newAllocated.get(b.id) ?? 0) + q);
          alloc.push({ batchId: b.id, batchNo: str(b.batchNo), expiry: str(b.expiryLabel), mrp: num(b.mrp), qty: q });
          need -= q;
        }
        const first = alloc[0] ?? {};
        return {
          ...it,
          alloc,
          shortQty: need > 0 ? need : 0,
          batchNo: alloc.map((a) => a.batchNo).join(", ") || str(p.batchNo),
          expiry: str(first.expiry) || str(p.expiry),
          mrp: num(first.mrp) || num(p.mrp),
          hsn: str(p.hsn),
          mfg: str(p.company),
        };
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

    const orderStatus = str(existing?.status) || "pending";
    const order = {
      orderNo,
      partyId,
      partyName: str(party.name),
      areaName: str(party.areaName),
      mrId: onBehalf?.mrId || str(existing?.mrId) || me.uid,
      mrName: onBehalf?.mrName || str(existing?.mrName) || me.name,
      rateType,
      items: finalLines,
      productIds: finalLines.map((l) => l.productId),
      scheme: str(party.scheme),
      subTotal: round2(gross - discount),
      discount,
      gst,
      total,
      status: orderStatus,
      ...(existing?.billNo ? { billNo: existing.billNo } : {}),
      ...(existing?.billedAt ? { billedAt: existing.billedAt } : {}),
      ...(existing?.dispatchedAt ? { dispatchedAt: existing.dispatchedAt } : {}),
      ...(existing?.deliveredAt ? { deliveredAt: existing.deliveredAt } : {}),
      ...(existing?.transport ? { transport: existing.transport } : {}),
      ...(existing?.lrNo ? { lrNo: existing.lrNo } : {}),
      ...(existing?.paidAmount != null ? { paidAmount: existing.paidAmount } : {}),
      ...(existing?.source ? { source: existing.source } : {}),
      ...(existing?.bookCode ? { bookCode: existing.bookCode } : {}),
      ...(existing?.isReturn ? { isReturn: existing.isReturn } : {}),
      remarks: str(d.remarks).slice(0, 500),
      dateKey: str(existing?.dateKey) || istDayKey(created),
      monthKey: str(existing?.monthKey) || istMonthKey(created),
      createdAt,
      updatedAt: FieldValue.serverTimestamp(),
      ...(orderId ? { updatedBy: me.name } : {}),
      timeline: existing
        ? [...((existing.timeline as Array<Record<string, unknown>>) ?? []), { status: orderStatus, at: Timestamp.now(), by: me.name, note: "Bill modified by Admin" }]
        : [{ status: "pending", at: createdAt, by: me.name }],
    };

    if (!orderId) tx.set(counterRef, { next: orderNo + 1 }, { merge: true });
    tx.set(orderRef, order);

    if (wasSold) {
      if (oldPartySnap?.exists) {
        tx.update(oldPartySnap.ref, { outstanding: FieldValue.increment(-num(existing?.total)) });
        tx.update(partyRef, { lastOrderAt: createdAt, lastOrderTotal: total, outstanding: FieldValue.increment(total) });
      } else {
        const diff = round2(total - num(existing?.total));
        tx.update(partyRef, {
          lastOrderAt: createdAt,
          lastOrderTotal: total,
          ...(diff !== 0 ? { outstanding: FieldValue.increment(diff) } : {}),
        });
      }
    } else {
      tx.update(partyRef, { lastOrderAt: createdAt, lastOrderTotal: total });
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
        ? [{ orderId: orderRef.id, orderNo, date: createdAt, qty: line.qty, free: line.free, rate: line.rate }, ...prev].slice(0, 5)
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

    return { orderId: orderRef.id, orderNo, total };
  });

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
  requireAdmin(me);
  const orderId = str(req.data?.orderId);
  const status = str(req.data?.status);
  if (![...ORDER_FLOW, "cancelled"].includes(status)) throw new HttpsError("invalid-argument", "Bad status.");
  const note = str(req.data?.note).slice(0, 300);
  const transport = str(req.data?.transport).slice(0, 100);
  const lrNo = str(req.data?.lrNo).slice(0, 60);

  await db.runTransaction(async (tx) => {
    const ref = db.doc(`orders/${orderId}`);
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError("not-found", "Order not found.");
    const o = s.data()!;
    if (o.status === status) return;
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
    const counterSnap = willSold && !o.billNo ? await tx.get(db.doc("counters/invoices")) : null;

    // ---------- stock
    if (allocate) {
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
      const prods = new Map(prodSnaps.map((p) => [p.id, (p.data() ?? {}) as Record<string, any>]));
      const pool = new Map(pids.map((id, i) => [id, batchSnaps[i].docs
        .map((d) => ({ id: d.id, ...d.data() }) as Record<string, any>)
        .filter((b) => num(b.stock) > 0 && batchExpMs(b) >= now)
        .sort((a, b) => batchExpMs(a) - batchExpMs(b))]));
      const taken = new Map<string, number>();
      items = items.map((it, idx) => {
        const pid = str(it.productId);
        const p = prods.get(pid) ?? {};
        let need = num(it.qty) + num(it.free);
        const alloc: Array<Record<string, any>> = [];
        const allBatches = pool.get(pid) ?? [];
        const batchById = new Map(allBatches.map((b) => [b.id, b]));
        const picks = rawAllocations && Array.isArray(rawAllocations[idx]) ? (rawAllocations[idx] as Array<Record<string, unknown>>) : null;

        if (picks) {
          let pickedTotal = 0;
          for (const pk of picks) {
            const bid = str(pk?.batchId);
            const q = Math.max(0, Math.floor(num(pk?.qty)));
            if (!bid || q <= 0) continue;
            const b = batchById.get(bid);
            if (!b) throw new HttpsError("failed-precondition", `Selected batch for ${str(it.productName) || pid} is unavailable or expired.`);
            const avail = num(b.stock) - (taken.get(bid) ?? 0);
            if (q > avail) throw new HttpsError("failed-precondition", `Insufficient stock in batch ${str(b.batchNo)} for ${str(it.productName) || pid} (available ${avail}).`);
            pickedTotal += q;
            if (pickedTotal > need) throw new HttpsError("invalid-argument", `Allocated qty exceeds ordered qty for ${str(it.productName) || pid}.`);
            taken.set(bid, (taken.get(bid) ?? 0) + q);
            alloc.push({ batchId: bid, batchNo: str(b.batchNo), expiry: str(b.expiryLabel), mrp: num(b.mrp), qty: q });
          }
          need -= pickedTotal;
        } else {
          const prefId = str(it.batchId);
          const ordered = prefId
            ? [...allBatches.filter((b) => b.id === prefId), ...allBatches.filter((b) => b.id !== prefId)]
            : allBatches;
          for (const b of ordered) {
            if (need <= 0) break;
            const avail = num(b.stock) - (taken.get(b.id) ?? 0);
            if (avail <= 0) continue;
            const q = Math.min(avail, need);
            taken.set(b.id, (taken.get(b.id) ?? 0) + q);
            alloc.push({ batchId: b.id, batchNo: str(b.batchNo), expiry: str(b.expiryLabel), mrp: num(b.mrp), qty: q });
            need -= q;
          }
        }
        const first = alloc[0] ?? {};
        return {
          ...it, alloc, shortQty: need > 0 ? need : 0,
          batchNo: alloc.map((a) => a.batchNo).join(", ") || str(p.batchNo), expiry: str(first.expiry) || str(p.expiry),
          mrp: num(first.mrp) || num(p.mrp), hsn: str(p.hsn), mfg: str(p.company),
        };
      });
      taken.forEach((q, id) => tx.update(db.doc(`batches/${id}`), { stock: FieldValue.increment(-q) }));
      items.forEach((it) => tx.update(db.doc(`products/${it.productId}`), { stock: FieldValue.increment(-(num(it.qty) + num(it.free))) }));
      update.items = items;
    }
    if (restore) {
      items.forEach((it) => {
        ((it.alloc ?? []) as Array<Record<string, any>>).forEach((a) => tx.update(db.doc(`batches/${a.batchId}`), { stock: FieldValue.increment(num(a.qty)) }));
        tx.update(db.doc(`products/${it.productId}`), { stock: FieldValue.increment(num(it.qty) + num(it.free)) });
      });
      update.items = items.map((it) => ({ ...it, alloc: [], shortQty: 0 }));
    }

    // ---------- money
    let delta = 0;
    if (!wasSold && willSold) delta = num(o.total);
    if (wasSold && !willSold) delta = -num(o.total);
    if (delta !== 0) tx.update(db.doc(`parties/${o.partyId}`), { outstanding: FieldValue.increment(delta) });

    if (counterSnap) {
      const n = num(counterSnap.data()?.next, 1);
      tx.set(counterSnap.ref, { next: n + 1 }, { merge: true });
      update.billNo = `A-${n}`;
      update.billedAt = Timestamp.now();
    }
    if (status === "dispatched") Object.assign(update, { transport, lrNo, dispatchedAt: Timestamp.now() });
    if (status === "delivered") update.deliveredAt = Timestamp.now();
    tx.update(ref, {
      ...update, status, statusBy: me.uid, statusAt: FieldValue.serverTimestamp(),
      timeline: FieldValue.arrayUnion({ status, at: Timestamp.now(), by: me.name, note: [note, transport && `Transport: ${transport}`, lrNo && `LR: ${lrNo}`].filter(Boolean).join(" · ") }),
    });
  });
  return { ok: true };
});

/** Record a receipt against a party; reduces outstanding. */
export const recordPayment = onCall(async (req) => {
  const me = await caller(req);
  const partyId = str(req.data?.partyId);
  const amount = round2(num(req.data?.amount));
  if (amount <= 0) throw new HttpsError("invalid-argument", "Amount must be positive.");
  const partyRef = db.doc(`parties/${partyId}`);
  const payRef = db.collection("payments").doc();
  const mode = str(req.data?.mode) || "Cash";
  const reference = str(req.data?.reference).slice(0, 100);
  const requireApproval = req.data?.requireApproval === true || !me.isAdmin;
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
    const billAllocations: Array<{ billId: string; billNo: string; amount: number }> = [];
    rawAllocs.forEach((a, i) => {
      const bs = billSnaps[i];
      if (!bs?.exists) return;
      const b = bs.data()!;
      if (str(b.partyId) !== partyId) throw new HttpsError("invalid-argument", "Bill does not belong to party.");
      billAllocations.push({ billId: a.id, billNo: str(b.billNo) || `#${num(b.orderNo)}`, amount: a.amount });
      if (!requireApproval) tx.update(bs.ref, { paidAmount: FieldValue.increment(a.amount) });
    });
    savedAllocs = billAllocations;
    tx.set(payRef, {
      partyId, partyName: p.data()!.name, amount,
      mode, reference,
      book, accountBookId: acc.id,
      approval: requireApproval ? "pending" : "approved",
      ...(billAllocations.length ? { billAllocations } : {}),
      date: FieldValue.serverTimestamp(), mrId: me.uid, mrName: me.name,
      ...(requireApproval ? {} : { bookEntryId: entryRef.id }),
    });
    if (!requireApproval) {
      tx.set(entryRef, {
        ...entryBase(book, acc.id, "receipt", amount, new Date()), accountKind: "party", accountId: partyId, accountName: str(p.data()!.name),
        accountGroup: "Sundry Debtors", narration: `Received by ${me.name}`, chequeNo: reference, mode, voucherNo: "", source: "Party receipt",
        ...(billAllocations.length ? { billAllocations } : {}),
        paymentId: payRef.id, createdBy: me.uid, createdByName: me.name, createdAt: FieldValue.serverTimestamp(),
      });
      tx.update(partyRef, { outstanding: FieldValue.increment(-amount), lastPaymentAt: FieldValue.serverTimestamp() });
    }
  });
  return { paymentId: payRef.id, approval: requireApproval ? "pending" : "approved", billAllocations: savedAllocs };
});
