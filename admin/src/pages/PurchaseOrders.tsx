import clsx from "clsx";
import { collection, doc, getDoc, getDocs, orderBy, query, Timestamp, where } from "firebase/firestore";
import { Check, CheckCircle2, ClipboardList, Download, FileSpreadsheet, Pencil, Plus, Printer, ShoppingBag, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { DataTable, type Column } from "../components/DataTable";
import { DateInput } from "../components/DateInput";
import { SearchSelect } from "../components/Forms";
import { Badge, Card, ErrorBox, Modal, PageHeader, StatCard, Toast } from "../components/ui";
import { api, db } from "../firebase";
import { notifyChanged, useCollection, type Doc } from "../lib/data";
import { downloadCsv, fmtDate, toDate } from "../lib/format";
import { printPurchaseOrder } from "../lib/invoice";

const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return iso(d);
};
const SOLD = new Set(["billed", "ready", "dispatched", "delivered"]);

interface PurchaseCompany {
  id: string;
  name: string;
  gstNo?: string;
  dlNo?: string;
  phone?: string;
  email?: string;
  address?: string;
  active?: boolean;
}

export function PurchaseOrders() {
  const navigate = useNavigate();
  const poQ = useCollection("purchaseOrders");
  const productsQ = useCollection("products");
  const suppliersQ = useCollection("suppliers");
  const [companies, setCompanies] = useState<PurchaseCompany[] | null>(null);
  const [editing, setEditing] = useState<Doc | null | undefined>(undefined);
  const [viewing, setViewing] = useState<Doc | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    getDoc(doc(db, "settings", "purchaseCompanies")).then((s) => {
      const items = s.data()?.items;
      setCompanies(Array.isArray(items) ? (items as PurchaseCompany[]) : []);
    });
  }, []);

  const rows = useMemo(
    () =>
      [...(poQ.data ?? [])].sort(
        (a, b) => (toDate(b.updatedAt ?? b.createdAt)?.getTime() ?? 0) - (toDate(a.updatedAt ?? a.createdAt)?.getTime() ?? 0),
      ),
    [poQ.data],
  );
  const coMap = useMemo(() => new Map((companies ?? []).map((c) => [c.id, c])), [companies]);

  const removePo = async (po: Doc) => {
    if (!confirm(`Delete Purchase Order ${po.poNo}?`)) return;
    try {
      await api("deletePurchaseOrder", { poId: po.id });
      notifyChanged("purchaseOrders");
      if (viewing?.id === po.id) setViewing(null);
      setToast(`${po.poNo} deleted`);
    } catch (e: unknown) {
      setToast(e instanceof Error ? e.message : String(e));
    }
  };

  const cols: Column<Doc>[] = [
    {
      key: "poNo",
      label: "PO No.",
      render: (p) => (
        <div className="flex items-center gap-1.5">
          <span className="font-bold text-brand-700">{p.poNo}</span>
          <Badge color={p.status === "confirmed" ? "green" : "amber"}>{p.status === "confirmed" ? "Confirmed" : "Draft"}</Badge>
          {p.convertedPurchaseId && <Badge color="blue">Billed {p.convertedBillNo || ""}</Badge>}
        </div>
      ),
    },
    { key: "companyName", label: "Purchase Company", render: (p) => <span className="font-semibold">{p.companyName}</span> },
    { key: "supplierName", label: "Supplier", render: (p) => p.supplierName || <span className="text-muted">—</span> },
    {
      key: "fromDate",
      label: "Period (A → B)",
      value: (p) => toDate(p.toDate ?? p.createdAt)?.getTime() ?? 0,
      render: (p) => (
        <span className="text-xs text-muted">
          {fmtDate(p.fromDate)} → {fmtDate(p.toDate)}
        </span>
      ),
    },
    { key: "itemCount", label: "Products", align: "center", value: (p) => Number(p.itemCount) || 0 },
    { key: "totalQty", label: "Total Qty", align: "right", value: (p) => Number(p.totalQty) || 0, render: (p) => <b>{Number(p.totalQty) || 0}</b> },
    {
      key: "actions",
      label: "",
      render: (p) => (
        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="rounded-lg px-2 py-1 text-xs font-bold text-brand-700 hover:bg-brand-50"
            onClick={() => setEditing(p)}
          >
            Edit
          </button>
          {p.status === "confirmed" && (
            <button
              type="button"
              className="rounded-lg bg-emerald-50 px-2 py-1 text-xs font-bold text-emerald-700 hover:bg-emerald-100"
              onClick={() => navigate(`/purchases?fromPo=${p.id}`)}
            >
              Convert to Bill
            </button>
          )}
          <button
            type="button"
            className="rounded-lg p-1.5 text-muted hover:bg-rose-50 hover:text-rose-600"
            onClick={() => removePo(p)}
            title="Delete PO"
          >
            <Trash2 className="size-4" />
          </button>
        </div>
      ),
    },
  ];

  const draftsCount = rows.filter((r) => r.status !== "confirmed").length;
  const confirmedCount = rows.filter((r) => r.status === "confirmed").length;

  return (
    <>
      <PageHeader
        title="Purchase Orders"
        icon={ClipboardList}
        tone="emerald"
        subtitle="Select Purchase Company, review A→B date stock & sales, save Draft or Confirm for PDF/Excel & Bill conversion"
        actions={
          <div className="flex gap-2">
            <Link to="/settings" className="btn-ghost">Manage Purchase Companies</Link>
            <button className="btn-primary" onClick={() => setEditing(null)}>
              <Plus className="size-4" /> New Purchase Order
            </button>
          </div>
        }
      />

      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-3">
        <StatCard label="Total Purchase Orders" value={rows.length} icon={ClipboardList} tone="emerald" />
        <StatCard label="Draft POs" value={draftsCount} icon={Pencil} tone="amber" delay={0.05} />
        <StatCard label="Confirmed POs" value={confirmedCount} icon={CheckCircle2} tone="sky" delay={0.1} />
      </div>

      {poQ.error && <ErrorBox error={poQ.error} />}
      <DataTable
        rows={poQ.data ? rows : null}
        columns={cols}
        onRowClick={(p) => (p.status === "confirmed" ? setViewing(p) : setEditing(p))}
        exportName="purchase_orders"
        searchPlaceholder="Search PO no, purchase company, supplier…"
      />

      {/* Full 4-column Editable Modal (Create / Edit Draft or Edit Confirmed PO) */}
      <Modal
        open={editing !== undefined}
        fullScreen
        onClose={() => setEditing(undefined)}
        title={editing ? `Edit Purchase Order · ${editing.poNo}` : "New Purchase Order"}
        subtitle="Choose Purchase Company and A→B date range to view recent stock & sales with free qty"
      >
        {editing !== undefined && (
          <PurchaseOrderEditor
            key={editing?.id ?? "new-po"}
            initial={editing}
            companies={(companies ?? []).filter((c) => c.active !== false || c.id === editing?.companyId)}
            products={productsQ.data ?? []}
            suppliers={suppliersQ.data ?? []}
            onCancel={() => setEditing(undefined)}
            onSaved={(savedPo, msg) => {
              setEditing(undefined);
              setToast(msg);
              if (savedPo.status === "confirmed") setViewing(savedPo);
            }}
          />
        )}
      </Modal>

      {/* Confirmed 2-Column PO Format Modal (Product Name | Quantity + Excel & PDF + Convert to Bill) */}
      <Modal
        open={!!viewing}
        onClose={() => setViewing(null)}
        width={680}
        title={viewing ? `${viewing.poNo} · ${viewing.companyName}` : ""}
        subtitle={viewing ? `Confirmed Purchase Order${viewing.supplierName ? ` · Supplier: ${viewing.supplierName}` : ""} · Period ${fmtDate(viewing.fromDate)} – ${fmtDate(viewing.toDate)}` : undefined}
      >
        {viewing && (() => {
          const items = ((viewing.items ?? []) as Doc[]).filter((it) => (Number(it.orderQty) || 0) > 0);
          const totalQty = items.reduce((s, it) => s + (Number(it.orderQty) || 0), 0);
          const co = coMap.get(String(viewing.companyId ?? "")) ?? null;
          return (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => printPurchaseOrder(viewing, co).catch((e) => setToast(String(e?.message ?? e)))}
                >
                  <Printer className="size-4" /> Generate PDF
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() =>
                    downloadCsv(
                      `${viewing.poNo || "PO"}_${String(viewing.companyName || "order").replace(/\s+/g, "_")}`,
                      items.map((it) => ({ productName: it.productName, quantity: Number(it.orderQty) || 0 })),
                      [
                        { key: "productName", label: "Product Name" },
                        { key: "quantity", label: "Quantity" },
                      ],
                    )
                  }
                >
                  <Download className="size-4" /> Export Excel
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => {
                    const po = viewing;
                    setViewing(null);
                    setEditing(po);
                  }}
                >
                  <Pencil className="size-4" /> Edit PO
                </button>
                <button
                  type="button"
                  className="btn ml-auto bg-emerald-600 text-white hover:bg-emerald-700"
                  onClick={() => {
                    const po = viewing;
                    setViewing(null);
                    navigate(`/purchases?fromPo=${po.id}`);
                  }}
                >
                  <ShoppingBag className="size-4" /> Convert to Purchase Bill
                </button>
              </div>

              <div className="max-h-96 overflow-auto rounded-xl border border-line bg-white">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-slate-50">
                    <tr className="border-b border-line text-left text-muted">
                      <th className="px-4 py-2.5">Product Name</th>
                      <th className="px-4 py-2.5 text-right">Quantity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {items.map((it, idx) => (
                      <tr key={idx}>
                        <td className="px-4 py-2 font-semibold text-ink">{it.productName}</td>
                        <td className="px-4 py-2 text-right font-extrabold text-brand-700 tabular-nums">{Number(it.orderQty) || 0}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-line bg-slate-50 font-extrabold">
                      <td className="px-4 py-2.5">Total ({items.length} products)</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{totalQty}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          );
        })()}
      </Modal>

      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

function PurchaseOrderEditor({
  initial,
  companies,
  products,
  suppliers,
  onCancel,
  onSaved,
}: {
  initial: Doc | null;
  companies: PurchaseCompany[];
  products: Doc[];
  suppliers: Doc[];
  onCancel: () => void;
  onSaved: (po: Doc, msg: string) => void;
}) {
  const [companyId, setCompanyId] = useState<string>(String(initial?.companyId ?? companies[0]?.id ?? ""));
  const [supplierId, setSupplierId] = useState<string>(String(initial?.supplierId ?? ""));
  const [fromDate, setFromDate] = useState<string>(() => {
    const dt = toDate(initial?.fromDate);
    return dt ? iso(dt) : daysAgo(30);
  });
  const [toDateStr, setToDateStr] = useState<string>(() => {
    const dt = toDate(initial?.toDate);
    return dt ? iso(dt) : iso(new Date());
  });
  const [remarks, setRemarks] = useState<string>(String(initial?.remarks ?? ""));
  const [search, setSearch] = useState("");
  const [mfgFilter, setMfgFilter] = useState("");
  const [onlyOrdered, setOnlyOrdered] = useState(false);

  const [salesByProd, setSalesByProd] = useState<Map<string, { qty: number; free: number }>>(new Map());
  const [salesLoading, setSalesLoading] = useState(false);
  const [qtyMap, setQtyMap] = useState<Record<string, number>>(() => {
    const m: Record<string, number> = {};
    for (const it of (initial?.items ?? []) as Doc[]) {
      const pid = String(it.productId ?? "");
      const q = Number(it.orderQty) || 0;
      if (pid && q > 0) m[pid] = q;
    }
    return m;
  });
  const [busy, setBusy] = useState<"draft" | "confirmed" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!companyId && companies.length > 0) setCompanyId(companies[0].id);
  }, [companyId, companies]);

  useEffect(() => {
    if (!fromDate || !toDateStr) return;
    let alive = true;
    setSalesLoading(true);
    const start = Timestamp.fromDate(new Date(fromDate + "T00:00:00+05:30"));
    const end = Timestamp.fromDate(new Date(toDateStr + "T23:59:59+05:30"));
    getDocs(query(collection(db, "orders"), where("createdAt", ">=", start), where("createdAt", "<=", end), orderBy("createdAt", "desc")))
      .then((snap) => {
        if (!alive) return;
        const m = new Map<string, { qty: number; free: number }>();
        for (const d of snap.docs) {
          const o = d.data();
          if (!SOLD.has(String(o.status ?? "")) || o.isReturn) continue;
          for (const it of (o.items ?? []) as Doc[]) {
            const pid = String(it.productId ?? "");
            if (!pid) continue;
            const cur = m.get(pid) ?? { qty: 0, free: 0 };
            cur.qty += Math.max(0, Number(it.qty) || 0);
            cur.free += Math.max(0, Number(it.free) || 0);
            m.set(pid, cur);
          }
        }
        setSalesByProd(m);
      })
      .catch(() => {
        if (alive) setSalesByProd(new Map());
      })
      .finally(() => {
        if (alive) setSalesLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [fromDate, toDateStr]);

  const activeProds = useMemo(
    () => products.filter((p) => p.active !== false).sort((a, b) => String(a.name).localeCompare(String(b.name))),
    [products],
  );
  const mfgs = useMemo(
    () => [...new Set(activeProds.map((p) => String(p.company ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [activeProds],
  );
  const supOpts = useMemo(
    () => suppliers.filter((s) => s.active !== false).sort((a, b) => a.name.localeCompare(b.name)).map((s) => ({ id: s.id, label: s.name, sub: s.city })),
    [suppliers],
  );

  const visibleProds = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeProds.filter((p) => {
      if (mfgFilter && String(p.company ?? "").trim() !== mfgFilter) return false;
      if (onlyOrdered && !(qtyMap[p.id] > 0)) return false;
      if (!q) return true;
      return `${p.name} ${p.company ?? ""} ${p.packing ?? ""}`.toLowerCase().includes(q);
    });
  }, [activeProds, mfgFilter, onlyOrdered, qtyMap, search]);

  const orderedEntries = useMemo(
    () =>
      activeProds
        .filter((p) => (qtyMap[p.id] ?? 0) > 0)
        .map((p) => {
          const sale = salesByProd.get(p.id) ?? { qty: 0, free: 0 };
          return {
            productId: p.id,
            productName: String(p.name ?? ""),
            packing: String(p.packing ?? ""),
            manufacturer: String(p.company ?? ""),
            recentStock: Math.floor(Number(p.stock) || 0),
            soldQty: sale.qty,
            soldFree: sale.free,
            orderQty: Math.floor(qtyMap[p.id] || 0),
          };
        }),
    [activeProds, qtyMap, salesByProd],
  );
  const totalOrderQty = orderedEntries.reduce((s, x) => s + x.orderQty, 0);

  const savePo = async (targetStatus: "draft" | "confirmed") => {
    const co = companies.find((c) => c.id === companyId);
    if (!co) return setErr("Select a purchase company (configure companies under Invoice & PO Settings).");
    if (!orderedEntries.length) return setErr("Enter order quantity for at least one product.");
    const sup = suppliers.find((s) => s.id === supplierId);
    setBusy(targetStatus);
    setErr(null);
    try {
      const fromMs = new Date(fromDate + "T00:00:00+05:30").getTime();
      const toMs = new Date(toDateStr + "T23:59:59+05:30").getTime();
      const res = await api<{ poId: string; poNo: string; status: string }>("savePurchaseOrder", {
        poId: initial?.id ?? null,
        companyId: co.id,
        companyName: co.name,
        supplierId: sup?.id ?? "",
        supplierName: sup?.name ?? "",
        fromDate: fromMs,
        toDate: toMs,
        status: targetStatus,
        remarks: remarks.trim(),
        items: orderedEntries,
      });
      notifyChanged("purchaseOrders");
      const savedDoc: Doc = {
        id: res.poId,
        poNo: res.poNo,
        companyId: co.id,
        companyName: co.name,
        supplierId: sup?.id ?? "",
        supplierName: sup?.name ?? "",
        fromDate: new Date(fromMs),
        toDate: new Date(toMs),
        status: targetStatus,
        items: orderedEntries,
        itemCount: orderedEntries.length,
        totalQty: totalOrderQty,
        remarks: remarks.trim(),
      };
      onSaved(savedDoc, `${res.poNo} ${targetStatus === "confirmed" ? "confirmed" : "saved as draft"} (${orderedEntries.length} products) ✓`);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(null);
    }
  };

  return (
    <div className="space-y-3">
      {companies.length === 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-900">
          <span>No Purchase Companies configured yet. Add companies (e.g., Effia, Mediport) in Settings first.</span>
          <Link to="/settings" className="rounded-lg bg-amber-600 px-3 py-1 font-bold text-white hover:bg-amber-700">Open Settings</Link>
        </div>
      )}

      <div className="grid gap-2.5 md:grid-cols-4">
        <label>
          <span className="label">Purchase Company *</span>
          <select className="input font-semibold" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
            <option value="">Select company…</option>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label>
          <span className="label">Supplier (optional)</span>
          <SearchSelect options={supOpts} value={supplierId} onChange={setSupplierId} placeholder="Select supplier…" />
        </label>
        <label>
          <span className="label">From Date (A)</span>
          <DateInput value={fromDate} onChange={(v) => v && setFromDate(v)} required />
        </label>
        <label>
          <span className="label">To Date (B)</span>
          <DateInput value={toDateStr} onChange={(v) => v && setToDateStr(v)} required />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-slate-50/70 p-2.5">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search product name, packing, manufacturer…"
          className="input h-9 min-w-52 flex-1 bg-white py-1.5 text-sm"
        />
        <select value={mfgFilter} onChange={(e) => setMfgFilter(e.target.value)} className="input h-9 w-48 bg-white py-1.5 text-xs font-semibold">
          <option value="">All Manufacturers</option>
          {mfgs.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-bold">
          <input type="checkbox" checked={onlyOrdered} onChange={(e) => setOnlyOrdered(e.target.checked)} className="size-3.5 accent-brand-600" />
          Ordered only ({orderedEntries.length})
        </label>
        {salesLoading && <span className="text-xs font-semibold text-brand-700">Loading A→B sales…</span>}
      </div>

      <div className="max-h-[52vh] overflow-auto rounded-2xl border border-line bg-white">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-slate-50">
            <tr className="border-b border-line text-left text-xs text-muted">
              <th className="px-3 py-2.5">Product Name</th>
              <th className="px-3 py-2.5 text-right">Recent Stock</th>
              <th className="px-3 py-2.5 text-right">Selected Date Sale (with Free Qty)</th>
              <th className="px-3 py-2.5 text-right">Order Quantity</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {visibleProds.map((p) => {
              const sale = salesByProd.get(p.id) ?? { qty: 0, free: 0 };
              const saleTotalWithFree = sale.qty + sale.free;
              const stock = Math.floor(Number(p.stock) || 0);
              const qVal = qtyMap[p.id] ?? 0;
              return (
                <tr key={p.id} className={clsx(qVal > 0 ? "bg-emerald-50/40" : "hover:bg-slate-50/60")}>
                  <td className="px-3 py-2">
                    <div className="font-semibold text-ink">{p.name}</div>
                    {(p.packing || p.company) && <div className="text-[11px] text-muted">{[p.packing, p.company].filter(Boolean).join(" · ")}</div>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    <span className={clsx("rounded px-2 py-0.5 text-xs font-bold", stock > 0 ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700")}>
                      {stock}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {saleTotalWithFree > 0 ? (
                      <div>
                        <span className="font-bold text-ink">{saleTotalWithFree}</span>
                        {sale.free > 0 && <span className="ml-1 text-[11px] text-muted">({sale.qty} + {sale.free} free)</span>}
                      </div>
                    ) : (
                      <span className="text-muted">0</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <input
                      type="number"
                      min={0}
                      value={qVal || ""}
                      placeholder="0"
                      onChange={(e) => {
                        const v = Math.max(0, Math.floor(Number(e.target.value) || 0));
                        setQtyMap((prev) => {
                          const next = { ...prev };
                          if (v > 0) next[p.id] = v;
                          else delete next[p.id];
                          return next;
                        });
                      }}
                      className="w-24 rounded-lg border border-line bg-white px-2.5 py-1 text-right text-sm font-bold tabular-nums outline-none focus:border-brand-500"
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2">
        <label>
          <span className="label">Remarks (optional)</span>
          <input className="input" value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Notes for this PO…" />
        </label>
        <Card className="flex items-center justify-between bg-slate-50 px-4 py-2.5">
          <div className="text-xs text-muted">Selected Products: <b className="text-ink">{orderedEntries.length}</b></div>
          <div className="text-sm font-extrabold text-brand-700">Total Order Qty: {totalOrderQty}</div>
        </Card>
      </div>

      {err && <div className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</div>}

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
        <button type="button" className="btn-ghost border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100" disabled={!!busy} onClick={() => savePo("draft")}>
          {busy === "draft" ? <span className="size-4 animate-spin rounded-full border-2 border-amber-700/40 border-t-amber-700" /> : <FileSpreadsheet className="size-4" />}
          Save as Draft
        </button>
        <button type="button" className="btn-primary" disabled={!!busy} onClick={() => savePo("confirmed")}>
          {busy === "confirmed" ? <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <Check className="size-4" />}
          Confirm Purchase Order
        </button>
      </div>
    </div>
  );
}
