import clsx from "clsx";
import { CheckCircle2, ClipboardCheck, Eye, MessageCircle, Printer, Receipt, Truck, UserCheck, X } from "lucide-react";
import { useMemo, useState } from "react";

import { DataTable, DateRange, type Column } from "../components/DataTable";
import { useForms } from "../components/Forms";
import { OrderDetailDrawer } from "../components/OrderDetailDrawer";
import { Badge, Card, ErrorBox, FLOW_LABEL, PageHeader, StatCard, Toast } from "../components/ui";
import { api } from "../firebase";
import { byId, notifyChanged, useCollection, useRange, type Doc } from "../lib/data";
import { fmtDateTime, inrShort } from "../lib/format";
import { printInvoice, shareInvoicePdf } from "../lib/invoice";

const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const monthStart = () => {
  const d = new Date();
  return iso(new Date(d.getFullYear(), d.getMonth(), 1));
};

type DeliveryTab = "select" | "pending" | "in_transit" | "delivered";
const SOLD_STATUSES = new Set(["billed", "ready", "dispatched", "delivered"]);

export function DeliveryReport() {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(iso(new Date()));
  const [tab, setTab] = useState<DeliveryTab>("select");
  const [personFilter, setPersonFilter] = useState("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkMrId, setBulkMrId] = useState("");
  const [bulkTransport, setBulkTransport] = useState("");
  const [bulkLrNo, setBulkLrNo] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);
  const [openOrder, setOpenOrder] = useState<Doc | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const { data, error, refresh } = useRange("orders", "createdAt", from, to);
  const usersQ = useCollection("users");
  const partiesQ = useCollection("parties");
  const printedQ = useCollection("printedBills");
  const pMap = useMemo(() => byId(partiesQ.data), [partiesQ.data]);
  const printedIds = useMemo(() => new Set((printedQ.data ?? []).map((d) => String(d.id))), [printedQ.data]);
  const isPrinted = (o: Doc) => o.source === "NeoSoft invoice" || printedIds.has(o.id);
  const { open: openForm } = useForms();

  const salesmen = useMemo(
    () =>
      (usersQ.data ?? [])
        .filter((u) => u.active !== false && (u.role === "mr" || u.role === "manager"))
        .sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? ""))),
    [usersQ.data],
  );

  const billedInvoices = useMemo(
    () => (data ?? []).filter((o) => !o.isReturn && SOLD_STATUSES.has(String(o.status))),
    [data],
  );

  const selectRows = useMemo(
    () => billedInvoices.filter((o) => !o.deliveryMrId && o.status !== "dispatched" && o.status !== "delivered"),
    [billedInvoices],
  );
  const pendingRows = useMemo(
    () => billedInvoices.filter((o) => !!o.deliveryMrId && o.status !== "dispatched" && o.status !== "delivered"),
    [billedInvoices],
  );
  const inTransitRows = useMemo(
    () => billedInvoices.filter((o) => o.status === "dispatched"),
    [billedInvoices],
  );
  const deliveredRows = useMemo(
    () => billedInvoices.filter((o) => o.status === "delivered"),
    [billedInvoices],
  );

  const visibleRows = useMemo(() => {
    const base =
      tab === "select"
        ? selectRows
        : tab === "pending"
          ? pendingRows
          : tab === "in_transit"
            ? inTransitRows
            : deliveredRows;
    if (tab === "select" || personFilter === "all") return base;
    return base.filter((o) => String(o.deliveryMrId ?? "") === personFilter);
  }, [tab, selectRows, pendingRows, inTransitRows, deliveredRows, personFilter]);

  const switchTab = (next: DeliveryTab) => {
    setTab(next);
    setSelectedIds(new Set());
    if (next === "select") setPersonFilter("all");
  };

  const assignPerson = async (o: Doc, nextMrId: string) => {
    if (nextMrId === String(o.deliveryMrId ?? "")) return;
    const mr = salesmen.find((u) => u.id === nextMrId);
    setRowBusyId(o.id);
    try {
      await api("setOrderStatus", {
        orderId: o.id,
        status: o.status,
        deliveryMrId: nextMrId,
        deliveryMrName: mr?.name ?? "",
      });
      notifyChanged("orders");
      refresh();
      setToast(nextMrId ? `${o.billNo || `#${o.orderNo}`} → assigned to ${mr?.name ?? "delivery person"} ✓` : `Cleared delivery assignment for ${o.billNo || `#${o.orderNo}`}`);
    } catch (e: unknown) {
      setToast(e instanceof Error ? e.message : String(e));
    } finally {
      setRowBusyId(null);
    }
  };

  const setRowStatus = async (o: Doc, nextStatus: "dispatched" | "delivered") => {
    setRowBusyId(o.id);
    try {
      await api("setOrderStatus", { orderId: o.id, status: nextStatus });
      notifyChanged("orders");
      refresh();
      setToast(`${o.billNo || `#${o.orderNo}`} marked ${nextStatus === "dispatched" ? "Dispatched" : "Delivered"} ✓`);
    } catch (e: unknown) {
      setToast(e instanceof Error ? e.message : String(e));
    } finally {
      setRowBusyId(null);
    }
  };

  const runBulkAction = async (pendingTarget: "dispatched" | "delivered" = "delivered") => {
    const targets = visibleRows.filter((o) => selectedIds.has(o.id));
    if (!targets.length) return;
    if (tab === "select" && !bulkMrId) {
      setToast("Select a delivery person first.");
      return;
    }
    const mr = salesmen.find((u) => u.id === bulkMrId);
    setBulkBusy(true);
    let ok = 0;
    const failed: string[] = [];
    for (let i = 0; i < targets.length; i += 5) {
      const chunk = targets.slice(i, i + 5);
      await Promise.all(
        chunk.map(async (o) => {
          try {
            if (tab === "select") {
              await api("setOrderStatus", {
                orderId: o.id,
                status: o.status,
                deliveryMrId: bulkMrId,
                deliveryMrName: mr?.name ?? "",
              });
            } else if (tab === "pending" || tab === "in_transit") {
              const targetStatus = tab === "pending" ? "dispatched" : pendingTarget;
              await api("setOrderStatus", {
                orderId: o.id,
                status: targetStatus,
                ...(targetStatus === "dispatched" && bulkTransport.trim() ? { transport: bulkTransport.trim() } : {}),
                ...(targetStatus === "dispatched" && bulkLrNo.trim() ? { lrNo: bulkLrNo.trim() } : {}),
              });
            }
            ok += 1;
          } catch (e: unknown) {
            failed.push(`${o.billNo || `#${o.orderNo}`}: ${e instanceof Error ? e.message : String(e)}`);
          }
        }),
      );
    }
    setBulkBusy(false);
    setSelectedIds(new Set());
    setBulkTransport("");
    setBulkLrNo("");
    notifyChanged("orders");
    refresh();
    if (tab === "select") {
      setToast(failed.length ? `Assigned ${ok}/${targets.length}: ${failed[0]}` : `Assigned ${ok} invoices to ${mr?.name ?? ""} → moved to Pending delivery ✓`);
    } else if (tab === "pending") {
      setToast(failed.length ? `Dispatched ${ok}/${targets.length}: ${failed[0]}` : `Marked ${ok} invoices Dispatched → moved to In transit ✓`);
    } else {
      setToast(failed.length ? `Delivered ${ok}/${targets.length}: ${failed[0]}` : `Marked ${ok} invoices Delivered ✓`);
    }
  };

  const toggleSelect = (o: Doc) =>
    setSelectedIds((cur) => {
      const next = new Set(cur);
      if (next.has(o.id)) next.delete(o.id);
      else next.add(o.id);
      return next;
    });

  const toggleSelectAll = (rows: Doc[], checked: boolean) =>
    setSelectedIds((cur) => {
      const next = new Set(cur);
      for (const r of rows) {
        if (checked) next.add(r.id);
        else next.delete(r.id);
      }
      return next;
    });

  const cols: Column<Doc>[] = [
    { key: "billNo", label: "Bill No", value: (o) => o.billNo || `#${o.orderNo}`, render: (o) => <span className="font-bold text-brand-700">{o.billNo || `#${o.orderNo}`}</span> },
    { key: "billedAt", label: "Bill Date", value: (o) => o.billedAt || o.createdAt, render: (o) => fmtDateTime(o.billedAt || o.createdAt) },
    {
      key: "partyName",
      label: "Party",
      render: (o) => (
        <span>
          <span className="font-semibold">{o.partyName}</span>
          {o.areaName ? <span className="ml-1 text-xs text-muted">({o.areaName})</span> : null}
        </span>
      ),
    },
    { key: "mrName", label: "Booked By", value: (o) => String(pMap.get(o.partyId)?.mrName || o.mrName || "") },
    { key: "items", label: "Items", align: "center", value: (o) => o.items?.length ?? 0 },
    { key: "total", label: "Amount", align: "right", value: (o) => Math.round(Number(o.total) || 0), render: (o) => <span className="font-bold tabular-nums">{inrShort(Math.round(Number(o.total) || 0))}</span> },
    ...(tab === "select"
      ? [
          {
            key: "assignPerson",
            label: "Select Delivery Person",
            value: (o: Doc) => o.deliveryMrName || "",
            render: (o: Doc) => (
              <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                <select
                  aria-label={`Select delivery person for ${o.billNo || `#${o.orderNo}`}`}
                  disabled={rowBusyId === o.id}
                  value={String(o.deliveryMrId ?? "")}
                  onChange={(e) => assignPerson(o, e.target.value)}
                  className="h-8 rounded-lg border border-brand-300 bg-brand-50/50 px-2 text-xs font-bold text-ink outline-none focus:border-brand-500 disabled:opacity-50"
                >
                  <option value="">— Select person —</option>
                  {salesmen.map((u) => (
                    <option key={u.id} value={u.id}>{u.name}</option>
                  ))}
                </select>
              </div>
            ),
          },
        ]
      : [
          {
            key: "deliveryMrName",
            label: "Delivery Person",
            value: (o: Doc) => o.deliveryMrName || "",
            render: (o: Doc) =>
              tab === "pending" ? (
                <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                  <select
                    aria-label={`Change delivery person for ${o.billNo || `#${o.orderNo}`}`}
                    disabled={rowBusyId === o.id}
                    value={String(o.deliveryMrId ?? "")}
                    onChange={(e) => assignPerson(o, e.target.value)}
                    className="h-8 rounded-lg border border-emerald-300 bg-emerald-50 px-2 text-xs font-bold text-emerald-900 outline-none disabled:opacity-50"
                  >
                    <option value="">None (Back to Select)</option>
                    {salesmen.map((u) => (
                      <option key={u.id} value={u.id}>{u.name}</option>
                    ))}
                  </select>
                </div>
              ) : (
                <Badge color="green">{o.deliveryMrName || "—"}</Badge>
              ),
          },
        ]),
    ...(tab === "delivered"
      ? [
          {
            key: "deliveredAt",
            label: "Delivered At",
            value: (o: Doc) => o.deliveredAt || o.statusAt || o.createdAt,
            render: (o: Doc) => fmtDateTime(o.deliveredAt || o.statusAt || o.createdAt),
          },
        ]
      : [
          {
            key: "status",
            label: "Stage",
            value: (o: Doc) => o.status,
            render: (o: Doc) => (
              <Badge color={o.status === "dispatched" ? "amber" : o.status === "ready" ? "blue" : "gray"}>
                {FLOW_LABEL[o.status] ?? o.status}
              </Badge>
            ),
          },
        ]),
    {
      key: "actions",
      label: "Actions",
      value: () => "",
      render: (o) => (
        <div className="flex flex-nowrap items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          {tab === "pending" && (
            <button
              type="button"
              disabled={rowBusyId === o.id}
              onClick={() => setRowStatus(o, "dispatched")}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-sky-300 bg-sky-50 px-2 text-xs font-bold text-sky-800 hover:bg-sky-100 disabled:opacity-50"
              title="Mark dispatched"
            >
              <Truck className="size-3.5" /> Dispatch
            </button>
          )}
          {tab === "in_transit" && (
            <button
              type="button"
              disabled={rowBusyId === o.id}
              onClick={() => setRowStatus(o, "delivered")}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
              title="Mark delivered"
            >
              <CheckCircle2 className="size-3.5" /> Delivered
            </button>
          )}
          <button
            type="button"
            onClick={() => setOpenOrder(o)}
            className="grid size-7 place-items-center rounded-lg border border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100"
            title="View order history & products"
            aria-label="View order history & products"
          >
            <Eye className="size-3.5" />
          </button>
          {!isPrinted(o) && (
            <button
              type="button"
              onClick={() => printInvoice(o).catch((e) => setToast(String(e?.message ?? e)))}
              className="grid size-7 place-items-center rounded-lg border border-line bg-white text-ink hover:bg-slate-50"
              title="Print PDF"
            >
              <Printer className="size-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              shareInvoicePdf(o, pMap.get(o.partyId), true)
                .then((m) => setToast(m === "shared" ? "Invoice PDF shared ✓" : "Invoice PDF downloaded & WhatsApp opened ✓"))
                .catch((e) => setToast(String(e?.message ?? e)))
            }
            className="grid size-7 place-items-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
            title="Share PDF on WhatsApp"
          >
            <MessageCircle className="size-3.5" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Delivery Report"
        icon={Truck}
        subtitle="Assign delivery person to billed invoices, track pending deliveries, and review completed deliveries"
      />

      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-5">
        <StatCard label="Total Invoices" value={billedInvoices.length} icon={Receipt} tone="sky" />
        <StatCard label="Select Delivery" value={selectRows.length} icon={UserCheck} tone="amber" delay={0.05} onClick={() => switchTab("select")} />
        <StatCard label="Pending Delivery" value={pendingRows.length} icon={Truck} tone="violet" delay={0.1} onClick={() => switchTab("pending")} />
        <StatCard label="In Transit" value={inTransitRows.length} icon={Truck} tone="sky" delay={0.12} onClick={() => switchTab("in_transit")} />
        <StatCard label="Delivered" value={deliveredRows.length} icon={ClipboardCheck} tone="emerald" delay={0.15} onClick={() => switchTab("delivered")} />
      </div>

      {/* 4-Stage Tabs */}
      <div className="mb-3 flex flex-wrap gap-2">
        {(
          [
            ["select", `Select delivery (Person) (${selectRows.length})`, UserCheck],
            ["pending", `Pending delivery (${pendingRows.length})`, ClipboardCheck],
            ["in_transit", `In transit (${inTransitRows.length})`, Truck],
            ["delivered", `Delivered (${deliveredRows.length})`, CheckCircle2],
          ] as const
        ).map(([k, label, Icon]) => (
          <button
            key={k}
            type="button"
            onClick={() => switchTab(k)}
            className={clsx(
              "inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-extrabold transition",
              tab === k
                ? "border-brand-500 bg-brand-600 text-white shadow-sm"
                : "border-line bg-white text-slate-600 hover:border-brand-300 hover:text-ink",
            )}
          >
            <Icon className="size-4" />
            {label}
          </button>
        ))}
      </div>

      {error && <ErrorBox error={error} />}

      {selectedIds.size > 0 && tab !== "delivered" && (
        <Card className="mb-3 border-emerald-300 bg-emerald-50/80 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-1 text-xs font-extrabold text-white">
              <Truck className="size-3.5" /> {selectedIds.size} selected
            </span>
            {tab === "select" ? (
              <>
                <select
                  aria-label="Bulk delivery person"
                  value={bulkMrId}
                  onChange={(e) => setBulkMrId(e.target.value)}
                  className="input h-9 w-auto min-w-48 bg-white py-1 text-xs font-semibold"
                >
                  <option value="">— Select delivery person —</option>
                  {salesmen.map((u) => (
                    <option key={u.id} value={u.id}>{u.name}</option>
                  ))}
                </select>
                <button type="button" disabled={bulkBusy || !bulkMrId} onClick={() => runBulkAction()} className="btn-primary h-9 px-3.5 text-xs">
                  {bulkBusy ? <span className="size-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <UserCheck className="size-3.5" />}
                  Assign to Pending Delivery ({selectedIds.size})
                </button>
              </>
            ) : tab === "pending" ? (
              <>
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
                <button type="button" disabled={bulkBusy} onClick={() => runBulkAction("dispatched")} className="btn-primary h-9 px-3.5 text-xs">
                  {bulkBusy ? <span className="size-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <Truck className="size-3.5" />}
                  Dispatch Selected ({selectedIds.size})
                </button>
              </>
            ) : (
              <button type="button" disabled={bulkBusy} onClick={() => runBulkAction("delivered")} className="btn-primary h-9 px-3.5 text-xs">
                {bulkBusy ? <span className="size-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <CheckCircle2 className="size-3.5" />}
                Mark Selected Delivered ({selectedIds.size})
              </button>
            )}
            <button type="button" disabled={bulkBusy} onClick={() => setSelectedIds(new Set())} className="btn-ghost ml-auto h-9 px-2.5 text-xs">
              <X className="size-3.5" /> Clear
            </button>
          </div>
        </Card>
      )}

      <DataTable
        rows={data ? visibleRows : null}
        columns={cols}
        selectedIds={tab !== "delivered" ? selectedIds : undefined}
        onToggleSelect={tab !== "delivered" ? toggleSelect : undefined}
        onToggleSelectAll={tab !== "delivered" ? toggleSelectAll : undefined}
        onRowDoubleClick={(o) => {
          if (String(o.status ?? "pending") === "pending" && !o.billNo) openForm("order", o);
          else setOpenOrder(o);
        }}
        onRowEnter={(o) => {
          if (String(o.status ?? "pending") === "pending" && !o.billNo) openForm("order", o);
          else setOpenOrder(o);
        }}
        exportName={`delivery_report_${tab}_${from}_${to}`}
        searchPlaceholder="Search bill no, party, area, person…"
        initialSort={{ key: "billedAt", dir: "desc" }}
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
            {tab !== "select" && (
              <select
                aria-label="Filter by delivery person"
                className="input w-auto py-2 text-xs font-semibold"
                value={personFilter}
                onChange={(e) => setPersonFilter(e.target.value)}
              >
                <option value="all">All delivery persons</option>
                {salesmen.map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </select>
            )}
          </div>
        }
        footer={(r) => (
          <span className="font-semibold text-ink">
            {r.length} invoices · {inrShort(Math.round(r.reduce((s, o) => s + (Number(o.total) || 0), 0)))}
          </span>
        )}
      />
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
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}
