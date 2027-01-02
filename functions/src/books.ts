import { FieldValue } from "firebase-admin/firestore";
import { onDocumentCreated, onDocumentDeleted, onDocumentUpdated } from "firebase-functions/v2/firestore";
import { onCall } from "firebase-functions/v2/https";

import { caller, db, HttpsError, invalidateAdminDashboardCache, istDayKey, num, requireAdmin, round2, str, Timestamp, writeAuditLog } from "./common";
import { assertDateWritable, fyCodeForDate } from "./yearEnd";

/**
 * Cash Book & Bank Book — two separate books, each with its own receipts / payments and balance.
 * Entries live in `bookEntries` with book = "cash" | "bank" and type = "receipt" | "payment".
 * Party receipts (recordPayment) and Office Expense entries post here automatically.
 */
type Book = "cash" | "bank";

export async function bookAccount(book: Book, id?: string) {
  if (id) {
    const d = await db.doc(`cashBankAccounts/${id}`).get();
    if (d.exists && d.data()!.book === book) return { id: d.id, ...d.data()! } as Record<string, any>;
  }
  const s = await db.collection("cashBankAccounts").where("book", "==", book).get();
  const docs = s.docs.map((d) => ({ id: d.id, ...d.data() }) as Record<string, any>).filter((a) => a.active !== false);
  const acc = docs.find((a) => a.isDefault) ?? docs[0];
  if (!acc) throw new HttpsError("failed-precondition", `No ${book} account set up.`);
  return acc;
}

export function entryBase(book: Book, accId: string, type: "receipt" | "payment", amount: number, date: Date) {
  const dk = istDayKey(date);
  return { book, accountBookId: accId, type, amount: round2(amount), date: Timestamp.fromDate(date), dateKey: dk, monthKey: dk.slice(0, 7), fyCode: fyCodeForDate(date) };
}
const bookOfMode = (mode: string): Book => (/^cash$/i.test(mode) ? "cash" : "bank");

const parseBillAllocs = (raw: unknown): { id: string; amount: number }[] => {
  if (!Array.isArray(raw)) return [];
  const merged = new Map<string, number>();
  for (const r of raw as Array<Record<string, unknown>>) {
    const id = str(r?.id ?? r?.billId ?? r?.cnId);
    const amt = round2(num(r?.amount));
    if (id && amt > 0) merged.set(id, round2((merged.get(id) ?? 0) + amt));
  }
  return [...merged.entries()].map(([id, amount]) => ({ id, amount }));
};

export interface CnAllocItem { cnId: string; billNo: string; amount: number }

export function resolveCnAllocs(
  cnIn: Array<{ id: string; amount: number }>,
  cnSnaps: FirebaseFirestore.DocumentSnapshot[],
  kind: "party" | "supplier",
  accountId: string,
  accountData: Record<string, any> | undefined,
  prevByThisDoc: Map<string, number>,
): { cnAllocations: CnAllocItem[]; cnTotal: number } {
  const cnAllocations: CnAllocItem[] = [];
  for (const [idx, a] of cnIn.entries()) {
    const cs = cnSnaps[idx];
    if (!cs?.exists) throw new HttpsError("not-found", "Selected Credit/Debit Note was not found.");
    const c = cs.data()!;
    if (!c.isReturn || c.cnMode !== "manual") {
      throw new HttpsError("invalid-argument", `${str(c.billNo) || cs.id} is not an open manual CN.`);
    }
    if (!billBelongsToAccount(c, kind, accountId, accountData)) {
      throw new HttpsError("invalid-argument", "Selected CN does not belong to this account.");
    }
    const cnTotalAmt = round2(num(c.cnAmount) || Math.abs(num(c.total)));
    const usedByOthers = Math.max(0, round2(num(c.cnUsedAmount) - (prevByThisDoc.get(cs.id) ?? 0)));
    const avail = round2(Math.max(0, cnTotalAmt - usedByOthers));
    if (a.amount > avail + 0.01) {
      throw new HttpsError("failed-precondition", `CN ${str(c.billNo) || cs.id} only has ₹${avail} available.`);
    }
    const billNo = kind === "party" ? (str(c.billNo) || `#${num(c.orderNo)}`) : str(c.billNo);
    cnAllocations.push({ cnId: cs.id, billNo, amount: a.amount });
  }
  const cnTotal = round2(cnAllocations.reduce((s, x) => s + x.amount, 0));
  return { cnAllocations, cnTotal };
}

const normText = (v: unknown) => str(v).toLowerCase().replace(/\s+/g, " ");

/** Checks whether a sale order / purchase bill belongs to the target party or supplier (allowing same-name duplicate party docs). */
export function billBelongsToAccount(
  bill: Record<string, any>,
  kind: "party" | "supplier",
  accountId: string,
  accountData?: Record<string, any>,
): boolean {
  const ownerId = kind === "party" ? str(bill.partyId) : str(bill.supplierId);
  if (ownerId && ownerId === accountId) return true;
  if (kind === "party" && accountData) {
    const targetName = normText(accountData.name);
    if (!targetName || normText(bill.partyName) !== targetName) return false;
    const targetArea = normText(accountData.areaName);
    const billArea = normText(bill.areaName);
    return !targetArea || !billArea || billArea === targetArea;
  }
  return false;
}

/**
 * postBookEntry — admin: manual receipt / payment in the Cash Book or Bank Book, or a contra (cash ↔ bank).
 * accountKind: party (sale party: receipt reduces outstanding) | supplier (payment reduces payable) | expense (also
 * creates an Office Expense entry) | ledger (any other account).
 */
