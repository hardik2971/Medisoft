import { setGlobalOptions } from "firebase-functions/v2";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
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
export { HttpsError, Timestamp };
