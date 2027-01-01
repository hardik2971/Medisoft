import { FieldValue } from "firebase-admin/firestore";
import { onCall } from "firebase-functions/v2/https";

import { auth, caller, db, HttpsError, requireAdmin, str } from "./common";

const ROLES = ["superadmin", "admin", "manager", "mr"];

function normalizeUsername(raw: unknown): string {
  const username = str(raw).toLowerCase();
  if (!username) throw new HttpsError("invalid-argument", "Username is required.");
  if (/\s/.test(username) || username.includes("@")) {
    throw new HttpsError("invalid-argument", "Username cannot contain spaces or @.");
  }
  return username;
}

function mapAuthError(e: unknown): never {
  if (e instanceof HttpsError) throw e;
  const code = typeof e === "object" && e && "code" in e ? String((e as { code?: unknown }).code) : "";
  const msg = typeof e === "object" && e && "message" in e ? String((e as { message?: unknown }).message) : String(e);
  if (code === "auth/email-already-exists") throw new HttpsError("already-exists", "Email already belongs to another login.");
  if (code === "auth/uid-already-exists") throw new HttpsError("already-exists", "A login already exists for this user.");
  if (code === "auth/invalid-email") throw new HttpsError("invalid-argument", "Invalid email address.");
  if (code === "auth/invalid-password") throw new HttpsError("invalid-argument", "Password must be at least 6 characters.");
  throw new HttpsError("internal", msg || "Authentication error.");
}

/** Lets users sign in with their legacy NeoSoft username (e.g. "dakshil"): returns the login email. */
export const resolveLogin = onCall(async (req) => {
  const username = str(req.data?.username).toLowerCase();
  if (!username) throw new HttpsError("invalid-argument", "Username required.");
  const s = await db.collection("users").where("username", "==", username).limit(1).get();
  if (s.empty || s.docs[0].data().active === false) throw new HttpsError("not-found", "Invalid username or password.");
  const email = str(s.docs[0].data().email);
  if (!email) throw new HttpsError("not-found", "Invalid username or password.");
  return { email };
});

/** Admin creates a salesman / manager / admin login (only superadmin can create superadmin). */
export const createUser = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const name = str(req.data?.name);
  const username = normalizeUsername(req.data?.username);
  const email = str(req.data?.email).toLowerCase() || `${username}@mediport.neosoft.app`;
  const password = String(req.data?.password ?? "");
  const role = str(req.data?.role) || "mr";
  if (!name) throw new HttpsError("invalid-argument", "Name is required.");
  if (password.length < 6) throw new HttpsError("invalid-argument", "Password must be at least 6 characters.");
  if (!ROLES.includes(role)) throw new HttpsError("invalid-argument", "Invalid role.");
  if (role === "superadmin" && me.role !== "superadmin") {
    throw new HttpsError("permission-denied", "Only SuperAdmin can create a SuperAdmin account.");
  }
  const dup = await db.collection("users").where("username", "==", username).limit(1).get();
  if (!dup.empty) throw new HttpsError("already-exists", `Username "${username}" is already taken.`);

  let u;
  try {
    u = await auth.createUser({ email, password, displayName: name });
  } catch (e) {
    mapAuthError(e);
  }
  await db.doc(`users/${u.uid}`).set({
    name, username, email, mobile: str(req.data?.mobile), role,
    commissionPct: Math.max(0, Math.min(100, Number(req.data?.commissionPct) || 0)),
    hasLogin: true, areaIds: [], companyList: [], active: true,
    createdBy: me.uid, createdAt: FieldValue.serverTimestamp(),
  });
  return { uid: u.uid, email };
});

