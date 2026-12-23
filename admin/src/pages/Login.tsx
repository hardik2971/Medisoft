import { motion } from "framer-motion";
import { ArrowRight, BarChart3, Database, Eye, EyeOff, Lock, ShieldCheck, User } from "lucide-react";
import { useState } from "react";
import { Navigate } from "react-router-dom";

import { isAdminRole, useAuth } from "../auth";
import { Brand } from "../components/Layout";

export default function Login() {
  const { login, user, profile, ready } = useAuth();
  const [u, setU] = useState("");
  const [p, setP] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (ready && user && isAdminRole(profile?.role)) return <Navigate to="/" replace />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await login(u, p);
    } catch (x: any) {
      const m = String(x?.message ?? x);
      setErr(/invalid|wrong|not-found|credential/i.test(m) ? "Invalid username or password." : m.replace(/^Firebase:\s*/, ""));
    } finally {
      setBusy(false);
    }
  };

  const features = [
    { icon: BarChart3, t: "Live sales & outstanding", d: "₹ figures, trends and salesman performance" },
    { icon: Database, t: "Complete business data", d: "Every table from both Excel backups" },
    { icon: ShieldCheck, t: "Admin-only access", d: "Secured by Firebase Auth and rules" },
  ];

  return (
    <div className="grid min-h-full lg:grid-cols-2">
      <div className="relative hidden overflow-hidden bg-gradient-to-br from-emerald-500 via-teal-500 to-sky-600 p-12 text-white lg:flex lg:flex-col">
        {[0, 1, 2].map((i) => (
          <motion.div key={i} className="absolute rounded-full bg-white/10" style={{ width: 300 + i * 160, height: 300 + i * 160, right: -120 - i * 60, top: -80 - i * 40 }}
            animate={{ scale: [1, 1.06, 1], rotate: [0, 8, 0] }} transition={{ duration: 9 + i * 3, repeat: Infinity, ease: "easeInOut" }} />
        ))}
        <div className="relative inline-flex w-fit items-center gap-3 rounded-2xl bg-white/95 px-4 py-2.5 shadow-lg ring-1 ring-white/50">
          <Brand />
        </div>
        <div className="relative mt-auto">
          <motion.h2 initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }} className="max-w-md text-4xl leading-tight font-extrabold tracking-tight">
            Run Mediport Pharma from one beautiful console.
          </motion.h2>
          <div className="mt-10 space-y-5">
            {features.map((f, i) => (
              <motion.div key={f.t} initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.35 + i * 0.12 }} className="flex items-start gap-4">
                <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/15 backdrop-blur"><f.icon className="size-5" /></div>
                <div>
                  <div className="font-bold">{f.t}</div>
                  <div className="text-sm text-white/75">{f.d}</div>
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-center p-6">
        <motion.form onSubmit={submit} initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }} className="w-full max-w-md">
          <div className="inline-flex items-center gap-3">
            <img src="/mediport.svg" alt="Mediport Pharma Pvt. Ltd." className="h-13 w-auto max-w-[240px] object-contain" />
          </div>
          <h1 className="mt-10 text-3xl font-extrabold tracking-tight">Welcome back</h1>
          <p className="mt-1 text-muted">Sign in with your admin username or email.</p>
          <div className="card mt-8 space-y-4 p-6">
            <div>
              <label className="label">Username or email</label>
              <div className="relative">
                <User className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
                <input className="input pl-9" autoFocus autoComplete="username" value={u} onChange={(e) => setU(e.target.value)} placeholder="admin" required />
              </div>
            </div>
            <div>
              <label className="label">Password</label>
              <div className="relative">
                <Lock className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
                <input className="input px-9" type={show ? "text" : "password"} autoComplete="current-password" value={p} onChange={(e) => setP(e.target.value)} placeholder="••••••••" required />
                <button type="button" onClick={() => setShow(!show)} className="absolute top-1/2 right-3 -translate-y-1/2 text-slate-400 hover:text-ink">
                  {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>
            {err && <motion.div initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: [0, -6, 6, -3, 0] }} className="rounded-xl bg-rose-50 px-3 py-2 text-sm font-medium text-rose-600">{err}</motion.div>}
            <button className="btn-primary w-full py-3" disabled={busy}>
              {busy ? <span className="size-5 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <>Sign in <ArrowRight className="size-4" /></>}
            </button>
          </div>
          <p className="mt-6 text-center text-xs text-muted">Mediport Pharma Pvt. Ltd. · Powered by Medisoft</p>
        </motion.form>
      </div>
    </div>
  );
}