export const postBookEntry = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const d = (req.data ?? {}) as Record<string, any>;
  const book: Book = d.book === "bank" ? "bank" : "cash";
  const type = d.type === "payment" ? "payment" : "receipt";
  const amount = round2(num(d.amount));
  const date = new Date(num(d.date, Date.now()));
  const rawCnPre = !d.contra && (d.accountKind === "party" || d.accountKind === "supplier") ? parseBillAllocs(d.cnAllocations) : [];
  if (!(amount > 0) && rawCnPre.length === 0) throw new HttpsError("invalid-argument", "Amount must be positive (or select a CN to adjust).");
  await assertDateWritable(date);
  const acc = await bookAccount(book, str(d.accountBookId));
  const vatavAmount = Math.max(0, round2(num(d.vatavAmount)));
  const common = {
    narration: str(d.narration).slice(0, 300), chequeNo: str(d.chequeNo).slice(0, 60), mode: str(d.mode) || (book === "cash" ? "Cash" : "Bank"),
    voucherNo: "", source: "Manual", createdBy: me.uid, createdByName: me.name, createdAt: FieldValue.serverTimestamp(),
    ...(vatavAmount > 0 ? { vatavAmount } : {}),
  };

  // ---------- contra: cash deposited in bank / cash withdrawn from bank
  if (d.contra) {
    const other: Book = book === "cash" ? "bank" : "cash";
    const oAcc = await bookAccount(other, str(d.otherBookId));
    const a = db.collection("bookEntries").doc(), b = db.collection("bookEntries").doc();
    const batch = db.batch();
    batch.set(a, { ...entryBase(book, acc.id, type, amount, date), ...common, accountKind: other, accountId: oAcc.id, accountName: oAcc.name, accountGroup: "Contra", contraId: b.id });
    batch.set(b, { ...entryBase(other, oAcc.id, type === "receipt" ? "payment" : "receipt", amount, date), ...common, accountKind: book, accountId: acc.id, accountName: acc.name, accountGroup: "Contra", contraId: a.id });
    await batch.commit();
    return { id: a.id };
  }

  const kind = ["party", "supplier", "expense", "ledger"].includes(d.accountKind) ? d.accountKind : "ledger";
  const accountId = str(d.accountId);
  let accountName = str(d.accountName);
  const rawAllocs = kind === "party" || kind === "supplier" ? parseBillAllocs(d.billAllocations) : [];
  const rawCnAllocs = kind === "party" || kind === "supplier" ? parseBillAllocs(d.cnAllocations) : [];
  const billCol = kind === "party" ? "orders" : "purchases";

  if ((kind === "party" || kind === "supplier") && d.requireApproval === true) {
    if (!(amount > 0)) throw new HttpsError("invalid-argument", "Pending approval payments must have a positive cash/bank amount.");
    const colName = kind === "party" ? "payments" : "supplierPayments";
    const pendingRef = db.collection(colName).doc();
    await db.runTransaction(async (tx) => {
      const pRef = db.doc(`${kind === "party" ? "parties" : "suppliers"}/${accountId}`);
      const p = await tx.get(pRef);
      if (!p.exists) throw new HttpsError("not-found", "Account not found.");
      accountName = str(p.data()!.name);
      const billSnaps = rawAllocs.length ? await tx.getAll(...rawAllocs.map((a) => db.doc(`${billCol}/${a.id}`))) : [];
      const cnSnaps = rawCnAllocs.length ? await tx.getAll(...rawCnAllocs.map((a) => db.doc(`${billCol}/${a.id}`))) : [];
      const billAllocations: Array<{ billId: string; billNo: string; amount: number }> = [];
      for (const [idx, a] of rawAllocs.entries()) {
        const bs = billSnaps[idx];
        if (!bs?.exists) continue;
        const b = bs.data()!;
        if (!billBelongsToAccount(b, kind, accountId, p.data())) throw new HttpsError("invalid-argument", "Selected bill does not belong to this account.");
        const billNo = kind === "party" ? (str(b.billNo) || `#${num(b.orderNo)}`) : str(b.billNo);
        billAllocations.push({ billId: a.id, billNo, amount: a.amount });
      }
      const { cnAllocations, cnTotal } = resolveCnAllocs(rawCnAllocs, cnSnaps, kind, accountId, p.data(), new Map());
      const allocatedTotal = round2(billAllocations.reduce((s, b) => s + b.amount, 0));
      const unallocatedAmount = round2(Math.max(0, amount - allocatedTotal));
      tx.set(pendingRef, {
        ...(kind === "party"
          ? { partyId: accountId, partyName: accountName, mrId: str(p.data()!.mrId), mrName: str(p.data()!.mrName) }
          : { supplierId: accountId, supplierName: accountName }),
        accountKind: kind,
        type,
        book,
        accountBookId: acc.id,
        amount,
        mode: common.mode,
        reference: common.chequeNo || common.narration.slice(0, 80),
        chequeNo: common.chequeNo,
        narration: common.narration,
        ...(billAllocations.length ? { billAllocations } : {}),
        ...(cnAllocations.length ? { cnAllocations, cnTotal } : {}),
        ...(kind === "supplier" && type === "payment" ? { allocatedAmount: allocatedTotal, unallocatedAmount, isAdvance: d.isAdvance === true || unallocatedAmount > 0 } : {}),
        date: Timestamp.fromDate(date),
        approval: "pending",
        source: "Pending approval",
        createdBy: me.uid,
        createdByName: me.name,
        createdAt: FieldValue.serverTimestamp(),
      });
    });
    await invalidateAdminDashboardCache();
    return { id: pendingRef.id, approval: "pending" };
  }

  const ref = db.collection("bookEntries").doc();
  let pureCnOnly = false;
  await db.runTransaction(async (tx) => {
    const billSnaps = rawAllocs.length ? await tx.getAll(...rawAllocs.map((a) => db.doc(`${billCol}/${a.id}`))) : [];
    const cnSnaps = (kind === "party" || kind === "supplier") && rawCnAllocs.length ? await tx.getAll(...rawCnAllocs.map((a) => db.doc(`${billCol}/${a.id}`))) : [];
    const entry: Record<string, any> = { ...entryBase(book, acc.id, type, amount, date), ...common, accountKind: kind, accountId, accountGroup: "" };
    const remSnap = kind === "party" && type === "receipt"
      ? await tx.get(db.collection("notifications").where("partyId", "==", accountId).where("type", "==", "payment_reminder").where("resolved", "==", false))
      : null;
    if (kind === "party" || kind === "supplier") {
      const pRef = db.doc(`${kind === "party" ? "parties" : "suppliers"}/${accountId}`);
      const p = await tx.get(pRef);
      if (!p.exists) throw new HttpsError("not-found", "Account not found.");
      accountName = str(p.data()!.name);
      const { cnAllocations, cnTotal } = resolveCnAllocs(rawCnAllocs, cnSnaps, kind, accountId, p.data(), new Map());
      const billAllocations: Array<{ billId: string; billNo: string; amount: number }> = [];
      for (const [idx, a] of rawAllocs.entries()) {
        const bs = billSnaps[idx];
        if (!bs?.exists) continue;
        const b = bs.data()!;
        if (!billBelongsToAccount(b, kind, accountId, p.data())) throw new HttpsError("invalid-argument", "Selected bill does not belong to this account.");
        const billNo = kind === "party" ? (str(b.billNo) || `#${num(b.orderNo)}`) : str(b.billNo);
        billAllocations.push({ billId: a.id, billNo, amount: a.amount });
        tx.update(bs.ref, { paidAmount: FieldValue.increment(a.amount) });
      }
      for (const ca of cnAllocations) {
        tx.update(db.doc(`${billCol}/${ca.cnId}`), { cnUsedAmount: FieldValue.increment(ca.amount) });
      }
      if (billAllocations.length) entry.billAllocations = billAllocations;
      if (cnAllocations.length) { entry.cnAllocations = cnAllocations; entry.cnTotal = cnTotal; }
      pureCnOnly = amount <= 0 && cnTotal > 0;

      // party: receipt reduces receivable by amount + cnTotal + vatavAmount; supplier: payment reduces payable by amount + cnTotal + vatavAmount
      const settledTotal = round2(amount + cnTotal + vatavAmount);
      const delta = kind === "party" ? (type === "receipt" ? -settledTotal : amount) : (type === "payment" ? -settledTotal : amount);
      tx.update(pRef, { outstanding: FieldValue.increment(delta), ...(kind === "party" && type === "receipt" ? { lastPaymentAt: Timestamp.fromDate(date) } : {}) });
      entry.accountGroup = kind === "party" ? "Sundry Debtors" : "Sundry Creditors";
      if (kind === "party" && type === "receipt") {
        const payRef = db.collection("payments").doc();
        tx.set(payRef, {
          partyId: accountId, partyName: accountName, amount,
          mode: pureCnOnly ? "CN Adjustment" : common.mode,
          reference: common.chequeNo || common.narration.slice(0, 80),
          ...(billAllocations.length ? { billAllocations } : {}),
          ...(cnAllocations.length ? { cnAllocations, cnTotal } : {}),
          ...(vatavAmount > 0 ? { vatavAmount } : {}),
          approval: "approved",
          date: Timestamp.fromDate(date), mrId: str(p.data()!.mrId), mrName: str(p.data()!.mrName),
          source: pureCnOnly ? "CN adjustment" : "Cash/Bank book",
          ...(pureCnOnly ? {} : { bookEntryId: ref.id }),
        });
        entry.paymentId = payRef.id;
        remSnap?.docs.forEach((nDoc) => {
          tx.update(nDoc.ref, { resolved: true, read: true, resolvedAt: FieldValue.serverTimestamp(), resolvedBy: me.name, resolvedPaymentId: payRef.id });
        });
      }
      if (kind === "supplier" && type === "payment") {
        const allocatedTotal = round2(billAllocations.reduce((s, b) => s + b.amount, 0));
        const unallocatedAmount = round2(Math.max(0, amount + cnTotal + vatavAmount - allocatedTotal));
        const spRef = db.collection("supplierPayments").doc();
        tx.set(spRef, {
          supplierId: accountId, supplierName: accountName, amount,
          allocatedAmount: allocatedTotal, unallocatedAmount, isAdvance: d.isAdvance === true || (amount > 0 && unallocatedAmount > 0),
          mode: pureCnOnly ? "CN Adjustment" : common.mode,
          reference: common.chequeNo || common.narration.slice(0, 80), chequeNo: common.chequeNo, narration: common.narration,
          ...(billAllocations.length ? { billAllocations } : {}),
          ...(cnAllocations.length ? { cnAllocations, cnTotal } : {}),
          ...(vatavAmount > 0 ? { vatavAmount } : {}),
          approval: "approved", book, accountBookId: acc.id,
          date: Timestamp.fromDate(date),
          source: pureCnOnly ? "CN adjustment" : "Cash/Bank book",
          ...(pureCnOnly ? {} : { bookEntryId: ref.id }),
          createdBy: me.uid, createdByName: me.name, createdAt: FieldValue.serverTimestamp(),
        });
        entry.supplierPaymentId = spRef.id;
      }
    }
    if (kind === "expense") {
      const c = await tx.get(db.doc(`expenseCategories/${accountId}`));
      if (!c.exists) throw new HttpsError("not-found", "Expense category not found.");
      accountName = str(c.data()!.name);
      entry.accountAltName = str(c.data()!.altName);
      entry.accountGroup = "Office Expense";
      entry.paidTo = str(d.paidTo).slice(0, 120);
      const eRef = db.collection("expenses").doc();
      tx.set(eRef, {
        type: type === "receipt" ? "in" : "out", amount, categoryId: accountId, categoryName: accountName, date: Timestamp.fromDate(date), monthKey: entry.monthKey,
        mode: common.mode, paidTo: entry.paidTo, note: common.narration, bookEntryId: ref.id, createdBy: me.uid, createdByName: me.name, createdAt: FieldValue.serverTimestamp(),
      });
      entry.expenseId = eRef.id;
    }
    if (str(d.paidTo) && entry.paidTo === undefined) entry.paidTo = str(d.paidTo).slice(0, 120);
    if (kind === "ledger" && accountId) {
      const l = await tx.get(db.doc(`ledgers/${accountId}`));
      if (l.exists) { accountName = str(l.data()!.name); entry.accountGroup = str(l.data()!.group); }
    }
    if (!accountName) throw new HttpsError("invalid-argument", "Select or enter the account.");
    if (!pureCnOnly) tx.set(ref, { ...entry, accountName });
    writeAuditLog(tx, {
      vouchType: book === "cash" ? "CB" : "BK",
      bookCode: pureCnOnly ? "CN" : (str(acc.name) || (book === "cash" ? "CASH" : "BANK")),
      invoiceNo: common.voucherNo || ref.id.slice(-6).toUpperCase(),
      docId: pureCnOnly ? (entry.paymentId || entry.supplierPaymentId || ref.id) : ref.id,
      entryType: "Add",
      partyName: accountName,
      amount: pureCnOnly ? num(entry.cnTotal) : amount,
      note: pureCnOnly ? `CN adjustment (${kind})` : `${type} (${kind})`,
      invDate: date,
      userId: me.uid,
      userName: me.name,
    });
  });
  await invalidateAdminDashboardCache();
  return { id: ref.id };
});

