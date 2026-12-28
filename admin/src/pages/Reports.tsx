import clsx from "clsx";
import { motion } from "framer-motion";
import { BarChart3, Download, FileSpreadsheet, FileText, Lock, RefreshCw, Search, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { isAdminRole, useAuth } from "../auth";
import { SearchSelect } from "../components/Forms";
import { Badge, Card, Empty, ErrorBox, GRADIENTS, PageHeader, Skeleton } from "../components/ui";
import { api } from "../firebase";
import { useCollection } from "../lib/data";
import { downloadCsv, downloadExcel, downloadJson, fmtDate, inr, inrShort, num, printPdfReport } from "../lib/format";
import { REPORT_CATEGORIES, REPORTS, type FilterKey, type ReportCategoryId } from "./reportCatalog";

interface ColDef {
  key: string;
  label: string;
  type?: "money" | "qty" | "pct" | "date" | "bool";
  align?: "right" | "center";
}

interface ReportRow extends Record<string, unknown> {
  _kind?: "group" | "sub" | "row" | "subtotal" | "grand";
  _highlight?: "yellow" | "red" | "emerald";
  _groupTitle?: string;
}

interface TAccountSection {
  title: string;
  leftTitle: string;
  rightTitle: string;
  leftRows: Array<{ label: string; amount: number; bold?: boolean }>;
  rightRows: Array<{ label: string; amount: number; bold?: boolean }>;
  leftTotal: number;
  rightTotal: number;
}

interface RepData {
  columns: ColDef[];
  rows: ReportRow[];
  summary?: Array<{ label: string; value: number | string; type?: "money" | "qty" | "pct" }>;
  chart?: Array<{ label: string; value: number }>;
  headerMeta?: Array<{ label: string; value: string }>;
  tAccount?: { sections: TAccountSection[] };
  gstJson?: unknown;
}

const isoLocal = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);

