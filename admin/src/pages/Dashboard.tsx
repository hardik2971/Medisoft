import { motion } from "framer-motion";
import {
  ArrowRight, BadgeIndianRupee, CalendarDays, Database, HandCoins, Package, RefreshCw, Receipt, RotateCcw, Stethoscope, Store, TrendingUp, UserCog, Wallet,
} from "lucide-react";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Line, Pie, PieChart, PolarAngleAxis, RadialBar, RadialBarChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";

import { useAuth } from "../auth";
import { Badge, Card, ChartCard, ErrorBox, Skeleton, StatCard, statusColor } from "../components/ui";
import { api, db } from "../firebase";
import { consumeDashboardDirty } from "../lib/data";
import { fmtDate, fmtDateTime, fmtExpiry, inr, inrShort, monthLabel, num } from "../lib/format";
import { ALL_NAV } from "../nav";

type NV = { name: string; value: number };
interface MrPerfRow { mrName: string; sales: number; returns: number; netSales: number; receipts: number; invoices: number; outstanding?: number; collectionPct: number }
interface Dash {
  kpis: Record<string, number>;
  monthly: { month: string; sales: number; receipts: number; invoices: number }[];
  daily: { day: string; sales: number }[];
  salesmen: NV[]; areas: NV[]; products: (NV & { qty: number })[]; outstandingBySalesman: (NV & { parties?: number })[]; weekday: NV[]; categories: NV[];
  mrMonthly?: { months: string[]; byMonth: Record<string, MrPerfRow[]> };
  mrYearly?: MrPerfRow[];
  lowStock: (NV & { company: string })[]; topDue: (NV & { area: string; mr: string })[];
  recent: { id: string; no: string; party: string; mr: string; total: number; status: string; date: string }[];
  databases: { id: string; name: string; tables: number; rows: number }[];
  inventory?: Record<string, number>;
  expiryList?: { name: string; batch: string; expiry: string; stock: number }[];
  orderFlow?: NV[];
  computedAt: number; cached: boolean;
}

const PALETTE = ["#10b981", "#0ea5e9", "#8b5cf6", "#f59e0b", "#f43f5e", "#14b8a6", "#6366f1", "#ec4899", "#84cc16", "#06b6d4", "#a855f7", "#f97316"];
const tip = { contentStyle: { borderRadius: 12, border: "1px solid #e2e8f0", boxShadow: "0 10px 30px -10px rgb(15 23 42 / .2)", fontSize: 12 }, cursor: { fill: "rgb(16 185 129 / 0.06)" } };
const money = (v: unknown) => inrShort(v as number);

const CACHE_TTL_MS = 10 * 60 * 1000;
let dashMem: { uid: string; dash: Dash } | null = null;