/** Admin: edit an existing manual / app book entry, adjusting balances, bills and linked expense / receipt atomically. */
export const updateBookEntry = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const d = (req.data ?? {}) as Record<string, any>;
  const id = str(d.id);
  if (!id) throw new HttpsError("invalid-argument", "Entry ID required.");
  const book: Book = d.book === "bank" ? "bank" : "cash";
  const type = d.type === "payment" ? "payment" : "receipt";
  const amount = round2(num(d.amount));
  const date = new Date(num(d.date, Date.now()));
  const rawCnPre = !d.contra && (d.accountKind === "party" || d.accountKind === "supplier") ? parseBillAllocs(d.cnAllocations) : [];
  if (!(amount > 0) && rawCnPre.length === 0) throw new HttpsError("invalid-argument", "Amount must be positive (or select a CN to adjust).");
  await assertDateWritable(date);
  const preBookSnap = await db.doc(`bookEntries/${id}`).get();
  if (preBookSnap.exists) {
    const prevDate = (preBookSnap.data()?.date as Timestamp | undefined)?.toDate?.();
    if (prevDate) await assertDateWritable(prevDate);
  }
  const acc = await bookAccount(book, str(d.accountBookId));
  const mode = str(d.mode) || (book === "cash" ? "Cash" : "Bank");
  const chequeNo = str(d.chequeNo).slice(0, 60);
  const narration = str(d.narration).slice(0, 300);
  const vatavAmount = Math.max(0, round2(num(d.vatavAmount)));

  await db.runTransaction(async (tx) => {
    const ref = db.doc(`bookEntries/${id}`);
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError("not-found", "Entry not found.");
    const old = s.data()!;

    if (old.contraId && d.contra) {
      const other: Book = book === "cash" ? "bank" : "cash";
      const oAcc = await bookAccount(other, str(d.otherBookId));
      const cRef = db.doc(`bookEntries/${old.contraId}`);
      const cSnap = await tx.get(cRef);
      tx.update(ref, {
        ...entryBase(book, acc.id, type, amount, date),
        accountKind: other, accountId: oAcc.id, accountName: oAcc.name, accountGroup: "Contra",
        mode, chequeNo, narration, updatedAt: FieldValue.serverTimestamp(), updatedBy: me.name,
      });
      if (cSnap.exists) {
        tx.update(cRef, {
          ...entryBase(other, oAcc.id, type === "receipt" ? "payment" : "receipt", amount, date),
          accountKind: book, accountId: acc.id, accountName: acc.name, accountGroup: "Contra",
          mode, chequeNo, narration, updatedAt: FieldValue.serverTimestamp(), updatedBy: me.name,
        });
      }
      return;
    }

    const kind = ["party", "supplier", "expense", "doctor", "ledger"].includes(d.accountKind) ? d.accountKind : "ledger";
    const accountId = str(d.accountId);
    let accountName = str(d.accountName);
    const oldAllocs = Array.isArray(old.billAllocations) ? (old.billAllocations as Array<Record<string, any>>) : [];
    const oldBillCol = old.accountKind === "party" ? "orders" : "purchases";
    const newAllocsIn = kind === "party" || kind === "supplier" ? parseBillAllocs(d.billAllocations) : [];
    const newBillCol = kind === "party" ? "orders" : "purchases";
    const oldCnAllocs = Array.isArray(old.cnAllocations) ? (old.cnAllocations as Array<Record<string, any>>) : [];
    const newCnAllocsIn = kind === "party" || kind === "supplier" ? parseBillAllocs(d.cnAllocations) : [];

    // Read all referenced docs before writing.
    const oldPartyRef = (old.accountKind === "party" || old.accountKind === "supplier") && old.accountId
      ? db.doc(`${old.accountKind === "party" ? "parties" : "suppliers"}/${old.accountId}`) : null;
    const newPartyRef = (kind === "party" || kind === "supplier") && accountId
      ? db.doc(`${kind === "party" ? "parties" : "suppliers"}/${accountId}`) : null;
    const catRef = kind === "expense" && accountId ? db.doc(`expenseCategories/${accountId}`) : null;
    const ledRef = kind === "ledger" && accountId ? db.doc(`ledgers/${accountId}`) : null;
    const drRef = kind === "doctor" && accountId ? db.doc(`doctors/${accountId}`) : null;
    const oldDrSettleRef = old.doctorSettlementId ? db.doc(`doctorSettlements/${str(old.doctorSettlementId)}`) : null;

    const oldBillRefs = (old.accountKind === "party" || old.accountKind === "supplier")
      ? oldAllocs.map((a) => db.doc(`${oldBillCol}/${str(a.billId)}`)) : [];
    const newBillRefs = newAllocsIn.map((a) => db.doc(`${newBillCol}/${a.id}`));
    const oldCnRefs = (old.accountKind === "party" || old.accountKind === "supplier")
      ? oldCnAllocs.map((a) => db.doc(`${oldBillCol}/${str(a.cnId ?? a.billId)}`)) : [];
    const newCnRefs = newCnAllocsIn.map((a) => db.doc(`${newBillCol}/${a.id}`));

    const oldSnap = oldPartyRef ? await tx.get(oldPartyRef) : null;
    const samePartyRef = oldPartyRef && newPartyRef && oldPartyRef.path === newPartyRef.path;
    const newSnap = newPartyRef ? (samePartyRef ? oldSnap : await tx.get(newPartyRef)) : null;
    const catSnap = catRef ? await tx.get(catRef) : null;
    const ledSnap = ledRef ? await tx.get(ledRef) : null;
    const drSnap = drRef ? await tx.get(drRef) : null;
    const oldDrSettleSnap = oldDrSettleRef ? await tx.get(oldDrSettleRef) : null;
    const oldBillSnaps = oldBillRefs.length ? await tx.getAll(...oldBillRefs) : [];
    const newBillSnaps = newBillRefs.length ? await tx.getAll(...newBillRefs) : [];
    const oldCnSnaps = oldCnRefs.length ? await tx.getAll(...oldCnRefs) : [];
    const newCnSnaps = newCnRefs.length ? await tx.getAll(...newCnRefs) : [];

    // Resolve new account name / group
    let accountGroup = "";
    let accountAltName = "";
    if (kind === "party" || kind === "supplier") {
      if (!newSnap?.exists) throw new HttpsError("not-found", "Account not found.");
      accountName = str(newSnap.data()!.name);
      accountGroup = kind === "party" ? "Sundry Debtors" : "Sundry Creditors";
    } else if (kind === "expense") {
      if (!catSnap?.exists) throw new HttpsError("not-found", "Expense category not found.");
      accountName = str(catSnap.data()!.name);
      accountAltName = str(catSnap.data()!.altName);
      accountGroup = "Office Expense";
    } else if (kind === "doctor") {
      accountName = accountName || str(old.accountName) || "Dr. Reward Advance";
      accountGroup = str(old.accountGroup) || "Doctor Reward";
    } else if (kind === "ledger" && ledSnap?.exists) {
      accountName = str(ledSnap.data()!.name);
      accountGroup = str(ledSnap.data()!.group);
    }
    if (!accountName) throw new HttpsError("invalid-argument", "Select or enter the account.");

    const prevCnByDoc = new Map<string, number>();
    const cnDeltas = new Map<string, { ref: FirebaseFirestore.DocumentReference; delta: number }>();
    oldCnAllocs.forEach((a, i) => {
      const cs = oldCnSnaps[i];
      if (!cs?.exists) return;
      const amt = num(a.amount);
      prevCnByDoc.set(cs.id, (prevCnByDoc.get(cs.id) ?? 0) + amt);
      const cur = cnDeltas.get(cs.ref.path) ?? { ref: cs.ref, delta: 0 };
      cur.delta -= amt;
      cnDeltas.set(cs.ref.path, cur);
    });
    const { cnAllocations: newCnAllocs, cnTotal: newCnTotal } = (kind === "party" || kind === "supplier")
      ? resolveCnAllocs(newCnAllocsIn, newCnSnaps, kind, accountId, newSnap?.data(), prevCnByDoc)
      : { cnAllocations: [], cnTotal: 0 };
    newCnAllocs.forEach((ca, i) => {
      const cs = newCnSnaps[i];
      if (!cs?.exists) return;
      const cur = cnDeltas.get(cs.ref.path) ?? { ref: cs.ref, delta: 0 };
      cur.delta += ca.amount;
      cnDeltas.set(cs.ref.path, cur);
    });

    // Combine outstanding balance deltas cleanly per document path
    const oldAmt = num(old.amount);
    const oldCnSum = round2(oldCnAllocs.reduce((s, a) => s + num(a.amount), 0));
    const oldVatav = Math.max(0, round2(num(old.vatavAmount)));
    const oldDelta = old.accountKind === "party" ? (old.type === "receipt" ? oldAmt + oldCnSum + oldVatav : -oldAmt)
      : old.accountKind === "supplier" ? (old.type === "payment" ? oldAmt + oldCnSum + oldVatav : -oldAmt) : 0;
    const newDelta = kind === "party" ? (type === "receipt" ? -(amount + newCnTotal + vatavAmount) : amount)
      : kind === "supplier" ? (type === "payment" ? -(amount + newCnTotal + vatavAmount) : amount) : 0;

    if (oldPartyRef && oldSnap?.exists && (!samePartyRef) && oldDelta !== 0) {
      tx.update(oldPartyRef, { outstanding: FieldValue.increment(oldDelta) });
    }
    if (newPartyRef && newSnap?.exists) {
      const netDelta = (samePartyRef ? oldDelta : 0) + newDelta;
      const patch: Record<string, unknown> = {};
      if (netDelta !== 0) patch.outstanding = FieldValue.increment(netDelta);
      if (kind === "party" && type === "receipt") patch.lastPaymentAt = Timestamp.fromDate(date);
      if (Object.keys(patch).length) tx.update(newPartyRef, patch);
    }
    for (const { ref: cRef, delta: cDelta } of cnDeltas.values()) {
      if (Math.abs(cDelta) > 0.001) tx.update(cRef, { cnUsedAmount: FieldValue.increment(round2(cDelta)) });
    }

    // Combine paidAmount deltas cleanly per bill doc path
    const billDeltas = new Map<string, { ref: FirebaseFirestore.DocumentReference; delta: number }>();
    oldAllocs.forEach((a, i) => {
      const bs = oldBillSnaps[i];
      if (!bs?.exists) return;
      const cur = billDeltas.get(bs.ref.path) ?? { ref: bs.ref, delta: 0 };
      cur.delta -= num(a.amount);
      billDeltas.set(bs.ref.path, cur);
    });
    const newBillAllocs: Array<{ billId: string; billNo: string; amount: number }> = [];
    newAllocsIn.forEach((a, i) => {
      const bs = newBillSnaps[i];
      if (!bs?.exists) return;
      const b = bs.data()!;
      if (!billBelongsToAccount(b, kind, accountId, newSnap?.data())) throw new HttpsError("invalid-argument", "Selected bill does not belong to this account.");
      const billNo = kind === "party" ? (str(b.billNo) || `#${num(b.orderNo)}`) : str(b.billNo);
      newBillAllocs.push({ billId: a.id, billNo, amount: a.amount });
      const cur = billDeltas.get(bs.ref.path) ?? { ref: bs.ref, delta: 0 };
      cur.delta += a.amount;
      billDeltas.set(bs.ref.path, cur);
    });
    for (const { ref: bRef, delta } of billDeltas.values()) {
      if (Math.abs(delta) > 0.001) tx.update(bRef, { paidAmount: FieldValue.increment(round2(delta)) });
    }

    const base = entryBase(book, acc.id, type, amount, date);
    let paymentId = str(old.paymentId);
    let supplierPaymentId = str(old.supplierPaymentId);
    let expenseId = str(old.expenseId);
    const paidToVal = str(d.paidTo).slice(0, 120)
      || (kind === "doctor" ? (str(old.paidTo) || (drSnap?.exists ? `Dr. ${str(drSnap.data()!.name)}` : "")) : "");

    if (kind === "doctor" && oldDrSettleSnap?.exists) {
      tx.update(oldDrSettleSnap.ref, {
        amount,
        date: Timestamp.fromDate(date),
        dateKey: base.dateKey,
        monthKey: base.monthKey,
        fyCode: base.fyCode,
        mode,
        reference: chequeNo,
        note: narration,
        book,
        accountBookId: str(acc.id),
        accountBookName: str(acc.name),
      });
    }

    if (kind === "party" && type === "receipt") {
      const pRef = paymentId ? db.doc(`payments/${paymentId}`) : db.collection("payments").doc();
      paymentId = pRef.id;
      tx.set(pRef, {
        partyId: accountId, partyName: accountName, amount, mode, reference: chequeNo || narration.slice(0, 80),
        billAllocations: newBillAllocs,
        cnAllocations: newCnAllocs.length ? newCnAllocs : FieldValue.delete(),
        cnTotal: newCnTotal || FieldValue.delete(),
        vatavAmount: vatavAmount || FieldValue.delete(), approval: "approved",
        date: Timestamp.fromDate(date), mrId: str(newSnap!.data()!.mrId), mrName: str(newSnap!.data()!.mrName), source: "Cash/Bank book", bookEntryId: id,
      }, { merge: true });
    } else if (paymentId) {
      tx.delete(db.doc(`payments/${paymentId}`));
      paymentId = "";
    }

    if (kind === "supplier" && type === "payment") {
      const spRef = supplierPaymentId ? db.doc(`supplierPayments/${supplierPaymentId}`) : db.collection("supplierPayments").doc();
      supplierPaymentId = spRef.id;
      const allocTot = round2(newBillAllocs.reduce((s, b) => s + b.amount, 0));
      const unalloc = round2(Math.max(0, amount + newCnTotal + vatavAmount - allocTot));
      tx.set(spRef, {
        supplierId: accountId, supplierName: accountName, amount,
        allocatedAmount: allocTot, unallocatedAmount: unalloc, isAdvance: d.isAdvance === true || unalloc > 0,
        mode, reference: chequeNo || narration.slice(0, 80), chequeNo, narration,
        billAllocations: newBillAllocs,
        cnAllocations: newCnAllocs.length ? newCnAllocs : FieldValue.delete(),
        cnTotal: newCnTotal || FieldValue.delete(),
        vatavAmount: vatavAmount || FieldValue.delete(), approval: "approved", book, accountBookId: acc.id,
        date: Timestamp.fromDate(date), source: "Cash/Bank book", bookEntryId: id,
        updatedAt: FieldValue.serverTimestamp(), updatedBy: me.name,
      }, { merge: true });
    } else if (supplierPaymentId) {
      tx.delete(db.doc(`supplierPayments/${supplierPaymentId}`));
      supplierPaymentId = "";
    }

    if (kind === "expense") {
      const eRef = expenseId ? db.doc(`expenses/${expenseId}`) : db.collection("expenses").doc();
      expenseId = eRef.id;
      tx.set(eRef, {
        type: type === "receipt" ? "in" : "out", amount, categoryId: accountId, categoryName: accountName, date: Timestamp.fromDate(date), monthKey: base.monthKey,
        mode, paidTo: paidToVal, note: narration, bookEntryId: id, updatedAt: FieldValue.serverTimestamp(), updatedBy: me.name,
      }, { merge: true });
    } else if (expenseId) {
      tx.delete(db.doc(`expenses/${expenseId}`));
      expenseId = "";
    }

    tx.update(ref, {
      ...base,
      accountKind: kind, accountId, accountName, accountAltName: accountAltName || FieldValue.delete(), accountGroup,
      mode, chequeNo, narration, paidTo: paidToVal,
      vatavAmount: vatavAmount || FieldValue.delete(),
      billAllocations: newBillAllocs,
      cnAllocations: newCnAllocs.length ? newCnAllocs : FieldValue.delete(),
      cnTotal: newCnTotal || FieldValue.delete(),
      paymentId: paymentId || FieldValue.delete(),
      supplierPaymentId: supplierPaymentId || FieldValue.delete(),
      expenseId: expenseId || FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(), updatedBy: me.name,
    });
    writeAuditLog(tx, {
      vouchType: book === "cash" ? "CB" : "BK",
      bookCode: str(acc.name) || (book === "cash" ? "CASH" : "BANK"),
      invoiceNo: str(old.voucherNo) || id.slice(-6).toUpperCase(),
      docId: id,
      entryType: "Edit",
      partyName: accountName,
      amount,
      prevAmount: oldAmt,
      note: `Book entry edited (${type})`,
      invDate: date,
      userId: me.uid,
      userName: me.name,
    });
  });
  await invalidateAdminDashboardCache();
  return { ok: true };
});

