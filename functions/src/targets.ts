import { FieldPath } from "firebase-admin/firestore";
import { onCall } from "firebase-functions/v2/https";

import { caller, db, HttpsError, num, round2, str, Timestamp } from "./common";

const SOLD = new Set(["billed", "ready", "dispatched", "delivered"]);

export function monthRange(monthKey: string) {
  const [y, m] = monthKey.split("-").map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1) - 5.5 * 3600e3);
  const end = new Date(Date.UTC(y, m, 1) - 5.5 * 3600e3 - 1);
  return { start, end };
}

/** Billed sales (net of returns) per salesman for a month. */
export async function achievedByMr(monthKey: string, mrId?: string) {
  const { start, end } = monthRange(monthKey);
  let q: FirebaseFirestore.Query = db.collection("orders").where("createdAt", ">=", Timestamp.fromDate(start)).where("createdAt", "<=", Timestamp.fromDate(end));
  if (mrId) q = q.where("mrId", "==", mrId);
  const s = await q.get();
  const m = new Map<string, { total: number; bills: number }>();
  s.docs.forEach((d) => {
    const o = d.data();
    if (!SOLD.has(str(o.status))) return;
    const k = str(o.mrId);
    const cur = m.get(k) ?? { total: 0, bills: 0 };
    cur.total += num(o.total);
    if (!o.isReturn) cur.bills++;
    m.set(k, cur);
  });
  return m;
}

/**
 * getTargets({month:"yyyy-MM"}) — monthly sales target set by admin vs billed sales, per salesman.
 * Admin / manager get every salesman; an MR gets only their own row.
 */
export const getTargets = onCall(async (req) => {
  const me = await caller(req);
  const month = str(req.data?.month) || new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) throw new HttpsError("invalid-argument", "month must be yyyy-MM");
  const mrFilter = me.canSeeAll ? undefined : me.uid;
  const [usersS, targetsS, achieved] = await Promise.all([
    mrFilter ? db.collection("users").where(FieldPath.documentId(), "==", mrFilter).get() : db.collection("users").where("role", "==", "mr").get(),
    mrFilter ? db.collection("targets").where("mrId", "==", mrFilter).where("monthKey", "==", month).get() : db.collection("targets").where("monthKey", "==", month).get(),
    achievedByMr(month, mrFilter),
  ]);
  const tMap = new Map(targetsS.docs.map((d) => [str(d.data().mrId), num(d.data().amount)]));
  const rows = usersS.docs
    .filter((u) => u.data().active !== false)
    .map((u) => {
      const target = tMap.get(u.id) ?? 0;
      const a = achieved.get(u.id) ?? { total: 0, bills: 0 };
      return { mrId: u.id, mrName: str(u.data().name), target, achieved: round2(a.total), bills: a.bills, pct: target > 0 ? round2((a.total / target) * 100) : 0 };
    })
    .sort((a, b) => b.target - a.target || b.achieved - a.achieved);
  const target = rows.reduce((s, r) => s + r.target, 0);
  const ach = rows.reduce((s, r) => s + r.achieved, 0);
  return { month, rows, target, achieved: round2(ach), pct: target > 0 ? round2((ach / target) * 100) : 0 };
});
