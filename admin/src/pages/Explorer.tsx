import clsx from "clsx";
import { collection, doc, getCountFromServer, getDoc, getDocs, limit, orderBy, query, where, type QueryConstraint } from "firebase/firestore";
import { motion } from "framer-motion";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Columns3, Database, Download, FileSpreadsheet, Filter, KeyRound, Lock, Search, Table2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";

import { Badge, Card, Drawer, Empty, ErrorBox, KV, PageHeader, Skeleton, StatCard } from "../components/ui";
import { db } from "../firebase";
import { useCollection, type Doc } from "../lib/data";
import { downloadCsv, excelSerial, fmtDateTime, num } from "../lib/format";

const DB_META: Record<string, { tone: string; desc: string }> = {
  NeoSoftMaster: { tone: "from-violet-500 to-indigo-500", desc: "Application master — companies, users, rights, parameters, print formats" },
  MEDI202627: { tone: "from-emerald-500 to-sky-500", desc: "Company data FY 2026-27 — products, parties, invoices, orders, receipts, logs" },
};

/** Purpose labels for well-known backup tables. */
const PURPOSE: Record<string, string> = {
  FAPAR: "Parties / ledgers", FAPRD: "Product batches", PRODHEAD: "Products", AREAMST: "Areas, salesmen, doctors, categories", FAINV: "Sales invoice lines",
  FAINVCOD: "Sales invoice headers", FACB: "Cash / bank vouchers", FAAGBL: "Bill-wise adjustments", SalesOrderMaster: "App order headers", SalesOrderDetail: "App order lines",
  DrCommisionMaster: "Doctor commission rules", SalesManPartyMaster: "Salesman ↔ party", PaymentMaster: "App payments", PaymentDetail: "App payment lines", FAPUR: "Purchase lines",
  FAPURCOD: "Purchase headers", FACHLN_Log: "Challan log", MFG_COMP: "Manufacturers", SchemeMaster: "Party schemes", ACCOHEAD: "Account heads", BLSHEAD: "Balance-sheet heads",
  ONLINE: "Online order sync", AuditChange: "Audit trail", CompanyMaster: "Companies / FY", USERS: "Desktop users", USER_RIGHTS: "Menu rights", PARASET: "User parameters",
  CompParameter: "Company parameters", StateMaster: "States", ProductCategory: "Product categories", BillFormatMaster: "Bill print formats", ModuleBillMap: "Module ↔ bill format",
  CustomReportMaster: "Custom reports", CustRptParamDetail: "Custom report parameters", DataLog: "Activity log", Columns: "Column schema of all tables",
};