/** Admin: update any receipt (`payments/{id}`) and adjust party outstanding, bill allocations and linked bookEntry. */
export const updateReceipt = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const d = (req.data ?? {}) as Record<string, unknown>;
  const id = str(d.id);
  const amount = round2(num(d.amount));
  const vatavAmount = Math.max(0, round2(num(d.vatavAmount)));
  const mode = str(d.mode) || "Cash";
  const reference = str(d.reference).slice(0, 100);
  const date = new Date(num(d.date, Date.now()));
  if (!id) throw new HttpsError("invalid-argument", "Receipt ID required.");
  const hasCnIn = d.cnAllocations !== undefined ? parseBillAllocs(d.cnAllocations).length > 0 : false;
  if (!(amount > 0) && !hasCnIn && amount !== 0) throw new HttpsError("invalid-argument", "Amount must be non-negative.");
  await assertDateWritable(date);

  const pRef = db.doc(`payments/${id}`);
  const preRcp = await pRef.get();
  if (!preRcp.exists) throw new HttpsError("not-found", "Receipt not found.");
  const preRcpDate = (preRcp.data()?.date as Timestamp | undefined)?.toDate?.() ?? new Date();
  await assertDateWritable(preRcpDate);

  await db.runTransaction(async (tx) => {
    const pSnap = await tx.get(pRef);
    if (!pSnap.exists) throw new HttpsError("not-found", "Receipt not found.");
    const old = pSnap.data()!;
    const partyId = str(old.partyId);
    const partyRef = db.doc(`parties/${partyId}`);
    const partySnap = await tx.get(partyRef);
    const approval = str(old.approval) || "approved";
    const wasApproved = approval !== "pending" && approval !== "rejected";
    const oldAllocs = Array.isArray(old.billAllocations) ? (old.billAllocations as Array<Record<string, any>>) : [];
    const newAllocsIn = d.billAllocations !== undefined ? parseBillAllocs(d.billAllocations) : oldAllocs.map((a) => ({ id: str(a.billId), amount: round2(num(a.amount)) }));
    const oldCnAllocs = Array.isArray(old.cnAllocations) ? (old.cnAllocations as Array<Record<string, any>>) : [];
    const newCnAllocsIn = d.cnAllocations !== undefined ? parseBillAllocs(d.cnAllocations) : oldCnAllocs.map((a) => ({ id: str(a.cnId ?? a.billId), amount: round2(num(a.amount)) }));
    if (!(amount > 0) && newCnAllocsIn.length === 0) throw new HttpsError("invalid-argument", "Amount must be positive.");

    const oldBillSnaps = oldAllocs.length ? await tx.getAll(...oldAllocs.map((a) => db.doc(`orders/${str(a.billId)}`))) : [];
    const newBillSnaps = newAllocsIn.length ? await tx.getAll(...newAllocsIn.map((a) => db.doc(`orders/${a.id}`))) : [];
    const oldCnSnaps = oldCnAllocs.length ? await tx.getAll(...oldCnAllocs.map((a) => db.doc(`orders/${str(a.cnId ?? a.billId)}`))) : [];
    const newCnSnaps = newCnAllocsIn.length ? await tx.getAll(...newCnAllocsIn.map((a) => db.doc(`orders/${a.id}`))) : [];
    const bookId = str(old.bookEntryId);
    const bookSnap = bookId ? await tx.get(db.doc(`bookEntries/${bookId}`)) : null;

    const prevCnByDoc = new Map<string, number>();
    const cnDeltas = new Map<string, { ref: FirebaseFirestore.DocumentReference; delta: number }>();
    if (wasApproved) {
      oldCnAllocs.forEach((a, i) => {
        const cs = oldCnSnaps[i];
        if (!cs?.exists) return;
        const amt = num(a.amount);
        prevCnByDoc.set(cs.id, (prevCnByDoc.get(cs.id) ?? 0) + amt);
        const cur = cnDeltas.get(cs.ref.path) ?? { ref: cs.ref, delta: 0 };
        cur.delta -= amt;
        cnDeltas.set(cs.ref.path, cur);
      });
    }
    const { cnAllocations: cnAllocs, cnTotal: newCnTotal } = resolveCnAllocs(
      newCnAllocsIn, newCnSnaps, "party", partyId, partySnap.data() ?? { name: old.partyName }, prevCnByDoc,
    );
    if (wasApproved) {
      cnAllocs.forEach((ca, i) => {
        const cs = newCnSnaps[i];
        if (!cs?.exists) return;
        const cur = cnDeltas.get(cs.ref.path) ?? { ref: cs.ref, delta: 0 };
        cur.delta += ca.amount;
        cnDeltas.set(cs.ref.path, cur);
      });
    }

    const billAllocs: Array<{ billId: string; billNo: string; amount: number }> = [];
    const billDeltas = new Map<string, { ref: FirebaseFirestore.DocumentReference; delta: number }>();
    if (wasApproved) {
      oldAllocs.forEach((a, i) => {
        const bs = oldBillSnaps[i];
        if (!bs?.exists) return;
        const cur = billDeltas.get(bs.ref.path) ?? { ref: bs.ref, delta: 0 };
        cur.delta -= num(a.amount);
        billDeltas.set(bs.ref.path, cur);
      });
    }
    newAllocsIn.forEach((a, i) => {
      const bs = newBillSnaps[i];
      if (!bs?.exists) return;
      const b = bs.data()!;
      if (!billBelongsToAccount(b, "party", partyId, partySnap.data() ?? { name: old.partyName })) throw new HttpsError("invalid-argument", "Selected bill does not belong to party.");
      const billNo = str(b.billNo) || `#${num(b.orderNo)}`;
      billAllocs.push({ billId: a.id, billNo, amount: a.amount });
      if (wasApproved) {
        const cur = billDeltas.get(bs.ref.path) ?? { ref: bs.ref, delta: 0 };
        cur.delta += a.amount;
        billDeltas.set(bs.ref.path, cur);
      }
    });
    for (const { ref: bRef, delta } of billDeltas.values()) {
      if (Math.abs(delta) > 0.001) tx.update(bRef, { paidAmount: FieldValue.increment(round2(delta)) });
    }
    for (const { ref: cRef, delta } of cnDeltas.values()) {
      if (Math.abs(delta) > 0.001) tx.update(cRef, { cnUsedAmount: FieldValue.increment(round2(delta)) });
    }
    const oldCnSum = round2(oldCnAllocs.reduce((s, a) => s + num(a.amount), 0));
    const oldVatav = Math.max(0, round2(num(old.vatavAmount)));
    if (wasApproved && partySnap.exists) {
      const diff = round2((num(old.amount) + oldCnSum + oldVatav) - (amount + newCnTotal + vatavAmount));
      if (diff !== 0) tx.update(partyRef, { outstanding: FieldValue.increment(diff) });
    }
    if (bookSnap?.exists && amount > 0) {
      const book = bookOfMode(mode);
      tx.update(bookSnap.ref, {
        ...entryBase(book, str(bookSnap.data()!.accountBookId), "receipt", amount, date),
        mode, chequeNo: reference, billAllocations: billAllocs,
        cnAllocations: cnAllocs.length ? cnAllocs : FieldValue.delete(),
        cnTotal: newCnTotal || FieldValue.delete(),
        vatavAmount: vatavAmount || FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(), updatedBy: me.name,
      });
    } else if (bookSnap?.exists && amount <= 0) {
      tx.delete(bookSnap.ref);
    }
    tx.update(pRef, {
      amount, mode: amount <= 0 && newCnTotal > 0 ? "CN Adjustment" : mode, reference, date: Timestamp.fromDate(date),
      billAllocations: billAllocs,
      cnAllocations: cnAllocs.length ? cnAllocs : FieldValue.delete(),
      cnTotal: newCnTotal || FieldValue.delete(),
      vatavAmount: vatavAmount || FieldValue.delete(),
      ...(amount <= 0 && bookSnap?.exists ? { bookEntryId: FieldValue.delete() } : {}),
      updatedAt: FieldValue.serverTimestamp(), updatedBy: me.name,
    });
    writeAuditLog(tx, {
      vouchType: "RCP",
      bookCode: str(old.book) === "bank" ? "BANK" : "CASH",
      invoiceNo: id.slice(-6).toUpperCase(),
      docId: id,
      entryType: "Edit",
      partyName: str(old.partyName),
      amount,
      prevAmount: num(old.amount),
      note: `Receipt edited (${mode})`,
      invDate: date,
      userId: me.uid,
      userName: me.name,
    });
  });
  await invalidateAdminDashboardCache();
  return { ok: true };
});

