import { FieldValue } from "firebase-admin/firestore";
import { onDocumentCreated, onDocumentDeleted, onDocumentUpdated } from "firebase-functions/v2/firestore";
import { onCall } from "firebase-functions/v2/https";

import { caller, db, HttpsError, istDayKey, num, requireAdmin, round2, str, Timestamp } from "./common";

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
  return { book, accountBookId: accId, type, amount: round2(amount), date: Timestamp.fromDate(date), dateKey: dk, monthKey: dk.slice(0, 7) };
}
const bookOfMode = (mode: string): Book => (/^cash$/i.test(mode) ? "cash" : "bank");

const parseBillAllocs = (raw: unknown): { id: string; amount: number }[] => {
  if (!Array.isArray(raw)) return [];
  const merged = new Map<string, number>();
  for (const r of raw as Array<Record<string, unknown>>) {
    const id = str(r?.id ?? r?.billId);
    const amt = round2(num(r?.amount));
    if (id && amt > 0) merged.set(id, round2((merged.get(id) ?? 0) + amt));
  }
  return [...merged.entries()].map(([id, amount]) => ({ id, amount }));
};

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
  if (!(amount > 0)) throw new HttpsError("invalid-argument", "Amount must be positive.");
  const acc = await bookAccount(book, str(d.accountBookId));
  const common = {
    narration: str(d.narration).slice(0, 300), chequeNo: str(d.chequeNo).slice(0, 60), mode: str(d.mode) || (book === "cash" ? "Cash" : "Bank"),
    voucherNo: "", source: "Manual", createdBy: me.uid, createdByName: me.name, createdAt: FieldValue.serverTimestamp(),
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
  const billCol = kind === "party" ? "orders" : "purchases";

  if ((kind === "party" || kind === "supplier") && d.requireApproval === true) {
    const colName = kind === "party" ? "payments" : "supplierPayments";
    const pendingRef = db.collection(colName).doc();
    await db.runTransaction(async (tx) => {
      const pRef = db.doc(`${kind === "party" ? "parties" : "suppliers"}/${accountId}`);
      const p = await tx.get(pRef);
      if (!p.exists) throw new HttpsError("not-found", "Account not found.");
      accountName = str(p.data()!.name);
      const billSnaps = rawAllocs.length ? await tx.getAll(...rawAllocs.map((a) => db.doc(`${billCol}/${a.id}`))) : [];
      const billAllocations: Array<{ billId: string; billNo: string; amount: number }> = [];
      for (const [idx, a] of rawAllocs.entries()) {
        const bs = billSnaps[idx];
        if (!bs?.exists) continue;
        const b = bs.data()!;
        const ownerId = kind === "party" ? str(b.partyId) : str(b.supplierId);
        if (ownerId !== accountId) throw new HttpsError("invalid-argument", "Selected bill does not belong to this account.");
        const billNo = kind === "party" ? (str(b.billNo) || `#${num(b.orderNo)}`) : str(b.billNo);
        billAllocations.push({ billId: a.id, billNo, amount: a.amount });
      }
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
        date: Timestamp.fromDate(date),
        approval: "pending",
        source: "Pending approval",
        createdBy: me.uid,
        createdByName: me.name,
        createdAt: FieldValue.serverTimestamp(),
      });
    });
    return { id: pendingRef.id, approval: "pending" };
  }

  const ref = db.collection("bookEntries").doc();
  await db.runTransaction(async (tx) => {
    const billSnaps = rawAllocs.length ? await tx.getAll(...rawAllocs.map((a) => db.doc(`${billCol}/${a.id}`))) : [];
    const entry: Record<string, any> = { ...entryBase(book, acc.id, type, amount, date), ...common, accountKind: kind, accountId, accountGroup: "" };
    if (kind === "party" || kind === "supplier") {
      const pRef = db.doc(`${kind === "party" ? "parties" : "suppliers"}/${accountId}`);
      const p = await tx.get(pRef);
      if (!p.exists) throw new HttpsError("not-found", "Account not found.");
      accountName = str(p.data()!.name);
      const billAllocations: Array<{ billId: string; billNo: string; amount: number }> = [];
      for (const [idx, a] of rawAllocs.entries()) {
        const bs = billSnaps[idx];
        if (!bs?.exists) continue;
        const b = bs.data()!;
        const ownerId = kind === "party" ? str(b.partyId) : str(b.supplierId);
        if (ownerId !== accountId) throw new HttpsError("invalid-argument", "Selected bill does not belong to this account.");
        const billNo = kind === "party" ? (str(b.billNo) || `#${num(b.orderNo)}`) : str(b.billNo);
        billAllocations.push({ billId: a.id, billNo, amount: a.amount });
        tx.update(bs.ref, { paidAmount: FieldValue.increment(a.amount) });
      }
      if (billAllocations.length) entry.billAllocations = billAllocations;

      // party: receipt reduces receivable; supplier: payment reduces payable (opposite direction adds)
      const delta = kind === "party" ? (type === "receipt" ? -amount : amount) : (type === "payment" ? -amount : amount);
      tx.update(pRef, { outstanding: FieldValue.increment(delta), ...(kind === "party" && type === "receipt" ? { lastPaymentAt: Timestamp.fromDate(date) } : {}) });
      entry.accountGroup = kind === "party" ? "Sundry Debtors" : "Sundry Creditors";
      if (kind === "party" && type === "receipt") {
        const payRef = db.collection("payments").doc();
        tx.set(payRef, {
          partyId: accountId, partyName: accountName, amount, mode: common.mode, reference: common.chequeNo || common.narration.slice(0, 80),
          ...(billAllocations.length ? { billAllocations } : {}),
          approval: "approved",
          date: Timestamp.fromDate(date), mrId: str(p.data()!.mrId), mrName: str(p.data()!.mrName), source: "Cash/Bank book", bookEntryId: ref.id,
        });
        entry.paymentId = payRef.id;
      }
    }
    if (kind === "expense") {
      const c = await tx.get(db.doc(`expenseCategories/${accountId}`));
      if (!c.exists) throw new HttpsError("not-found", "Expense category not found.");
      accountName = str(c.data()!.name);
      entry.accountGroup = "Office Expense";
      const eRef = db.collection("expenses").doc();
      tx.set(eRef, {
        type: type === "receipt" ? "in" : "out", amount, categoryId: accountId, categoryName: accountName, date: Timestamp.fromDate(date), monthKey: entry.monthKey,
        mode: common.mode, paidTo: str(d.paidTo), note: common.narration, bookEntryId: ref.id, createdBy: me.uid, createdByName: me.name, createdAt: FieldValue.serverTimestamp(),
      });
      entry.expenseId = eRef.id;
    }
    if (kind === "ledger" && accountId) {
      const l = await tx.get(db.doc(`ledgers/${accountId}`));
      if (l.exists) { accountName = str(l.data()!.name); entry.accountGroup = str(l.data()!.group); }
    }
    if (!accountName) throw new HttpsError("invalid-argument", "Select or enter the account.");
    tx.set(ref, { ...entry, accountName });
  });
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
  if (!(amount > 0)) throw new HttpsError("invalid-argument", "Amount must be positive.");
  const acc = await bookAccount(book, str(d.accountBookId));
  const mode = str(d.mode) || (book === "cash" ? "Cash" : "Bank");
  const chequeNo = str(d.chequeNo).slice(0, 60);
  const narration = str(d.narration).slice(0, 300);

  await db.runTransaction(async (tx) => {
    const ref = db.doc(`bookEntries/${id}`);
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError("not-found", "Entry not found.");
    const old = s.data()!;
    if (String(old.source ?? "").startsWith("NeoSoft")) throw new HttpsError("failed-precondition", "NeoSoft vouchers are read-only here.");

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

    const kind = ["party", "supplier", "expense", "ledger"].includes(d.accountKind) ? d.accountKind : "ledger";
    const accountId = str(d.accountId);
    let accountName = str(d.accountName);
    const oldAllocs = Array.isArray(old.billAllocations) ? (old.billAllocations as Array<Record<string, any>>) : [];
    const oldBillCol = old.accountKind === "party" ? "orders" : "purchases";
    const newAllocsIn = kind === "party" || kind === "supplier" ? parseBillAllocs(d.billAllocations) : [];
    const newBillCol = kind === "party" ? "orders" : "purchases";

    // Read all referenced docs before writing.
    const oldPartyRef = (old.accountKind === "party" || old.accountKind === "supplier") && old.accountId
      ? db.doc(`${old.accountKind === "party" ? "parties" : "suppliers"}/${old.accountId}`) : null;
    const newPartyRef = (kind === "party" || kind === "supplier") && accountId
      ? db.doc(`${kind === "party" ? "parties" : "suppliers"}/${accountId}`) : null;
    const catRef = kind === "expense" && accountId ? db.doc(`expenseCategories/${accountId}`) : null;
    const ledRef = kind === "ledger" && accountId ? db.doc(`ledgers/${accountId}`) : null;

    const oldBillRefs = (old.accountKind === "party" || old.accountKind === "supplier")
      ? oldAllocs.map((a) => db.doc(`${oldBillCol}/${str(a.billId)}`)) : [];
    const newBillRefs = newAllocsIn.map((a) => db.doc(`${newBillCol}/${a.id}`));

    const oldSnap = oldPartyRef ? await tx.get(oldPartyRef) : null;
    const samePartyRef = oldPartyRef && newPartyRef && oldPartyRef.path === newPartyRef.path;
    const newSnap = newPartyRef ? (samePartyRef ? oldSnap : await tx.get(newPartyRef)) : null;
    const catSnap = catRef ? await tx.get(catRef) : null;
    const ledSnap = ledRef ? await tx.get(ledRef) : null;
    const oldBillSnaps = oldBillRefs.length ? await tx.getAll(...oldBillRefs) : [];
    const newBillSnaps = newBillRefs.length ? await tx.getAll(...newBillRefs) : [];

    // Resolve new account name / group
    let accountGroup = "";
    if (kind === "party" || kind === "supplier") {
      if (!newSnap?.exists) throw new HttpsError("not-found", "Account not found.");
      accountName = str(newSnap.data()!.name);
      accountGroup = kind === "party" ? "Sundry Debtors" : "Sundry Creditors";
    } else if (kind === "expense") {
      if (!catSnap?.exists) throw new HttpsError("not-found", "Expense category not found.");
      accountName = str(catSnap.data()!.name);
      accountGroup = "Office Expense";
    } else if (kind === "ledger" && ledSnap?.exists) {
      accountName = str(ledSnap.data()!.name);
      accountGroup = str(ledSnap.data()!.group);
    }
    if (!accountName) throw new HttpsError("invalid-argument", "Select or enter the account.");

    // Combine outstanding balance deltas cleanly per document path
    const oldAmt = num(old.amount);
    const oldDelta = old.accountKind === "party" ? (old.type === "receipt" ? oldAmt : -oldAmt)
      : old.accountKind === "supplier" ? (old.type === "payment" ? oldAmt : -oldAmt) : 0;
    const newDelta = kind === "party" ? (type === "receipt" ? -amount : amount)
      : kind === "supplier" ? (type === "payment" ? -amount : amount) : 0;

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
      const ownerId = kind === "party" ? str(b.partyId) : str(b.supplierId);
      if (ownerId !== accountId) throw new HttpsError("invalid-argument", "Selected bill does not belong to this account.");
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
    let expenseId = str(old.expenseId);

    if (kind === "party" && type === "receipt") {
      const pRef = paymentId ? db.doc(`payments/${paymentId}`) : db.collection("payments").doc();
      paymentId = pRef.id;
      tx.set(pRef, {
        partyId: accountId, partyName: accountName, amount, mode, reference: chequeNo || narration.slice(0, 80),
        billAllocations: newBillAllocs,
        date: Timestamp.fromDate(date), mrId: str(newSnap!.data()!.mrId), mrName: str(newSnap!.data()!.mrName), source: "Cash/Bank book", bookEntryId: id,
      }, { merge: true });
    } else if (paymentId) {
      tx.delete(db.doc(`payments/${paymentId}`));
      paymentId = "";
    }

    if (kind === "expense") {
      const eRef = expenseId ? db.doc(`expenses/${expenseId}`) : db.collection("expenses").doc();
      expenseId = eRef.id;
      tx.set(eRef, {
        type: type === "receipt" ? "in" : "out", amount, categoryId: accountId, categoryName: accountName, date: Timestamp.fromDate(date), monthKey: base.monthKey,
        mode, paidTo: str(d.paidTo), note: narration, bookEntryId: id, updatedAt: FieldValue.serverTimestamp(), updatedBy: me.name,
      }, { merge: true });
    } else if (expenseId) {
      tx.delete(db.doc(`expenses/${expenseId}`));
      expenseId = "";
    }

    tx.update(ref, {
      ...base,
      accountKind: kind, accountId, accountName, accountGroup,
      mode, chequeNo, narration,
      billAllocations: newBillAllocs,
      paymentId: paymentId || FieldValue.delete(),
      expenseId: expenseId || FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(), updatedBy: me.name,
    });
  });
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
      tx.update(pDocRef, {
        approval: "rejected",
        decisionNote: note,
        decidedBy: me.name,
        decidedAt: FieldValue.serverTimestamp(),
      });
      return;
    }

    const kind = colName === "supplierPayments" ? "supplier" : "party";
    const accountId = kind === "party" ? str(d.partyId) : str(d.supplierId);
    const amount = round2(num(d.amount));
    const type = d.type === "payment" || d.type === "receipt" ? d.type : (kind === "party" ? "receipt" : "payment");
    const date = (d.date as FirebaseFirestore.Timestamp)?.toDate?.() ?? new Date();
    const accRef = db.doc(`${kind === "party" ? "parties" : "suppliers"}/${accountId}`);
    const billCol = kind === "party" ? "orders" : "purchases";
    const rawAllocs = req.data?.billAllocations !== undefined
      ? parseBillAllocs(req.data.billAllocations)
      : parseBillAllocs(d.billAllocations);

    const accSnap = await tx.get(accRef);
    if (!accSnap.exists) throw new HttpsError("not-found", "Account not found.");
    const billSnaps = rawAllocs.length ? await tx.getAll(...rawAllocs.map((a) => db.doc(`${billCol}/${a.id}`))) : [];

    const billAllocations: Array<{ billId: string; billNo: string; amount: number }> = [];
    for (const [idx, a] of rawAllocs.entries()) {
      const bs = billSnaps[idx];
      if (!bs?.exists) continue;
      const b = bs.data()!;
      const ownerId = kind === "party" ? str(b.partyId) : str(b.supplierId);
      if (ownerId !== accountId) throw new HttpsError("invalid-argument", "Selected bill does not belong to this account.");
      const billNo = kind === "party" ? (str(b.billNo) || `#${num(b.orderNo)}`) : str(b.billNo);
      billAllocations.push({ billId: a.id, billNo, amount: a.amount });
      tx.update(bs.ref, { paidAmount: FieldValue.increment(a.amount) });
    }

    const entryRef = db.collection("bookEntries").doc(colName === "payments" ? `pay-${id}` : `spay-${id}`);
    const accountName = str(accSnap.data()!.name);
    const delta = kind === "party" ? (type === "receipt" ? -amount : amount) : (type === "payment" ? -amount : amount);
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
      ...(kind === "party" ? { paymentId: id } : { supplierPaymentId: id }),
      createdBy: me.uid,
      createdByName: str(d.mrName || d.createdByName || me.name),
      createdAt: FieldValue.serverTimestamp(),
    });

    tx.update(pDocRef, {
      approval: "approved",
      book,
      accountBookId: acc!.id,
      ...(billAllocations.length ? { billAllocations } : {}),
      bookEntryId: entryRef.id,
      decisionNote: note,
      decidedBy: me.name,
      decidedAt: FieldValue.serverTimestamp(),
    });
  });

  return { ok: true };
});

