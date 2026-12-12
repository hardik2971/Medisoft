import clsx from "clsx";
import { motion } from "framer-motion";
import { CheckCircle2, FileText, HandCoins, MessageCircle, Pencil, Plus, Receipt, ShoppingCart, Trash2, Wallet, XCircle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { BillPaymentModal, PendingPaymentApprovals } from "./Accounts";

import { DataTable, DateRange, type Column } from "../components/DataTable";
import { DateInput } from "../components/DateInput";
import { RATE_LABEL, useForms } from "../components/Forms";
import { OrderFlow } from "../components/OrderFlow";
import { Avatar, Badge, Card, Drawer, ErrorBox, FLOW_LABEL, KV, Modal, ORDER_FLOW, PageHeader, StatCard, statusColor, Toast } from "../components/ui";
import { api } from "../firebase";
import { byId, notifyChanged, useCollection, useRange, type Doc } from "../lib/data";
import { buildPaymentWhatsAppText, fmtDate, fmtDateTime, fmtExpiry, inr, inrShort, num, toDate, whatsappUrl } from "../lib/format";
import { deleteOrderDraft, loadOrderDrafts, type OrderDraft } from "../lib/orderDrafts";

const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const monthStart = () => { const d = new Date(); return iso(new Date(d.getFullYear(), d.getMonth(), 1)); };

// =========================================================== Invoices & orders
export function Invoices() {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(iso(new Date()));
  const [status, setStatus] = useState<string>("all");
  const [open, setOpen] = useState<Doc | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<OrderDraft[]>(() => loadOrderDrafts());
  useEffect(() => {
    const onD = () => setDrafts(loadOrderDrafts());
    window.addEventListener("order-drafts-changed", onD);
    return () => window.removeEventListener("order-drafts-changed", onD);
  }, []);
  const { data, error, refresh } = useRange("orders", "createdAt", from, to);
  const { open: openForm } = useForms();

  const rows = useMemo(() => (data ?? []).filter((o) => status === "all" || (status === "return" ? o.isReturn : o.status === status && !o.isReturn)), [data, status]);
  const sum = (f: (o: Doc) => boolean) => (data ?? []).filter(f).reduce((s, o) => s + (Number(o.total) || 0), 0);

  const cols: Column<Doc>[] = [
    { key: "billNo", label: "Bill / Order", value: (o) => o.billNo || `#${o.orderNo}`, render: (o) => <span className="font-bold text-brand-700">{o.billNo || `#${o.orderNo}`}</span> },
    { key: "createdAt", label: "Date", value: (o) => toDate(o.createdAt)?.getTime() ?? 0, render: (o) => fmtDateTime(o.createdAt) },
    { key: "partyName", label: "Party", render: (o) => <div><div className="font-semibold">{o.partyName}</div><div className="text-xs text-muted">{o.areaName}</div></div> },
    { key: "mrName", label: "Salesman" },
    { key: "items", label: "Items", align: "center", value: (o) => o.items?.length ?? 0 },
    { key: "status", label: "Status", value: (o) => (o.isReturn ? "return" : o.status), render: (o) => (o.isReturn ? <Badge color="violet">return</Badge> : <Badge color={statusColor(o.status)}>{o.status}</Badge>) },
    { key: "source", label: "Source", render: (o) => <Badge color={o.source ? "blue" : "green"}>{o.source ? "Imported" : "MR App"}</Badge>, value: (o) => (o.source ? "Imported" : "MR App") },
    { key: "total", label: "Amount", align: "right", value: (o) => Number(o.total) || 0, render: (o) => <span className={clsx("font-bold", o.total < 0 && "text-violet-600")}>{inr(o.total)}</span> },
  ];

  return (
    <>
      <PageHeader title="Invoices & Orders" icon={Receipt} subtitle="Sales bills, returns and orders placed from the MR app"
        actions={<button className="btn-primary" onClick={() => openForm("order")}><ShoppingCart className="size-4" /> Place order</button>} />
      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatCard label="Net sales" value={sum(() => true)} money icon={Receipt} tone="emerald" />
        <StatCard label="Bills" value={(data ?? []).filter((o) => !o.isReturn).length} icon={CheckCircle2} tone="sky" delay={0.05} />
        <StatCard label="Returns" value={-sum((o) => !!o.isReturn)} money icon={XCircle} tone="violet" delay={0.1} />
        <StatCard label="Pending app orders" value={(data ?? []).filter((o) => o.status === "pending").length} icon={Wallet} tone="amber" delay={0.15} />
      </div>
      {error && <ErrorBox error={error} />}
      <DataTable rows={data ? rows : null} columns={cols} onRowClick={setOpen} exportName={`invoices_${from}_${to}`} searchPlaceholder="Search bill no, party, salesman…"
        initialSort={{ key: "createdAt", dir: "desc" }}
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
            <select className="input w-auto py-2" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="all">All statuses</option>
              {[...ORDER_FLOW, "cancelled"].map((s) => <option key={s} value={s}>{FLOW_LABEL[s]}</option>)}
              <option value="return">Returns</option>
            </select>
          </div>
        }
        footer={(r) => <span className="font-semibold text-ink">Total {inr(r.reduce((s, o) => s + (Number(o.total) || 0), 0))}</span>} />

      <Drawer open={!!open} onClose={() => setOpen(null)} width={880} title={open ? `${open.isReturn ? "Sales return" : "Invoice"} ${open.billNo || "#" + open.orderNo}` : ""} subtitle={open && `${open.partyName} · ${fmtDateTime(open.createdAt)}`}>
        {open && (
          <div className="space-y-5">
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">Taxable</div><div className="font-extrabold">{inr(open.subTotal)}</div></div>
              <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">GST</div><div className="font-extrabold">{inr(open.gst)}</div></div>
              <div className="rounded-xl bg-gradient-to-br from-emerald-500 to-sky-500 p-3 text-white"><div className="text-xs text-white/80">Grand total</div><div className="font-extrabold">{inr(open.total)}</div></div>
            </div>
            <div>
              <KV label="Party" value={open.partyName} />
              <KV label="Area" value={open.areaName} />
              <KV label="Salesman" value={open.mrName} />
              <KV label="Rate type" value={RATE_LABEL[open.rateType] ?? "Net"} />
              <KV label="Scheme" value={open.scheme} />
              <KV label="Status" value={<Badge color={statusColor(open.status)}>{FLOW_LABEL[open.status] ?? open.status}</Badge>} />
              {Number(open.paidAmount) > 0 && (
                <KV label="Payment" value={<span className="font-semibold">Paid {inr(open.paidAmount)} · Due {inr(Math.max(0, Number(open.total) - Number(open.paidAmount)))}</span>} />
              )}
              <KV label="Remarks" value={open.remarks} />
            </div>
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-sm">
                <thead><tr>{["#", "Product", "Batch / Exp", "MRP", "Qty", "Free", "Rate", "Disc %", "GST %", "Amount"].map((h) => <th key={h} className="th cursor-default">{h}</th>)}</tr></thead>
                <tbody>
                  {(open.items ?? []).map((it: Doc, i: number) => (
                    <tr key={i}>
                      <td className="td text-muted">{i + 1}</td>
                      <td className="td"><div className="font-semibold">{it.productName}</div><div className="text-xs text-muted">{it.packing}</div></td>
                      <td className="td text-xs">
                        {Array.isArray(it.alloc) && it.alloc.length > 1 ? (
                          <div className="space-y-0.5">
                            {it.alloc.map((a: Doc, j: number) => (
                              <div key={j}>
                                <span className="font-semibold">{a.batchNo}</span> ({num(a.qty)} pcs)
                                {a.expiry ? <span className="text-muted"> · Exp {fmtExpiry(a.expiry)}</span> : null}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <>
                            {it.batchNo || "—"}
                            {it.expiry && <div className="text-muted">Exp {fmtExpiry(it.expiry)}</div>}
                          </>
                        )}
                        {it.shortQty > 0 && <div className="font-bold text-rose-600">Short {it.shortQty}</div>}
                      </td>
                      <td className="td tabular-nums">{it.mrp ? inr(it.mrp) : "—"}</td>
                      <td className="td tabular-nums">{num(it.qty)}</td>
                      <td className="td tabular-nums">{num(it.free)}</td>
                      <td className="td tabular-nums">{inr(it.rate)}</td>
                      <td className="td tabular-nums">{it.discPct || 0}</td>
                      <td className="td tabular-nums">{it.gstPct}</td>
                      <td className="td text-right font-bold tabular-nums">{inr(it.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!open.isReturn && (
              <OrderFlow order={open} onMessage={setToast} onChanged={() => { setOpen(null); refresh(); }}
                onEdit={() => { const o = open; setOpen(null); openForm("order", o); }} />
            )}
          </div>
        )}
      </Drawer>
      <Toast message={toast} onDone={() => setToast(null)} />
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

// =========================================================== Receipts
export function Receipts() {
  const d = new Date();
  const fy = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  const [from, setFrom] = useState(`${fy}-04-01`);
  const [to, setTo] = useState(iso(d));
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
    { key: "source", label: "Source", value: (p) => (p.source ? "Imported" : "MR App"), render: (p) => <Badge color={p.source ? "gray" : "green"}>{p.source ? "Imported" : "MR App"}</Badge> },
    { key: "amount", label: "Amount", align: "right", value: (p) => Number(p.amount) || 0, render: (p) => <b className={approvalOf(p) === "rejected" ? "line-through text-muted" : ""}>{inr(p.amount)}</b> },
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
      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatCard label="Total collected" value={total} money icon={HandCoins} tone="emerald" />
        <StatCard label="Cash" value={cash} money icon={Wallet} tone="amber" delay={0.05} />
        <StatCard label="Bank / cheque" value={total - cash} money icon={Receipt} tone="sky" delay={0.1} />
        <StatCard label="Receipts" value={activeRows.length} icon={CheckCircle2} tone="violet" delay={0.15} />
      </div>
      {error && <ErrorBox error={error} />}
      <DataTable rows={data} columns={cols} onRowClick={setEditPay} exportName={`receipts_${from}_${to}`} initialSort={{ key: "date", dir: "desc" }} searchPlaceholder="Search party, cheque no…"
        toolbar={<DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />}
        footer={(r) => <span className="font-semibold text-ink">Total {inr(r.filter((p) => approvalOf(p) !== "rejected").reduce((s, p) => s + (Number(p.amount) || 0), 0))}</span>} />
      <BillPaymentModal open={payOpen} mode="party" onClose={() => setPayOpen(false)} onDone={(m) => { setPayOpen(false); setToast(m); refresh(); }} />
      <ReceiptEditModal receipt={editPay} onClose={() => setEditPay(null)} onDone={(m) => { setEditPay(null); setToast(m); refresh(); }} />
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

function ReceiptEditModal({ receipt, onClose, onDone }: { receipt: Doc | null; onClose: () => void; onDone: (m: string) => void }) {
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState("Cash");
  const [reference, setReference] = useState("");
  const [dateStr, setDateStr] = useState(iso(new Date()));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!receipt) return;
    setAmount(String(receipt.amount ?? ""));
    setMode(String(receipt.mode || "Cash"));
    setReference(String(receipt.reference ?? ""));
    const dt = toDate(receipt.date);
    setDateStr(dt ? iso(dt) : iso(new Date()));
    setErr(null);
  }, [receipt]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receipt) return;
    const amt = Number(amount);
    if (!(amt > 0)) return setErr("Enter a positive amount.");
    setBusy(true);
    setErr(null);
    try {
      await api("updateReceipt", {
        id: receipt.id,
        amount: amt,
        mode,
        reference: reference.trim(),
        date: new Date(dateStr + "T12:00:00+05:30").getTime(),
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
    <Modal open={!!receipt} onClose={onClose} title={receipt ? `Edit receipt · ${receipt.partyName}` : "Edit receipt"}>
      {receipt && (
        <form onSubmit={save} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <label><span className="label">Amount ₹ *</span><input type="number" step="0.01" min={0.01} required className="input font-bold" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            <label><span className="label">Date</span><DateInput value={dateStr} onChange={(v) => v && setDateStr(v)} required /></label>
            <label><span className="label">Mode</span>
              <select className="input" value={mode} onChange={(e) => setMode(e.target.value)}>
                {["Cash", "UPI", "NEFT", "RTGS", "IMPS", "Cheque", "Bank"].map((m) => <option key={m}>{m}</option>)}
              </select>
            </label>
            <label><span className="label">Reference / cheque no.</span><input className="input" value={reference} onChange={(e) => setReference(e.target.value)} /></label>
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
  const { data, error } = useCollection("parties");
  const [mr, setMr] = useState<string | null>(null);
  const due = useMemo(() => (data ?? []).filter((p) => p.active !== false && Number(p.outstanding) > 0), [data]);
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

  const cols: Column<Doc>[] = [
    { key: "name", label: "Party", render: (p) => <div><div className="font-semibold">{p.name}</div><div className="text-xs text-muted">{p.mobile}</div></div> },
    { key: "areaName", label: "Area" },
    { key: "mrName", label: "Salesman" },
    { key: "lastOrderAt", label: "Last bill", value: (p) => toDate(p.lastOrderAt)?.getTime() ?? 0, render: (p) => fmtDate(p.lastOrderAt) },
    { key: "age", label: "Days since bill", align: "center", value: (p) => daysSince(p) ?? 9999,
      render: (p) => { const d = daysSince(p); return d == null ? "—" : <Badge color={d > 90 ? "red" : d > 45 ? "amber" : "green"}>{d} d</Badge>; } },
    { key: "creditLimit", label: "Credit limit", align: "right", value: (p) => Number(p.creditLimit) || 0, render: (p) => (p.creditLimit ? inr(p.creditLimit) : "—") },
    { key: "outstanding", label: "Outstanding", align: "right", value: (p) => Number(p.outstanding), render: (p) => <b className="text-rose-600">{inr(p.outstanding)}</b> },
  ];

  return (
    <>
      <PageHeader title="Outstanding" icon={Wallet} tone="rose" subtitle={`${inr(total)} receivable from ${num(due.length)} parties`} />
      {error && <ErrorBox error={error} />}
      <div className="mb-3 grid gap-2.5 lg:grid-cols-3">
        <Card className="p-3.5 lg:col-span-2">
          <div className="mb-3 font-bold">By salesman <span className="text-xs font-medium text-muted">— click a bar to filter</span></div>
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={groups}>
              <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} interval={0} angle={-20} textAnchor="end" height={50} />
              <YAxis tickFormatter={(v) => inrShort(v)} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={88} />
              <Tooltip formatter={(v) => inr(v as number)} contentStyle={{ borderRadius: 12 }} />
              <Bar dataKey="total" name="Outstanding" radius={[8, 8, 0, 0]} onClick={(g: any) => setMr(mr === g.name ? null : g.name)} className="cursor-pointer" animationDuration={1200}>
                {groups.map((g) => <Cell key={g.name} fill={!mr || mr === g.name ? "#f43f5e" : "#fecdd3"} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </Card>
        <Card className="max-h-[340px] overflow-y-auto p-3">
          {groups.map((g, i) => (
            <motion.button key={g.name} initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.03 }} onClick={() => setMr(mr === g.name ? null : g.name)}
              className={clsx("flex w-full items-center gap-3 rounded-xl p-2.5 text-left transition", mr === g.name ? "bg-rose-50 ring-1 ring-rose-200" : "hover:bg-slate-50")}>
              <Avatar name={g.name} size={34} />
              <div className="flex-1"><div className="text-sm font-bold">{g.name}</div><div className="text-xs text-muted">{g.count} parties</div></div>
              <div className="text-sm font-extrabold text-rose-600">{inrShort(g.total)}</div>
            </motion.button>
          ))}
        </Card>
      </div>
      <DataTable rows={data ? rows : null} columns={cols} exportName="outstanding" initialSort={{ key: "outstanding", dir: "desc" }} searchPlaceholder="Search party, area…"
        toolbar={mr && <button className="btn-ghost" onClick={() => setMr(null)}>Salesman: {mr} ✕</button>}
        footer={(r) => <span className="font-semibold text-ink">Total {inr(r.reduce((s, p) => s + Number(p.outstanding), 0))}</span>} />
    </>
  );
}
