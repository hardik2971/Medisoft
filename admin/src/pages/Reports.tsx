import { motion } from "framer-motion";
import { BarChart3, Building2, CalendarRange, Download, FileSpreadsheet, FileText, Medal, Package, PieChart as PieIcon, Stethoscope, UserX, Users, Wallet, Waypoints } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { DateRange } from "../components/DataTable";
import { Card, Empty, ErrorBox, GRADIENTS, PageHeader, Skeleton, type Tone } from "../components/ui";
import { api } from "../firebase";
import { useCollection } from "../lib/data";
import { downloadCsv, downloadExcel, fmtDate, inr, inrShort, num, printPdfReport } from "../lib/format";

const REPORTS: { type: string; title: string; desc: string; icon: typeof BarChart3; tone: Tone }[] = [
  { type: "salesByDate", title: "Date-wise sales", desc: "Daily sales per salesman", icon: CalendarRange, tone: "emerald" },
  { type: "partyProduct", title: "Product + party", desc: "What each party bought", icon: Waypoints, tone: "violet" },
  { type: "mrProduct", title: "Salesman + product", desc: "Product & manufacturer sales per salesman", icon: Users, tone: "amber" },
  { type: "mrManufacturer", title: "Salesman + manufacturer", desc: "Manufacturer-wise sales per salesman", icon: Building2, tone: "sky" },
  { type: "topProducts", title: "Top selling products", desc: "Best sellers by value", icon: Medal, tone: "rose" },
  { type: "nonBilledParties", title: "Non-billed parties", desc: "No bill in the period", icon: UserX, tone: "slate" },
  { type: "doctorCommission", title: "Doctor commission", desc: "Per-line doctor × party × product %", icon: Stethoscope, tone: "violet" },
  { type: "partyAnalysis", title: "Party analysis", desc: "Month-wise sale per party", icon: PieIcon, tone: "sky" },
  { type: "outstanding", title: "Outstanding", desc: "Salesman-wise balances", icon: Wallet, tone: "rose" },
  { type: "visitSummary", title: "Visit summary", desc: "Doctor calls per salesman", icon: Package, tone: "emerald" },
];

interface Rep {
  columns: { key: string; label: string; type?: string }[];
  rows: Record<string, unknown>[];
  chart?: { label: string; value: number }[];
  summary?: { label: string; value: number; type?: string }[];
}

const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);

