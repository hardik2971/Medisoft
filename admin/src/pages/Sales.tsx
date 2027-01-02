import clsx from "clsx";
import { addDoc, collection, doc, getDoc, getDocs, query, serverTimestamp, updateDoc, where } from "firebase/firestore";
import { motion } from "framer-motion";
import { BellRing, CheckCircle2, ChevronDown, ChevronRight, Eye, FileText, HandCoins, MessageCircle, Pencil, Plus, Printer, Receipt, ReceiptText, RotateCcw, ShoppingCart, Trash2, Truck, Wallet, X, XCircle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { BillPaymentModal, cnAvailOf, computeEffectiveBillDues, fetchAccountBills, fetchAvailableCNs, fetchPartySaleReturns, PendingPaymentApprovals } from "./Accounts";

import { DataTable, DateRange, type Column } from "../components/DataTable";
import { DateInput } from "../components/DateInput";
import { GST_SLABS, SearchSelect, useForms } from "../components/Forms";
import { OrderDetailDrawer } from "../components/OrderDetailDrawer";
import { Avatar, Badge, Card, Drawer, ErrorBox, FLOW_LABEL, Modal, PageHeader, StatCard, Toast } from "../components/ui";
import { api, db } from "../firebase";
import { byId, notifyChanged, useCollection, useRange, type Doc } from "../lib/data";
import { buildOutstandingWhatsAppText, buildPaymentWhatsAppText, fmtDate, fmtDateTime, fmtExpiry, inr, inrShort, num, toDate, whatsappUrl } from "../lib/format";
import { useFy } from "../lib/fy";
import { printInvoice, printInvoices, shareInvoicePdf } from "../lib/invoice";
import { deleteOrderDraft, loadOrderDrafts, type OrderDraft } from "../lib/orderDrafts";

const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const thisMonthKey = () => iso(new Date()).slice(0, 7);
const shiftMonthKey = (m: string, d: number) => {
  const [y, mo] = m.split("-").map(Number);
  const x = new Date(y, mo - 1 + d, 1);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`;
};
const monthBounds = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return { start: `${m}-01`, end: iso(new Date(y, mo, 0)) };
};

// =========================================================== Invoices & orders
export function Invoices() {
  const [from, setFrom] = useState(() => iso(new Date()));
  const [to, setTo] = useState(() => iso(new Date()));
  const [status, setStatus] = useState<string>("all");
  const [mrFilter, setMrFilter] = useState<string>("");
  const [search, setSearch] = useState<string>("");
  const [toast, setToast] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<OrderDraft[]>(() => loadOrderDrafts());
  useEffect(() => {
    const onD = () => setDrafts(loadOrderDrafts());
    window.addEventListener("order-drafts-changed", onD);
    return () => window.removeEventListener("order-drafts-changed", onD);
  }, []);
  const { data, error, refresh } = useRange("orders", "createdAt", from, to);
  const partiesQ = useCollection("parties");
  const usersQ = useCollection("users");
  const printedQ = useCollection("printedBills");
  const pMap = useMemo(() => byId(partiesQ.data), [partiesQ.data]);
  const printedIds = useMemo(() => new Set((printedQ.data ?? []).map((d) => String(d.id))), [printedQ.data]);
  const isPrinted = (o: Doc) => o.source === "NeoSoft invoice" || printedIds.has(o.id);
  const isPendingPrint = (o: Doc) => o.status !== "pending" && o.status !== "cancelled" && !isPrinted(o);
  const salesmen = useMemo(
    () => (usersQ.data ?? []).filter((u) => u.active !== false && (u.role === "mr" || u.role === "manager")).sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? ""))),
    [usersQ.data],
  );
  const [delBusyId, setDelBusyId] = useState<string | null>(null);
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkMrId, setBulkMrId] = useState("");
  const [bulkTransport, setBulkTransport] = useState("");
  const [bulkLrNo, setBulkLrNo] = useState("");
  const [bulkNote, setBulkNote] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [printBusy, setPrintBusy] = useState(false);
  const [billedPrompt, setBilledPrompt] = useState<Doc | null>(null);
  const [openOrder, setOpenOrder] = useState<Doc | null>(null);
  const { open: openForm } = useForms();

  const openRow = (o: Doc) => {
    if (String(o.status ?? "pending") === "pending" && !o.billNo) openForm("order", o);
    else setOpenOrder(o);
  };

  const salesAll = useMemo(() => (data ?? []).filter((o) => !o.isReturn), [data]);
  const salesOnly = useMemo(() => {
    const q = search.trim().toLowerCase();
    return salesAll.filter((o) => {
      const party = pMap.get(o.partyId);
      const mrId = String(party?.mrId || o.mrId || "");
      const mrName = String(party?.mrName || o.mrName || "");
      if (mrFilter && mrId !== mrFilter) return false;
      if (!q) return true;
      const haystack = [
        o.billNo || `#${o.orderNo}`,
        o.partyName,
        o.areaName,
        mrName,
        fmtDate(o.billedAt ?? o.createdAt),
      ].map((x) => String(x ?? "").toLowerCase()).join(" ");
      return haystack.includes(q);
    });
  }, [salesAll, pMap, mrFilter, search]);
  const rows = useMemo(
    () =>
      salesOnly.filter((o) => {
        if (status === "all") return true;
        if (status === "billed") return o.status !== "pending" && o.status !== "cancelled";
        if (status === "pending_print") return isPendingPrint(o);
        return o.status === status;
      }),
    [salesOnly, status, printedIds],
  );
  const taxableOf = (o: Doc) => (o.subTotal != null ? Number(o.subTotal) || 0 : Math.max(0, (Number(o.total) || 0) - (Number(o.gst) || 0)));
  const sum = (f: (o: Doc) => boolean, k: "total" | "taxable" = "total") =>
    salesOnly.filter(f).reduce((s, o) => s + (k === "taxable" ? taxableOf(o) : (Number(o.total) || 0)), 0);

  const shareRowWhatsAppPdf = (o: Doc) => {
    shareInvoicePdf(o, pMap.get(o.partyId), true)
      .then((mode) =>
        setToast(
          mode === "shared"
            ? "Invoice PDF shared ✓"
            : "Invoice PDF downloaded & WhatsApp opened — attach PDF in chat ✓",
        ),
      )
      .catch((e) => setToast(String(e?.message ?? e)));
  };

  const deleteRow = async (o: Doc) => {
    if (!confirm(`Delete bill / order ${o.billNo || `#${o.orderNo}`}? Stock and party balance will be reversed.`)) return;
    setDelBusyId(o.id);
    try {
      await api("deleteOrder", { orderId: o.id });
      notifyChanged("orders", "parties", "products", "batches");
      setToast("Bill deleted & stock restored ✓");
      refresh();
    } catch (e: unknown) {
      setToast(e instanceof Error ? e.message : String(e));
    } finally {
      setDelBusyId(null);
    }
  };

  const changeRowStatus = async (o: Doc, nextStatus: string) => {
    if (!nextStatus || nextStatus === o.status) return;
    if (nextStatus === "cancelled" && !confirm(`Cancel ${o.billNo || `#${o.orderNo}`}? Stock and party outstanding will be reversed.`)) return;
    setStatusBusyId(o.id);
    try {
      const res = await api<{ billNo?: string }>("setOrderStatus", { orderId: o.id, status: nextStatus });
      notifyChanged("orders", "parties", "products", "batches");
      setToast(`${o.billNo || res?.billNo || `#${o.orderNo}`} → ${FLOW_LABEL[nextStatus] ?? nextStatus} ✓`);
      refresh();
      if (nextStatus === "billed") {
        const snap = await getDoc(doc(db, "orders", o.id)).catch(() => null);
        setBilledPrompt(snap?.exists() ? { id: snap.id, ...snap.data() } : { ...o, status: "billed", billNo: res?.billNo || o.billNo });
      }
    } catch (e: unknown) {
      setToast(e instanceof Error ? e.message : String(e));
    } finally {
      setStatusBusyId(null);
    }
  };

  const toggleSelect = (o: Doc) => {
    setSelectedIds((cur) => {
      const next = new Set(cur);
      if (next.has(o.id)) next.delete(o.id);
      else next.add(o.id);
      return next;
    });
  };

  const toggleSelectAll = (visible: Doc[], checked: boolean) => {
    setSelectedIds((cur) => {
      const next = new Set(cur);
      for (const r of visible) {
        if (checked) next.add(r.id);
        else next.delete(r.id);
      }
      return next;
    });
  };

  const runBulkDispatch = async () => {
    const targets = salesOnly.filter((o) => selectedIds.has(o.id) && o.status !== "cancelled");
    if (!targets.length) return;
    if (!bulkMrId && !bulkTransport.trim()) {
      setToast("Select a delivery salesman or enter transport details to bulk dispatch.");
      return;
    }
    const pendingCount = targets.filter((o) => o.status === "pending").length;
    if (pendingCount > 0 && !confirm(`${pendingCount} pending order(s) will be auto-billed using FIFO stock and dispatched. Continue?`)) return;
    const mr = salesmen.find((u) => u.id === bulkMrId);
    setBulkBusy(true);
    let ok = 0;
    const failed: string[] = [];
    for (let i = 0; i < targets.length; i += 5) {
      const chunk = targets.slice(i, i + 5);
      await Promise.all(
        chunk.map(async (o) => {
          try {
            await api("setOrderStatus", {
              orderId: o.id,
              status: "dispatched",
              ...(bulkMrId ? { deliveryMrId: bulkMrId, deliveryMrName: mr?.name ?? "" } : {}),
              ...(bulkTransport.trim() ? { transport: bulkTransport.trim() } : {}),
              ...(bulkLrNo.trim() ? { lrNo: bulkLrNo.trim() } : {}),
              ...(bulkNote.trim() ? { note: bulkNote.trim() } : {}),
            });
            ok += 1;
          } catch (e: unknown) {
            failed.push(`${o.billNo || `#${o.orderNo}`}: ${e instanceof Error ? e.message : String(e)}`);
          }
        }),
      );
    }
    setBulkBusy(false);
    notifyChanged("orders", "parties", "products", "batches");
    setSelectedIds(new Set());
    setBulkTransport("");
    setBulkLrNo("");
    setBulkNote("");
    refresh();
    setToast(
      failed.length
        ? `Dispatched ${ok}/${targets.length}. Failed: ${failed[0]}`
        : `Dispatched ${ok} orders${mr ? ` · assigned to ${mr.name}` : ""} ✓`,
    );
  };

  const runBulkPrint = async () => {
    const targets = rows.filter((o) => selectedIds.has(o.id));
    if (!targets.length) return;
    setPrintBusy(true);
    try {
      await printInvoices(targets);
    } catch (e: unknown) {
      setToast(e instanceof Error ? e.message : String(e));
    } finally {
      setPrintBusy(false);
    }
  };

  const cols: Column<Doc>[] = [
    { key: "billNo", label: "Bill / Order", value: (o) => o.billNo || `#${o.orderNo}`, render: (o) => <span className="font-bold text-brand-700">{o.billNo || `#${o.orderNo}`}</span> },
    { key: "createdAt", label: "Date", value: (o) => toDate(o.billedAt ?? o.createdAt)?.getTime() ?? 0, render: (o) => fmtDate(o.billedAt ?? o.createdAt) },
    {
      key: "partyName",
      label: "Party",
      render: (o) => (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <span>
            <span className="font-semibold">{o.partyName}</span>
            {o.areaName ? <span className="ml-1 text-xs text-muted">({o.areaName})</span> : null}
          </span>
          {o.status === "pending" && pMap.get(o.partyId)?.approval === "pending" && (
            <Badge color="amber">New party</Badge>
          )}
        </span>
      ),
    },
    { key: "mrName", label: "Salesman", value: (o) => String(pMap.get(o.partyId)?.mrName || o.mrName || "") },
    { key: "subTotal", label: "Without GST", align: "right", value: (o) => Math.round(taxableOf(o)), render: (o) => <span className="tabular-nums">{inrShort(Math.round(taxableOf(o)))}</span> },
    { key: "total", label: "With GST", align: "right", value: (o) => Math.round(Number(o.total) || 0), render: (o) => <span className="font-bold tabular-nums">{inrShort(Math.round(Number(o.total) || 0))}</span> },
    {
      key: "actions",
      label: "Actions",
      align: "right",
      value: () => "",
      render: (o) => (
        <div className="flex flex-nowrap items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          {!isPrinted(o) && (
            <button
              type="button"
              onClick={() => printInvoice(o).catch((e) => setToast(String(e?.message ?? e)))}
              className="grid size-7 place-items-center rounded-lg border border-line bg-white text-ink hover:bg-slate-50"
              title="Print PDF"
              aria-label="Print PDF"
            >
              <Printer className="size-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => shareRowWhatsAppPdf(o)}
            className="grid size-7 place-items-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
            title="Share PDF on WhatsApp"
            aria-label="Share PDF on WhatsApp"
          >
            <MessageCircle className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => openRow(o)}
            className="grid size-7 place-items-center rounded-lg border border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100"
            title={String(o.status ?? "pending") === "pending" && !o.billNo ? "Open / Generate bill" : "View order history & status"}
            aria-label="View order history"
          >
            <Eye className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => openForm("order", o)}
            className="grid size-7 place-items-center rounded-lg border border-line bg-white text-ink hover:bg-slate-50"
            title="Edit bill"
            aria-label="Edit bill"
          >
            <Pencil className="size-3.5" />
          </button>
          {o.status !== "cancelled" && o.status !== "delivered" && (
            <button
              type="button"
              disabled={statusBusyId === o.id}
              onClick={() => changeRowStatus(o, "cancelled")}
              className="grid size-7 place-items-center rounded-lg border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 disabled:opacity-50"
              title="Cancel order"
              aria-label="Cancel order"
            >
              <XCircle className="size-3.5" />
            </button>
          )}
          <button
            type="button"
            disabled={delBusyId === o.id}
            onClick={() => deleteRow(o)}
            className="grid size-7 place-items-center rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 disabled:opacity-50"
            title="Delete"
            aria-label="Delete"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader title="Invoices & Orders" icon={Receipt} subtitle="Sales bills and orders placed from the MR app"
        actions={
          <div className="flex flex-wrap gap-2">
            <button className="btn-ghost border border-line bg-white hover:bg-slate-50" onClick={() => openForm("order")}><ShoppingCart className="size-4" /> Place order</button>
            <button className="btn-primary" onClick={() => openForm("order", null, { directBill: true })}><Receipt className="size-4" /> Direct sale bill</button>
          </div>
        } />
      <PendingPaymentApprovals
        filterKind="party"
        filterCnOnly
        onChanged={() => { refresh(); notifyChanged("payments", "orders", "parties"); }}
        onMessage={(m) => { setToast(m); refresh(); }}
      />
      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatCard label="Sales (With GST)" value={sum((o) => o.status !== "pending" && o.status !== "cancelled")} money icon={Receipt} tone="emerald" />
        <StatCard label="Without GST (Taxable)" value={sum((o) => o.status !== "pending" && o.status !== "cancelled", "taxable")} money icon={FileText} tone="sky" delay={0.05} />
        <StatCard label="Bills" value={salesOnly.length} icon={CheckCircle2} tone="violet" delay={0.1} />
        <StatCard
          label="Pending app orders"
          value={salesOnly.filter((o) => o.status === "pending").length}
          hint={status === "pending" ? "Showing pending only (click for all)" : "Click to show pending only"}
          icon={Wallet}
          tone="amber"
          delay={0.15}
          onClick={() => setStatus((cur) => (cur === "pending" ? "all" : "pending"))}
        />
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {(
          [
            ["all", `All (${salesOnly.length})`, Receipt],
            ["pending", `Pending (App order) (${salesOnly.filter((o) => o.status === "pending").length})`, Wallet],
            ["billed", `Billed (${salesOnly.filter((o) => o.status !== "pending" && o.status !== "cancelled").length})`, CheckCircle2],
            ["pending_print", `Pending print (${salesOnly.filter(isPendingPrint).length})`, Printer],
            ["cancelled", `Cancelled (${salesOnly.filter((o) => o.status === "cancelled").length})`, XCircle],
          ] as const
        ).map(([k, label, Icon]) => (
          <button
            key={k}
            type="button"
            onClick={() => setStatus(k)}
            className={clsx(
              "inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-extrabold transition",
              status === k
                ? "border-brand-500 bg-brand-600 text-white shadow-sm"
                : "border-line bg-white text-slate-600 hover:border-brand-300 hover:text-ink",
            )}
          >
            <Icon className="size-4" />
            {label}
          </button>
        ))}
        <div className="ml-auto rounded-xl border border-line bg-white px-3 py-2 text-xs font-semibold text-ink tabular-nums shadow-xs">
          Without GST <b>{inrShort(Math.round(rows.reduce((s, o) => s + taxableOf(o), 0)))}</b> · With GST{" "}
          <b className="text-emerald-700">{inrShort(Math.round(rows.reduce((s, o) => s + (Number(o.total) || 0), 0)))}</b>
        </div>
      </div>
      {error && <ErrorBox error={error} />}
      {selectedIds.size > 0 && (
        <Card className="mb-3 border-emerald-300 bg-emerald-50/80 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-1 text-xs font-extrabold text-white">
              <Truck className="size-3.5" /> {selectedIds.size} selected
            </span>
            <select
              aria-label="Bulk delivery salesman"
              value={bulkMrId}
              onChange={(e) => setBulkMrId(e.target.value)}
              className="input h-9 w-auto min-w-48 bg-white py-1 text-xs font-semibold"
            >
              <option value="">— Select delivery salesman —</option>
              {salesmen.map((u) => (
                <option key={u.id} value={u.id}>{u.name}</option>
              ))}
            </select>
            <input
              value={bulkTransport}
              onChange={(e) => setBulkTransport(e.target.value)}
              placeholder="Transport / courier (optional)"
              className="input h-9 w-44 bg-white py-1 text-xs"
            />
            <input
              value={bulkLrNo}
              onChange={(e) => setBulkLrNo(e.target.value)}
              placeholder="LR no."
              className="input h-9 w-28 bg-white py-1 text-xs"
            />
            <input
              value={bulkNote}
              onChange={(e) => setBulkNote(e.target.value)}
              placeholder="Note"
              className="input h-9 w-36 bg-white py-1 text-xs"
            />
            <button
              type="button"
              disabled={bulkBusy || printBusy}
              onClick={runBulkDispatch}
              className="btn-primary h-9 px-3.5 text-xs"
            >
              {bulkBusy ? <span className="size-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <Truck className="size-3.5" />}
              Dispatch selected ({selectedIds.size})
            </button>
            <button
              type="button"
              disabled={bulkBusy || printBusy}
              onClick={runBulkPrint}
              className="btn h-9 border border-sky-300 bg-white px-3.5 text-xs font-bold text-sky-800 hover:bg-sky-50"
            >
              {printBusy ? <span className="size-3.5 animate-spin rounded-full border-2 border-sky-400 border-t-sky-700" /> : <Printer className="size-3.5" />}
              Print selected ({selectedIds.size})
            </button>
            <button
              type="button"
              disabled={bulkBusy || printBusy}
              onClick={() => setSelectedIds(new Set())}
              className="btn-ghost ml-auto h-9 px-2.5 text-xs"
              title="Clear selection"
            >
              <X className="size-3.5" /> Clear
            </button>
          </div>
        </Card>
      )}
      <DataTable
        rows={data ? rows : null}
        columns={cols}
        search={search}
        onSearchChange={setSearch}
        selectedIds={selectedIds}
        onToggleSelect={toggleSelect}
        onToggleSelectAll={toggleSelectAll}
        isSelectable={(o) => o.status !== "cancelled"}
        onRowDoubleClick={openRow}
        onRowEnter={openRow}
        exportName={`invoices_${from}_${to}`}
        searchPlaceholder="Search bill no, party, salesman…"
        initialSort={{ key: "createdAt", dir: "desc" }}
        footer={(r) => (
          <span className="font-semibold text-ink">
            Showing {r.length} · Without GST {inrShort(Math.round(r.reduce((s, o) => s + taxableOf(o), 0)))} · With GST {inrShort(Math.round(r.reduce((s, o) => s + (Number(o.total) || 0), 0)))}
          </span>
        )}
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
            <select
              aria-label="Filter by salesman"
              value={mrFilter}
              onChange={(e) => setMrFilter(e.target.value)}
              className="input h-9 w-auto min-w-40 py-1 text-xs font-semibold"
            >
              <option value="">All salesmen</option>
              {salesmen.map((u) => (
                <option key={u.id} value={u.id}>{u.name}</option>
              ))}
            </select>
          </div>
        }
      />
      <Toast message={toast} onDone={() => setToast(null)} />
      <OrderDetailDrawer
        order={openOrder}
        partySalesman={openOrder ? String(pMap.get(openOrder.partyId)?.mrName || "") : ""}
        onClose={() => setOpenOrder(null)}
        onMessage={setToast}
        onChanged={() => { setOpenOrder(null); refresh(); }}
        onEdit={() => {
          const cur = openOrder;
          setOpenOrder(null);
          if (cur) openForm("order", cur);
        }}
      />
      <Modal
        open={!!billedPrompt}
        onClose={() => setBilledPrompt(null)}
        width={440}
        title={`Bill generated · ${billedPrompt?.billNo || `#${billedPrompt?.orderNo ?? ""}`}`}
        subtitle={billedPrompt ? `${billedPrompt.partyName} — ${inr(billedPrompt.total)}` : undefined}
      >
        {billedPrompt && (
          <div className="space-y-4">
            <div className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
              <div className="grid size-11 place-items-center rounded-xl bg-emerald-500 text-white">
                <CheckCircle2 className="size-6" />
              </div>
              <div>
                <div className="font-extrabold text-ink">Bill {billedPrompt.billNo || `#${billedPrompt.orderNo}`} ready</div>
                <div className="text-xs text-muted">Print invoice PDF or share directly on WhatsApp.</div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                className="btn-primary"
                onClick={() => printInvoice(billedPrompt).catch((e) => setToast(String(e?.message ?? e)))}
              >
                <Printer className="size-4" /> Print PDF
              </button>
              <button
                type="button"
                className="btn bg-emerald-600 text-white hover:bg-emerald-700"
                onClick={() => shareRowWhatsAppPdf(billedPrompt)}
              >
                <MessageCircle className="size-4" /> Share WhatsApp
              </button>
            </div>
            <button type="button" className="btn-ghost w-full" onClick={() => setBilledPrompt(null)}>
              Done
            </button>
          </div>
        )}
      </Modal>
      {drafts.length > 0 && (
        <Card className="mt-5 border-amber-200 bg-amber-50/50 p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 font-extrabold text-amber-900">
              <FileText className="size-4 text-amber-600" /> Order Drafts ({drafts.length})
              <span className="text-xs font-medium text-muted">— resume incomplete orders</span>
            </div>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {drafts.map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-white p-3 text-sm">
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => openForm("order", null, { draft: d })}>
                  <div className="truncate font-bold text-ink hover:text-brand-700">{d.partyName || "Draft order"}</div>
                  <div className="text-xs text-muted">{d.lines.length} items · {inr(d.estimatedTotal)} · {fmtDateTime(new Date(d.updatedAt))}</div>
                </button>
                <button type="button" className="btn-ghost px-2.5 py-1 text-xs" onClick={() => openForm("order", null, { draft: d })}>Resume</button>
                <button type="button" title="Delete draft" onClick={() => deleteOrderDraft(d.id)} className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="size-3.5" /></button>
              </div>
            ))}
          </div>
        </Card>
      )}
    </>
  );
}

// =========================================================== Sale Returns (separate page)
export function SaleReturns() {
  const [from, setFrom] = useState(iso(new Date()));
  const [to, setTo] = useState(iso(new Date()));
  const [retFilter, setRetFilter] = useState<"all" | "normal" | "expired" | "damaged">("all");
  const [open, setOpen] = useState<Doc | null>(null);
  const [returnOpen, setReturnOpen] = useState(false);
  const [adjustPartyId, setAdjustPartyId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const { data, error, refresh } = useRange("orders", "createdAt", from, to);
  const partiesQ = useCollection("parties");
  const paymentsQ = useCollection("payments");
  const pMap = useMemo(() => byId(partiesQ.data), [partiesQ.data]);
  const pendingCnById = useMemo(() => {
    const m = new Map<string, number>();
    for (const pay of paymentsQ.data ?? []) {
      if (pay.approval !== "pending" || !Array.isArray(pay.cnAllocations)) continue;
      for (const a of pay.cnAllocations as Array<Record<string, unknown>>) {
        const cid = String(a.cnId ?? a.billId ?? "");
        const amt = Number(a.amount) || 0;
        if (cid && amt > 0) m.set(cid, Math.round(((m.get(cid) ?? 0) + amt) * 100) / 100);
      }
    }
    return m;
  }, [paymentsQ.data]);

  const returnRows = useMemo(() => (data ?? []).filter((o) => !!o.isReturn), [data]);
  const rows = useMemo(
    () => returnRows.filter((o) => retFilter === "all" || String(o.returnType || "normal") === retFilter),
    [returnRows, retFilter],
  );
  const absSum = (list: Doc[], key: "total" | "subTotal" | "gst") =>
    list.reduce((s, o) => s + Math.abs(Number(o[key]) || 0), 0);

  const cols: Column<Doc>[] = [
    { key: "billNo", label: "Credit note / Bill", value: (o) => o.billNo || `#${o.orderNo}`, render: (o) => <span className="font-bold text-brand-700">{o.billNo || `#${o.orderNo}`}</span> },
    { key: "createdAt", label: "Date", value: (o) => toDate(o.createdAt)?.getTime() ?? 0, render: (o) => fmtDateTime(o.createdAt) },
    { key: "partyName", label: "Party", render: (o) => <span><span className="font-semibold">{o.partyName}</span>{o.areaName ? <span className="ml-1 text-xs text-muted">({o.areaName})</span> : null}</span> },
    { key: "mrName", label: "Salesman", value: (o) => String(pMap.get(o.partyId)?.mrName || o.mrName || "") },
    { key: "items", label: "Items", align: "center", value: (o) => o.items?.length ?? 0 },
    {
      key: "returnType",
      label: "Return / CN",
      value: (o) => `${o.returnType ?? "normal"} ${o.cnMode ?? ""}`,
      render: (o) => {
        const rem = o.cnMode === "manual" ? Math.max(0, Math.round(((Number(o.cnAmount) || Math.abs(Number(o.total) || 0)) - (Number(o.cnUsedAmount) || 0)) * 100) / 100) : 0;
        const pendAmt = pendingCnById.get(o.id) ?? 0;
        return (
          <div className="flex flex-wrap items-center gap-1">
            <Badge color={o.returnType === "normal" ? "blue" : o.returnType === "expired" ? "amber" : "red"}>{o.returnType || "normal"} return</Badge>
            {o.cnMode === "manual" && <Badge color={rem > 0.01 ? "amber" : "green"}>{rem > 0.01 ? `CN Open ${inr(rem)}` : "CN Adjusted"}</Badge>}
            {pendAmt > 0.01 && <Badge color="rose">Pending approve {inr(pendAmt)}</Badge>}
            {o.cnMode === "manual" && rem > 0.01 && o.partyId && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setAdjustPartyId(String(o.partyId)); }}
                className="rounded-md border border-violet-300 bg-violet-50 px-2 py-0.5 text-[11px] font-bold text-violet-800 hover:bg-violet-100"
              >
                Adjust CN
              </button>
            )}
          </div>
        );
      },
    },
    { key: "subTotal", label: "Without GST", align: "right", value: (o) => Math.round(Math.abs(Number(o.subTotal) || 0)), render: (o) => <span className="tabular-nums">{inrShort(Math.round(Math.abs(Number(o.subTotal) || 0)))}</span> },
    { key: "gst", label: "GST", align: "right", value: (o) => Math.abs(Number(o.gst) || 0), render: (o) => <span className="tabular-nums">{inr(Math.abs(Number(o.gst) || 0))}</span> },
    { key: "total", label: "With GST (Net)", align: "right", value: (o) => Math.round(Math.abs(Number(o.total) || 0)), render: (o) => <span className="font-bold text-violet-700 tabular-nums">{inrShort(Math.round(Math.abs(Number(o.total) || 0)))}</span> },
  ];

  return (
    <>
      <PageHeader
        title="Sale Returns"
        icon={RotateCcw}
        tone="violet"
        subtitle="Customer credit notes, stock returns & manual CN adjustments"
        actions={<button className="btn-primary" onClick={() => setReturnOpen(true)}><RotateCcw className="size-4" /> New sale return</button>}
      />
      <PendingPaymentApprovals
        filterKind="party"
        filterCnOnly
        onChanged={() => { refresh(); notifyChanged("payments", "orders", "parties"); }}
        onMessage={(m) => { setToast(m); refresh(); }}
      />
      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatCard label="Returns (With GST)" value={absSum(rows, "total")} money icon={RotateCcw} tone="violet" />
        <StatCard label="Without GST (Taxable)" value={absSum(rows, "subTotal")} money icon={FileText} tone="emerald" delay={0.05} />
        <StatCard label="Return GST" value={absSum(rows, "gst")} money icon={Receipt} tone="sky" delay={0.1} />
        <StatCard label="Return bills" value={rows.length} icon={CheckCircle2} tone="amber" delay={0.15} />
      </div>
      {error && <ErrorBox error={error} />}
      <DataTable
        rows={data ? rows : null}
        columns={cols}
        onRowClick={setOpen}
        exportName={`sale_returns_${from}_${to}`}
        initialSort={{ key: "createdAt", dir: "desc" }}
        searchPlaceholder="Search CN no, party, salesman…"
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
            <select className="input w-auto py-2" value={retFilter} onChange={(e) => setRetFilter(e.target.value as "all" | "normal" | "expired" | "damaged")}>
              <option value="all">All return types</option>
              <option value="normal">Normal (restocked)</option>
              <option value="expired">Expired</option>
              <option value="damaged">Damaged</option>
            </select>
          </div>
        }
        footer={(r) => (
          <span className="font-semibold text-ink">
            Without GST {inrShort(Math.round(absSum(r, "subTotal")))} · With GST {inrShort(Math.round(absSum(r, "total")))}
          </span>
        )}
      />
      <OrderDetailDrawer
        order={open}
        partySalesman={open ? String(pMap.get(open.partyId)?.mrName || "") : ""}
        onClose={() => setOpen(null)}
        onMessage={setToast}
        onChanged={() => { setOpen(null); refresh(); }}
      />
      <SaleReturnModal
        open={returnOpen}
        onClose={() => setReturnOpen(false)}
        onDone={(m) => { setReturnOpen(false); setToast(m); refresh(); }}
      />
      <BillPaymentModal
        open={adjustPartyId !== null}
        mode="party"
        accountId={adjustPartyId ?? undefined}
        onClose={() => setAdjustPartyId(null)}
        onDone={(m) => { setAdjustPartyId(null); setToast(m); refresh(); }}
      />
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

// =========================================================== Sale Return Modal
interface SoldItemRow {
  key: string;
  productId: string;
  productName: string;
  packing: string;
  batchId?: string;
  batchNo: string;
  expiry: string;
  soldQty: number;
  rate: number;
  discPct: number;
  gstPct: number;
  billNo: string;
  billDate?: Parameters<typeof fmtDate>[0];
}

const SOLD_STATUSES = new Set(["billed", "ready", "dispatched", "delivered"]);

function SaleReturnModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (m: string) => void }) {
  const partiesQ = useCollection("parties");
  const productsQ = useCollection("products");
  const [partyId, setPartyId] = useState("");
  const [defaultType, setDefaultType] = useState<"normal" | "expired" | "damaged">("normal");
  const [billDate, setBillDate] = useState(iso(new Date()));
  const [remarks, setRemarks] = useState("");
  const [soldList, setSoldList] = useState<SoldItemRow[] | null>(null);
  const [selectedProdIds, setSelectedProdIds] = useState<string[]>([]);
  const [expandedProds, setExpandedProds] = useState<Record<string, boolean>>({});
  const [retQtys, setRetQtys] = useState<Record<string, string>>({});
  const [retRates, setRetRates] = useState<Record<string, string>>({});
  const [retGsts, setRetGsts] = useState<Record<string, string>>({});
  const [retTypes, setRetTypes] = useState<Record<string, "normal" | "expired" | "damaged">>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const partyOpts = useMemo(
    () => (partiesQ.data ?? []).filter((p) => p.active !== false).sort((a, b) => String(a.name).localeCompare(String(b.name))).map((p) => ({ id: p.id, label: p.name, sub: p.areaName })),
    [partiesQ.data],
  );
  const prodMap = useMemo(() => new Map((productsQ.data ?? []).map((p) => [p.id, p])), [productsQ.data]);

  useEffect(() => {
    if (!open || !partyId) {
      setSoldList(null);
      setSelectedProdIds([]);
      setExpandedProds({});
      setRetQtys({});
      setRetRates({});
      setRetGsts({});
      setRetTypes({});
      return;
    }
    let alive = true;
    setSoldList(null);
    setSelectedProdIds([]);
    setExpandedProds({});
    getDocs(query(collection(db, "orders"), where("partyId", "==", partyId)))
      .then((snap) => {
        if (!alive) return;
        const orders = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }) as Doc)
          .filter((o) => !o.isReturn && SOLD_STATUSES.has(String(o.status)))
          .sort((a, b) => (toDate(b.billedAt ?? b.createdAt)?.getTime() ?? 0) - (toDate(a.billedAt ?? a.createdAt)?.getTime() ?? 0));

        const rows: SoldItemRow[] = [];
        for (const o of orders) {
          const billNo = String(o.billNo || `#${o.orderNo}`);
          const billDt = o.billedAt ?? o.createdAt;
          for (const it of (o.items ?? []) as Doc[]) {
            const pid = String(it.productId ?? "");
            if (!pid) continue;
            const allocs = Array.isArray(it.alloc) && it.alloc.length > 0 ? (it.alloc as Doc[]) : null;
            if (allocs) {
              allocs.forEach((a, ai) => {
                const bid = String(a.batchId ?? "");
                const bno = String(a.batchNo ?? it.batchNo ?? "").toUpperCase();
                rows.push({
                  key: `${o.id}__${pid}__${bid || bno}__${ai}`,
                  productId: pid,
                  productName: String(it.productName || prodMap.get(pid)?.name || pid),
                  packing: String(it.packing || ""),
                  batchId: bid || undefined,
                  batchNo: bno,
                  expiry: fmtExpiry(a.expiry ?? it.expiry),
                  soldQty: Number(a.qty) || Number(it.qty) || 0,
                  rate: Number(it.rate) || 0,
                  discPct: Number(it.discPct) || 0,
                  gstPct: it.gstPct != null ? Number(it.gstPct) : 5,
                  billNo,
                  billDate: billDt,
                });
              });
            } else {
              const bid = it.batchId ? String(it.batchId) : undefined;
              const bno = String(it.batchNo ?? "").toUpperCase();
              rows.push({
                key: `${o.id}__${pid}__${bid || bno || "nobatch"}`,
                productId: pid,
                productName: String(it.productName || prodMap.get(pid)?.name || pid),
                packing: String(it.packing || ""),
                batchId: bid,
                batchNo: bno,
                expiry: fmtExpiry(it.expiry),
                soldQty: Number(it.qty) || 0,
                rate: Number(it.rate) || 0,
                discPct: Number(it.discPct) || 0,
                gstPct: Number(it.gstPct) || 0,
                billNo,
                billDate: billDt,
              });
            }
          }
        }
        setSoldList(rows);
      })
      .catch(() => alive && setSoldList([]));
    return () => { alive = false; };
  }, [open, partyId, prodMap]);

  const billsByProduct = useMemo(() => {
    const map = new Map<string, { productName: string; packing: string; bills: SoldItemRow[]; totalSold: number }>();
    for (const s of soldList ?? []) {
      const cur = map.get(s.productId) ?? { productName: s.productName, packing: s.packing, bills: [], totalSold: 0 };
      cur.bills.push(s);
      cur.totalSold += s.soldQty;
      map.set(s.productId, cur);
    }
    return map;
  }, [soldList]);

  const productPickOpts = useMemo(
    () => [...billsByProduct.entries()]
      .filter(([pid]) => !selectedProdIds.includes(pid))
      .sort((a, b) => a[1].productName.localeCompare(b[1].productName))
      .map(([pid, info]) => ({
        id: pid,
        label: info.productName,
        sub: [info.packing, `${info.bills.length} bill line(s)`, `Total sold ${info.totalSold}`].filter(Boolean).join(" · "),
      })),
    [billsByProduct, selectedProdIds],
  );

  const addProductToReturn = (pid: string) => {
    if (!pid) return;
    setSelectedProdIds((cur) => [pid, ...cur.filter((x) => x !== pid)]);
    setExpandedProds((cur) => ({ ...cur, [pid]: true }));
  };

  const removeProductFromReturn = (pid: string) => {
    setSelectedProdIds((cur) => cur.filter((x) => x !== pid));
    const keys = (billsByProduct.get(pid)?.bills ?? []).map((b) => b.key);
    if (keys.length) {
      setRetQtys((cur) => {
        const next = { ...cur };
        keys.forEach((k) => delete next[k]);
        return next;
      });
    }
  };

  const pickedItems = useMemo(() => {
    if (!soldList) return [];
    return soldList
      .map((s) => {
        const q = Math.max(0, Math.floor(Number(retQtys[s.key]) || 0));
        const rate = retRates[s.key] !== undefined ? (Number(retRates[s.key]) || 0) : s.rate;
        const gstPct = retGsts[s.key] !== undefined ? (Number(retGsts[s.key]) || 0) : s.gstPct;
        const rType = retTypes[s.key] ?? defaultType;
        return { ...s, retQty: q, effRate: rate, effGst: gstPct, rType };
      })
      .filter((x) => x.retQty > 0);
  }, [soldList, retQtys, retRates, retGsts, retTypes, defaultType]);

  const estTotal = useMemo(
    () => pickedItems.reduce((sum, x) => {
      const taxable = x.retQty * x.effRate * (1 - x.discPct / 100);
      return sum + taxable * (1 + x.effGst / 100);
    }, 0),
    [pickedItems],
  );

  const submit = async () => {
    if (!partyId) return setErr("Select a party.");
    if (!pickedItems.length) return setErr("Enter return quantity for at least one sold item.");
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ billNo: string; total: number }>("saveSaleReturn", {
        partyId,
        returnType: defaultType,
        billDate: new Date(billDate + "T12:00:00+05:30").getTime(),
        remarks,
        items: pickedItems.map((x) => ({
          productId: x.productId,
          batchId: x.batchId,
          batchNo: x.batchNo,
          expiry: x.expiry,
          returnType: x.rType,
          qty: x.retQty,
          rate: x.effRate,
          discPct: x.discPct,
          gstPct: x.effGst,
        })),
      });
      notifyChanged("orders", "parties", "products", "batches", "priceAlerts");
      onDone(`Sale return ${r.billNo} saved · ${inr(Math.abs(r.total))}`);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} width={860} title="Sale Return (Credit Note)" subtitle="Normal return adds qty back to batch stock · Expired / Damaged do not add to sellable stock">
      <div className="space-y-4">
        <div className="grid gap-3 md:grid-cols-3">
          <div className="md:col-span-2">
            <span className="label">Party *</span>
            <SearchSelect options={partyOpts} value={partyId} onChange={setPartyId} placeholder="Search party…" />
          </div>
          <label>
            <span className="label">Return date</span>
            <DateInput value={billDate} onChange={(v) => v && setBillDate(v)} required />
          </label>
        </div>

        <div>
          <span className="label">Default type (click to apply to all rows)</span>
          <div className="grid grid-cols-3 gap-2">
            {([
              ["normal", "Normal Return", "Adds back to batch stock"],
              ["expired", "Expired", "Does NOT add to stock"],
              ["damaged", "Damaged", "Does NOT add to stock"],
            ] as const).map(([k, l, hint]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setDefaultType(k);
                  setRetTypes((prev) => {
                    const next = { ...prev };
                    Object.keys(next).forEach((key) => { next[key] = k; });
                    return next;
                  });
                }}
                className={clsx(
                  "rounded-xl border px-3 py-2 text-left transition",
                  defaultType === k
                    ? (k === "normal" ? "border-emerald-400 bg-emerald-50 text-emerald-900" : "border-rose-400 bg-rose-50 text-rose-900")
                    : "border-line bg-white hover:bg-slate-50",
                )}
              >
                <div className="text-xs font-extrabold">{l}</div>
                <div className="text-[11px] opacity-80">{hint}</div>
              </button>
            ))}
          </div>
        </div>

        {partyId && (
          <div className="space-y-3">
            <div>
              <span className="label">
                {selectedProdIds.length === 0 ? "Select product to return *" : "Add another product to return"}
              </span>
              {soldList === null ? (
                <div className="shimmer h-10 rounded-xl" />
              ) : billsByProduct.size === 0 ? (
                <div className="rounded-xl border border-line bg-slate-50 px-3.5 py-2.5 text-xs text-muted">
                  No billed products found for this party.
                </div>
              ) : (
                <SearchSelect
                  options={productPickOpts}
                  value=""
                  onChange={addProductToReturn}
                  placeholder={selectedProdIds.length ? "Add another product sold to this party…" : "Search product sold to this party…"}
                  clearable={false}
                />
              )}
            </div>

            {selectedProdIds.map((pid) => {
              const info = billsByProduct.get(pid);
              if (!info) return null;
              const isOpen = expandedProds[pid] !== false;
              const prodRetQty = info.bills.reduce((sum, b) => sum + Math.max(0, Math.floor(Number(retQtys[b.key]) || 0)), 0);
              return (
                <div key={pid} className="overflow-hidden rounded-2xl border border-line bg-white shadow-xs">
                  <div
                    role="button"
                    tabIndex={0}
                    aria-expanded={isOpen}
                    onClick={() => setExpandedProds((cur) => ({ ...cur, [pid]: !isOpen }))}
                    onKeyDown={(ev) => {
                      if (ev.key === "Enter" || ev.key === " ") {
                        ev.preventDefault();
                        setExpandedProds((cur) => ({ ...cur, [pid]: !isOpen }));
                      }
                    }}
                    className="flex cursor-pointer items-center justify-between gap-2 bg-slate-50 px-3.5 py-2.5 hover:bg-slate-100/70 focus:bg-slate-100 focus:outline-none"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {isOpen ? <ChevronDown className="size-4 shrink-0 text-brand-700" /> : <ChevronRight className="size-4 shrink-0 text-muted" />}
                      <div className="min-w-0">
                        <div className="truncate text-sm font-extrabold text-ink">{info.productName}</div>
                        <div className="text-[11px] text-muted">{[info.packing, `${info.bills.length} bill(s)`, `Sold ${info.totalSold}`].filter(Boolean).join(" · ")}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {prodRetQty > 0 && <Badge color="green">Returning {prodRetQty}</Badge>}
                      <button
                        type="button"
                        onClick={(ev) => { ev.stopPropagation(); removeProductFromReturn(pid); }}
                        className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        title="Remove product"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  </div>
                  {isOpen && (
                    <div className="max-h-64 overflow-x-auto overflow-y-auto border-t border-line">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50/60">
                          <tr>
                            <th className="px-3 py-2 text-left">Bill No · Date</th>
                            <th className="px-3 py-2 text-left">Batch · Exp</th>
                            <th className="px-3 py-2 text-right">Sold</th>
                            <th className="px-3 py-2 text-left">Return Type</th>
                            <th className="px-3 py-2 text-right">Rate ₹</th>
                            <th className="px-3 py-2 text-right">GST %</th>
                            <th className="px-3 py-2 text-right">Return Qty</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {info.bills.map((s) => {
                            const rowType = retTypes[s.key] ?? defaultType;
                            return (
                              <tr key={s.key} className={clsx("transition-colors focus-within:bg-emerald-100/90", Number(retQtys[s.key]) > 0 && "bg-emerald-50/50")}>
                                <td className="px-3 py-2 font-bold text-brand-700">
                                  {s.billNo}
                                  <div className="text-[11px] font-normal text-muted">{fmtDate(s.billDate)}</div>
                                </td>
                                <td className="px-3 py-2">
                                  <div className="font-semibold">{s.batchNo || "—"}</div>
                                  <div className="text-[11px] text-muted">{s.expiry !== "—" ? `Exp ${s.expiry}` : ""}</div>
                                </td>
                                <td className="px-3 py-2 text-right font-semibold tabular-nums">{s.soldQty}</td>
                                <td className="px-3 py-2">
                                  <select
                                    value={rowType}
                                    onChange={(e) => setRetTypes((p) => ({ ...p, [s.key]: e.target.value as "normal" | "expired" | "damaged" }))}
                                    className={clsx(
                                      "rounded-lg border px-2 py-1 text-xs font-bold outline-none",
                                      rowType === "normal" ? "border-emerald-300 bg-emerald-50 text-emerald-800" : rowType === "expired" ? "border-amber-300 bg-amber-50 text-amber-800" : "border-rose-300 bg-rose-50 text-rose-800",
                                    )}
                                  >
                                    <option value="normal">Normal</option>
                                    <option value="expired">Expired</option>
                                    <option value="damaged">Damaged</option>
                                  </select>
                                </td>
                                <td className="px-3 py-2 text-right">
                                  <input
                                    type="number"
                                    step="0.01"
                                    min={0}
                                    value={retRates[s.key] ?? String(s.rate)}
                                    onChange={(e) => setRetRates((p) => ({ ...p, [s.key]: e.target.value }))}
                                    className="w-20 rounded border border-line px-1.5 py-1 text-right font-semibold tabular-nums"
                                  />
                                </td>
                                <td className="px-3 py-2 text-right">
                                  <select
                                    value={retGsts[s.key] ?? String(s.gstPct)}
                                    onChange={(e) => setRetGsts((p) => ({ ...p, [s.key]: e.target.value }))}
                                    className="rounded border border-line bg-white px-1.5 py-1 text-xs font-semibold"
                                  >
                                    {GST_SLABS.map((g) => <option key={g} value={String(g)}>{g}%</option>)}
                                  </select>
                                </td>
                                <td className="px-3 py-2 text-right">
                                  <input
                                    type="number"
                                    min={0}
                                    value={retQtys[s.key] ?? ""}
                                    placeholder="0"
                                    onChange={(e) => setRetQtys((p) => ({ ...p, [s.key]: e.target.value }))}
                                    className="w-20 rounded border border-line px-1.5 py-1 text-right font-bold tabular-nums"
                                  />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <label className="block">
          <span className="label">Remarks</span>
          <input className="input" value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Optional return note…" />
        </label>

        {err && <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">{err}</div>}
        <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
          <div className="text-sm font-bold text-ink">
            Credit Note Total ({pickedItems.length} items): <span className="text-violet-700">{inr(Math.round(estTotal * 100) / 100)}</span>
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
            <button type="button" disabled={busy || !pickedItems.length} onClick={submit} className="btn-primary">
              <CheckCircle2 className="size-4" /> Save sale return
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

// =========================================================== Receipts
export function Receipts() {
  const [dateMode, setDateMode] = useState<"month" | "range">("month");
  const [monthKey, setMonthKey] = useState(thisMonthKey());
  const d = new Date();
  const fy = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  const [rangeFrom, setRangeFrom] = useState(`${fy}-04-01`);
  const [rangeTo, setRangeTo] = useState(iso(d));
  const { start: from, end: to } = dateMode === "month" ? monthBounds(monthKey) : { start: rangeFrom, end: rangeTo };
  const [payOpen, setPayOpen] = useState(false);
  const [editPay, setEditPay] = useState<Doc | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const { data, error, refresh } = useRange("payments", "date", from, to);
  const { data: parties } = useCollection("parties");
  const partyBy = useMemo(() => byId(parties), [parties]);
  const approvalOf = (p: Doc) => (p.approval ?? "approved") as string;
  const activeRows = (data ?? []).filter((p) => approvalOf(p) !== "rejected");
  const total = activeRows.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const cash = activeRows.filter((p) => p.mode === "Cash").reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const shareWhatsApp = (p: Doc) => {
    const party = partyBy.get(p.partyId);
    const bills = Array.isArray(p.billAllocations) ? (p.billAllocations as { billNo?: string; amount?: number }[]) : [];
    const text = buildPaymentWhatsAppText({
      partyName: p.partyName || party?.name || "Party",
      amount: Number(p.amount) || 0,
      mode: p.mode || "Cash",
      date: toDate(p.date) ?? new Date(),
      reference: p.reference,
      bills: bills.map((b) => ({ billNo: String(b.billNo ?? ""), amount: Number(b.amount) || 0 })),
      pending: approvalOf(p) === "pending",
      remainingOutstanding: party ? Number(party.outstanding) || 0 : undefined,
    });
    window.open(whatsappUrl(party?.mobile, text), "_blank", "noopener,noreferrer");
  };
  const cols: Column<Doc>[] = [
    { key: "date", label: "Date", value: (p) => toDate(p.date)?.getTime() ?? 0, render: (p) => fmtDate(p.date) },
    { key: "partyName", label: "Party", render: (p) => <span className="font-semibold">{p.partyName}</span> },
    { key: "mrName", label: "Salesman" },
    { key: "mode", label: "Mode", render: (p) => <Badge color={p.mode === "Cash" ? "green" : "blue"}>{p.mode}</Badge> },
    {
      key: "reference",
      label: "Bills / Reference",
      render: (p) => (
        <div className="space-y-0.5">
          {p.reference && <div>{p.reference}</div>}
          {Array.isArray(p.billAllocations) && p.billAllocations.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {(p.billAllocations as Doc[]).map((a, i) => (
                <Badge key={i} color="amber">{a.billNo} ({inr(a.amount)})</Badge>
              ))}
            </div>
          )}
          {Array.isArray(p.cnAllocations) && p.cnAllocations.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {(p.cnAllocations as Doc[]).map((c, i) => (
                <Badge key={i} color="violet">CN {c.billNo} (−{inr(c.amount)})</Badge>
              ))}
            </div>
          )}
        </div>
      ),
    },
    {
      key: "approval",
      label: "Status",
      value: approvalOf,
      render: (p) => {
        const st = approvalOf(p);
        return <Badge color={st === "pending" ? "amber" : st === "rejected" ? "red" : "green"}>{st === "pending" ? "Pending approval" : st === "rejected" ? "Rejected" : "Approved"}</Badge>;
      },
    },
    {
      key: "source",
      label: "Source",
      value: (p) => (!p.source ? "MR App" : String(p.source).startsWith("NeoSoft") ? "Imported" : String(p.source)),
      render: (p) => {
        const lbl = !p.source ? "MR App" : String(p.source).startsWith("NeoSoft") ? "Imported" : String(p.source);
        return <Badge color={!p.source ? "green" : lbl === "Imported" ? "gray" : "blue"}>{lbl}</Badge>;
      },
    },
    { key: "amount", label: "Amount", align: "right", value: (p) => Number(p.amount) || 0, render: (p) => <div className="text-right"><b className={approvalOf(p) === "rejected" ? "line-through text-muted" : ""}>{inr(p.amount)}</b>{Number(p.vatavAmount) > 0 && <div className="text-[10.5px] font-semibold text-amber-700">Vatav {inr(p.vatavAmount)}</div>}</div> },
    {
      key: "wa",
      label: "",
      render: (p) => (
        <div className="flex items-center justify-end gap-1">
          {approvalOf(p) !== "rejected" && (
            <button type="button" title="Share payment receipt on WhatsApp" className="rounded-lg p-1.5 text-emerald-700 hover:bg-emerald-50"
              onClick={(e) => { e.stopPropagation(); shareWhatsApp(p); }}>
              <MessageCircle className="size-4" />
            </button>
          )}
          <button type="button" title="Edit / delete receipt" className="rounded-lg p-1.5 text-muted hover:bg-brand-50 hover:text-brand-700"
            onClick={(e) => { e.stopPropagation(); setEditPay(p); }}>
            <Pencil className="size-4" />
          </button>
        </div>
      ),
    },
  ];
  return (
    <>
      <PageHeader title="Receipts" icon={HandCoins} subtitle="Collections from parties — cash, cheque and bank"
        actions={<button className="btn-primary" onClick={() => setPayOpen(true)}><Plus className="size-4" /> Bill-wise receipt</button>} />
      <PendingPaymentApprovals filterKind="party" onChanged={refresh} onMessage={(m) => { setToast(m); refresh(); }} />
      <PendingPaymentApprovals
        filterKind="party"
        filterCnOnly
        onChanged={() => { refresh(); notifyChanged("payments", "orders", "parties"); }}
        onMessage={(m) => { setToast(m); refresh(); }}
      />
      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatCard label="Total collected" value={total} money icon={HandCoins} tone="emerald" />
        <StatCard label="Cash" value={cash} money icon={Wallet} tone="amber" delay={0.05} />
        <StatCard label="Bank / cheque" value={total - cash} money icon={Receipt} tone="sky" delay={0.1} />
        <StatCard label="Receipts" value={activeRows.length} icon={CheckCircle2} tone="violet" delay={0.15} />
      </div>
      {error && <ErrorBox error={error} />}
      <DataTable rows={data} columns={cols} onRowClick={setEditPay} exportName={`receipts_${from}_${to}`} initialSort={{ key: "date", dir: "desc" }} searchPlaceholder="Search party, cheque no…"
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
              {([["month", "Month"], ["range", "Date range"]] as const).map(([k, l]) => (
                <button type="button" key={k} onClick={() => setDateMode(k)} className={clsx("rounded-lg px-2.5 py-1 text-xs font-bold", dateMode === k ? "bg-white text-brand-700 shadow" : "text-muted")}>{l}</button>
              ))}
            </div>
            {dateMode === "month" ? (
              <div className="flex items-center gap-1 rounded-xl border border-line bg-white p-1">
                <button type="button" className="rounded-lg px-2 py-1 text-muted hover:bg-slate-100" onClick={() => setMonthKey((m) => shiftMonthKey(m, -1))}>‹</button>
                <input type="month" value={monthKey} onChange={(e) => e.target.value && setMonthKey(e.target.value)} className="bg-transparent px-1 text-xs font-bold outline-none" />
                <button type="button" className="rounded-lg px-2 py-1 text-muted hover:bg-slate-100" onClick={() => setMonthKey((m) => shiftMonthKey(m, 1))}>›</button>
              </div>
            ) : (
              <DateRange from={rangeFrom} to={rangeTo} onChange={(f, t) => { setRangeFrom(f); setRangeTo(t); }} />
            )}
          </div>
        }
        footer={(r) => <span className="font-semibold text-ink">Total {inr(r.filter((p) => approvalOf(p) !== "rejected").reduce((s, p) => s + (Number(p.amount) || 0), 0))}</span>} />
      <BillPaymentModal open={payOpen} mode="party" onClose={() => setPayOpen(false)} onDone={(m) => { setPayOpen(false); setToast(m); refresh(); }} />
      <ReceiptEditModal
        receipt={editPay}
        party={editPay ? (partyBy.get(editPay.partyId) ?? (parties ?? []).find((pt) => String(pt.name).trim().toLowerCase() === String(editPay.partyName ?? "").trim().toLowerCase())) : undefined}
        onClose={() => setEditPay(null)}
        onDone={(m) => { setEditPay(null); setToast(m); refresh(); }}
      />
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

function ReceiptEditModal({ receipt, party, onClose, onDone }: { receipt: Doc | null; party?: Doc; onClose: () => void; onDone: (m: string) => void }) {
  const [amount, setAmount] = useState("");
  const [vatav, setVatav] = useState("");
  const [mode, setMode] = useState("Cash");
  const [reference, setReference] = useState("");
  const [dateStr, setDateStr] = useState(iso(new Date()));
  const [bills, setBills] = useState<Doc[] | null>(null);
  const [cns, setCns] = useState<Doc[] | null>(null);
  const [showAllBills, setShowAllBills] = useState(false);
  const [newestFirst, setNewestFirst] = useState(false);
  const [billSearch, setBillSearch] = useState("");
  const [billAllocs, setBillAllocs] = useState<Record<string, number>>({});
  const [cnAllocs, setCnAllocs] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const prevAllocMap = useMemo(() => {
    const m = new Map<string, number>();
    if (Array.isArray(receipt?.billAllocations)) {
      for (const a of receipt.billAllocations as Array<Record<string, unknown>>) {
        const bid = String(a.billId ?? "");
        if (bid) m.set(bid, Number(a.amount) || 0);
      }
    }
    return m;
  }, [receipt]);

  const prevCnMap = useMemo(() => {
    const m = new Map<string, number>();
    if (Array.isArray(receipt?.cnAllocations)) {
      for (const a of receipt.cnAllocations as Array<Record<string, unknown>>) {
        const cid = String(a.cnId ?? a.billId ?? "");
        if (cid) m.set(cid, Number(a.amount) || 0);
      }
    }
    return m;
  }, [receipt]);

  useEffect(() => {
    if (!receipt) return;
    setAmount(String(receipt.amount ?? ""));
    setVatav(receipt.vatavAmount ? String(receipt.vatavAmount) : "");
    setMode(String(receipt.mode || "Cash"));
    setReference(String(receipt.reference ?? ""));
    const dt = toDate(receipt.date);
    setDateStr(dt ? iso(dt) : iso(new Date()));
    setShowAllBills(false);
    setBillSearch("");
    const initAllocs: Record<string, number> = {};
    if (Array.isArray(receipt.billAllocations)) {
      for (const a of receipt.billAllocations as Array<Record<string, unknown>>) {
        const bid = String(a.billId ?? "");
        const amt = Number(a.amount) || 0;
        if (bid && amt > 0) initAllocs[bid] = amt;
      }
    }
    setBillAllocs(initAllocs);
    const initCnAllocs: Record<string, number> = {};
    if (Array.isArray(receipt.cnAllocations)) {
      for (const a of receipt.cnAllocations as Array<Record<string, unknown>>) {
        const cid = String(a.cnId ?? a.billId ?? "");
        const amt = Number(a.amount) || 0;
        if (cid && amt > 0) initCnAllocs[cid] = amt;
      }
    }
    setCnAllocs(initCnAllocs);
    setErr(null);

    const targetPartyId = String(receipt.partyId || party?.id || "");
    const targetPartyName = String(party?.name || receipt.partyName || "");
    if (!targetPartyId && !targetPartyName) {
      setBills([]);
      setCns([]);
      return;
    }
    let alive = true;
    setBills(null);
    setCns(null);
    Promise.all([
      fetchAccountBills("party", targetPartyId || "__none__", targetPartyName, String(party?.areaName ?? "")),
      fetchAvailableCNs("party", targetPartyId || "__none__", targetPartyName, String(party?.areaName ?? "")).catch(() => [] as Doc[]),
    ])
      .then(([rows, cnRows]) => {
        if (!alive) return;
        setBills(rows);
        setCns(cnRows);
      })
      .catch(() => { if (alive) { setBills([]); setCns([]); } });
    return () => { alive = false; };
  }, [receipt, party?.id, party?.name, party?.areaName]);

  const effectiveDueMap = useMemo(() => {
    if (!bills || !receipt) return new Map<string, { total: number; paidOther: number; due: number }>();
    const isApplied = !receipt.approval || receipt.approval === "approved";
    const prevCnSum = Array.isArray(receipt.cnAllocations) ? (receipt.cnAllocations as Doc[]).reduce((s, a) => s + (Number(a.amount) || 0), 0) : 0;
    const ledgerOs = party ? (Number(party.outstanding) || 0) + (isApplied ? (Number(receipt.amount) || 0) + prevCnSum : 0) : undefined;
    return computeEffectiveBillDues(bills, prevAllocMap, ledgerOs);
  }, [bills, party, prevAllocMap, receipt]);

  const billDueOf = (b: Doc) => effectiveDueMap.get(b.id) ?? { total: Number(b.total) || 0, paidOther: 0, due: Number(b.total) || 0 };

  const visibleBills = useMemo(() => {
    if (!bills) return [];
    const q = billSearch.trim().toLowerCase();
    const list = bills.filter((b) => {
      if (!showAllBills && !((billAllocs[b.id] ?? 0) > 0 || (prevAllocMap.get(b.id) ?? 0) > 0 || billDueOf(b).due > 0.01)) return false;
      if (!q) return true;
      const label = String(b.billNo || (b.orderNo ? `#${b.orderNo}` : "")).toLowerCase();
      return label.includes(q);
    });
    return newestFirst ? [...list].reverse() : list;
  }, [bills, showAllBills, newestFirst, billSearch, billAllocs, prevAllocMap, effectiveDueMap]); // eslint-disable-line react-hooks/exhaustive-deps

  const totalAllocated = Math.round(Object.values(billAllocs).reduce((s, v) => s + (Number(v) || 0), 0) * 100) / 100;
  const totalCnAllocated = Math.round(Object.values(cnAllocs).reduce((s, v) => s + (Number(v) || 0), 0) * 100) / 100;
  const amtNum = Math.max(0, Number(amount) || 0);
  const vatavNum = Math.max(0, Number(vatav) || 0);

  const syncAmountFromAllocs = (nextBills: Record<string, number>, nextCns: Record<string, number> = cnAllocs) => {
    const billSum = Object.values(nextBills).reduce((s, v) => s + (Number(v) || 0), 0);
    const cnSum = Object.values(nextCns).reduce((s, v) => s + (Number(v) || 0), 0);
    if (billSum > 0) setAmount(String(Math.max(0, Math.round((billSum - cnSum) * 100) / 100)));
  };

  const toggleCn = (c: Doc) => {
    const { avail } = cnAvailOf(c, prevCnMap);
    setCnAllocs((prev) => {
      const cur = prev[c.id] ?? 0;
      const next = { ...prev };
      if (cur > 0) delete next[c.id];
      else if (avail > 0) next[c.id] = avail;
      syncAmountFromAllocs(billAllocs, next);
      return next;
    });
  };

  const setCnAmt = (cid: string, val: number, maxAvail: number) => {
    const clean = Math.max(0, Math.min(maxAvail, Math.round((Number(val) || 0) * 100) / 100));
    setCnAllocs((prev) => {
      const next = { ...prev };
      if (clean <= 0) delete next[cid];
      else next[cid] = clean;
      syncAmountFromAllocs(billAllocs, next);
      return next;
    });
  };

  const toggleBill = (b: Doc) => {
    const { due } = billDueOf(b);
    setBillAllocs((prev) => {
      const cur = prev[b.id] ?? 0;
      const next = { ...prev };
      if (cur > 0) delete next[b.id];
      else next[b.id] = due > 0 ? due : (Number(b.total) || 0);
      syncAmountFromAllocs(next);
      return next;
    });
  };

  const setBillAmt = (bid: string, val: number) => {
    const clean = Math.max(0, Math.round((Number(val) || 0) * 100) / 100);
    setBillAllocs((prev) => {
      const next = { ...prev };
      if (clean <= 0) delete next[bid];
      else next[bid] = clean;
      syncAmountFromAllocs(next);
      return next;
    });
  };

  const autoAllocateOldest = () => {
    let rem = Math.max(0, amtNum);
    if (!(rem > 0) || !bills?.length) return;
    const next: Record<string, number> = {};
    for (const b of bills) {
      if (rem <= 0) break;
      const { due } = billDueOf(b);
      if (due <= 0) continue;
      const q = Math.min(due, Math.round(rem * 100) / 100);
      if (q > 0) {
        next[b.id] = q;
        rem = Math.round((rem - q) * 100) / 100;
      }
    }
    setBillAllocs(next);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receipt) return;
    if (!(amtNum > 0) && totalCnAllocated <= 0) return setErr("Enter a positive amount or select a CN to adjust.");
    let effectiveVatav = vatavNum;
    if (totalAllocated > amtNum + effectiveVatav + totalCnAllocated + 0.01) {
      const diff = Math.round((totalAllocated - amtNum - totalCnAllocated) * 100) / 100;
      if (confirm(`Bill amount (${inr(totalAllocated)}) and paid amount (${inr(amtNum + totalCnAllocated)}) differ by ${inr(diff)}.\n\nWant to add ${inr(diff)} in Vatav?`)) {
        effectiveVatav = diff;
        setVatav(String(diff));
      } else {
        return setErr(`Bill allocations (${inr(totalAllocated)}) exceed Receipt (${inr(amtNum)}) + CN (${inr(totalCnAllocated)}) + Vatav (${inr(effectiveVatav)}).`);
      }
    }
    setBusy(true);
    setErr(null);
    try {
      const allocList = Object.entries(billAllocs)
        .filter(([, a]) => a > 0)
        .map(([id, a]) => ({ id, amount: Math.round(a * 100) / 100 }));
      const cnList = Object.entries(cnAllocs)
        .filter(([, a]) => a > 0)
        .map(([id, a]) => ({ id, amount: Math.round(a * 100) / 100 }));
      await api("updateReceipt", {
        id: receipt.id,
        amount: amtNum,
        vatavAmount: effectiveVatav,
        mode,
        reference: reference.trim(),
        date: new Date(dateStr + "T12:00:00+05:30").getTime(),
        billAllocations: allocList,
        cnAllocations: cnList,
      });
      notifyChanged("payments", "bookEntries", "parties", "orders");
      onDone("Receipt updated");
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const del = async () => {
    if (!receipt || !confirm(`Delete receipt of ${inr(receipt.amount)} for ${receipt.partyName}? Party balance & bills will be adjusted.`)) return;
    setBusy(true);
    setErr(null);
    try {
      await api("deleteReceipt", { id: receipt.id });
      notifyChanged("payments", "bookEntries", "parties", "orders");
      onDone("Receipt deleted");
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      open={!!receipt}
      onClose={onClose}
      width={820}
      title={receipt ? `Edit receipt · ${receipt.partyName}` : "Edit receipt"}
      subtitle={party ? `Current party outstanding: ${inr(party.outstanding)}` : "Complete bill-wise receipt & settlement details"}
    >
      {receipt && (
        <form onSubmit={save} className="space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <label><span className="label">{totalCnAllocated > 0 ? "Cash / Bank Amount ₹" : "Amount ₹ *"}</span><input type="number" step="0.01" min={totalCnAllocated > 0 ? 0 : 0.01} required={totalCnAllocated <= 0} className="input font-bold" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            <label><span className="label">Vatav (bill diff ₹)</span><input type="number" step="0.01" min={0} className="input" value={vatav} onChange={(e) => setVatav(e.target.value)} placeholder="0" /></label>
            <label><span className="label">Date</span><DateInput value={dateStr} onChange={(v) => v && setDateStr(v)} required /></label>
            <label><span className="label">Mode</span>
              <select className="input" value={mode} onChange={(e) => setMode(e.target.value)}>
                {["Cash", "UPI", "NEFT", "RTGS", "IMPS", "Cheque", "Bank"].map((m) => <option key={m}>{m}</option>)}
              </select>
            </label>
            <label className="sm:col-span-2"><span className="label">Reference / cheque no.</span><input className="input" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="UTR / Cheque / note…" /></label>
          </div>

          {/* Complete Bill-Wise Settlement Panel */}
          <div className="rounded-xl border border-line bg-slate-50/70 p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-extrabold tracking-wide text-brand-700 uppercase">
                <ReceiptText className="size-3.5" /> Complete Bill-Wise Settlement ({visibleBills.length} bills)
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {bills && bills.length > 4 && (
                  <input
                    value={billSearch}
                    onChange={(e) => setBillSearch(e.target.value)}
                    placeholder="Filter bill no…"
                    className="h-7 w-28 rounded-lg border border-line bg-white px-2 text-[11px] outline-none focus:border-brand-400"
                  />
                )}
                {bills && bills.length > 1 && (
                  <button type="button" onClick={() => setNewestFirst((n) => !n)} className="text-[11px] font-semibold text-muted underline">
                    {newestFirst ? "Newest first" : "Oldest first"}
                  </button>
                )}
                {bills && bills.length > 0 && (
                  <button type="button" onClick={() => setShowAllBills((s) => !s)} className="text-[11px] font-semibold text-muted underline">
                    {showAllBills ? "Settled & unpaid only" : `Show all party bills (${bills.length})`}
                  </button>
                )}
                {amtNum > 0 && bills && bills.length > 0 && (
                  <button type="button" onClick={autoAllocateOldest} className="rounded-lg border border-brand-200 bg-white px-2.5 py-1 text-[11px] font-bold text-brand-700 hover:bg-brand-50">
                    Auto-allocate oldest
                  </button>
                )}
                {Object.keys(billAllocs).length > 0 && (
                  <button type="button" onClick={() => setBillAllocs({})} className="rounded-lg border border-line bg-white px-2 py-1 text-[11px] font-semibold text-muted hover:text-ink">
                    Clear
                  </button>
                )}
              </div>
            </div>

            {bills === null ? (
              <div className="shimmer h-20 rounded-lg" />
            ) : visibleBills.length === 0 ? (
              <div className="py-2 text-xs text-muted">No open or settled sale bills found for this party — receipt is on-account.</div>
            ) : (
              <div className="max-h-72 overflow-auto rounded-lg border border-line bg-white">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-50">
                    <tr className="border-b border-line text-left text-muted">
                      <th className="px-2 py-1.5" title="Settle all visible bills">
                        <input
                          type="checkbox"
                          checked={visibleBills.length > 0 && visibleBills.every((b) => (billAllocs[b.id] ?? 0) > 0)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              const allNext: Record<string, number> = {};
                              visibleBills.forEach((b) => {
                                const d = billDueOf(b).due;
                                if (d > 0) allNext[b.id] = d;
                              });
                              setBillAllocs(allNext);
                              syncAmountFromAllocs(allNext);
                            } else {
                              setBillAllocs({});
                            }
                          }}
                          className="size-3.5 accent-emerald-600"
                        />
                      </th>
                      <th className="px-2 py-1.5">Bill No</th>
                      <th className="px-2 py-1.5">Date</th>
                      <th className="px-2 py-1.5 text-right">Bill Amt</th>
                      <th className="px-2 py-1.5 text-right">Other Paid</th>
                      <th className="px-2 py-1.5 text-right">Due</th>
                      <th className="px-2 py-1.5 text-right">Remaining</th>
                      <th className="px-2 py-1.5 text-right">Settled ₹</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleBills.map((b) => {
                      const { total, paidOther, due } = billDueOf(b);
                      const picked = billAllocs[b.id] ?? 0;
                      const remaining = Math.max(0, Math.round((due - picked) * 100) / 100);
                      const wasOriginal = (prevAllocMap.get(b.id) ?? 0) > 0;
                      return (
                        <tr key={b.id} className={clsx("transition-colors focus-within:bg-emerald-100/90", picked > 0 ? "bg-emerald-50/50" : "hover:bg-slate-50")}>
                          <td className="px-2 py-1.5">
                            <input type="checkbox" checked={picked > 0} onChange={() => toggleBill(b)} className="size-3.5 accent-emerald-600" />
                          </td>
                          <td className="px-2 py-1.5 font-bold text-brand-700">
                            <div className="flex items-center gap-1.5">
                              <span>{b.billNo || `#${b.orderNo}`}</span>
                              {!String(b.source ?? "").startsWith("NeoSoft") && <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">New</span>}
                              {wasOriginal && <Badge color="amber">In receipt</Badge>}
                            </div>
                          </td>
                          <td className="px-2 py-1.5 text-muted">{fmtDate(b.billedAt ?? b.billDate ?? b.createdAt)}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums">{inr(total)}</td>
                          <td className="px-2 py-1.5 text-right text-muted tabular-nums">{paidOther > 0 ? inr(paidOther) : "—"}</td>
                          <td className="px-2 py-1.5 text-right font-semibold text-rose-600 tabular-nums">{inr(due)}</td>
                          <td className={clsx("px-2 py-1.5 text-right font-semibold tabular-nums", remaining > 0 ? "text-amber-700" : "text-emerald-700")}>{inr(remaining)}</td>
                          <td className="px-2 py-1.5 text-right">
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              value={picked || ""}
                              placeholder="0"
                              onChange={(e) => setBillAmt(b.id, Number(e.target.value))}
                              className="w-24 rounded border border-line px-2 py-1 text-right font-bold tabular-nums outline-none focus:border-brand-400"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="mt-2 space-y-1.5 text-[11px] font-semibold">
              <div className="text-emerald-700">
                Settled across {Object.keys(billAllocs).length} bill(s): <b>{inr(totalAllocated)}</b>
                {totalCnAllocated > 0 && <span className="text-violet-700"> · CN: {inr(totalCnAllocated)}</span>}
                {vatavNum > 0 && <span className="text-amber-700"> · Vatav: {inr(vatavNum)}</span>}
                {amtNum + totalCnAllocated > totalAllocated + 0.01 && <span className="text-muted"> · On-account: {inr(amtNum + totalCnAllocated - totalAllocated)}</span>}
              </div>
              {totalAllocated > amtNum + totalCnAllocated + 0.01 && Math.abs((totalAllocated - amtNum - totalCnAllocated) - vatavNum) > 0.01 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-amber-900">
                  <span>Bill amount &amp; paid amount differ by <b>{inr(totalAllocated - amtNum - totalCnAllocated)}</b> — Want to add in Vatav?</span>
                  <button
                    type="button"
                    onClick={() => setVatav(String(Math.round((totalAllocated - amtNum - totalCnAllocated) * 100) / 100))}
                    className="rounded-md bg-amber-600 px-2 py-0.5 font-bold text-white hover:bg-amber-700"
                  >
                    Yes, add {inr(totalAllocated - amtNum - totalCnAllocated)} to Vatav
                  </button>
                </div>
              )}
            </div>

            {cns && cns.some((c) => cnAvailOf(c, prevCnMap).avail > 0.01 || (cnAllocs[c.id] ?? 0) > 0) && (
              <div className="mt-2.5 border-t border-line pt-2.5">
                <div className="mb-1.5 flex items-center justify-between text-[11px] font-extrabold tracking-wide text-violet-700 uppercase">
                  <span>Credit Notes · Sale Return (CN Setup)</span>
                  {totalCnAllocated > 0 && <span className="font-bold">Adjusted: {inr(totalCnAllocated)}</span>}
                </div>
                <div className="max-h-40 overflow-auto rounded-lg border border-violet-200 bg-white">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-violet-100 bg-violet-50/70 text-left text-violet-900">
                        <th className="px-2 py-1"></th>
                        <th className="px-2 py-1">CN No</th>
                        <th className="px-2 py-1">Date</th>
                        <th className="px-2 py-1">Type</th>
                        <th className="px-2 py-1 text-right">CN Bal</th>
                        <th className="px-2 py-1 text-right">Adjust ₹</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-violet-50">
                      {cns.filter((c) => cnAvailOf(c, prevCnMap).avail > 0.01 || (cnAllocs[c.id] ?? 0) > 0).map((c) => {
                        const { avail } = cnAvailOf(c, prevCnMap);
                        const picked = cnAllocs[c.id] ?? 0;
                        return (
                          <tr key={c.id} className={clsx("transition-colors focus-within:bg-emerald-100/90", picked > 0 && "bg-violet-50/50")}>
                            <td className="px-2 py-1"><input type="checkbox" checked={picked > 0} onChange={() => toggleCn(c)} className="size-3.5 accent-violet-600" /></td>
                            <td className="px-2 py-1 font-bold text-violet-700">{c.billNo || `#${c.orderNo}`}</td>
                            <td className="px-2 py-1 text-muted">{fmtDate(c.billedAt ?? c.billDate ?? c.createdAt)}</td>
                            <td className="px-2 py-1 capitalize text-muted">{c.returnType || "return"}</td>
                            <td className="px-2 py-1 text-right font-semibold text-emerald-700 tabular-nums">{inr(avail)}</td>
                            <td className="px-2 py-1 text-right">
                              <input
                                type="number"
                                min={0}
                                max={avail}
                                step="0.01"
                                value={picked || ""}
                                placeholder="0"
                                onChange={(e) => setCnAmt(c.id, Number(e.target.value), avail)}
                                className="w-24 rounded border border-line px-2 py-1 text-right font-bold tabular-nums outline-none focus:border-violet-400"
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {err && <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">{err}</div>}
          <div className="flex gap-2 border-t border-line pt-3">
            <button type="button" disabled={busy} onClick={del} className="btn-danger"><Trash2 className="size-4" /> Delete</button>
            <button type="button" disabled={busy} onClick={onClose} className="btn-ghost ml-auto">Cancel</button>
            <button disabled={busy} className="btn-primary">Save changes</button>
          </div>
        </form>
      )}
    </Modal>
  );
}

// =========================================================== Outstanding
export function Outstanding() {
  const { selectedFy, isClosedView } = useFy();
  const { data, error, refresh } = useCollection("parties");
  const yeBalancesQ = useCollection("yearEndBalances");
  const notificationsQ = useCollection("notifications");
  const colReqsQ = useCollection("paymentCollectionRequests");
  const pendingPaysQ = useCollection("payments");
  const usersQ = useCollection("users");
  const [mr, setMr] = useState<string | null>(null);
  const [selectedParty, setSelectedParty] = useState<Doc | null>(null);
  const [partyBills, setPartyBills] = useState<Doc[] | null>(null);
  const [partyCns, setPartyCns] = useState<Doc[]>([]);
  const [partyReturns, setPartyReturns] = useState<Doc[]>([]);
  const [payOpen, setPayOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [remParty, setRemParty] = useState<Doc | null>(null);
  const [remMrId, setRemMrId] = useState("");
  const [remAmount, setRemAmount] = useState("");
  const [remNote, setRemNote] = useState("");
  const [remBusy, setRemBusy] = useState(false);

  const mrUsers = useMemo(
    () => (usersQ.data ?? []).filter((u) => u.active !== false).sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? ""))),
    [usersQ.data],
  );

  const activeRemByParty = useMemo(() => {
    const m = new Map<string, Doc[]>();
    for (const n of notificationsQ.data ?? []) {
      if (n.type !== "payment_reminder" || n.resolved === true || !n.partyId) continue;
      const pid = String(n.partyId);
      const list = m.get(pid) ?? [];
      list.push(n);
      m.set(pid, list);
    }
    return m;
  }, [notificationsQ.data]);

  const pendingReqByParty = useMemo(() => {
    const m = new Map<string, { reqs: Doc[]; pays: Doc[] }>();
    for (const r of colReqsQ.data ?? []) {
      if ((r.status === "requested" || r.status === "pending_approval") && r.partyId) {
        const pid = String(r.partyId);
        const cur = m.get(pid) ?? { reqs: [], pays: [] };
        cur.reqs.push(r);
        m.set(pid, cur);
      }
    }
    for (const p of pendingPaysQ.data ?? []) {
      if (p.approval === "pending" && p.partyId) {
        const pid = String(p.partyId);
        const cur = m.get(pid) ?? { reqs: [], pays: [] };
        cur.pays.push(p);
        m.set(pid, cur);
      }
    }
    return m;
  }, [colReqsQ.data, pendingPaysQ.data]);

  const openRemindModal = (p: Doc) => {
    const matched =
      mrUsers.find((u) => u.id === p.mrId) ??
      mrUsers.find((u) => String(u.name ?? "").trim().toLowerCase() === String(p.mrName ?? "").trim().toLowerCase()) ??
      mrUsers[0];
    setRemParty(p);
    setRemMrId(String(p.mrId || matched?.id || ""));
    setRemAmount(String(Math.round((Number(p.outstanding) || 0) * 100) / 100));
    setRemNote("");
  };

  const sendMrReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!remParty || !remMrId) return;
    const mrUser = mrUsers.find((u) => u.id === remMrId);
    const mrName = String(mrUser?.name || remParty.mrName || "MR");
    const amt = Math.max(0, Number(remAmount) || 0);
    setRemBusy(true);
    try {
      const existing = activeRemByParty.get(remParty.id) ?? [];
      if (existing.length > 0) {
        await Promise.all(
          existing.map((n) =>
            updateDoc(doc(db, "notifications", n.id), {
              resolved: true,
              read: true,
              resolvedAt: serverTimestamp(),
              resolvedBy: "Replaced by new reminder",
            }),
          ),
        );
      }
      const baseMsg = `Collect payment of ${inr(amt)} from ${String(remParty.name ?? "")}${remParty.areaName ? ` (${remParty.areaName})` : ""}. Active until payment approved.`;
      await addDoc(collection(db, "notifications"), {
        userId: remMrId,
        userName: mrName,
        type: "payment_reminder",
        partyId: remParty.id,
        partyName: String(remParty.name ?? ""),
        areaName: String(remParty.areaName ?? ""),
        total: amt,
        amount: amt,
        title: `Collect payment · ${String(remParty.name ?? "")}`,
        message: remNote.trim() ? `${remNote.trim()} · ${baseMsg}` : baseMsg,
        read: false,
        resolved: false,
        createdAt: serverTimestamp(),
        createdBy: "Admin",
      });
      setRemParty(null);
      setToast(`Payment reminder sent to ${mrName}`);
      notificationsQ.refresh();
    } catch (err) {
      setToast(err instanceof Error ? err.message : String(err));
    } finally {
      setRemBusy(false);
    }
  };

  const clearPartyReminders = async (partyId: string) => {
    const existing = activeRemByParty.get(partyId) ?? [];
    if (!existing.length) return;
    await Promise.all(
      existing.map((n) =>
        updateDoc(doc(db, "notifications", n.id), {
          resolved: true,
          read: true,
          resolvedAt: serverTimestamp(),
          resolvedBy: "Admin cleared",
        }),
      ),
    );
    setToast("Payment reminder cleared");
    notificationsQ.refresh();
  };

  const prevBalByParty = useMemo(() => {
    const code = selectedFy.prevFyCode;
    const m = new Map<string, Doc>();
    if (!code) return m;
    (yeBalancesQ.data ?? []).forEach((b) => {
      if (b.fyCode === code && b.kind === "party") m.set(String(b.entityId), b);
    });
    return m;
  }, [yeBalancesQ.data, selectedFy.prevFyCode]);

  const closedBalRows = useMemo(() => {
    if (!isClosedView) return [];
    const partyMeta = new Map((data ?? []).map((p) => [p.id, p]));
    return (yeBalancesQ.data ?? [])
      .filter((b) => b.fyCode === selectedFy.code && b.kind === "party" && Number(b.closingBalance) > 0.01)
      .map((b) => {
        const meta = partyMeta.get(String(b.entityId));
        return {
          id: String(b.entityId),
          name: String(b.entityName || meta?.name || b.entityId),
          mobile: String(meta?.mobile || ""),
          areaName: String(b.areaName || meta?.areaName || ""),
          mrName: String(b.mrName || meta?.mrName || ""),
          lastOrderAt: meta?.lastOrderAt,
          creditLimit: Number(meta?.creditLimit) || 0,
          outstanding: Number(b.closingBalance) || 0,
          openBills: Array.isArray(b.openBills) ? b.openBills : [],
        } as Doc;
      });
  }, [isClosedView, yeBalancesQ.data, selectedFy.code, data]);

  useEffect(() => {
    if (!selectedParty) { setPartyBills(null); setPartyCns([]); setPartyReturns([]); return; }
    if (isClosedView) {
      const snapBills = ((selectedParty.openBills ?? []) as Array<Record<string, unknown>>).map((b) => ({
        id: String(b.billId || b.billNo),
        billNo: b.billNo,
        dateKey: b.dateKey,
        createdAt: b.dateKey,
        total: b.total,
        paidAmount: b.paid,
        _snapDue: b.due,
        mrName: selectedParty.mrName,
      })) as Doc[];
      setPartyBills(snapBills);
      setPartyCns([]);
      setPartyReturns([]);
      return;
    }
    let alive = true;
    setPartyBills(null);
    setPartyCns([]);
    setPartyReturns([]);
    Promise.all([
      fetchAccountBills("party", selectedParty.id, String(selectedParty.name ?? ""), String(selectedParty.areaName ?? "")),
      fetchAvailableCNs("party", selectedParty.id, String(selectedParty.name ?? ""), String(selectedParty.areaName ?? "")).catch(() => [] as Doc[]),
      fetchPartySaleReturns(selectedParty.id, String(selectedParty.name ?? ""), String(selectedParty.areaName ?? "")).catch(() => [] as Doc[]),
    ])
      .then(([rows, cnRows, retRows]) => {
        if (!alive) return;
        setPartyBills(rows);
        setPartyCns(cnRows.filter((c) => cnAvailOf(c).avail > 0.01));
        setPartyReturns(retRows);
      })
      .catch(() => { if (alive) { setPartyBills([]); setPartyCns([]); setPartyReturns([]); } });
    return () => { alive = false; };
  }, [selectedParty, isClosedView]);

  const pendingBillRows = useMemo(() => {
    if (!partyBills || !selectedParty) return [];
    if (isClosedView) {
      return partyBills.map((b) => ({
        bill: b,
        total: Number(b.total) || 0,
        paidOther: Number(b.paidAmount) || 0,
        due: Number(b._snapDue ?? b.total) || 0,
      }));
    }
    const dueMap = computeEffectiveBillDues(partyBills, new Map(), Number(selectedParty.outstanding) || 0);
    return [...partyBills]
      .map((b) => ({ bill: b, ...(dueMap.get(b.id) ?? { total: Number(b.total) || 0, paidOther: 0, due: Number(b.total) || 0 }) }))
      .filter((x) => x.due > 0.01)
      .reverse();
  }, [partyBills, selectedParty, isClosedView]);
  const due = useMemo(
    () => (isClosedView ? closedBalRows : (data ?? []).filter((p) => p.active !== false && Number(p.outstanding) > 0)),
    [isClosedView, closedBalRows, data],
  );
  const groups = useMemo(() => {
    const m = new Map<string, { name: string; total: number; count: number }>();
    for (const p of due) {
      const k = p.mrName || "Unassigned";
      const g = m.get(k) ?? { name: k, total: 0, count: 0 };
      g.total += Number(p.outstanding);
      g.count++;
      m.set(k, g);
    }
    return [...m.values()].sort((a, b) => b.total - a.total);
  }, [due]);
  const total = groups.reduce((s, g) => s + g.total, 0);
  const daysSince = (p: Doc) => { const d = toDate(p.lastOrderAt); return d ? Math.floor((Date.now() - d.getTime()) / 864e5) : null; };
  const rows = mr ? due.filter((p) => (p.mrName || "Unassigned") === mr) : due;

  const sharePartyReminder = async (p: Doc, cachedRows?: Array<{ bill: Doc; due: number }>) => {
    let billRows = cachedRows;
    if (!billRows) {
      const rows = await fetchAccountBills("party", p.id, String(p.name ?? ""), String(p.areaName ?? "")).catch(() => [] as Doc[]);
      const dueMap = computeEffectiveBillDues(rows, new Map(), Number(p.outstanding) || 0);
      billRows = [...rows]
        .map((b) => ({ bill: b, due: dueMap.get(b.id)?.due ?? (Number(b.total) || 0) }))
        .filter((x) => x.due > 0.01)
        .reverse();
    }
    const text = buildOutstandingWhatsAppText({
      partyName: String(p.name ?? ""),
      outstanding: Number(p.outstanding) || 0,
      bills: billRows.map((x) => ({
        billNo: String(x.bill.billNo || `#${x.bill.orderNo}`),
        date: x.bill.billedAt ?? x.bill.billDate ?? x.bill.createdAt,
        due: x.due,
      })),
    });
    window.open(whatsappUrl(p.mobile, text), "_blank", "noopener,noreferrer");
  };

  const cols: Column<Doc>[] = [
    {
      key: "name",
      label: "Party",
      render: (p) => {
        const pend = pendingReqByParty.get(p.id);
        return (
          <div>
            <div className="font-semibold">{p.name}</div>
            <div className="text-xs text-muted">{p.mobile}</div>
            {pend && (pend.reqs.length > 0 || pend.pays.length > 0) && (
              <div className="mt-0.5 flex flex-wrap gap-1">
                <Badge color="amber">Payment request pending</Badge>
              </div>
            )}
          </div>
        );
      },
    },
    { key: "areaName", label: "Area" },
    { key: "mrName", label: "Salesman" },
    { key: "lastOrderAt", label: "Last bill", value: (p) => toDate(p.lastOrderAt)?.getTime() ?? 0, render: (p) => fmtDate(p.lastOrderAt) },
    { key: "age", label: "Days since bill", align: "center", value: (p) => daysSince(p) ?? 9999,
      render: (p) => { const d = daysSince(p); return d == null ? "—" : <Badge color={d > 90 ? "red" : d > 45 ? "amber" : "green"}>{d} d</Badge>; } },
    { key: "creditLimit", label: "Credit limit", align: "right", value: (p) => Number(p.creditLimit) || 0, render: (p) => (p.creditLimit ? inr(p.creditLimit) : "—") },
    {
      key: "openingBf",
      label: selectedFy.prevFyCode ? `Opening B/F (${selectedFy.prevFyCode})` : "Opening B/F",
      align: "right",
      value: (p) => Number(prevBalByParty.get(p.id)?.closingBalance ?? 0),
      render: (p) => {
        const bf = Number(prevBalByParty.get(p.id)?.closingBalance ?? 0);
        return bf > 0.01 ? <Badge color="amber">{inr(bf)}</Badge> : <span className="text-muted">—</span>;
      },
    },
    { key: "outstanding", label: isClosedView ? "Closing Due (31/03)" : "Outstanding", align: "right", value: (p) => Number(p.outstanding), render: (p) => <b className="text-rose-600">{inr(p.outstanding)}</b> },
    { key: "actions", label: "", align: "right", render: (p) => {
      const activeRems = activeRemByParty.get(p.id) ?? [];
      return (
        <div className="flex items-center justify-end gap-1.5">
          {!isClosedView && (
            <button
              type="button"
              title={activeRems.length ? `Reminded ${activeRems[0].userName || p.mrName || "MR"} (waiting approval)` : "Send payment reminder notification to MR"}
              className={clsx(
                "inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold transition",
                activeRems.length
                  ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                  : "border-violet-200 text-violet-700 hover:bg-violet-50",
              )}
              onClick={(e) => { e.stopPropagation(); openRemindModal(p); }}
            >
              <BellRing className="size-3.5" />
              {activeRems.length > 0 && <span>Reminded</span>}
            </button>
          )}
          <button type="button" title="Share payment reminder on WhatsApp" className="rounded-lg border border-emerald-200 p-1.5 text-emerald-700 hover:bg-emerald-50"
            onClick={(e) => { e.stopPropagation(); sharePartyReminder(p); }}>
            <MessageCircle className="size-3.5" />
          </button>
        </div>
      );
    } },
  ];

  return (
    <>
      <PageHeader title="Outstanding" icon={Wallet} tone="rose" subtitle={`${inr(total)} receivable from ${num(due.length)} parties`} />
      {error && <ErrorBox error={error} />}
      <PendingPaymentApprovals filterKind="party" showRequestsOnly onChanged={() => { refresh(); colReqsQ.refresh(); pendingPaysQ.refresh(); notificationsQ.refresh(); }} onMessage={(m) => { setToast(m); refresh(); colReqsQ.refresh(); pendingPaysQ.refresh(); }} />
      <Card className="mb-3 p-3">
        <div className="mb-2 text-xs font-bold uppercase tracking-wider text-muted">By salesman <span className="font-medium normal-case">— click to filter</span></div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5">
          {groups.map((g, i) => (
            <motion.button key={g.name} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.02 }} onClick={() => setMr(mr === g.name ? null : g.name)}
              className={clsx("flex w-full items-center gap-2.5 rounded-xl p-2 text-left transition", mr === g.name ? "bg-rose-50 ring-1 ring-rose-300" : "bg-slate-50/70 hover:bg-slate-100")}>
              <Avatar name={g.name} size={32} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-bold">{g.name}</div>
                <div className="text-[11px] text-muted">{g.count} parties</div>
              </div>
              <div className="text-sm font-extrabold text-rose-600 tabular-nums">{inrShort(g.total)}</div>
            </motion.button>
          ))}
        </div>
      </Card>
      <DataTable rows={data ? rows : null} columns={cols} onRowClick={setSelectedParty} exportName="outstanding" initialSort={{ key: "outstanding", dir: "desc" }} searchPlaceholder="Search party, area…"
        toolbar={mr && <button className="btn-ghost" onClick={() => setMr(null)}>Salesman: {mr} ✕</button>}
        footer={(r) => <span className="font-semibold text-ink">Total {inr(r.reduce((s, p) => s + Number(p.outstanding), 0))}</span>} />
      <Drawer
        open={!!selectedParty}
        onClose={() => setSelectedParty(null)}
        width={760}
        title={selectedParty ? `Pending bills · ${selectedParty.name}` : ""}
        subtitle={selectedParty && `${selectedParty.areaName || "—"} · Salesman: ${selectedParty.mrName || "Unassigned"}`}
      >
        {selectedParty && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-xl bg-rose-50 p-3">
                <div className="text-xs text-rose-700">Total outstanding</div>
                <div className="text-lg font-extrabold text-rose-700">{inr(selectedParty.outstanding)}</div>
              </div>
              <div className="rounded-xl bg-slate-50 p-3">
                <div className="text-xs text-muted">Pending bills</div>
                <div className="text-lg font-extrabold">{partyBills === null ? "…" : pendingBillRows.length}</div>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
                {!isClosedView && (
                  <button type="button" className="btn-ghost border border-amber-200 bg-amber-50/70 text-amber-800 hover:bg-amber-100" onClick={() => openRemindModal(selectedParty)}>
                    <BellRing className="size-4" /> Remind MR
                  </button>
                )}
                <button type="button" className="btn-ghost border border-emerald-200 text-emerald-700 hover:bg-emerald-50" onClick={() => sharePartyReminder(selectedParty, pendingBillRows)}>
                  <MessageCircle className="size-4" /> WhatsApp
                </button>
                <button type="button" className="btn-primary" onClick={() => setPayOpen(true)}>
                  <HandCoins className="size-4" /> Receive payment
                </button>
              </div>
            </div>
            {(pendingReqByParty.get(selectedParty.id)?.reqs.length ?? 0) > 0 && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                <span className="font-extrabold">Payment request pending: </span>
                {pendingReqByParty.get(selectedParty.id)!.reqs.map((r) => `${r.fromMrName || "MR"} → ${r.toMrName || "MR"} (${inr(r.amount)} · ${r.status === "pending_approval" ? "Awaiting Admin Approval" : "Awaiting MR Collection"})`).join(" · ")}
              </div>
            )}
            {(activeRemByParty.get(selectedParty.id)?.length ?? 0) > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-950">
                <div>
                  <span className="font-extrabold">MR Payment Reminder Active: </span>
                  Sent to <b>{activeRemByParty.get(selectedParty.id)![0].userName || selectedParty.mrName || "MR"}</b>
                  {" "}({inr(activeRemByParty.get(selectedParty.id)![0].total)}) — stays visible in MR App until payment is approved.
                </div>
                <button type="button" onClick={() => clearPartyReminders(selectedParty.id)} className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 font-bold text-amber-900 hover:bg-amber-100">
                  Clear reminder
                </button>
              </div>
            )}
            {partyCns.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-200 bg-violet-50/70 px-3 py-2 text-xs text-violet-950">
                <div>
                  <span className="font-extrabold">Open Credit Notes ({partyCns.length}): </span>
                  {partyCns.map((c) => `${c.billNo || `#${c.orderNo}`} (${inr(cnAvailOf(c).avail)})`).join(" · ")}
                  <span className="ml-1 text-violet-700">— Select manually inside Receive payment (not auto-deducted)</span>
                </div>
                <button type="button" onClick={() => setPayOpen(true)} className="rounded-lg bg-violet-600 px-2.5 py-1 font-bold text-white hover:bg-violet-700">
                  Adjust CN
                </button>
              </div>
            )}
            {partyReturns.length > 0 && (
              <div className="rounded-xl border border-violet-200 bg-violet-50/70 px-3 py-2 text-xs text-violet-950">
                <div className="flex items-center justify-between font-extrabold">
                  <span>Sale Returns ({partyReturns.length})</span>
                  <span>-{inr(partyReturns.reduce((s, r) => s + Math.abs(Number(r.total) || 0), 0))}</span>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {partyReturns.map((r) => (
                    <Badge key={r.id} color="violet">
                      {fmtDate(r.billedAt ?? r.billDate ?? r.createdAt)} · {r.billNo || `#${r.orderNo}`} · -{inr(Math.abs(Number(r.total) || 0))}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
            {partyBills === null ? (
              <div className="shimmer h-32 rounded-xl" />
            ) : pendingBillRows.length === 0 ? (
              <div className="rounded-xl border border-line bg-slate-50 p-6 text-center text-sm text-muted">
                No unpaid bill records found — outstanding balance ({inr(selectedParty.outstanding)}) is on-account.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-line bg-white">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line bg-slate-50 text-left text-xs text-muted">
                      <th className="px-3 py-2">Bill No</th>
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">Salesman</th>
                      <th className="px-3 py-2 text-right">Bill Amt</th>
                      <th className="px-3 py-2 text-right">Paid</th>
                      <th className="px-3 py-2 text-right">Pending Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pendingBillRows.map(({ bill: b, total: bTot, paidOther, due: bDue }) => (
                      <tr key={b.id}>
                        <td className="px-3 py-2 font-bold text-brand-700">
                          <div className="flex items-center gap-1.5">
                            <span>{b.billNo || `#${b.orderNo}`}</span>
                            {String(b.dateKey || "") < selectedFy.startKey && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">Prev FY</span>
                            )}
                            {!String(b.source ?? "").startsWith("NeoSoft") && <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">New</span>}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-muted">{fmtDate(b.billedAt ?? b.billDate ?? b.createdAt)}</td>
                        <td className="px-3 py-2">{b.mrName || "—"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{inr(bTot)}</td>
                        <td className="px-3 py-2 text-right text-muted tabular-nums">{paidOther > 0 ? inr(paidOther) : "—"}</td>
                        <td className="px-3 py-2 text-right font-extrabold text-rose-600 tabular-nums">{inr(bDue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Drawer>
      <BillPaymentModal
        open={payOpen}
        mode="party"
        accountId={selectedParty?.id}
        onClose={() => setPayOpen(false)}
        onDone={(m) => { setPayOpen(false); setSelectedParty(null); setToast(m); refresh(); notificationsQ.refresh(); }}
      />
      <Modal
        open={!!remParty}
        onClose={() => setRemParty(null)}
        width={480}
        title={remParty ? `Send Payment Reminder · ${remParty.name}` : "Send Payment Reminder"}
        subtitle="MR will keep seeing this notification until payment is approved"
      >
        {remParty && (
          <form onSubmit={sendMrReminder} className="space-y-3">
            <label className="block">
              <span className="label">Notify MR / Salesman *</span>
              <select className="input" value={remMrId} onChange={(e) => setRemMrId(e.target.value)} required>
                <option value="">Select MR…</option>
                {mrUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} {u.role === "admin" ? "(Admin)" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="label">Collection Amount ₹ *</span>
              <input type="number" step="0.01" min={0} className="input font-bold" value={remAmount} onChange={(e) => setRemAmount(e.target.value)} required />
            </label>
            <label className="block">
              <span className="label">Note for MR (optional)</span>
              <input className="input" value={remNote} onChange={(e) => setRemNote(e.target.value)} placeholder="e.g. Urgent collection today…" />
            </label>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button type="button" className="btn-ghost" onClick={() => setRemParty(null)}>Cancel</button>
              <button type="submit" disabled={remBusy || !remMrId} className="btn-primary">
                <BellRing className="size-4" /> {remBusy ? "Sending…" : "Send Reminder to MR"}
              </button>
            </div>
          </form>
        )}
      </Modal>
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}