/** Admin: delete any receipt (`payments/{id}`), reversing party balance, bill allocations and linked bookEntry. */
export const deleteReceipt = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const id = str(req.data?.id);
  if (!id) throw new HttpsError("invalid-argument", "Receipt ID required.");

  const pRef = db.doc(`payments/${id}`);
  const preRcp = await pRef.get();
  if (!preRcp.exists) throw new HttpsError("not-found", "Receipt not found.");
  const preRcpDate = (preRcp.data()?.date as Timestamp | undefined)?.toDate?.() ?? new Date();
  await assertDateWritable(preRcpDate);

  await db.runTransaction(async (tx) => {
    const pSnap = await tx.get(pRef);
    if (!pSnap.exists) throw new HttpsError("not-found", "Receipt not found.");
    const old = pSnap.data()!;
    const partyId = str(old.partyId);
    const approval = str(old.approval) || "approved";
    const wasApproved = approval !== "pending" && approval !== "rejected";
    const oldAllocs = Array.isArray(old.billAllocations) ? (old.billAllocations as Array<Record<string, any>>) : [];
    const oldCnAllocs = Array.isArray(old.cnAllocations) ? (old.cnAllocations as Array<Record<string, any>>) : [];
    const partySnap = partyId ? await tx.get(db.doc(`parties/${partyId}`)) : null;
    const oldBillSnaps = wasApproved && oldAllocs.length ? await tx.getAll(...oldAllocs.map((a) => db.doc(`orders/${str(a.billId)}`))) : [];
    const oldCnSnaps = wasApproved && oldCnAllocs.length ? await tx.getAll(...oldCnAllocs.map((a) => db.doc(`orders/${str(a.cnId ?? a.billId)}`))) : [];
    const bookId = str(old.bookEntryId);
    const bookSnap = bookId ? await tx.get(db.doc(`bookEntries/${bookId}`)) : null;

    if (wasApproved) {
      const oldCnSum = round2(oldCnAllocs.reduce((s, a) => s + num(a.amount), 0));
      const oldVatav = Math.max(0, round2(num(old.vatavAmount)));
      if (partySnap?.exists) tx.update(partySnap.ref, { outstanding: FieldValue.increment(round2(num(old.amount) + oldCnSum + oldVatav)) });
      oldAllocs.forEach((a, i) => {
        const bs = oldBillSnaps[i];
        const amt = num(a.amount);
        if (bs?.exists && amt > 0) tx.update(bs.ref, { paidAmount: FieldValue.increment(-amt) });
      });
      oldCnAllocs.forEach((a, i) => {
        const cs = oldCnSnaps[i];
        const amt = num(a.amount);
        if (cs?.exists && amt > 0) tx.update(cs.ref, { cnUsedAmount: FieldValue.increment(-amt) });
      });
    }
    if (bookSnap?.exists) tx.delete(bookSnap.ref);
    writeAuditLog(tx, {
      vouchType: "RCP",
      bookCode: str(old.book) === "bank" ? "BANK" : "CASH",
      invoiceNo: id.slice(-6).toUpperCase(),
      docId: id,
      entryType: "Delete",
      partyName: str(old.partyName),
      amount: 0,
      prevAmount: num(old.amount),
      note: "Receipt deleted",
      invDate: old.date as Timestamp | undefined,
      userId: me.uid,
      userName: me.name,
    });
    tx.delete(pRef);
  });
  await invalidateAdminDashboardCache();
  return { ok: true };
});

