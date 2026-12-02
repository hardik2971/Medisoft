import clsx from "clsx";
import { addDoc, collection, deleteDoc, doc, getDoc, orderBy, serverTimestamp, setDoc, Timestamp, where } from "firebase/firestore";
import { motion } from "framer-motion";
import { ArrowDownCircle, ArrowUpCircle, Copy, Minus, Plus, Save, Settings2, Tags, Target, Trash2, Wallet } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { useAuth } from "../auth";
import { DataTable, DateRange, type Column } from "../components/DataTable";
import { Badge, Card, ChartCard, ErrorBox, Modal, PageHeader, StatCard, Toast } from "../components/ui";
import { api, db } from "../firebase";
import { notifyChanged, useCollection, type Doc } from "../lib/data";
import { fmtDate, inr, inrShort, toDate } from "../lib/format";

const thisMonth = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 7);
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const shiftMonth = (m: string, d: number) => { const [y, mo] = m.split("-").map(Number); const x = new Date(y, mo - 1 + d, 1); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`; };
const monthName = (m: string) => new Date(m + "-01T00:00:00").toLocaleDateString("en-IN", { month: "long", year: "numeric" });
const COLORS = ["#10b981", "#0ea5e9", "#8b5cf6", "#f59e0b", "#f43f5e", "#14b8a6", "#6366f1", "#84cc16", "#ec4899", "#64748b"];

function MonthPicker({ value, onChange }: { value: string; onChange: (m: string) => void }) {
  return (
    <div className="flex items-center gap-1 rounded-xl border border-line bg-white p-1">
      <button className="rounded-lg px-2.5 py-1.5 text-muted hover:bg-slate-100" onClick={() => onChange(shiftMonth(value, -1))}>‹</button>
      <input type="month" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} className="bg-transparent px-1 text-sm font-bold outline-none" />
      <button className="rounded-lg px-2.5 py-1.5 text-muted hover:bg-slate-100" onClick={() => onChange(shiftMonth(value, 1))}>›</button>
    </div>
  );
}

// =========================================================== Office expense
export function Expenses() {
  const { user, profile } = useAuth();
  const [month, setMonth] = useState(thisMonth());
  const [mode, setMode] = useState<"month" | "range">("month");
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [day, setDay] = useState("");
  const { data, error } = useCollection("expenses",
    mode === "month"
      ? [where("monthKey", "==", month)]
      : [where("date", ">=", Timestamp.fromDate(new Date(from + "T00:00:00"))), where("date", "<=", Timestamp.fromDate(new Date(to + "T23:59:59"))), orderBy("date", "desc")],
    mode === "month" ? `expenses|${month}` : `expenses|r|${from}|${to}`);
  const period = mode === "month" ? monthName(month) : from === to ? fmtDate(new Date(from + "T00:00:00")) : `${fmtDate(new Date(from + "T00:00:00"))} – ${fmtDate(new Date(to + "T00:00:00"))}`;
  const dayOf = (e: Doc) => { const d = toDate(e.date); return d ? new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10) : ""; };
  const cats = useCollection("expenseCategories");
  const [form, setForm] = useState<"in" | "out" | null>(null);
  const [catModal, setCatModal] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [catFilter, setCatFilter] = useState("");
  const catList = useMemo(() => (cats.data ?? []).filter((c) => c.active !== false).sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || a.name.localeCompare(b.name)), [cats.data]);
  const all = data ?? [];
  const rows = all.filter((e) => (!catFilter || e.categoryId === catFilter) && (!day || dayOf(e) === day));
  const byDay = useMemo(() => {
    const m = new Map<string, { day: string; in: number; out: number; n: number }>();
    all.filter((e) => !catFilter || e.categoryId === catFilter).forEach((e) => {
      const k = dayOf(e); const d = m.get(k) ?? { day: k, in: 0, out: 0, n: 0 };
      d[e.type === "in" ? "in" : "out"] += Number(e.amount) || 0; d.n++; m.set(k, d);
    });
    return [...m.values()].sort((a, b) => a.day.localeCompare(b.day));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, catFilter]);
  const sum = (t: string, r = all) => r.filter((e) => e.type === t).reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const byCat = useMemo(() => {
    const m = new Map<string, { name: string; in: number; out: number }>();
    all.forEach((e) => { const c = m.get(e.categoryId) ?? { name: e.categoryName, in: 0, out: 0 }; c[e.type === "in" ? "in" : "out"] += Number(e.amount) || 0; m.set(e.categoryId, c); });
    return [...m.entries()].map(([id, v]) => ({ id, ...v })).sort((a, b) => b.out + b.in - (a.out + a.in));
  }, [all]);

  const cols: Column<Doc>[] = [
    { key: "date", label: "Date", value: (e) => toDate(e.date)?.getTime() ?? 0, render: (e) => fmtDate(e.date) },
    { key: "type", label: "", render: (e) => (e.type === "in" ? <ArrowDownCircle className="size-5 text-emerald-500" /> : <ArrowUpCircle className="size-5 text-rose-500" />) },
    { key: "categoryName", label: "Category", render: (e) => <Badge color={e.type === "in" ? "green" : "violet"}>{e.categoryName}</Badge> },
    { key: "paidTo", label: "Paid to / from" }, { key: "mode", label: "Mode" },
    { key: "note", label: "Note", render: (e) => <span className="block max-w-72 truncate text-muted">{e.note || "—"}</span> },
    { key: "createdByName", label: "Entered by" },
    { key: "amount", label: "Amount", align: "right", value: (e) => (e.type === "in" ? 1 : -1) * (Number(e.amount) || 0), render: (e) => <b className={e.type === "in" ? "text-emerald-600" : "text-rose-600"}>{e.type === "in" ? "+" : "−"} {inr(e.amount)}</b> },
    { key: "del", label: "", render: (e) => <button className="rounded-lg p-1.5 text-slate-300 hover:bg-rose-50 hover:text-rose-600" onClick={async (ev) => { ev.stopPropagation(); if (confirm("Delete this entry?")) { await deleteDoc(doc(db, "expenses", e.id)); notifyChanged("expenses"); } }}><Trash2 className="size-4" /></button> },
  ];

  const save = async (f: FormData) => {
    const g = (k: string) => String(f.get(k) ?? "").trim();
    const cat = catList.find((c) => c.id === g("categoryId"));
    const amount = Number(g("amount"));
    if (!cat || !(amount > 0)) return setToast("Pick a category and a positive amount.");
    const d = g("date") || today();
    await addDoc(collection(db, "expenses"), {
      type: form, amount, categoryId: cat.id, categoryName: cat.name, date: Timestamp.fromDate(new Date(d + "T12:00:00")), monthKey: d.slice(0, 7),
      mode: g("mode") || "Cash", paidTo: g("paidTo"), note: g("note"), createdBy: user!.uid, createdByName: profile?.name ?? "Admin", createdAt: serverTimestamp(),
    });
    notifyChanged("expenses");
    setForm(null);
    setToast(`${form === "in" ? "Receipt" : "Payment"} of ${inr(amount)} saved`);
    if (mode === "month" && d.slice(0, 7) !== month) setMonth(d.slice(0, 7));
    if (mode === "range" && (d < from || d > to)) { setFrom(d < from ? d : from); setTo(d > to ? d : to); }
  };
  const addCat = async (f: FormData) => {
    const name = String(f.get("name") ?? "").trim();
    if (!name) return;
    await setDoc(doc(db, "expenseCategories", name.toLowerCase().replace(/[^a-z0-9]+/g, "-")), { name, order: 99, active: true });
    notifyChanged("expenseCategories");
    setCatModal(false);
  };

  return (
    <>
      <PageHeader title="Office Expense" icon={Wallet} tone="violet" subtitle="+ receipts and − payments by category"
        actions={<>
          <button className="btn-ghost" onClick={() => setCatModal(true)}><Tags className="size-4" /> Categories</button>
          <button className="btn-ghost border-emerald-200 text-emerald-700" onClick={() => setForm("in")}><Plus className="size-4" /> Receipt</button>
          <button className="btn-primary bg-none bg-rose-500" onClick={() => setForm("out")}><Minus className="size-4" /> Payment</button>
        </>} />
      <Card className="mb-5 flex flex-wrap items-center gap-3 p-3">
        <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
          {([["month", "Month-wise"], ["range", "Date-wise"]] as const).map(([k, l]) => (
            <button key={k} onClick={() => { setMode(k); setDay(""); }} className={clsx("rounded-lg px-3 py-1.5 text-sm font-bold transition", mode === k ? "bg-white text-brand-700 shadow" : "text-muted")}>{l}</button>
          ))}
        </div>
        {mode === "month" ? <MonthPicker value={month} onChange={(m) => { setMonth(m); setDay(""); }} /> : (
          <>
            <div className="flex flex-wrap gap-1">
              {([["Today", 0, 0], ["Yesterday", 1, 1], ["Last 7 days", 6, 0], ["Last 30 days", 29, 0]] as const).map(([l, a, b]) => {
                const d = (n: number) => { const x = new Date(); x.setDate(x.getDate() - n); return new Date(x.getTime() - x.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
                const on = from === d(a) && to === d(b);
                return <button key={l} onClick={() => { setFrom(d(a)); setTo(d(b)); setDay(""); }} className={clsx("chip border py-1.5 transition", on ? "border-brand-300 bg-brand-50 text-brand-700" : "border-line bg-white text-muted hover:border-brand-200")}>{l}</button>;
              })}
            </div>
            <DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); setDay(""); }} />
          </>
        )}
        <span className="ml-auto text-sm font-semibold text-muted">{period}{day && <> · <button className="text-brand-700 underline" onClick={() => setDay("")}>{fmtDate(new Date(day + "T00:00:00"))} ✕</button></>}</span>
      </Card>
      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Receipts (+)" value={sum("in")} money icon={ArrowDownCircle} tone="emerald" />
        <StatCard label="Payments (−)" value={sum("out")} money icon={ArrowUpCircle} tone="rose" delay={0.05} />
        <StatCard label="Net" value={sum("in") - sum("out")} money icon={Wallet} tone="violet" delay={0.1} />
        <StatCard label="Entries" value={all.length} icon={Tags} tone="sky" delay={0.15} />
      </div>
      <div className="mb-5 grid gap-5 lg:grid-cols-3">
        <ChartCard title="Spend by category" subtitle={period} className="lg:col-span-1">
          {byCat.some((c) => c.out > 0) ? (
            <ResponsiveContainer width="100%" height={240}>
              <PieChart><Pie data={byCat.filter((c) => c.out > 0)} dataKey="out" nameKey="name" innerRadius={55} outerRadius={90} paddingAngle={3} animationDuration={900}>
                {byCat.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie><Tooltip formatter={(v) => inr(v as number)} contentStyle={{ borderRadius: 12 }} /></PieChart>
            </ResponsiveContainer>
          ) : <div className="grid h-60 place-items-center text-sm text-muted">No payments this month</div>}
        </ChartCard>
        <Card className="p-5 lg:col-span-2">
          <div className="mb-3 font-bold">Category summary</div>
          <div className="grid gap-2 sm:grid-cols-2">
            {catList.map((c, i) => {
              const v = byCat.find((x) => x.id === c.id);
              return (
                <button key={c.id} onClick={() => setCatFilter(catFilter === c.id ? "" : c.id)} className={clsx("flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition", catFilter === c.id ? "border-brand-300 bg-brand-50" : "border-line hover:bg-slate-50")}>
                  <span className="size-2.5 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />
                  <span className="flex-1 text-sm font-semibold">{c.name}</span>
                  {!!v?.in && <span className="text-xs font-bold text-emerald-600">+{inrShort(v.in)}</span>}
                  <span className="text-sm font-bold text-rose-600">{v?.out ? `−${inrShort(v.out)}` : "—"}</span>
                </button>
              );
            })}
          </div>
        </Card>
      </div>
      {byDay.length > 0 && (
        <div className="mb-5 grid gap-5 lg:grid-cols-3">
          <ChartCard title="Date-wise receipts & payments" subtitle={`${period} · click a bar to see that day`} className="lg:col-span-2">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={byDay.map((d) => ({ ...d, label: d.day.slice(8) + "/" + d.day.slice(5, 7) }))} onClick={(e: any) => { const d = e?.activePayload?.[0]?.payload?.day; if (d) setDay(day === d ? "" : d); }}>
                <CartesianGrid strokeDasharray="4 4" stroke="#eef2f7" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => inrShort(v)} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={56} />
                <Tooltip formatter={(v) => inr(v as number)} contentStyle={{ borderRadius: 12 }} cursor={{ fill: "rgb(16 185 129 / 0.08)" }} /><Legend />
                <Bar dataKey="in" name="Receipts (+)" fill="#10b981" radius={[5, 5, 0, 0]} className="cursor-pointer" />
                <Bar dataKey="out" name="Payments (−)" fill="#f43f5e" radius={[5, 5, 0, 0]} className="cursor-pointer" />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
          <Card className="overflow-hidden">
            <div className="border-b border-line px-5 py-3.5 font-bold">Day-wise summary</div>
            <div className="max-h-[248px] overflow-y-auto">
              <table className="w-full text-sm">
                <thead><tr><th className="th cursor-default">Date</th><th className="th cursor-default text-right">+</th><th className="th cursor-default text-right">−</th><th className="th cursor-default text-right">Net</th></tr></thead>
                <tbody>
                  {[...byDay].reverse().map((d) => (
                    <tr key={d.day} onClick={() => setDay(day === d.day ? "" : d.day)} className={clsx("cursor-pointer transition hover:bg-brand-50/60", day === d.day && "bg-brand-50")}>
                      <td className="td">{fmtDate(new Date(d.day + "T00:00:00"))}<span className="ml-1 text-xs text-muted">({d.n})</span></td>
                      <td className="td text-right text-emerald-600 tabular-nums">{d.in ? inrShort(d.in) : "—"}</td>
                      <td className="td text-right text-rose-600 tabular-nums">{d.out ? inrShort(d.out) : "—"}</td>
                      <td className={clsx("td text-right font-bold tabular-nums", d.in - d.out < 0 && "text-rose-600")}>{inrShort(d.in - d.out)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
      {error && <ErrorBox error={error} />}
      <DataTable rows={data ? rows : null} columns={cols} exportName={mode === "month" ? `expenses_${month}` : `expenses_${from}_${to}`} initialSort={{ key: "date", dir: "desc" }} searchPlaceholder="Search category, note, paid to…"
        footer={(r) => <span className="font-semibold text-ink">+{inr(sum("in", r))} · −{inr(sum("out", r))}</span>} />

      <Modal open={!!form} onClose={() => setForm(null)} title={form === "in" ? "+ Receipt entry" : "− Payment entry"}>
        <form key={form ?? ""} onSubmit={(e) => { e.preventDefault(); save(new FormData(e.currentTarget)); }} className="grid grid-cols-2 gap-3">
          <label className="col-span-2"><span className="label">Category *</span>
            <select name="categoryId" className="input" required>{catList.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label><span className="label">Amount ₹ *</span><input name="amount" type="number" step="0.01" min={0.01} required className="input text-lg font-bold" autoFocus /></label>
          <label><span className="label">Date</span><input name="date" type="date" defaultValue={today()} className="input" /></label>
          <label><span className="label">Mode</span><select name="mode" className="input">{["Cash", "Bank", "UPI", "Cheque"].map((m) => <option key={m}>{m}</option>)}</select></label>
          <label><span className="label">{form === "in" ? "Received from" : "Paid to"}</span><input name="paidTo" className="input" /></label>
          <label className="col-span-2"><span className="label">Note</span><input name="note" className="input" /></label>
          <button className={clsx("btn col-span-2 text-white", form === "in" ? "bg-emerald-500" : "bg-rose-500")}><Save className="size-4" /> Save</button>
        </form>
      </Modal>
      <Modal open={catModal} onClose={() => setCatModal(false)} title="Expense categories">
        <div className="mb-4 flex flex-wrap gap-1.5">{catList.map((c) => <Badge key={c.id} color="violet">{c.name}</Badge>)}</div>
        <form onSubmit={(e) => { e.preventDefault(); addCat(new FormData(e.currentTarget)); }} className="flex gap-2">
          <input name="name" className="input" placeholder="New category name" /><button className="btn-primary"><Plus className="size-4" /> Add</button>
        </form>
      </Modal>
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

// =========================================================== Salesman targets
interface TRow { mrId: string; mrName: string; target: number; achieved: number; bills: number; pct: number }

export function Targets() {
  const [month, setMonth] = useState(thisMonth());
  const [res, setRes] = useState<{ rows: TRow[]; target: number; achieved: number; pct: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    setRes(null); setEdits({});
    api<typeof res>("getTargets", { month }).then(setRes).catch((e) => setErr(e.message));
  }, [month, tick]);

  const saveAll = async (vals: Record<string, number>) => {
    await Promise.all(Object.entries(vals).map(([mrId, amount]) => {
      const r = res?.rows.find((x) => x.mrId === mrId);
      return setDoc(doc(db, "targets", `${mrId}_${month}`), { mrId, mrName: r?.mrName ?? "", monthKey: month, amount, updatedAt: serverTimestamp() }, { merge: true });
    }));
    setToast(`Targets saved for ${monthName(month)}`);
    setTick((t) => t + 1);
  };
  const copyLast = async () => {
    const prev = shiftMonth(month, -1);
    const vals: Record<string, number> = {};
    await Promise.all((res?.rows ?? []).map(async (r) => { const d = await getDoc(doc(db, "targets", `${r.mrId}_${prev}`)); if (d.exists()) vals[r.mrId] = Number(d.data().amount) || 0; }));
    if (!Object.keys(vals).length) return setToast("No targets in the previous month");
    await saveAll(vals);
  };
  const dirty = Object.keys(edits).length > 0;

  return (
    <>
      <PageHeader title="Sales Targets" icon={Target} tone="emerald" subtitle="Admin sets a monthly target amount per salesman — achievement = billed sales"
        actions={<>
          <button className="btn-ghost" onClick={copyLast}><Copy className="size-4" /> Copy last month</button>
          <button className="btn-primary" disabled={!dirty} onClick={() => saveAll(Object.fromEntries(Object.entries(edits).map(([k, v]) => [k, Number(v) || 0])))}><Save className="size-4" /> Save targets</button>
        </>} />
      <div className="mb-5 flex flex-wrap items-center gap-3"><MonthPicker value={month} onChange={setMonth} /><span className="text-sm text-muted">{monthName(month)}</span></div>
      {err && <ErrorBox error={err} />}
      {!res ? <div className="shimmer h-80 rounded-2xl" /> : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label="Total target" value={res.target} money icon={Target} tone="emerald" />
            <StatCard label="Achieved" value={res.achieved} money icon={ArrowDownCircle} tone="sky" delay={0.05} />
            <StatCard label="Achievement %" value={Math.round(res.pct)} icon={Target} tone="violet" delay={0.1} />
            <StatCard label="Salesmen on target" value={res.rows.filter((r) => r.target > 0 && r.achieved >= r.target).length} icon={Target} tone="amber" delay={0.15} />
          </div>
          <ChartCard title="Target vs achieved" subtitle={monthName(month)} className="mb-5">
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={res.rows.filter((r) => r.target || r.achieved)}>
                <CartesianGrid strokeDasharray="4 4" stroke="#eef2f7" vertical={false} />
                <XAxis dataKey="mrName" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => inrShort(v)} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={64} />
                <Tooltip formatter={(v) => inr(v as number)} contentStyle={{ borderRadius: 12 }} /><Legend />
                <Bar dataKey="target" name="Target" fill="#cbd5e1" radius={[6, 6, 0, 0]} />
                <Bar dataKey="achieved" name="Achieved" fill="#10b981" radius={[6, 6, 0, 0]} animationDuration={1100} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
          <Card className="divide-y divide-slate-100">
            {res.rows.map((r, i) => {
              const pct = r.target ? Math.min(100, (r.achieved / r.target) * 100) : 0;
              return (
                <motion.div key={r.mrId} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.03 }} className="flex flex-wrap items-center gap-4 px-5 py-4">
                  <div className="w-40"><div className="font-bold">{r.mrName}</div><div className="text-xs text-muted">{r.bills} bills</div></div>
                  <div className="min-w-48 flex-1">
                    <div className="mb-1 flex justify-between text-xs"><span className="font-semibold">{inr(r.achieved)}</span><span className={clsx("font-bold", r.pct >= 100 ? "text-emerald-600" : r.pct >= 60 ? "text-amber-600" : "text-rose-600")}>{r.target ? `${r.pct.toFixed(0)}%` : "no target"}</span></div>
                    <div className="h-2.5 overflow-hidden rounded-full bg-slate-100"><motion.div className={clsx("h-full rounded-full bg-gradient-to-r", r.pct >= 100 ? "from-emerald-400 to-emerald-600" : "from-sky-400 to-emerald-500")} initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.9, delay: i * 0.03 }} /></div>
                  </div>
                  <label className="flex items-center gap-2 text-sm"><span className="text-muted">Target ₹</span>
                    <input type="number" min={0} step={1000} value={edits[r.mrId] ?? (r.target || "")} placeholder="0" onChange={(e) => setEdits((x) => ({ ...x, [r.mrId]: e.target.value }))}
                      className={clsx("w-36 rounded-xl border px-3 py-2 text-right font-bold tabular-nums outline-none focus:border-brand-400", edits[r.mrId] !== undefined ? "border-amber-300 bg-amber-50" : "border-line")} />
                  </label>
                </motion.div>
              );
            })}
          </Card>
        </>
      )}
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

// =========================================================== Invoice settings
export function Settings() {
  const [s, setS] = useState<Record<string, any> | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => { getDoc(doc(db, "settings", "invoice")).then((d) => setS(d.data() ?? {})); }, []);
  const save = async (f: FormData) => {
    const data = Object.fromEntries([...f.entries()].map(([k, v]) => [k, k === "interestPct" ? Number(v) || 0 : String(v).trim()]));
    await setDoc(doc(db, "settings", "invoice"), { ...data, updatedAt: serverTimestamp() }, { merge: true });
    setToast("Invoice settings saved");
  };
  const F = ([k, l, span]: [string, string, number?]) => <label key={k} className={span === 2 ? "sm:col-span-2" : ""}><span className="label">{l}</span><input name={k} defaultValue={s?.[k] ?? ""} className="input" /></label>;
  return (
    <>
      <PageHeader title="Invoice Settings" icon={Settings2} tone="slate" subtitle="Company header, bank details and terms printed on every invoice (admin panel & MR app)" />
      {!s ? <div className="shimmer h-96 rounded-2xl" /> : (
        <Card className="p-6">
          <form onSubmit={(e) => { e.preventDefault(); save(new FormData(e.currentTarget)); }} className="grid gap-4 sm:grid-cols-2">
            {([["companyName", "Company name", 2], ["tagline", "Tagline"], ["phone", "Phone"], ["address", "Address", 2], ["email", "Email"], ["gstNo", "GSTIN"], ["stateCode", "State code"], ["dlNo", "Drug licence no(s)."],
              ["bankName", "Bank name"], ["bankAccount", "Account no."], ["ifsc", "IFSC"], ["branch", "Branch"], ["jurisdiction", "Jurisdiction city"], ["interestPct", "Late payment interest %"]] as [string, string, number?][]).map(F)}
            <label className="sm:col-span-2"><span className="label">Terms & conditions (one per line)</span><textarea name="terms" rows={4} defaultValue={s.terms ?? ""} className="input" /></label>
            <button className="btn-primary sm:col-span-2"><Save className="size-4" /> Save settings</button>
          </form>
        </Card>
      )}
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}
