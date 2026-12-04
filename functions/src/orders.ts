import { FieldValue } from "firebase-admin/firestore";
import { onCall } from "firebase-functions/v2/https";

import { caller, db, HttpsError, istDayKey, istMonthKey, num, requireAdmin, round2, str, Timestamp } from "./common";
import { bookAccount, entryBase } from "./books";

interface InItem { productId: string; batchId?: string; qty: number; free: number; discPct: number; rate?: number; customRate?: boolean }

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

  // An order is editable only until its bill is generated.
  if (orderId) {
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
      if (existing!.status !== "pending") throw new HttpsError("failed-precondition", existing!.status === "cancelled" ? "This order is cancelled and can no longer be edited." : `Bill ${existing!.billNo || ""} is already generated — the order can no longer be edited.`.replace("Bill  is", "The bill is"));
      if (!me.isAdmin && existing!.mrId !== me.uid) throw new HttpsError("permission-denied", "You can only update your own orders.");
    }

    // History docs must be read before any write in the transaction.
    // Include products removed from an edited order so their history entry for it is dropped too.
    const histIds = [...new Set([...productRefs.map((r) => r.id), ...((existing?.productIds ?? []) as string[])])];
    const histSnaps = await tx.getAll(...histIds.map((id) => db.doc(`partyProductHistory/${partyId}_${id}`)));
    const counterRef = db.doc("counters/orders");
    const counterSnap = orderId ? null : await tx.get(counterRef);

    const histByProd = new Map(histIds.map((id, idx) => [id, histSnaps[idx]?.data()]));

    const lines = items.map((it) => {
      const pid = str(it.productId);
      const p = prods.get(pid);
      if (!p) throw new HttpsError("not-found", `Product ${it.productId} not found.`);
      if (p.active === false) throw new HttpsError("failed-precondition", `${p.name} is discontinued.`);
      const bid = str(it.batchId);
      const b = bid ? batches.get(bid) : undefined;
      const validBatch = b && str(b.productId) === pid ? b : undefined;
      const qty = Math.max(1, Math.floor(num(it.qty, 1)));
      const free = Math.max(0, Math.floor(num(it.free)), schemeBuy > 0 ? Math.floor(qty / schemeBuy) * schemeFree : 0);
      const discPct = Math.min(100, Math.max(0, num(it.discPct)));
      const useCustom = rateType === "custom" || it.customRate === true;
      let rate: number;
      if (useCustom) {
        const typed = num(it.rate);
        if (typed > 0) {
          rate = round2(typed);
        } else {
          const lastRate = num(((histByProd.get(pid)?.entries as Array<Record<string, unknown>> | undefined)?.[0])?.rate);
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

    const order = {
      orderNo,
      partyId,
      partyName: str(party.name),
      areaName: str(party.areaName),
      mrId: onBehalf?.mrId ?? existing?.mrId ?? me.uid,
      mrName: onBehalf?.mrName ?? existing?.mrName ?? me.name,
      rateType,
      items: lines,
      productIds: lines.map((l) => l.productId),
      scheme: str(party.scheme),
      subTotal: round2(gross - discount),
      discount,
      gst,
      total,
      status: "pending",
      remarks: str(d.remarks).slice(0, 500),
      dateKey: istDayKey(created),
      monthKey: istMonthKey(created),
      createdAt,
      updatedAt: FieldValue.serverTimestamp(),
      ...(existing ? {} : { timeline: [{ status: "pending", at: createdAt, by: me.name }] }),
    };

    if (!orderId) tx.set(counterRef, { next: orderNo + 1 }, { merge: true });
    tx.set(orderRef, order);
    tx.update(partyRef, { lastOrderAt: createdAt, lastOrderTotal: total });

    histSnaps.forEach((hs, idx) => {
      const pid = histIds[idx];
      const line = lines.find((l) => l.productId === pid);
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
    if (o.status === "cancelled") throw new HttpsError("failed-precondition", "A cancelled order can't be reopened.");
    if (wasSoldStatus(o.status) && status === "pending") throw new HttpsError("failed-precondition", "The bill is already generated — the order can't go back to editable. Cancel it instead.");
    const wasSold = SOLD.has(o.status), willSold = SOLD.has(status);
    const appOrder = !o.source; // NeoSoft-imported bills are already reflected in stock
    let items = (o.items ?? []) as Array<Record<string, any>>;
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
      const prods = new Map(prodSnaps.map((p) => [p.id, (p.data() ?? {}) as Record<string, any>]));
      const pool = new Map(pids.map((id, i) => [id, batchSnaps[i].docs
        .map((d) => ({ id: d.id, ...d.data() }) as Record<string, any>)
        .filter((b) => num(b.stock) > 0 && (b.expiry?.toMillis?.() ?? Infinity) > now)
        .sort((a, b) => (a.expiry?.toMillis?.() ?? Infinity) - (b.expiry?.toMillis?.() ?? Infinity))]));
      const taken = new Map<string, number>();
      items = items.map((it) => {
        const p = prods.get(str(it.productId)) ?? {};
        let need = num(it.qty) + num(it.free);
        const alloc: Array<Record<string, any>> = [];
        const allBatches = pool.get(str(it.productId)) ?? [];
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
  // Every party receipt also posts to the Cash Book (cash) or the Bank Book (cheque / UPI / NEFT …).
  const book = /^cash$/i.test(mode) ? "cash" : "bank";
  const acc = await bookAccount(book);
  const entryRef = db.collection("bookEntries").doc(`pay-${payRef.id}`);
  await db.runTransaction(async (tx) => {
    const p = await tx.get(partyRef);
    if (!p.exists) throw new HttpsError("not-found", "Party not found.");
    tx.set(payRef, {
      partyId, partyName: p.data()!.name, amount,
      mode, reference,
      date: FieldValue.serverTimestamp(), mrId: me.uid, mrName: me.name, bookEntryId: entryRef.id,
    });
    tx.set(entryRef, {
      ...entryBase(book, acc.id, "receipt", amount, new Date()), accountKind: "party", accountId: partyId, accountName: str(p.data()!.name),
      accountGroup: "Sundry Debtors", narration: `Received by ${me.name}`, chequeNo: reference, mode, voucherNo: "", source: "Party receipt",
      paymentId: payRef.id, createdBy: me.uid, createdByName: me.name, createdAt: FieldValue.serverTimestamp(),
    });
    tx.update(partyRef, { outstanding: FieldValue.increment(-amount), lastPaymentAt: FieldValue.serverTimestamp() });
  });
  return { paymentId: payRef.id };
});