/** Admin: approve (deposit to Cash/Bank book, clear bills & reduce outstanding) or reject a pending payment entry. */
export const decidePaymentApproval = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const id = str(req.data?.id);
  const colName = req.data?.col === "supplierPayments" ? "supplierPayments" : "payments";
  const approve = req.data?.approve === true;
  const note = str(req.data?.note).slice(0, 200);
  if (!id) throw new HttpsError("invalid-argument", "Payment ID required.");

  const pDocRef = db.doc(`${colName}/${id}`);
  const preSnap = await pDocRef.get();
  if (!preSnap.exists) throw new HttpsError("not-found", "Payment entry not found.");
  const preData = preSnap.data()!;
  const prePayDate = (preData.date as Timestamp | undefined)?.toDate?.() ?? (preData.createdAt as Timestamp | undefined)?.toDate?.() ?? new Date();
  const customDateMs = num(req.data?.date);
  const effectiveDate = customDateMs > 0 ? new Date(customDateMs) : prePayDate;
  const effectiveFyCode = await assertDateWritable(effectiveDate);
  const book: Book = req.data?.book === "bank" ? "bank" : req.data?.book === "cash" ? "cash" : (preData.book === "bank" ? "bank" : bookOfMode(str(preData.mode)));
  const acc = approve ? await bookAccount(book, str(req.data?.accountBookId ?? preData.accountBookId)) : null;

  await db.runTransaction(async (tx) => {
    const pSnap = await tx.get(pDocRef);
    if (!pSnap.exists) throw new HttpsError("not-found", "Payment entry not found.");
    const d = pSnap.data()!;
    if (d.approval && d.approval !== "pending") {
      throw new HttpsError("failed-precondition", `Payment is already ${d.approval}.`);
    }

    if (!approve) {
      const colReqIdRej = str(d.collectionRequestId);
      const colReqSnapRej = colReqIdRej ? await tx.get(db.doc(`paymentCollectionRequests/${colReqIdRej}`)) : null;
      tx.update(pDocRef, {
        approval: "rejected",
        decisionNote: note,
        decidedBy: me.name,
        decidedAt: FieldValue.serverTimestamp(),
      });
      if (colReqSnapRej?.exists) {
        tx.update(colReqSnapRej.ref, {
          status: "rejected",
          decisionNote: note,
          decidedBy: me.name,
          decidedAt: FieldValue.serverTimestamp(),
        });
      }
      return;
    }

    const kind = colName === "supplierPayments" ? "supplier" : "party";
    const accountId = kind === "party" ? str(d.partyId) : str(d.supplierId);
    const amount = round2(num(d.amount));
    const type = d.type === "payment" || d.type === "receipt" ? d.type : (kind === "party" ? "receipt" : "payment");
    const date = customDateMs > 0 ? new Date(customDateMs) : ((d.date as FirebaseFirestore.Timestamp)?.toDate?.() ?? (d.createdAt as FirebaseFirestore.Timestamp)?.toDate?.() ?? new Date());
    const accRef = db.doc(`${kind === "party" ? "parties" : "suppliers"}/${accountId}`);
    const billCol = kind === "party" ? "orders" : "purchases";
    const rawAllocs = req.data?.billAllocations !== undefined
      ? parseBillAllocs(req.data.billAllocations)
      : parseBillAllocs(d.billAllocations);
    const rawCnAllocs = req.data?.cnAllocations !== undefined
      ? parseBillAllocs(req.data.cnAllocations)
      : parseBillAllocs(d.cnAllocations);

    const accSnap = await tx.get(accRef);
    if (!accSnap.exists) throw new HttpsError("not-found", "Account not found.");
    const billSnaps = rawAllocs.length ? await tx.getAll(...rawAllocs.map((a) => db.doc(`${billCol}/${a.id}`))) : [];
    const cnSnaps = rawCnAllocs.length ? await tx.getAll(...rawCnAllocs.map((a) => db.doc(`${billCol}/${a.id}`))) : [];
    const remSnap = kind === "party" && type === "receipt" && accountId
      ? await tx.get(db.collection("notifications").where("partyId", "==", accountId).where("type", "==", "payment_reminder").where("resolved", "==", false))
      : null;
    const colReqId = str(d.collectionRequestId);
    const colReqSnap = colReqId ? await tx.get(db.doc(`paymentCollectionRequests/${colReqId}`)) : null;

    const { cnAllocations, cnTotal } = resolveCnAllocs(rawCnAllocs, cnSnaps, kind, accountId, accSnap.data(), new Map());
    const billAllocations: Array<{ billId: string; billNo: string; amount: number }> = [];
    for (const [idx, a] of rawAllocs.entries()) {
      const bs = billSnaps[idx];
      if (!bs?.exists) continue;
      const b = bs.data()!;
      if (!billBelongsToAccount(b, kind, accountId, accSnap.data())) throw new HttpsError("invalid-argument", "Selected bill does not belong to this account.");
      const billNo = kind === "party" ? (str(b.billNo) || `#${num(b.orderNo)}`) : str(b.billNo);
      billAllocations.push({ billId: a.id, billNo, amount: a.amount });
      tx.update(bs.ref, { paidAmount: FieldValue.increment(a.amount) });
    }
    for (const ca of cnAllocations) {
      tx.update(db.doc(`${billCol}/${ca.cnId}`), { cnUsedAmount: FieldValue.increment(ca.amount) });
    }

    const entryRef = db.collection("bookEntries").doc(colName === "payments" ? `pay-${id}` : `spay-${id}`);
    const accountName = str(accSnap.data()!.name);
    const vatavAmount = Math.max(0, round2(num(req.data?.vatavAmount ?? d.vatavAmount)));
    const settledTot = round2(amount + cnTotal + vatavAmount);
    const delta = kind === "party" ? (type === "receipt" ? -settledTot : amount) : (type === "payment" ? -settledTot : amount);
    tx.update(accRef, { outstanding: FieldValue.increment(delta), ...(kind === "party" && type === "receipt" ? { lastPaymentAt: Timestamp.fromDate(date) } : {}) });

    tx.set(entryRef, {
      ...entryBase(book, acc!.id, type, amount, date),
      accountKind: kind,
      accountId,
      accountName,
      accountGroup: kind === "party" ? "Sundry Debtors" : "Sundry Creditors",
      narration: str(d.narration) || `Approved by ${me.name}`,
      chequeNo: str(d.chequeNo || d.reference),
      mode: str(d.mode) || (book === "cash" ? "Cash" : "Bank"),
      voucherNo: "",
      source: kind === "party" ? "Party receipt" : "Purchase payment",
      ...(billAllocations.length ? { billAllocations } : {}),
      ...(cnAllocations.length ? { cnAllocations, cnTotal } : {}),
      ...(vatavAmount > 0 ? { vatavAmount } : {}),
      ...(kind === "party" ? { paymentId: id } : { supplierPaymentId: id }),
      createdBy: me.uid,
      createdByName: str(d.mrName || d.createdByName || me.name),
      createdAt: FieldValue.serverTimestamp(),
    });

    tx.set(pDocRef, {}, { merge: true }); // keep lint quiet if needed
    const allocatedTotal = round2(billAllocations.reduce((s, b) => s + b.amount, 0));
    const unallocatedAmount = round2(Math.max(0, amount + cnTotal + vatavAmount - allocatedTotal));
    tx.update(pDocRef, {
      approval: "approved",
      book,
      accountBookId: acc!.id,
      date: Timestamp.fromDate(date),
      fyCode: effectiveFyCode,
      ...(billAllocations.length ? { billAllocations } : {}),
      ...(cnAllocations.length ? { cnAllocations, cnTotal } : {}),
      ...(vatavAmount > 0 ? { vatavAmount } : {}),
      ...(kind === "supplier" && type === "payment" ? { allocatedAmount: allocatedTotal, unallocatedAmount, isAdvance: d.isAdvance === true || unallocatedAmount > 0 } : {}),
      bookEntryId: entryRef.id,
      decisionNote: note,
      decidedBy: me.name,
      decidedAt: FieldValue.serverTimestamp(),
    });
    remSnap?.docs.forEach((nDoc) => {
      tx.update(nDoc.ref, { resolved: true, read: true, resolvedAt: FieldValue.serverTimestamp(), resolvedBy: me.name, resolvedPaymentId: id });
    });
    if (colReqSnap?.exists) {
      tx.update(colReqSnap.ref, {
        status: "approved",
        decisionNote: note,
        decidedBy: me.name,
        decidedAt: FieldValue.serverTimestamp(),
      });
    }
  });

  await invalidateAdminDashboardCache();
  return { ok: true };
});

