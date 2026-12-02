import { FieldValue } from "firebase-admin/firestore";
import { onDocumentCreated, onDocumentDeleted } from "firebase-functions/v2/firestore";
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
  const ref = db.collection("bookEntries").doc();
  await db.runTransaction(async (tx) => {
    const entry: Record<string, any> = { ...entryBase(book, acc.id, type, amount, date), ...common, accountKind: kind, accountId, accountGroup: "" };
    if (kind === "party" || kind === "supplier") {
      const pRef = db.doc(`${kind === "party" ? "parties" : "suppliers"}/${accountId}`);
      const p = await tx.get(pRef);
      if (!p.exists) throw new HttpsError("not-found", "Account not found.");
      accountName = str(p.data()!.name);
      // party: receipt reduces receivable; supplier: payment reduces payable (opposite direction adds)
      const delta = kind === "party" ? (type === "receipt" ? -amount : amount) : (type === "payment" ? -amount : amount);
      tx.update(pRef, { outstanding: FieldValue.increment(delta), ...(kind === "party" && type === "receipt" ? { lastPaymentAt: Timestamp.fromDate(date) } : {}) });
      entry.accountGroup = kind === "party" ? "Sundry Debtors" : "Sundry Creditors";
      if (kind === "party" && type === "receipt") {
        const payRef = db.collection("payments").doc();
        tx.set(payRef, {
          partyId: accountId, partyName: accountName, amount, mode: common.mode, reference: common.chequeNo || common.narration.slice(0, 80),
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

/** Admin: delete a manual / auto entry and reverse its effect (outstanding, linked receipt / expense, contra pair). */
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
    if (e.paymentId) tx.delete(db.doc(`payments/${e.paymentId}`));
    if (e.expenseId) tx.delete(db.doc(`expenses/${e.expenseId}`));
    if (e.contraId) tx.delete(db.doc(`bookEntries/${e.contraId}`));
    tx.delete(ref);
  });
  return { ok: true };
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
