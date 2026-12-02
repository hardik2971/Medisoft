import { FieldValue } from "firebase-admin/firestore";
import { onCall } from "firebase-functions/v2/https";

import { auth, caller, db, HttpsError, requireAdmin, str } from "./common";

const ROLES = ["admin", "manager", "mr"];

/** Lets users sign in with their legacy NeoSoft username (e.g. "dakshil"): returns the login email. */
export const resolveLogin = onCall(async (req) => {
  const username = str(req.data?.username).toLowerCase();
  if (!username) throw new HttpsError("invalid-argument", "Username required.");
  const s = await db.collection("users").where("username", "==", username).limit(1).get();
  if (s.empty || s.docs[0].data().active === false) throw new HttpsError("not-found", "Invalid username or password.");
  return { email: s.docs[0].data().email };
});

/** Admin creates a salesman / manager / admin login. */
export const createUser = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const name = str(req.data?.name);
  const username = str(req.data?.username).toLowerCase();
  const email = str(req.data?.email).toLowerCase();
  const password = String(req.data?.password ?? "");
  const role = str(req.data?.role) || "mr";
  if (!name || !username || !email) throw new HttpsError("invalid-argument", "Name, username and email are required.");
  if (password.length < 6) throw new HttpsError("invalid-argument", "Password must be at least 6 characters.");
  if (!ROLES.includes(role)) throw new HttpsError("invalid-argument", "Invalid role.");
  const dup = await db.collection("users").where("username", "==", username).limit(1).get();
  if (!dup.empty) throw new HttpsError("already-exists", "Username already taken.");

  const u = await auth.createUser({ email, password, displayName: name });
  await db.doc(`users/${u.uid}`).set({
    name, username, email, mobile: str(req.data?.mobile), role,
    areaIds: [], companyList: [], active: true,
    createdBy: me.uid, createdAt: FieldValue.serverTimestamp(),
  });
  return { uid: u.uid };
});

/** Admin updates role / areas / active flag. Disabling also disables the Auth account. */
export const updateUser = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const uid = str(req.data?.uid);
  if (!uid) throw new HttpsError("invalid-argument", "uid required.");
  const patch: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
  if (Array.isArray(req.data?.areaIds)) patch.areaIds = req.data.areaIds.map(str);
  if (req.data?.role !== undefined) {
    if (!ROLES.includes(str(req.data.role))) throw new HttpsError("invalid-argument", "Invalid role.");
    patch.role = str(req.data.role);
  }
  if (req.data?.name !== undefined) patch.name = str(req.data.name);
  if (typeof req.data?.active === "boolean") {
    patch.active = req.data.active;
    await auth.updateUser(uid, { disabled: !req.data.active });
  }
  await db.doc(`users/${uid}`).update(patch);
  return { ok: true };
});