/** Admin: approve & settle directly (or reject) a pending MR-to-MR payment collection request. */
export const decideCollectionRequest = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const id = str(req.data?.id);
  const approve = req.data?.approve === true;
  const note = str(req.data?.note).slice(0, 200);
  if (!id) throw new HttpsError("invalid-argument", "Collection request ID required.");

  const reqRef = db.doc(`paymentCollectionRequests/${id}`);
  const preSnap = await reqRef.get();
  if (!preSnap.exists) throw new HttpsError("not-found", "Collection request not found.");
  const customDateMs = num(req.data?.date);
  const payDate = customDateMs > 0 ? new Date(customDateMs) : new Date();
  if (approve) await assertDateWritable(payDate);

  const mode = str(req.data?.mode) || "Cash";
  const reference = str(req.data?.reference).slice(0, 100);
  const book: Book = req.data?.book === "bank" ? "bank" : req.data?.book === "cash" ? "cash" : bookOfMode(mode);
  const acc = approve ? await bookAccount(book, str(req.data?.accountBookId)) : null;

  await db.runTransaction(async (tx) => {
    const rSnap = await tx.get(reqRef);
    if (!rSnap.exists) throw new HttpsError("not-found", "Collection request not found.");
    const d = rSnap.data()!;
    const st = str(d.status);
    if (st === "approved" || st === "rejected") {
      throw new HttpsError("failed-precondition", `Collection request is already ${st}.`);
    }
    if (st === "pending_approval" && str(d.paymentId)) {
      throw new HttpsError("failed-precondition", "Payment entry already submitted — approve from Pending payment approvals.");
    }

    const notifId = str(d.notificationId);
    const notifSnap = notifId ? await tx.get(db.doc(`notifications/${notifId}`)) : null;

    if (!approve) {
      tx.update(reqRef, {
        status: "rejected",
        decisionNote: note,
        decidedBy: me.name,
        decidedAt: FieldValue.serverTimestamp(),
      });
      if (notifSnap?.exists) {
        tx.update(notifSnap.ref, { resolved: true, read: true, resolvedAt: FieldValue.serverTimestamp(), resolvedBy: me.name });
      }
      return;
    }

    const partyId = str(d.partyId);
    const partyRef = db.doc(`parties/${partyId}`);
    const pSnap = await tx.get(partyRef);
    if (!pSnap.exists) throw new HttpsError("not-found", "Party not found.");
    const rawAllocs = req.data?.billAllocations !== undefined
      ? parseBillAllocs(req.data.billAllocations)
      : parseBillAllocs(d.billAllocations);
    const rawCnAllocs = req.data?.cnAllocations !== undefined
      ? parseBillAllocs(req.data.cnAllocations)
      : [];
    const amount = round2(num(req.data?.amount ?? d.amount));
    if (amount <= 0 && rawCnAllocs.length === 0) {
      throw new HttpsError("invalid-argument", "Payment amount must be positive.");
    }

    const billSnaps = rawAllocs.length ? await tx.getAll(...rawAllocs.map((a) => db.doc(`orders/${a.id}`))) : [];
    const cnSnaps = rawCnAllocs.length ? await tx.getAll(...rawCnAllocs.map((a) => db.doc(`orders/${a.id}`))) : [];
    const remSnap = await tx.get(db.collection("notifications").where("partyId", "==", partyId).where("type", "==", "payment_reminder").where("resolved", "==", false));

    const { cnAllocations, cnTotal } = resolveCnAllocs(rawCnAllocs, cnSnaps, "party", partyId, pSnap.data(), new Map());
    const billAllocations: Array<{ billId: string; billNo: string; amount: number }> = [];
    for (const [idx, a] of rawAllocs.entries()) {
      const bs = billSnaps[idx];
      if (!bs?.exists) continue;
      const b = bs.data()!;
      if (!billBelongsToAccount(b, "party", partyId, pSnap.data())) throw new HttpsError("invalid-argument", "Bill does not belong to party.");
      const billNo = str(b.billNo) || `#${num(b.orderNo)}`;
      billAllocations.push({ billId: a.id, billNo, amount: a.amount });
      tx.update(bs.ref, { paidAmount: FieldValue.increment(a.amount) });
    }
    for (const ca of cnAllocations) {
      tx.update(db.doc(`orders/${ca.cnId}`), { cnUsedAmount: FieldValue.increment(ca.amount) });
    }

    const fyCode = fyCodeForDate(payDate);
    const payRef = db.collection("payments").doc();
    const entryRef = db.collection("bookEntries").doc(`pay-${payRef.id}`);
    const vatavAmount = Math.max(0, round2(num(req.data?.vatavAmount)));
    const settledTot = round2(amount + cnTotal + vatavAmount);
    const partyName = str(pSnap.data()!.name);
    const mrId = str(d.toMrId || d.fromMrId || me.uid);
    const mrName = str(d.toMrName || d.fromMrName || me.name);

    tx.set(payRef, {
      partyId,
      partyName,
      amount,
      mode,
      reference,
      book,
      accountBookId: acc!.id,
      fyCode,
      approval: "approved",
      collectionRequestId: id,
      requestedByMrId: str(d.fromMrId),
      requestedByMrName: str(d.fromMrName),
      ...(billAllocations.length ? { billAllocations } : {}),
      ...(cnAllocations.length ? { cnAllocations, cnTotal } : {}),
      ...(vatavAmount > 0 ? { vatavAmount } : {}),
      date: Timestamp.fromDate(payDate),
      mrId,
      mrName,
      bookEntryId: entryRef.id,
      decidedBy: me.name,
      decidedAt: FieldValue.serverTimestamp(),
    });

    tx.set(entryRef, {
      ...entryBase(book, acc!.id, "receipt", amount, payDate),
      accountKind: "party",
      accountId: partyId,
      accountName: partyName,
      accountGroup: "Sundry Debtors",
      narration: note || `Collection request (${str(d.fromMrName)} -> ${mrName}) approved by ${me.name}`,
      chequeNo: reference,
      mode,
      voucherNo: "",
      source: "Party receipt",
      ...(billAllocations.length ? { billAllocations } : {}),
      ...(cnAllocations.length ? { cnAllocations, cnTotal } : {}),
      ...(vatavAmount > 0 ? { vatavAmount } : {}),
      paymentId: payRef.id,
      createdBy: me.uid,
      createdByName: mrName,
      createdAt: FieldValue.serverTimestamp(),
    });

    tx.update(partyRef, { outstanding: FieldValue.increment(-settledTot), lastPaymentAt: Timestamp.fromDate(payDate) });
    tx.update(reqRef, {
      status: "approved",
      paymentId: payRef.id,
      collectedAmount: amount,
      mode,
      reference,
      ...(billAllocations.length ? { billAllocations } : {}),
      decidedBy: me.name,
      decidedAt: FieldValue.serverTimestamp(),
    });
    remSnap.docs.forEach((nDoc) => {
      tx.update(nDoc.ref, { resolved: true, read: true, resolvedAt: FieldValue.serverTimestamp(), resolvedBy: me.name, resolvedPaymentId: payRef.id });
    });
    if (notifSnap?.exists) {
      tx.update(notifSnap.ref, { resolved: true, read: true, resolvedAt: FieldValue.serverTimestamp(), resolvedBy: me.name, resolvedPaymentId: payRef.id });
    }
  });

  await invalidateAdminDashboardCache();
  return { ok: true };
});

/** Admin: delete a manual / auto entry and reverse its effect (outstanding, bill allocations, linked receipt / expense, contra pair). */
export const deleteBookEntry = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const id = str(req.data?.id);
  const preEntry = await db.doc(`bookEntries/${id}`).get();
  if (preEntry.exists) {
    const preEntryDate = (preEntry.data()?.date as Timestamp | undefined)?.toDate?.();
    if (preEntryDate) await assertDateWritable(preEntryDate);
  }
  await db.runTransaction(async (tx) => {
    const ref = db.doc(`bookEntries/${id}`);
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError("not-found", "Entry not found.");
    const e = s.data()!;
    const amount = num(e.amount);
    const cnAllocs = Array.isArray(e.cnAllocations) ? (e.cnAllocations as Array<Record<string, any>>) : [];
    const cnSum = round2(cnAllocs.reduce((sum, a) => sum + num(a.amount), 0));
    const vatavSum = Math.max(0, round2(num(e.vatavAmount)));
    if (e.accountKind === "party" && e.accountId) tx.update(db.doc(`parties/${e.accountId}`), { outstanding: FieldValue.increment(e.type === "receipt" ? round2(amount + cnSum + vatavSum) : -amount) });
    if (e.accountKind === "supplier" && e.accountId) tx.update(db.doc(`suppliers/${e.accountId}`), { outstanding: FieldValue.increment(e.type === "payment" ? round2(amount + cnSum + vatavSum) : -amount) });
    if (Array.isArray(e.billAllocations) && (e.accountKind === "party" || e.accountKind === "supplier")) {
      const col = e.accountKind === "party" ? "orders" : "purchases";
      for (const a of e.billAllocations as Array<Record<string, any>>) {
        const bid = str(a.billId);
        const amt = num(a.amount);
        if (bid && amt > 0) tx.update(db.doc(`${col}/${bid}`), { paidAmount: FieldValue.increment(-amt) });
      }
    }
    if (cnAllocs.length > 0 && (e.accountKind === "party" || e.accountKind === "supplier")) {
      const col = e.accountKind === "party" ? "orders" : "purchases";
      for (const a of cnAllocs) {
        const cid = str(a.cnId ?? a.billId);
        const amt = num(a.amount);
        if (cid && amt > 0) tx.update(db.doc(`${col}/${cid}`), { cnUsedAmount: FieldValue.increment(-amt) });
      }
    }
    if (e.paymentId) tx.delete(db.doc(`payments/${e.paymentId}`));
    if (e.supplierPaymentId) tx.delete(db.doc(`supplierPayments/${e.supplierPaymentId}`));
    if (e.expenseId) tx.delete(db.doc(`expenses/${e.expenseId}`));
    if (e.contraId) tx.delete(db.doc(`bookEntries/${e.contraId}`));
    writeAuditLog(tx, {
      vouchType: e.book === "bank" ? "BK" : "CB",
      bookCode: e.book === "bank" ? "BANK" : "CASH",
      invoiceNo: str(e.voucherNo) || id.slice(-6).toUpperCase(),
      docId: id,
      entryType: "Delete",
      partyName: str(e.accountName),
      amount: 0,
      prevAmount: amount,
      note: `Deleted ${str(e.type)} entry`,
      invDate: e.date as Timestamp | undefined,
      userId: me.uid,
      userName: me.name,
    });
    tx.delete(ref);
  });
  await invalidateAdminDashboardCache();
  return { ok: true };
});

