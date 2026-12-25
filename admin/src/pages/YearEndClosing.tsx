import clsx from "clsx";
import { collection, getDocs } from "firebase/firestore";
import {
  AlertTriangle, ArrowDown, ArrowRight, ArrowUp, ArrowUpDown, Building2, CalendarCheck2, Check, CheckCircle2, ClipboardCheck, Download, FileCheck2, Landmark, Lock, LockOpen, PackageCheck, RefreshCw, Save, ShieldAlert, Stethoscope, Store, Upload, Wallet,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useAuth } from "../auth";
import { Badge, Card, Empty, ErrorBox, Modal, PageHeader, StatCard, Toast } from "../components/ui";
import { api, db } from "../firebase";
import { notifyChanged } from "../lib/data";
import { downloadCsv, inr, num } from "../lib/format";
import { useFy } from "../lib/fy";

type SortDir = "asc" | "desc";
type SortState<K extends string> = { key: K; dir: SortDir };

const expirySortVal = (label: string) => {
  const m = /^(\d{1,2})\s*[/-]\s*(\d{2,4})/.exec(label.trim());
  if (!m) return 999999;
  const y = Number(m[2]) < 100 ? 2000 + Number(m[2]) : Number(m[2]);
  return y * 100 + Number(m[1]);
};

function sortRows<T, K extends string>(list: T[], sort: SortState<K>, getter: (row: T, key: K) => string | number): T[] {
  const mul = sort.dir === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    const va = getter(a, sort.key);
    const vb = getter(b, sort.key);
    if (typeof va === "number" && typeof vb === "number") return (va - vb) * mul;
    return String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: "base" }) * mul;
  });
}

function toggleSort<K extends string>(cur: SortState<K>, key: K, defaultDesc = false): SortState<K> {
  if (cur.key === key) return { key, dir: cur.dir === "asc" ? "desc" : "asc" };
  return { key, dir: defaultDesc ? "desc" : "asc" };
}

function SortTh<K extends string>({
  label,
  col,
  sort,
  onSort,
  align = "left",
}: {
  label: string;
  col: K;
  sort: SortState<K>;
  onSort: (k: K) => void;
  align?: "left" | "right";
}) {
  const active = sort.key === col;
  const Icon = !active ? ArrowUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th
      onClick={() => onSort(col)}
      className={clsx(
        "cursor-pointer select-none border-b border-line px-3 py-2 transition-colors hover:text-ink",
        align === "right" && "text-right",
        active && "text-brand-700",
      )}
    >
      <span className={clsx("inline-flex items-center gap-1", align === "right" && "flex-row-reverse")}>
        <span>{label}</span>
        <Icon className={clsx("size-3 shrink-0", active ? "opacity-100" : "opacity-35")} />
      </span>
    </th>
  );
}

interface StockTallyRow {
  batchId: string;
  productId: string;
  productName: string;
  packing: string;
  company: string;
  batchNo: string;
  expiryLabel: string;
  expired: boolean;
  systemQty: number;
  verifiedQty: number;
  diffQty: number;
  verified?: boolean;
  mrp: number;
  ptr: number;
  pts: number;
  netRate: number;
  purchaseRate: number;
  landingCost: number;
  closingValue: number;
}

interface YearEndPreview {
  fy: {
    code: string;
    label: string;
    startKey: string;
    endKey: string;
    status: "active" | "closing" | "closed";
    stockFinalized: boolean;
    rolloverCompleted: boolean;
    nextFyCode: string;
  };
  preCheck: {
    pendingOrdersCount: number;
    pendingOrders: Array<{ orderId: string; orderNo: number; partyName: string; mrName: string; total: number; dateKey: string }>;
    unapprovedPaymentsCount: number;
    expiredBatchCount: number;
    negativeStockCount: number;
    zeroStockCount: number;
    nonExpiredBatchCount: number;
    totalStockValue: number;
  };
  stockItems: StockTallyRow[];
  partyBalances: Array<{
    entityId: string;
    entityName: string;
    areaName: string;
    mrName: string;
    closingBalance: number;
    openBills: Array<{ billId: string; billNo: string; dateKey: string; due: number }>;
  }>;
  supplierBalances: Array<{ entityId: string; entityName: string; areaName: string; closingBalance: number }>;
  accountBalances: Array<{ entityId: string; entityName: string; book: string; closingBalance: number }>;
  doctorBalances: Array<{
    doctorId: string;
    doctorName: string;
    areaName: string;
    commissionPct: number;
    totalSales: number;
    totalEarned: number;
    totalSettled: number;
    totalAdvanceGiven: number;
    totalAdvanceCut: number;
    closingPayable: number;
    closingAdvanceBalance: number;
    unpaidBills: Array<{ orderId: string; billNo: string; dateKey: string; balance: number }>;
  }>;
}

