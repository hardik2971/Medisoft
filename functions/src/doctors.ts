import { FieldValue } from "firebase-admin/firestore";
import { onCall } from "firebase-functions/v2/https";

import { caller, db, HttpsError, istDayKey, num, round2, str, Timestamp, writeAuditLog } from "./common";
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

  const mode = str(d.mode) || "Cash";
  const reference = str(d.reference);
  const note = str(d.note);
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
    const drName = str(dr.name) || doctorId;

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
      ...(settledAgainstFys.length ? { settledAgainstFy: settledAgainstFys[0], settledAgainstFys } : {}),
      billAllocations,
      createdBy: c.uid,
      createdByName: c.name,
      createdAt: FieldValue.serverTimestamp(),
    });

    writeAuditLog(tx, {
      vouchType: /^cash$/i.test(mode) ? "CB" : "BK",
      bookCode: "DRI",
      invoiceNo: outRef.id.slice(-6).toUpperCase(),
      docId: outRef.id,
      entryType: "Add",
      partyName: `Dr. ${drName} (${type === "advance" ? "Advance" : "Incentive Settle"})`,
      amount,
      note: note || mode,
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
    if (!c.isAdmin && str(row.createdBy) !== c.uid) {
      throw new HttpsError("permission-denied", "Only admin or the user who recorded this entry can delete it.");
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