/** Admin: adjust unallocated supplier advance payments onto open purchase bills (supports explicit per-advance mapping or FIFO). */
export const adjustSupplierAdvance = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const d = (req.data ?? {}) as Record<string, unknown>;
  const supplierId = str(d.supplierId);
  if (!supplierId) throw new HttpsError("invalid-argument", "Supplier ID required.");

  const explicitPairs: Array<{ advanceId: string; billId: string; amount: number }> = Array.isArray(d.advanceAllocations)
    ? (d.advanceAllocations as Array<Record<string, unknown>>)
        .map((x) => ({ advanceId: str(x?.advanceId), billId: str(x?.billId), amount: round2(num(x?.amount)) }))
        .filter((x) => x.advanceId && x.billId && x.amount > 0.005)
    : [];
  const allocations = parseBillAllocs(d.billAllocations ?? d.allocations);
  if (!explicitPairs.length && !allocations.length) {
    throw new HttpsError("invalid-argument", "Select at least one purchase bill to adjust.");
  }

  let totalAdjusted = 0;
  await db.runTransaction(async (tx) => {
    const uniqueBillIds = [...new Set(explicitPairs.length ? explicitPairs.map((p) => p.billId) : allocations.map((a) => a.id))];
    const billSnaps = await tx.getAll(...uniqueBillIds.map((id) => db.doc(`purchases/${id}`)));
    const billById = new Map<string, { ref: FirebaseFirestore.DocumentReference; billNo: string }>();
    uniqueBillIds.forEach((id, i) => {
      const bs = billSnaps[i];
      if (!bs?.exists) throw new HttpsError("not-found", "Purchase bill not found.");
      const b = bs.data()!;
      if (str(b.supplierId) !== supplierId) throw new HttpsError("invalid-argument", "Purchase bill does not belong to supplier.");
      billById.set(id, { ref: bs.ref, billNo: str(b.billNo) });
    });

    const advSnap = await tx.get(db.collection("supplierPayments").where("supplierId", "==", supplierId));
    const advDocs = advSnap.docs
      .map((s) => ({ ref: s.ref, id: s.id, ...s.data() }) as Record<string, any>)
      .filter((p) => p.approval !== "pending" && p.approval !== "rejected" && num(p.unallocatedAmount) > 0.005)
      .sort((a, b) => (a.date?.toMillis?.() ?? 0) - (b.date?.toMillis?.() ?? 0));
    const advById = new Map(advDocs.map((a) => [a.id, a]));

    const billPaidAdd = new Map<string, number>();

    if (explicitPairs.length) {
      const byAdv = new Map<string, Array<{ billId: string; billNo: string; amount: number }>>();
      for (const pair of explicitPairs) {
        const adv = advById.get(pair.advanceId);
        if (!adv) throw new HttpsError("failed-precondition", "Selected advance payment has no remaining balance.");
        const list = byAdv.get(pair.advanceId) ?? [];
        list.push({ billId: pair.billId, billNo: billById.get(pair.billId)!.billNo, amount: pair.amount });
        byAdv.set(pair.advanceId, list);
        billPaidAdd.set(pair.billId, round2((billPaidAdd.get(pair.billId) ?? 0) + pair.amount));
        totalAdjusted = round2(totalAdjusted + pair.amount);
      }
      for (const [advId, addedAllocs] of byAdv.entries()) {
        const sp = advById.get(advId)!;
        const used = round2(addedAllocs.reduce((s, x) => s + x.amount, 0));
        const avail = round2(num(sp.unallocatedAmount));
        if (used > avail + 0.01) {
          throw new HttpsError("failed-precondition", `Requested adjustment (${used}) exceeds advance balance (${avail}).`);
        }
        const prevAllocs = Array.isArray(sp.billAllocations) ? sp.billAllocations : [];
        tx.update(sp.ref, {
          billAllocations: [...prevAllocs, ...addedAllocs],
          allocatedAmount: round2(num(sp.allocatedAmount) + used),
          unallocatedAmount: round2(Math.max(0, avail - used)),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    } else {
      let totalAdj = round2(allocations.reduce((s, a) => s + a.amount, 0));
      totalAdjusted = totalAdj;
      const totalAvail = round2(advDocs.reduce((s, p) => s + num(p.unallocatedAmount), 0));
      if (totalAdj > totalAvail + 0.01) {
        throw new HttpsError("failed-precondition", `Requested adjustment (${totalAdj}) exceeds available unallocated advance (${totalAvail}).`);
      }
      const billInfos = allocations.map((a) => ({ billId: a.id, billNo: billById.get(a.id)!.billNo, amount: a.amount }));
      billInfos.forEach((bi) => billPaidAdd.set(bi.billId, round2((billPaidAdd.get(bi.billId) ?? 0) + bi.amount)));

      let billCursor = 0;
      let billRem = billInfos[0]?.amount ?? 0;
      for (const sp of advDocs) {
        if (totalAdj <= 0.005) break;
        let spRem = num(sp.unallocatedAmount);
        const addedAllocs: Array<{ billId: string; billNo: string; amount: number }> = [];
        while (spRem > 0.005 && billCursor < billInfos.length) {
          const take = round2(Math.min(spRem, billRem));
          if (take > 0) {
            addedAllocs.push({ billId: billInfos[billCursor].billId, billNo: billInfos[billCursor].billNo, amount: take });
            spRem = round2(spRem - take);
            billRem = round2(billRem - take);
            totalAdj = round2(totalAdj - take);
          }
          if (billRem <= 0.005) {
            billCursor += 1;
            billRem = billInfos[billCursor]?.amount ?? 0;
          }
        }
        if (addedAllocs.length) {
          const prevAllocs = Array.isArray(sp.billAllocations) ? sp.billAllocations : [];
          tx.update(sp.ref, {
            billAllocations: [...prevAllocs, ...addedAllocs],
            allocatedAmount: round2(num(sp.allocatedAmount) + addedAllocs.reduce((s, x) => s + x.amount, 0)),
            unallocatedAmount: spRem,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      }
    }

    for (const [bid, amt] of billPaidAdd.entries()) {
      if (amt > 0) tx.update(billById.get(bid)!.ref, { paidAmount: FieldValue.increment(amt) });
    }
  });
  await invalidateAdminDashboardCache();
  return { ok: true, adjusted: totalAdjusted };
});

/** Sync direct edits on legacy `expenses/{id}` documents to their `bookEntries` counterpart. */
export const onExpenseUpdated = onDocumentUpdated("expenses/{id}", async (ev) => {
  const e = ev.data?.after.data();
  if (!e) return;
  const linked = str(e.bookEntryId) || `exp-${ev.params.id}`;
  const ref = db.doc(`bookEntries/${linked}`);
  const s = await ref.get();
  if (!s.exists) return;
  const cur = s.data()!;
  const book = bookOfMode(str(e.mode));
  const acc = await bookAccount(book, cur.book === book ? cur.accountBookId : undefined);
  const date = (e.date as FirebaseFirestore.Timestamp)?.toDate?.() ?? new Date();
  await ref.update({
    ...entryBase(book, acc.id, e.type === "in" ? "receipt" : "payment", num(e.amount), date),
    accountId: str(e.categoryId), accountName: str(e.categoryName),
    narration: [str(e.paidTo), str(e.note)].filter(Boolean).join(" · "), mode: str(e.mode) || "Cash",
  });
  await invalidateAdminDashboardCache();
});

/** Office Expense entries (app / admin) post to the Cash Book (mode Cash) or Bank Book (any other mode). */
export const onExpenseCreated = onDocumentCreated("expenses/{id}", async (ev) => {
  const e = ev.data?.data();
  if (!e || e.bookEntryId || String(e.source ?? "").startsWith("NeoSoft")) return;
  const amount = round2(num(e.amount));
  if (!(amount > 0) || amount > 10_000_000) return;
  const date = (e.date as FirebaseFirestore.Timestamp)?.toDate?.() ?? new Date();
  const fyCode = fyCodeForDate(date);
  const fySnap = await db.doc(`financialYears/${fyCode}`).get();
  if (fySnap.exists && fySnap.data()?.status === "closed") return;
  const createdBy = str(e.createdBy);
  if (createdBy) {
    const uSnap = await db.doc(`users/${createdBy}`).get();
    if (!uSnap.exists || uSnap.data()?.active === false) return;
  }
  const categoryId = str(e.categoryId);
  if (categoryId) {
    const cSnap = await db.doc(`expenseCategories/${categoryId}`).get();
    if (!cSnap.exists) return;
  }
  const book = bookOfMode(str(e.mode));
  const acc = await bookAccount(book);
  const id = `exp-${ev.params.id}`;
  await db.doc(`bookEntries/${id}`).set({
    ...entryBase(book, acc.id, e.type === "in" ? "receipt" : "payment", amount, date),
    accountKind: "expense", accountId: categoryId, accountName: str(e.categoryName), accountGroup: "Office Expense",
    narration: [str(e.paidTo), str(e.note)].filter(Boolean).join(" · "), chequeNo: "", mode: str(e.mode) || "Cash", voucherNo: "",
    source: "Office expense", expenseId: ev.params.id, createdBy, createdByName: str(e.createdByName), createdAt: FieldValue.serverTimestamp(),
  });
  await ev.data!.ref.update({ bookEntryId: id });
  await invalidateAdminDashboardCache();
});

export const onExpenseDeleted = onDocumentDeleted("expenses/{id}", async (ev) => {
  const linked = str(ev.data?.data()?.bookEntryId) || `exp-${ev.params.id}`;
  const ref = db.doc(`bookEntries/${linked}`);
  const s = await ref.get();
  if (s.exists && (s.data()!.expenseId === ev.params.id || linked === `exp-${ev.params.id}`)) {
    await ref.delete();
    await invalidateAdminDashboardCache();
  }
});
