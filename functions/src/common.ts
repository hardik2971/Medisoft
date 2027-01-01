import { setGlobalOptions } from "firebase-functions/v2";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore, Timestamp, Transaction } from "firebase-admin/firestore";
import { CallableRequest, HttpsError } from "firebase-functions/v2/https";

setGlobalOptions({ region: "asia-south1", maxInstances: 10, invoker: "public" });
initializeApp();
export const db = getFirestore();
export const auth = getAuth();

export type Role = "superadmin" | "admin" | "manager" | "mr";

export interface Caller {
  uid: string;
  name: string;
  role: Role;
  isAdmin: boolean;
  canSeeAll: boolean;
}

/** Loads the calling user's profile; throws if unauthenticated or inactive. */
export async function caller(req: CallableRequest<unknown>): Promise<Caller> {
  if (!req.auth) throw new HttpsError("unauthenticated", "Please sign in.");
  const snap = await db.doc(`users/${req.auth.uid}`).get();
  if (!snap.exists) throw new HttpsError("permission-denied", "No user profile found. Ask an admin to create your account.");
  const u = snap.data()!;
  if (u.active === false) throw new HttpsError("permission-denied", "Your account is disabled.");
  const role = (String(u.role || "mr").toLowerCase()) as Role;
  const isAdmin = role === "admin" || role === "superadmin";
  return { uid: req.auth.uid, name: String(u.name || ""), role, isAdmin, canSeeAll: isAdmin || role === "manager" };
}

export function requireAdmin(c: Caller) {
  if (!c.isAdmin) throw new HttpsError("permission-denied", "Admin access required.");
}

/** Marks the cached Admin Dashboard payload stale (preserving last snapshot for instant SWR paint). */
export async function invalidateAdminDashboardCache(): Promise<void> {
  await db.doc("adminCache/dashboard").set({ stale: true }, { merge: true }).catch(() => {});
}

export const num = (v: unknown, d = 0): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : d;
};
export const str = (v: unknown): string => (v == null ? "" : String(v)).trim();
export const round2 = (n: number) => Math.round(n * 100) / 100;

// ---- India Standard Time helpers (all business days are IST days) ----
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
/** yyyy-MM-dd for the IST calendar day of an instant. */
export function istDayKey(d: Date): string {
  return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}
export const istMonthKey = (d: Date) => istDayKey(d).slice(0, 7);
/** UTC instant of 00:00 IST for the IST day containing `d`. */
export function istStartOfDay(d: Date): Date {
  return new Date(Date.parse(istDayKey(d) + "T00:00:00Z") - IST_OFFSET_MS);
}

export const ts = (d: Date) => Timestamp.fromDate(d);

export type AuditVoucherType = "SL" | "SR" | "PU" | "PR" | "PO" | "CB" | "BK" | "RCP" | "SM";
export type AuditEntryType = "Add" | "Edit" | "Delete";

export interface AuditLogInput {
  vouchType: AuditVoucherType;
  bookCode?: string;
  invoiceNo?: string;
  docId: string;
  entryType: AuditEntryType;
  partyName: string;
  amount: number;
  prevAmount?: number;
  note?: string;
  invDate?: Date | Timestamp;
  userId: string;
  userName: string;
  machineName?: string;
}

/** Appends an immutable audit trail entry for Entry Details & Bill Change Log reports. */
export function writeAuditLog(tx: Transaction, entry: AuditLogInput) {
  const ref = db.collection("auditLogs").doc();
  const invTs = entry.invDate instanceof Timestamp ? entry.invDate : Timestamp.fromDate(entry.invDate ?? new Date());
  const now = new Date();
  tx.set(ref, {
    vouchType: entry.vouchType,
    bookCode: entry.bookCode || entry.vouchType,
    invoiceNo: entry.invoiceNo || entry.docId.slice(-6),
    docId: entry.docId,
    entryType: entry.entryType,
    partyName: entry.partyName,
    amount: round2(entry.amount),
    ...(entry.prevAmount !== undefined ? { prevAmount: round2(entry.prevAmount) } : {}),
    ...(entry.note ? { note: entry.note.slice(0, 240) } : {}),
    invDate: invTs,
    invDateKey: istDayKey(invTs.toDate()),
    entryDate: FieldValue.serverTimestamp(),
    entryDateKey: istDayKey(now),
    userId: entry.userId,
    userName: entry.userName || "Admin",
    machineName: entry.machineName || "Admin Web",
  });
}

/**
 * Returns true if the doctor is assigned to `mrUid` — either directly via `mrId`, via any linked
 * party (`relatedPartyId`, `relatedPartyIds`, or `parties.relatedDoctorId == doctorId`), or (when
 * no party is linked yet) created by `mrUid`.
 */
export async function isDoctorAssignedToMr(
  tx: Transaction,
  doctorId: string,
  drData: Record<string, unknown>,
  mrUid: string,
): Promise<boolean> {
  if (!mrUid) return false;
  if (str(drData.mrId) === mrUid) return true;
  const linkedIds = new Set<string>();
  const primaryPid = str(drData.relatedPartyId);
  if (primaryPid) linkedIds.add(primaryPid);
  if (Array.isArray(drData.relatedPartyIds)) {
    for (const pid of drData.relatedPartyIds) {
      const s = str(pid);
      if (s) linkedIds.add(s);
    }
  }
  const byDoctorSnap = await tx.get(db.collection("parties").where("relatedDoctorId", "==", doctorId));
  const missingIds = [...linkedIds].filter((pid) => !byDoctorSnap.docs.some((d) => d.id === pid));
  const extraSnaps = missingIds.length ? await tx.getAll(...missingIds.map((id) => db.doc(`parties/${id}`))) : [];
  const linkedParties = [...byDoctorSnap.docs, ...extraSnaps].filter((s) => s.exists && s.data()?.active !== false);
  if (linkedParties.some((s) => str(s.data()?.mrId) === mrUid)) return true;
  return linkedParties.length === 0 && str(drData.createdBy) === mrUid;
}

export { HttpsError, Timestamp };