export default function YearEndClosing() {
  const { profile } = useAuth();
  const { fys, selectedFy, setSelectedFyCode } = useFy();
  const [targetCode, setTargetCode] = useState(selectedFy.code);
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [preview, setPreview] = useState<YearEndPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Stock tally edits
  const [edits, setEdits] = useState<Map<string, number>>(new Map());
  const [verifiedIds, setVerifiedIds] = useState<Set<string>>(new Set());
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [stockQ, setStockQ] = useState("");
  const [stockFilter, setStockFilter] = useState<"all" | "changed" | "nonpos" | "expired" | "verified" | "pending">("all");
  const [stockSort, setStockSort] = useState<SortState<"productName" | "batchNo" | "expiry" | "systemQty" | "verifiedQty" | "diffQty" | "landingCost" | "closingValue" | "verified">>({ key: "productName", dir: "asc" });
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [pinnedOrder, setPinnedOrder] = useState<string[] | null>(null);
  const stockBodyRef = useRef<HTMLTableSectionElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);

  // Balances tab
  const [balTab, setBalTab] = useState<"doctors" | "parties" | "accounts">("doctors");
  const [balQ, setBalQ] = useState("");
  const [drBalancesVerified, setDrBalancesVerified] = useState(false);
  const [drSort, setDrSort] = useState<SortState<"doctorName" | "totalEarned" | "totalPaid" | "closingPayable" | "closingAdvanceBalance" | "netCf">>({ key: "netCf", dir: "desc" });
  const [partySort, setPartySort] = useState<SortState<"entityName" | "areaName" | "mrName" | "openBills" | "closingBalance">>({ key: "closingBalance", dir: "desc" });

  // SuperAdmin re-open modal
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlockReason, setUnlockReason] = useState("");

  useEffect(() => {
    setTargetCode(selectedFy.code);
  }, [selectedFy.code]);

  const load = useCallback(async (code: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<YearEndPreview>("getYearEndPreview", { fyCode: code });
      const vIds = new Set(res.stockItems.filter((x) => x.verified).map((x) => x.batchId));
      if (res.stockItems.length > 0 && res.stockItems[0].verified === undefined) {
        const snap = await getDocs(collection(db, "yearEndStockSnapshots", code, "items"));
        snap.docs.forEach((d) => {
          if (d.data()?.verified !== false) vIds.add(d.id);
        });
      }
      setPreview(res);
      setVerifiedIds(vIds);
      setEdits(new Map());
      setDrBalancesVerified(res.fy.status === "closed");
      notifyChanged("financialYears");
    } catch (e: unknown) {
      setError(String((e as { message?: string })?.message ?? e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(targetCode);
  }, [targetCode, load]);

  useEffect(() => {
    if (!pinnedOrder) return;
    const onDown = (e: MouseEvent) => {
      if (stockBodyRef.current && !stockBodyRef.current.contains(e.target as Node)) setPinnedOrder(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [pinnedOrder]);

  const isClosed = preview?.fy.status === "closed";
  const isFrozen = preview?.fy.stockFinalized === true;
  const canEditStock = Boolean(preview && !isClosed && !isFrozen);
  const isSuperAdmin = profile?.role === "superadmin";

  const mergedStock = useMemo(() => {
    return (preview?.stockItems ?? []).map((item) => {
      const vQty = edits.has(item.batchId) ? edits.get(item.batchId)! : item.verifiedQty;
      const diff = vQty - item.systemQty;
      const val = Math.round(Math.max(0, vQty) * item.landingCost * 100) / 100;
      const isVerified = verifiedIds.has(item.batchId) && !edits.has(item.batchId);
      return { ...item, verifiedQty: vQty, diffQty: diff, closingValue: val, verified: isVerified };
    });
  }, [preview?.stockItems, edits, verifiedIds]);

  const verifiedCount = useMemo(() => mergedStock.filter((it) => it.verified).length, [mergedStock]);

  const totalStockDiffValue = useMemo(() => {
    return Math.round(mergedStock.reduce((sum, it) => sum + it.diffQty * it.landingCost, 0) * 100) / 100;
  }, [mergedStock]);

  const filteredStock = useMemo(() => {
    if (pinnedOrder) {
      const byId = new Map(mergedStock.map((it) => [it.batchId, it]));
      return pinnedOrder.map((id) => byId.get(id)).filter((it): it is StockTallyRow & { verified: boolean } => Boolean(it));
    }
    const q = stockQ.trim().toLowerCase();
    const list = mergedStock.filter((item) => {
      if (stockFilter === "changed" && item.diffQty === 0 && !edits.has(item.batchId)) return false;
      if (stockFilter === "nonpos" && item.verifiedQty > 0) return false;
      if (stockFilter === "expired" && !item.expired) return false;
      if (stockFilter === "verified" && !item.verified) return false;
      if (stockFilter === "pending" && item.verified) return false;
      if (!q) return true;
      return `${item.productName} ${item.batchNo} ${item.company} ${item.expiryLabel}`.toLowerCase().includes(q);
    });
    return sortRows(list, stockSort, (it, k) => (k === "expiry" ? expirySortVal(it.expiryLabel) : k === "verified" ? (it.verified ? 1 : 0) : it[k]));
  }, [mergedStock, stockQ, stockFilter, edits, stockSort, pinnedOrder]);

  const filteredDoctors = useMemo(() => {
    const q = balQ.trim().toLowerCase();
    const list = (preview?.doctorBalances ?? [])
      .filter((d) => !q || `${d.doctorName} ${d.areaName}`.toLowerCase().includes(q))
      .map((d) => ({
        ...d,
        totalPaid: Math.round((d.totalSettled + d.totalAdvanceGiven) * 100) / 100,
        netCf: Math.round((d.closingPayable - d.closingAdvanceBalance) * 100) / 100,
      }));
    return sortRows(list, drSort, (d, k) => d[k]);
  }, [preview?.doctorBalances, balQ, drSort]);

  const filteredParties = useMemo(() => {
    const q = balQ.trim().toLowerCase();
    const list = (preview?.partyBalances ?? []).filter((p) => !q || `${p.entityName} ${p.areaName} ${p.mrName}`.toLowerCase().includes(q));
    return sortRows(list, partySort, (p, k) => (k === "openBills" ? p.openBills.length : p[k]));
  }, [preview?.partyBalances, balQ, partySort]);

  const saveTally = async () => {
    if (!preview || !edits.size) return;
    setBusy(true);
    try {
      const updates = [...edits.entries()].map(([batchId, verifiedQty]) => ({ batchId, verifiedQty, verified: true }));
      await api("saveYearEndStockTally", { fyCode: preview.fy.code, updates });
      notifyChanged("batches", "products", "financialYears");
      setToast(`Saved physical stock for ${updates.length} batch(es)`);
      await load(preview.fy.code);
    } catch (e: unknown) {
      setToast(String((e as { message?: string })?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  const verifyRow = async (it: StockTallyRow) => {
    if (!preview || !canEditStock) return;
    setSelectedBatchId(it.batchId);
    setVerifyingId(it.batchId);
    try {
      await api("saveYearEndStockTally", {
        fyCode: preview.fy.code,
        updates: [{ batchId: it.batchId, verifiedQty: it.verifiedQty, verified: true }],
      });
      notifyChanged("batches", "products", "financialYears");
      setVerifiedIds((prev) => new Set(prev).add(it.batchId));
      setEdits((prev) => {
        if (!prev.has(it.batchId)) return prev;
        const next = new Map(prev);
        next.delete(it.batchId);
        return next;
      });
      setPreview((prev) =>
        prev
          ? {
              ...prev,
              stockItems: prev.stockItems.map((x) =>
                x.batchId === it.batchId
                  ? {
                      ...x,
                      systemQty: it.verifiedQty,
                      verifiedQty: it.verifiedQty,
                      diffQty: 0,
                      closingValue: Math.round(Math.max(0, it.verifiedQty) * x.landingCost * 100) / 100,
                      verified: true,
                    }
                  : x,
              ),
            }
          : prev,
      );
    } catch (e: unknown) {
      setToast(String((e as { message?: string })?.message ?? e));
    } finally {
      setVerifyingId(null);
    }
  };

  const handleCsvUpload = async (file: File) => {
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) {
      setToast("CSV must include a header row and at least 1 data row.");
      return;
    }
    const headers = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, "").toLowerCase());
    const idIdx = headers.findIndex((h) => h === "batchid" || h === "batch_id");
    const batchNoIdx = headers.findIndex((h) => h === "batchno" || h === "batch no" || h === "batch");
    const qtyIdx = headers.findIndex((h) => h === "verifiedqty" || h === "physical" || h === "qty" || h === "stock");
    if ((idIdx < 0 && batchNoIdx < 0) || qtyIdx < 0) {
      setToast("CSV needs batchId (or batchNo) and verifiedQty columns.");
      return;
    }
    const byId = new Map((preview?.stockItems ?? []).map((x) => [x.batchId, x.batchId]));
    const byBatchNo = new Map((preview?.stockItems ?? []).map((x) => [x.batchNo.toUpperCase(), x.batchId]));
    const nextEdits = new Map(edits);
    let matched = 0;
    for (const line of lines.slice(1)) {
      const cols = line.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
      const rawId = idIdx >= 0 ? cols[idIdx] : "";
      const rawBn = batchNoIdx >= 0 ? cols[batchNoIdx].toUpperCase() : "";
      const targetId = byId.get(rawId) ?? byBatchNo.get(rawBn);
      const q = Math.trunc(Number(cols[qtyIdx]));
      if (targetId && Number.isFinite(q)) {
        nextEdits.set(targetId, q);
        matched += 1;
      }
    }
    setEdits(nextEdits);
    setToast(`Loaded verified stock for ${matched} batch(es). Click Save Physical Stock to apply.`);
  };

  const handleFreezeStock = async () => {
    if (!preview) return;
    if (edits.size > 0) {
      setToast("Save or clear pending stock edits before freezing.");
      return;
    }
    if (!confirm(`Freeze closing stock for ${preview.fy.label} (${preview.fy.endKey})?\n\nOnce frozen, no backdated sales, purchases, or stock edits can happen in ${preview.fy.label}.`)) {
      return;
    }
    setBusy(true);
    try {
      await api("freezeYearEndStock", { fyCode: preview.fy.code });
      notifyChanged("batches", "products", "financialYears");
      setToast(`Stock frozen for ${preview.fy.label}`);
      await load(preview.fy.code);
      setStep(4);
    } catch (e: unknown) {
      setToast(String((e as { message?: string })?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  const handleCloseAndRollover = async () => {
    if (!preview) return;
    const prefixYr = String(preview.fy.nextFyCode.slice(2, 4) + "").length ? String(Number(preview.fy.code.slice(2, 6)) + 1).slice(-2) : "27";
    if (
      !confirm(
        `Close ${preview.fy.label} and open ${preview.fy.nextFyCode}?\n\n` +
          `• Copy ${preview.preCheck.nonExpiredBatchCount} non-expired batches (incl. 0 & negative stock) as Opening Stock\n` +
          `• Carry forward ${preview.doctorBalances.length} Doctor balances & ${preview.partyBalances.length} Party balances\n` +
          `• Reset invoices from 1 with SLT${prefixYr}-001 / SLR${prefixYr}-001\n` +
          `• Carry forward ${preview.preCheck.pendingOrdersCount} pending app orders`,
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ newFy: string }>("closeYearEndAndRollover", { fyCode: preview.fy.code });
      notifyChanged("financialYears", "batches", "products", "cashBankAccounts", "orders");
      setToast(`Closed ${preview.fy.label} & opened ${res.newFy}`);
      setSelectedFyCode(res.newFy);
      setTargetCode(res.newFy);
      await load(res.newFy);
      setStep(1);
    } catch (e: unknown) {
      setToast(String((e as { message?: string })?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  const handleReopenFy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preview) return;
    setBusy(true);
    try {
      await api("reopenFinancialYear", { fyCode: preview.fy.code, reason: unlockReason.trim() });
      notifyChanged("financialYears");
      setUnlockOpen(false);
      setUnlockReason("");
      setToast(`Unlocked ${preview.fy.label}`);
      await load(preview.fy.code);
    } catch (err: unknown) {
      setToast(String((err as { message?: string })?.message ?? err));
    } finally {
      setBusy(false);
    }
  };

  const drTotals = useMemo(() => {
    const rows = preview?.doctorBalances ?? [];
    return {
      earned: rows.reduce((s, d) => s + d.totalEarned, 0),
      settled: rows.reduce((s, d) => s + d.totalSettled, 0),
      advGiven: rows.reduce((s, d) => s + d.totalAdvanceGiven, 0),
      paid: rows.reduce((s, d) => s + d.totalSettled + d.totalAdvanceGiven, 0),
      advCut: rows.reduce((s, d) => s + d.totalAdvanceCut, 0),
      payable: rows.reduce((s, d) => s + d.closingPayable, 0),
      advBal: rows.reduce((s, d) => s + d.closingAdvanceBalance, 0),
      netCf: rows.reduce((s, d) => s + (d.closingPayable - d.closingAdvanceBalance), 0),
    };
  }, [preview?.doctorBalances]);

  const totalPartyDue = useMemo(() => (preview?.partyBalances ?? []).reduce((s, p) => s + p.closingBalance, 0), [preview?.partyBalances]);

  const STEPS: Array<{ n: 1 | 2 | 3 | 4 | 5; label: string }> = [
    { n: 1, label: "1. Pre-Check" },
    { n: 2, label: "2. Stock Tally" },
    { n: 3, label: "3. Freeze Stock 🔒" },
    { n: 4, label: "4. Year-End Balances" },
    { n: 5, label: "5. Close & Open New FY" },
  ];

  return (
    <>
      <PageHeader
        title="Year-End Closing & Rollover"
        icon={CalendarCheck2}
        tone="emerald"
        subtitle="Verify & freeze closing stock, carry forward Doctor/Party balances, and open the new financial year"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select className="input w-auto py-1.5 text-xs font-bold" value={targetCode} onChange={(e) => setTargetCode(e.target.value)}>
              {fys.map((f) => (
                <option key={f.code} value={f.code}>
                  {f.label} ({f.status === "closed" ? "Closed" : f.stockFinalized ? "Frozen" : "Active"})
                </option>
              ))}
            </select>
            <button type="button" className="btn-ghost" disabled={loading || busy} onClick={() => load(targetCode)}>
              <RefreshCw className={clsx("size-3.5", loading && "animate-spin")} /> Refresh
            </button>
            {isSuperAdmin && (isFrozen || isClosed) && (
              <button type="button" className="inline-flex items-center gap-1.5 rounded-xl bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800 ring-1 ring-amber-300 hover:bg-amber-100" onClick={() => setUnlockOpen(true)}>
                <LockOpen className="size-3.5" /> Unlock FY (SuperAdmin)
              </button>
            )}
          </div>
        }
      />

      {error && <ErrorBox error={error} />}

      {preview && (
        <>
          {/* Status Banner */}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-white px-4 py-2.5 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-extrabold text-ink">{preview.fy.label}</span>
              <span className="text-xs text-muted">({preview.fy.startKey} → {preview.fy.endKey})</span>
              <Badge color={isClosed ? "gray" : isFrozen ? "amber" : "green"}>
                {isClosed ? "Closed 🔒" : isFrozen ? "Stock Frozen 🔒" : "Active"}
              </Badge>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {STEPS.map((s) => (
                <button
                  key={s.n}
                  type="button"
                  onClick={() => setStep(s.n)}
                  className={clsx(
                    "rounded-lg px-2.5 py-1.5 text-xs font-bold transition",
                    step === s.n ? "bg-brand-600 text-white shadow-sm" : "bg-slate-100 text-slate-600 hover:bg-slate-200",
                  )}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          {/* Step 1: Pre-check */}
          {step === 1 && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
                <StatCard label="Non-Expired Batches" value={preview.preCheck.nonExpiredBatchCount} icon={PackageCheck} tone="emerald" hint="Copied to New FY (incl. 0 & -)" />
                <StatCard label="Stock Value (Cost)" value={preview.preCheck.totalStockValue} money icon={Wallet} tone="sky" />
                <StatCard label="Pending App Orders" value={preview.preCheck.pendingOrdersCount} icon={ClipboardCheck} tone="amber" hint="Auto-carried to New FY" />
                <StatCard label="Expired / Archive Batches" value={preview.preCheck.expiredBatchCount} icon={AlertTriangle} tone="rose" hint={`Exp <= ${preview.fy.endKey}`} />
              </div>

              <div className="grid gap-3 lg:grid-cols-2">
                <Card className="p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <div className="text-sm font-extrabold text-ink">Year-End Readiness Checks</div>
                    <Badge color="blue">Review before Freeze</Badge>
                  </div>
                  <div className="space-y-2 text-xs">
                    <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
                      <span>Pending App Orders (will carry forward automatically)</span>
                      <Badge color="amber">{preview.preCheck.pendingOrdersCount}</Badge>
                    </div>
                    <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
                      <span>Unapproved Party Payment Collections</span>
                      <Badge color={preview.preCheck.unapprovedPaymentsCount > 0 ? "amber" : "green"}>{preview.preCheck.unapprovedPaymentsCount}</Badge>
                    </div>
                    <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
                      <span>Zero-Stock Batches (included in non-expired carry-forward)</span>
                      <Badge color="gray">{preview.preCheck.zeroStockCount}</Badge>
                    </div>
                    <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
                      <span>Negative-Stock Batches (included in non-expired carry-forward)</span>
                      <Badge color={preview.preCheck.negativeStockCount > 0 ? "red" : "green"}>{preview.preCheck.negativeStockCount}</Badge>
                    </div>
                  </div>
                </Card>

                <Card className="p-4">
                  <div className="mb-2 text-sm font-extrabold text-ink">Balances Carry-Forward Preview ({preview.fy.label})</div>
                  <div className="space-y-2 text-xs">
                    <div className="flex items-center justify-between rounded-xl bg-emerald-50/70 px-3 py-2">
                      <span>Doctor Payable Year-End Balance ({preview.doctorBalances.filter((d) => d.closingPayable > 0.01).length} doctors)</span>
                      <span className="font-extrabold text-emerald-800">{inr(drTotals.payable)}</span>
                    </div>
                    <div className="flex items-center justify-between rounded-xl bg-violet-50/70 px-3 py-2">
                      <span>Doctor Advance B/F Balance ({preview.doctorBalances.filter((d) => d.closingAdvanceBalance > 0.01).length} doctors)</span>
                      <span className="font-extrabold text-violet-800">{inr(drTotals.advBal)}</span>
                    </div>
                    <div className="flex items-center justify-between rounded-xl bg-rose-50/70 px-3 py-2">
                      <span>Party Year-End Outstanding ({preview.partyBalances.length} parties)</span>
                      <span className="font-extrabold text-rose-800">{inr(totalPartyDue)}</span>
                    </div>
                    <div className="flex items-center justify-between rounded-xl bg-sky-50/70 px-3 py-2">
                      <span>Cash &amp; Bank Accounts ({preview.accountBalances.length} accounts)</span>
                      <span className="font-extrabold text-sky-800">{inr(preview.accountBalances.reduce((s, a) => s + a.closingBalance, 0))}</span>
                    </div>
                  </div>
                  <div className="mt-3 flex justify-end">
                    <button type="button" className="btn-primary" onClick={() => setStep(2)}>
                      Proceed to Stock Tally <ArrowRight className="size-4" />
                    </button>
                  </div>
                </Card>
              </div>
            </div>
          )}

          {/* Step 2: Stock Tally */}
          {step === 2 && (
            <Card className="flex h-[calc(100vh-195px)] min-h-[420px] flex-col overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    className="input w-56 py-1.5 text-xs"
                    placeholder="Search product, batch, expiry…"
                    value={stockQ}
                    onChange={(e) => { setPinnedOrder(null); setStockQ(e.target.value); }}
                  />
                  {(["all", "verified", "pending", "changed", "nonpos", "expired"] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => { setPinnedOrder(null); setStockFilter(f); }}
                      className={clsx(
                        "rounded-lg px-2.5 py-1.5 text-xs font-bold transition",
                        stockFilter === f ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200",
                      )}
                    >
                      {f === "all"
                        ? `All (${mergedStock.length})`
                        : f === "verified"
                          ? `Verified (${verifiedCount})`
                          : f === "pending"
                            ? `Unverified (${mergedStock.length - verifiedCount})`
                            : f === "changed"
                              ? `Edited (${edits.size})`
                              : f === "nonpos"
                                ? "0 / Negative"
                                : "Expired"}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    className="btn-ghost py-1.5 text-xs"
                    onClick={() =>
                      downloadCsv(
                        `stock_tally_${preview.fy.code}`,
                        mergedStock.map((x) => ({
                          batchId: x.batchId,
                          productName: x.productName,
                          batchNo: x.batchNo,
                          expiryLabel: x.expiryLabel,
                          expired: x.expired ? "Yes" : "No",
                          systemQty: x.systemQty,
                          verifiedQty: x.verifiedQty,
                          landingCost: x.landingCost,
                          closingValue: x.closingValue,
                        })),
                        [
                          { key: "batchId", label: "batchId" },
                          { key: "productName", label: "Product" },
                          { key: "batchNo", label: "batchNo" },
                          { key: "expiryLabel", label: "Expiry" },
                          { key: "expired", label: "Expired" },
                          { key: "systemQty", label: "System Qty" },
                          { key: "verifiedQty", label: "verifiedQty" },
                          { key: "landingCost", label: "Landing Cost" },
                          { key: "closingValue", label: "Closing Value" },
                        ],
                      )
                    }
                  >
                    <Download className="size-3.5" /> Export CSV
                  </button>
                  {canEditStock && (
                    <>
                      <input
                        ref={csvInputRef}
                        type="file"
                        accept=".csv"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleCsvUpload(f);
                          e.target.value = "";
                        }}
                      />
                      <button type="button" className="btn-ghost py-1.5 text-xs" onClick={() => csvInputRef.current?.click()}>
                        <Upload className="size-3.5" /> Import CSV
                      </button>
                      <button type="button" disabled={busy || edits.size === 0} className="btn-primary py-1.5 text-xs" onClick={saveTally}>
                        <Save className="size-3.5" /> {busy ? "Saving…" : `Save Physical Stock (${edits.size})`}
                      </button>
                    </>
                  )}
                  <button type="button" className="btn-ghost py-1.5 text-xs" onClick={() => setStep(3)}>
                    Next: Freeze <ArrowRight className="size-3.5" />
                  </button>
                  <div
                    className={clsx(
                      "rounded-lg border px-2.5 py-1.5 text-xs font-extrabold tabular-nums",
                      totalStockDiffValue > 0
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                        : totalStockDiffValue < 0
                          ? "border-rose-200 bg-rose-50 text-rose-600"
                          : "border-line bg-slate-100 text-slate-600",
                    )}
                    title="Total stock difference value"
                  >
                    {totalStockDiffValue > 0 ? "+" : totalStockDiffValue < 0 ? "-" : ""}
                    {inr(Math.abs(totalStockDiffValue))}
                  </div>
                </div>
              </div>

              {!canEditStock && (
                <div className="border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
                  Stock for {preview.fy.label} is frozen/closed 🔒 — physical stock quantities are read-only.
                </div>
              )}

              <div className="min-h-0 flex-1 overflow-auto">
                <table className="w-full border-separate border-spacing-0 text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-50 text-left font-bold text-muted">
                    <tr>
                      <SortTh label="Product" col="productName" sort={stockSort} onSort={(k) => { setPinnedOrder(null); setStockSort((s) => toggleSort(s, k)); }} />
                      <SortTh label="Batch" col="batchNo" sort={stockSort} onSort={(k) => { setPinnedOrder(null); setStockSort((s) => toggleSort(s, k)); }} />
                      <SortTh label="Expiry" col="expiry" sort={stockSort} onSort={(k) => { setPinnedOrder(null); setStockSort((s) => toggleSort(s, k)); }} />
                      <SortTh label="System" col="systemQty" sort={stockSort} onSort={(k) => { setPinnedOrder(null); setStockSort((s) => toggleSort(s, k, true)); }} align="right" />
                      <SortTh label="Verified Physical" col="verifiedQty" sort={stockSort} onSort={(k) => { setPinnedOrder(null); setStockSort((s) => toggleSort(s, k, true)); }} align="right" />
                      <SortTh label="Diff" col="diffQty" sort={stockSort} onSort={(k) => { setPinnedOrder(null); setStockSort((s) => toggleSort(s, k, true)); }} align="right" />
                      <SortTh label="Cost" col="landingCost" sort={stockSort} onSort={(k) => { setPinnedOrder(null); setStockSort((s) => toggleSort(s, k, true)); }} align="right" />
                      <SortTh label="Value" col="closingValue" sort={stockSort} onSort={(k) => { setPinnedOrder(null); setStockSort((s) => toggleSort(s, k, true)); }} align="right" />
                      <SortTh label="Verify" col="verified" sort={stockSort} onSort={(k) => { setPinnedOrder(null); setStockSort((s) => toggleSort(s, k, true)); }} align="right" />
                    </tr>
                  </thead>
                  <tbody
                    ref={stockBodyRef}
                    onBlur={(e) => {
                      if (!stockBodyRef.current?.contains(e.relatedTarget as Node)) setPinnedOrder(null);
                    }}
                  >
                    {filteredStock.map((it) => {
                      const selected = selectedBatchId === it.batchId;
                      return (
                      <tr
                        key={it.batchId}
                        onClick={() => setSelectedBatchId(it.batchId)}
                        className={clsx(
                          "cursor-pointer transition-colors",
                          selected
                            ? "bg-emerald-100/80 ring-1 ring-inset ring-emerald-300"
                            : it.expired
                              ? "bg-rose-50/30 hover:bg-slate-50/70"
                              : "hover:bg-slate-50/70",
                        )}
                      >
                        <td className="border-b border-slate-100 px-3 py-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-ink">{it.productName}</span>
                            {it.verified && <Badge color="green">Verified</Badge>}
                          </div>
                          {it.company && <div className="text-[11px] text-muted">{it.company}</div>}
                        </td>
                        <td className="border-b border-slate-100 px-3 py-2 font-bold text-brand-700">{it.batchNo}</td>
                        <td className="border-b border-slate-100 px-3 py-2">
                          <Badge color={it.expired ? "red" : "green"}>{it.expiryLabel || "—"}{it.expired ? " · Exp" : ""}</Badge>
                        </td>
                        <td className="border-b border-slate-100 px-3 py-2 text-right tabular-nums">{num(it.systemQty)}</td>
                        <td className="border-b border-slate-100 px-3 py-2 text-right">
                          {canEditStock ? (
                            <input
                              type="number"
                              className="input w-24 py-1 text-right text-xs font-bold tabular-nums"
                              value={it.verifiedQty}
                              onFocus={() => {
                                setSelectedBatchId(it.batchId);
                                if (!pinnedOrder) setPinnedOrder(filteredStock.map((x) => x.batchId));
                              }}
                              onChange={(e) => {
                                const v = Math.trunc(Number(e.target.value) || 0);
                                setEdits((prev) => {
                                  const next = new Map(prev);
                                  if (v === it.systemQty) next.delete(it.batchId);
                                  else next.set(it.batchId, v);
                                  return next;
                                });
                              }}
                            />
                          ) : (
                            <span className="font-bold tabular-nums">{num(it.verifiedQty)}</span>
                          )}
                        </td>
                        <td className={clsx("border-b border-slate-100 px-3 py-2 text-right font-bold tabular-nums", it.diffQty > 0 ? "text-emerald-700" : it.diffQty < 0 ? "text-rose-600" : "text-muted")}>
                          {it.diffQty > 0 ? `+${it.diffQty}` : it.diffQty}
                        </td>
                        <td className="border-b border-slate-100 px-3 py-2 text-right tabular-nums">{inr(it.landingCost)}</td>
                        <td className="border-b border-slate-100 px-3 py-2 text-right font-semibold tabular-nums">{inr(it.closingValue)}</td>
                        <td className="border-b border-slate-100 px-3 py-2 text-right">
                          {it.verified ? (
                            <Badge color="green"><Check className="mr-0.5 size-3" /> Verified</Badge>
                          ) : canEditStock ? (
                            <button
                              type="button"
                              disabled={verifyingId === it.batchId}
                              onClick={(e) => {
                                e.stopPropagation();
                                verifyRow(it);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700 transition hover:bg-emerald-600 hover:text-white disabled:opacity-50"
                            >
                              <Check className="size-3" />
                              {verifyingId === it.batchId ? "Saving…" : "Verify"}
                            </button>
                          ) : (
                            <span className="text-[11px] text-muted">Pending</span>
                          )}
                        </td>
                      </tr>
                    );})}
                  </tbody>
                </table>
                {!filteredStock.length && <Empty title="No matching batches" />}
              </div>
            </Card>
          )}

          {/* Step 3: Freeze Stock */}
          {step === 3 && (
            <Card className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="max-w-xl space-y-2">
                  <div className="flex items-center gap-2 text-base font-extrabold text-ink">
                    {isFrozen ? <Lock className="size-5 text-emerald-600" /> : <ShieldAlert className="size-5 text-amber-600" />}
                    {isFrozen ? `Closing Stock Frozen for ${preview.fy.label}` : `Freeze Closing Stock for ${preview.fy.label}`}
                  </div>
                  <p className="text-xs leading-relaxed text-muted">
                    Freezing saves an immutable year-end stock snapshot for <b>{preview.fy.label}</b> ({preview.stockItems.length} batches, total non-expired cost value{" "}
                    <b>{inr(preview.preCheck.totalStockValue)}</b>) and prevents any further backdated sales, purchases, or manual stock edits in {preview.fy.label}.
                  </p>
                  {edits.size > 0 && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
                      You have {edits.size} unsaved stock edit(s) in Step 2. Save them before freezing.
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!isFrozen && !isClosed && (
                    <button type="button" disabled={busy || edits.size > 0} className="btn-primary" onClick={handleFreezeStock}>
                      <Lock className="size-4" /> {busy ? "Freezing…" : "Freeze Closing Stock 🔒"}
                    </button>
                  )}
                  <button type="button" className="btn-ghost" onClick={() => setStep(4)}>
                    Review Year-End Balances <ArrowRight className="size-4" />
                  </button>
                </div>
              </div>
            </Card>
          )}

          {/* Step 4: Year-End Balances */}
          {step === 4 && (
            <Card className="flex h-[calc(100vh-195px)] min-h-[420px] flex-col overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button type="button" onClick={() => setBalTab("doctors")} className={clsx("inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold", balTab === "doctors" ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600")}>
                    <Stethoscope className="size-3.5" /> Doctors ({preview.doctorBalances.length})
                  </button>
                  <button type="button" onClick={() => setBalTab("parties")} className={clsx("inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold", balTab === "parties" ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600")}>
                    <Store className="size-3.5" /> Parties ({preview.partyBalances.length})
                  </button>
                  <button type="button" onClick={() => setBalTab("accounts")} className={clsx("inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold", balTab === "accounts" ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600")}>
                    <Landmark className="size-3.5" /> Suppliers &amp; Cash/Bank
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  {balTab !== "accounts" && (
                    <input className="input w-48 py-1.5 text-xs" placeholder="Search…" value={balQ} onChange={(e) => setBalQ(e.target.value)} />
                  )}
                  <button
                    type="button"
                    className="btn-ghost py-1.5 text-xs"
                    onClick={() => {
                      if (balTab === "doctors") {
                        downloadCsv(
                          `doctor_yearend_balances_${preview.fy.code}`,
                          filteredDoctors,
                          [
                            { key: "doctorName", label: "Doctor" },
                            { key: "areaName", label: "Area" },
                            { key: "totalEarned", label: "Earned" },
                            { key: "totalPaid", label: "Paid" },
                            { key: "closingPayable", label: "Payable B/F" },
                            { key: "closingAdvanceBalance", label: "Credit / Adv B/F" },
                            { key: "netCf", label: "Net C/F (+/-)" },
                          ],
                        );
                      } else if (balTab === "parties") {
                        downloadCsv(
                          `party_yearend_outstanding_${preview.fy.code}`,
                          filteredParties.map((p) => ({ ...p, openBillCount: p.openBills.length })),
                          [
                            { key: "entityName", label: "Party" },
                            { key: "areaName", label: "Area" },
                            { key: "mrName", label: "Salesman" },
                            { key: "openBillCount", label: "Open Bills" },
                            { key: "closingBalance", label: "Closing Outstanding" },
                          ],
                        );
                      }
                    }}
                  >
                    <Download className="size-3.5" /> Export
                  </button>
                  <button type="button" className="btn-primary py-1.5 text-xs" onClick={() => setStep(5)}>
                    Next: Close &amp; Open New FY <ArrowRight className="size-3.5" />
                  </button>
                </div>
              </div>

              {balTab === "doctors" && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-slate-50/70 px-3 py-2 text-xs">
                    <div className="flex flex-wrap items-center gap-3">
                      <span>Earned: <b className="text-ink tabular-nums">{inr(drTotals.earned)}</b></span>
                      <span>Paid: <b className="text-emerald-700 tabular-nums">{inr(drTotals.paid)}</b></span>
                      <span>
                        Net C/F:{" "}
                        <b className={clsx("tabular-nums", drTotals.netCf > 0.01 ? "text-rose-600" : drTotals.netCf < -0.01 ? "text-violet-700" : "text-emerald-700")}>
                          {inr(drTotals.netCf)}
                        </b>
                      </span>
                    </div>
                    {!isClosed && (
                      <label className={clsx("flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold transition", drBalancesVerified ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-amber-300 bg-amber-50 text-amber-800")}>
                        <input
                          type="checkbox"
                          checked={drBalancesVerified}
                          onChange={(e) => setDrBalancesVerified(e.target.checked)}
                          className="size-3.5 accent-emerald-600"
                        />
                        {drBalancesVerified ? "Doctor Balances Checked ✓" : "Mark Doctor Balances Checked"}
                      </label>
                    )}
                  </div>
                  <div className="min-h-0 flex-1 overflow-auto">
                    <table className="w-full border-separate border-spacing-0 text-xs">
                      <thead className="sticky top-0 bg-slate-50 text-left font-bold text-muted">
                        <tr>
                          <SortTh label="Doctor" col="doctorName" sort={drSort} onSort={(k) => setDrSort((s) => toggleSort(s, k))} />
                          <SortTh label="Earned" col="totalEarned" sort={drSort} onSort={(k) => setDrSort((s) => toggleSort(s, k, true))} align="right" />
                          <SortTh label="Paid" col="totalPaid" sort={drSort} onSort={(k) => setDrSort((s) => toggleSort(s, k, true))} align="right" />
                          <SortTh label="Payable (+)" col="closingPayable" sort={drSort} onSort={(k) => setDrSort((s) => toggleSort(s, k, true))} align="right" />
                          <SortTh label="Credit B/F (−)" col="closingAdvanceBalance" sort={drSort} onSort={(k) => setDrSort((s) => toggleSort(s, k, true))} align="right" />
                          <SortTh label="Net C/F (+ / −)" col="netCf" sort={drSort} onSort={(k) => setDrSort((s) => toggleSort(s, k, true))} align="right" />
                        </tr>
                      </thead>
                      <tbody>
                        {filteredDoctors.map((d) => (
                          <tr key={d.doctorId} className="hover:bg-slate-50/70">
                            <td className="border-b border-slate-100 px-3 py-2">
                              <div className="font-bold text-ink">{d.doctorName}</div>
                              <div className="text-[11px] text-muted">{d.areaName || "—"}</div>
                            </td>
                            <td className="border-b border-slate-100 px-3 py-2 text-right tabular-nums">{inr(d.totalEarned)}</td>
                            <td className="border-b border-slate-100 px-3 py-2 text-right font-semibold text-emerald-700 tabular-nums">{inr(d.totalPaid)}</td>
                            <td className="border-b border-slate-100 px-3 py-2 text-right font-bold text-rose-600 tabular-nums">{d.closingPayable > 0.01 ? inr(d.closingPayable) : "—"}</td>
                            <td className="border-b border-slate-100 px-3 py-2 text-right font-bold text-violet-700 tabular-nums">{d.closingAdvanceBalance > 0.01 ? inr(d.closingAdvanceBalance) : "—"}</td>
                            <td className="border-b border-slate-100 px-3 py-2 text-right font-extrabold tabular-nums">
                              {d.netCf > 0.01 ? (
                                <span className="text-rose-600">{inr(d.netCf)}</span>
                              ) : d.netCf < -0.01 ? (
                                <span className="text-violet-700">{inr(d.netCf)}</span>
                              ) : (
                                <Badge color="green">Settled</Badge>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {!filteredDoctors.length && <Empty title="No doctor balances" />}
                  </div>
                </>
              )}

              {balTab === "parties" && (
                <div className="min-h-0 flex-1 overflow-auto">
                  <table className="w-full border-separate border-spacing-0 text-xs">
                    <thead className="sticky top-0 bg-slate-50 text-left font-bold text-muted">
                      <tr>
                        <SortTh label="Party" col="entityName" sort={partySort} onSort={(k) => setPartySort((s) => toggleSort(s, k))} />
                        <SortTh label="Area" col="areaName" sort={partySort} onSort={(k) => setPartySort((s) => toggleSort(s, k))} />
                        <SortTh label="Salesman" col="mrName" sort={partySort} onSort={(k) => setPartySort((s) => toggleSort(s, k))} />
                        <SortTh label="Open Bills" col="openBills" sort={partySort} onSort={(k) => setPartySort((s) => toggleSort(s, k, true))} align="right" />
                        <SortTh label="31/03 Closing Due" col="closingBalance" sort={partySort} onSort={(k) => setPartySort((s) => toggleSort(s, k, true))} align="right" />
                      </tr>
                    </thead>
                    <tbody>
                      {filteredParties.map((p) => (
                        <tr key={p.entityId} className="hover:bg-slate-50/70">
                          <td className="border-b border-slate-100 px-3 py-2 font-bold text-ink">{p.entityName}</td>
                          <td className="border-b border-slate-100 px-3 py-2 text-muted">{p.areaName || "—"}</td>
                          <td className="border-b border-slate-100 px-3 py-2">{p.mrName || "—"}</td>
                          <td className="border-b border-slate-100 px-3 py-2 text-right tabular-nums">{p.openBills.length}</td>
                          <td className="border-b border-slate-100 px-3 py-2 text-right font-extrabold text-rose-600 tabular-nums">{inr(p.closingBalance)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!filteredParties.length && <Empty title="No party outstanding" />}
                </div>
              )}

              {balTab === "accounts" && (
                <div className="grid min-h-0 flex-1 gap-4 overflow-auto p-4 lg:grid-cols-2">
                  <div>
                    <div className="mb-2 text-xs font-extrabold uppercase text-muted">Cash &amp; Bank Closing Balances</div>
                    <div className="space-y-2">
                      {preview.accountBalances.map((a) => (
                        <div key={a.entityId} className="flex items-center justify-between rounded-xl border border-line px-3 py-2 text-xs">
                          <div>
                            <div className="font-bold text-ink">{a.entityName}</div>
                            <div className="text-[11px] uppercase text-muted">{a.book}</div>
                          </div>
                          <span className="font-extrabold text-ink tabular-nums">{inr(a.closingBalance)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="flex min-h-0 flex-col">
                    <div className="mb-2 text-xs font-extrabold uppercase text-muted">Supplier Payables ({preview.supplierBalances.length})</div>
                    <div className="min-h-0 flex-1 space-y-2 overflow-auto">
                      {preview.supplierBalances.map((s) => (
                        <div key={s.entityId} className="flex items-center justify-between rounded-xl border border-line px-3 py-2 text-xs">
                          <div>
                            <div className="font-bold text-ink">{s.entityName}</div>
                            <div className="text-[11px] text-muted">{s.areaName || "—"}</div>
                          </div>
                          <span className="font-extrabold text-amber-700 tabular-nums">{inr(s.closingBalance)}</span>
                        </div>
                      ))}
                      {!preview.supplierBalances.length && <Empty title="No supplier payables" />}
                    </div>
                  </div>
                </div>
              )}
            </Card>
          )}

          {/* Step 5: Close & Rollover */}
          {step === 5 && (
            <Card className="p-5">
              <div className="mb-3 flex items-center gap-2 text-base font-extrabold text-ink">
                <Building2 className="size-5 text-emerald-600" />
                {isClosed ? `${preview.fy.label} Closed & Rolled Over to ${preview.fy.nextFyCode}` : `Close ${preview.fy.label} & Open ${preview.fy.nextFyCode}`}
              </div>
              <div className="mb-4 grid gap-2 text-xs sm:grid-cols-2">
                <div className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2.5">
                  <CheckCircle2 className={clsx("size-4 shrink-0", isFrozen ? "text-emerald-600" : "text-amber-500")} />
                  <span>{isFrozen ? "Closing stock is frozen 🔒" : "Freeze stock first in Step 3 before closing"}</span>
                </div>
                <div className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2.5">
                  <FileCheck2 className="size-4 shrink-0 text-emerald-600" />
                  <span>Copy {preview.preCheck.nonExpiredBatchCount} non-expired batches (incl. 0 &amp; negative) as New FY Opening Stock</span>
                </div>
                <div className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2.5">
                  <Stethoscope className={clsx("size-4 shrink-0", drBalancesVerified ? "text-emerald-600" : "text-amber-500")} />
                  <span>
                    {drBalancesVerified
                      ? `Doctor carry-forward checked (${preview.doctorBalances.length} doctors · Net C/F ${inr(drTotals.netCf)})`
                      : `Check & confirm Doctor Balances in Step 4 (Net C/F ${inr(drTotals.netCf)}) before closing`}
                  </span>
                </div>
                <div className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2.5">
                  <Store className="size-4 shrink-0 text-emerald-600" />
                  <span>Carry forward {preview.partyBalances.length} Party balances ({inr(totalPartyDue)}) &amp; {preview.preCheck.pendingOrdersCount} Pending Orders</span>
                </div>
              </div>
              {!isClosed && (
                <div className="flex justify-end">
                  <button type="button" disabled={busy || !isFrozen || !drBalancesVerified} className="btn-primary" onClick={handleCloseAndRollover}>
                    <CalendarCheck2 className="size-4" />
                    {busy ? "Closing & Rolling Over…" : `Close ${preview.fy.label} & Open ${preview.fy.nextFyCode}`}
                  </button>
                </div>
              )}
            </Card>
          )}
        </>
      )}

      {/* SuperAdmin Emergency Re-open Modal */}
      <Modal open={unlockOpen} onClose={() => setUnlockOpen(false)} title={`Unlock / Re-open ${preview?.fy.label ?? ""}`} subtitle="SuperAdmin action — logged to audit trail">
        <form onSubmit={handleReopenFy} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-bold text-muted">Reason for unlocking *</label>
            <input required className="input" placeholder="e.g. Correct physical batch stock count…" value={unlockReason} onChange={(e) => setUnlockReason(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={() => setUnlockOpen(false)}>Cancel</button>
            <button type="submit" disabled={busy} className="btn-primary">{busy ? "Unlocking…" : "Unlock FY"}</button>
          </div>
        </form>
      </Modal>

      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}
