import { FieldValue } from "firebase-admin/firestore";
import { onCall } from "firebase-functions/v2/https";

import { bookAccount, entryBase } from "./books";
import { caller, db, HttpsError, isDoctorAssignedToMr, istDayKey, num, round2, str, Timestamp, writeAuditLog } from "./common";
import { assertDateWritable, fyCodeForDate } from "./yearEnd";

interface BillAllocIn {
  orderId: string;
  billNo: string;
  amount: number;
}

/** Records a doctor incentive settlement or advance payment (advance auto-adjusts against future bill compensation). */
export const recordDoctorSettlement = onCall(async (req) => {
  const c = await caller(req);
  const d = (req.data ?? {}) as Record<string, unknown>;

  const doctorId = str(d.doctorId);
  if (!doctorId) throw new HttpsError("invalid-argument", "Doctor ID is required.");

  const type = str(d.type).toLowerCase() === "advance" ? "advance" : "settlement";
  const amount = round2(num(d.amount));
  if (!(amount > 0)) throw new HttpsError("invalid-argument", "Amount must be greater than 0.");
  if (amount > 10_000_000) throw new HttpsError("invalid-argument", "Amount exceeds maximum allowed limit.");

  const mode = str(d.mode) || "Cash";
  const reference = str(d.reference);
  const note = str(d.note);
  const rawMonth = str(d.settledMonth);
  const settledMonth = /^\d{4}-\d{2}$/.test(rawMonth) ? rawMonth : "";
  const dateMs = num(d.date);
  const entryDate = dateMs > 0 ? new Date(dateMs) : new Date();
  if (Number.isNaN(entryDate.getTime())) throw new HttpsError("invalid-argument", "Invalid date.");
  const fyCode = await assertDateWritable(entryDate);

  const rawAllocs = Array.isArray(d.billAllocations) ? (d.billAllocations as Array<Record<string, unknown>>) : [];
  const allocMap = new Map<string, BillAllocIn>();
  for (const a of rawAllocs) {
    const orderId = str(a?.orderId);
    const billNo = str(a?.billNo);
    const amt = round2(num(a?.amount));
    if (!orderId || !(amt > 0)) continue;
    const prev = allocMap.get(orderId);
    allocMap.set(orderId, {
      orderId,
      billNo: billNo || prev?.billNo || orderId.slice(-6),
      amount: round2((prev?.amount ?? 0) + amt),
    });
  }
  const billAllocations = type === "settlement" ? [...allocMap.values()] : [];
  const allocSum = round2(billAllocations.reduce((s, a) => s + a.amount, 0));
  if (allocSum - amount > 0.01) {
    throw new HttpsError("invalid-argument", "Allocated bill total cannot exceed settlement amount.");
  }

  const drRef = db.doc(`doctors/${doctorId}`);
  const outRef = db.collection("doctorSettlements").doc();
  const dk = istDayKey(entryDate);
  const book = /^cash$/i.test(mode) ? "cash" : "bank";
  const reqAccountBookId = str(d.accountBookId);
  let bookAcc: Record<string, any> | null = null;
  try {
    bookAcc = await bookAccount(book, reqAccountBookId || undefined);
  } catch (err) {
    if (reqAccountBookId) throw err;
  }

  const allocBillSnaps = billAllocations.length
    ? await db.getAll(...billAllocations.map((a) => db.doc(`orders/${a.orderId}`)))
    : [];
  const settledAgainstFys = [
    ...new Set(
      allocBillSnaps
        .map((s) => {
          if (!s.exists) return "";
          const bd = s.data()!;
          const bDate = (bd.billedAt as Timestamp | undefined)?.toDate?.() ?? (bd.createdAt as Timestamp | undefined)?.toDate?.();
          return str(bd.fyCode) || (bDate ? fyCodeForDate(bDate) : "");
        })
        .filter((x) => x && x !== fyCode),
    ),
  ];

  await db.runTransaction(async (tx) => {
    const drSnap = await tx.get(drRef);
    if (!drSnap.exists) throw new HttpsError("not-found", "Doctor not found.");
    const dr = drSnap.data()!;
    if (!c.isAdmin) {
      const assigned = await isDoctorAssignedToMr(tx, doctorId, dr, c.uid);
      if (!assigned) {
        throw new HttpsError("permission-denied", "Only admin or the assigned MR for this doctor can record settlements.");
      }
    }
    const drName = str(dr.name) || doctorId;
    if (billAllocations.length > 0) {
      const linkedPartyIds = new Set<string>();
      if (str(dr.relatedPartyId)) linkedPartyIds.add(str(dr.relatedPartyId));
      if (Array.isArray(dr.relatedPartyIds)) {
        for (const pid of dr.relatedPartyIds) {
          const ps = str(pid);
          if (ps) linkedPartyIds.add(ps);
        }
      }
      const byDrSnap = await tx.get(db.collection("parties").where("relatedDoctorId", "==", doctorId));
      for (const ps of byDrSnap.docs) linkedPartyIds.add(ps.id);
      for (const bs of allocBillSnaps) {
        if (!bs.exists) throw new HttpsError("not-found", "Allocated bill not found.");
        const bp = str(bs.data()?.partyId);
        if (!linkedPartyIds.has(bp)) {
          throw new HttpsError("invalid-argument", "Allocated bill does not belong to a party linked to this doctor.");
        }
      }
    }
    const bookRef = bookAcc ? db.collection("bookEntries").doc() : null;

    tx.set(outRef, {
      doctorId,
      doctorName: drName,
      areaName: str(dr.areaName),
      type,
      amount,
      mode,
      reference,
      note,
      date: Timestamp.fromDate(entryDate),
      dateKey: dk,
      monthKey: dk.slice(0, 7),
      fyCode,
      ...(settledMonth ? { settledMonth } : {}),
      ...(settledAgainstFys.length ? { settledAgainstFy: settledAgainstFys[0], settledAgainstFys } : {}),
      billAllocations,
      ...(bookRef && bookAcc ? { bookEntryId: bookRef.id, accountBookId: str(bookAcc.id), accountBookName: str(bookAcc.name), book } : {}),
      createdBy: c.uid,
      createdByName: c.name,
      createdAt: FieldValue.serverTimestamp(),
    });

    if (bookRef && bookAcc) {
      tx.set(bookRef, {
        ...entryBase(book, str(bookAcc.id), "payment", amount, entryDate),
        mode,
        chequeNo: reference,
        narration: note || `${type === "advance" ? "Doctor reward advance" : "Doctor reward settlement"} · Dr. ${drName}${settledMonth ? ` (${settledMonth})` : ""}`,
        accountKind: "doctor",
        accountId: doctorId,
        accountName: type === "advance" ? "Dr. Reward Advance" : "Dr. Reward / Incentive",
        accountGroup: "Doctor Reward",
        paidTo: `Dr. ${drName}`,
        source: "drSettlement",
        doctorSettlementId: outRef.id,
        voucherNo: outRef.id.slice(-6).toUpperCase(),
        createdBy: c.uid,
        createdByName: c.name,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    writeAuditLog(tx, {
      vouchType: /^cash$/i.test(mode) ? "CB" : "BK",
      bookCode: "DRI",
      invoiceNo: outRef.id.slice(-6).toUpperCase(),
      docId: outRef.id,
      entryType: "Add",
      partyName: `Dr. ${drName} (${type === "advance" ? "Advance" : "Incentive Settle"})`,
      amount,
      note: note || [mode, settledMonth].filter(Boolean).join(" · "),
      invDate: entryDate,
      userId: c.uid,
      userName: c.name,
    });
  });

  return { id: outRef.id, type, amount };
});

/** Deletes a doctor settlement/advance entry (allowed for admin or the entry creator). */
export const deleteDoctorSettlement = onCall(async (req) => {
  const c = await caller(req);
  const id = str((req.data as Record<string, unknown> | undefined)?.id);
  if (!id) throw new HttpsError("invalid-argument", "Entry ID is required.");

  const ref = db.doc(`doctorSettlements/${id}`);
  const preSnap = await ref.get();
  if (!preSnap.exists) throw new HttpsError("not-found", "Settlement entry not found.");
  const preDate = (preSnap.data()?.date as Timestamp | undefined)?.toDate?.() ?? new Date();
  await assertDateWritable(preDate);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "Settlement entry not found.");
    const row = snap.data()!;
    if (!c.isAdmin) {
      if (str(row.createdBy) !== c.uid) {
        throw new HttpsError("permission-denied", "Only admin or the assigned MR who recorded this entry can delete it.");
      }
      const docId = str(row.doctorId);
      const drSnap = docId ? await tx.get(db.doc(`doctors/${docId}`)) : null;
      const assigned = drSnap?.exists ? await isDoctorAssignedToMr(tx, docId, drSnap.data()!, c.uid) : false;
      if (!assigned) {
        throw new HttpsError("permission-denied", "Only admin or the assigned MR for this doctor can delete settlements.");
      }
    }
    const bookEntryId = str(row.bookEntryId);
    if (bookEntryId) {
      tx.delete(db.doc(`bookEntries/${bookEntryId}`));
    }
    tx.delete(ref);
    writeAuditLog(tx, {
      vouchType: /^cash$/i.test(str(row.mode)) ? "CB" : "BK",
      bookCode: "DRI",
      invoiceNo: id.slice(-6).toUpperCase(),
      docId: id,
      entryType: "Delete",
      partyName: `Dr. ${str(row.doctorName)}`,
      amount: num(row.amount),
      note: str(row.note),
      invDate: row.date,
      userId: c.uid,
      userName: c.name,
    });
  });

  return { deleted: true, id };
});