// =========================================================== Databases overview + table list
export function Explorer() {
  const { dbId } = useParams();
  const dbs = useCollection("rawDatabases");
  const tables = useCollection("rawTables");
  const [q, setQ] = useState("");
  const [hideEmpty, setHideEmpty] = useState(false);

  const list = useMemo(
    () => (tables.data ?? [])
      .filter((t) => (!dbId || t.db === dbId) && (!hideEmpty || t.rows > 0) && `${t.table} ${PURPOSE[t.table] ?? ""}`.toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) => a.db.localeCompare(b.db) || a.table.localeCompare(b.table)),
    [tables.data, dbId, q, hideEmpty],
  );
  const current = dbs.data?.find((d) => d.id === dbId);
  const maxRows = Math.max(1, ...list.map((t) => t.rows));

  return (
    <>
      <PageHeader title={current ? current.name : "Data Explorer"} icon={Database} tone="violet"
        subtitle={current ? `${current.file} · imported ${fmtDateTime(current.importedAt)}` : "Every table from both Excel backups, row for row"} />
      {(dbs.error || tables.error) && <ErrorBox error={dbs.error || tables.error!} />}

      {!dbId && (
        <div className="mb-6 grid gap-4 md:grid-cols-2">
          {(dbs.data ?? [null, null]).map((d, i) =>
            d ? (
              <motion.div key={d.id} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.08 }} whileHover={{ y: -4 }}>
                <Link to={`/data/${d.id}`} className="card relative block overflow-hidden p-6">
                  <div className={clsx("absolute -top-12 -right-12 size-40 rounded-full bg-gradient-to-br opacity-15", DB_META[d.id]?.tone)} />
                  <div className="flex items-center gap-4">
                    <div className={clsx("grid size-14 place-items-center rounded-2xl bg-gradient-to-br text-white shadow-lg", DB_META[d.id]?.tone)}><FileSpreadsheet className="size-7" /></div>
                    <div>
                      <div className="text-lg font-extrabold">{d.name}</div>
                      <div className="text-xs text-muted">{d.file}</div>
                    </div>
                  </div>
                  <p className="mt-4 text-sm text-muted">{DB_META[d.id]?.desc}</p>
                  <div className="mt-4 flex gap-6">
                    <div><div className="text-2xl font-extrabold">{num(d.tables)}</div><div className="text-xs text-muted">tables</div></div>
                    <div><div className="text-2xl font-extrabold">{num(d.rows)}</div><div className="text-xs text-muted">rows</div></div>
                  </div>
                </Link>
              </motion.div>
            ) : <Skeleton key={i} className="h-52" />,
          )}
        </div>
      )}

      {dbId && current && (
        <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard label="Tables" value={current.tables} icon={Table2} tone="violet" />
          <StatCard label="Rows" value={current.rows} icon={Database} tone="emerald" delay={0.05} />
          <StatCard label="Tables with data" value={list.filter((t) => t.rows > 0).length} icon={FileSpreadsheet} tone="sky" delay={0.1} />
          <StatCard label="Empty tables" value={(tables.data ?? []).filter((t) => t.db === dbId && !t.rows).length} icon={Table2} tone="slate" delay={0.15} />
        </div>
      )}

      <Card className="mb-4 flex flex-wrap items-center gap-3 p-4">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <input className="input pl-9" placeholder="Find a table…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold text-muted"><input type="checkbox" checked={hideEmpty} onChange={(e) => setHideEmpty(e.target.checked)} className="accent-emerald-500" /> Hide empty</label>
        {dbId && <Link to="/data" className="btn-ghost">All databases</Link>}
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {!tables.data && Array.from({ length: 12 }).map((_, i) => <Skeleton key={i} className="h-28" />)}
        {list.map((t, i) => (
          <motion.div key={t.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 24) * 0.015 }} whileHover={{ y: -3 }}>
            <Link to={`/data/${t.db}/${encodeURIComponent(t.table)}`} className="card block p-4 transition hover:ring-2 hover:ring-brand-200">
              <div className="flex items-start gap-3">
                <div className={clsx("grid size-10 shrink-0 place-items-center rounded-xl", t.rows ? "bg-brand-50 text-brand-600" : "bg-slate-100 text-slate-400")}><Table2 className="size-5" /></div>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-bold">{t.table}</div>
                  <div className="truncate text-xs text-muted">{PURPOSE[t.table] ?? (dbId ? `${t.columnCount} columns` : t.dbName)}</div>
                </div>
                {!dbId && <Badge color={t.db === "MEDI202627" ? "green" : "violet"}>{t.db === "MEDI202627" ? "MEDI" : "Master"}</Badge>}
              </div>
              <div className="mt-3 flex items-center justify-between text-xs">
                <span className="font-bold">{num(t.rows)} rows</span>
                <span className="text-muted">{t.columnCount} cols</span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
                <motion.div className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-sky-500" initial={{ width: 0 }} animate={{ width: `${Math.max(t.rows ? 3 : 0, Math.sqrt(t.rows / maxRows) * 100)}%` }} transition={{ duration: 0.9, delay: 0.1 }} />
              </div>
            </Link>
          </motion.div>
        ))}
      </div>
      {tables.data && !list.length && <Empty title="No tables match" />}
    </>
  );
}

// =========================================================== Single table viewer (server-side paging)
const PAGE_SIZES = [25, 50, 100, 200];