export default function Dashboard() {
  const { user } = useAuth();
  const uid = user?.uid ?? "";
  const [d, setD] = useState<Dash | null>(() => (dashMem && dashMem.uid === uid ? dashMem.dash : null));
  const [partyTally, setPartyTally] = useState<{ openingBalance: number; journalAdjustment: number; creditAdvance: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mrMonth, setMrMonth] = useState<string>(() => (dashMem && dashMem.uid === uid ? (dashMem.dash.mrMonthly?.months?.[0] ?? "") : ""));
  const nav = useNavigate();

  const applyDash = useCallback(async (dash: Dash) => {
    if (uid) dashMem = { uid, dash };
    setD(dash);
    if (dash.mrMonthly?.months?.length) {
      setMrMonth((cur) => (cur && dash.mrMonthly!.months.includes(cur) ? cur : dash.mrMonthly!.months[0]));
    }
    if (dash.kpis?.openingBalance === undefined) {
      const snap = await getDocs(collection(db, "parties"));
      let openingBalance = 0, journalAdjustment = 0, creditAdvance = 0;
      for (const docSnap of snap.docs) {
        const p = docSnap.data();
        openingBalance += Number(p.openingBalance) || 0;
        journalAdjustment += Number(p.journalAdjustment) || 0;
        if (p.active !== false && (Number(p.outstanding) || 0) < 0) creditAdvance += -(Number(p.outstanding) || 0);
      }
      setPartyTally({ openingBalance, journalAdjustment, creditAdvance });
    }
  }, [uid]);

  const load = useCallback(async (force = false) => {
    setBusy(true);
    setErr(null);
    try {
      // 1. On initial non-forced load, read adminCache/dashboard directly (~150ms) so UI paints immediately.
      if (!force) {
        try {
          const snap = await getDoc(doc(db, "adminCache", "dashboard"));
          const cData = snap.data();
          const at = cData?.computedAt?.toMillis?.() ?? 0;
          if (snap.exists() && cData?.payload) {
            await applyDash({ ...(cData.payload as Dash), computedAt: at || Date.now(), cached: true });
            // If still fresh and not marked stale, skip calling the Cloud Function completely.
            if (!cData.stale && Date.now() - at < CACHE_TTL_MS) {
              return;
            }
          }
        } catch {
          // Fall through cleanly to callable if direct cache read fails.
        }
      }
      const dash = await api<Dash>("getAdminDashboard", { force: force || undefined });
      await applyDash(dash);
    } catch (e: any) {
      setErr(e.message ?? String(e));
    } finally {
      setBusy(false);
    }
  }, [applyDash]);
  useEffect(() => {
    void load(consumeDashboardDirty());
    const onChanged = () => void load(true);
    window.addEventListener("data-changed", onChanged);
    return () => window.removeEventListener("data-changed", onChanged);
  }, [load]);

  const hour = new Date().getHours();
  const greet = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const k = d?.kpis ?? {};
  const openingBal = k.openingBalance ?? partyTally?.openingBalance;
  const journalAdj = k.journalAdjustment ?? partyTally?.journalAdjustment ?? 0;
  const creditAdv = k.creditAdvance ?? partyTally?.creditAdvance ?? 0;
  const netClosing = Math.round((k.outstanding ?? 0) - creditAdv);
  const collectionPct = k.fySales ? Math.min(100, Math.round((k.receipts / k.fySales) * 100)) : 0;

  return (
    <div className="space-y-3">
      {/* Hero */}
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}
        className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-emerald-500 via-teal-500 to-sky-600 p-3.5 text-white shadow-[0_18px_40px_-20px_rgb(14_165_233/0.55)] lg:px-5 lg:py-4">
        <motion.div className="absolute -top-24 -right-16 size-64 rounded-full bg-white/10" animate={{ scale: [1, 1.08, 1] }} transition={{ duration: 8, repeat: Infinity }} />
        <motion.div className="absolute -bottom-32 left-1/3 size-56 rounded-full bg-white/10" animate={{ scale: [1, 1.12, 1] }} transition={{ duration: 10, repeat: Infinity }} />
        <div className="relative space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-white/85">{greet} 👋 · {new Date().toLocaleDateString("en-IN", { weekday: "long" })} · {fmtDate(new Date())}</div>
            <div className="flex items-center gap-2">
              {d && <span className="text-[11px] text-white/80">Updated {fmtDateTime(d.computedAt)}</span>}
              <button onClick={() => load(true)} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg border border-white/30 bg-white/15 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur transition hover:bg-white/25 disabled:opacity-60">
                <RefreshCw className={busy ? "size-3 animate-spin" : "size-3"} /> Refresh
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-medium uppercase tracking-wider text-white/75">Net sales this financial year</div>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <div className="text-2xl font-extrabold tracking-tight tabular-nums lg:text-3xl">{d ? inrShort(k.fySales) : "—"}</div>
                {d && (
                  <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold text-white/95 backdrop-blur tabular-nums">
                    Total sale {inrShort((k.fySales ?? 0) + (k.returns ?? 0))} − Sale return {inrShort(k.returns)}
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-3 divide-x divide-white/20 rounded-xl border border-white/20 bg-white/15 px-1 py-1.5 backdrop-blur">
              <div className="px-3">
                <div className="text-[10px] font-medium text-white/75">This month</div>
                <div className="text-sm font-extrabold tabular-nums">{d ? inrShort(k.monthSales) : "—"}</div>
              </div>
              <div className="px-3">
                <div className="text-[10px] font-medium text-white/75">Invoices</div>
                <div className="text-sm font-extrabold tabular-nums">{d ? num(k.invoices) : "—"}</div>
              </div>
              <div className="px-3">
                <div className="text-[10px] font-medium text-white/75">Avg bill</div>
                <div className="text-sm font-extrabold tabular-nums">{d ? inrShort(k.avgInvoice) : "—"}</div>
              </div>
            </div>
          </div>
        </div>
      </motion.div>

      {err && <ErrorBox error={err} />}

      {/* FY Receivable Reconciliation strip */}
      {d && openingBal !== undefined && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3.5 py-2 text-xs shadow-sm">
          <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-600 tabular-nums">
            <span className="font-bold text-slate-800">FY Tally:</span>
            <span>Opening <strong className="text-slate-900">{inrShort(openingBal)}</strong></span>
            <span className="text-slate-400">+</span>
            <span>Net Sales <strong className="text-emerald-700">{inrShort(k.fySales)}</strong></span>
            <span className="text-slate-400">−</span>
            <span>Receipts <strong className="text-sky-700">{inrShort(k.receipts)}</strong></span>
            {journalAdj !== 0 && (
              <>
                <span className="text-slate-400">{journalAdj < 0 ? "−" : "+"}</span>
                <span>Journal <strong className="text-amber-700">{inrShort(Math.abs(journalAdj))}</strong></span>
              </>
            )}
            <span className="text-slate-400">=</span>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 font-bold text-slate-900">Net Closing {inrShort(netClosing)}</span>
          </div>
          {creditAdv > 0 && (
            <div className="text-[11px] font-medium text-slate-500 tabular-nums">
              + Advance/Credit <strong className="text-slate-700">{inrShort(creditAdv)}</strong> = Receivable <strong className="text-rose-600">{inrShort(k.outstanding)}</strong>
            </div>
          )}
        </div>
      )}

      {/* KPI grid */}
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-6">
        {!d
          ? Array.from({ length: 12 }).map((_, i) => <Skeleton key={i} className="h-[88px]" />)
          : [
              <StatCard key="a" label="Outstanding" value={k.outstanding} money icon={Wallet} tone="rose" hint={`${num(k.dueParties)} parties due`} onClick={() => nav("/outstanding")} delay={0.02} />,
              <StatCard key="b" label="Receipts (FY)" value={k.receipts} money icon={HandCoins} tone="emerald" hint={`${collectionPct}% of sales collected`} onClick={() => nav("/receipts")} delay={0.05} />,
              <StatCard key="c" label="Today's sales" value={k.todaySales} money icon={BadgeIndianRupee} tone="sky" onClick={() => nav("/invoices")} delay={0.08} />,
              <StatCard key="d" label="Sales returns" value={k.returns} money icon={RotateCcw} tone="amber" onClick={() => nav("/invoices")} delay={0.11} />,
              <StatCard key="e" label="Stock value (PTR)" value={k.stockValue} money icon={Package} tone="violet" onClick={() => nav("/products")} delay={0.14} />,
              <StatCard key="f" label="Pending orders" value={k.pending} icon={Receipt} tone="slate" onClick={() => nav("/invoices")} delay={0.17} />,
              <StatCard key="g" label="Parties" value={k.parties} icon={Store} tone="emerald" onClick={() => nav("/parties")} delay={0.2} />,
              <StatCard key="h" label="Products" value={k.products} icon={Package} tone="sky" onClick={() => nav("/products")} delay={0.23} />,
              <StatCard key="i" label="Doctors" value={k.doctors} icon={Stethoscope} tone="violet" onClick={() => nav("/doctors")} delay={0.26} />,
              <StatCard key="j" label="Salesmen" value={k.salesmen} icon={UserCog} tone="amber" onClick={() => nav("/team")} delay={0.29} />,
              <StatCard key="k" label="Areas" value={k.areas} icon={CalendarDays} tone="rose" onClick={() => nav("/areas")} delay={0.32} />,
              <StatCard key="l" label="Doctor visits" value={k.visits} icon={TrendingUp} tone="emerald" hint="Logged from MR app" delay={0.35} />,
            ]}
      </div>

      {d?.inventory && (
        <div className="grid gap-4 xl:grid-cols-3">
          <ChartCard title="Sales target" subtitle="This month · billed vs target" delay={0.05} action={<Link to="/targets" className="text-xs font-bold text-brand-700">Set targets →</Link>}>
            <div className="flex items-center gap-5 py-2">
              <div className="relative size-32">
                <svg viewBox="0 0 120 120" className="size-32 -rotate-90"><circle cx="60" cy="60" r="50" fill="none" stroke="#eef2f7" strokeWidth="14" />
                  <motion.circle cx="60" cy="60" r="50" fill="none" stroke="url(#tg)" strokeWidth="14" strokeLinecap="round" strokeDasharray={314} initial={{ strokeDashoffset: 314 }} animate={{ strokeDashoffset: 314 - (314 * Math.min(100, d.inventory.targetPct)) / 100 }} transition={{ duration: 1.2 }} />
                  <defs><linearGradient id="tg"><stop offset="0%" stopColor="#10b981" /><stop offset="100%" stopColor="#0ea5e9" /></linearGradient></defs></svg>
                <div className="absolute inset-0 grid place-items-center text-center"><div><div className="text-2xl font-extrabold">{d.inventory.target ? `${Math.round(d.inventory.targetPct)}%` : "—"}</div><div className="text-[10px] text-muted">achieved</div></div></div>
              </div>
              <div className="space-y-2 text-sm">
                <div><div className="text-xs text-muted">Achieved</div><div className="text-lg font-extrabold">{inrShort(d.inventory.targetAchieved)}</div></div>
                <div><div className="text-xs text-muted">Target</div><div className="text-lg font-extrabold">{d.inventory.target ? inrShort(d.inventory.target) : "Not set"}</div></div>
              </div>
            </div>
          </ChartCard>
          <ChartCard title="Order flow" subtitle="App orders: placed → bill → ready → dispatch → deliver" delay={0.1} action={<Link to="/invoices" className="text-xs font-bold text-brand-700">Open →</Link>}>
            <div className="space-y-2.5 pt-1">
              {(d.orderFlow ?? []).map((f, i) => {
                const max = Math.max(1, ...(d.orderFlow ?? []).map((x) => x.value));
                return (
                  <div key={f.name} className="flex items-center gap-3 text-sm">
                    <span className="w-28 text-xs font-semibold text-muted capitalize">{f.name === "pending" ? "Order placed" : f.name === "ready" ? "Product ready" : f.name}</span>
                    <div className="h-6 flex-1 overflow-hidden rounded-lg bg-slate-100"><motion.div className="h-full rounded-lg" style={{ background: PALETTE[i] }} initial={{ width: 0 }} animate={{ width: `${(f.value / max) * 100}%` }} transition={{ duration: 0.8, delay: i * 0.08 }} /></div>
                    <b className="w-8 text-right tabular-nums">{f.value}</b>
                  </div>
                );
              })}
            </div>
          </ChartCard>
          <ChartCard title="Needs attention" subtitle="Stock, purchase and approvals" delay={0.15}>
            <div className="grid grid-cols-2 gap-2">
              {[
                { l: "Near expiry (6 m)", v: num(d.inventory.nearExpiryBatches), s: inrShort(d.inventory.nearExpiryValue), to: "/expiry", c: "bg-amber-50 text-amber-800" },
                { l: "Expired in stock", v: num(d.inventory.expiredBatches), s: inrShort(d.inventory.expiredValue), to: "/expiry", c: "bg-rose-50 text-rose-800" },
                { l: "Price alerts", v: num(d.inventory.priceAlerts), s: "to accept", to: "/price-alerts", c: "bg-violet-50 text-violet-800" },
                { l: "Party approvals", v: num(d.inventory.pendingApprovals), s: "awaiting", to: "/parties?approval=pending", c: "bg-sky-50 text-sky-800" },
                { l: "Purchases (month)", v: inrShort(d.inventory.monthPurchases), s: `${d.inventory.purchaseBills} bills`, to: "/purchases", c: "bg-slate-50 text-slate-800" },
                { l: "Office expense (month)", v: inrShort(d.inventory.expenseOut), s: `+${inrShort(d.inventory.expenseIn)} receipts`, to: "/expenses", c: "bg-slate-50 text-slate-800" },
              ].map((x) => (
                <Link key={x.l} to={x.to} className={`rounded-xl p-3 transition hover:-translate-y-0.5 hover:shadow-md ${x.c}`}>
                  <div className="text-[11px] font-semibold opacity-80">{x.l}</div><div className="text-lg font-extrabold">{x.v}</div><div className="text-[11px] opacity-70">{x.s}</div>
                </Link>
              ))}
            </div>
          </ChartCard>
        </div>
      )}
      {!!d?.expiryList?.length && (
        <Card className="p-5" delay={0.1}>
          <div className="mb-3 flex items-center justify-between"><div className="font-bold">Expiring soonest</div><Link to="/expiry" className="text-xs font-bold text-brand-700">All near-expiry →</Link></div>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {d.expiryList.map((b) => (
              <div key={b.name + b.batch} className="rounded-xl border border-amber-100 bg-amber-50/50 px-3 py-2.5"><div className="truncate text-sm font-bold">{b.name}</div><div className="text-xs text-muted">Batch {b.batch} · <b className="text-amber-700">Exp {fmtExpiry(b.expiry)}</b> · {num(b.stock)} units</div></div>
            ))}
          </div>
        </Card>
      )}

      {d && (
        <>
          <div className="grid gap-4 xl:grid-cols-3">
            <ChartCard title="Sales vs receipts" subtitle="Month-wise, last 12 months" className="xl:col-span-2" delay={0.1}>
              <ResponsiveContainer width="100%" height={300}>
                <AreaChart data={d.monthly.map((m) => ({ ...m, label: monthLabel(m.month) }))} margin={{ left: 0, right: 8, top: 8 }}>
                  <defs>
                    <linearGradient id="gs" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#10b981" stopOpacity={0.35} /><stop offset="100%" stopColor="#10b981" stopOpacity={0} /></linearGradient>
                    <linearGradient id="gr" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#0ea5e9" stopOpacity={0.3} /><stop offset="100%" stopColor="#0ea5e9" stopOpacity={0} /></linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="4 4" stroke="#eef2f7" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 12, fill: "#64748b" }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={money} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={90} />
                  <Tooltip {...tip} formatter={(v) => inr(v as number)} />
                  <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                  <Area type="monotone" name="Sales" dataKey="sales" stroke="#10b981" strokeWidth={3} fill="url(#gs)" animationDuration={1400} />
                  <Area type="monotone" name="Receipts" dataKey="receipts" stroke="#0ea5e9" strokeWidth={3} fill="url(#gr)" animationDuration={1600} />
                </AreaChart>
              </ResponsiveContainer>
            </ChartCard>

            <ChartCard title="Collection efficiency" subtitle="Receipts ÷ sales this FY" delay={0.15}>
              <div className="relative">
                <ResponsiveContainer width="100%" height={220}>
                  <RadialBarChart innerRadius="72%" outerRadius="100%" startAngle={220} endAngle={-40} data={[{ value: collectionPct, fill: "url(#rg)" }]}>
                    <defs><linearGradient id="rg" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stopColor="#10b981" /><stop offset="100%" stopColor="#0ea5e9" /></linearGradient></defs>
                    <PolarAngleAxis type="number" domain={[0, 100]} tick={false} />
                    <RadialBar dataKey="value" cornerRadius={20} background={{ fill: "#eef2f7" }} animationDuration={1600} />
                  </RadialBarChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 grid place-items-center">
                  <div className="text-center">
                    <div className="text-4xl font-extrabold">{collectionPct}%</div>
                    <div className="text-xs text-muted">collected</div>
                  </div>
                </div>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-3 text-center">
                <div className="rounded-xl bg-emerald-50 p-3"><div className="text-xs text-emerald-700">Receipts</div><div className="font-extrabold">{inrShort(k.receipts)}</div></div>
                <div className="rounded-xl bg-rose-50 p-3"><div className="text-xs text-rose-700">Outstanding</div><div className="font-extrabold">{inrShort(k.outstanding)}</div></div>
              </div>
            </ChartCard>
          </div>

          <ChartCard title="Daily sales" subtitle="Last 30 billing days" delay={0.1}>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={d.daily.map((x) => ({ ...x, label: fmtDate(x.day) }))}>
                <defs><linearGradient id="gd" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#10b981" /><stop offset="100%" stopColor="#0ea5e9" /></linearGradient></defs>
                <CartesianGrid strokeDasharray="4 4" stroke="#eef2f7" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={money} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={90} />
                <Tooltip {...tip} formatter={(v) => inr(v as number)} />
                <Bar dataKey="sales" name="Sales" fill="url(#gd)" radius={[8, 8, 0, 0]} animationDuration={1200} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          <div className="grid gap-4 lg:grid-cols-2">
            <ChartCard
              title="MR Sale & Payment Receive — Month-wise"
              subtitle={mrMonth ? `${monthLabel(mrMonth)} · Net sale & payment collection` : "Select month"}
              delay={0.08}
              action={
                !!d.mrMonthly?.months?.length && (
                  <select
                    aria-label="Select month for MR summary"
                    value={mrMonth || d.mrMonthly.months[0]}
                    onChange={(e) => setMrMonth(e.target.value)}
                    className="input h-8 w-auto bg-white py-1 text-xs font-bold"
                  >
                    {d.mrMonthly.months.map((m) => (
                      <option key={m} value={m}>{monthLabel(m)}</option>
                    ))}
                  </select>
                )
              }
            >
              {(() => {
                const activeMk = mrMonth || d.mrMonthly?.months?.[0] || "";
                const mRows = (activeMk && d.mrMonthly?.byMonth?.[activeMk]) || [];
                const totSale = mRows.reduce((s, r) => s + r.netSales, 0);
                const totRec = mRows.reduce((s, r) => s + r.receipts, 0);
                const totBills = mRows.reduce((s, r) => s + r.invoices, 0);
                const totPct = totSale > 0 ? Math.round((totRec / totSale) * 100) : 0;
                return (
                  <div className="max-h-80 overflow-auto rounded-xl border border-line bg-white">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 bg-slate-50 text-[11px] text-muted">
                        <tr>
                          <th className="px-3 py-2 text-left font-bold">Salesman (MR)</th>
                          <th className="px-2 py-2 text-right font-bold">Bills</th>
                          <th className="px-3 py-2 text-right font-bold">Sale (Excl. GST)</th>
                          <th className="px-3 py-2 text-right font-bold">Payment Receive</th>
                          <th className="px-3 py-2 text-right font-bold">Coll %</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {mRows.length === 0 ? (
                          <tr><td colSpan={5} className="px-3 py-6 text-center text-muted">No MR sales or receipts in this month</td></tr>
                        ) : mRows.map((r) => (
                          <tr key={r.mrName} className="hover:bg-slate-50/70">
                            <td className="px-3 py-2 font-semibold text-ink">{r.mrName}</td>
                            <td className="px-2 py-2 text-right text-muted tabular-nums">{num(r.invoices)}</td>
                            <td className="px-3 py-2 text-right font-bold text-ink tabular-nums">{inrShort(r.netSales)}</td>
                            <td className="px-3 py-2 text-right font-bold text-emerald-700 tabular-nums">{inrShort(r.receipts)}</td>
                            <td className="px-3 py-2 text-right font-semibold text-sky-700 tabular-nums">{r.collectionPct}%</td>
                          </tr>
                        ))}
                      </tbody>
                      {mRows.length > 0 && (
                        <tfoot className="border-t border-line bg-slate-50 font-extrabold text-ink">
                          <tr>
                            <td className="px-3 py-2">Total ({mRows.length} MRs)</td>
                            <td className="px-2 py-2 text-right tabular-nums">{num(totBills)}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{inrShort(totSale)}</td>
                            <td className="px-3 py-2 text-right text-emerald-700 tabular-nums">{inrShort(totRec)}</td>
                            <td className="px-3 py-2 text-right text-sky-700 tabular-nums">{totPct}%</td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                );
              })()}
            </ChartCard>

            <ChartCard title="MR Sale & Payment Receive — Year-wise (FY)" subtitle="Full FY sales (Excl. GST), receipts & outstanding per salesman" delay={0.12}>
              {(() => {
                const yRows = d.mrYearly ?? [];
                const totSale = yRows.reduce((s, r) => s + r.netSales, 0);
                const totRec = yRows.reduce((s, r) => s + r.receipts, 0);
                const totOs = yRows.reduce((s, r) => s + (r.outstanding ?? 0), 0);
                const totBills = yRows.reduce((s, r) => s + r.invoices, 0);
                const totPct = totSale > 0 ? Math.round((totRec / totSale) * 100) : 0;
                return (
                  <div className="max-h-80 overflow-auto rounded-xl border border-line bg-white">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 bg-slate-50 text-[11px] text-muted">
                        <tr>
                          <th className="px-3 py-2 text-left font-bold">Salesman (MR)</th>
                          <th className="px-2 py-2 text-right font-bold">Bills</th>
                          <th className="px-2.5 py-2 text-right font-bold">FY Sale (Excl. GST)</th>
                          <th className="px-2.5 py-2 text-right font-bold">Payment Receive</th>
                          <th className="px-2 py-2 text-right font-bold">Coll %</th>
                          <th className="px-3 py-2 text-right font-bold">Outstanding</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {yRows.length === 0 ? (
                          <tr><td colSpan={6} className="px-3 py-6 text-center text-muted">No FY salesman data yet</td></tr>
                        ) : yRows.map((r) => (
                          <tr key={r.mrName} className="hover:bg-slate-50/70">
                            <td className="px-3 py-2 font-semibold text-ink">{r.mrName}</td>
                            <td className="px-2 py-2 text-right text-muted tabular-nums">{num(r.invoices)}</td>
                            <td className="px-2.5 py-2 text-right font-bold text-ink tabular-nums">{inrShort(r.netSales)}</td>
                            <td className="px-2.5 py-2 text-right font-bold text-emerald-700 tabular-nums">{inrShort(r.receipts)}</td>
                            <td className="px-2 py-2 text-right font-semibold text-sky-700 tabular-nums">{r.collectionPct}%</td>
                            <td className="px-3 py-2 text-right font-bold text-rose-600 tabular-nums">{inrShort(r.outstanding ?? 0)}</td>
                          </tr>
                        ))}
                      </tbody>
                      {yRows.length > 0 && (
                        <tfoot className="border-t border-line bg-slate-50 font-extrabold text-ink">
                          <tr>
                            <td className="px-3 py-2">Total ({yRows.length} MRs)</td>
                            <td className="px-2 py-2 text-right tabular-nums">{num(totBills)}</td>
                            <td className="px-2.5 py-2 text-right tabular-nums">{inrShort(totSale)}</td>
                            <td className="px-2.5 py-2 text-right text-emerald-700 tabular-nums">{inrShort(totRec)}</td>
                            <td className="px-2 py-2 text-right text-sky-700 tabular-nums">{totPct}%</td>
                            <td className="px-3 py-2 text-right text-rose-600 tabular-nums">{inrShort(totOs)}</td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                );
              })()}
            </ChartCard>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <ChartCard title="Salesman performance" subtitle="Sales this FY" delay={0.1}>
              {(() => {
                const totSales = d.salesmen.reduce((s, x) => s + x.value, 0);
                return (
                  <div className="max-h-80 overflow-auto rounded-xl border border-line bg-white">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 bg-slate-50 text-[11px] text-muted">
                        <tr>
                          <th className="px-3 py-2 text-left font-bold">#</th>
                          <th className="px-3 py-2 text-left font-bold">Salesman</th>
                          <th className="px-3 py-2 text-right font-bold">Share</th>
                          <th className="px-3 py-2 text-right font-bold">FY Sales</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {d.salesmen.length === 0 ? (
                          <tr><td colSpan={4} className="px-3 py-6 text-center text-muted">No salesman sales yet</td></tr>
                        ) : d.salesmen.map((r, i) => {
                          const share = totSales > 0 ? Math.round((r.value / totSales) * 100) : 0;
                          return (
                            <tr key={r.name} className="hover:bg-slate-50/70">
                              <td className="px-3 py-2 font-bold text-slate-400 tabular-nums">{i + 1}</td>
                              <td className="px-3 py-2 font-semibold text-ink">{r.name}</td>
                              <td className="px-3 py-2 text-right text-muted tabular-nums">{share}%</td>
                              <td className="px-3 py-2 text-right font-bold text-emerald-700 tabular-nums">{inrShort(r.value)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                      {d.salesmen.length > 0 && (
                        <tfoot className="border-t border-line bg-slate-50 font-extrabold text-ink">
                          <tr>
                            <td colSpan={2} className="px-3 py-2">Total ({d.salesmen.length} MRs)</td>
                            <td className="px-3 py-2 text-right tabular-nums">100%</td>
                            <td className="px-3 py-2 text-right text-emerald-700 tabular-nums">{inrShort(totSales)}</td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                );
              })()}
            </ChartCard>

            <ChartCard title="Outstanding by salesman" subtitle={`${inrShort(k.outstanding)} across ${num(k.dueParties)} parties`} delay={0.15}
              action={<Link to="/outstanding" className="text-xs font-bold text-brand-600 hover:underline">Details →</Link>}>
              {(() => {
                const totOs = d.outstandingBySalesman.reduce((s, x) => s + x.value, 0);
                const totDueP = d.outstandingBySalesman.reduce((s, x) => s + (x.parties ?? 0), 0);
                return (
                  <div className="max-h-80 overflow-auto rounded-xl border border-line bg-white">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 bg-slate-50 text-[11px] text-muted">
                        <tr>
                          <th className="px-3 py-2 text-left font-bold">#</th>
                          <th className="px-3 py-2 text-left font-bold">Salesman</th>
                          <th className="px-2 py-2 text-right font-bold">Parties</th>
                          <th className="px-2 py-2 text-right font-bold">Share</th>
                          <th className="px-3 py-2 text-right font-bold">Outstanding</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {d.outstandingBySalesman.length === 0 ? (
                          <tr><td colSpan={5} className="px-3 py-6 text-center text-muted">No pending outstanding</td></tr>
                        ) : d.outstandingBySalesman.map((r, i) => {
                          const share = totOs > 0 ? Math.round((r.value / totOs) * 100) : 0;
                          return (
                            <tr key={r.name} className="hover:bg-slate-50/70">
                              <td className="px-3 py-2 font-bold text-slate-400 tabular-nums">{i + 1}</td>
                              <td className="px-3 py-2 font-semibold text-ink">{r.name}</td>
                              <td className="px-2 py-2 text-right text-muted tabular-nums">{r.parties ?? "—"}</td>
                              <td className="px-2 py-2 text-right text-muted tabular-nums">{share}%</td>
                              <td className="px-3 py-2 text-right font-bold text-rose-600 tabular-nums">{inrShort(r.value)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                      {d.outstandingBySalesman.length > 0 && (
                        <tfoot className="border-t border-line bg-slate-50 font-extrabold text-ink">
                          <tr>
                            <td colSpan={2} className="px-3 py-2">Total ({d.outstandingBySalesman.length} MRs)</td>
                            <td className="px-2 py-2 text-right tabular-nums">{totDueP > 0 ? num(totDueP) : num(k.dueParties)}</td>
                            <td className="px-2 py-2 text-right tabular-nums">100%</td>
                            <td className="px-3 py-2 text-right text-rose-600 tabular-nums">{inrShort(totOs)}</td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                );
              })()}
            </ChartCard>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <ChartCard title="Top 10 products" subtitle="By sales value" className="lg:col-span-2" delay={0.1}>
              <div className="space-y-3">
                {d.products.map((p, i) => {
                  const pct = (p.value / (d.products[0]?.value || 1)) * 100;
                  return (
                    <div key={p.name}>
                      <div className="mb-1 flex items-center justify-between text-sm">
                        <span className="font-semibold"><span className="mr-2 text-slate-400">#{i + 1}</span>{p.name}</span>
                        <span className="font-bold tabular-nums">{inrShort(p.value)} <span className="font-medium text-muted">· {num(p.qty)} qty</span></span>
                      </div>
                      <div className="h-2.5 overflow-hidden rounded-full bg-slate-100">
                        <motion.div className="h-full rounded-full" style={{ background: `linear-gradient(90deg, ${PALETTE[i % PALETTE.length]}, ${PALETTE[(i + 1) % PALETTE.length]})` }}
                          initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 1.1, delay: 0.2 + i * 0.06, ease: [0.22, 1, 0.36, 1] }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </ChartCard>
            <ChartCard title="Sales by weekday" subtitle="Which days bill the most" delay={0.15}>
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={d.weekday}>
                  <CartesianGrid strokeDasharray="4 4" stroke="#eef2f7" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 12, fill: "#64748b" }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={money} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={88} />
                  <Tooltip {...tip} formatter={(v) => inr(v as number)} />
                  <Bar dataKey="value" name="Sales" radius={[8, 8, 0, 0]} animationDuration={1200}>
                    {d.weekday.map((_, i) => <Cell key={i} fill={PALETTE[(i + 2) % PALETTE.length]} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <ChartCard title="Top areas" subtitle="Sales by territory" delay={0.1}>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={d.areas} layout="vertical" margin={{ left: 10, right: 16 }}>
                  <XAxis type="number" hide />
                  <YAxis type="category" dataKey="name" width={100} tick={{ fontSize: 12, fill: "#334155" }} axisLine={false} tickLine={false} />
                  <Tooltip {...tip} formatter={(v) => inr(v as number)} />
                  <Bar dataKey="value" name="Sales" fill="#8b5cf6" radius={[0, 8, 8, 0]} animationDuration={1300} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>
            <ChartCard title="Monthly invoice count" subtitle="Bills raised per month" delay={0.15}>
              <ResponsiveContainer width="100%" height={280}>
                <AreaChart data={d.monthly.map((m) => ({ ...m, label: monthLabel(m.month) }))}>
                  <CartesianGrid strokeDasharray="4 4" stroke="#eef2f7" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={40} />
                  <Tooltip {...tip} />
                  <Area type="step" dataKey="invoices" name="Invoices" stroke="#f59e0b" fill="#fef3c7" strokeWidth={2.5} animationDuration={1300} />
                  <Line dataKey="invoices" stroke="#f59e0b" />
                </AreaChart>
              </ResponsiveContainer>
            </ChartCard>
            <ChartCard title="Product mix" subtitle="Products per category" delay={0.2}>
              <ResponsiveContainer width="100%" height={280}>
                <PieChart>
                  <Pie data={d.categories} dataKey="value" nameKey="name" outerRadius={100} animationDuration={1300} label={({ name }) => String(name).slice(0, 12)} labelLine={false} fontSize={11}>
                    {d.categories.map((_, i) => <Cell key={i} fill={PALETTE[(i + 3) % PALETTE.length]} stroke="white" strokeWidth={2} />)}
                  </Pie>
                  <Tooltip {...tip} />
                </PieChart>
              </ResponsiveContainer>
            </ChartCard>
          </div>

          <div className="grid gap-4 xl:grid-cols-3">
            <Card className="overflow-hidden xl:col-span-2" delay={0.1}>
              <div className="flex items-center justify-between border-b border-line p-5">
                <div><div className="font-bold">Recent invoices</div><div className="text-xs text-muted">Latest bills and orders</div></div>
                <Link to="/invoices" className="text-xs font-bold text-brand-600 hover:underline">View all →</Link>
              </div>
              <table className="w-full">
                <tbody>
                  {d.recent.map((r, i) => (
                    <motion.tr key={r.id} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.2 + i * 0.04 }} className="hover:bg-brand-50/50">
                      <td className="td font-bold text-brand-700">{r.no}</td>
                      <td className="td"><div className="font-semibold">{r.party}</div><div className="text-xs text-muted">{r.mr} · {fmtDate(r.date)}</div></td>
                      <td className="td"><Badge color={statusColor(r.status)}>{r.status}</Badge></td>
                      <td className="td text-right font-bold tabular-nums">{inr(r.total)}</td>
                    </motion.tr>
                  ))}
                </tbody>
              </table>
            </Card>
            <div className="space-y-4">
              <Card className="p-5" delay={0.15}>
                <div className="mb-3 flex items-center justify-between"><div className="font-bold">Highest outstanding</div><Wallet className="size-4 text-rose-500" /></div>
                {d.topDue.map((p) => (
                  <div key={p.name} className="flex items-center justify-between border-b border-slate-100 py-2 text-sm last:border-0">
                    <div className="min-w-0"><div className="truncate font-semibold">{p.name}</div><div className="text-xs text-muted">{p.area} · {p.mr}</div></div>
                    <div className="font-bold text-rose-600 tabular-nums">{inrShort(p.value)}</div>
                  </div>
                ))}
              </Card>
              <Card className="p-5" delay={0.2}>
                <div className="mb-3 flex items-center justify-between"><div className="font-bold">Low stock</div><Package className="size-4 text-amber-500" /></div>
                {d.lowStock.map((p) => (
                  <div key={p.name} className="flex items-center justify-between border-b border-slate-100 py-2 text-sm last:border-0">
                    <div className="min-w-0"><div className="truncate font-semibold">{p.name}</div><div className="truncate text-xs text-muted">{p.company}</div></div>
                    <Badge color={p.value <= 0 ? "red" : "amber"}>{num(p.value)}</Badge>
                  </div>
                ))}
              </Card>
            </div>
          </div>

          {/* Data health + quick links */}
          <div className="grid gap-4 lg:grid-cols-3">
            {d.databases.map((db, i) => (
              <Card key={db.id} className="p-5" delay={0.1 + i * 0.05}>
                <Link to={`/data/${db.id}`} className="flex items-center gap-4">
                  <div className="grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-violet-500 to-indigo-500 text-white"><Database className="size-6" /></div>
                  <div className="flex-1">
                    <div className="font-bold">{db.name}</div>
                    <div className="text-sm text-muted">{num(db.tables)} tables · {num(db.rows)} rows backed up</div>
                  </div>
                  <ArrowRight className="size-5 text-slate-300" />
                </Link>
              </Card>
            ))}
            <Card className="p-5" delay={0.2}>
              <div className="mb-3 font-bold">Quick links</div>
              <div className="flex flex-wrap gap-2">
                {ALL_NAV.filter((n) => n.to !== "/").slice(0, 10).map((n) => (
                  <Link key={n.to} to={n.to} className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold transition hover:border-brand-200 hover:bg-brand-50">
                    <n.icon className="size-3.5 text-brand-600" /> {n.label}
                  </Link>
                ))}
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