/** Admin: delete a manual / auto entry and reverse its effect (outstanding, bill allocations, linked receipt / expense, contra pair). */
export const deleteBookEntry = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const id = str(req.data?.id);
  await db.runTransaction(async (tx) => {
    const ref = db.doc(`bookEntries/${id}`);
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError("not-found", "Entry not found.");
    const e = s.data()!;
    if (String(e.source).startsWith("NeoSoft")) throw new HttpsError("failed-precondition", "NeoSoft vouchers are read-only here.");
    const amount = num(e.amount);
    if (e.accountKind === "party" && e.accountId) tx.update(db.doc(`parties/${e.accountId}`), { outstanding: FieldValue.increment(e.type === "receipt" ? amount : -amount) });
    if (e.accountKind === "supplier" && e.accountId) tx.update(db.doc(`suppliers/${e.accountId}`), { outstanding: FieldValue.increment(e.type === "payment" ? amount : -amount) });
    if (Array.isArray(e.billAllocations) && (e.accountKind === "party" || e.accountKind === "supplier")) {
      const col = e.accountKind === "party" ? "orders" : "purchases";
      for (const a of e.billAllocations as Array<Record<string, any>>) {
        const bid = str(a.billId);
        const amt = num(a.amount);
        if (bid && amt > 0) tx.update(db.doc(`${col}/${bid}`), { paidAmount: FieldValue.increment(-amt) });
      }
    }
    if (e.paymentId) tx.delete(db.doc(`payments/${e.paymentId}`));
    if (e.expenseId) tx.delete(db.doc(`expenses/${e.expenseId}`));
    if (e.contraId) tx.delete(db.doc(`bookEntries/${e.contraId}`));
    tx.delete(ref);
  });
  return { ok: true };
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
});