export function TableView() {
  const { dbId, table } = useParams();
  const id = `${dbId}__${decodeURIComponent(table ?? "")}`;
  const [meta, setMeta] = useState<Doc | null>(null);
  const [rows, setRows] = useState<Doc[] | null>(null);
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(50);
  const [err, setErr] = useState<string | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [showCols, setShowCols] = useState(false);
  const [filter, setFilter] = useState<{ col: string; value: string } | null>(null);
  const [draft, setDraft] = useState({ col: "", value: "" });
  const [filterCount, setFilterCount] = useState<number | null>(null);
  const [local, setLocal] = useState("");
  const [pageStr, setPageStr] = useState<string | null>(null);
  const [open, setOpen] = useState<Doc | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    setMeta(null);
    setPage(0);
    setFilter(null);
    setHidden(new Set());
    getDoc(doc(db, "rawTables", id)).then((s) => {
      if (!s.exists()) return setErr("Table not found");
      const m = { id: s.id, ...s.data() } as Doc;
      setMeta(m);
      setDraft({ col: m.header?.[0] ?? "", value: "" });
    }).catch((e) => setErr(e.message));
  }, [id]);

  const header: string[] = meta?.header ?? [];
  const typeOf = useMemo(() => new Map<string, Doc>((meta?.columns ?? []).map((c: Doc) => [c.name, c])), [meta]);

  const filterConstraint = (): QueryConstraint[] => {
    if (!filter) return [];
    const n = Number(filter.value);
    const v = filter.value.trim() !== "" && !isNaN(n) ? n : filter.value === "true" ? true : filter.value === "false" ? false : filter.value;
    return [where(filter.col, "==", v)];
  };

  useEffect(() => {
    if (!meta) return;
    setRows(null);
    setErr(null);
    const ref = collection(db, "rawTables", id, "rows");
    const q = filter
      ? query(ref, ...filterConstraint(), limit(1000))
      : query(ref, where("_i", ">", page * size), orderBy("_i"), limit(size));
    getDocs(q)
      .then((s) => {
        let r: Doc[] = s.docs.map((d) => ({ id: d.id, ...d.data() }));
        if (filter) r = r.sort((a, b) => a._i - b._i);
        setRows(r);
      })
      .catch((e) => setErr(e.message));
    if (filter) getCountFromServer(query(ref, ...filterConstraint())).then((c) => setFilterCount(c.data().count)).catch(() => setFilterCount(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta, page, size, filter]);

  const total = filter ? (filterCount ?? rows?.length ?? 0) : (meta?.rows ?? 0);
  const pages = filter ? 1 : Math.max(1, Math.ceil(total / size));
  const visibleCols = header.filter((h) => !hidden.has(h));
  const shown = useMemo(() => {
    const base = filter ? (rows ?? []).slice(page * size, page * size + size) : rows ?? [];
    if (!local.trim()) return base;
    const n = local.toLowerCase();
    return base.filter((r) => visibleCols.some((c) => String(r[c] ?? "").toLowerCase().includes(n)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, local, hidden, page, size, filter]);

  const cell = (col: string, v: unknown) => {
    if (v === undefined || v === null) return <span className="text-slate-300">—</span>;
    if (v === "••••••") return <span className="inline-flex items-center gap-1 text-slate-400"><Lock className="size-3" />masked</span>;
    if (typeof v === "boolean") return <Badge color={v ? "green" : "gray"}>{v ? "true" : "false"}</Badge>;
    if (typeof v === "number" && /date|time|dt$|_at$/i.test(col)) {
      const d = excelSerial(v);
      if (d) return <span title={String(v)}>{d}</span>;
    }
    if (typeof v === "number") return <span className="tabular-nums">{Number.isInteger(v) ? v.toLocaleString("en-IN") : v.toLocaleString("en-IN", { maximumFractionDigits: 4 })}</span>;
    const s = String(v);
    return s.length > 60 ? <span title={s}>{s.slice(0, 60)}…</span> : s;
  };

  const exportAll = async () => {
    if (!meta) return;
    setExporting(true);
    try {
      const ref = collection(db, "rawTables", id, "rows");
      const out: Doc[] = [];
      if (filter) out.push(...(rows ?? []));
      else {
        let last = 0;
        for (;;) {
          const s = await getDocs(query(ref, where("_i", ">", last), orderBy("_i"), limit(2000)));
          if (s.empty) break;
          s.docs.forEach((d) => out.push(d.data() as Doc));
          last = (s.docs[s.docs.length - 1].data() as Doc)._i;
          if (s.size < 2000) break;
        }
      }
      downloadCsv(`${dbId}_${meta.table}`, out, header.map((h) => ({ key: h, label: h })));
    } finally {
      setExporting(false);
    }
  };

  if (err) return <ErrorBox error={err} />;
  return (
    <>
      <PageHeader title={meta?.table ?? "…"} icon={Table2} tone="violet"
        subtitle={meta && <><Link to={`/data/${dbId}`} className="font-semibold text-brand-600 hover:underline">{meta.dbName}</Link> · {num(meta.rows)} rows · {meta.columnCount} columns{PURPOSE[meta.table] ? ` · ${PURPOSE[meta.table]}` : ""}</>}
        actions={
          <>
            <button className="btn-ghost" onClick={() => setShowCols(true)}><Columns3 className="size-4" /> Columns {hidden.size ? `(${header.length - hidden.size}/${header.length})` : ""}</button>
            <button className="btn-primary" onClick={exportAll} disabled={exporting || !meta?.rows}><Download className="size-4" /> {exporting ? "Exporting…" : filter ? "Export filtered" : "Export all"}</button>
          </>
        } />

      <Card className="mb-4 flex flex-wrap items-center gap-3 p-4">
        <Filter className="size-4 text-muted" />
        <select className="input w-auto py-2" value={draft.col} onChange={(e) => setDraft({ ...draft, col: e.target.value })}>
          {header.map((h) => <option key={h}>{h}</option>)}
        </select>
        <span className="text-sm font-bold text-muted">=</span>
        <input className="input w-56 py-2" placeholder="exact value" value={draft.value} onChange={(e) => setDraft({ ...draft, value: e.target.value })}
          onKeyDown={(e) => e.key === "Enter" && draft.value && (setPage(0), setFilter({ ...draft }))} />
        <button className="btn-ghost" disabled={!draft.value} onClick={() => { setPage(0); setFilter({ ...draft }); }}>Apply</button>
        {filter && <button className="btn-ghost" onClick={() => { setFilter(null); setFilterCount(null); setPage(0); }}><X className="size-4" /> {filter.col} = {filter.value}</button>}
        <div className="relative ml-auto min-w-52">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <input className="input py-2 pl-9" placeholder="Search this page…" value={local} onChange={(e) => setLocal(e.target.value)} />
        </div>
      </Card>

      <div className="card overflow-hidden">
        <div className="max-h-[calc(100vh-330px)] min-h-72 overflow-auto">
          <table className="w-full border-separate border-spacing-0">
            <thead>
              <tr>
                <th className="th cursor-default text-slate-400">#</th>
                {visibleCols.map((h) => {
                  const c = typeOf.get(h);
                  return (
                    <th key={h} className="th cursor-default" title={c?.type ? `${c.type}${c.length ? `(${c.length})` : ""}${c.nullable === false ? " · NOT NULL" : ""}` : undefined}>
                      <span className="inline-flex items-center gap-1">{c?.key === "PK" && <KeyRound className="size-3 text-amber-500" />}{h}</span>
                      {c?.type && <div className="text-[9px] font-medium tracking-normal text-slate-400 normal-case">{c.type}</div>}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {!rows && Array.from({ length: 10 }).map((_, i) => <tr key={i}><td className="td" colSpan={visibleCols.length + 1}><Skeleton className="h-4" /></td></tr>)}
              {shown.map((r, i) => (
                <motion.tr key={r.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: Math.min(i, 20) * 0.01 }} onClick={() => setOpen(r)} className="cursor-pointer hover:bg-brand-50/60">
                  <td className="td text-xs text-slate-400 tabular-nums">{r._i}</td>
                  {visibleCols.map((h) => <td key={h} className="td max-w-80 truncate">{cell(h, r[h])}</td>)}
                </motion.tr>
              ))}
            </tbody>
          </table>
          {rows && !shown.length && <Empty title={meta?.rows ? "No matching rows" : "This table is empty in the backup"} />}
        </div>
        <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3 text-sm text-muted">
          <span><b className="text-ink">{num(total)}</b> {filter ? "matching rows" : "rows"}{filter && (filterCount ?? 0) > 1000 ? " (first 1,000 loaded)" : ""}</span>
          <select className="input w-auto py-1.5" value={size} onChange={(e) => { setSize(Number(e.target.value)); setPage(0); }}>
            {PAGE_SIZES.map((s) => <option key={s} value={s}>{s} / page</option>)}
          </select>
          {!filter && (
            <div className="ml-auto flex items-center gap-1">
              <button className="btn-ghost px-2 py-1.5" disabled={page === 0} onClick={() => setPage(0)}><ChevronsLeft className="size-4" /></button>
              <button className="btn-ghost px-2 py-1.5" disabled={page === 0} onClick={() => setPage(page - 1)}><ChevronLeft className="size-4" /></button>
              <span className="px-2">Page</span>
              <input
                className="input w-20 py-1.5 text-center"
                type="number"
                min={1}
                max={pages}
                value={pageStr ?? String(page + 1)}
                onChange={(e) => {
                  const raw = e.target.value;
                  setPageStr(raw);
                  const n = Number(raw);
                  if (raw.trim() !== "" && Number.isFinite(n) && n >= 1) {
                    setPage(Math.min(pages, Math.floor(n)) - 1);
                  }
                }}
                onBlur={() => setPageStr(null)}
              />
              <span className="px-1">of {num(pages)}</span>
              <button className="btn-ghost px-2 py-1.5" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}><ChevronRight className="size-4" /></button>
              <button className="btn-ghost px-2 py-1.5" disabled={page >= pages - 1} onClick={() => setPage(pages - 1)}><ChevronsRight className="size-4" /></button>
            </div>
          )}
        </div>
      </div>

      <Drawer open={showCols} onClose={() => setShowCols(false)} title="Columns" subtitle={`${header.length - hidden.size} of ${header.length} visible`} width={420}>
        <div className="mb-3 flex gap-2">
          <button className="btn-ghost flex-1" onClick={() => setHidden(new Set())}>Show all</button>
          <button className="btn-ghost flex-1" onClick={() => setHidden(new Set(header.filter((h) => !(rows ?? []).some((r) => r[h] !== undefined))))}>Hide empty</button>
        </div>
        {header.map((h) => {
          const c = typeOf.get(h);
          return (
            <label key={h} className="flex cursor-pointer items-center gap-3 border-b border-slate-100 py-2 text-sm">
              <input type="checkbox" className="accent-emerald-500" checked={!hidden.has(h)} onChange={(e) => { const s = new Set(hidden); e.target.checked ? s.delete(h) : s.add(h); setHidden(s); }} />
              <span className="flex-1 font-semibold">{h}</span>
              {c?.key && <Badge color="amber">{c.key}</Badge>}
              {c?.secret && <Badge color="red">masked</Badge>}
              {c?.type && <span className="text-xs text-muted">{c.type}</span>}
            </label>
          );
        })}
      </Drawer>

      <Drawer open={!!open} onClose={() => setOpen(null)} title={`Row ${open?._i ?? ""}`} subtitle={meta?.table} width={620}>
        {open && header.map((h) => <KV key={h} label={h} value={open[h] === undefined ? <span className="text-slate-300">—</span> : cell(h, open[h])} />)}
      </Drawer>
    </>
  );
}
