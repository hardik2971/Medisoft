import clsx from "clsx";
import { addDoc, collection, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, updateDoc, where } from "firebase/firestore";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, BellRing, CalendarClock, Check, Download, FileText, FileUp, HandCoins, Layers, PackagePlus, Pencil, Plus, Printer, RotateCcw, ShoppingBag, Trash2, Truck, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { DataTable, DateRange, type Column } from "../components/DataTable";
import { DateInput } from "../components/DateInput";
import { GST_SLABS, normGstin, panFromGst, ProductForm, SearchSelect } from "../components/Forms";
import { Badge, Card, Drawer, Empty, ErrorBox, KV, Modal, PageHeader, StatCard, Toast } from "../components/ui";
import { api, db } from "../firebase";
import { notifyChanged, useCollection, useRange, type Doc } from "../lib/data";
import { downloadCsv, fmtDate, fmtDateTime, fmtExpiry, inr, inrShort, num, toDate } from "../lib/format";
import { useFy } from "../lib/fy";
import { downloadPurchaseReturnPdf, printPurchaseReturn } from "../lib/invoice";
import { BillPaymentModal, PendingPaymentApprovals } from "./Accounts";

const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const SIX_MONTHS = 183 * 864e5;
const expMs = (b: Doc) => toDate(b.expiry)?.getTime() ?? Infinity;
export function expiryState(b: Doc): "expired" | "near" | "ok" {
  const t = expMs(b);
  return t < Date.now() ? "expired" : t <= Date.now() + SIX_MONTHS ? "near" : "ok";
}
export const ExpiryBadge = ({ b }: { b: Doc }) => {
  const st = expiryState(b);
  const label = b.expiryLabel || b.expiry ? fmtExpiry(b.expiryLabel, b.expiry) : "—";
  return <Badge color={st === "expired" ? "red" : st === "near" ? "amber" : "green"}>{label}{st === "expired" ? " · expired" : st === "near" ? " · near" : ""}</Badge>;
};

// =========================================================== Batch list (product drawer) & Batch modal / master
const r2 = (x: number) => Math.round(x * 100) / 100;

export function BatchModal({
  open,
  batch,
  defaultProductId,
  onClose,
  onSaved,
}: {
  open: boolean;
  batch: Doc | null;
  defaultProductId?: string;
  onClose: () => void;
  onSaved: (msg: string) => void;
}) {
  const productsQ = useCollection("products");
  const suppliersQ = useCollection("suppliers");
  const prods = useMemo(() => (productsQ.data ?? []).filter((p) => p.active !== false).sort((a, b) => String(a.name).localeCompare(String(b.name))), [productsQ.data]);
  const prodMap = useMemo(() => new Map(prods.map((p) => [p.id, p])), [prods]);
  const prodOpts = useMemo(() => prods.map((p) => ({ id: p.id, label: p.name, sub: [p.company, p.packing].filter(Boolean).join(" · ") })), [prods]);

  const initPid = String(batch?.productId ?? defaultProductId ?? "");
  const initP = prodMap.get(initPid);
  const n0 = (x: unknown, d = 0) => (x === undefined || x === null || x === "" ? d : Number(x) || 0);

  const [productId, setProductId] = useState(initPid);
  const [batchNo, setBatchNo] = useState(String(batch?.batchNo ?? ""));
  const [expiry, setExpiry] = useState(String(batch?.expiryLabel ?? (batch?.expiry ? fmtExpiry(batch.expiry) : "")));
  const [stock, setStock] = useState(String(batch?.stock ?? 0));
  const [mrp, setMrp] = useState(n0(batch?.mrp, n0(initP?.mrp)));
  const [rm, setRm] = useState(n0(batch?.retailMarginPct, n0(initP?.retailMarginPct, 23.81)));
  const [ptr, setPtr] = useState(n0(batch?.ptr, n0(initP?.ptr)));
  const [wm, setWm] = useState(n0(batch?.wholesaleMarginPct, n0(initP?.wholesaleMarginPct, 10)));
  const [pts, setPts] = useState(n0(batch?.pts, n0(initP?.pts)));
  const [netRate, setNetRate] = useState(n0(batch?.netRate, n0(initP?.netRate)));
  const [purchaseRate, setPurchaseRate] = useState(n0(batch?.purchaseRate, n0(initP?.purchaseRate)));
  const [discountPct, setDiscountPct] = useState(n0(batch?.discountPct, n0(initP?.discountPct)));
  const [transportPct, setTransportPct] = useState(1.5);
  const [bBuf, setBBuf] = useState<Record<string, string>>({});
  const [landingCost, setLandingCost] = useState(n0(batch?.landingCost, n0(initP?.landingCost)));
  const [purchaseDate, setPurchaseDate] = useState(() => {
    const dt = toDate(batch?.lastPurchaseDate ?? batch?.createdAt);
    return dt ? iso(dt) : iso(new Date());
  });
  const [supplierId, setSupplierId] = useState(String(batch?.supplierId ?? ""));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const selectProd = (pid: string) => {
    setProductId(pid);
    const p = prodMap.get(pid);
    if (!p || batch) return;
    const m = n0(p.mrp), rmp = n0(p.retailMarginPct, 23.81), wmp = n0(p.wholesaleMarginPct, 10);
    const ptrV = n0(p.ptr) || r2(m * (1 - rmp / 100));
    const ptsV = n0(p.pts) || r2(ptrV * (1 - wmp / 100));
    const pr = n0(p.purchaseRate), dp = n0(p.discountPct);
    setMrp(m); setRm(rmp); setPtr(ptrV); setWm(wmp); setPts(ptsV); setNetRate(n0(p.netRate));
    setPurchaseRate(pr); setDiscountPct(dp);
    setLandingCost(n0(p.landingCost) || r2(pr * (1 - dp / 100) * (1 + transportPct / 100)));
  };

  useEffect(() => {
    if (!batch && initPid && mrp === 0 && prodMap.has(initPid)) selectProd(initPid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prods.length]);

  const recalcLanding = (pr: number, dp: number, tp: number) => setLandingCost(r2(pr * (1 - dp / 100) * (1 + tp / 100)));
  const bNum = (key: string, val: number, onValid: (n: number) => void, step = "0.01") => ({
    type: "number" as const,
    step,
    min: 0,
    placeholder: "0",
    value: bBuf[key] !== undefined ? bBuf[key] : (val ? String(val) : ""),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value;
      setBBuf((b) => ({ ...b, [key]: raw }));
      const n = raw.trim() === "" ? 0 : Number(raw);
      if (Number.isFinite(n)) onValid(Math.max(0, n));
    },
    onBlur: () => setBBuf((b) => { const next = { ...b }; delete next[key]; return next; }),
  });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productId) return setErr("Select a product.");
    if (!batchNo.trim()) return setErr("Batch no. is required.");
    if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(fmtExpiry(expiry))) return setErr("Expiry must be MM/YY (e.g. 07/27).");
    if (!(mrp > 0)) return setErr("MRP must be greater than 0.");
    setBusy(true); setErr(null);
    try {
      const sup = (suppliersQ.data ?? []).find((s) => s.id === supplierId);
      await api("saveBatch", {
        batchId: batch?.id || undefined,
        productId,
        batchNo: batchNo.trim().toUpperCase(),
        expiry: fmtExpiry(expiry),
        stock: Number(stock) || 0,
        mrp,
        retailMarginPct: rm,
        wholesaleMarginPct: wm,
        ptr,
        pts,
        netRate,
        purchaseRate,
        discountPct,
        purchaseGstPct: n0(prodMap.get(productId)?.gstPct, n0(batch?.purchaseGstPct, 5)),
        landingCost,
        purchaseDate: new Date(purchaseDate + "T12:00:00+05:30").getTime(),
        supplierId: supplierId || undefined,
        supplierName: sup?.name ?? batch?.supplierName ?? undefined,
      });
      notifyChanged("batches", "products");
      onSaved(batch ? `Batch ${batchNo.toUpperCase()} updated` : `Batch ${batchNo.toUpperCase()} added`);
    } catch (e2: unknown) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} width={720} title={batch ? `Edit batch · ${batch.batchNo}` : "New batch"} subtitle="Product stays fixed; MRP, rates, landing cost, batch no. & stock are stored per batch">
      <form onSubmit={submit} className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="col-span-2 sm:col-span-3">
          <span className="label">Product *</span>
          <SearchSelect options={prodOpts} value={productId} onChange={selectProd} disabled={!!batch} placeholder="Select product…" clearable={!batch} />
        </div>
        <label><span className="label">Batch no. *</span><input className="input uppercase" value={batchNo} onChange={(e) => setBatchNo(e.target.value.toUpperCase())} placeholder="e.g. ST-9701" required /></label>
        <label><span className="label">Expiry (MM/YY) *</span><input className="input tabular-nums" maxLength={7} value={expiry} onChange={(e) => setExpiry(e.target.value)} onBlur={() => { const n = fmtExpiry(expiry); if (/^(0[1-9]|1[0-2])\/\d{2}$/.test(n)) setExpiry(n); }} placeholder="07/27" required /></label>
        <label><span className="label">Stock qty</span><input type="number" min={0} className="input tabular-nums" value={stock} onChange={(e) => setStock(e.target.value)} /></label>

        <label><span className="label">MRP ₹ *</span><input {...bNum("mrp", mrp, (v) => { setMrp(v); const p1 = r2(v * (1 - rm / 100)); setPtr(p1); setPts(r2(p1 * (1 - wm / 100))); })} className="input tabular-nums" required /></label>
        <label><span className="label">Retail margin %</span><input {...bNum("rm", rm, (v) => { setRm(v); const p1 = r2(mrp * (1 - v / 100)); setPtr(p1); setPts(r2(p1 * (1 - wm / 100))); })} className="input tabular-nums" /></label>
        <label><span className="label">PTR ₹</span><input {...bNum("ptr", ptr, (v) => { setPtr(v); if (mrp > 0) setRm(r2((1 - v / mrp) * 100)); setPts(r2(v * (1 - wm / 100))); })} className="input tabular-nums" /></label>

        <label><span className="label">Wholesale margin %</span><input {...bNum("wm", wm, (v) => { setWm(v); setPts(r2(ptr * (1 - v / 100))); })} className="input tabular-nums" /></label>
        <label><span className="label">PTS ₹</span><input {...bNum("pts", pts, (v) => { setPts(v); if (ptr > 0) setWm(r2((1 - v / ptr) * 100)); })} className="input tabular-nums" /></label>
        <label><span className="label">Net rate ₹</span><input {...bNum("netRate", netRate, setNetRate)} className="input tabular-nums" /></label>

        <label><span className="label">Purchase rate ₹</span><input {...bNum("purchaseRate", purchaseRate, (v) => { setPurchaseRate(v); recalcLanding(v, discountPct, transportPct); })} className="input tabular-nums" /></label>
        <label><span className="label">Pur. disc %</span><input {...bNum("discountPct", discountPct, (v) => { setDiscountPct(v); recalcLanding(purchaseRate, v, transportPct); })} className="input tabular-nums" /></label>

        <label><span className="label">Transport %</span><input {...bNum("transportPct", transportPct, (tp) => { setTransportPct(tp); recalcLanding(purchaseRate, discountPct, tp); }, "0.1")} className="input tabular-nums" /></label>
        <label><span className="label">Landing cost ₹</span><input {...bNum("landingCost", landingCost, setLandingCost)} className="input font-bold tabular-nums" /></label>
        <label><span className="label">Purchase date</span><DateInput value={purchaseDate} onChange={(v) => v && setPurchaseDate(v)} /></label>
        <label className="col-span-2 sm:col-span-3"><span className="label">Supplier</span>
          <select className="input" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            <option value="">Opening / Manual</option>
            {(suppliersQ.data ?? []).filter((s) => s.active !== false).sort((a, b) => a.name.localeCompare(b.name)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>

        {err && <div className="col-span-2 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700 sm:col-span-3">{err}</div>}
        <button className="btn-primary col-span-2 mt-1 sm:col-span-3" disabled={busy}>
          {busy ? <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <Check className="size-4" />}
          {batch ? "Save batch" : "Add batch"}
        </button>
      </form>
    </Modal>
  );
}