/** Office Expense entries (app / admin) post to the Cash Book (mode Cash) or Bank Book (any other mode). */
export const onExpenseCreated = onDocumentCreated("expenses/{id}", async (ev) => {
  const e = ev.data?.data();
  if (!e || e.bookEntryId || String(e.source ?? "").startsWith("NeoSoft")) return;
  const book = bookOfMode(str(e.mode));
  const acc = await bookAccount(book);
  const date = (e.date as FirebaseFirestore.Timestamp)?.toDate?.() ?? new Date();
  const id = `exp-${ev.params.id}`;
  await db.doc(`bookEntries/${id}`).set({
    ...entryBase(book, acc.id, e.type === "in" ? "receipt" : "payment", num(e.amount), date),
    accountKind: "expense", accountId: str(e.categoryId), accountName: str(e.categoryName), accountGroup: "Office Expense",
    narration: [str(e.paidTo), str(e.note)].filter(Boolean).join(" · "), chequeNo: "", mode: str(e.mode) || "Cash", voucherNo: "",
    source: "Office expense", expenseId: ev.params.id, createdBy: str(e.createdBy), createdByName: str(e.createdByName), createdAt: FieldValue.serverTimestamp(),
  });
  await ev.data!.ref.update({ bookEntryId: id });
});

export const onExpenseDeleted = onDocumentDeleted("expenses/{id}", async (ev) => {
  const linked = str(ev.data?.data()?.bookEntryId) || `exp-${ev.params.id}`;
  const ref = db.doc(`bookEntries/${linked}`);
  const s = await ref.get();
  if (s.exists && (s.data()!.expenseId === ev.params.id || linked === `exp-${ev.params.id}`)) await ref.delete();
});