export default function Reports() {
  const today = new Date();
  const fy = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;
  const [type, setType] = useState("salesByDate");
  const [from, setFrom] = useState(`${fy}-04-01`);
  const [to, setTo] = useState(iso(today));
  const [mrId, setMrId] = useState("");
  const [manufacturer, setManufacturer] = useState("");
  const [rep, setRep] = useState<Rep | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const users = useCollection("users");
  const products = useCollection("products");
  const manufacturers = useMemo(() => [...new Set((products.data ?? []).map((p) => String(p.company ?? "").trim()).filter(Boolean))].sort(), [products.data]);
  const def = REPORTS.find((r) => r.type === type)!;

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setErr(null);
    api<Rep>("getReport", {
      type,
      from: new Date(from + "T00:00:00+05:30").getTime(),
      to: new Date(to + "T23:59:59+05:30").getTime(),
      mrId: mrId || null,
      manufacturer: manufacturer || null,
    })
      .then((r) => alive && setRep(r))
      .catch((e) => alive && setErr(e.message))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [type, from, to, mrId, manufacturer]);

  const fmt = (v: unknown, t?: string) =>
    v == null || v === "" ? "—" : t === "money" ? inr(v as number) : t === "pct" ? `${Number(v).toFixed(1)}%` : t === "date" ? fmtDate(v as string) : t === "num" ? num(v as number) : String(v);

  return (
    <>
      <PageHeader title="Reports" icon={BarChart3} subtitle="Server-computed analytics on live Firestore data" />
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {REPORTS.map((r, i) => (
          <motion.button key={r.type} onClick={() => setType(r.type)} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03 }} whileHover={{ y: -3 }}
            className={`card p-3 text-left transition ${type === r.type ? "ring-2 ring-brand-400" : ""}`}>
            <div className={`mb-2 grid size-9 place-items-center rounded-xl bg-gradient-to-br text-white ${GRADIENTS[r.tone]}`}><r.icon className="size-4" /></div>
            <div className="text-[13px] leading-tight font-bold">{r.title}</div>
            <div className="mt-0.5 line-clamp-2 text-[11px] text-muted">{r.desc}</div>
          </motion.button>
        ))}
      </div>

      <Card className="mb-5 flex flex-wrap items-center gap-3 p-4">
        <DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
        <select className="input w-auto py-2" value={mrId} onChange={(e) => setMrId(e.target.value)}>
          <option value="">All salesmen</option>
          {(users.data ?? []).filter((u) => u.active !== false && (u.role === "mr" || u.role === "manager")).sort((a, b) => String(a.name).localeCompare(String(b.name))).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        {(type === "mrProduct" || type === "mrManufacturer") && (
          <select className="input w-auto py-2" value={manufacturer} onChange={(e) => setManufacturer(e.target.value)}>
            <option value="">All manufacturers</option>
            {manufacturers.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        )}
        <div className="ml-auto flex flex-wrap gap-1.5">
          <button
            className="btn-ghost py-2 text-xs"
            disabled={!rep?.rows.length && !rep?.summary?.length}
            onClick={() => {
              if (!rep) return;
              const sum = (rep.summary ?? []).map((s) => ({
                label: s.label,
                value: s.type === "money" ? inr(s.value) : num(s.value),
              }));
              const cols = type === "salesByDate" ? [] : rep.columns.map((c) => ({
                key: c.key,
                label: c.label,
                align: (["money", "num", "pct"].includes(c.type ?? "") ? "right" : undefined) as "right" | undefined,
              }));
              const formattedRows = type === "salesByDate" ? [] : rep.rows.map((r) => Object.fromEntries(rep.columns.map((c) => [c.key, fmt(r[c.key], c.type)])));
              printPdfReport({
                title: def.title,
                subtitle: `${fmtDate(from)} – ${fmtDate(to)}`,
                summary: sum,
                columns: cols,
                rows: formattedRows,
              });
            }}
          >
            <FileText className="size-4 text-rose-600" /> PDF
          </button>
          <button
            className="btn-ghost py-2 text-xs"
            disabled={!rep?.rows.length}
            onClick={() => rep && downloadExcel(`${type}_${from}_${to}`, def.title, rep.rows.map((r) => Object.fromEntries(rep.columns.map((c) => [c.key, r[c.key]]))), rep.columns)}
          >
            <FileSpreadsheet className="size-4 text-emerald-600" /> Excel
          </button>
          <button
            className="btn-ghost py-2 text-xs"
            disabled={!rep?.rows.length}
            onClick={() => rep && downloadCsv(`${type}_${from}_${to}`, rep.rows.map((r) => Object.fromEntries(rep.columns.map((c) => [c.key, r[c.key]]))), rep.columns)}
          >
            <Download className="size-4" /> CSV
          </button>
        </div>
      </Card>

      {err && <ErrorBox error={err} />}
      {loading && <div className="space-y-4"><Skeleton className="h-24" /><Skeleton className="h-72" /><Skeleton className="h-96" /></div>}
      {!loading && rep && (
        <motion.div key={type + from + to + mrId} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="space-y-5">
          {!!rep.summary?.length && (
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              {rep.summary.map((s) => (
                <Card key={s.label} className="p-5">
                  <div className="text-sm text-muted">{s.label}</div>
                  <div className="mt-1 text-2xl font-extrabold">{s.type === "money" ? inrShort(s.value) : num(s.value)}</div>
                </Card>
              ))}
            </div>
          )}
          {!!rep.chart?.length && (
            <Card className="p-5">
              <div className="mb-3 font-bold">{def.title}</div>
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={rep.chart.slice(0, 15)}>
                  <defs><linearGradient id="rb" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#10b981" /><stop offset="100%" stopColor="#0ea5e9" /></linearGradient></defs>
                  <CartesianGrid strokeDasharray="4 4" stroke="#eef2f7" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748b" }} interval={0} angle={-25} textAnchor="end" height={70} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={(v) => (type === "visitSummary" ? num(v) : inrShort(v))} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={90} />
                  <Tooltip formatter={(v) => (type === "visitSummary" ? num(v as number) : inr(v as number))} contentStyle={{ borderRadius: 12 }} />
                  <Bar dataKey="value" radius={[8, 8, 0, 0]} animationDuration={1200}>
                    {rep.chart.slice(0, 15).map((_, i) => <Cell key={i} fill="url(#rb)" />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </Card>
          )}
          {type !== "salesByDate" && (
            <Card className="overflow-hidden">
              <div className="max-h-[600px] overflow-auto">
                <table className="w-full border-separate border-spacing-0">
                  <thead><tr>{rep.columns.map((c) => <th key={c.key} className={`th cursor-default ${["money", "num", "pct"].includes(c.type ?? "") ? "text-right" : ""}`}>{c.label}</th>)}</tr></thead>
                  <tbody>
                    {rep.rows.slice(0, 1000).map((r, i) => (
                      <tr key={i} className="hover:bg-brand-50/50">
                        {rep.columns.map((c) => <td key={c.key} className={`td ${["money", "num", "pct"].includes(c.type ?? "") ? "text-right tabular-nums" : ""}`}>{fmt(r[c.key], c.type)}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!rep.rows.length && <Empty title="No data for this period" />}
              </div>
              <div className="border-t border-line px-4 py-3 text-sm text-muted">{num(rep.rows.length)} rows{rep.rows.length > 1000 ? " · showing first 1,000 (export for all)" : ""}</div>
            </Card>
          )}
        </motion.div>
      )}
    </>
  );
}