/** Admin updates username, password, email, role, areas, commission or active flag (and creates Auth login if missing). */
export const updateUser = onCall(async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const uid = str(req.data?.uid);
  if (!uid) throw new HttpsError("invalid-argument", "uid required.");

  const userRef = db.doc(`users/${uid}`);
  const userSnap = await userRef.get();
  if (!userSnap.exists) throw new HttpsError("not-found", "User profile not found.");
  const cur = userSnap.data()!;
  if (str(cur.role).toLowerCase() === "superadmin" && me.role !== "superadmin") {
    throw new HttpsError("permission-denied", "Only SuperAdmin can modify a SuperAdmin account.");
  }

  const patch: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
  if (Array.isArray(req.data?.areaIds)) patch.areaIds = req.data.areaIds.map(str);
  if (req.data?.role !== undefined) {
    const nextRole = str(req.data.role);
    if (!ROLES.includes(nextRole)) throw new HttpsError("invalid-argument", "Invalid role.");
    if (nextRole === "superadmin" && me.role !== "superadmin") {
      throw new HttpsError("permission-denied", "Only SuperAdmin can assign the SuperAdmin role.");
    }
    patch.role = nextRole;
  }
  if (req.data?.name !== undefined) {
    const nextName = str(req.data.name);
    if (!nextName) throw new HttpsError("invalid-argument", "Name cannot be empty.");
    patch.name = nextName;
  }
  if (req.data?.mobile !== undefined) patch.mobile = str(req.data.mobile);
  if (req.data?.username !== undefined) {
    const username = normalizeUsername(req.data.username);
    const dup = await db.collection("users").where("username", "==", username).limit(2).get();
    if (dup.docs.some((d) => d.id !== uid)) {
      throw new HttpsError("already-exists", `Username "${username}" is already taken.`);
    }
    patch.username = username;
  }
  if (req.data?.commissionPct !== undefined) {
    const pct = Number(req.data.commissionPct);
    if (Number.isFinite(pct) && pct >= 0 && pct <= 100) patch.commissionPct = Math.round(pct * 100) / 100;
  }
  if (typeof req.data?.active === "boolean") patch.active = req.data.active;

  const nextPassword = req.data?.password !== undefined ? String(req.data.password) : "";
  if (req.data?.password !== undefined && nextPassword.length > 0 && nextPassword.length < 6) {
    throw new HttpsError("invalid-argument", "Password must be at least 6 characters.");
  }
  const reqEmail = req.data?.email !== undefined ? str(req.data.email).toLowerCase() : undefined;
  if (reqEmail !== undefined && reqEmail) patch.email = reqEmail;

  let existingAuth = null;
  try {
    existingAuth = await auth.getUser(uid);
  } catch (e: unknown) {
    const code = typeof e === "object" && e && "code" in e ? String((e as { code?: unknown }).code) : "";
    if (code !== "auth/user-not-found") mapAuthError(e);
  }

  try {
    if (existingAuth) {
      const authPatch: { displayName?: string; email?: string; password?: string; disabled?: boolean } = {};
      if (patch.name !== undefined) authPatch.displayName = str(patch.name);
      if (reqEmail && reqEmail !== existingAuth.email) authPatch.email = reqEmail;
      if (nextPassword) authPatch.password = nextPassword;
      if (typeof req.data?.active === "boolean") authPatch.disabled = !req.data.active;
      if (Object.keys(authPatch).length > 0) await auth.updateUser(uid, authPatch);
      patch.hasLogin = true;
      if (!str(cur.email) && (reqEmail || existingAuth.email)) patch.email = reqEmail || existingAuth.email;
    } else if (nextPassword) {
      const targetUsername = str(patch.username ?? cur.username).toLowerCase();
      const targetEmail = (reqEmail || str(cur.email).toLowerCase() || `${targetUsername || uid}@mediport.neosoft.app`);
      await auth.createUser({
        uid,
        email: targetEmail,
        password: nextPassword,
        displayName: str(patch.name ?? cur.name),
        disabled: typeof req.data?.active === "boolean" ? !req.data.active : cur.active === false,
      });
      patch.email = targetEmail;
      patch.hasLogin = true;
    }
  } catch (e) {
    mapAuthError(e);
  }

  await userRef.update(patch);
  return { ok: true, hasLogin: Boolean(patch.hasLogin ?? cur.hasLogin) };
});