export default function Reports() {
  const { profile } = useAuth();
  const isAdmin = isAdminRole(profile?.role);

  const visibleReports = useMemo(
    () => (isAdmin ? REPORTS : REPORTS.filter((r) => !r.adminOnly)),
    [isAdmin],
  );

  const now = new Date();
  const fyStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;

  const [category, setCategory] = useState<"all" | ReportCategoryId>("all");
  const [reportSearch, setReportSearch] = useState("");
  const [type, setType] = useState<string>("salesmanProductSale");
  const [from, setFrom] = useState(`${fyStartYear}-04-01`);
  const [to, setTo] = useState(isoLocal(now));

  // Contextual filters
  const [mrId, setMrId] = useState("");
  const [partyId, setPartyId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [productId, setProductId] = useState("");
  const [mfg, setMfg] = useState("");
  const [bookType, setBookType] = useState("all");
  const [returnType, setReturnType] = useState("all");
  const [isCash, setIsCash] = useState("all");
  const [vouchType, setVouchType] = useState("all");
  const [bookId, setBookId] = useState("");
  const [ledgerKind, setLedgerKind] = useState<"party" | "supplier" | "expense" | "ledger">("party");
  const [ledgerId, setLedgerId] = useState("");
  const [inactiveDays, setInactiveDays] = useState("90");
  const [nonMovingOnly, setNonMovingOnly] = useState(false);
  const [hideZeroStock, setHideZeroStock] = useState(true);
  const [includeReturns, setIncludeReturns] = useState(false);
  const [includeStockInPnl, setIncludeStockInPnl] = useState(false);
  const [commOverride, setCommOverride] = useState("");
  const [subTab, setSubTab] = useState("");
  const [tableFilter, setTableFilter] = useState("");
  const [showChart, setShowChart] = useState(true);

  const [rep, setRep] = useState<RepData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  // Master data for dropdown filters
  const users = useCollection("users");
  const parties = useCollection("parties");
  const suppliers = useCollection("suppliers");
  const products = useCollection("products");
  const cashBankAccounts = useCollection("cashBankAccounts");
  const expenseCategories = useCollection("expenseCategories");
  const ledgers = useCollection("ledgers");

  const def = visibleReports.find((r) => r.type === type) ?? visibleReports[0];
  const hasFilter = (k: FilterKey) => def.filters.includes(k);

  // Ensure valid subTab when switching reports (e.g. #26 GST or #27 P&L)
  useEffect(() => {
    if (def.subTabs?.length) {
      if (!def.subTabs.some((s) => s.id === subTab)) setSubTab(def.subTabs[0].id);
    } else if (subTab) {
      setSubTab("");
    }
    setTableFilter("");
  }, [def.type]); // eslint-disable-line react-hooks/exhaustive-deps

  const manufacturers = useMemo(
    () => [...new Set((products.data ?? []).map((p) => String(p.company ?? "").trim()).filter(Boolean))].sort(),
    [products.data],
  );
  const mrOpts = useMemo(
    () => (users.data ?? []).filter((u) => u.active !== false).map((u) => ({ id: u.id, label: String(u.name || u.username), sub: u.username ? `@${u.username}` : undefined })).sort((a, b) => a.label.localeCompare(b.label)),
    [users.data],
  );
  const partyOpts = useMemo(
    () => (parties.data ?? []).filter((p) => p.active !== false).map((p) => ({ id: p.id, label: String(p.name), sub: [p.areaName, p.gstNo].filter(Boolean).join(" · ") })).sort((a, b) => a.label.localeCompare(b.label)),
    [parties.data],
  );
  const supplierOpts = useMemo(
    () => (suppliers.data ?? []).filter((s) => s.active !== false).map((s) => ({ id: s.id, label: String(s.name), sub: [s.city, s.gstNo].filter(Boolean).join(" · ") })).sort((a, b) => a.label.localeCompare(b.label)),
    [suppliers.data],
  );
  const prodOpts = useMemo(
    () => (products.data ?? []).map((p) => ({ id: p.id, label: String(p.name), sub: String(p.company || "") })).sort((a, b) => a.label.localeCompare(b.label)),
    [products.data],
  );
  const ledgerOpts = useMemo(() => {
    if (ledgerKind === "party") return partyOpts;
    if (ledgerKind === "supplier") return supplierOpts;
    if (ledgerKind === "expense") return (expenseCategories.data ?? []).filter((e) => e.active !== false).map((e) => ({ id: e.id, label: String(e.name), sub: e.altName || undefined })).sort((a, b) => a.label.localeCompare(b.label));
    return (ledgers.data ?? []).filter((l) => l.active !== false).map((l) => ({ id: l.id, label: String(l.name), sub: String(l.group || "") })).sort((a, b) => a.label.localeCompare(b.label));
  }, [ledgerKind, partyOpts, supplierOpts, expenseCategories.data, ledgers.data]);

  const cashAccs = useMemo(() => (cashBankAccounts.data ?? []).filter((a) => a.book === "cash"), [cashBankAccounts.data]);
  const bankAccs = useMemo(() => (cashBankAccounts.data ?? []).filter((a) => a.book === "bank"), [cashBankAccounts.data]);

  const filteredCatalog = useMemo(() => {
    const q = reportSearch.trim().toLowerCase();
    return visibleReports.filter(
      (r) =>
        (category === "all" || r.category === category) &&
        (!q || r.title.toLowerCase().includes(q) || r.desc.toLowerCase().includes(q)),
    );
  }, [visibleReports, category, reportSearch]);

  useEffect(() => {
    let alive = true;
    const effectiveSub = def.subTabs?.some((s) => s.id === subTab) ? subTab : def.subTabs?.[0]?.id;
    setLoading(true);
    setErr(null);
    api<RepData>("getReport", {
      type: def.type,
      from: new Date(`${from}T00:00:00+05:30`).getTime(),
      to: new Date(`${to}T23:59:59+05:30`).getTime(),
      mrId: hasFilter("mr") ? (mrId || null) : null,
      partyId: hasFilter("party") ? (partyId || null) : null,
      supplierId: hasFilter("supplier") ? (supplierId || null) : null,
      productId: hasFilter("product") ? (productId || null) : null,
      manufacturer: hasFilter("mfg") ? (mfg || null) : null,
      bookType: hasFilter("bookType") ? bookType : null,
      returnType: hasFilter("returnType") ? returnType : null,
      isCash: hasFilter("isCash") ? isCash : null,
      vouchType: hasFilter("vouchType") ? vouchType : null,
      bookId: hasFilter("cashBook") || hasFilter("bankBook") ? (bookId || null) : null,
      ledgerKind: hasFilter("ledger") ? ledgerKind : null,
      ledgerId: hasFilter("ledger") ? (ledgerId || null) : null,
      inactiveDays: hasFilter("inactiveDays") ? (Number(inactiveDays) || 90) : null,
      nonMovingOnly: hasFilter("nonMovingOnly") ? nonMovingOnly : false,
      hideZeroStock: hasFilter("hideZeroStock") ? hideZeroStock : false,
      includeReturns: hasFilter("includeReturns") ? includeReturns : false,
      includeStockInPnl: hasFilter("includeStockInPnl") ? includeStockInPnl : false,
      commPctOverride: hasFilter("commOverride") && commOverride ? Number(commOverride) : null,
      subTab: effectiveSub || null,
    })
      .then((res) => { if (alive) setRep(res); })
      .catch((e) => { if (alive) setErr(e?.message || String(e)); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [
    def.type, from, to, mrId, partyId, supplierId, productId, mfg,
    bookType, returnType, isCash, vouchType, bookId, ledgerKind, ledgerId,
    inactiveDays, nonMovingOnly, hideZeroStock, includeReturns, includeStockInPnl, commOverride,
    subTab, reloadTick,
  ]); // eslint-disable-line react-hooks/exhaustive-deps

  const fmtCell = (v: unknown, t?: string) => {
    if (v == null || v === "") return "—";
    if (t === "money") return inr(v);
    if (t === "pct") return `${Number(v).toFixed(1)}%`;
    if (t === "date") return fmtDate(v);
    if (t === "qty") return num(v);
    return String(v);
  };

  const applyPreset = (preset: "today" | "month" | "90d" | "fy") => {
    const t = new Date();
    const toStr = isoLocal(t);
    if (preset === "today") { setFrom(toStr); setTo(toStr); return; }
    if (preset === "month") { setFrom(`${toStr.slice(0, 8)}01`); setTo(toStr); return; }
    if (preset === "90d") { setFrom(isoLocal(new Date(t.getTime() - 90 * 864e5))); setTo(toStr); return; }
    setFrom(`${fyStartYear}-04-01`);
    setTo(toStr);
  };

  const displayRows = useMemo(() => {
    if (!rep?.rows) return [];
    const q = tableFilter.trim().toLowerCase();
    if (!q) return rep.rows;
    return rep.rows.filter((r) => {
      if (r._kind === "grand") return true;
      if (r._kind === "group" || r._kind === "sub") return String(r._groupTitle ?? "").toLowerCase().includes(q);
      return rep.columns.some((c) => String(r[c.key] ?? "").toLowerCase().includes(q));
    });
  }, [rep, tableFilter]);

  const exportTitle = `${def.title}${subTab ? ` (${def.subTabs?.find((s) => s.id === subTab)?.label ?? subTab})` : ""}`;
  const exportSlug = `${def.type}_${from}_${to}`;

  const handleExcel = () => {
    if (!rep) return;
    downloadExcel(exportSlug, def.title, displayRows, rep.columns);
  };

  const handleCsv = () => {
    if (!rep) return;
    const flat = displayRows.map((r) => {
      if (r._kind === "group" || r._kind === "sub") {
        return { [rep.columns[0]?.key ?? "group"]: r._groupTitle ?? "", ...Object.fromEntries(rep.columns.slice(1).map((c) => [c.key, ""])) };
      }
      return Object.fromEntries(rep.columns.map((c) => [c.key, r[c.key]]));
    });
    downloadCsv(exportSlug, flat, rep.columns);
  };

  const handlePdf = () => {
    if (!rep) return;
    const summaryStrings = (rep.summary ?? []).map((s) => ({
      label: s.label,
      value: s.type === "money" ? inr(s.value) : s.type === "qty" ? num(s.value) : String(s.value),
    }));
    const pdfRows = displayRows.map((r) => {
      const base: Record<string, unknown> = {
        _kind: r._kind,
        _highlight: r._highlight,
        _groupTitle: r._groupTitle,
      };
      for (const c of rep.columns) {
        base[c.key] = fmtCell(r[c.key], c.type);
      }
      return base;
    });
    printPdfReport({
      title: exportTitle,
      subtitle: `Period: ${from} to ${to}`,
      headerMeta: rep.headerMeta,
      summary: summaryStrings,
      columns: rep.columns.map((c) => ({ key: c.key, label: c.label, align: c.align === "right" ? "right" : undefined })),
      rows: pdfRows,
      tAccount: rep.tAccount,
    });
  };

  const isNumericCol = (c: ColDef) => c.type === "money" || c.type === "qty" || c.type === "pct" || c.align === "right";

  return (
    <div className="space-y-4">
      <PageHeader
        title="Reports"
        icon={BarChart3}
        subtitle={`27 business, stock, GST & accounting reports (${visibleReports.length} available to your role)`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {rep?.gstJson != null && (
              <button type="button" className="btn-ghost border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100" onClick={() => downloadJson(`GSTR1_${from}_${to}`, rep.gstJson)}>
                <Download className="size-4" /> GSTR-1 JSON
              </button>
            )}
            <button type="button" className="btn-ghost" disabled={!rep || loading} onClick={handlePdf}>
              <FileText className="size-4" /> PDF
            </button>
            <button type="button" className="btn-ghost" disabled={!rep || loading} onClick={handleExcel}>
              <FileSpreadsheet className="size-4" /> Excel
            </button>
            <button type="button" className="btn-ghost" disabled={!rep || loading} onClick={handleCsv}>
              <Download className="size-4" /> CSV
            </button>
            <button type="button" className="btn-primary" disabled={loading} onClick={() => setReloadTick((x) => x + 1)}>
              <RefreshCw className={clsx("size-4", loading && "animate-spin")} /> Refresh
            </button>
          </div>
        }
      />

      {/* Category tabs + search */}
      <Card className="p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
          <div className="flex flex-wrap gap-1.5">
            {REPORT_CATEGORIES.map((c) => {
              const count = c.id === "all" ? visibleReports.length : visibleReports.filter((r) => r.category === c.id).length;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCategory(c.id)}
                  className={clsx(
                    "rounded-lg px-3 py-1.5 text-xs font-bold transition",
                    category === c.id ? "bg-brand-600 text-white shadow-sm" : "bg-slate-100 text-slate-700 hover:bg-slate-200",
                  )}
                >
                  {c.label} {c.id !== "all" ? `(${count})` : ""}
                </button>
              );
            })}
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-2.5 left-3 size-3.5 text-muted" />
            <input
              value={reportSearch}
              onChange={(e) => setReportSearch(e.target.value)}
              placeholder="Search report name…"
              className="input h-8 pl-8 text-xs"
            />
          </div>
        </div>

        {/* Report Selector Grid */}
        <div className="grid max-h-60 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredCatalog.map((r) => {
            const Icon = r.icon;
            const active = r.type === def.type;
            return (
              <button
                key={r.type}
                type="button"
                onClick={() => setType(r.type)}
                className={clsx(
                  "flex items-start gap-2.5 rounded-xl border p-2.5 text-left transition-all",
                  active
                    ? "border-brand-500 bg-brand-50/70 ring-2 ring-brand-200"
                    : "border-line bg-white hover:border-slate-300 hover:bg-slate-50",
                )}
              >
                <div className={clsx("mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-gradient-to-br text-white shadow-sm", GRADIENTS[r.tone as keyof typeof GRADIENTS] ?? GRADIENTS.emerald)}>
                  <Icon className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-bold text-ink">{r.title}</div>
                  <div className="mt-0.5 line-clamp-1 text-[11px] text-muted">{r.desc}</div>
                  <div className="mt-1 flex gap-1">
                    {r.adminOnly && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                        <Lock className="size-2.5" /> Admin only
                      </span>
                    )}
                    {r.salesmanScoped && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800">
                        <ShieldCheck className="size-2.5" /> Salesman
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </Card>

      {/* Active Report Header & Filters */}
      <Card className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-extrabold text-ink">{def.title}</h2>
              {def.adminOnly && <Badge color="amber">Admin Only</Badge>}
            </div>
            <p className="mt-0.5 text-xs text-muted">{def.desc}</p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {([["today", "Today"], ["month", "This Month"], ["90d", "Last 90d"], ["fy", `FY ${fyStartYear}-${String(fyStartYear + 1).slice(-2)}`]] as const).map(([k, lbl]) => (
              <button key={k} type="button" onClick={() => applyPreset(k)} className="rounded-lg border border-line bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                {lbl}
              </button>
            ))}
            {rep?.chart && rep.chart.length > 0 && (
              <button type="button" onClick={() => setShowChart((v) => !v)} className={clsx("rounded-lg border px-2.5 py-1 text-xs font-bold", showChart ? "border-brand-300 bg-brand-50 text-brand-700" : "border-line bg-white text-muted")}>
                {showChart ? "Hide Chart" : "Show Chart"}
              </button>
            )}
          </div>
        </div>

        {/* Dynamic Filter Controls */}
        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          <label className="block">
            <span className="mb-1 block text-[11px] font-bold text-muted uppercase">From</span>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="input h-9 text-xs" />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-bold text-muted uppercase">To</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="input h-9 text-xs" />
          </label>

          {hasFilter("mr") && (
            <div>
              <span className="mb-1 block text-[11px] font-bold text-muted uppercase">Salesman</span>
              <SearchSelect options={mrOpts} value={mrId} onChange={setMrId} placeholder="All salesmen…" />
            </div>
          )}
          {hasFilter("party") && (
            <div>
              <span className="mb-1 block text-[11px] font-bold text-muted uppercase">Party</span>
              <SearchSelect options={partyOpts} value={partyId} onChange={setPartyId} placeholder="All parties…" />
            </div>
          )}
          {hasFilter("supplier") && (
            <div>
              <span className="mb-1 block text-[11px] font-bold text-muted uppercase">Supplier</span>
              <SearchSelect options={supplierOpts} value={supplierId} onChange={setSupplierId} placeholder="All suppliers…" />
            </div>
          )}
          {hasFilter("product") && (
            <div>
              <span className="mb-1 block text-[11px] font-bold text-muted uppercase">Product</span>
              <SearchSelect options={prodOpts} value={productId} onChange={setProductId} placeholder={def.type === "productLedger" ? "Select product…" : "All products…"} />
            </div>
          )}
          {hasFilter("mfg") && (
            <label className="block">
              <span className="mb-1 block text-[11px] font-bold text-muted uppercase">Manufacturer</span>
              <select value={mfg} onChange={(e) => setMfg(e.target.value)} className="input h-9 text-xs">
                <option value="">All manufacturers</option>
                {manufacturers.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </label>
          )}
          {hasFilter("bookType") && (
            <label className="block">
              <span className="mb-1 block text-[11px] font-bold text-muted uppercase">Book Type</span>
              <select value={bookType} onChange={(e) => setBookType(e.target.value)} className="input h-9 text-xs">
                <option value="all">All (Tax Inv + Challan)</option>
                <option value="invoice">Tax Invoice Only</option>
                <option value="challan">Challan Only</option>
              </select>
            </label>
          )}
          {hasFilter("returnType") && (
            <label className="block">
              <span className="mb-1 block text-[11px] font-bold text-muted uppercase">Return Type</span>
              <select value={returnType} onChange={(e) => setReturnType(e.target.value)} className="input h-9 text-xs">
                <option value="all">All Returns</option>
                <option value="normal">Normal (R)</option>
                <option value="expired">Expired (E)</option>
                <option value="damaged">Damaged (D)</option>
              </select>
            </label>
          )}
          {hasFilter("isCash") && (
            <label className="block">
              <span className="mb-1 block text-[11px] font-bold text-muted uppercase">Bill Mode</span>
              <select value={isCash} onChange={(e) => setIsCash(e.target.value)} className="input h-9 text-xs">
                <option value="all">All (Cash + Credit)</option>
                <option value="cash">Cash Only</option>
                <option value="credit">Credit Only</option>
              </select>
            </label>
          )}
          {hasFilter("commOverride") && (
            <label className="block">
              <span className="mb-1 block text-[11px] font-bold text-muted uppercase">Comm % Override</span>
              <input type="number" step="0.1" min={0} max={100} value={commOverride} onChange={(e) => setCommOverride(e.target.value)} placeholder="Configured %" className="input h-9 text-xs" />
            </label>
          )}
          {hasFilter("vouchType") && (
            <label className="block">
              <span className="mb-1 block text-[11px] font-bold text-muted uppercase">Voucher Type</span>
              <select value={vouchType} onChange={(e) => setVouchType(e.target.value)} className="input h-9 text-xs">
                <option value="all">All Vouchers</option>
                <option value="SL">SL (Sales)</option>
                <option value="SR">SR (Sales Return)</option>
                <option value="PU">PU (Purchase)</option>
                <option value="PR">PR (Purchase Return)</option>
                <option value="CB">CB (Cash Book)</option>
                <option value="BK">BK (Bank Book)</option>
                <option value="RCP">RCP (Receipt)</option>
                <option value="SM">SM (Sample)</option>
              </select>
            </label>
          )}
          {hasFilter("cashBook") && (
            <label className="block">
              <span className="mb-1 block text-[11px] font-bold text-muted uppercase">Cash Account</span>
              <select value={bookId} onChange={(e) => setBookId(e.target.value)} className="input h-9 text-xs">
                <option value="">Default Cash Book</option>
                {cashAccs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
          )}
          {hasFilter("bankBook") && (
            <label className="block">
              <span className="mb-1 block text-[11px] font-bold text-muted uppercase">Bank Account</span>
              <select value={bookId} onChange={(e) => setBookId(e.target.value)} className="input h-9 text-xs">
                <option value="">Default Bank Book</option>
                {bankAccs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
          )}
          {hasFilter("ledger") && (
            <>
              <label className="block">
                <span className="mb-1 block text-[11px] font-bold text-muted uppercase">Account Head</span>
                <select value={ledgerKind} onChange={(e) => { setLedgerKind(e.target.value as typeof ledgerKind); setLedgerId(""); }} className="input h-9 text-xs">
                  <option value="party">Customer / Party (Debtors)</option>
                  <option value="supplier">Supplier (Creditors)</option>
                  <option value="expense">Expense Head</option>
                  <option value="ledger">General Ledger</option>
                </select>
              </label>
              <div className="sm:col-span-2">
                <span className="mb-1 block text-[11px] font-bold text-muted uppercase">Select Account</span>
                <SearchSelect options={ledgerOpts} value={ledgerId} onChange={setLedgerId} placeholder="Pick account for ledger statement…" />
              </div>
            </>
          )}
          {hasFilter("inactiveDays") && (
            <label className="block">
              <span className="mb-1 block text-[11px] font-bold text-muted uppercase">{def.category === "books" ? "Min Due Days" : "Non-Moving Days"}</span>
              <input type="number" min={0} value={inactiveDays} onChange={(e) => setInactiveDays(e.target.value)} className="input h-9 text-xs" />
            </label>
          )}
        </div>

        {/* Boolean toggles row */}
        {(hasFilter("nonMovingOnly") || hasFilter("hideZeroStock") || hasFilter("includeReturns") || hasFilter("includeStockInPnl")) && (
          <div className="mt-3 flex flex-wrap gap-4 border-t border-line/60 pt-2.5 text-xs font-semibold text-ink">
            {hasFilter("nonMovingOnly") && (
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" checked={nonMovingOnly} onChange={(e) => setNonMovingOnly(e.target.checked)} className="size-4 accent-amber-500" />
                Only show Non-Moving Stock ({inactiveDays || 90}+ days — Yellow)
              </label>
            )}
            {hasFilter("hideZeroStock") && (
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" checked={hideZeroStock} onChange={(e) => setHideZeroStock(e.target.checked)} className="size-4 accent-brand-600" />
                Hide Zero-Movement Items
              </label>
            )}
            {hasFilter("includeReturns") && (
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" checked={includeReturns} onChange={(e) => setIncludeReturns(e.target.checked)} className="size-4 accent-brand-600" />
                Deduct Sales Returns from Total
              </label>
            )}
            {hasFilter("includeStockInPnl") && (
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" checked={includeStockInPnl} onChange={(e) => setIncludeStockInPnl(e.target.checked)} className="size-4 accent-violet-600" />
                Include Opening &amp; Closing Stock Valuation in Trading A/C
              </label>
            )}
          </div>
        )}

        {/* Sub-tabs for GST & Financial Statements */}
        {def.subTabs && (
          <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line pt-3">
            {def.subTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={clsx(
                  "rounded-lg px-3 py-1.5 text-xs font-bold transition",
                  subTab === t.id ? "bg-slate-900 text-white shadow-sm" : "bg-slate-100 text-slate-700 hover:bg-slate-200",
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </Card>

      {err && <ErrorBox error={err} />}
      {loading && (
        <div className="space-y-3">
          <Skeleton className="h-20" />
          <Skeleton className="h-64" />
        </div>
      )}

      {!loading && rep && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
          {/* Header Meta Strip (Ledger info, Yellow Legend, Stock info) */}
          {!!rep.headerMeta?.length && (
            <Card className="flex flex-wrap items-center gap-x-6 gap-y-2 border-sky-200 bg-sky-50/50 px-4 py-2.5 text-xs">
              {rep.headerMeta.map((m) => (
                <div key={m.label} className="flex items-center gap-1.5">
                  <span className="font-bold text-slate-600">{m.label}:</span>
                  <span className={clsx("font-extrabold text-ink", m.label.includes("Yellow") && "rounded bg-yellow-200 px-2 py-0.5 text-yellow-950")}>{m.value}</span>
                </div>
              ))}
            </Card>
          )}

          {/* KPI Summary Strip */}
          {!!rep.summary?.length && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {rep.summary.map((s) => (
                <Card key={s.label} className="p-4">
                  <div className="text-xs font-semibold text-muted">{s.label}</div>
                  <div className="mt-1 text-xl font-extrabold text-ink tabular-nums">
                    {s.type === "money" ? inrShort(s.value) : s.type === "qty" ? num(s.value) : String(s.value)}
                  </div>
                </Card>
              ))}
            </div>
          )}

          {/* Chart Card */}
          {showChart && !!rep.chart?.length && (
            <Card className="p-4">
              <div className="mb-2 text-xs font-extrabold tracking-wide text-muted uppercase">{def.title} — Chart</div>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={rep.chart.slice(0, 15)}>
                  <defs>
                    <linearGradient id="repBar" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10b981" />
                      <stop offset="100%" stopColor="#0ea5e9" />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="4 4" stroke="#eef2f7" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748b" }} interval={0} angle={-20} textAnchor="end" height={64} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={(v) => inrShort(v)} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={86} />
                  <Tooltip formatter={(v) => inr(v)} contentStyle={{ borderRadius: 12 }} />
                  <Bar dataKey="value" radius={[7, 7, 0, 0]} animationDuration={700}>
                    {rep.chart.slice(0, 15).map((_, i) => <Cell key={i} fill="url(#repBar)" />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </Card>
          )}

          {/* Two-Sided T-Account Rendering (#27 Trading & P&L, Trial Balance, Balance Sheet) */}
          {rep.tAccount?.sections?.length ? (
            <div className="space-y-4">
              {rep.tAccount.sections.map((sec) => {
                const maxLen = Math.max(sec.leftRows.length, sec.rightRows.length);
                return (
                  <Card key={sec.title} className="overflow-hidden">
                    <div className="border-b border-line bg-slate-900 px-4 py-2.5 text-xs font-extrabold tracking-wider text-white uppercase">
                      {sec.title}
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full border-separate border-spacing-0 text-xs">
                        <thead>
                          <tr>
                            <th className="th">{sec.leftTitle}</th>
                            <th className="th text-right">Amount</th>
                            <th className="th border-l border-line">{sec.rightTitle}</th>
                            <th className="th text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody>
                          {Array.from({ length: maxLen }, (_, i) => {
                            const l = sec.leftRows[i];
                            const r = sec.rightRows[i];
                            return (
                              <tr key={i} className="hover:bg-slate-50">
                                <td className={clsx("td", l?.bold && "font-extrabold text-emerald-800")}>{l?.label ?? ""}</td>
                                <td className={clsx("td text-right tabular-nums", l?.bold && "font-extrabold text-emerald-800")}>{l ? inr(l.amount) : ""}</td>
                                <td className={clsx("td border-l border-line", r?.bold && "font-extrabold text-sky-800")}>{r?.label ?? ""}</td>
                                <td className={clsx("td text-right tabular-nums", r?.bold && "font-extrabold text-sky-800")}>{r ? inr(r.amount) : ""}</td>
                              </tr>
                            );
                          })}
                          <tr className="bg-slate-100 font-extrabold">
                            <td className="td">Total</td>
                            <td className="td text-right tabular-nums">{inr(sec.leftTotal)}</td>
                            <td className="td border-l border-line">Total</td>
                            <td className="td text-right tabular-nums">{inr(sec.rightTotal)}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </Card>
                );
              })}
            </div>
          ) : (
            /* Grouped / Highlighted Table Rendering (#1..#26) */
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-slate-50/70 px-4 py-2.5">
                <div className="text-xs font-bold text-muted">
                  {num(displayRows.filter((r) => !r._kind || r._kind === "row").length)} rows
                  {displayRows.length > 2000 ? " · showing first 2,000 rows (use Excel / PDF / CSV for full data)" : ""}
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted" />
                  <input
                    value={tableFilter}
                    onChange={(e) => setTableFilter(e.target.value)}
                    placeholder="Filter table rows…"
                    className="input h-7 pl-7 text-xs"
                  />
                </div>
              </div>
              <div className="max-h-[640px] overflow-auto">
                <table className="w-full border-separate border-spacing-0 text-xs">
                  <thead className="sticky top-0 z-10">
                    <tr>
                      {rep.columns.map((c) => (
                        <th key={c.key} className={clsx("th whitespace-nowrap", isNumericCol(c) && "text-right", c.align === "center" && "text-center")}>
                          {c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {displayRows.slice(0, 2000).map((r, i) => {
                      if (r._kind === "group") {
                        return (
                          <tr key={i} className="bg-sky-50">
                            <td colSpan={rep.columns.length} className="border-b border-sky-200 px-3 py-1.5 font-extrabold text-sky-900">
                              {String(r._groupTitle ?? "")}
                            </td>
                          </tr>
                        );
                      }
                      if (r._kind === "sub") {
                        return (
                          <tr key={i} className="bg-amber-50/90">
                            <td colSpan={rep.columns.length} className="border-b border-amber-200 px-3 py-1 font-bold text-amber-900">
                              {String(r._groupTitle ?? r.description ?? r.accountName ?? "")}
                            </td>
                          </tr>
                        );
                      }
                      const rowClass = clsx(
                        r._kind === "grand" && "bg-slate-200/80 font-extrabold text-ink",
                        r._kind === "subtotal" && "bg-slate-100 font-bold text-ink",
                        r._highlight === "yellow" && "bg-yellow-100 hover:bg-yellow-200/70",
                        r._highlight === "red" && "bg-rose-50 hover:bg-rose-100/60",
                        !r._kind || (r._kind === "row" && !r._highlight && "hover:bg-brand-50/40"),
                      );
                      return (
                        <tr key={i} className={rowClass}>
                          {rep.columns.map((c) => (
                            <td
                              key={c.key}
                              className={clsx(
                                "td",
                                isNumericCol(c) && "text-right tabular-nums",
                                c.align === "center" && "text-center",
                              )}
                            >
                              {fmtCell(r[c.key], c.type)}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {!displayRows.length && <Empty title="No records found for the selected filters" />}
              </div>
            </Card>
          )}
        </motion.div>
      )}
    </div>
  );
}
