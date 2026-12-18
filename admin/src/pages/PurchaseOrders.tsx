import clsx from "clsx";
import { collection, doc, getDoc, getDocs, limit, orderBy, query, Timestamp, where } from "firebase/firestore";
import { Check, CheckCircle2, ClipboardList, Download, Pencil, Plus, Printer, ShoppingBag, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { DataTable, type Column } from "../components/DataTable";
import { DateInput } from "../components/DateInput";
import { SearchSelect } from "../components/Forms";
import { Badge, Card, ErrorBox, Modal, PageHeader, StatCard, Toast } from "../components/ui";
import { api, db } from "../firebase";
import { notifyChanged, useCollection, type Doc } from "../lib/data";
import { downloadCsv, fmtDate, fmtExpiry, inr, toDate } from "../lib/format";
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
  poFormat?: "simple" | "detailed";
  gstNo?: string;
  dlNo?: string;
  phone?: string;
  email?: string;
  address?: string;
  active?: boolean;
}
const resolvePoFormat = (name: string, explicit?: unknown): "simple" | "detailed" =>
  explicit === "simple" || explicit === "detailed" ? explicit : (/effi/i.test(name) ? "simple" : "detailed");

export function PurchaseOrders() {
  const navigate = useNavigate();
  const poQ = useCollection("purchaseOrders");
  const purchasesQ = useCollection("purchases", [orderBy("billDate", "desc"), limit(250)], "purchases|poCheck");
  const productsQ = useCollection("products");
  const batchesQ = useCollection("batches");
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

  const convertedPoNos = useMemo(() => {
    const s = new Set<string>();
    for (const b of purchasesQ.data ?? []) {
      if (b.isReturn) continue;
      const m = /^PO\s*·\s*(.+)$/i.exec(String(b.source ?? "").trim());
      if (m?.[1]) s.add(m[1].trim());
    }
    return s;
  }, [purchasesQ.data]);

  const rows = useMemo(
    () =>
      [...(poQ.data ?? [])]
        .filter((p) => !p.convertedPurchaseId && !convertedPoNos.has(String(p.poNo ?? "").trim()))
        .sort(
          (a, b) => (toDate(b.updatedAt ?? b.createdAt)?.getTime() ?? 0) - (toDate(a.updatedAt ?? a.createdAt)?.getTime() ?? 0),
        ),
    [poQ.data, convertedPoNos],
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
        subtitle="Select Purchase Company, review A→B date stock & sales, auto-saves Draft or Confirm for PDF/Excel & Bill conversion"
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

      {/* Full Editable Modal (Create / Edit Draft or Edit Confirmed PO) */}
      <Modal
        open={editing !== undefined}
        fullScreen
        onClose={() => setEditing(undefined)}
        title={editing ? `Edit Purchase Order · ${editing.poNo}` : "New Purchase Order"}
        subtitle="Choose Purchase Company and A→B date range to view rate, expiry, stock & sales"
      >
        {editing !== undefined && (
          <PurchaseOrderEditor
            key={editing?.id ?? "new-po"}
            initial={editing}
            companies={(companies ?? []).filter((c) => c.active !== false || c.id === editing?.companyId)}
            products={productsQ.data ?? []}
            batches={batchesQ.data ?? []}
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

      {/* Confirmed PO Format Modal (Simple: Product + Qty | Detailed: Product + Combination + Pack + MRP + Rate + Qty) */}
      <Modal
        open={!!viewing}
        onClose={() => setViewing(null)}
        width={viewing && resolvePoFormat(String(viewing.companyName ?? ""), viewing.poFormat ?? coMap.get(String(viewing.companyId ?? ""))?.poFormat) === "detailed" ? 900 : 680}
        title={viewing ? `${viewing.poNo} · ${viewing.companyName}` : ""}
        subtitle={viewing ? `Confirmed Purchase Order${viewing.supplierName ? ` · Supplier: ${viewing.supplierName}` : ""} · Date: ${fmtDate(viewing.confirmedAt ?? viewing.toDate ?? viewing.updatedAt ?? viewing.createdAt)}` : undefined}
      >
        {viewing && (() => {
          const items = ((viewing.items ?? []) as Doc[]).filter((it) => (Number(it.orderQty) || 0) > 0);
          const totalQty = items.reduce((s, it) => s + (Number(it.orderQty) || 0), 0);
          const co = coMap.get(String(viewing.companyId ?? "")) ?? null;
          const isDetailed = resolvePoFormat(String(viewing.companyName ?? ""), viewing.poFormat ?? co?.poFormat) === "detailed";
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
                    isDetailed
                      ? downloadCsv(
                          `${viewing.poNo || "PO"}_${String(viewing.companyName || "order").replace(/\s+/g, "_")}`,
                          items.map((it) => ({
                            productName: it.productName,
                            combination: it.composition || "",
                            pack: it.packing || "",
                            mrp: Number(it.mrp) || 0,
                            rate: Number(it.purchaseRate) || 0,
                            quantity: Number(it.orderQty) || 0,
                          })),
                          [
                            { key: "productName", label: "Product Name" },
                            { key: "combination", label: "Combination" },
                            { key: "pack", label: "Pack" },
                            { key: "mrp", label: "MRP" },
                            { key: "rate", label: "Rate" },
                            { key: "quantity", label: "Quantity" },
                          ],
                        )
                      : downloadCsv(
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
                      <th className="px-3 py-2.5">Product Name</th>
                      {isDetailed && (
                        <>
                          <th className="px-3 py-2.5">Combination</th>
                          <th className="px-3 py-2.5">Pack</th>
                          <th className="px-3 py-2.5 text-right">MRP</th>
                          <th className="px-3 py-2.5 text-right">Rate</th>
                        </>
                      )}
                      <th className="px-3 py-2.5 text-right">Quantity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {items.map((it, idx) => (
                      <tr key={idx}>
                        <td className="px-3 py-2 font-semibold text-ink">{it.productName}</td>
                        {isDetailed && (
                          <>
                            <td className="px-3 py-2 text-xs text-muted">{it.composition || "—"}</td>
                            <td className="px-3 py-2 text-xs">{it.packing || "—"}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{it.mrp ? inr(it.mrp) : "—"}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{it.purchaseRate ? inr(it.purchaseRate) : "—"}</td>
                          </>
                        )}
                        <td className="px-3 py-2 text-right font-extrabold text-brand-700 tabular-nums">{Number(it.orderQty) || 0}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-line bg-slate-50 font-extrabold">
                      <td colSpan={isDetailed ? 5 : 1} className="px-3 py-2.5">Total ({items.length} products)</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{totalQty}</td>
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
  batches,
  suppliers,
  onCancel,
  onSaved,
}: {
  initial: Doc | null;
  companies: PurchaseCompany[];
  products: Doc[];
  batches: Doc[];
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
  const [pickerId, setPickerId] = useState("");
  const [addedIds, setAddedIds] = useState<string[]>(() =>
    ((initial?.items ?? []) as Doc[]).map((it) => String(it.productId ?? "")).filter(Boolean),
  );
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
  const [busy, setBusy] = useState<"confirmed" | null>(null);
  const [autoSaveState, setAutoSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [draftPoNo, setDraftPoNo] = useState<string>(String(initial?.poNo ?? ""));
  const [err, setErr] = useState<string | null>(null);
  const isConfirmedPo = initial?.status === "confirmed";
  const draftIdRef = useRef<string>(initial?.id ? String(initial.id) : "");
  const inflightDraftRef = useRef<Promise<void> | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const confirmedDoneRef = useRef(false);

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

  const prodOpts = useMemo(
    () =>
      activeProds
        .filter((p) => !mfgFilter || String(p.company ?? "").trim() === mfgFilter)
        .map((p) => ({
          id: p.id,
          label: String(p.name ?? ""),
          sub: [p.packing, p.company, `Stk ${Math.floor(Number(p.stock) || 0)}`].filter(Boolean).join(" · "),
        })),
    [activeProds, mfgFilter],
  );
  const addProductToPo = (pid: string) => {
    if (!pid) return;
    setAddedIds((cur) => [pid, ...cur.filter((x) => x !== pid)]);
    setQtyMap((prev) => (prev[pid] > 0 ? prev : { ...prev, [pid]: 1 }));
    setPickerId("");
  };
  const addedSet = useMemo(() => new Set(addedIds), [addedIds]);
  const visibleProds = useMemo(() => {
    const orderIdx = new Map(addedIds.map((id, idx) => [id, idx]));
    const byTopAdded = (list: Doc[]) =>
      [...list].sort((a, b) => {
        const ai = orderIdx.get(a.id);
        const bi = orderIdx.get(b.id);
        if (ai !== undefined && bi !== undefined) return ai - bi;
        if (ai !== undefined) return -1;
        if (bi !== undefined) return 1;
        return 0;
      });
    if (onlyOrdered) {
      return byTopAdded(activeProds.filter((p) => (qtyMap[p.id] ?? 0) > 0 && (!mfgFilter || String(p.company ?? "").trim() === mfgFilter)));
    }
    if (mfgFilter) {
      return byTopAdded(activeProds.filter((p) => String(p.company ?? "").trim() === mfgFilter));
    }
    return byTopAdded(activeProds.filter((p) => addedSet.has(p.id) || (qtyMap[p.id] ?? 0) > 0));
  }, [activeProds, mfgFilter, onlyOrdered, qtyMap, addedIds, addedSet]);

  const latestBatchByProd = useMemo(() => {
    const map = new Map<string, { expiry: string; purchaseRate: number }>();
    const byProd = new Map<string, Doc[]>();
    for (const b of batches) {
      const pid = String(b.productId ?? "");
      if (!pid) continue;
      const arr = byProd.get(pid) ?? [];
      arr.push(b);
      byProd.set(pid, arr);
    }
    const dtMs = (b: Doc) => toDate(b.lastPurchaseDate ?? b.createdAt ?? b.updatedAt)?.getTime() ?? 0;
    const expTime = (b: Doc) => {
      const lbl = fmtExpiry(b.expiryLabel, b.expiry);
      const m = /^(\d{2})\/(\d{2})$/.exec(lbl);
      if (m) return new Date(2000 + Number(m[2]), Number(m[1]), 0).getTime();
      return toDate(b.expiry)?.getTime() ?? 0;
    };
    for (const [pid, list] of byProd.entries()) {
      // Prefer available batches (stock > 0); among available batches, pick the newest/latest batch.
      list.sort((a, b) => {
        const aAvail = Number(a.stock) > 0 ? 0 : 1;
        const bAvail = Number(b.stock) > 0 ? 0 : 1;
        if (aAvail !== bAvail) return aAvail - bAvail;
        return dtMs(b) - dtMs(a) || expTime(b) - expTime(a);
      });
      const pick = list[0];
      if (pick) {
        map.set(pid, {
          expiry: fmtExpiry(pick.expiryLabel, pick.expiry),
          purchaseRate: Number(pick.purchaseRate) || 0,
        });
      }
    }
    return map;
  }, [batches]);

  const orderedEntries = useMemo(
    () =>
      activeProds
        .filter((p) => (qtyMap[p.id] ?? 0) > 0)
        .map((p) => {
          const sale = salesByProd.get(p.id) ?? { qty: 0, free: 0 };
          const lb = latestBatchByProd.get(p.id);
          return {
            productId: p.id,
            productName: String(p.name ?? ""),
            composition: String(p.drugName ?? ""),
            packing: String(p.packing ?? ""),
            manufacturer: String(p.company ?? ""),
            mrp: Number(p.mrp) || 0,
            purchaseRate: lb?.purchaseRate || Number(p.purchaseRate) || 0,
            expiry: lb?.expiry && lb.expiry !== "—" ? lb.expiry : fmtExpiry(p.expiry),
            recentStock: Math.floor(Number(p.stock) || 0),
            soldQty: sale.qty,
            soldFree: sale.free,
            orderQty: Math.floor(qtyMap[p.id] || 0),
          };
        }),
    [activeProds, qtyMap, salesByProd, latestBatchByProd],
  );
  const totalOrderQty = orderedEntries.reduce((s, x) => s + x.orderQty, 0);

  const currentSig = useMemo(
    () =>
      JSON.stringify({
        companyId,
        supplierId,
        fromDate,
        toDateStr,
        remarks: remarks.trim(),
        items: orderedEntries.map((x) => [x.productId, x.orderQty]),
      }),
    [companyId, supplierId, fromDate, toDateStr, remarks, orderedEntries],
  );
  const lastSavedSigRef = useRef<string>(initial?.id ? currentSig : "");

  const saveDraftNow = useCallback(async () => {
    if (isConfirmedPo || confirmedDoneRef.current) return;
    const co = companies.find((c) => c.id === companyId);
    if (!co || !orderedEntries.length) return;
    if (lastSavedSigRef.current === currentSig) return;
    if (inflightDraftRef.current) {
      await inflightDraftRef.current;
      if (lastSavedSigRef.current === currentSig || confirmedDoneRef.current) return;
    }
    const sup = suppliers.find((s) => s.id === supplierId);
    const poFormat = resolvePoFormat(co.name, co.poFormat);
    const sigAtStart = currentSig;
    const run = (async () => {
      setAutoSaveState("saving");
      try {
        const fromMs = new Date(fromDate + "T00:00:00+05:30").getTime();
        const toMs = new Date(toDateStr + "T23:59:59+05:30").getTime();
        const res = await api<{ poId: string; poNo: string; status: string }>("savePurchaseOrder", {
          poId: draftIdRef.current || null,
          companyId: co.id,
          companyName: co.name,
          poFormat,
          supplierId: sup?.id ?? "",
          supplierName: sup?.name ?? "",
          fromDate: fromMs,
          toDate: toMs,
          status: "draft",
          remarks: remarks.trim(),
          items: orderedEntries,
        });
        draftIdRef.current = res.poId;
        setDraftPoNo(res.poNo);
        lastSavedSigRef.current = sigAtStart;
        setAutoSaveState("saved");
        notifyChanged("purchaseOrders");
      } catch {
        setAutoSaveState("idle");
      }
    })();
    inflightDraftRef.current = run;
    try {
      await run;
    } finally {
      inflightDraftRef.current = null;
    }
  }, [isConfirmedPo, companies, companyId, orderedEntries, currentSig, suppliers, supplierId, fromDate, toDateStr, remarks]);

  const flushLatestDraftRef = useRef(saveDraftNow);
  flushLatestDraftRef.current = saveDraftNow;

  useEffect(() => {
    if (isConfirmedPo || confirmedDoneRef.current) return;
    if (!companyId || !orderedEntries.length || lastSavedSigRef.current === currentSig) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      saveDraftNow();
    }, 1000);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [isConfirmedPo, companyId, orderedEntries.length, currentSig, saveDraftNow]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (!confirmedDoneRef.current) void flushLatestDraftRef.current();
    };
  }, []);

  const handleClose = async () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    await saveDraftNow();
    onCancel();
  };

  const confirmPo = async () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (inflightDraftRef.current) await inflightDraftRef.current;
    const co = companies.find((c) => c.id === companyId);
    if (!co) return setErr("Select a purchase company (configure companies under Invoice & PO Settings).");
    if (!orderedEntries.length) return setErr("Enter order quantity for at least one product.");
    const sup = suppliers.find((s) => s.id === supplierId);
    const poFormat = resolvePoFormat(co.name, co.poFormat);
    setBusy("confirmed");
    setErr(null);
    try {
      const fromMs = new Date(fromDate + "T00:00:00+05:30").getTime();
      const toMs = new Date(toDateStr + "T23:59:59+05:30").getTime();
      const res = await api<{ poId: string; poNo: string; status: string }>("savePurchaseOrder", {
        poId: draftIdRef.current || null,
        companyId: co.id,
        companyName: co.name,
        poFormat,
        supplierId: sup?.id ?? "",
        supplierName: sup?.name ?? "",
        fromDate: fromMs,
        toDate: toMs,
        status: "confirmed",
        remarks: remarks.trim(),
        items: orderedEntries,
      });
      confirmedDoneRef.current = true;
      notifyChanged("purchaseOrders");
      const savedDoc: Doc = {
        id: res.poId,
        poNo: res.poNo,
        companyId: co.id,
        companyName: co.name,
        poFormat,
        supplierId: sup?.id ?? "",
        supplierName: sup?.name ?? "",
        fromDate: new Date(fromMs),
        toDate: new Date(toMs),
        status: "confirmed",
        items: orderedEntries,
        itemCount: orderedEntries.length,
        totalQty: totalOrderQty,
        remarks: remarks.trim(),
      };
      onSaved(savedDoc, `${res.poNo} confirmed (${orderedEntries.length} products) ✓`);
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
        <div className="min-w-60 flex-1">
          <SearchSelect options={prodOpts} value={pickerId} onChange={addProductToPo} placeholder="Search & add product to PO…" clearable={false} />
        </div>
        <select value={mfgFilter} onChange={(e) => setMfgFilter(e.target.value)} className="input h-10 w-56 bg-white py-1.5 text-xs font-semibold">
          <option value="">Select Manufacturer…</option>
          {mfgs.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-2 text-xs font-bold">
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
              <th className="px-2.5 py-2.5 text-right">Rate</th>
              <th className="px-2.5 py-2.5 text-center">Expiry</th>
              <th className="w-20 px-1.5 py-2.5 text-right">Recent Stock</th>
              <th className="w-20 px-1.5 py-2.5 text-right">Sale</th>
              <th className="w-24 px-2 py-2.5 text-right">Order</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {visibleProds.map((p) => {
              const sale = salesByProd.get(p.id) ?? { qty: 0, free: 0 };
              const saleTotalWithFree = sale.qty + sale.free;
              const stock = Math.floor(Number(p.stock) || 0);
              const qVal = qtyMap[p.id] ?? 0;
              const lb = latestBatchByProd.get(p.id);
              const purRate = lb?.purchaseRate || Number(p.purchaseRate) || 0;
              const expLbl = lb?.expiry && lb.expiry !== "—" ? lb.expiry : fmtExpiry(p.expiry);
              return (
                <tr
                  key={p.id}
                  className={clsx(
                    "transition-colors",
                    qVal > 0
                      ? "bg-emerald-100/90 hover:bg-emerald-200/80 focus-within:bg-emerald-200/90"
                      : "bg-white hover:bg-slate-200/80 focus-within:bg-emerald-100/90",
                  )}
                >
                  <td className="px-3 py-2">
                    <div className="font-semibold text-ink">{p.name}</div>
                    {(p.packing || p.company) && <div className="text-[11px] text-muted">{[p.packing, p.company].filter(Boolean).join(" · ")}</div>}
                  </td>
                  <td className="px-2.5 py-2 text-right font-semibold tabular-nums text-ink">
                    {purRate > 0 ? inr(purRate) : <span className="text-muted">—</span>}
                  </td>
                  <td className="px-2.5 py-2 text-center text-xs font-semibold tabular-nums text-muted">
                    {expLbl && expLbl !== "—" ? expLbl : "—"}
                  </td>
                  <td className="px-1.5 py-2 text-right tabular-nums">
                    <span className={clsx("rounded px-1.5 py-0.5 text-xs font-bold", stock > 0 ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700")}>
                      {stock}
                    </span>
                  </td>
                  <td className="px-1.5 py-2 text-right tabular-nums">
                    {saleTotalWithFree > 0 ? (
                      <div className="leading-tight">
                        <span className="font-bold text-ink">{saleTotalWithFree}</span>
                        {sale.free > 0 && <span className="block text-[10px] text-muted">({sale.qty}+{sale.free})</span>}
                      </div>
                    ) : (
                      <span className="text-muted">0</span>
                    )}
                  </td>
                  <td className="px-2 py-2 text-right">
                    <div className="inline-flex items-center gap-1">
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
                        className={clsx(
                          "w-20 rounded-lg border px-2 py-1 text-right text-sm font-bold tabular-nums outline-none focus:border-brand-500",
                          qVal > 0 ? "border-emerald-500 bg-white text-emerald-900" : "border-line bg-white",
                        )}
                      />
                      {(!mfgFilter || addedSet.has(p.id)) && (
                        <button
                          type="button"
                          tabIndex={-1}
                          title="Remove from PO"
                          onClick={() => {
                            setAddedIds((cur) => cur.filter((id) => id !== p.id));
                            setQtyMap((prev) => {
                              const next = { ...prev };
                              delete next[p.id];
                              return next;
                            });
                          }}
                          className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <X className="size-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {visibleProds.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-xs text-muted">
                  Search &amp; add products above, or choose a Manufacturer from the dropdown to load products.
                </td>
              </tr>
            )}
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

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <div className="text-xs font-semibold text-muted">
          {!isConfirmedPo && (
            autoSaveState === "saving"
              ? "Auto-saving draft…"
              : autoSaveState === "saved" || draftPoNo
                ? `Draft ${draftPoNo} auto-saved`
                : orderedEntries.length > 0
                  ? "Draft will auto-save"
                  : "Enter order quantities — auto-saves as Draft"
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-ghost" onClick={handleClose}>{isConfirmedPo ? "Cancel" : "Close"}</button>
          <button type="button" className="btn-primary" disabled={!!busy} onClick={confirmPo}>
            {busy === "confirmed" ? <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <Check className="size-4" />}
            {isConfirmedPo ? "Update Purchase Order" : "Confirm Purchase Order"}
          </button>
        </div>
      </div>
    </div>
  );
}
