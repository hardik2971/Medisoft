import { MapPinCheck, MapPinPlus, Stethoscope, UserRoundX, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { DataTable, DateRange, type Column } from "../components/DataTable";
import { useForms } from "../components/Forms";
import { Badge, ChartCard, ErrorBox, PageHeader, StatCard } from "../components/ui";
import { useCollection, useRange, type Doc } from "../lib/data";
import { fmtDateTime, num, toDate } from "../lib/format";

const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const monthStart = () => { const d = new Date(); return iso(new Date(d.getFullYear(), d.getMonth(), 1)); };

export default function Visits() {
  const { open } = useForms();
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(iso(new Date()));
  const [mr, setMr] = useState("");
  const { data, error } = useRange("visits", "visitAt", from, to);
  const doctors = useCollection("doctors");
  const users = useCollection("users");

  const rows = useMemo(() => (data ?? []).filter((v) => !mr || v.mrId === mr), [data, mr]);
  const bySalesman = useMemo(() => {
    const m = new Map<string, number>();
    rows.forEach((v) => m.set(v.mrName || "—", (m.get(v.mrName || "—") ?? 0) + 1));
    return [...m.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
  }, [rows]);
  const never = (doctors.data ?? []).filter((d) => d.active !== false && !d.lastVisitAt).length;

  const cols: Column<Doc>[] = [
    { key: "visitAt", label: "When", value: (v) => toDate(v.visitAt)?.getTime() ?? 0, render: (v) => fmtDateTime(v.visitAt) },
    { key: "doctorName", label: "Doctor", render: (v) => <div className="flex items-center gap-2"><span className="font-semibold">{v.doctorName}</span>{v.isOtherDoctor && <Badge color="violet">other</Badge>}</div> },
    { key: "areaName", label: "Area" },
    { key: "mrName", label: "Salesman" },
    { key: "productsDetailed", label: "Products detailed", value: (v) => (v.productsDetailed ?? []).join(", "), render: (v) => <div className="flex max-w-80 flex-wrap gap-1">{(v.productsDetailed ?? []).slice(0, 4).map((p: string) => <Badge key={p} color="green">{p}</Badge>)}{(v.productsDetailed?.length ?? 0) > 4 && <Badge>+{v.productsDetailed.length - 4}</Badge>}</div> },
    { key: "note", label: "Note", render: (v) => <span className="block max-w-72 truncate text-muted" title={v.note}>{v.note || "—"}</span> },
  ];

  return (
    <>
      <PageHeader title="Doctor Visits" icon={MapPinCheck} tone="amber" subtitle="Doctor calls logged from the MR app and the admin panel"
        actions={<button className="btn-primary" onClick={() => open("visit", null, { mrId: mr })}><MapPinPlus className="size-4" /> Add visit</button>} />
      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatCard label="Visits in period" value={rows.length} icon={MapPinCheck} tone="amber" />
        <StatCard label="Doctors covered" value={new Set(rows.map((v) => v.doctorId || v.doctorName)).size} icon={Stethoscope} tone="violet" delay={0.05} />
        <StatCard label="Active salesmen" value={new Set(rows.map((v) => v.mrId)).size} icon={Users} tone="sky" delay={0.1} />
        <StatCard label="Doctors never visited" value={never} icon={UserRoundX} tone="rose" delay={0.15} />
      </div>
      {!!bySalesman.length && (
        <ChartCard title="Visits by salesman" subtitle={`${num(rows.length)} calls`} className="mb-3">
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={bySalesman}>
              <defs><linearGradient id="vb" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#f59e0b" /><stop offset="100%" stopColor="#f97316" /></linearGradient></defs>
              <CartesianGrid strokeDasharray="4 4" stroke="#eef2f7" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={36} />
              <Tooltip contentStyle={{ borderRadius: 12 }} />
              <Bar dataKey="value" name="Visits" fill="url(#vb)" radius={[8, 8, 0, 0]} animationDuration={1000} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      )}
      {error && <ErrorBox error={error} />}
      <DataTable rows={data ? rows : null} columns={cols} exportName={`visits_${from}_${to}`} initialSort={{ key: "visitAt", dir: "desc" }} searchPlaceholder="Search doctor, area, product, note…"
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
            <select className="input w-auto py-2" value={mr} onChange={(e) => setMr(e.target.value)}>
              <option value="">All salesmen</option>
              {(users.data ?? []).filter((u) => u.role === "mr").sort((a, b) => a.name.localeCompare(b.name)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </div>
        } />
    </>
  );
}
