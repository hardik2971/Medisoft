import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import { api, auth, db } from "./firebase";

export interface Profile {
  uid: string;
  name: string;
  email: string;
  role: string;
}

interface AuthState {
  user: User | null;
  profile: Profile | null;
  ready: boolean;
  login: (userOrEmail: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const Ctx = createContext<AuthState>(null!);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(
    () =>
      onAuthStateChanged(auth, async (u) => {
        setUser(u);
        if (u) {
          const s = await getDoc(doc(db, "users", u.uid)).catch(() => null);
          const d = s?.data();
          setProfile(d ? { uid: u.uid, name: d.name || "Admin", email: d.email || u.email || "", role: String(d.role || "mr") } : null);
        } else setProfile(null);
        setReady(true);
      }),
    [],
  );

  const login = async (userOrEmail: string, password: string) => {
    let email = userOrEmail.trim();
    if (!email.includes("@")) email = (await api<{ email: string }>("resolveLogin", { username: email })).email;
    const cred = await signInWithEmailAndPassword(auth, email, password);
    const s = await getDoc(doc(db, "users", cred.user.uid));
    const role = String(s.data()?.role || "");
    if (!["admin", "superadmin"].includes(role)) {
      await signOut(auth);
      throw new Error("This panel is for administrators only.");
    }
  };

  return <Ctx.Provider value={{ user, profile, ready, login, logout: () => signOut(auth) }}>{children}</Ctx.Provider>;
}

export const isAdminRole = (r?: string) => r === "admin" || r === "superadmin";
