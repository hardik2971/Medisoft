import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";

// Public web-app config (same project as the MR app; access is enforced by Auth + Firestore rules).
const app = initializeApp({
  apiKey: "AIzaSyAqtvgl_dOD5FNyl1KS6ambulJZbffHisQ",
  appId: "1:765137036575:web:e5ec2aaad627397677fc2a",
  messagingSenderId: "765137036575",
  projectId: "neosoftmedicalinventory",
  authDomain: "neosoftmedicalinventory.firebaseapp.com",
  storageBucket: "neosoftmedicalinventory.firebasestorage.app",
});

export const auth = getAuth(app);
export const db = getFirestore(app);
const functions = getFunctions(app, "asia-south1");

/** Typed wrapper for callable Cloud Functions. */
export async function api<T = Record<string, unknown>>(name: string, data: Record<string, unknown> = {}): Promise<T> {
  const res = await httpsCallable(functions, name, { timeout: 120_000 })(data);
  return res.data as T;
}