export function BatchList({ productId }: { productId: string }) {
  const [rows, setRows] = useState<Doc[] | null>(null);
  const [edit, setEdit] = useState<Doc | null | undefined>(undefined);
  const [toast, setToast] = useState<string | null>(null);
  const load = useCallback(() => getDocs(query(collection(db, "batches"), where("productId", "==", productId))).then((s) =>
    setRows(s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => expMs(a) - expMs(b)))), [productId]);
  useEffect(() => { load(); }, [load]);
  if (!rows) return <div className="shimmer h-32 rounded-xl" />;
  return (
    <div className="overflow-x-auto rounded-xl border border-line">
      <div className="flex items-center justify-between border-b border-line bg-slate-50 px-4 py-2.5 text-sm font-bold">
        <span>Batches ({rows.length})</span>
        <button type="button" className="btn-ghost py-1 text-xs" onClick={() => setEdit(null)}><Plus className="size-3.5" /> Add batch</button>
      </div>
      <table className="w-full text-sm">
        <thead><tr>{["Batch", "Expiry", "Pur. Date", "MRP", "PTR", "PTS", "Net", "Pur.", "Landing", "Stock", "Supplier", ""].map((h) => <th key={h} className="th cursor-default">{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((b) => (
            <tr key={b.id} className={Number(b.stock) <= 0 ? "bg-rose-50/50" : "bg-emerald-50/20"}>
              <td className="td font-semibold">{b.batchNo}</td><td className="td"><ExpiryBadge b={b} /></td>
              <td className="td text-xs text-muted">{fmtDate(b.lastPurchaseDate ?? b.createdAt)}</td>
              <td className="td tabular-nums">{inr(b.mrp)}</td><td className="td tabular-nums">{inr(b.ptr)}</td><td className="td tabular-nums">{inr(b.pts)}</td>
              <td className="td tabular-nums">{inr(b.netRate)}</td><td className="td tabular-nums">{inr(b.purchaseRate)}</td><td className="td tabular-nums">{inr(b.landingCost)}</td>
              <td className="td tabular-nums"><Badge color={Number(b.stock) > 0 ? "green" : "red"}>{num(b.stock)}</Badge></td><td className="td text-xs">{b.supplierName || "Opening stock"}</td>
              <td className="td"><button type="button" className="rounded p-1 text-muted hover:bg-brand-50 hover:text-brand-700" onClick={() => setEdit(b)}><Pencil className="size-3.5" /></button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <Empty title="No batches yet" message="Add a batch here or through a purchase bill." />}
      {edit !== undefined && <BatchModal open batch={edit} defaultProductId={productId} onClose={() => setEdit(undefined)} onSaved={(m) => { setEdit(undefined); setToast(m); load(); }} />}
      <Toast message={toast} onDone={() => setToast(null)} />
    </div>
  );
}

export function Batches() {
  const { selectedFy, isClosedView, isFrozenView } = useFy();
  const { data, error, refresh } = useCollection("batches");
  const [edit, setEdit] = useState<Doc | null | undefined>(undefined);
  const [toast, setToast] = useState<string | null>(null);
  const rows = useMemo(
    () =>
      [...(data ?? [])]
        .filter((b) => {
          const arch = String(b.archivedInFy || "");
          if (isClosedView) return !arch || arch === selectedFy.code || (b.fyClosingStock ?? {})[selectedFy.code] != null;
          return !arch;
        })
        .map((b) => {
          const closedQty = (b.fyClosingStock as Record<string, unknown> | undefined)?.[selectedFy.code];
          const openingQty = (b.fyOpeningStock as Record<string, unknown> | undefined)?.[selectedFy.code];
          return {
            ...b,
            _displayStock: isClosedView && closedQty != null ? Number(closedQty) : Number(b.stock) || 0,
            _openingQty: openingQty != null ? Number(openingQty) : null,
          } as Doc;
        })
        .sort((a, b) => String(a.productName ?? "").localeCompare(String(b.productName ?? "")) || expMs(a) - expMs(b)),
    [data, isClosedView, selectedFy.code],
  );
  const cols: Column<Doc>[] = [
    { key: "productName", label: "Product", render: (b) => <span className="font-semibold">{b.productName}</span> },
    { key: "batchNo", label: "Batch no.", render: (b) => <span className="font-bold text-brand-700">{b.batchNo}</span> },
    { key: "expiry", label: "Expiry", value: (b) => expMs(b), render: (b) => <ExpiryBadge b={b} /> },
    { key: "lastPurchaseDate", label: "Purchase date", value: (b) => toDate(b.lastPurchaseDate ?? b.createdAt)?.getTime() ?? 0, render: (b) => <span className="text-xs text-muted">{fmtDate(b.lastPurchaseDate ?? b.createdAt)}</span> },
    { key: "mrp", label: "MRP", align: "right", value: (b) => Number(b.mrp) || 0, render: (b) => inr(b.mrp) },
    { key: "ptr", label: "PTR", align: "right", value: (b) => Number(b.ptr) || 0, render: (b) => inr(b.ptr) },
    { key: "pts", label: "PTS", align: "right", value: (b) => Number(b.pts) || 0, render: (b) => inr(b.pts) },
    { key: "netRate", label: "Net", align: "right", value: (b) => Number(b.netRate) || 0, render: (b) => inr(b.netRate) },
    { key: "purchaseRate", label: "Purchase", align: "right", value: (b) => Number(b.purchaseRate) || 0, render: (b) => inr(b.purchaseRate) },
    { key: "landingCost", label: "Landing", align: "right", value: (b) => Number(b.landingCost) || 0, render: (b) => inr(b.landingCost) },
    {
      key: "stock",
      label: isClosedView ? "Closing Stock" : "Stock",
      align: "right",
      value: (b) => Number(b._displayStock) || 0,
      render: (b) => (
        <div className="flex flex-col items-end gap-0.5">
          <Badge color={Number(b._displayStock) > 0 ? "green" : "red"}>
            {num(b._displayStock)}{(isClosedView || isFrozenView) ? " 🔒" : ""}
          </Badge>
          {!isClosedView && b._openingQty != null && (
            <span className="text-[10px] font-semibold text-muted">Open: {num(b._openingQty)}</span>
          )}
        </div>
      ),
    },
    { key: "supplierName", label: "Supplier", value: (b) => b.supplierName || "Manual / Opening" },
    {
      key: "edit",
      label: "",
      render: (b) =>
        isClosedView || isFrozenView ? null : (
          <button className="rounded-lg p-1.5 text-muted hover:bg-brand-50 hover:text-brand-700" onClick={(e) => { e.stopPropagation(); setEdit(b); }}>
            <Pencil className="size-4" />
          </button>
        ),
    },
  ];
  return (
    <>
      <PageHeader
        title="Batches"
        icon={Layers}
        tone="violet"
        subtitle={isClosedView ? `${selectedFy.label} frozen closing stock (Read-Only)` : `Batch master (${selectedFy.label}) — MRP, rates, landing cost, opening & live stock`}
        actions={!isClosedView && !isFrozenView ? <button className="btn-primary" onClick={() => setEdit(null)}><Plus className="size-4" /> New batch</button> : undefined}
      />
      <PendingPaymentApprovals
        filterKind="supplier"
        filterCnOnly
        onChanged={() => { refresh(); notifyChanged("supplierPayments", "purchases", "suppliers"); }}
        onMessage={(m) => { setToast(m); refresh(); }}
      />
      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatCard label="Total batches" value={rows.length} icon={Layers} tone="violet" />
        <StatCard label="In-stock batches" value={rows.filter((b) => Number(b._displayStock) > 0).length} icon={Layers} tone="emerald" delay={0.05} />
        <StatCard label="Total stock units" value={rows.reduce((s, b) => s + Math.max(0, Number(b._displayStock) || 0), 0)} icon={PackagePlus} tone="sky" delay={0.1} />
        <StatCard label="Out of stock" value={rows.filter((b) => Number(b._displayStock) <= 0).length} icon={AlertTriangle} tone="rose" delay={0.15} />
      </div>
      {error && <ErrorBox error={error} />}
      <DataTable
        rows={data ? rows : null}
        columns={cols}
        onRowClick={!isClosedView && !isFrozenView ? setEdit : undefined}
        exportName="batches"
        initialSort={{ key: "productName", dir: "asc" }}
        searchPlaceholder="Search product, batch no., supplier…"
      />
      {edit !== undefined && !isClosedView && !isFrozenView && <BatchModal open batch={edit} onClose={() => setEdit(undefined)} onSaved={(m) => { setEdit(undefined); setToast(m); refresh(); }} />}
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

// =========================================================== Purchase Drafts (localStorage)
const PUR_DRAFTS_KEY = "medisoft.purchaseDrafts.v1";
interface PurchaseDraft {
  id: string;
  supplierId: string;
  supplierName: string;
  billNo: string;
  billDate: string;
  remarks: string;
  transportPct: number;
  roundOff: boolean;
  lines: PLine[];
  estimatedTotal: number;
  updatedAt: number;
}
function loadPurchaseDrafts(): PurchaseDraft[] {
  try {
    const raw = localStorage.getItem(PUR_DRAFTS_KEY);
    const list = raw ? (JSON.parse(raw) as PurchaseDraft[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
function upsertPurchaseDraft(d: PurchaseDraft): PurchaseDraft[] {
  const list = [d, ...loadPurchaseDrafts().filter((x) => x.id !== d.id)].slice(0, 10);
  try { localStorage.setItem(PUR_DRAFTS_KEY, JSON.stringify(list)); } catch { /* ignore */ }
  return list;
}
function deletePurchaseDraft(id: string): PurchaseDraft[] {
  const list = loadPurchaseDrafts().filter((x) => x.id !== id);
  try { localStorage.setItem(PUR_DRAFTS_KEY, JSON.stringify(list)); } catch { /* ignore */ }
  return list;
}

// =========================================================== Shared Purchase / Return table cols, drawer & delete hook
function purchaseColumns(isReturnPage: boolean): Column<Doc>[] {
  return [
    {
      key: "billNo",
      label: isReturnPage ? "Debit note / Bill" : "Bill no.",
      render: (p) => {
        const rem = p.isReturn && p.cnMode === "manual" ? Math.max(0, Math.round(((Number(p.cnAmount) || Math.abs(Number(p.total) || 0)) - (Number(p.cnUsedAmount) || 0)) * 100) / 100) : 0;
        return (
          <div className="flex flex-wrap items-center gap-1">
            <span className="font-bold text-brand-700">{p.billNo}</span>
            {p.isReturn && <Badge color="red">{p.returnType || "damaged"} return</Badge>}
            {p.isReturn && p.cnMode === "manual" && <Badge color={rem > 0.01 ? "amber" : "green"}>{rem > 0.01 ? `CN Open ${inr(rem)}` : "CN Adjusted"}</Badge>}
          </div>
        );
      },
    },
    { key: "billDate", label: "Date", value: (p) => toDate(p.billDate)?.getTime() ?? 0, render: (p) => fmtDate(p.billDate) },
    { key: "supplierName", label: "Purchase party", render: (p) => <span className="font-semibold">{p.supplierName}</span> },
    { key: "items", label: "Items", align: "center", value: (p) => p.items?.length ?? 0 },
    {
      key: "taxable",
      label: "Without GST",
      align: "right",
      value: (p) => Math.round(Math.abs(Number(p.taxable) || 0)),
      render: (p) => <span className="tabular-nums">{inrShort(Math.round(Math.abs(Number(p.taxable) || 0)))}</span>,
    },
    {
      key: "gst",
      label: "GST",
      align: "right",
      value: (p) => Math.abs(Number(p.gst) || 0),
      render: (p) => <span className="tabular-nums">{inr(Math.abs(Number(p.gst) || 0))}</span>,
    },
    {
      key: "total",
      label: "With GST (Net)",
      align: "right",
      value: (p) => Math.round(Math.abs(Number(p.total) || 0)),
      render: (p) => <b className={p.isReturn ? "text-violet-700" : ""}>{inrShort(Math.round(Math.abs(Number(p.total) || 0)))}</b>,
    },
    ...(!isReturnPage ? [{ key: "priceAlerts", label: "Price alerts", align: "center" as const, render: (p: Doc) => (p.priceAlerts ? <Badge color="amber">{p.priceAlerts}</Badge> : "—") }] : []),
    { key: "source", label: "Source", render: (p) => <Badge color={String(p.source).startsWith("NeoSoft") ? "blue" : "green"}>{String(p.source).startsWith("NeoSoft") ? "Imported" : p.source}</Badge> },
  ];
}

function PurchaseDetailDrawer({
  open,
  delBusy,
  onClose,
  onDelete,
  onEdit,
  onError,
}: {
  open: Doc | null;
  delBusy: boolean;
  onClose: () => void;
  onDelete: (p: Doc) => void;
  onEdit?: (p: Doc) => void;
  onError: (msg: string) => void;
}) {
  return (
    <Drawer open={!!open} onClose={onClose} width={860} title={open ? `${open.isReturn ? "Purchase Return" : "Purchase"} ${open.billNo}` : ""} subtitle={open && `${open.supplierName} · ${fmtDate(open.billDate)}`}>
      {open && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {open.isReturn ? (
              <>
                {onEdit && (
                  <button type="button" className="btn-primary flex-1" onClick={() => onEdit(open)}>
                    <Pencil className="size-4" /> Edit purchase return
                  </button>
                )}
                <button type="button" className={onEdit ? "btn-ghost border border-slate-200 bg-white hover:bg-slate-50" : "btn-primary flex-1"} onClick={() => printPurchaseReturn(open).catch((e) => onError(String(e?.message ?? e)))}>
                  <Printer className="size-4" /> Print purchase return bill
                </button>
                <button type="button" className="btn-ghost border border-violet-200 bg-violet-50 text-violet-800 hover:bg-violet-100" onClick={() => downloadPurchaseReturnPdf(open).catch((e) => onError(String(e?.message ?? e)))}>
                  <Download className="size-4" /> Download PDF
                </button>
              </>
            ) : (
              onEdit ? (
                <button type="button" className="btn-primary flex-1" onClick={() => onEdit(open)}>
                  <Pencil className="size-4" /> Edit purchase bill
                </button>
              ) : null
            )}
            <button type="button" className="btn-danger" disabled={delBusy} onClick={() => onDelete(open)}>
              <Trash2 className="size-4" /> Delete bill
            </button>
          </div>
          <div className={clsx("grid gap-3", Number(open.roundOff) ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3")}>
            <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">Taxable (Without GST)</div><div className="font-extrabold">{inr(open.isReturn ? Math.abs(Number(open.taxable) || 0) : open.taxable)}</div></div>
            <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">GST</div><div className="font-extrabold">{inr(open.isReturn ? Math.abs(Number(open.gst) || 0) : open.gst)}</div></div>
            {!!Number(open.roundOff) && (
              <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">Round off</div><div className="font-extrabold">{Number(open.roundOff) > 0 ? `+${Number(open.roundOff).toFixed(2)}` : Number(open.roundOff).toFixed(2)}</div></div>
            )}
            <div className={clsx("rounded-xl p-3 text-white", open.isReturn ? "bg-gradient-to-br from-violet-500 to-purple-600" : "bg-gradient-to-br from-sky-500 to-indigo-500")}>
              <div className="text-xs text-white/80">{open.isReturn ? "Return bill amount" : "Bill amount"}</div>
              <div className="font-extrabold">{inr(open.isReturn ? Math.abs(Number(open.total) || 0) : open.total)}</div>
            </div>
          </div>
          <KV label="Entered by" value={open.createdByName || open.source} />
          <KV label="Remarks" value={open.remarks} />
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-sm">
              <thead><tr>{["Product / Charge", "Batch", "Exp", "Qty", "Free", "Rate", "MRP", "Disc%", "GST%", "Without GST", "Net Amt"].map((h) => <th key={h} className="th cursor-default">{h}</th>)}</tr></thead>
              <tbody>{(open.items ?? []).map((it: Doc, i: number) => (
                <tr key={i}><td className="td font-semibold">{it.productName}{it.isCharge ? <Badge color="amber"> Charge</Badge> : null}</td><td className="td">{it.batchNo || "—"}</td><td className="td">{it.expiry ? fmtExpiry(it.expiry) : "—"}</td>
                  <td className="td tabular-nums">{open.isReturn ? Math.abs(Number(it.qty) || 1) : it.qty}</td><td className="td tabular-nums">{it.free || ""}</td><td className="td tabular-nums">{inr(it.rate)}</td>
                  <td className="td tabular-nums">{it.mrp ? inr(it.mrp) : "—"}</td><td className="td">{it.discPct || 0}</td><td className="td">{it.gstPct}</td>
                  <td className="td text-right tabular-nums">{inr(Math.abs(Number(it.taxable) || 0))}</td>
                  <td className="td text-right font-bold tabular-nums">{inr(open.isReturn ? Math.abs(Number(it.amount) || 0) : it.amount)}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      )}
    </Drawer>
  );
}

function useDeletePurchase(refresh: () => void, setOpen: (v: Doc | null) => void, setToast: (v: string | null) => void) {
  const [delBusy, setDelBusy] = useState(false);
  const delPurchase = async (p: Doc) => {
    if (!confirm(`Delete ${p.isReturn ? "purchase return" : "purchase bill"} ${p.billNo} from ${p.supplierName}? Stock and supplier payable will be reversed.`)) return;
    setDelBusy(true);
    try {
      await api("deletePurchase", { purchaseId: p.id });
      notifyChanged("purchases", "products", "suppliers", "batches");
      setOpen(null);
      refresh();
      setToast(`${p.billNo} deleted`);
    } catch (e: unknown) {
      setToast(e instanceof Error ? e.message : String(e));
    } finally {
      setDelBusy(false);
    }
  };
  return { delBusy, delPurchase };
}

// =========================================================== Purchase bills (separate page)
export function Purchases() {
  const [params, setParams] = useSearchParams();
  const [from, setFrom] = useState(iso(new Date()));
  const [to, setTo] = useState(iso(new Date()));
  const [open, setOpen] = useState<Doc | null>(null);
  const [form, setForm] = useState(params.get("new") === "1");
  const [resumeDraft, setResumeDraft] = useState<PurchaseDraft | null>(null);
  const [drafts, setDrafts] = useState<PurchaseDraft[]>(() => loadPurchaseDrafts());
  const [convertPo, setConvertPo] = useState<Doc | null>(null);
  const [editPur, setEditPur] = useState<Doc | null>(null);
  useEffect(() => {
    if (params.get("new") === "1") setForm(true);
    const poId = params.get("fromPo");
    if (poId) {
      getDoc(doc(db, "purchaseOrders", poId)).then((s) => {
        if (s.exists()) {
          setConvertPo({ id: s.id, ...s.data() } as Doc);
          setForm(true);
        }
      });
    }
  }, [params]);
  const [toast, setToast] = useState<string | null>(null);
  const { data, error, refresh } = useRange("purchases", "billDate", from, to);
  const { delBusy, delPurchase } = useDeletePurchase(refresh, setOpen, setToast);
  const purchaseRows = useMemo(() => (data ?? []).filter((p) => !p.isReturn), [data]);
  const cols = useMemo(() => purchaseColumns(false), []);

  return (
    <>
      <PageHeader title="Purchase Bills" icon={ShoppingBag} tone="sky" subtitle="Supplier bills — every line adds a batch and stock; rate changes raise an alert"
        actions={<button className="btn-primary" onClick={() => { setResumeDraft(null); setForm(true); }}><Plus className="size-4" /> New purchase</button>} />

      <PendingPaymentApprovals
        filterKind="supplier"
        filterCnOnly
        onChanged={() => { refresh(); notifyChanged("supplierPayments", "purchases", "suppliers"); }}
        onMessage={(m) => { setToast(m); refresh(); }}
      />
      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatCard label="Purchases (With GST)" value={purchaseRows.reduce((s, p) => s + Math.abs(Number(p.total) || 0), 0)} money icon={ShoppingBag} tone="sky" />
        <StatCard label="Without GST (Taxable)" value={purchaseRows.reduce((s, p) => s + Math.abs(Number(p.taxable) || 0), 0)} money icon={FileText} tone="emerald" delay={0.05} />
        <StatCard label="GST input" value={purchaseRows.reduce((s, p) => s + Math.abs(Number(p.gst) || 0), 0)} money icon={PackagePlus} tone="violet" delay={0.1} />
        <StatCard label="Purchase bills" value={purchaseRows.length} icon={Truck} tone="amber" delay={0.15} />
      </div>
      {error && <ErrorBox error={error} />}
      <DataTable
        rows={data ? purchaseRows : null}
        columns={cols}
        onRowClick={setOpen}
        exportName={`purchases_${from}_${to}`}
        initialSort={{ key: "billDate", dir: "desc" }}
        searchPlaceholder="Search bill no, supplier…"
        toolbar={<DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />}
        footer={(r) => (
          <span className="font-semibold text-ink">
            Without GST {inrShort(Math.round(r.reduce((s, o) => s + Math.abs(Number(o.taxable) || 0), 0)))} · With GST {inrShort(Math.round(r.reduce((s, o) => s + Math.abs(Number(o.total) || 0), 0)))}
          </span>
        )}
      />
      <PurchaseDetailDrawer
        open={open}
        delBusy={delBusy}
        onClose={() => setOpen(null)}
        onDelete={delPurchase}
        onEdit={(p) => { setOpen(null); setEditPur(p); }}
        onError={setToast}
      />
      <Modal open={form || !!editPur} fullScreen onClose={() => { setForm(false); setEditPur(null); setConvertPo(null); setResumeDraft(null); setDrafts(loadPurchaseDrafts()); setParams({}); }} title={editPur ? `Edit purchase · ${editPur.billNo}` : convertPo ? `New purchase bill · from ${convertPo.poNo}` : "New purchase bill"} subtitle="Search and select products to add rows directly below — auto-saved to Drafts">
        {(form || !!editPur) && <PurchaseForm key={editPur?.id ?? convertPo?.id ?? resumeDraft?.id ?? "new"} initial={editPur} initialPo={convertPo} initialDraft={resumeDraft} onDraftsChanged={() => setDrafts(loadPurchaseDrafts())} onDone={(m) => { setForm(false); setEditPur(null); setConvertPo(null); setResumeDraft(null); setDrafts(loadPurchaseDrafts()); setParams({}); refresh(); setToast(m); }} />}
      </Modal>
      <Toast message={toast} onDone={() => setToast(null)} />
      {drafts.length > 0 && (
        <Card className="mt-5 border-amber-200 bg-amber-50/50 p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 font-extrabold text-amber-900">
              <FileText className="size-4 text-amber-600" /> Purchase Drafts ({drafts.length})
              <span className="text-xs font-medium text-muted">— resume incomplete purchase bills</span>
            </div>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {drafts.map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-white p-3 text-sm">
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => { setResumeDraft(d); setForm(true); }}>
                  <div className="truncate font-bold text-ink hover:text-brand-700">{d.supplierName || "Draft purchase"}{d.billNo ? ` · ${d.billNo}` : ""}</div>
                  <div className="text-xs text-muted">{d.lines.length} items · {inr(d.estimatedTotal)} · {fmtDateTime(new Date(d.updatedAt))}</div>
                </button>
                <button type="button" className="btn-ghost px-2.5 py-1 text-xs" onClick={() => { setResumeDraft(d); setForm(true); }}>Resume</button>
                <button type="button" title="Delete draft" onClick={() => setDrafts(deletePurchaseDraft(d.id))} className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="size-3.5" /></button>
              </div>
            ))}
          </div>
        </Card>
      )}
    </>
  );
}

// =========================================================== Purchase Returns (separate page)
export function PurchaseReturns() {
  const [from, setFrom] = useState(iso(new Date()));
  const [to, setTo] = useState(iso(new Date()));
  const [retFilter, setRetFilter] = useState<"all" | "damaged" | "expired">("all");
  const [open, setOpen] = useState<Doc | null>(null);
  const [retModal, setRetModal] = useState(false);
  const [editRet, setEditRet] = useState<Doc | null>(null);
  const [adjustSupId, setAdjustSupId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const { data, error, refresh } = useRange("purchases", "billDate", from, to);
  const { delBusy, delPurchase } = useDeletePurchase(refresh, setOpen, setToast);

  const rows = useMemo(
    () => (data ?? []).filter((p) => !!p.isReturn && (retFilter === "all" || String(p.returnType || "damaged") === retFilter)),
    [data, retFilter],
  );
  const cols = useMemo<Column<Doc>[]>(() => {
    const base = purchaseColumns(true);
    return [
      ...base,
      {
        key: "cnAdjustAction",
        label: "",
        align: "right",
        value: () => "",
        render: (p) => {
          const rem = p.cnMode === "manual" ? Math.max(0, Math.round(((Number(p.cnAmount) || Math.abs(Number(p.total) || 0)) - (Number(p.cnUsedAmount) || 0)) * 100) / 100) : 0;
          if (!p.supplierId || rem <= 0.01) return null;
          return (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setAdjustSupId(String(p.supplierId)); }}
              className="rounded-md border border-violet-300 bg-violet-50 px-2 py-0.5 text-[11px] font-bold text-violet-800 hover:bg-violet-100"
            >
              Adjust CN
            </button>
          );
        },
      },
    ];
  }, []);

  return (
    <>
      <PageHeader
        title="Purchase Returns"
        icon={RotateCcw}
        tone="rose"
        subtitle="Damaged / Expired supplier return bills (PR-x) & debit notes"
        actions={<button className="btn-primary" onClick={() => setRetModal(true)}><RotateCcw className="size-4" /> New purchase return</button>}
      />
      <PendingPaymentApprovals
        filterKind="supplier"
        filterCnOnly
        onChanged={() => { refresh(); notifyChanged("supplierPayments", "purchases", "suppliers"); }}
        onMessage={(m) => { setToast(m); refresh(); }}
      />
      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatCard label="Returns (With GST)" value={rows.reduce((s, p) => s + Math.abs(Number(p.total) || 0), 0)} money icon={RotateCcw} tone="rose" />
        <StatCard label="Without GST (Taxable)" value={rows.reduce((s, p) => s + Math.abs(Number(p.taxable) || 0), 0)} money icon={FileText} tone="emerald" delay={0.05} />
        <StatCard label="Return GST" value={rows.reduce((s, p) => s + Math.abs(Number(p.gst) || 0), 0)} money icon={PackagePlus} tone="violet" delay={0.1} />
        <StatCard label="Return bills" value={rows.length} icon={Truck} tone="amber" delay={0.15} />
      </div>
      {error && <ErrorBox error={error} />}
      <DataTable
        rows={data ? rows : null}
        columns={cols}
        onRowClick={setOpen}
        exportName={`purchase_returns_${from}_${to}`}
        initialSort={{ key: "billDate", dir: "desc" }}
        searchPlaceholder="Search PR no, supplier…"
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
            <select className="input w-auto py-2" value={retFilter} onChange={(e) => setRetFilter(e.target.value as "all" | "damaged" | "expired")}>
              <option value="all">All return types</option>
              <option value="damaged">Damaged</option>
              <option value="expired">Expired</option>
            </select>
          </div>
        }
        footer={(r) => (
          <span className="font-semibold text-ink">
            Without GST {inrShort(Math.round(r.reduce((s, o) => s + Math.abs(Number(o.taxable) || 0), 0)))} · With GST {inrShort(Math.round(r.reduce((s, o) => s + Math.abs(Number(o.total) || 0), 0)))}
          </span>
        )}
      />
      <PurchaseDetailDrawer
        open={open}
        delBusy={delBusy}
        onClose={() => setOpen(null)}
        onDelete={delPurchase}
        onEdit={(p) => { setOpen(null); setEditRet(p); }}
        onError={setToast}
      />
      <PurchaseReturnModal
        key={editRet?.id ?? (retModal ? "pr-open" : "pr-closed")}
        open={retModal || !!editRet}
        editReturn={editRet}
        initialPurchase={null}
        onClose={() => { setRetModal(false); setEditRet(null); }}
        onDone={(m) => { setRetModal(false); setEditRet(null); setToast(m); refresh(); }}
      />
      <BillPaymentModal
        open={adjustSupId !== null}
        mode="supplier"
        accountId={adjustSupId ?? undefined}
        onClose={() => setAdjustSupId(null)}
        onDone={(m) => { setAdjustSupId(null); setToast(m); refresh(); }}
      />
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

interface ChargeLine { key: number; name: string; rate: string; gstPct: string }

function PurchaseReturnModal({ open, editReturn, initialPurchase, onClose, onDone }: { open: boolean; editReturn?: Doc | null; initialPurchase?: Doc | null; onClose: () => void; onDone: (m: string) => void }) {
  const suppliersQ = useCollection("suppliers");
  const batchesQ = useCollection("batches");
  const productsQ = useCollection("products");
  const sourceDoc = editReturn ?? initialPurchase;
  const [supplierId, setSupplierId] = useState(String(sourceDoc?.supplierId ?? ""));
  const [returnType, setReturnType] = useState<"damaged" | "expired">(editReturn?.returnType === "expired" ? "expired" : "damaged");
  const [billNo, setBillNo] = useState(String(editReturn?.billNo ?? ""));
  const [billDate, setBillDate] = useState(() => {
    const dt = toDate(editReturn?.billDate);
    return dt ? iso(dt) : iso(new Date());
  });
  const [remarks, setRemarks] = useState(String(editReturn?.remarks ?? (initialPurchase?.billNo ? `Return against Purchase ${initialPurchase.billNo}` : "")));
  const [retQtys, setRetQtys] = useState<Record<string, string>>({});
  const [retRates, setRetRates] = useState<Record<string, string>>({});
  const [retGsts, setRetGsts] = useState<Record<string, string>>({});
  const [charges, setCharges] = useState<ChargeLine[]>(() =>
    editReturn
      ? ((editReturn.items ?? []) as Doc[])
          .filter((it) => it.isCharge || !it.productId)
          .map((it) => ({
            key: lineKey++,
            name: String(it.productName ?? ""),
            rate: String(Math.abs(Number(it.rate) || 0)),
            gstPct: String(it.gstPct ?? 5),
          }))
      : [],
  );
  const [pickerProdId, setPickerProdId] = useState("");
  const [extraBatchIds, setExtraBatchIds] = useState<string[]>([]);
  const [missingBatches, setMissingBatches] = useState<Doc[]>([]);
  const [removedBatchIds, setRemovedBatchIds] = useState<string[]>([]);
  const seededKeyRef = useRef("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const supOpts = useMemo(
    () => (suppliersQ.data ?? []).filter((s) => s.active !== false).sort((a, b) => a.name.localeCompare(b.name)).map((s) => ({ id: s.id, label: s.name, sub: s.city })),
    [suppliersQ.data],
  );
  const prodMap = useMemo(() => new Map((productsQ.data ?? []).map((p) => [p.id, p])), [productsQ.data]);
  const batchOpts = useMemo(
    () => (batchesQ.data ?? [])
      .filter((b) => Number(b.stock) > 0)
      .map((b) => ({
        id: b.id,
        label: `${b.productName} · ${b.batchNo}`,
        sub: `Exp ${fmtExpiry(b.expiryLabel, b.expiry)} · Stock ${b.stock} · Pur ${inr(b.purchaseRate)}`,
      })),
    [batchesQ.data],
  );

  useEffect(() => {
    const seedDoc = editReturn ?? initialPurchase;
    const seedKey = editReturn ? `edit:${editReturn.id}` : initialPurchase ? `init:${initialPurchase.id}` : "";
    if (!open || !seedDoc || batchesQ.data === null || seededKeyRef.current === seedKey) return;
    seededKeyRef.current = seedKey;
    const allBatches = batchesQ.data ?? [];
    const matchedIds: string[] = [];
    const synthetic: Doc[] = [];
    const seedQtys: Record<string, string> = {};
    const seedRates: Record<string, string> = {};
    const seedGsts: Record<string, string> = {};
    for (const it of (seedDoc.items ?? []) as Doc[]) {
      if (it.isCharge || !it.productId) continue;
      const bno = String(it.batchNo ?? "").toUpperCase();
      let b = allBatches.find((x) => x.productId === it.productId && String(x.batchNo ?? "").toUpperCase() === bno);
      if (!b && editReturn) {
        const synId = `missing__${it.productId}__${bno || lineKey++}`;
        const p = prodMap.get(String(it.productId));
        b = {
          id: synId,
          productId: it.productId,
          productName: String(it.productName ?? p?.name ?? ""),
          batchNo: bno,
          expiryLabel: fmtExpiry(it.expiry),
          stock: 0,
          purchaseRate: Number(it.rate) || 0,
          mrp: Number(it.mrp) || Number(p?.mrp) || 0,
          discountPct: Number(it.discPct) || 0,
          purchaseGstPct: Number(it.gstPct) || 5,
        };
        synthetic.push(b);
      }
      if (b) {
        if (!matchedIds.includes(b.id)) matchedIds.push(b.id);
        if (editReturn) {
          const prevQ = Number(seedQtys[b.id] || 0);
          const itemQ = Math.abs(Number(it.qty) || 0);
          if (prevQ + itemQ > 0) seedQtys[b.id] = String(prevQ + itemQ);
        }
        if (Number(it.rate) > 0) seedRates[b.id] = String(it.rate);
        if (it.gstPct != null) seedGsts[b.id] = String(it.gstPct);
      }
    }
    if (synthetic.length) setMissingBatches(synthetic);
    if (matchedIds.length) {
      setExtraBatchIds((cur) => [...new Set([...matchedIds, ...cur])]);
      if (Object.keys(seedQtys).length) setRetQtys((cur) => ({ ...seedQtys, ...cur }));
      setRetRates((cur) => ({ ...seedRates, ...cur }));
      setRetGsts((cur) => ({ ...seedGsts, ...cur }));
    }
  }, [open, editReturn, initialPurchase, batchesQ.data, prodMap]);

  const candidateBatches = useMemo(() => {
    const allBatches = batchesQ.data ?? [];
    const batchMap = new Map(allBatches.filter((b) => !removedBatchIds.includes(b.id)).map((b) => [b.id, b]));
    for (const mb of missingBatches) {
      if (!removedBatchIds.includes(mb.id)) batchMap.set(mb.id, mb);
    }
    const extraFirst = extraBatchIds.map((id) => batchMap.get(id)).filter((b): b is Doc => !!b);
    const extraSet = new Set(extraFirst.map((b) => b.id));
    const bySup = supplierId
      ? allBatches.filter((b) => Number(b.stock) > 0 && b.supplierId === supplierId && !extraSet.has(b.id) && !removedBatchIds.includes(b.id)).sort((a, b) => expMs(a) - expMs(b))
      : [];
    return [...extraFirst, ...bySup];
  }, [batchesQ.data, missingBatches, supplierId, extraBatchIds, removedBatchIds]);

  const removeCandidateBatch = (bid: string) => {
    setExtraBatchIds((cur) => cur.filter((id) => id !== bid));
    setRemovedBatchIds((cur) => (cur.includes(bid) ? cur : [...cur, bid]));
    setRetQtys((p) => { const n = { ...p }; delete n[bid]; return n; });
  };

  const batchRateOf = (b: Doc) => {
    if (retRates[b.id] !== undefined) return Math.max(0, Number(retRates[b.id]) || 0);
    const p = prodMap.get(b.productId);
    return Number(b.purchaseRate) || Number(p?.purchaseRate) || 0;
  };
  const batchGstOf = (b: Doc) => {
    if (retGsts[b.id] !== undefined) return Math.max(0, Number(retGsts[b.id]) || 0);
    const p = prodMap.get(b.productId);
    return Number(b.purchaseGstPct) || Number(p?.purchaseGstPct) || Number(p?.gstPct) || 5;
  };

  const previewTotals = useMemo(() => {
    let taxable = 0;
    let gst = 0;
    for (const b of candidateBatches) {
      const q = Math.max(0, Math.floor(Number(retQtys[b.id]) || 0));
      if (q <= 0) continue;
      const rate = batchRateOf(b);
      const discPct = Number(b.discountPct) || 0;
      const gstPct = batchGstOf(b);
      const t = q * rate * (1 - discPct / 100);
      taxable += t;
      gst += (t * gstPct) / 100;
    }
    for (const c of charges) {
      const amt = Math.max(0, Number(c.rate) || 0);
      if (amt <= 0) continue;
      const gp = Math.max(0, Number(c.gstPct) || 0);
      taxable += amt;
      gst += (amt * gp) / 100;
    }
    return { taxable: r2(taxable), gst: r2(gst), total: r2(taxable + gst) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidateBatches, retQtys, retRates, retGsts, charges, prodMap]);

  const addCharge = (presetName = "") => {
    setCharges((cur) => [...cur, { key: lineKey++, name: presetName, rate: "", gstPct: "5" }]);
  };

  const submit = async () => {
    if (!supplierId) return setErr("Select purchase party.");
    const picked = candidateBatches
      .map((b) => ({ b, qty: Math.max(0, Math.floor(Number(retQtys[b.id]) || 0)) }))
      .filter((x) => x.qty > 0);
    const validCharges = charges.filter((c) => c.name.trim() && (Number(c.rate) || 0) > 0);
    if (!picked.length && !validCharges.length) return setErr("Enter return quantity for at least one batch or add a charge line.");
    setBusy(true);
    setErr(null);
    try {
      const itemsPayload = [
        ...picked.map(({ b, qty }) => {
          const p = prodMap.get(b.productId);
          return {
            productId: b.productId,
            batchNo: b.batchNo,
            expiry: fmtExpiry(b.expiryLabel, b.expiry),
            qty,
            rate: batchRateOf(b),
            mrp: Number(b.mrp) || Number(p?.mrp) || 0,
            discPct: Number(b.discountPct) || 0,
            gstPct: batchGstOf(b),
          };
        }),
        ...validCharges.map((c) => ({
          isCharge: true,
          productName: c.name.trim(),
          qty: 1,
          rate: Number(c.rate) || 0,
          gstPct: Number(c.gstPct) || 0,
        })),
      ];
      const r = await api<{ purchaseId?: string; billNo: string; total: number }>("savePurchaseReturn", {
        ...(editReturn?.id ? { purchaseId: editReturn.id } : {}),
        supplierId,
        returnType,
        billNo: billNo.trim(),
        billDate: new Date(billDate + "T12:00:00+05:30").getTime(),
        remarks,
        items: itemsPayload,
      });
      if (editReturn?.id && r.purchaseId && r.purchaseId !== editReturn.id && Number(editReturn.cnUsedAmount || 0) <= 0.01) {
        await api("deletePurchase", { purchaseId: editReturn.id }).catch(() => {});
      }
      notifyChanged("purchases", "suppliers", "batches", "products");
      onDone(`Purchase return ${r.billNo} (${returnType}) ${editReturn ? "updated" : "saved"} · ${inr(Math.abs(r.total))}`);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} width={880} title={editReturn ? `Edit Purchase Return · ${editReturn.billNo}` : initialPurchase ? `Purchase Return · against ${initialPurchase.billNo}` : "Purchase Return (Damaged / Expired)"} subtitle="Generates a Purchase Return bill (PR-x) with optional Transport / Other charges">
      <div className="space-y-4">
        <div className="grid gap-3 md:grid-cols-3">
          <div className="md:col-span-2"><span className="label">Purchase party *</span><SearchSelect options={supOpts} value={supplierId} onChange={setSupplierId} placeholder="Search supplier…" /></div>
          <label><span className="label">Return date</span><DateInput value={billDate} onChange={(v) => v && setBillDate(v)} required /></label>
          <label><span className="label">Debit note / Bill no.</span><input className="input" value={billNo} onChange={(e) => setBillNo(e.target.value)} placeholder="Auto if empty" /></label>
          <div className="md:col-span-2">
            <span className="label">Return type</span>
            <div className="grid grid-cols-2 gap-2">
              {([["damaged", "Damaged Return"], ["expired", "Expired Return"]] as const).map(([k, l]) => (
                <button key={k} type="button" onClick={() => setReturnType(k)}
                  className={clsx("rounded-xl border px-3 py-2 text-xs font-bold transition", returnType === k ? "border-rose-400 bg-rose-50 text-rose-800" : "border-line bg-white hover:bg-slate-50")}>
                  {l}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div>
          <span className="label">Add any stocked batch manually (optional)</span>
          <SearchSelect options={batchOpts} value={pickerProdId} onChange={(id) => { if (id) { setRemovedBatchIds((cur) => cur.filter((x) => x !== id)); setExtraBatchIds((cur) => [id, ...cur.filter((x) => x !== id)]); } setPickerProdId(""); }} placeholder="Search product / batch to return…" clearable={false} />
        </div>

        <div className="max-h-64 overflow-y-auto rounded-2xl border border-line bg-white">
          {!candidateBatches.length ? (
            <div className="p-4 text-xs text-muted">Select a supplier or pick a stocked batch above.</div>
          ) : (
            <table className="w-full text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-2 text-left">Product · Batch</th>
                  <th className="px-3 py-2 text-left">Exp</th>
                  <th className="px-3 py-2 text-right">Stock</th>
                  <th className="px-3 py-2 text-right">Rate ₹</th>
                  <th className="px-3 py-2 text-right">GST %</th>
                  <th className="px-3 py-2 text-right">Return Qty</th>
                  <th className="px-2 py-2"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {candidateBatches.map((b) => (
                  <tr key={b.id} className={clsx("transition-colors focus-within:bg-emerald-100/90", Number(retQtys[b.id]) > 0 && "bg-emerald-50/60")}>
                    <td className="px-3 py-2"><div className="font-bold">{b.productName}</div><div className="text-muted">{b.batchNo}</div></td>
                    <td className="px-3 py-2"><ExpiryBadge b={b} /></td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{b.stock}</td>
                    <td className="px-3 py-2 text-right">
                      <input type="number" min={0} step="0.01" value={retRates[b.id] ?? String(batchRateOf(b))} onChange={(e) => setRetRates((p) => ({ ...p, [b.id]: e.target.value }))} className="w-24 rounded border border-line px-2 py-1 text-right font-semibold tabular-nums" />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <input type="number" min={0} step="0.5" value={retGsts[b.id] ?? String(batchGstOf(b))} onChange={(e) => setRetGsts((p) => ({ ...p, [b.id]: e.target.value }))} className="w-16 rounded border border-line px-2 py-1 text-right tabular-nums" />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <input type="number" min={0} placeholder="0" value={retQtys[b.id] ?? ""} onChange={(e) => setRetQtys((p) => ({ ...p, [b.id]: e.target.value }))} className="w-20 rounded border border-line px-2 py-1 text-right font-bold tabular-nums" />
                    </td>
                    <td className="px-2 py-2 text-right">
                      <button type="button" onClick={() => removeCandidateBatch(b.id)} title="Remove product" className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="size-3.5" /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Non-product charges (Transport, Other charge, etc.) */}
        <div className="rounded-xl border border-line bg-slate-50/70 p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-extrabold tracking-wide text-brand-700 uppercase">Extra Charges (without product — Transport / Other charge)</span>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => addCharge("Transport")} className="rounded-lg border border-brand-200 bg-white px-2.5 py-1 text-[11px] font-bold text-brand-700 hover:bg-brand-50">+ Transport</button>
              <button type="button" onClick={() => addCharge("Other Charge")} className="rounded-lg border border-brand-200 bg-white px-2.5 py-1 text-[11px] font-bold text-brand-700 hover:bg-brand-50">+ Other charge</button>
              <button type="button" onClick={() => addCharge("")} className="rounded-lg border border-line bg-white px-2.5 py-1 text-[11px] font-semibold text-ink hover:bg-slate-50">+ Custom</button>
            </div>
          </div>
          {charges.length === 0 ? (
            <div className="text-xs text-muted">Optional — click + Transport or + Other charge to add non-product charges to this return bill.</div>
          ) : (
            <div className="space-y-2">
              {charges.map((c, idx) => (
                <div key={c.key} className="grid grid-cols-12 items-center gap-2 rounded-lg p-1 transition-colors focus-within:bg-emerald-100/90">
                  <input className="input col-span-6 h-8 text-xs" placeholder="Charge description (e.g. Transport, Courier)" value={c.name} onChange={(e) => setCharges((cur) => cur.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))} />
                  <input type="number" min={0} step="0.01" className="input col-span-3 h-8 text-right text-xs font-bold tabular-nums" placeholder="Rate ₹" value={c.rate} onChange={(e) => setCharges((cur) => cur.map((x, i) => (i === idx ? { ...x, rate: e.target.value } : x)))} />
                  <select className="input col-span-2 h-8 text-xs font-semibold" value={c.gstPct} onChange={(e) => setCharges((cur) => cur.map((x, i) => (i === idx ? { ...x, gstPct: e.target.value } : x)))}>
                    {GST_SLABS.map((g) => <option key={g} value={String(g)}>{g}% GST</option>)}
                  </select>
                  <button type="button" onClick={() => setCharges((cur) => cur.filter((_, i) => i !== idx))} className="col-span-1 grid h-8 place-items-center rounded-lg text-rose-500 hover:bg-rose-50"><Trash2 className="size-3.5" /></button>
                </div>
              ))}
            </div>
          )}
        </div>

        <label className="block"><span className="label">Remarks</span><input className="input" value={remarks} onChange={(e) => setRemarks(e.target.value)} /></label>
        {err && <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">{err}</div>}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <div className="text-xs font-semibold text-ink">
            Taxable: <b>{inr(previewTotals.taxable)}</b> · GST: <b>{inr(previewTotals.gst)}</b> · Return Bill Total: <b className="text-sm text-violet-700">{inr(previewTotals.total)}</b>
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
            <button type="button" disabled={busy} onClick={submit} className="btn-primary"><Check className="size-4" /> {editReturn ? "Update purchase return" : "Save purchase return"}</button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

interface PLine { key: number; productId: string; raw?: string; batchNo: string; expiry: string; qty: number; free: number; rate: number; mrp: number; discPct: number; gstPct: number }
let lineKey = 1;
const CSV_HEADERS = ["product", "code", "batch", "expiry", "qty", "free", "rate", "mrp", "disc", "gst"];

function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
    if (c === '"') q = true;
    else if (c === "," || c === "\t") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); if (row.some((x) => x.trim())) out.push(row); row = []; cell = ""; }
    else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) out.push(row);
  return out;
}

function PurchaseForm({
  initial,
  initialPo,
  initialDraft,
  onDraftsChanged,
  onDone,
}: {
  initial?: Doc | null;
  initialPo?: Doc | null;
  initialDraft?: PurchaseDraft | null;
  onDraftsChanged?: () => void;
  onDone: (msg: string) => void;
}) {
  const suppliers = useCollection("suppliers");
  const supPaymentsQ = useCollection("supplierPayments");
  const products = useCollection("products");
  const batchesQ = useCollection("batches");
  const recentPurQ = useCollection("purchases", [orderBy("billDate", "desc"), limit(150)], "purchases|recent150");
  const draftIdRef = useRef(initialDraft?.id || `pdraft_${Date.now()}`);
  const savedDraftRef = useRef(false);
  const [supplierId, setSupplierId] = useState(String(initial?.supplierId ?? initialPo?.supplierId ?? initialDraft?.supplierId ?? ""));
  const [advAllocs, setAdvAllocs] = useState<Record<string, number>>({});
  const [expandedHist, setExpandedHist] = useState<Record<number, boolean>>({});
  const [poSeeded, setPoSeeded] = useState(false);
  const [billNo, setBillNo] = useState(String(initial?.billNo ?? initialDraft?.billNo ?? ""));
  const [billDate, setBillDate] = useState(() => {
    const dt = toDate(initial?.billDate);
    return dt ? iso(dt) : (initialDraft?.billDate || iso(new Date()));
  });
  const [remarks, setRemarks] = useState(String(initial?.remarks ?? (initialPo ? `From ${initialPo.poNo} (${initialPo.companyName})` : (initialDraft?.remarks ?? ""))));
  const [transportPct, setTransportPct] = useState<number>(initialDraft?.transportPct ?? 1.5);
  const [transportStr, setTransportStr] = useState<string>(String(initialDraft?.transportPct ?? 1.5));
  const [lines, setLines] = useState<PLine[]>(() =>
    initialDraft?.lines?.length
      ? initialDraft.lines.map((it) => ({ ...it, key: lineKey++ }))
      : ((initial?.items ?? []) as Doc[]).map((it) => ({
          key: lineKey++,
          productId: String(it.productId ?? ""),
          batchNo: String(it.batchNo ?? "").toUpperCase(),
          expiry: fmtExpiry(it.expiry),
          qty: Number(it.qty) || 1,
          free: Number(it.free) || 0,
          rate: Number(it.rate) || 0,
          mrp: Number(it.mrp) || 0,
          discPct: Number(it.discPct) || 0,
          gstPct: it.gstPct != null ? Number(it.gstPct) : 5,
        })),
  );
  const [pickerId, setPickerId] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [newSup, setNewSup] = useState(false);
  const [newProdFor, setNewProdFor] = useState<number | "staged" | null | undefined>(undefined);
  const [extraProds, setExtraProds] = useState<Doc[]>([]);
  const [prodFilter, setProdFilter] = useState("all");
  const fileRef = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState(String(initial?.source ?? (initialPo ? `PO · ${initialPo.poNo}` : "Manual")));
  const [roundOff, setRoundOff] = useState(() => (initial ? Number(initial.roundOff) !== 0 || Number(initial.rawTotal) !== Number(initial.total) : (initialDraft?.roundOff ?? true)));
  const [savedDrafts, setSavedDrafts] = useState<PurchaseDraft[]>(() => loadPurchaseDrafts());
  const [numBuf, setNumBuf] = useState<Record<string, string>>({});
  const onDraftsChangedRef = useRef(onDraftsChanged);
  onDraftsChangedRef.current = onDraftsChanged;

  const prods = useMemo(() => {
    const base = (products.data ?? []).filter((p) => p.active !== false);
    const ids = new Set(base.map((p) => p.id));
    return [...base, ...extraProds.filter((p) => !ids.has(p.id))];
  }, [products.data, extraProds]);
  const pMap = useMemo(() => new Map(prods.map((p) => [p.id, p])), [prods]);
  const histByProd = useMemo(() => {
    type HEntry = { batchNo: string; expiry: string; billDate?: unknown; supplierName: string; qty: number; free: number; rate: number; mrp: number; discPct: number; gstPct: number; stock: number };
    const stockByKey = new Map<string, number>();
    for (const b of batchesQ.data ?? []) {
      stockByKey.set(`${b.productId}__${String(b.batchNo ?? "").toUpperCase()}`, Number(b.stock) || 0);
    }
    const map = new Map<string, HEntry[]>();
    const seen = new Set<string>();
    for (const pur of recentPurQ.data ?? []) {
      for (const it of (pur.items ?? []) as Doc[]) {
        const pid = String(it.productId ?? "");
        const bno = String(it.batchNo ?? "").toUpperCase();
        if (!pid || !bno) continue;
        const sk = `${pid}__${bno}`;
        if (seen.has(sk)) continue;
        seen.add(sk);
        const arr = map.get(pid) ?? [];
        if (arr.length >= 5) continue;
        arr.push({
          batchNo: bno,
          expiry: fmtExpiry(it.expiry),
          billDate: pur.billDate,
          supplierName: String(pur.supplierName ?? ""),
          qty: Number(it.qty) || 0,
          free: Number(it.free) || 0,
          rate: Number(it.rate) || 0,
          mrp: Number(it.mrp) || 0,
          discPct: Number(it.discPct) || 0,
          gstPct: it.gstPct != null ? Number(it.gstPct) : 5,
          stock: stockByKey.get(sk) ?? 0,
        });
        map.set(pid, arr);
      }
    }
    for (const b of [...(batchesQ.data ?? [])].sort((a, c) => expMs(c) - expMs(a))) {
      const pid = String(b.productId ?? "");
      const bno = String(b.batchNo ?? "").toUpperCase();
      if (!pid || !bno) continue;
      const sk = `${pid}__${bno}`;
      if (seen.has(sk)) continue;
      seen.add(sk);
      const arr = map.get(pid) ?? [];
      if (arr.length >= 5) continue;
      arr.push({
        batchNo: bno,
        expiry: fmtExpiry(b.expiryLabel, b.expiry),
        billDate: b.updatedAt ?? b.createdAt,
        supplierName: String(b.supplierName ?? ""),
        qty: 0,
        free: 0,
        rate: Number(b.purchaseRate) || 0,
        mrp: Number(b.mrp) || 0,
        discPct: Number(b.discountPct) || 0,
        gstPct: b.purchaseGstPct != null ? Number(b.purchaseGstPct) : 5,
        stock: Number(b.stock) || 0,
      });
      map.set(pid, arr);
    }
    return map;
  }, [batchesQ.data, recentPurQ.data]);
  const supOpts = useMemo(() => (suppliers.data ?? []).filter((s) => s.active !== false).sort((a, b) => a.name.localeCompare(b.name)).map((s) => ({ id: s.id, label: s.name, sub: [s.city, s.gstNo, s.outstanding < 0 ? `Advance ${inr(Math.abs(Number(s.outstanding)))}` : s.outstanding ? `Payable ${inr(s.outstanding)}` : ""].filter(Boolean).join(" · ") })), [suppliers.data]);
  const unallocatedAdvances = useMemo(() => {
    if (!supplierId || initial) return [];
    return (supPaymentsQ.data ?? [])
      .filter((sp) => sp.supplierId === supplierId && sp.approval !== "pending" && sp.approval !== "rejected" && Number(sp.unallocatedAmount) > 0.005)
      .sort((a, b) => (toDate(a.date ?? a.createdAt)?.getTime() ?? 0) - (toDate(b.date ?? b.createdAt)?.getTime() ?? 0));
  }, [supPaymentsQ.data, supplierId, initial]);
  const availableAdvance = useMemo(
    () => Math.round(unallocatedAdvances.reduce((s, sp) => s + (Number(sp.unallocatedAmount) || 0), 0) * 100) / 100,
    [unallocatedAdvances],
  );

  useEffect(() => {
    if (!initialPo || poSeeded || products.data === null || batchesQ.data === null || recentPurQ.data === null) return;
    const poItems = ((initialPo.items ?? []) as Doc[]).filter((it) => (Number(it.orderQty) || 0) > 0);
    setLines(
      poItems.map((it) => {
        const pid = String(it.productId ?? "");
        const p = pMap.get(pid);
        const last = histByProd.get(pid)?.[0];
        return {
          key: lineKey++,
          productId: pid,
          batchNo: last?.batchNo ?? "",
          expiry: last?.expiry && last.expiry !== "—" ? last.expiry : "",
          qty: Math.max(1, Number(it.orderQty) || 1),
          free: 0,
          rate: last?.rate ?? (Number(p?.purchaseRate) || 0),
          mrp: last?.mrp ?? (Number(p?.mrp) || 0),
          discPct: last?.discPct ?? (Number(p?.discountPct) || 0),
          gstPct: p?.purchaseGstPct != null ? Number(p.purchaseGstPct) : (p?.gstPct != null ? Number(p.gstPct) : (last?.gstPct ?? 5)),
        };
      }),
    );
    setPoSeeded(true);
  }, [initialPo, poSeeded, products.data, batchesQ.data, recentPurQ.data, pMap, histByProd]);
  const prodCompanies = useMemo(
    () => [...new Set(prods.map((p) => String(p.company ?? "").trim()).filter(Boolean))].sort(),
    [prods],
  );
  const filteredProds = useMemo(
    () => (prodFilter === "all" ? prods : prods.filter((p) => String(p.company ?? "").trim() === prodFilter)),
    [prods, prodFilter],
  );
  const prodOpts = useMemo(
    () => filteredProds.map((p) => ({ id: p.id, label: p.name, sub: [p.packing, p.company, `MRP ${inr(p.mrp)} · Pur ${inr(p.purchaseRate)}`].join(" · ") })),
    [filteredProds],
  );

  const masterGstOf = (p?: Doc) =>
    p && (p.purchaseGstPct != null || p.gstPct != null) ? Number(p.purchaseGstPct ?? p.gstPct) : null;

  const addProductDirectly = (pid: string, overrideProd?: Doc | null) => {
    const p = overrideProd ?? pMap.get(pid);
    if (!pid || !p) return;
    setErr(null);
    setLines((ls) => [
      {
        key: lineKey++,
        productId: pid,
        batchNo: "",
        expiry: "",
        qty: 1,
        free: 0,
        rate: Number(p.purchaseRate) || 0,
        mrp: Number(p.mrp) || 0,
        discPct: Number(p.discountPct) || 0,
        gstPct: masterGstOf(p) ?? 5,
      },
      ...ls,
    ]);
    setPickerId("");
  };

  const handleNewProductSaved = async (pid: string) => {
    const snap = await getDoc(doc(db, "products", pid));
    const p = snap.exists() ? ({ id: snap.id, ...snap.data() } as Doc) : null;
    if (p) {
      setExtraProds((cur) => [...cur, p]);
      if (prodFilter !== "all" && String(p.company ?? "").trim() !== prodFilter) setProdFilter("all");
    }
    const patch = {
      productId: pid,
      rate: Number(p?.purchaseRate) || 0,
      mrp: Number(p?.mrp) || 0,
      discPct: Number(p?.discountPct) || 0,
      gstPct: masterGstOf(p ?? undefined) ?? 5,
    };
    if (typeof newProdFor === "number") {
      set(newProdFor, patch);
    } else {
      addProductDirectly(pid, p);
    }
    setNewProdFor(undefined);
  };

  const blank = (productId = ""): PLine => {
    const p = pMap.get(productId);
    return { key: lineKey++, productId, batchNo: "", expiry: "", qty: 1, free: 0, rate: Number(p?.purchaseRate) || 0, mrp: Number(p?.mrp) || 0, discPct: Number(p?.discountPct) || 0, gstPct: masterGstOf(p) ?? 5 };
  };
  const set = (k: number, patch: Partial<PLine>) => setLines((ls) => ls.map((l) => {
    if (l.key !== k) return l;
    const nl = { ...l, ...patch };
    if (patch.productId && patch.productId !== l.productId) { const b = blank(patch.productId); Object.assign(nl, { rate: nl.rate || b.rate, mrp: nl.mrp || b.mrp, gstPct: b.gstPct, discPct: nl.discPct || b.discPct }); }
    return nl;
  }));
  const calc = (l: PLine) => { const g = l.qty * l.rate, t = g - (g * l.discPct) / 100; return { taxable: t, gst: (t * l.gstPct) / 100 }; };
  const tot = lines.reduce((a, l) => { const c = calc(l); return { taxable: a.taxable + c.taxable, gst: a.gst + c.gst }; }, { taxable: 0, gst: 0 });
  const rawTotal = tot.taxable + tot.gst;
  const finalTotal = roundOff ? Math.round(rawTotal) : Math.round(rawTotal * 100) / 100;
  const roundDiff = Math.round((finalTotal - rawTotal) * 100) / 100;
  const changed = (l: PLine) => { const p = pMap.get(l.productId); return !!p && ((Number(p.mrp) > 0 && Math.abs(Number(p.mrp) - l.mrp) > 0.009) || (Number(p.purchaseRate) > 0 && Math.abs(Number(p.purchaseRate) - l.rate) > 0.009)); };

  useEffect(() => {
    if (initial || savedDraftRef.current || (!supplierId && !billNo.trim() && !remarks.trim() && lines.length === 0)) return;
    const supName = suppliers.data?.find((s) => s.id === supplierId)?.name ?? "Draft purchase";
    const list = upsertPurchaseDraft({
      id: draftIdRef.current,
      supplierId,
      supplierName: String(supName),
      billNo,
      billDate,
      remarks,
      transportPct,
      roundOff,
      lines,
      estimatedTotal: finalTotal,
      updatedAt: Date.now(),
    });
    setSavedDrafts(list);
    onDraftsChangedRef.current?.();
  }, [initial, supplierId, billNo, billDate, remarks, transportPct, roundOff, lines, finalTotal, suppliers.data]);

  const resumeLocalDraft = (d: PurchaseDraft) => {
    draftIdRef.current = d.id;
    setSupplierId(d.supplierId);
    setBillNo(d.billNo);
    setBillDate(d.billDate);
    setRemarks(d.remarks);
    setTransportPct(d.transportPct ?? 1.5);
    setTransportStr(String(d.transportPct ?? 1.5));
    setNumBuf({});
    setRoundOff(d.roundOff);
    setLines(d.lines.map((l) => ({ ...l, key: lineKey++ })));
  };

  const importCsv = async (f: File) => {
    const rows = parseCsv(await f.text());
    if (rows.length < 2) return setErr("CSV is empty.");
    const head = rows[0].map((h) => h.trim().toLowerCase());
    const col = (...names: string[]) => head.findIndex((h) => names.some((n) => h === n || h.startsWith(n)));
    const ix = {
      product: col("product", "item", "name", "description"), code: col("code", "product code", "item code"), batch: col("batch"), expiry: col("exp"), qty: col("qty", "quantity"),
      free: col("free"), rate: col("rate", "purchase rate", "pur"), mrp: col("mrp"), disc: col("disc"), gst: col("gst", "tax")
    };
    if (ix.product < 0 && ix.code < 0) return setErr("CSV needs a 'product' or 'code' column. Download the template for the format.");
    const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, "");
    const byName = new Map(prods.map((p) => [norm(p.name), p.id]));
    const byCode = new Map(prods.flatMap((p) => [[norm(p.id), p.id], [norm(p.code ?? ""), p.id]]));
    const g = (r: string[], i: number) => (i >= 0 ? String(r[i] ?? "").trim() : "");
    const nn = (v: string) => Number(v.replace(/[^0-9.-]/g, "")) || 0;
    const parsed = rows.slice(1).map((r) => {
      const raw = g(r, ix.product) || g(r, ix.code);
      const pid = byCode.get(norm(g(r, ix.code))) || byName.get(norm(g(r, ix.product))) || "";
      const p = pMap.get(pid);
      let exp = g(r, ix.expiry);
      const normExp = fmtExpiry(exp);
      if (normExp && normExp !== "—" && /^(0[1-9]|1[0-2])\/\d{2}$/.test(normExp)) exp = normExp;
      return {
        key: lineKey++, productId: pid, raw, batchNo: g(r, ix.batch).toUpperCase(), expiry: exp, qty: nn(g(r, ix.qty)), free: nn(g(r, ix.free)),
        rate: nn(g(r, ix.rate)) || Number(p?.purchaseRate) || 0, mrp: nn(g(r, ix.mrp)) || Number(p?.mrp) || 0, discPct: nn(g(r, ix.disc)), gstPct: g(r, ix.gst) ? nn(g(r, ix.gst)) : (masterGstOf(p) ?? 5)
      };
    }).filter((l) => l.raw || l.batchNo);
    setLines(parsed);
    setSource(`CSV · ${f.name}`);
    const unmatched = parsed.filter((l) => !l.productId).length;
    setErr(unmatched ? `${unmatched} line(s) need a product — pick it in the red rows.` : null);
  };

  const submit = async () => {
    if (!supplierId) return setErr("Select the purchase party.");
    if (!billNo.trim()) return setErr("Enter the bill no.");
    if (!lines.length) return setErr("Add at least one line.");
    const bad = lines.findIndex((l) => !l.productId || !l.batchNo || !/^(0[1-9]|1[0-2])\/\d{2}$/.test(l.expiry) || l.qty <= 0);
    if (bad >= 0) return setErr(`Line ${bad + 1}: product, batch, expiry (MM/YY) and qty are required.`);
    const advAllocsPayload = !initial
      ? Object.entries(advAllocs)
          .filter(([, amt]) => amt > 0.005)
          .map(([advanceId, amount]) => ({ advanceId, amount: Math.round(amount * 100) / 100 }))
      : [];
    const adjAmt = Math.round(advAllocsPayload.reduce((s, a) => s + a.amount, 0) * 100) / 100;
    if (adjAmt > finalTotal + 0.01) return setErr(`Selected advance adjustment (${inr(adjAmt)}) exceeds bill total (${inr(finalTotal)}).`);
    setBusy(true); setErr(null);
    try {
      const r = await api<{ total: number; priceAlerts: number }>("savePurchase", {
        purchaseId: initial?.id ?? null,
        ...(initialPo?.id ? { poId: initialPo.id } : {}),
        supplierId, billNo: billNo.trim(), billDate: new Date(billDate + "T12:00:00+05:30").getTime(), remarks, source, roundOff, transportPct,
        ...(advAllocsPayload.length ? { advanceAllocations: advAllocsPayload } : {}),
        items: lines.map(({ productId, batchNo, expiry, qty, free, rate, mrp, discPct, gstPct }) => ({ productId, batchNo, expiry, qty, free, rate, mrp, discPct, gstPct })),
      });
      if (initialPo?.id) {
        await api("deletePurchaseOrder", { poId: initialPo.id }).catch(() => {});
      }
      if (!initial) {
        savedDraftRef.current = true;
        deletePurchaseDraft(draftIdRef.current);
        onDraftsChanged?.();
      }
      notifyChanged("purchases", "products", "suppliers", "supplierPayments", "priceAlerts", "batches", "purchaseOrders");
      onDone(`${initial ? "Purchase updated" : "Purchase saved"} · ${inr(r.total)}${adjAmt > 0 ? ` · Adv. adjusted ${inr(adjAmt)}` : ""}${r.priceAlerts ? ` · ${r.priceAlerts} price change alert(s)` : ""}`);
    } catch (e: any) { setErr(e.message); setBusy(false); }
  };

  return (
    <div
      className="space-y-3"
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.defaultPrevented && e.target instanceof HTMLInputElement && e.target.type !== "file") {
          e.preventDefault();
          const els = [...e.currentTarget.querySelectorAll<HTMLElement>("input:not([disabled]):not([type='hidden']):not([type='file']), select:not([disabled]), textarea:not([disabled]), button:not([disabled]):not([tabindex='-1'])")].filter((el) => el.tabIndex !== -1);
          const idx = els.indexOf(e.target);
          if (idx >= 0 && idx + 1 < els.length) els[idx + 1].focus();
        }
      }}
    >
      <div className="grid gap-2.5 md:grid-cols-4">
        <label className="md:col-span-2"><span className="label">Purchase party *</span>
          <div className="flex gap-2"><div className="flex-1"><SearchSelect options={supOpts} value={supplierId} onChange={(v) => { setSupplierId(v); setAdvAllocs({}); }} placeholder="Search supplier…" /></div>
            <button type="button" className="btn-ghost px-3" title="New purchase party" onClick={() => setNewSup(true)}><Plus className="size-4" /></button></div>
        </label>
        <label><span className="label">Bill no. *</span><input className="input" value={billNo} onChange={(e) => setBillNo(e.target.value)} /></label>
        <label><span className="label">Bill date</span><DateInput value={billDate} onChange={(v) => v && setBillDate(v)} required /></label>
      </div>

      {/* Single top Product Filter + Direct Search Add + New Product Bar */}
      <div className="flex flex-wrap items-end gap-2 rounded-2xl border border-brand-200 bg-brand-50/30 p-3">
        <label className="w-full sm:w-52">
          <span className="label">Filter company</span>
          <select
            className="input h-10 bg-white py-1.5 text-sm"
            value={prodFilter}
            onChange={(e) => setProdFilter(e.target.value)}
          >
            <option value="all">All companies</option>
            {prodCompanies.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </label>
        <div className="min-w-64 flex-1">
          <span className="label">Search Product *</span>
          <SearchSelect options={prodOpts} value={pickerId} onChange={(v) => addProductDirectly(v)} placeholder="Search & select product to add directly…" clearable={false} />
        </div>
        <button type="button" className="btn-primary h-10 shrink-0" onClick={() => setNewProdFor("staged")}>
          <PackagePlus className="size-4" /> New product
        </button>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-line">
        <table className="w-full min-w-[1060px] text-sm">
          <thead><tr>{["Product", "Batch", "Expiry", "Qty", "Free", "Rate", "MRP", "Disc %", "GST %", "Amount", ""].map((h) => <th key={h} className="th cursor-default">{h}</th>)}</tr></thead>
          <tbody>
            <AnimatePresence initial={false}>
              {lines.map((l) => {
                const c = calc(l), p = pMap.get(l.productId), alert = changed(l);
                const prodHist = l.productId ? (histByProd.get(l.productId) ?? []) : [];
                const inp = (k: keyof PLine, w = "w-20", type = "number") => {
                  if (type !== "number") {
                    return (
                      <input
                        type="text"
                        value={String(l[k] ?? "")}
                        onChange={(e) => set(l.key, { [k]: e.target.value.toUpperCase() } as Partial<PLine>)}
                        className={clsx("rounded-lg border border-line px-2 py-1.5 text-sm uppercase tabular-nums outline-none focus:border-brand-400", w)}
                      />
                    );
                  }
                  const bk = `${l.key}_${k}`;
                  const shown = numBuf[bk] !== undefined ? numBuf[bk] : (l[k] === 0 ? "" : String(l[k] ?? ""));
                  return (
                    <input
                      type="number"
                      step={k === "qty" || k === "free" ? "1" : "0.01"}
                      value={shown}
                      placeholder="0"
                      onChange={(e) => {
                        const raw = e.target.value;
                        setNumBuf((b) => ({ ...b, [bk]: raw }));
                        const n = raw.trim() === "" ? 0 : Number(raw);
                        if (Number.isFinite(n)) set(l.key, { [k]: n } as Partial<PLine>);
                      }}
                      onBlur={() => setNumBuf((b) => { const next = { ...b }; delete next[bk]; return next; })}
                      className={clsx("rounded-lg border border-line px-2 py-1.5 text-sm tabular-nums outline-none focus:border-brand-400", w)}
                    />
                  );
                };
                return (
                  <motion.tr key={l.key} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className={clsx("transition-colors focus-within:bg-emerald-100/90", !l.productId && "bg-rose-50")}>
                    <td className="td min-w-72 whitespace-normal">
                      {!l.productId ? (
                        <div className="flex gap-1.5">
                          <div className="min-w-0 flex-1">
                            <SearchSelect options={prodOpts} value={l.productId} onChange={(v) => set(l.key, { productId: v })} placeholder={l.raw ? `Match: ${l.raw}` : "Product…"} />
                          </div>
                          <button type="button" className="btn-ghost shrink-0 px-2.5" title="New product" onClick={() => setNewProdFor(l.key)}><Plus className="size-4" /></button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={() => prodHist.length && setExpandedHist((prev) => ({ ...prev, [l.key]: !prev[l.key] }))}
                          className="text-left"
                          title={prodHist.length ? "Click to toggle compact batch history" : undefined}
                        >
                          <div className="flex items-center gap-1.5 font-semibold text-ink hover:text-brand-700">
                            <span>{p?.name || l.raw || "Product"}</span>
                            {prodHist.length > 0 && <span className="text-[10px] font-bold text-muted">{expandedHist[l.key] ? "▾" : "▸"}</span>}
                          </div>
                          {p?.packing && <div className="text-[10.5px] text-muted">{p.packing}{p.company ? ` · ${p.company}` : ""}</div>}
                        </button>
                      )}
                      {alert && <div className="mt-1 flex items-center gap-1 text-[11px] font-bold text-amber-700"><AlertTriangle className="size-3" /> Price change: MRP {inr(p?.mrp)} → {inr(l.mrp)} · Rate {inr(p?.purchaseRate)} → {inr(l.rate)}</div>}
                      {l.productId && expandedHist[l.key] && prodHist.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1 rounded border border-dashed border-line bg-slate-50/80 p-1">
                          {prodHist.map((h) => (
                            <button
                              key={h.batchNo}
                              type="button"
                              tabIndex={-1}
                              title="Click to copy Batch, Expiry, Pur rate, MRP & Disc%"
                              onClick={() => set(l.key, { batchNo: h.batchNo, expiry: h.expiry, rate: h.rate, mrp: h.mrp, discPct: h.discPct, gstPct: h.gstPct ?? 5 })}
                              className="inline-flex items-center gap-1 rounded border border-line bg-white px-1.5 py-0.5 text-[10px] leading-tight hover:border-brand-300 hover:bg-brand-50"
                            >
                              <b className="text-ink">{h.batchNo}</b>
                              <span className="text-muted">({h.expiry})</span>
                              <span className={h.stock > 0 ? "font-bold text-emerald-700" : "font-bold text-rose-700"}>{h.stock > 0 ? `S:${h.stock}` : "Out"}</span>
                              <span className="font-semibold text-brand-700">@{inr(h.rate)}</span>
                              <span className="text-muted">M:{inr(h.mrp)}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="td">{inp("batchNo", "w-28", "text")}</td>
                    <td className="td">
                      <input
                        placeholder="MM/YY"
                        maxLength={7}
                        value={l.expiry}
                        onChange={(e) => {
                          const raw = e.target.value;
                          const norm = /^\d{6}$/.test(raw.trim()) || /^\d{1,2}\s*[/-]\s*\d{4}$/.test(raw.trim()) ? fmtExpiry(raw) : raw;
                          set(l.key, { expiry: norm });
                        }}
                        onBlur={() => {
                          const norm = fmtExpiry(l.expiry);
                          if (/^(0[1-9]|1[0-2])\/\d{2}$/.test(norm)) set(l.key, { expiry: norm });
                        }}
                        className={clsx("w-24 rounded-lg border px-2 py-1.5 text-sm outline-none tabular-nums", l.expiry && !/^(0[1-9]|1[0-2])\/\d{2}$/.test(l.expiry) ? "border-rose-300" : "border-line")}
                      />
                    </td>
                    <td className="td">{inp("qty", "w-16")}</td><td className="td">{inp("free", "w-14")}</td><td className="td">{inp("rate")}</td><td className="td">{inp("mrp")}</td><td className="td">{inp("discPct", "w-14")}</td>
                    <td className="td">
                      <select
                        value={l.gstPct}
                        onChange={(e) => set(l.key, { gstPct: Number(e.target.value) })}
                        className="rounded-lg border border-line bg-white px-1.5 py-1.5 text-sm"
                      >
                        {GST_SLABS.map((g) => <option key={g} value={g}>{g}%</option>)}
                      </select>
                    </td>
                    <td className="td text-right font-bold tabular-nums">{inr(c.taxable)}</td>
                    <td className="td"><button type="button" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="size-4" /></button></td>
                  </motion.tr>
                );
              })}
            </AnimatePresence>
          </tbody>
        </table>
        {!lines.length && (
          <div className="py-6 text-center text-xs text-muted">
            Search and select a product above to add a row directly here (or upload via <b>Add CSV</b> below).
          </div>
        )}
      </div>

      {!initial && unallocatedAdvances.length > 0 && (
        <div className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-extrabold text-emerald-900 uppercase">Bill-wise Advance Adjustment (Optional)</div>
              <div className="text-xs text-emerald-800">Total unallocated advance: <b className="font-extrabold">{inr(availableAdvance)}</b> — pick specific advance(s) to adjust against this bill.</div>
            </div>
            <div className="text-xs font-bold text-emerald-900">
              Selected: {inr(Object.values(advAllocs).reduce((s, v) => s + (Number(v) || 0), 0))}
            </div>
          </div>
          <div className="space-y-1.5">
            {unallocatedAdvances.map((sp) => {
              const avail = Math.round((Number(sp.unallocatedAmount) || 0) * 100) / 100;
              const picked = advAllocs[sp.id] ?? 0;
              return (
                <div key={sp.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-white px-3 py-2 text-xs transition-colors focus-within:border-emerald-600 focus-within:bg-emerald-100/90">
                  <label className="flex items-center gap-2 font-semibold text-ink">
                    <input
                      type="checkbox"
                      checked={picked > 0}
                      onChange={(e) => setAdvAllocs((prev) => ({ ...prev, [sp.id]: e.target.checked ? Math.min(avail, Math.max(0, finalTotal - Object.entries(prev).filter(([k]) => k !== sp.id).reduce((s, [, v]) => s + v, 0))) : 0 }))}
                      className="size-3.5 accent-emerald-600"
                    />
                    <span>{fmtDate(sp.date ?? sp.createdAt)} · {sp.mode || "Advance"}{sp.reference ? ` (${sp.reference})` : ""}</span>
                    <span className="text-emerald-700 font-bold">Avail: {inr(avail)}</span>
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={avail}
                    step="0.01"
                    placeholder="0"
                    value={picked || ""}
                    onChange={(e) => setAdvAllocs((prev) => ({ ...prev, [sp.id]: Math.max(0, Math.min(avail, Number(e.target.value) || 0)) }))}
                    className="w-28 rounded-lg border border-line px-2 py-1 text-right font-bold tabular-nums outline-none focus:border-emerald-500"
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}

      <label className="block"><span className="label">Remarks</span><input className="input" value={remarks} onChange={(e) => setRemarks(e.target.value)} /></label>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">Taxable (w/o GST)</div><div className="font-extrabold">{inr(tot.taxable)}</div></div>
        <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">GST</div><div className="font-extrabold">{inr(tot.gst)}</div></div>
        <label className="rounded-xl border border-line bg-slate-50 p-3">
          <div className="text-xs text-muted">Transport % (Landing)</div>
          <input
            type="number"
            step="0.1"
            min={0}
            placeholder="0"
            value={transportStr}
            onChange={(e) => {
              const raw = e.target.value;
              setTransportStr(raw);
              const n = raw.trim() === "" ? 0 : Number(raw);
              if (Number.isFinite(n)) setTransportPct(Math.max(0, n));
            }}
            className="mt-0.5 w-full bg-transparent font-extrabold tabular-nums outline-none"
          />
        </label>
        <label className="flex cursor-pointer items-center justify-between rounded-xl border border-line bg-slate-50 p-3">
          <div>
            <div className="text-xs text-muted">Round off</div>
            <div className="font-extrabold tabular-nums">{roundDiff >= 0 ? `+${roundDiff.toFixed(2)}` : roundDiff.toFixed(2)}</div>
          </div>
          <input type="checkbox" checked={roundOff} onChange={(e) => setRoundOff(e.target.checked)} className="size-4 accent-brand-600" />
        </label>
        <div className="rounded-xl bg-gradient-to-br from-sky-500 to-indigo-500 p-3 text-white"><div className="text-xs text-white/80">Bill total · {lines.length} lines</div><div className="font-extrabold">{inr(finalTotal)}</div></div>
      </div>
      {!initial && savedDrafts.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-extrabold tracking-wide text-amber-800 uppercase">
              <FileText className="size-3.5" /> Saved Drafts ({savedDrafts.length})
            </span>
            {lines.length > 0 && (
              <button type="button" onClick={() => { setSavedDrafts(deletePurchaseDraft(draftIdRef.current)); onDraftsChanged?.(); setLines([]); setRemarks(""); }} className="text-xs font-semibold text-rose-700 hover:underline">
                Discard current
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {savedDrafts.map((d) => (
              <div key={d.id} className={clsx("flex items-center gap-2 rounded-xl border bg-white px-3 py-1.5 text-xs", d.id === draftIdRef.current && lines.length > 0 ? "border-amber-400 ring-1 ring-amber-300" : "border-line")}>
                <button type="button" onClick={() => resumeLocalDraft(d)} className="text-left hover:text-brand-700">
                  <span className="font-bold">{d.supplierName || "Draft"}</span>
                  {d.billNo ? <span className="ml-1 text-muted">({d.billNo})</span> : null}
                  <span className="ml-1.5 text-muted">· {d.lines.length} items · {inr(d.estimatedTotal)}</span>
                </button>
                <button type="button" title="Delete draft" onClick={() => { setSavedDrafts(deletePurchaseDraft(d.id)); onDraftsChanged?.(); }} className="rounded p-0.5 text-slate-400 hover:text-rose-600"><X className="size-3.5" /></button>
              </div>
            ))}
          </div>
        </div>
      )}
      {err && <div className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</div>}
      <div className="flex flex-wrap items-center gap-2">
        <input ref={fileRef} type="file" accept=".csv,.txt" hidden onChange={(e) => e.target.files?.[0] && importCsv(e.target.files[0])} />
        <button type="button" className="btn-ghost" onClick={() => fileRef.current?.click()}><FileUp className="size-4" /> Add CSV</button>
        <button type="button" className="btn-ghost text-xs" onClick={() => downloadCsv("purchase_bill_template", [{ product: "BONEPORT CP TABS", code: "", batch: "WS1074", expiry: "10/27", qty: 100, free: 10, rate: 120.5, mrp: 349, disc: 0, gst: 5 }], CSV_HEADERS.map((k) => ({ key: k, label: k })))}><Download className="size-3.5" /> Template</button>
        <button className="btn-primary flex-1" disabled={busy} onClick={submit}>{busy ? <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <Check className="size-4" />} {initial ? "Update purchase bill" : "Save purchase bill"}</button>
      </div>
      <SupplierModal open={newSup} supplier={null} onClose={() => setNewSup(false)} onSaved={(id) => { setNewSup(false); setSupplierId(id); }} />
      <Modal open={newProdFor !== undefined} onClose={() => setNewProdFor(undefined)} width={720} title="New product">
        {newProdFor !== undefined && <ProductForm initial={null} preset={{}} onClose={() => setNewProdFor(undefined)} onDone={() => { }} onSaved={handleNewProductSaved} />}
      </Modal>
    </div>
  );
}

// =========================================================== Purchase parties (suppliers)
function SupplierModal({ open, supplier, onClose, onSaved }: { open: boolean; supplier: Doc | null; onClose: () => void; onSaved: (id: string) => void }) {
  const [err, setErr] = useState<string | null>(null);
  const s: Record<string, any> = supplier ?? {};
  const save = async (f: FormData) => {
    const g = (k: string) => String(f.get(k) ?? "").trim();
    if (!g("name")) return setErr("Name is required.");
    const data = {
      name: g("name"), nameLower: g("name").toLowerCase(), contactPerson: g("contactPerson"), mobile: g("mobile"), email: g("email"), address: g("address"), city: g("city"),
      gstNo: g("gstNo").toUpperCase(), panNo: g("panNo").toUpperCase(), dlNo1: g("dlNo1"), dlNo2: g("dlNo2"), dueDays: Number(g("dueDays")) || 0, active: true, updatedAt: serverTimestamp()
    };
    try {
      let id = supplier?.id;
      if (supplier) await updateDoc(doc(db, "suppliers", supplier.id), data);
      else id = (await addDoc(collection(db, "suppliers"), { ...data, outstanding: 0, createdAt: serverTimestamp() })).id;
      notifyChanged("suppliers");
      onSaved(id!);
    } catch (e: any) { setErr(e.message); }
  };
  return (
    <Modal open={open} onClose={onClose} title={supplier ? "Edit purchase party" : "New purchase party"}>
      <form key={supplier?.id ?? "new"} onSubmit={(e) => { e.preventDefault(); save(new FormData(e.currentTarget)); }} className="grid max-h-[70vh] grid-cols-2 gap-3 overflow-y-auto pr-1">
        {[["name", "Name *", 2], ["contactPerson", "Contact person"], ["mobile", "Mobile"], ["email", "Email"], ["city", "City"], ["address", "Address", 2], ["gstNo", "GSTIN"], ["panNo", "PAN"], ["dlNo1", "DL no. 1"], ["dlNo2", "DL no. 2"], ["dueDays", "Credit days"]].map(([k, l, span]) => (
          <label key={k as string} className={span === 2 ? "col-span-2" : ""}><span className="label">{l}</span><input name={k as string} defaultValue={s[k as string] ?? ""} className="input"
            onInput={k === "gstNo" ? (e) => { const el = e.currentTarget; el.value = normGstin(el.value); const pn = panFromGst(el.value); if (pn && el.form) (el.form.elements.namedItem("panNo") as HTMLInputElement).value = pn; } : undefined} /></label>
        ))}
        {err && <div className="col-span-2 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</div>}
        <button className="btn-primary col-span-2">Save</button>
      </form>
    </Modal>
  );
}

export function Suppliers() {
  const { data, error, refresh } = useCollection("suppliers");
  const supPaymentsQ = useCollection("supplierPayments");
  const purchasesQ = useCollection("purchases");
  const [edit, setEdit] = useState<Doc | null | undefined>(undefined);
  const [paySupId, setPaySupId] = useState<string | null | undefined>(undefined);
  const [adjSup, setAdjSup] = useState<Doc | null>(null);
  const [adjBills, setAdjBills] = useState<Doc[] | null>(null);
  const [adjAdvId, setAdjAdvId] = useState<string>("");
  const [adjAllocs, setAdjAllocs] = useState<Record<string, Record<string, number>>>({});
  const [adjBusy, setAdjBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const rows = (data ?? []).filter((s) => s.active !== false);

  const advListBySup = useMemo(() => {
    const m = new Map<string, Doc[]>();
    for (const sp of supPaymentsQ.data ?? []) {
      if (sp.approval === "pending" || sp.approval === "rejected") continue;
      const u = Number(sp.unallocatedAmount) || 0;
      if (u > 0.01 && sp.supplierId) {
        const key = String(sp.supplierId);
        const arr = m.get(key) ?? [];
        arr.push(sp);
        m.set(key, arr);
      }
    }
    for (const arr of m.values()) {
      arr.sort((a, b) => (toDate(a.date ?? a.createdAt)?.getTime() ?? 0) - (toDate(b.date ?? b.createdAt)?.getTime() ?? 0));
    }
    return m;
  }, [supPaymentsQ.data]);

  const advBySup = useMemo(() => {
    const m = new Map<string, number>();
    for (const [sid, list] of advListBySup.entries()) {
      m.set(sid, Math.round(list.reduce((s, sp) => s + (Number(sp.unallocatedAmount) || 0), 0) * 100) / 100);
    }
    return m;
  }, [advListBySup]);

  const openCnBySup = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of purchasesQ.data ?? []) {
      if (!b.isReturn || b.cnMode !== "manual" || !b.supplierId) continue;
      const tot = Number(b.cnAmount) || Math.abs(Number(b.total) || 0);
      const rem = Math.max(0, Math.round((tot - (Number(b.cnUsedAmount) || 0)) * 100) / 100);
      if (rem > 0.01) {
        const key = String(b.supplierId);
        m.set(key, Math.round(((m.get(key) ?? 0) + rem) * 100) / 100);
      }
    }
    return m;
  }, [purchasesQ.data]);

  const openAdjustModal = async (s: Doc) => {
    setAdjSup(s);
    setAdjBills(null);
    setAdjAllocs({});
    const advs = advListBySup.get(s.id) ?? [];
    setAdjAdvId(advs[0]?.id ?? "");
    const snap = await getDocs(query(collection(db, "purchases"), where("supplierId", "==", s.id)));
    const list = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }) as Doc)
      .filter((b) => !b.isReturn && Math.max(0, (Number(b.total) || 0) - (Number(b.paidAmount) || 0)) > 0.01)
      .sort((a, b) => (toDate(a.billDate ?? a.createdAt)?.getTime() ?? 0) - (toDate(b.billDate ?? b.createdAt)?.getTime() ?? 0));
    setAdjBills(list);
  };

  const adjFlatPairs = useMemo(() => {
    const pairs: Array<{ advanceId: string; billId: string; amount: number }> = [];
    for (const [advanceId, billMap] of Object.entries(adjAllocs)) {
      for (const [billId, amount] of Object.entries(billMap)) {
        const amt = Math.round((Number(amount) || 0) * 100) / 100;
        if (amt > 0.005) pairs.push({ advanceId, billId, amount: amt });
      }
    }
    return pairs;
  }, [adjAllocs]);

  const submitAdvanceAdjust = async () => {
    if (!adjSup || !adjFlatPairs.length) return;
    setAdjBusy(true);
    try {
      const r = await api<{ adjusted: number }>("adjustSupplierAdvance", { supplierId: adjSup.id, advanceAllocations: adjFlatPairs });
      notifyChanged("supplierPayments", "purchases", "suppliers");
      setAdjSup(null);
      setToast(`Adjusted ${inr(r.adjusted)} advance to purchase bills ✓`);
      refresh();
    } catch (e: unknown) {
      setToast(e instanceof Error ? e.message : String(e));
    } finally {
      setAdjBusy(false);
    }
  };

  const cols: Column<Doc>[] = [
    { key: "name", label: "Purchase party", render: (s) => <span><span className="font-semibold">{s.name}</span>{s.city ? <span className="ml-1 text-xs text-muted">({s.city})</span> : null}</span> },
    { key: "gstNo", label: "GSTIN" }, { key: "mobile", label: "Mobile" }, { key: "dlNo1", label: "DL no." },
    { key: "lastPurchaseAt", label: "Last purchase", value: (s) => toDate(s.lastPurchaseAt)?.getTime() ?? 0, render: (s) => fmtDate(s.lastPurchaseAt) },
    {
      key: "outstanding",
      label: "Payable / Adv",
      align: "right",
      value: (s) => Number(s.outstanding) || 0,
      render: (s) => {
        const adv = advBySup.get(s.id) ?? 0;
        const openCn = openCnBySup.get(s.id) ?? 0;
        return (
          <div className="text-right">
            <b className={s.outstanding > 0 ? "text-rose-600" : "text-emerald-600"}>
              {s.outstanding < 0 ? `Adv ${inr(Math.abs(Number(s.outstanding)))}` : inr(s.outstanding)}
            </b>
            {adv > 0 && <div className="text-[11px] font-bold text-emerald-700">Unallocated Adv: {inr(adv)}</div>}
            {openCn > 0 && <div className="text-[11px] font-bold text-violet-700">Open CN / DN: {inr(openCn)}</div>}
          </div>
        );
      },
    },
    {
      key: "edit",
      label: "",
      render: (s) => {
        const adv = advBySup.get(s.id) ?? 0;
        const openCn = openCnBySup.get(s.id) ?? 0;
        return (
          <div className="flex items-center justify-end gap-1">
            {adv > 0 && (
              <button type="button" className="rounded-lg bg-emerald-50 px-2 py-1 text-xs font-bold text-emerald-700 hover:bg-emerald-100" onClick={(e) => { e.stopPropagation(); openAdjustModal(s); }}>Adjust adv.</button>
            )}
            <button type="button" className="rounded-lg px-2 py-1 text-xs font-bold text-brand-700 hover:bg-brand-50" onClick={(e) => { e.stopPropagation(); setPaySupId(s.id); }}>{openCn > 0 ? "Pay / CN" : "Pay"}</button>
            <button type="button" className="rounded-lg p-1.5 text-muted hover:bg-brand-50" onClick={(e) => { e.stopPropagation(); setEdit(s); }}><Pencil className="size-4" /></button>
          </div>
        );
      },
    },
  ];
  return (
    <>
      <PageHeader title="Purchase Parties" icon={Truck} tone="amber" subtitle="Suppliers / sundry creditors — sale parties stay under Parties"
        actions={<>
          <button className="btn-ghost" onClick={() => setPaySupId(null)}><HandCoins className="size-4" /> Bill-wise / Advance payment</button>
          <button className="btn-primary" onClick={() => setEdit(null)}><Plus className="size-4" /> New purchase party</button>
        </>} />
      <PendingPaymentApprovals filterKind="supplier" onChanged={refresh} onMessage={(m) => { setToast(m); refresh(); }} />
      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-3">
        <StatCard label="Purchase parties" value={rows.length} icon={Truck} tone="amber" />
        <StatCard label="Total payable" value={rows.reduce((s, x) => s + Math.max(0, Number(x.outstanding) || 0), 0)} money icon={ShoppingBag} tone="rose" delay={0.05} />
        <StatCard label="With GSTIN" value={rows.filter((x) => x.gstNo).length} icon={Check} tone="sky" delay={0.1} />
      </div>
      {error && <ErrorBox error={error} />}
      <DataTable rows={data ? rows : null} columns={cols} onRowClick={setEdit} exportName="purchase_parties" initialSort={{ key: "outstanding", dir: "desc" }} searchPlaceholder="Search supplier, GSTIN, city…" />
      <SupplierModal open={edit !== undefined} supplier={edit ?? null} onClose={() => setEdit(undefined)} onSaved={() => setEdit(undefined)} />
      <BillPaymentModal open={paySupId !== undefined} mode="supplier" accountId={paySupId ?? undefined} onClose={() => setPaySupId(undefined)} onDone={(m) => { setPaySupId(undefined); setToast(m); refresh(); }} />
      <Modal open={!!adjSup} onClose={() => setAdjSup(null)} width={720} title={`Bill-wise advance adjustment — ${adjSup?.name ?? ""}`} subtitle={adjSup ? `Total available advance: ${inr(advBySup.get(adjSup.id) ?? 0)} — select an advance and allocate onto specific bills` : undefined}>
        {adjSup && (() => {
          const advs = advListBySup.get(adjSup.id) ?? [];
          const activeAdv = advs.find((a) => a.id === adjAdvId) ?? advs[0];
          const activeAdvAvail = Number(activeAdv?.unallocatedAmount) || 0;
          const activeAdvUsed = activeAdv ? Object.values(adjAllocs[activeAdv.id] ?? {}).reduce((s, v) => s + (Number(v) || 0), 0) : 0;
          const activeAdvLeft = Math.max(0, Math.round((activeAdvAvail - activeAdvUsed) * 100) / 100);
          const totalAdjAll = Math.round(adjFlatPairs.reduce((s, p) => s + p.amount, 0) * 100) / 100;
          return (
            <div className="space-y-3">
              {advs.length > 0 && (
                <div>
                  <div className="mb-1.5 text-[11px] font-extrabold tracking-wide text-muted uppercase">Select Advance Payment ({advs.length})</div>
                  <div className="flex flex-wrap gap-2">
                    {advs.map((sp, idx) => {
                      const avail = Number(sp.unallocatedAmount) || 0;
                      const used = Object.values(adjAllocs[sp.id] ?? {}).reduce((s, v) => s + (Number(v) || 0), 0);
                      const isSel = activeAdv?.id === sp.id;
                      return (
                        <button
                          key={sp.id}
                          type="button"
                          onClick={() => setAdjAdvId(sp.id)}
                          className={clsx("rounded-xl border px-3 py-2 text-left text-xs transition", isSel ? "border-brand-500 bg-brand-50 ring-1 ring-brand-300" : "border-line bg-white hover:bg-slate-50")}
                        >
                          <div className="font-bold text-ink">Adv #{idx + 1} · {fmtDate(sp.date ?? sp.createdAt)}</div>
                          <div className="text-[11px] text-muted">{sp.mode || "Advance"}{sp.reference ? ` · ${sp.reference}` : ""}</div>
                          <div className="mt-0.5 font-bold text-emerald-700">Avail: {inr(avail)}{used > 0 ? <span className="text-brand-700"> · Picked: {inr(used)}</span> : ""}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {adjBills === null ? (
                <div className="shimmer h-24 rounded-xl" />
              ) : adjBills.length === 0 ? (
                <div className="rounded-xl bg-slate-50 p-4 text-sm text-muted">No unpaid purchase bills yet. You can adjust any advance when entering a new purchase bill.</div>
              ) : (
                <div className="max-h-72 overflow-y-auto rounded-xl border border-line bg-white">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50">
                      <tr>
                        <th className="px-3 py-2 text-left">Bill no</th>
                        <th className="px-3 py-2 text-left">Date</th>
                        <th className="px-3 py-2 text-right">Due</th>
                        <th className="px-3 py-2 text-right">Other Adv</th>
                        <th className="px-3 py-2 text-right">Adjust from selected ({inr(activeAdvLeft)} left)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {adjBills.map((b) => {
                        const rawDue = Math.round(((Number(b.total) || 0) - (Number(b.paidAmount) || 0)) * 100) / 100;
                        const otherAdvAmt = Math.round(adjFlatPairs.filter((p) => p.billId === b.id && p.advanceId !== activeAdv?.id).reduce((s, p) => s + p.amount, 0) * 100) / 100;
                        const maxForThisBill = Math.max(0, Math.round((rawDue - otherAdvAmt) * 100) / 100);
                        const picked = activeAdv ? (adjAllocs[activeAdv.id]?.[b.id] ?? 0) : 0;
                        const maxAllowed = Math.min(maxForThisBill, Math.round((activeAdvLeft + picked) * 100) / 100);
                        return (
                          <tr key={b.id} className={clsx("transition-colors focus-within:bg-emerald-100/90", picked > 0 && "bg-emerald-50/40")}>
                            <td className="px-3 py-2 font-bold text-brand-700">{b.billNo}</td>
                            <td className="px-3 py-2 text-muted">{fmtDate(b.billDate ?? b.createdAt)}</td>
                            <td className="px-3 py-2 text-right text-rose-600 tabular-nums">{inr(rawDue)}</td>
                            <td className="px-3 py-2 text-right text-muted tabular-nums">{otherAdvAmt > 0 ? inr(otherAdvAmt) : "—"}</td>
                            <td className="px-3 py-2 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                {maxAllowed > 0 && picked === 0 && (
                                  <button
                                    type="button"
                                    onClick={() => activeAdv && setAdjAllocs((p) => ({ ...p, [activeAdv.id]: { ...(p[activeAdv.id] ?? {}), [b.id]: maxAllowed } }))}
                                    className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100"
                                  >
                                    Fill {inr(maxAllowed)}
                                  </button>
                                )}
                                <input
                                  type="number"
                                  min={0}
                                  max={maxAllowed}
                                  step="0.01"
                                  value={picked || ""}
                                  placeholder="0"
                                  onChange={(e) => {
                                    if (!activeAdv) return;
                                    const val = Math.max(0, Math.min(maxAllowed, Number(e.target.value) || 0));
                                    setAdjAllocs((p) => ({ ...p, [activeAdv.id]: { ...(p[activeAdv.id] ?? {}), [b.id]: val } }));
                                  }}
                                  className="w-24 rounded border border-line px-2 py-1 text-right font-bold tabular-nums"
                                />
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="flex justify-end gap-2">
                <button type="button" className="btn-ghost" onClick={() => setAdjSup(null)}>Cancel</button>
                <button type="button" className="btn-primary" disabled={adjBusy || !adjBills?.length || totalAdjAll <= 0} onClick={submitAdvanceAdjust}>
                  <Check className="size-4" /> Adjust advance ({inr(totalAdjAll)})
                </button>
              </div>
            </div>
          );
        })()}
      </Modal>
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

// =========================================================== Admin Alerts (Price Changes + Orders + Returns + Payments)
const ALERT_KIND_LABEL: Record<string, { label: string; color: "rose" | "amber" | "blue" | "violet" | "green" }> = {
  purchase_price: { label: "Purchase price change", color: "rose" },
  sale_price: { label: "Sale price change", color: "amber" },
  sale_return: { label: "Sale return", color: "violet" },
  payment_collection: { label: "Payment collection", color: "green" },
};

export function PriceAlerts() {
  const { data, error } = useCollection("priceAlerts");
  const [tab, setTab] = useState<"pending" | "done">("pending");
  const [kindFilter, setKindFilter] = useState<string>("all");
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const kindOf = (a: Doc) => String(a.type || "purchase_price");
  const rows = useMemo(
    () => (data ?? [])
      .filter((a) => kindOf(a) !== "order_placed")
      .filter((a) => (tab === "pending" ? a.status === "pending" : a.status !== "pending"))
      .filter((a) => kindFilter === "all" || kindOf(a) === kindFilter)
      .sort((a, b) => (toDate(b.createdAt)?.getTime() ?? 0) - (toDate(a.createdAt)?.getTime() ?? 0)),
    [data, tab, kindFilter],
  );

  const decide = async (a: Doc, accept: boolean) => {
    setBusy(a.id);
    try {
      if (kindOf(a) === "purchase_price") {
        await api("decidePriceAlert", { alertId: a.id, accept });
        notifyChanged("priceAlerts", "products");
        setToast(accept ? `${a.productName}: master rates updated` : "Alert ignored");
      } else {
        await updateDoc(doc(db, "priceAlerts", a.id), {
          status: accept ? "accepted" : "ignored",
          decidedBy: "Admin",
          decidedAt: serverTimestamp(),
        });
        notifyChanged("priceAlerts");
        setToast(accept ? "Alert acknowledged ✓" : "Alert dismissed");
      }
    } catch (e: any) { setToast(e.message); } finally { setBusy(null); }
  };

  const countByKind = (k: string) => (data ?? []).filter((a) => kindOf(a) !== "order_placed" && a.status === "pending" && (k === "all" || kindOf(a) === k)).length;

  const cols: Column<Doc>[] = [
    {
      key: "type",
      label: "Alert type",
      value: (a) => ALERT_KIND_LABEL[kindOf(a)]?.label ?? "Purchase price change",
      render: (a) => {
        const meta = ALERT_KIND_LABEL[kindOf(a)] ?? ALERT_KIND_LABEL.purchase_price;
        return <Badge color={meta.color}>{meta.label}</Badge>;
      },
    },
    {
      key: "party",
      label: "Party / Product",
      value: (a) => [a.partyName, a.supplierName, a.productName, a.billNo, a.orderNo].filter(Boolean).join(" "),
      render: (a) => (
        <div>
          <div className="font-bold text-ink">{a.productName || a.partyName || a.supplierName || "—"}</div>
          <div className="text-xs text-muted">
            {[a.partyName && a.productName ? a.partyName : "", a.supplierName, a.batchNo ? `Batch ${a.batchNo}` : "", a.billNo ? `Bill ${a.billNo}` : a.orderNo ? `Order #${a.orderNo}` : ""].filter(Boolean).join(" · ")}
          </div>
        </div>
      ),
    },
    {
      key: "saleReturn",
      label: "Sale return",
      value: (a) => (kindOf(a) === "sale_return" ? Number(a.total) || 0 : 0),
      render: (a) => kindOf(a) === "sale_return"
        ? <div className="text-xs font-bold text-violet-700 uppercase">{a.returnType || "normal"} · {inr(a.total)}</div>
        : <span className="text-muted">—</span>,
    },
    {
      key: "paymentCollection",
      label: "Payment collection",
      value: (a) => (kindOf(a) === "payment_collection" ? Number(a.amount) || 0 : 0),
      render: (a) => kindOf(a) === "payment_collection"
        ? <div className="text-xs font-bold text-emerald-700">{a.mode} · {inr(a.amount)}</div>
        : <span className="text-muted">—</span>,
    },
    {
      key: "priceChange",
      label: "Price change (Pur / Sale)",
      value: (a) => (kindOf(a) === "purchase_price" || kindOf(a) === "sale_price" ? `${a.old?.purchaseRate ?? a.prevRate ?? a.oldRate ?? ""} ${a.new?.purchaseRate ?? a.newRate ?? ""}` : ""),
      render: (a) => {
        const k = kindOf(a);
        if (k === "purchase_price") {
          return (
            <div className="space-y-0.5 text-xs">
              <div>Pur: <b>{inr(a.old?.purchaseRate)}</b> → <b className="text-rose-600">{inr(a.new?.purchaseRate)}</b></div>
              <div>MRP: <b>{inr(a.old?.mrp)}</b> → <b className="text-amber-700">{inr(a.new?.mrp)}</b></div>
            </div>
          );
        }
        if (k === "sale_price") {
          const prevR = Number(a.prevRate) || 0;
          const stdR = Number(a.stdRate) || 0;
          const baseLabel = prevR > 0 ? "Prev" : "Std";
          const baseVal = prevR > 0 ? prevR : Number(a.oldRate);
          return (
            <div className="space-y-0.5 text-xs">
              <div>{baseLabel}: <b>{inr(baseVal)}</b> → <b className="text-amber-700">{inr(a.newRate)}</b></div>
              {prevR > 0 && stdR > 0 && Math.abs(stdR - prevR) > 0.01 && (
                <div className="text-[11px] text-muted">Std rate: {inr(stdR)}</div>
              )}
            </div>
          );
        }
        return <span className="text-muted">—</span>;
      },
    },
    {
      key: "createdAt",
      label: "By / Date",
      value: (a) => toDate(a.createdAt)?.getTime() ?? 0,
      render: (a) => <div className="text-xs"><div>{a.mrName || a.createdBy || "System"}</div><div className="text-muted">{fmtDate(a.createdAt)}</div></div>,
    },
    {
      key: "actions",
      label: "",
      render: (a) => a.status === "pending" ? (
        <div className="flex items-center justify-end gap-1">
          <button className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-emerald-700" disabled={busy === a.id} onClick={() => decide(a, true)}>
            {kindOf(a) === "purchase_price" ? "Accept" : "Ack"}
          </button>
          <button className="rounded-lg border border-line px-2 py-1 text-xs font-semibold text-muted hover:bg-slate-50" disabled={busy === a.id} onClick={() => decide(a, false)}>
            Ignore
          </button>
        </div>
      ) : (
        <Badge color={a.status === "accepted" ? "green" : "gray"}>{a.status}</Badge>
      ),
    },
  ];

  return (
    <>
      <PageHeader title="Alerts" icon={BellRing} tone="rose" subtitle="Sale return, payment collection, purchase &amp; previous-rate sale price changes" />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1 rounded-xl bg-white/70 p-1 shadow-sm ring-1 ring-line">
          {(["pending", "done"] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)} className={clsx("rounded-lg px-4 py-1.5 text-xs font-bold", tab === t ? "bg-brand-500 text-white" : "text-muted")}>
              {t === "pending" ? `Pending (${countByKind("all")})` : "History"}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {([
            ["all", "All"],
            ["sale_return", "Sale return"],
            ["payment_collection", "Payment collection"],
            ["purchase_price", "Purchase price"],
            ["sale_price", "Sale price"],
          ] as const).map(([k, l]) => (
            <button
              key={k}
              type="button"
              onClick={() => setKindFilter(k)}
              className={clsx("rounded-full border px-3 py-1 text-xs font-bold transition", kindFilter === k ? "border-brand-400 bg-brand-50 text-brand-800" : "border-line bg-white text-muted hover:bg-slate-50")}
            >
              {l} ({countByKind(k)})
            </button>
          ))}
        </div>
      </div>
      {error && <ErrorBox error={error} />}
      <DataTable
        rows={data ? rows : null}
        columns={cols}
        exportName={`alerts_${kindFilter}_${tab}`}
        initialSort={{ key: "createdAt", dir: "desc" }}
        searchPlaceholder="Search party, product, salesman, bill no…"
      />
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

// =========================================================== Near expiry / expired
export function Expiry() {
  const { data, error } = useCollection("batches");
  const [tab, setTab] = useState<"near" | "expired" | "all">("near");
  const stocked = useMemo(() => (data ?? []).filter((b) => Number(b.stock) > 0).sort((a, b) => expMs(a) - expMs(b)), [data]);
  const near = stocked.filter((b) => expiryState(b) === "near"), expired = stocked.filter((b) => expiryState(b) === "expired");
  const rows = tab === "near" ? near : tab === "expired" ? expired : stocked;
  const val = (r: Doc[]) => r.reduce((s, b) => s + (Number(b.stock) || 0) * (Number(b.ptr) || 0), 0);
  const days = (b: Doc) => Math.round((expMs(b) - Date.now()) / 864e5);
  const cols: Column<Doc>[] = [
    { key: "productName", label: "Product", render: (b) => <span className="font-semibold">{b.productName}</span> },
    { key: "batchNo", label: "Batch" },
    { key: "expiry", label: "Expiry", value: (b) => expMs(b), render: (b) => <ExpiryBadge b={b} /> },
    { key: "days", label: "Days left", align: "right", value: (b) => days(b), render: (b) => <b className={days(b) < 0 ? "text-rose-600" : days(b) < 90 ? "text-amber-600" : ""}>{days(b)}</b> },
    { key: "stock", label: "Stock", align: "right", value: (b) => Number(b.stock) || 0, render: (b) => <Badge color={Number(b.stock) > 0 ? "green" : "red"}>{num(b.stock)}</Badge> },
    { key: "mrp", label: "MRP", align: "right", value: (b) => Number(b.mrp) || 0, render: (b) => inr(b.mrp) },
    { key: "value", label: "Value (PTR)", align: "right", value: (b) => (Number(b.stock) || 0) * (Number(b.ptr) || 0), render: (b) => <b>{inr((Number(b.stock) || 0) * (Number(b.ptr) || 0))}</b> },
    { key: "supplierName", label: "Supplier", value: (b) => b.supplierName || "Opening stock" },
  ];
  return (
    <>
      <PageHeader title="Near Expiry & Expired" icon={CalendarClock} tone="rose" subtitle="Batches with stock expiring within 6 months — for all products" />
      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Near expiry batches" value={near.length} icon={CalendarClock} tone="amber" onClick={() => setTab("near")} />
        <StatCard label="Near expiry value" value={val(near)} money icon={CalendarClock} tone="amber" delay={0.05} />
        <StatCard label="Expired batches" value={expired.length} icon={AlertTriangle} tone="rose" delay={0.1} onClick={() => setTab("expired")} />
        <StatCard label="Expired value" value={val(expired)} money icon={AlertTriangle} tone="rose" delay={0.15} />
      </div>
      {error && <ErrorBox error={error} />}
      <DataTable rows={data ? rows : null} columns={cols} exportName={`expiry_${tab}`} initialSort={{ key: "expiry", dir: "asc" }} searchPlaceholder="Search product, batch…"
        toolbar={
          <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
            {([["near", `Near expiry (${near.length})`], ["expired", `Expired (${expired.length})`], ["all", `All in stock (${stocked.length})`]] as const).map(([k, l]) => (
              <button key={k} onClick={() => setTab(k)} className={clsx("rounded-lg px-3 py-1.5 text-sm font-bold", tab === k ? "bg-white shadow" : "text-muted")}>{l}</button>
            ))}
          </div>
        }
        footer={(r) => <span className="font-semibold text-ink">Value {inr(val(r))}</span>} />
    </>
  );
}
