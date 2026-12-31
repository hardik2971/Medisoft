import clsx from "clsx";
import { collection, deleteDoc, doc, getDocs, limit, orderBy, query, serverTimestamp, setDoc, updateDoc, where, writeBatch } from "firebase/firestore";
import { ShieldBan, ShieldCheck, Building2, Check, Eye, EyeOff, KeyRound, MapPinned, MapPinPlus, MessageCircle, Package, Pencil, Percent, Plus, ShoppingCart, Stethoscope, Store, Trash2, UserCog, UserPlus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { DataTable, type Column } from "../components/DataTable";
import { PARTY_TAX_CATEGORIES, partyTaxCategoryLabel, partyTaxCategoryOf, RATE_LABEL, SearchSelect, useForms } from "../components/Forms";
import { BillPaymentModal } from "./Accounts";
import { BatchList } from "./Purchase";
import { Avatar, Badge, Card, Drawer, Empty, ErrorBox, KV, Modal, PageHeader, StatCard, statusColor, Toast } from "../components/ui";
import { api, db } from "../firebase";
import { byId, invalidate, notifyChanged, useCollection, type Doc } from "../lib/data";
import { useAuth } from "../auth";
import { buildPaymentWhatsAppText, fmtDate, inr, inrShort, num, toDate, whatsappUrl } from "../lib/format";
import { type MrSaleRule, type PartyVisibilityMode, type SaleControlsConfig } from "../lib/saleControls";

const rateLabel = (r?: string) => RATE_LABEL[r ?? "net"] ?? "Net";
const approvalOf = (p: Doc) => (p.approval ?? "approved") as string;

// =========================================================== Parties
export function Parties() {
  const { data, error } = useCollection("parties");
  const doctors = useCollection("doctors");
  const { open: openForm } = useForms();
  const [open, setOpen] = useState<Doc | null>(null);
  const [params] = useSearchParams();
  const [type, setType] = useState("all");
  const [taxCat, setTaxCat] = useState("all");
  const [appr, setAppr] = useState(params.get("approval") ?? "all");
  useEffect(() => {
    const qAppr = params.get("approval");
    if (qAppr) setAppr(qAppr);
  }, [params]);
  const drByParty = useMemo(() => {
    const m = new Map<string, string>();
    (doctors.data ?? []).forEach((d) => {
      if (d.active !== false && d.relatedPartyId && !m.has(d.relatedPartyId)) m.set(d.relatedPartyId, d.name);
    });
    return m;
  }, [doctors.data]);
  const drName = (p: Doc) => String(p.relatedDoctorName || drByParty.get(p.id) || "");
  const rows = useMemo(() => (data ?? []).filter((p) =>
    p.active !== false &&
    (type === "all" || p.partyType === type) &&
    (taxCat === "all" || partyTaxCategoryOf(p.taxCategory, p.gstNo) === taxCat) &&
    (appr === "all" || approvalOf(p) === appr),
  ), [data, type, taxCat, appr]);
  const pendingCount = (data ?? []).filter((p) => approvalOf(p) === "pending").length;
  const cols: Column<Doc>[] = [
    { key: "name", label: "Party", render: (p) => <div className="flex items-center gap-3"><Avatar name={p.name} size={32} /><div className="flex flex-wrap items-center gap-1.5"><span><span className="font-semibold">{p.name}</span>{p.code ? <span className="ml-1 text-xs text-muted">({p.code})</span> : null}</span>{approvalOf(p) !== "approved" && <Badge color={statusColor(approvalOf(p))}>{approvalOf(p) === "pending" ? "awaiting approval" : "rejected"}</Badge>}</div></div> },
    { key: "partyType", label: "Type", render: (p) => <Badge color={p.partyType === "Doctor" ? "violet" : p.partyType === "Hospital" ? "blue" : "gray"}>{p.partyType}</Badge> },
    { key: "taxCategory", label: "Billing", value: (p) => partyTaxCategoryLabel(p.taxCategory, p.gstNo), render: (p) => { const c = partyTaxCategoryOf(p.taxCategory, p.gstNo); return <Badge color={c === "tax_party" ? "blue" : c === "retail_bank" ? "emerald" : "gray"}>{partyTaxCategoryLabel(p.taxCategory, p.gstNo)}</Badge>; } },
    { key: "relatedDoctorName", label: "Doctor", value: (p) => drName(p), render: (p) => (drName(p) ? <span className="font-medium text-violet-700">{drName(p)}</span> : "—") },
    { key: "areaName", label: "Area" },
    { key: "mrName", label: "Salesman" },
    { key: "mobile", label: "Mobile" },
    { key: "gstNo", label: "GSTIN" },
    { key: "rateType", label: "Rate", value: (p) => rateLabel(p.rateType) },
    { key: "discountPct", label: "Disc %", align: "right", value: (p) => Number(p.discountPct) || 0 },
    { key: "scheme", label: "Scheme", render: (p) => (p.scheme ? <Badge color="violet">{p.scheme}</Badge> : "—") },
    { key: "lastOrderAt", label: "Last bill", value: (p) => p.lastOrderAt?.seconds ?? 0, render: (p) => fmtDate(p.lastOrderAt) },
    { key: "outstanding", label: "Outstanding", align: "right", value: (p) => Number(p.outstanding) || 0, render: (p) => <b className={Number(p.outstanding) < 0 ? "text-red-600" : Number(p.outstanding) > 0 ? "text-rose-600" : "text-emerald-600"}>{inr(p.outstanding)}</b> },
  ];
  const k = (f: (p: Doc) => boolean) => rows.filter(f).length;
  return (
    <>
      <PageHeader title="Parties" icon={Store} subtitle="Sale parties — customers, chemists, doctors and hospitals"
        actions={<button className="btn-primary" onClick={() => openForm("party")}><Store className="size-4" /> New party</button>} />
      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatCard label="Active parties" value={rows.length} icon={Store} tone="emerald" />
        <StatCard label="With GSTIN" value={k((p) => !!p.gstNo)} icon={Building2} tone="sky" delay={0.05} />
        <StatCard label="Outstanding" value={rows.reduce((s, p) => s + Math.max(0, Number(p.outstanding) || 0), 0)} money icon={Percent} tone="rose" delay={0.1} />
        <StatCard label="Awaiting approval" value={pendingCount} icon={ShieldCheck} tone="amber" delay={0.15} onClick={() => setAppr("pending")} />
      </div>
      {error && <ErrorBox error={error} />}
      <DataTable rows={data ? rows : null} columns={cols} onRowClick={setOpen} exportName="parties" initialSort={{ key: "name", dir: "asc" }} searchPlaceholder="Search name, doctor, area, GSTIN, mobile…"
        toolbar={
          <div className="flex flex-wrap gap-2">
          <select className="input w-auto py-2" value={appr} onChange={(e) => setAppr(e.target.value)}>
            <option value="all">All approvals</option><option value="pending">Awaiting approval ({pendingCount})</option><option value="approved">Approved</option><option value="rejected">Rejected</option>
          </select>
          <select className="input w-auto py-2" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="all">All types</option><option>Medical</option><option>Doctor</option><option>Hospital</option>
          </select>
          <select className="input w-auto py-2" value={taxCat} onChange={(e) => setTaxCat(e.target.value)}>
            <option value="all">All billing types</option>
            {PARTY_TAX_CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          </div>
        } />
      <PartyDrawer party={open} drName={open ? drName(open) : ""} onClose={() => setOpen(null)} />
    </>
  );
}

function PartyDrawer({ party, drName, onClose }: { party: Doc | null; drName: string; onClose: () => void }) {
  const [tab, setTab] = useState<"info" | "bills" | "history" | "receipts">("info");
  const [extra, setExtra] = useState<{ bills: Doc[]; history: Doc[]; receipts: Doc[] } | null>(null);
  const [payOpen, setPayOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    setTab("info");
    setExtra(null);
    if (!party) return;
    Promise.all([
      getDocs(query(collection(db, "orders"), where("partyId", "==", party.id), orderBy("createdAt", "desc"), limit(25))),
      getDocs(query(collection(db, "partyProductHistory"), where("partyId", "==", party.id), orderBy("lastDate", "desc"), limit(60))),
      getDocs(query(collection(db, "payments"), where("partyId", "==", party.id), orderBy("date", "desc"), limit(25))),
    ]).then(([b, h, r]) => setExtra({ bills: b.docs.map((d) => ({ id: d.id, ...d.data() })), history: h.docs.map((d) => ({ id: d.id, ...d.data() })), receipts: r.docs.map((d) => ({ id: d.id, ...d.data() })) }));
  }, [party]);
  const p = party;
  const { open: openForm } = useForms();
  const { user } = useAuth();
  const decide = async (approval: string) => {
    if (!p) return;
    await updateDoc(doc(db, "parties", p.id), { approval, approvedBy: user!.uid, approvedAt: serverTimestamp() });
    notifyChanged("parties");
    onClose();
  };
  return (
    <Drawer open={!!p} onClose={onClose} width={680} title={p?.name} subtitle={p && `${p.partyType} · ${p.areaName || "—"} · ${p.mrName || "Unassigned"}`}>
      {p && (
        <div className="space-y-5">
          {approvalOf(p) !== "approved" && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
              <div className="font-bold text-amber-900">{approvalOf(p) === "pending" ? "Awaiting admin approval" : "Rejected"}</div>
              <div className="mb-3 text-sm text-amber-800">Added / changed by {p.mrName || "a salesman"} · rate {rateLabel(p.rateType)}{p.scheme ? ` · scheme ${p.scheme}` : ""}. Orders are blocked until approved.</div>
              <div className="flex gap-2">
                <button className="btn-primary flex-1" onClick={() => decide("approved")}><ShieldCheck className="size-4" /> Approve</button>
                {approvalOf(p) === "pending" && <button className="btn-danger" onClick={() => decide("rejected")}>Reject</button>}
              </div>
            </div>
          )}
          <div className="flex gap-2">
            <button className="btn-primary flex-1" disabled={approvalOf(p) !== "approved"} onClick={() => { onClose(); openForm("order", null, { partyId: p.id }); }}><ShoppingCart className="size-4" /> Place order</button>
            <button className="btn-ghost" onClick={() => setPayOpen(true)}>Receive payment</button>
            <button className="btn-ghost" onClick={() => { onClose(); openForm("party", p); }}><Pencil className="size-4" /> Edit</button>
          </div>
          <BillPaymentModal open={payOpen} mode="party" accountId={p.id} onClose={() => setPayOpen(false)} onDone={(m) => { setPayOpen(false); setToast(m); onClose(); }} />
          <Toast message={toast} onDone={() => setToast(null)} />
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-xl bg-rose-50 p-3"><div className="text-xs text-rose-700">Outstanding</div><div className={clsx("font-extrabold", Number(p.outstanding) < 0 && "text-red-600")}>{inr(p.outstanding)}</div></div>
            <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">Last bill</div><div className="font-extrabold">{fmtDate(p.lastOrderAt)}</div></div>
            <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">Last bill value</div><div className="font-extrabold">{p.lastOrderTotal ? inr(p.lastOrderTotal) : "—"}</div></div>
          </div>
          <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
            {(["info", "bills", "history", "receipts"] as const).map((t) => (
              <button key={t} onClick={() => setTab(t)} className={`flex-1 rounded-lg py-2 text-sm font-semibold capitalize transition ${tab === t ? "bg-white shadow" : "text-muted"}`}>
                {t === "history" ? "Product history" : t}
              </button>
            ))}
          </div>
          {tab === "info" && (
            <div>
              <KV label="Party code" value={p.code} />
              <KV label="Contact person" value={p.contactPerson} />
              <KV label="Mobile" value={p.mobile} />
              <KV label="Email" value={p.email} />
              <KV label="Address" value={p.address} />
              <KV label="GSTIN" value={p.gstNo} />
              <KV label="PAN" value={p.panNo} />
              <KV label="DL no. 1 / 2" value={[p.dlNo1, p.dlNo2].filter(Boolean).join(" / ")} />
              <KV label="Rate type" value={rateLabel(p.rateType)} />
              <KV label="Scheme" value={p.scheme} />
              <KV label="Approval" value={<Badge color={statusColor(approvalOf(p))}>{approvalOf(p)}</Badge>} />
              <KV label="Discount" value={p.discountPct ? `${p.discountPct}%` : ""} />
              <KV label="Credit limit" value={p.creditLimit ? inr(p.creditLimit) : ""} />
              <KV label="Due days" value={p.dueDays || ""} />
              <KV label="Related doctor" value={drName} />
              <KV label="Bill stop" value={p.billStop ? <Badge color="red">Stopped</Badge> : ""} />
            </div>
          )}
          {tab !== "info" && !extra && <div className="py-10 text-center text-muted">Loading…</div>}
          {tab === "bills" && extra && (extra.bills.length ? extra.bills.map((o) => {
            const total = Number(o.total || 0);
            const paid = Number(o.paidAmount || 0);
            const isSettled = !o.isReturn && total > 0 && paid >= total - 0.01;
            return (
              <div key={o.id} className="flex items-center justify-between border-b border-slate-100 py-2.5 text-sm">
                <div>
                  <b className="text-brand-700">{o.billNo || "#" + o.orderNo}</b>{" "}
                  <span className="text-muted">· {fmtDate(o.dateKey)} · {o.items?.length} items</span>
                  {paid > 0 && !isSettled && <span className="ml-1.5 text-xs text-amber-700">(Paid {inr(paid)} · Due {inr(Math.max(0, total - paid))})</span>}
                </div>
                <div className="flex items-center gap-2">
                  {o.isReturn ? <Badge color="violet">return</Badge> : <Badge color={statusColor(o.status)}>{o.status}</Badge>}
                  {isSettled && <Badge color="green">Settled</Badge>}
                  <b>{inr(o.total)}</b>
                </div>
              </div>
            );
          }) : <Empty title="No bills" />)}
          {tab === "history" && extra && (extra.history.length ? extra.history.map((h) => (
            <div key={h.id} className="border-b border-slate-100 py-2.5">
              <div className="text-sm font-semibold">{h.productName}</div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {(h.entries ?? []).map((e: Doc, i: number) => <Badge key={i} color={i === 0 ? "green" : "gray"}>{fmtDate(e.date)} · {e.qty}{e.free ? `+${e.free}` : ""} @ ₹{e.rate}</Badge>)}
              </div>
            </div>
          )) : <Empty title="No purchase history" />)}
          {tab === "receipts" && extra && (extra.receipts.length ? extra.receipts.map((r) => {
            const st = approvalOf(r);
            const bills = Array.isArray(r.billAllocations) ? (r.billAllocations as { billNo?: string; amount?: number }[]) : [];
            const waText = buildPaymentWhatsAppText({
              partyName: party.name || "Party",
              amount: Number(r.amount) || 0,
              mode: r.mode || "Cash",
              date: toDate(r.date) ?? new Date(),
              reference: r.reference,
              bills: bills.map((b) => ({ billNo: String(b.billNo ?? ""), amount: Number(b.amount) || 0 })),
              pending: st === "pending",
              remainingOutstanding: Number(party.outstanding) || 0,
            });
            return (
              <div key={r.id} className="flex items-center justify-between gap-2 border-b border-slate-100 py-2.5 text-sm">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge color={r.mode === "Cash" ? "green" : "blue"}>{r.mode}</Badge>
                    {st === "pending" && <Badge color="amber">Pending approval</Badge>}
                    {st === "rejected" && <Badge color="red">Rejected</Badge>}
                    <span className="text-muted">{fmtDate(r.date)}{r.reference ? ` · ${r.reference}` : ""}</span>
                  </div>
                  {bills.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {bills.map((b, i) => <Badge key={i} color="amber">{b.billNo} ({inr(b.amount)})</Badge>)}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <b className={st === "rejected" ? "line-through text-muted" : "text-emerald-600"}>{inr(r.amount)}</b>
                  {st !== "rejected" && (
                    <button type="button" title="Share receipt on WhatsApp" className="rounded-lg p-1 text-emerald-700 hover:bg-emerald-50"
                      onClick={() => window.open(whatsappUrl(party.mobile, waText), "_blank", "noopener,noreferrer")}>
                      <MessageCircle className="size-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          }) : <Empty title="No receipts" />)}
        </div>
      )}
    </Drawer>
  );
}

// =========================================================== Products
export function Products() {
  const { data, error, refresh } = useCollection("products");
  const usersQ = useCollection("users");
  const settingsQ = useCollection("settings");
  const { open: openForm } = useForms();
  const [view, setView] = useState<Doc | null>(null);
  const [edit, setEdit] = useState<Doc | null>(null);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [bulkGstBusy, setBulkGstBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [cat, setCat] = useState("all");
  const [mfg, setMfg] = useState("all");
  const saleControls = useMemo(
    () => ((settingsQ.data ?? []).find((s) => s.id === "saleControls") ?? {}) as SaleControlsConfig,
    [settingsQ.data],
  );
  const salesmen = useMemo(
    () => (usersQ.data ?? []).filter((u) => u.active !== false && (u.role === "mr" || u.role === "manager")).sort((a, b) => String(a.name).localeCompare(String(b.name))),
    [usersQ.data],
  );
  const cats = useMemo(() => [...new Set((data ?? []).map((p) => p.category).filter(Boolean))].sort(), [data]);
  const mfgs = useMemo(() => [...new Set((data ?? []).map((p) => p.company).filter(Boolean))].sort(), [data]);
  const rows = (data ?? []).filter((p) => (cat === "all" || p.category === cat) && (mfg === "all" || p.company === mfg));
  const nonFiveGstCount = useMemo(
    () => (data ?? []).filter((p) => p.name && (Number(p.gstPct) !== 5 || Number(p.purchaseGstPct) !== 5)).length,
    [data],
  );
  const setAllProductsGst5 = async () => {
    const targets = (data ?? []).filter((p) => p.name && (Number(p.gstPct) !== 5 || Number(p.purchaseGstPct) !== 5));
    if (!targets.length) {
      setToast("All products are already set to 5% GST");
      return;
    }
    if (!window.confirm(`Set Sale GST & Purchase GST to 5% for ${targets.length} product(s)?`)) return;
    setBulkGstBusy(true);
    try {
      for (let i = 0; i < targets.length; i += 400) {
        const chunk = targets.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const p of chunk) {
          batch.update(doc(db, "products", p.id), {
            gstPct: 5,
            purchaseGstPct: 5,
            ...(typeof p.ptr !== "number" ? { ptr: Number(p.ptr) || 0 } : {}),
            ...(typeof p.netRate !== "number" ? { netRate: Number(p.netRate) || 0 } : {}),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }
      invalidate("products");
      refresh();
      setToast(`GST set to 5% for ${targets.length} product(s)`);
    } catch (e: unknown) {
      setToast(e instanceof Error ? e.message : "Failed to update GST");
    } finally {
      setBulkGstBusy(false);
    }
  };
  const toggleSaleBlock = async (p: Doc) => {
    const next = !p.saleBlocked;
    await updateDoc(doc(db, "products", p.id), { saleBlocked: next, updatedAt: serverTimestamp() });
    invalidate("products");
    refresh();
    setToast(`${p.name}: ${next ? "blocked from sale" : "allowed for sale"}`);
  };
  const cols: Column<Doc>[] = [
    { key: "name", label: "Product", render: (p) => <div><div className="font-semibold">{p.name}</div><div className="max-w-64 truncate text-xs text-muted">{p.drugName || p.company}</div></div> },
    { key: "company", label: "Manufacturer" },
    { key: "packing", label: "Packing" },
    { key: "category", label: "Category", render: (p) => (p.category ? <Badge color="violet">{p.category}</Badge> : "—") },
    { key: "hsn", label: "HSN" },
    { key: "mrp", label: "MRP", align: "right", value: (p) => Number(p.mrp) || 0, render: (p) => inr(p.mrp) },
    { key: "ptr", label: "PTR", align: "right", value: (p) => Number(p.ptr) || 0, render: (p) => inr(p.ptr) },
    { key: "pts", label: "PTS", align: "right", value: (p) => Number(p.pts) || 0, render: (p) => inr(p.pts) },
    { key: "netRate", label: "Net", align: "right", value: (p) => Number(p.netRate) || 0, render: (p) => inr(p.netRate) },
    { key: "purchaseRate", label: "Purchase", align: "right", value: (p) => Number(p.purchaseRate) || 0, render: (p) => inr(p.purchaseRate) },
    { key: "landingCost", label: "Landing", align: "right", value: (p) => Number(p.landingCost) || 0, render: (p) => inr(p.landingCost) },
    { key: "gstPct", label: "GST S/P", align: "right", value: (p) => Number(p.gstPct) || 0, render: (p) => `${p.gstPct ?? 0} / ${p.purchaseGstPct ?? p.gstPct ?? 0}` },
    {
      key: "saleBlocked",
      label: "Sale",
      value: (p) => (p.saleBlocked ? "Blocked" : Array.isArray(p.blockedMrIds) && p.blockedMrIds.length ? `${p.blockedMrIds.length} MR blocked` : "Allowed"),
      render: (p) => (
        <button type="button" title="Click to toggle block from sale" onClick={(e) => { e.stopPropagation(); toggleSaleBlock(p); }}>
          <Badge color={p.saleBlocked ? "red" : Array.isArray(p.blockedMrIds) && p.blockedMrIds.length ? "amber" : "green"}>
            {p.saleBlocked ? "Blocked" : Array.isArray(p.blockedMrIds) && p.blockedMrIds.length ? `${p.blockedMrIds.length} MR blocked` : "Allowed"}
          </Badge>
        </button>
      ),
    },
    { key: "stock", label: "Total stock", align: "right", value: (p) => Number(p.stock) || 0, render: (p) => <Badge color={p.stock <= 0 ? "red" : p.stock <= 50 ? "amber" : "green"}>{num(p.stock)}</Badge> },
    { key: "edit", label: "", render: (p) => <button className="rounded-lg p-1.5 text-muted hover:bg-brand-50 hover:text-brand-700" onClick={(e) => { e.stopPropagation(); openForm("product", p); }}><Pencil className="size-4" /></button> },
  ];
  const save = async (f: FormData) => {
    if (!edit) return;
    const n = (k: string) => Number(f.get(k)) || 0;
    await updateDoc(doc(db, "products", edit.id), { mrp: n("mrp"), ptr: n("ptr"), pts: n("pts"), netRate: n("netRate"), gstPct: n("gstPct"), stock: n("stock"), updatedAt: serverTimestamp() });
    setEdit(null);
    setToast("Rates updated — live in the MR app now");
    invalidate("products");
    refresh();
  };
  return (
    <>
      <PageHeader title="Products" icon={Package} tone="sky" subtitle="Product master — PTR = MRP − retail margin, PTS = PTR − wholesale margin"
        actions={<>
          <button className="btn-ghost" disabled={bulkGstBusy || !(data ?? []).length} onClick={setAllProductsGst5}>
            <Percent className="size-4 text-emerald-600" />
            {bulkGstBusy ? "Setting GST 5%…" : nonFiveGstCount > 0 ? `Set all GST 5% (${nonFiveGstCount})` : "All GST 5%"}
          </button>
          <button className="btn-ghost" onClick={() => setControlsOpen(true)}><ShieldBan className="size-4 text-rose-600" /> Sale visibility / block</button>
          <button className="btn-primary" onClick={() => openForm("product")}><Package className="size-4" /> New product</button>
        </>} />
      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatCard label="Products" value={rows.length} icon={Package} tone="sky" />
        <StatCard label="Stock units" value={rows.reduce((s, p) => s + (Number(p.stock) || 0), 0)} icon={Package} tone="emerald" delay={0.05} />
        <StatCard label="Stock value (PTR)" value={rows.reduce((s, p) => s + (Number(p.stock) || 0) * (Number(p.ptr) || 0), 0)} money icon={Percent} tone="violet" delay={0.1} />
        <StatCard label="Out of stock" value={rows.filter((p) => Number(p.stock) <= 0).length} icon={Package} tone="rose" delay={0.15} />
      </div>
      {error && <ErrorBox error={error} />}
      <DataTable rows={data ? rows : null} columns={cols} onRowClick={setView} exportName="products" initialSort={{ key: "name", dir: "asc" }} searchPlaceholder="Search product, company, HSN…"
        toolbar={
          <div className="flex flex-wrap gap-2">
            <select className="input w-auto py-2" value={cat} onChange={(e) => setCat(e.target.value)}><option value="all">All categories</option>{cats.map((c) => <option key={c}>{c}</option>)}</select>
            <select className="input w-auto py-2" value={mfg} onChange={(e) => setMfg(e.target.value)}><option value="all">All manufacturers</option>{mfgs.map((c) => <option key={c}>{c}</option>)}</select>
          </div>
        } />
      <SaleControlsModal
        open={controlsOpen}
        products={data ?? []}
        companies={mfgs}
        salesmen={salesmen}
        initial={saleControls}
        onClose={() => setControlsOpen(false)}
        onSaved={(m) => { setControlsOpen(false); notifyChanged("settings"); setToast(m); }}
      />
      <Drawer open={!!view} onClose={() => setView(null)} width={760} title={view?.name} subtitle={view && `${view.company || ""} · ${view.packing || ""} · stock ${num(view.stock)}`}>
        {view && (
          <div className="space-y-5">
            <div className="grid grid-cols-4 gap-3">
              {[["MRP", view.mrp], ["PTR", view.ptr], ["PTS", view.pts], ["Net", view.netRate], ["Purchase", view.purchaseRate], ["Landing", view.landingCost]].map(([l, v]) => (
                <div key={l as string} className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">{l}</div><div className="font-extrabold">{inr(v as number)}</div></div>
              ))}
              <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">Margins R / W</div><div className="font-extrabold">{view.retailMarginPct ?? "—"}% / {view.wholesaleMarginPct ?? "—"}%</div></div>
              <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">GST sale / purchase</div><div className="font-extrabold">{view.gstPct ?? 0}% / {view.purchaseGstPct ?? "—"}%</div></div>
            </div>
            {Array.isArray(view.images) && view.images.length > 0 && (
              <div>
                <div className="mb-1.5 text-xs font-extrabold tracking-wide text-muted uppercase">Product Gallery ({view.images.length})</div>
                <div className="grid grid-cols-3 gap-2">
                  {view.images.map((src: string, idx: number) => (
                    <a key={idx} href={src} target="_blank" rel="noreferrer" className="overflow-hidden rounded-xl border border-line bg-white">
                      <img src={src} alt={`${view.name} ${idx + 1}`} className="h-24 w-full object-cover" />
                    </a>
                  ))}
                </div>
              </div>
            )}
            <button className="btn-ghost w-full" onClick={() => { const p = view; setView(null); openForm("product", p); }}><Pencil className="size-4" /> Edit product</button>
            <BatchList productId={view.id} />
          </div>
        )}
      </Drawer>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={`Edit rates · ${edit?.name ?? ""}`}>
        {edit && (
          <form action={save} className="grid grid-cols-2 gap-4">
            {[["mrp", "MRP"], ["ptr", "PTR (retail)"], ["pts", "PTS (sales)"], ["netRate", "Net rate"], ["gstPct", "GST %"], ["stock", "Stock"]].map(([k, l]) => (
              <label key={k}><span className="label">{l}</span><input name={k} type="number" step="0.01" defaultValue={k === "gstPct" ? (edit[k] ?? 5) : edit[k]} className="input" /></label>
            ))}
            <button className="btn-primary col-span-2 mt-2">Save rates</button>
          </form>
        )}
      </Modal>
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

function SaleControlsModal({ open, products, companies, salesmen, initial, onClose, onSaved }: {
  open: boolean;
  products: Doc[];
  companies: string[];
  salesmen: Doc[];
  initial: SaleControlsConfig;
  onClose: () => void;
  onSaved: (msg: string) => void;
}) {
  const [tab, setTab] = useState<"global" | "mr">("global");
  const [mrId, setMrId] = useState("");
  const [mode, setMode] = useState<"all" | "onlySelected">("all");
  const [allowedProductIds, setAllowedProductIds] = useState<string[]>([]);
  const [blockedCompanies, setBlockedCompanies] = useState<string[]>([]);
  const [blockBelowMargin, setBlockBelowMargin] = useState<boolean>(true);
  const [minMarginPct, setMinMarginPct] = useState<string>("0");
  const [mrRules, setMrRules] = useState<Record<string, MrSaleRule>>({});
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMode(initial.mode === "onlySelected" ? "onlySelected" : "all");
    setAllowedProductIds(Array.isArray(initial.allowedProductIds) ? initial.allowedProductIds.map(String) : []);
    setBlockedCompanies(Array.isArray(initial.blockedCompanies) ? initial.blockedCompanies.map(String) : []);
    setBlockBelowMargin(initial.blockBelowMargin !== false);
    setMinMarginPct(String(initial.minMarginPct ?? 0));
    setMrRules(initial.mrRules ?? {});
    if (!mrId && salesmen.length) setMrId(salesmen[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial]);

  const toggle = (list: string[], val: string) => (list.includes(val) ? list.filter((x) => x !== val) : [...list, val]);
  const activeProds = useMemo(() => products.filter((p) => p.active !== false).sort((a, b) => String(a.name).localeCompare(String(b.name))), [products]);
  const filteredProds = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? activeProds.filter((p) => `${p.name} ${p.company}`.toLowerCase().includes(s)) : activeProds;
  }, [activeProds, q]);

  const curMr: MrSaleRule = mrRules[mrId] ?? { mode: "all", blockedProductIds: [], allowedProductIds: [], blockedCompanies: [], allowedCompanies: [] };
  const setCurMr = (patch: Partial<MrSaleRule>) => mrId && setMrRules((prev) => ({ ...prev, [mrId]: { ...curMr, ...patch } }));

  const save = async () => {
    setBusy(true);
    try {
      await setDoc(doc(db, "settings", "saleControls"), {
        mode,
        allowedProductIds,
        blockedCompanies,
        blockBelowMargin,
        minMarginPct: Math.max(0, Number(minMarginPct) || 0),
        mrRules,
        updatedAt: serverTimestamp(),
      }, { merge: true });
      onSaved("Sale visibility rules saved — live for billing & MR app");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} width={780} title="Sale visibility & product blocking" subtitle="Block manufacturers/products or allow ONLY selected items — globally or per salesman">
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
          <button type="button" onClick={() => setTab("global")} className={clsx("rounded-lg py-2 text-sm font-bold", tab === "global" ? "bg-white text-brand-700 shadow" : "text-muted")}>Global (All Sales)</button>
          <button type="button" onClick={() => setTab("mr")} className={clsx("rounded-lg py-2 text-sm font-bold", tab === "mr" ? "bg-white text-brand-700 shadow" : "text-muted")}>Salesman-wise</button>
        </div>

        {tab === "global" ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setMode("all")} className={clsx("rounded-xl border p-3 text-left text-xs", mode === "all" ? "border-brand-400 bg-brand-50 text-brand-900" : "border-line bg-white text-muted")}>
                <div className="font-extrabold">Show all products (except blocked)</div>
                <div className="mt-0.5">Individual products marked Blocked stay hidden</div>
              </button>
              <button type="button" onClick={() => setMode("onlySelected")} className={clsx("rounded-xl border p-3 text-left text-xs", mode === "onlySelected" ? "border-amber-400 bg-amber-50 text-amber-900" : "border-line bg-white text-muted")}>
                <div className="font-extrabold">Show ONLY selected products</div>
                <div className="mt-0.5">Everything else is hidden from billing ({allowedProductIds.length} selected)</div>
              </button>
            </div>
            <div>
              <div className="mb-1.5 text-xs font-extrabold text-muted uppercase">Block by manufacturer / company</div>
              <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto rounded-xl border border-line bg-slate-50/60 p-2">
                {companies.map((c) => {
                  const blk = blockedCompanies.includes(c);
                  return (
                    <button key={c} type="button" onClick={() => setBlockedCompanies((l) => toggle(l, c))}
                      className={clsx("rounded-lg border px-2.5 py-1 text-xs font-semibold", blk ? "border-rose-300 bg-rose-50 text-rose-700" : "border-line bg-white text-ink")}>
                      {blk ? `Blocked: ${c}` : c}
                    </button>
                  );
                })}
              </div>
            </div>
            {mode === "onlySelected" && (
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-muted uppercase">Select allowed products ({allowedProductIds.length})</span>
                  <input className="input w-56 py-1 text-xs" placeholder="Search product or company…" value={q} onChange={(e) => setQ(e.target.value)} />
                </div>
                <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-line">
                  {filteredProds.slice(0, 150).map((p) => {
                    const checked = allowedProductIds.includes(p.id);
                    return (
                      <label key={p.id} className="flex cursor-pointer items-center justify-between px-3 py-1.5 text-xs hover:bg-slate-50">
                        <span><b>{p.name}</b> <span className="text-muted">· {p.company}</span></span>
                        <input type="checkbox" checked={checked} onChange={() => setAllowedProductIds((l) => toggle(l, p.id))} className="size-4 accent-brand-600" />
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-extrabold text-amber-950 uppercase">Minimum Margin Guard (MR Orders)</div>
                  <div className="text-[11px] text-amber-800">Block non-admin orders whose effective rate falls below Landing Cost + Min Margin %</div>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-bold text-amber-950">
                  <input type="checkbox" checked={blockBelowMargin} onChange={(e) => setBlockBelowMargin(e.target.checked)} className="size-4 accent-amber-600" />
                  Enabled
                </label>
              </div>
              {blockBelowMargin && (
                <label className="flex items-center gap-3 text-xs">
                  <span className="font-semibold text-amber-900">Min margin % over Landing Cost</span>
                  <input
                    type="number"
                    step="0.5"
                    min={0}
                    max={500}
                    value={minMarginPct}
                    onChange={(e) => setMinMarginPct(e.target.value)}
                    className="input w-28 bg-white py-1 text-right font-bold tabular-nums"
                  />
                </label>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <label className="block">
              <span className="label">Salesman</span>
              <select className="input" value={mrId} onChange={(e) => setMrId(e.target.value)}>
                {salesmen.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setCurMr({ mode: "all" })} className={clsx("rounded-xl border p-3 text-left text-xs", curMr.mode !== "onlySelected" ? "border-brand-400 bg-brand-50 text-brand-900" : "border-line bg-white text-muted")}>
                <div className="font-extrabold">Block selected items for this salesman</div>
                <div className="mt-0.5">All other non-blocked items stay visible</div>
              </button>
              <button type="button" onClick={() => setCurMr({ mode: "onlySelected" })} className={clsx("rounded-xl border p-3 text-left text-xs", curMr.mode === "onlySelected" ? "border-amber-400 bg-amber-50 text-amber-900" : "border-line bg-white text-muted")}>
                <div className="font-extrabold">Show ONLY selected items / companies</div>
                <div className="mt-0.5">All other items hidden for this salesman</div>
              </button>
            </div>
            <div>
              <div className="mb-1.5 text-xs font-extrabold text-muted uppercase">
                {curMr.mode === "onlySelected" ? "Allowed manufacturers for this salesman" : "Blocked manufacturers for this salesman"}
              </div>
              <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto rounded-xl border border-line bg-slate-50/60 p-2">
                {companies.map((c) => {
                  const list = curMr.mode === "onlySelected" ? (curMr.allowedCompanies ?? []) : (curMr.blockedCompanies ?? []);
                  const on = list.includes(c);
                  return (
                    <button key={c} type="button" onClick={() => setCurMr(curMr.mode === "onlySelected" ? { allowedCompanies: toggle(list, c) } : { blockedCompanies: toggle(list, c) })}
                      className={clsx("rounded-lg border px-2.5 py-1 text-xs font-semibold", on ? (curMr.mode === "onlySelected" ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-rose-300 bg-rose-50 text-rose-700") : "border-line bg-white text-ink")}>
                      {c}
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-muted uppercase">
                  {curMr.mode === "onlySelected" ? `Allowed products (${(curMr.allowedProductIds ?? []).length})` : `Blocked products (${(curMr.blockedProductIds ?? []).length})`}
                </span>
                <input className="input w-56 py-1 text-xs" placeholder="Search product or company…" value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
              <div className="max-h-52 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-line">
                {filteredProds.slice(0, 150).map((p) => {
                  const list = curMr.mode === "onlySelected" ? (curMr.allowedProductIds ?? []) : (curMr.blockedProductIds ?? []);
                  const on = list.includes(p.id);
                  return (
                    <label key={p.id} className="flex cursor-pointer items-center justify-between px-3 py-1.5 text-xs hover:bg-slate-50">
                      <span><b>{p.name}</b> <span className="text-muted">· {p.company}</span></span>
                      <input type="checkbox" checked={on} onChange={() => setCurMr(curMr.mode === "onlySelected" ? { allowedProductIds: toggle(list, p.id) } : { blockedProductIds: toggle(list, p.id) })}
                        className={clsx("size-4", curMr.mode === "onlySelected" ? "accent-emerald-600" : "accent-rose-600")} />
                    </label>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        <div className="flex gap-3 border-t border-line pt-3">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary flex-1" disabled={busy} onClick={save}>Save visibility rules</button>
        </div>
      </div>
    </Modal>
  );
}

// =========================================================== Doctors
export function Doctors() {
  const { data, error } = useCollection("doctors");
  const rules = useCollection("doctorCommissions");
  const products = useCollection("products");
  const parties = useCollection("parties");
  const [open, setOpen] = useState<Doc | null>(null);
  const { open: openForm } = useForms();
  const ruleCount = useMemo(() => {
    const m = new Map<string, number>();
    (rules.data ?? []).forEach((r) => m.set(r.drCode, (m.get(r.drCode) ?? 0) + 1));
    return m;
  }, [rules.data]);
  const pMap = byId(products.data), ptMap = byId(parties.data);
  const linkedParties = (d: Doc) => {
    const seen = new Set<string>();
    const out: string[] = [];
    const add = (name?: string) => { const n = String(name ?? "").trim(); if (n && !seen.has(n)) { seen.add(n); out.push(n); } };
    (parties.data ?? []).filter((p) => p.active !== false && p.relatedDoctorId === d.id).forEach((p) => add(p.name));
    if (Array.isArray(d.relatedPartyIds)) d.relatedPartyIds.forEach((id: string) => add(ptMap.get(id)?.name));
    if (Array.isArray(d.relatedPartyNames)) d.relatedPartyNames.forEach((n: string) => add(n));
    if (d.relatedPartyId) add(ptMap.get(d.relatedPartyId)?.name);
    add(d.relatedPartyName);
    return out;
  };
  const rows = (data ?? []).filter((d) => d.active !== false);
  const cols: Column<Doc>[] = [
    { key: "name", label: "Doctor", render: (d) => <div className="flex items-center gap-3"><Avatar name={d.name} size={32} /><span><span className="font-semibold">{d.name}</span>{d.code || d.degree ? <span className="ml-1 text-xs text-muted">({d.code || d.degree})</span> : null}</span></div> },
    { key: "areaName", label: "Area" },
    {
      key: "relatedPartyName",
      label: "Linked parties",
      value: (d) => linkedParties(d).join(", "),
      render: (d) => {
        const list = linkedParties(d);
        if (!list.length) return "—";
        return (
          <div className="flex max-w-72 flex-wrap gap-1">
            {list.slice(0, 3).map((n) => <Badge key={n} color="blue">{n}</Badge>)}
            {list.length > 3 && <Badge>+{list.length - 3}</Badge>}
          </div>
        );
      },
    },
    {
      key: "commissionPct",
      label: "Default %",
      align: "right",
      render: (d) =>
        d.rewardMode === "biz" ? (
          <Badge color="blue">Biz (Excl. GST)</Badge>
        ) : d.commissionPct ? (
          <Badge color="violet">{d.commissionPct}%</Badge>
        ) : (
          "—"
        ),
    },
    { key: "rules", label: "Product rules", align: "right", value: (d) => ruleCount.get(d.id) ?? 0 },
    { key: "visitCount", label: "Visits", align: "right", value: (d) => Number(d.visitCount) || 0 },
    { key: "lastVisitAt", label: "Last visit", value: (d) => d.lastVisitAt?.seconds ?? 0, render: (d) => fmtDate(d.lastVisitAt) },
  ];
  const linkedPartyDocs = (d: Doc) => {
    const seen = new Set<string>();
    const out: Doc[] = [];
    const addDoc = (p?: Doc) => { if (p && p.active !== false && !seen.has(p.id)) { seen.add(p.id); out.push(p); } };
    (parties.data ?? []).filter((p) => p.active !== false && p.relatedDoctorId === d.id).forEach(addDoc);
    if (Array.isArray(d.relatedPartyIds)) d.relatedPartyIds.forEach((id: string) => addDoc(ptMap.get(id)));
    if (d.relatedPartyId) addDoc(ptMap.get(d.relatedPartyId));
    return out;
  };
  const myRules = (rules.data ?? []).filter((r) => r.drCode === open?.id);
  const openLinkedDocs = open ? linkedPartyDocs(open) : [];
  return (
    <>
      <PageHeader title="Doctors" icon={Stethoscope} tone="violet" subtitle="Doctor master with linked parties and commission rules"
        actions={<><button className="btn-ghost" onClick={() => openForm("visit")}><MapPinPlus className="size-4" /> Add visit</button><button className="btn-primary" onClick={() => openForm("doctor")}><UserPlus className="size-4" /> Add doctor</button></>} />
      {error && <ErrorBox error={error} />}
      <DataTable rows={data ? rows : null} columns={cols} onRowClick={setOpen} exportName="doctors" initialSort={{ key: "name", dir: "asc" }} searchPlaceholder="Search doctor, area, party…" />
      <Drawer open={!!open} onClose={() => setOpen(null)} width={760} title={open?.name} subtitle={open && `${open.areaName || "—"} · ${myRules.length} commission rules`}>
        {open && (
          <DoctorDrawerBody
            doctor={open}
            linkedDocs={openLinkedDocs}
            fallbackNames={linkedParties(open)}
            myRules={myRules}
            ptMap={ptMap}
            pMap={pMap}
            onVisit={() => { const d = open; setOpen(null); openForm("visit", null, { doctorId: d.id }); }}
            onEdit={() => { const d = open; setOpen(null); openForm("doctor", d); }}
            onPlaceOrder={(partyId) => { setOpen(null); openForm("order", null, { partyId }); }}
          />
        )}
      </Drawer>
    </>
  );
}

const isDrSelfDoc = (p: Doc) => {
  const n = String(p.name ?? "").toUpperCase().trim();
  return String(p.partyType ?? "").toLowerCase() === "doctor" || n.endsWith("- SELF") || n.endsWith(" SELF");
};

function DoctorDrawerBody({
  doctor: open,
  linkedDocs,
  fallbackNames,
  myRules,
  ptMap,
  pMap,
  onVisit,
  onEdit,
  onPlaceOrder,
}: {
  doctor: Doc;
  linkedDocs: Doc[];
  fallbackNames: string[];
  myRules: Doc[];
  ptMap: Map<string, Doc>;
  pMap: Map<string, Doc>;
  onVisit: () => void;
  onEdit: () => void;
  onPlaceOrder: (partyId: string) => void;
}) {
  const [tab, setTab] = useState<"biz" | "products" | "inactive" | "ledger" | "rules">("biz");
  const [ledgerFilter, setLedgerFilter] = useState<"all" | "dr" | "medical">("all");
  const [orderPartyId, setOrderPartyId] = useState<string>(() => linkedDocs[0]?.id ?? "");
  const [orders, setOrders] = useState<Doc[] | null>(null);
  const [payments, setPayments] = useState<Doc[] | null>(null);

  useEffect(() => {
    setOrderPartyId(linkedDocs[0]?.id ?? "");
  }, [open.id, linkedDocs]);

  useEffect(() => {
    const ids = linkedDocs.map((p) => p.id);
    if (!ids.length) { setOrders([]); setPayments([]); return; }
    let alive = true;
    setOrders(null);
    setPayments(null);
    (async () => {
      const allOrders: Doc[] = [];
      const allPays: Doc[] = [];
      for (let i = 0; i < ids.length; i += 10) {
        const chunk = ids.slice(i, i + 10);
        const [os, ps] = await Promise.all([
          getDocs(query(collection(db, "orders"), where("partyId", "in", chunk))),
          getDocs(query(collection(db, "payments"), where("partyId", "in", chunk))),
        ]);
        allOrders.push(...os.docs.map((d) => ({ id: d.id, ...d.data() }) as Doc));
        allPays.push(...ps.docs.map((d) => ({ id: d.id, ...d.data() }) as Doc));
      }
      if (!alive) return;
      allOrders.sort((a, b) => (toDate(b.billedAt ?? b.createdAt)?.getTime() ?? 0) - (toDate(a.billedAt ?? a.createdAt)?.getTime() ?? 0));
      allPays.sort((a, b) => (toDate(b.date)?.getTime() ?? 0) - (toDate(a.date)?.getTime() ?? 0));
      setOrders(allOrders);
      setPayments(allPays);
    })().catch(() => { if (alive) { setOrders([]); setPayments([]); } });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open.id]);

  const drDocs = linkedDocs.filter(isDrSelfDoc);
  const medDocs = linkedDocs.filter((p) => !isDrSelfDoc(p));
  const drIdSet = new Set(drDocs.map((p) => p.id));
  const drOs = drDocs.reduce((s, p) => s + (Number(p.outstanding) || 0), 0);
  const medOs = medDocs.reduce((s, p) => s + (Number(p.outstanding) || 0), 0);

  const monthBiz = useMemo(() => {
    const map = new Map<string, { bills: number; total: number }>();
    for (const o of orders ?? []) {
      if (o.status === "cancelled" || o.isReturn) continue;
      const dt = toDate(o.billedAt ?? o.createdAt);
      if (!dt) continue;
      const mk = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
      const cur = map.get(mk) ?? { bills: 0, total: 0 };
      map.set(mk, { bills: cur.bills + 1, total: cur.total + Math.round(Number(o.total) || 0) });
    }
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [orders]);

  const productGroups = useMemo(() => {
    const map = new Map<string, { productId: string; productName: string; entries: Array<{ dt: Date; qty: number; free: number; rate: number; partyName: string }> }>();
    for (const o of orders ?? []) {
      if (o.status === "cancelled" || o.isReturn) continue;
      const dt = toDate(o.billedAt ?? o.createdAt);
      if (!dt) continue;
      for (const it of (o.items ?? []) as Doc[]) {
        const pid = String(it.productId ?? "");
        if (!pid) continue;
        const g = map.get(pid) ?? { productId: pid, productName: String(it.productName || pMap.get(pid)?.name || pid), entries: [] };
        g.entries.push({ dt, qty: Number(it.qty) || 0, free: Number(it.free) || 0, rate: Number(it.rate) || 0, partyName: String(o.partyName ?? "") });
        map.set(pid, g);
      }
    }
    const arr = [...map.values()];
    arr.forEach((g) => g.entries.sort((a, b) => b.dt.getTime() - a.dt.getTime()));
    arr.sort((a, b) => (b.entries[0]?.dt.getTime() ?? 0) - (a.entries[0]?.dt.getTime() ?? 0));
    return arr;
  }, [orders, pMap]);

  const inactive90 = useMemo(() => {
    const cutoff = Date.now() - 90 * 86400_000;
    return productGroups.filter((g) => g.entries[0] && g.entries[0].dt.getTime() < cutoff);
  }, [productGroups]);

  const ledgerRows = useMemo(() => {
    const list: Array<{ dt: Date; title: string; partyName: string; isDr: boolean; debit: number; credit: number }> = [];
    for (const o of orders ?? []) {
      if (o.status === "cancelled" || !["billed", "ready", "dispatched", "delivered"].includes(String(o.status))) continue;
      const dt = toDate(o.billedAt ?? o.createdAt);
      if (!dt) continue;
      list.push({
        dt,
        title: `Bill ${o.billNo || "#" + o.orderNo}`,
        partyName: String(o.partyName ?? ""),
        isDr: drIdSet.has(String(o.partyId)),
        debit: o.isReturn ? 0 : Math.round(Number(o.total) || 0),
        credit: o.isReturn ? Math.abs(Math.round(Number(o.total) || 0)) : 0,
      });
    }
    for (const p of payments ?? []) {
      if (p.approval === "rejected") continue;
      const dt = toDate(p.date);
      if (!dt) continue;
      list.push({
        dt,
        title: `Receipt (${p.mode || "Cash"})`,
        partyName: String(p.partyName ?? ""),
        isDr: drIdSet.has(String(p.partyId)),
        debit: 0,
        credit: Number(p.amount) || 0,
      });
    }
    list.sort((a, b) => b.dt.getTime() - a.dt.getTime());
    return list.filter((e) => ledgerFilter === "all" || (ledgerFilter === "dr" ? e.isDr : !e.isDr));
  }, [orders, payments, drIdSet, ledgerFilter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn-ghost border border-line" onClick={onVisit}><MapPinPlus className="size-4" /> Add visit</button>
        <button className="btn-ghost border border-line" onClick={onEdit}><Pencil className="size-4" /> Edit doctor</button>
        {linkedDocs.length === 1 && (
          <button className="btn-primary ml-auto" onClick={() => onPlaceOrder(linkedDocs[0].id)}><ShoppingCart className="size-4" /> Place order</button>
        )}
        {linkedDocs.length > 1 && (
          <div className="ml-auto flex items-center gap-1.5">
            <select value={orderPartyId} onChange={(e) => setOrderPartyId(e.target.value)} className="input h-9 w-48 py-1 text-xs font-semibold">
              {linkedDocs.map((p) => <option key={p.id} value={p.id}>{isDrSelfDoc(p) ? "Dr" : "Med"} · {p.name}</option>)}
            </select>
            <button className="btn-primary h-9 px-3 text-xs" onClick={() => orderPartyId && onPlaceOrder(orderPartyId)}><ShoppingCart className="size-4" /> Place order</button>
          </div>
        )}
      </div>

      {/* Outstanding split: Dr + Medical party */}
      {linkedDocs.length > 0 && (
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-xl border border-violet-200 bg-violet-50/50 p-2.5">
            <div className="text-[11px] font-bold text-violet-700">Dr (SELF) O/S</div>
            <div className="text-base font-extrabold text-ink tabular-nums">{inr(drOs)}</div>
          </div>
          <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-2.5">
            <div className="text-[11px] font-bold text-sky-700">Medical Party O/S</div>
            <div className="text-base font-extrabold text-ink tabular-nums">{inr(medOs)}</div>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-2.5">
            <div className="text-[11px] font-bold text-emerald-700">Combined O/S</div>
            <div className="text-base font-extrabold text-ink tabular-nums">{inr(drOs + medOs)}</div>
          </div>
        </div>
      )}

      <div>
        <KV label="Doctor code" value={open.code} />
        <KV label="Degree" value={open.degree} />
        <KV label="Mobile" value={open.mobile} />
        <KV label="Linked parties" value={fallbackNames.length ? <div className="flex flex-wrap gap-1.5">{linkedDocs.length ? linkedDocs.map((p) => <Badge key={p.id} color={isDrSelfDoc(p) ? "violet" : "blue"}>{p.name} · {inr(p.outstanding)}</Badge>) : fallbackNames.map((n) => <Badge key={n} color="blue">{n}</Badge>)}</div> : ""} />
        <KV label="Default commission" value={open.commissionPct ? `${open.commissionPct}%` : ""} />
        <KV label="Birthdate" value={open.birthDate ? fmtDate(open.birthDate) : ""} />
        <KV label="Anniversary" value={open.anniversaryDate ? fmtDate(open.anniversaryDate) : ""} />
      </div>

      {(open.certificatePhoto || open.letterheadPhoto) && (
        <div>
          <div className="mb-2 text-xs font-extrabold tracking-wide text-muted uppercase">Documents</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {open.certificatePhoto && (
              <a href={open.certificatePhoto} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl border border-line bg-slate-50 p-2 hover:border-brand-300">
                <div className="mb-1 text-xs font-bold text-ink">Certificate</div>
                <img src={open.certificatePhoto} alt="Certificate" className="h-36 w-full rounded-lg bg-white object-contain" />
              </a>
            )}
            {open.letterheadPhoto && (
              <a href={open.letterheadPhoto} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl border border-line bg-slate-50 p-2 hover:border-brand-300">
                <div className="mb-1 text-xs font-bold text-ink">Letterhead</div>
                <img src={open.letterheadPhoto} alt="Letterhead" className="h-36 w-full rounded-lg bg-white object-contain" />
              </a>
            )}
          </div>
        </div>
      )}

      {/* Analytics & Ledger tabs */}
      <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 text-xs font-bold">
        {([
          ["biz", "Month-wise Biz"],
          ["products", `Product History (${productGroups.length})`],
          ["inactive", `90d Inactive (${inactive90.length})`],
          ["ledger", "Party Ledger"],
          ["rules", `Commission (${myRules.length})`],
        ] as const).map(([k, lbl]) => (
          <button key={k} type="button" onClick={() => setTab(k)} className={clsx("rounded-lg px-2.5 py-1.5 transition", tab === k ? "bg-white text-brand-700 shadow-sm" : "text-muted hover:text-ink")}>
            {lbl}
          </button>
        ))}
      </div>

      {tab === "biz" && (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-sm">
            <thead><tr><th className="th">Month</th><th className="th text-center">Bills</th><th className="th text-right">Business</th></tr></thead>
            <tbody>
              {monthBiz.map(([mk, v]) => (
                <tr key={mk}><td className="td font-semibold">{mk}</td><td className="td text-center">{v.bills}</td><td className="td text-right font-bold tabular-nums">{inrShort(v.total)}</td></tr>
              ))}
            </tbody>
          </table>
          {orders === null ? <div className="p-4 text-center text-xs text-muted">Loading…</div> : !monthBiz.length && <Empty title="No monthly business yet" />}
        </div>
      )}

      {tab === "products" && (
        <div className="space-y-2">
          {productGroups.map((g) => (
            <div key={g.productId} className="rounded-xl border border-line bg-white p-3">
              <div className="mb-1.5 flex items-center justify-between"><span className="font-bold text-ink">{g.productName}</span><Badge color="green">{g.entries.length} orders</Badge></div>
              <div className="space-y-1 text-xs">
                {g.entries.slice(0, 6).map((e, k) => (
                  <div key={k} className="flex items-center justify-between gap-2 text-muted">
                    <span>{fmtDate(e.dt)} · <b className="text-ink">{e.qty}{e.free ? `+${e.free}` : ""}</b> @ <b className="text-ink">{inr(e.rate)}</b></span>
                    <span className="truncate">{e.partyName}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
          {orders !== null && !productGroups.length && <Empty title="No product sale history" />}
        </div>
      )}

      {tab === "inactive" && (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-sm">
            <thead><tr><th className="th">Product</th><th className="th">Last Ordered</th><th className="th text-right">Rate</th><th className="th text-right">Gap</th></tr></thead>
            <tbody>
              {inactive90.map((g) => {
                const last = g.entries[0];
                const days = Math.floor((Date.now() - last.dt.getTime()) / 86400_000);
                return (
                  <tr key={g.productId}>
                    <td className="td font-semibold">{g.productName}</td>
                    <td className="td text-xs text-muted">{fmtDate(last.dt)} ({last.qty}{last.free ? `+${last.free}` : ""})</td>
                    <td className="td text-right tabular-nums">{inr(last.rate)}</td>
                    <td className="td text-right"><Badge color="red">{days}d</Badge></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {orders !== null && !inactive90.length && <Empty title="No products inactive > 90 days" />}
        </div>
      )}

      {tab === "ledger" && (
        <div className="space-y-2">
          <div className="flex gap-1.5 text-xs font-bold">
            {(["all", "dr", "medical"] as const).map((f) => (
              <button key={f} type="button" onClick={() => setLedgerFilter(f)} className={clsx("rounded-full border px-3 py-1", ledgerFilter === f ? "border-brand-400 bg-brand-50 text-brand-700" : "border-line bg-white text-muted")}>
                {f === "all" ? "Both Dr & Medical" : f === "dr" ? "Dr only" : "Medical only"}
              </button>
            ))}
          </div>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-sm">
              <thead><tr><th className="th">Date</th><th className="th">Particulars</th><th className="th">Party</th><th className="th text-right">Debit / Credit</th></tr></thead>
              <tbody>
                {ledgerRows.slice(0, 60).map((r, k) => (
                  <tr key={k}>
                    <td className="td text-xs text-muted">{fmtDate(r.dt)}</td>
                    <td className="td font-semibold">{r.title}</td>
                    <td className="td text-xs"><Badge color={r.isDr ? "violet" : "blue"}>{r.isDr ? "Dr" : "Med"}</Badge> <span className="ml-1">{r.partyName}</span></td>
                    <td className={clsx("td text-right font-bold tabular-nums", r.debit > 0 ? "text-rose-700" : "text-emerald-700")}>{r.debit > 0 ? `+ ${inr(r.debit)}` : `− ${inr(r.credit)}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {orders !== null && !ledgerRows.length && <Empty title="No ledger entries" />}
          </div>
        </div>
      )}

      {tab === "rules" && (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-sm">
            <thead><tr><th className="th cursor-default">Party</th><th className="th cursor-default">Product</th><th className="th cursor-default text-right">%</th></tr></thead>
            <tbody>
              {myRules.slice(0, 300).map((r) => (
                <tr key={r.id}><td className="td">{ptMap.get(r.partyId)?.name ?? r.partyId}</td><td className="td">{pMap.get(r.productId)?.name ?? r.productId}</td><td className="td text-right font-bold">{r.pct}%</td></tr>
              ))}
            </tbody>
          </table>
          {!myRules.length && <Empty title="No product-level rules" />}
        </div>
      )}
    </div>
  );
}

// =========================================================== Doctor commission rules (Doctor → Associated Party → Configured Products)
export function Commission() {
  const rules = useCollection("doctorCommissions");
  const doctors = useCollection("doctors");
  const products = useCollection("products");
  const parties = useCollection("parties");
  const [drId, setDrId] = useState("");
  const [partyId, setPartyId] = useState("");
  const [newProdId, setNewProdId] = useState("");
  const [newPct, setNewPct] = useState("");
  const [editRuleId, setEditRuleId] = useState<string | null>(null);
  const [editPct, setEditPct] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const pMap = useMemo(() => new Map((products.data ?? []).map((p) => [p.id, p])), [products.data]);
  const ptMap = useMemo(() => new Map((parties.data ?? []).map((p) => [p.id, p])), [parties.data]);

  const activeDoctors = useMemo(
    () => (doctors.data ?? []).filter((d) => d.active !== false).sort((a, b) => String(a.name).localeCompare(String(b.name))),
    [doctors.data],
  );
  const selectedDr = useMemo(() => activeDoctors.find((d) => d.id === drId) ?? null, [activeDoctors, drId]);

  const linkedPartyIdsByDr = useMemo(() => {
    const map = new Map<string, Set<string>>();
    const add = (did: string, pid: string) => {
      if (!did || !pid) return;
      const set = map.get(did) ?? new Set<string>();
      set.add(pid);
      map.set(did, set);
    };
    for (const d of doctors.data ?? []) {
      if (d.relatedPartyId) add(d.id, String(d.relatedPartyId));
      if (Array.isArray(d.relatedPartyIds)) {
        for (const pid of d.relatedPartyIds) if (pid) add(d.id, String(pid));
      }
    }
    for (const p of parties.data ?? []) {
      if (p.active !== false && p.relatedDoctorId) add(String(p.relatedDoctorId), p.id);
    }
    for (const r of rules.data ?? []) {
      const dc = String(r.drCode ?? "");
      const pid = String(r.partyId ?? "");
      if (dc && pid) add(dc, pid);
    }
    return map;
  }, [doctors.data, parties.data, rules.data]);

  const drOpts = useMemo(
    () => activeDoctors.map((d) => {
      const count = linkedPartyIdsByDr.get(d.id)?.size ?? 0;
      return {
        id: d.id,
        label: String(d.name ?? ""),
        sub: [d.code, d.areaName, `${count} ${count === 1 ? "party" : "parties"}`, d.commissionPct ? `Default ${d.commissionPct}%` : ""].filter(Boolean).join(" · "),
      };
    }),
    [activeDoctors, linkedPartyIdsByDr],
  );

  const associatedParties = useMemo(() => {
    if (!drId) return [];
    const ids = linkedPartyIdsByDr.get(drId) ?? new Set<string>();
    const list: Doc[] = [];
    for (const pid of ids) {
      const pt = ptMap.get(pid);
      if (pt && pt.active !== false) list.push(pt);
    }
    return list.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }, [drId, linkedPartyIdsByDr, ptMap]);

  // Auto-select the associated party whenever a doctor has exactly one linked party.
  useEffect(() => {
    if (!drId) {
      setPartyId("");
      return;
    }
    if (associatedParties.length === 1) {
      setPartyId(associatedParties[0].id);
    } else if (!associatedParties.some((p) => p.id === partyId)) {
      setPartyId("");
    }
    setNewProdId("");
    setNewPct("");
    setEditRuleId(null);
  }, [drId, associatedParties, partyId]);

  const partyOpts = useMemo(
    () => associatedParties.map((p) => ({
      id: p.id,
      label: String(p.name ?? ""),
      sub: [p.areaName, p.mrName].filter(Boolean).join(" · "),
    })),
    [associatedParties],
  );

  const ready = !!(rules.data && doctors.data && products.data && parties.data);
  const configuredRows = useMemo(() => {
    if (!ready || !drId || !partyId) return null;
    return rules.data!
      .filter((r) => (r.drCode === drId || (selectedDr?.code && r.drCode === selectedDr.code)) && r.partyId === partyId)
      .map((r): Doc => {
        const prod = pMap.get(r.productId);
        return {
          ...r,
          product: prod?.name ?? r.productId ?? "—",
          packing: prod?.packing ?? "",
          company: prod?.company ?? "",
        };
      })
      .sort((a, b) => String(a.product).localeCompare(String(b.product)));
  }, [ready, drId, partyId, rules.data, selectedDr, pMap]);

  const productOpts = useMemo(
    () => (products.data ?? [])
      .filter((p) => p.active !== false)
      .sort((a, b) => String(a.name).localeCompare(String(b.name)))
      .map((p) => ({ id: p.id, label: String(p.name ?? ""), sub: [p.packing, p.company].filter(Boolean).join(" · ") })),
    [products.data],
  );

  const saveRule = async (prodId: string, rawPct: string, existingDocId?: string) => {
    if (!drId || !partyId || !prodId) return;
    const pct = Math.max(0, Math.min(100, Number(rawPct) || 0));
    setBusy(true);
    try {
      const ruleId = existingDocId || `${drId}__${partyId}__${prodId}`;
      await setDoc(doc(db, "doctorCommissions", ruleId), {
        drCode: drId,
        doctorName: String(selectedDr?.name ?? ""),
        partyId,
        productId: prodId,
        pct,
        updatedAt: serverTimestamp(),
      }, { merge: true });
      notifyChanged("doctorCommissions");
      setNewProdId("");
      setNewPct("");
      setEditRuleId(null);
      setToast(`Saved ${pct}% commission for ${pMap.get(prodId)?.name ?? "product"}`);
    } catch (e: unknown) {
      setToast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const deleteRule = async (r: Doc) => {
    if (!confirm(`Remove commission rule for ${r.product}?`)) return;
    setBusy(true);
    try {
      await deleteDoc(doc(db, "doctorCommissions", r.id));
      notifyChanged("doctorCommissions");
      setToast(`Removed rule for ${r.product}`);
    } catch (e: unknown) {
      setToast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const avg = configuredRows?.length
    ? configuredRows.reduce((s, r) => s + (Number(r.pct) || 0), 0) / configuredRows.length
    : (rules.data?.length ? rules.data.reduce((s, r) => s + (Number(r.pct) || 0), 0) / rules.data.length : 0);

  const cols: Column<Doc>[] = [
    {
      key: "product",
      label: "Product",
      render: (r) => (
        <span>
          <span className="font-semibold text-ink">{r.product}</span>
          {(r.packing || r.company) && <span className="ml-1.5 text-xs text-muted">({[r.packing, r.company].filter(Boolean).join(" · ")})</span>}
        </span>
      ),
    },
    {
      key: "pct",
      label: "Commission %",
      align: "right",
      value: (r) => Number(r.pct) || 0,
      render: (r) => editRuleId === r.id ? (
        <div className="inline-flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <input
            type="number"
            step="0.01"
            min={0}
            max={100}
            value={editPct}
            onChange={(e) => setEditPct(e.target.value)}
            className="w-20 rounded border border-brand-400 px-2 py-1 text-right text-xs font-bold tabular-nums outline-none"
            autoFocus
          />
          <button type="button" disabled={busy} onClick={() => saveRule(r.productId, editPct, r.id)} className="rounded bg-emerald-600 p-1 text-white" title="Save"><Check className="size-3.5" /></button>
        </div>
      ) : (
        <Badge color={r.pct >= 50 ? "red" : r.pct >= 35 ? "amber" : "green"}>{r.pct}%</Badge>
      ),
    },
    {
      key: "actions",
      label: "",
      align: "right",
      render: (r) => (
        <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="rounded-lg p-1.5 text-muted hover:bg-brand-50 hover:text-brand-700"
            onClick={() => { setEditRuleId(r.id); setEditPct(String(r.pct ?? 0)); }}
            title="Edit commission %"
          >
            <Pencil className="size-3.5" />
          </button>
          <button
            type="button"
            disabled={busy}
            className="rounded-lg p-1.5 text-muted hover:bg-rose-50 hover:text-rose-600"
            onClick={() => deleteRule(r)}
            title="Delete rule"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader title="Commission" icon={Percent} tone="violet" subtitle="Select Doctor → Associated Party → View or configure Product commission %" />

      <div className="mb-3 grid gap-3 rounded-2xl border border-line bg-white p-3.5 shadow-sm md:grid-cols-2">
        <div>
          <span className="label">1. Select Doctor *</span>
          <SearchSelect
            options={drOpts}
            value={drId}
            onChange={(v) => setDrId(v)}
            placeholder="Search doctor name, code, area…"
          />
        </div>
        <div>
          <span className="label">
            2. Associated Party {drId ? `(${associatedParties.length})` : ""}
          </span>
          <SearchSelect
            options={partyOpts}
            value={partyId}
            onChange={setPartyId}
            disabled={!drId}
            clearable={associatedParties.length !== 1}
            placeholder={!drId ? "Select a doctor first…" : associatedParties.length === 0 ? "No associated party found" : "Select associated party…"}
          />
        </div>
      </div>

      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatCard label={drId && partyId ? "Configured products" : "Total rules"} value={drId && partyId ? (configuredRows?.length ?? 0) : (rules.data?.length ?? 0)} icon={Package} tone="violet" />
        <StatCard label={selectedDr ? "Dr. default %" : "Doctors"} value={selectedDr ? Number(selectedDr.commissionPct ?? 0) : activeDoctors.length} hint={selectedDr ? selectedDr.name : undefined} icon={Stethoscope} tone="sky" delay={0.05} />
        <StatCard label="Associated parties" value={drId ? associatedParties.length : new Set((rules.data ?? []).map((r) => r.partyId)).size} icon={Store} tone="emerald" delay={0.1} />
        <StatCard label="Average %" value={Math.round(avg)} icon={Percent} tone="amber" delay={0.15} />
      </div>

      {!drId ? (
        <Card className="py-12 text-center text-sm text-muted">
          <Stethoscope className="mx-auto mb-2 size-7 text-slate-300" />
          Select a <b>Doctor</b> above to see associated parties and configured product commission rules.
        </Card>
      ) : !partyId ? (
        <Card className="py-12 text-center text-sm text-muted">
          <Store className="mx-auto mb-2 size-7 text-slate-300" />
          {associatedParties.length === 0
            ? "No party is linked to this doctor yet. Link a party in Doctors or Parties first."
            : `Select one of the ${associatedParties.length} associated parties above to view configured product commissions.`}
        </Card>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-end gap-2 rounded-2xl border border-brand-200 bg-brand-50/30 p-3">
            <div className="min-w-64 flex-1">
              <span className="label">Add / Update Product Commission</span>
              <SearchSelect options={productOpts} value={newProdId} onChange={setNewProdId} placeholder="Search product to configure…" />
            </div>
            <label className="w-32">
              <span className="label">Commission %</span>
              <input
                type="number"
                step="0.01"
                min={0}
                max={100}
                placeholder="0"
                value={newPct}
                onChange={(e) => setNewPct(e.target.value)}
                className="input h-10 bg-white text-right font-bold tabular-nums"
              />
            </label>
            <button
              type="button"
              disabled={busy || !newProdId}
              onClick={() => saveRule(newProdId, newPct)}
              className="btn-primary h-10 shrink-0"
            >
              <Plus className="size-4" /> Save rule
            </button>
          </div>
          <DataTable
            rows={configuredRows}
            columns={cols}
            exportName={`commission_${selectedDr?.name ?? drId}_${ptMap.get(partyId)?.name ?? partyId}`}
            initialSort={{ key: "product", dir: "asc" }}
            pageSize={50}
            searchPlaceholder="Search configured products…"
          />
        </>
      )}
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

// =========================================================== Salesmen & users
export function Team() {
  const { data, error, refresh } = useCollection("users");
  const areas = useCollection("areas");
  const products = useCollection("products");
  const parties = useCollection("parties");
  const settingsQ = useCollection("settings");
  const [create, setCreate] = useState(false);
  const [showCreatePw, setShowCreatePw] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);
  const [credUser, setCredUser] = useState<Doc | null>(null);
  const [credName, setCredName] = useState("");
  const [credUsername, setCredUsername] = useState("");
  const [credPassword, setCredPassword] = useState("");
  const [credEmail, setCredEmail] = useState("");
  const [credMobile, setCredMobile] = useState("");
  const [credRole, setCredRole] = useState("mr");
  const [credActive, setCredActive] = useState(true);
  const [showCredPw, setShowCredPw] = useState(false);
  const [credErr, setCredErr] = useState<string | null>(null);
  const [configUser, setConfigUser] = useState<Doc | null>(null);
  const [cfgOnlySelectedCos, setCfgOnlySelectedCos] = useState(false);
  const [cfgCompanies, setCfgCompanies] = useState<string[]>([]);
  const [cfgCanBill, setCfgCanBill] = useState(false);
  const [cfgCanAdvance, setCfgCanAdvance] = useState(false);
  const [cfgAllowCalculator, setCfgAllowCalculator] = useState(false);
  const [cfgPartyMode, setCfgPartyMode] = useState<PartyVisibilityMode>("own");
  const [cfgPartyIds, setCfgPartyIds] = useState<string[]>([]);
  const [cfgPartySearch, setCfgPartySearch] = useState("");
  const [cfgShowAllOutstanding, setCfgShowAllOutstanding] = useState(false);
  const [cfgCommPct, setCfgCommPct] = useState("5");
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const aMap = byId(areas.data);

  const saleControls = useMemo(
    () => ((settingsQ.data ?? []).find((s) => s.id === "saleControls") ?? {}) as SaleControlsConfig,
    [settingsQ.data],
  );
  const allCompanies = useMemo(
    () => [...new Set((products.data ?? []).map((p) => String(p.company ?? "").trim()).filter(Boolean))].sort(),
    [products.data],
  );
  const activeParties = useMemo(
    () => (parties.data ?? []).filter((p) => p.active !== false).sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? ""))),
    [parties.data],
  );

  const openAccessConfig = (u: Doc) => {
    const r = saleControls.mrRules?.[u.id] ?? {};
    setConfigUser(u);
    setCfgOnlySelectedCos(r.mode === "onlySelected");
    setCfgCompanies(Array.isArray(r.allowedCompanies) ? r.allowedCompanies.map(String) : []);
    setCfgCanBill(r.canGenerateBill === true);
    setCfgCanAdvance(r.canAdvanceStage === true);
    setCfgAllowCalculator(r.allowCalculator === true);
    setCfgPartyMode(r.partyMode === "all" || r.partyMode === "selected" || r.partyMode === "own" ? r.partyMode : "own");
    setCfgPartyIds(Array.isArray(r.allowedPartyIds) ? r.allowedPartyIds.map(String) : []);
    setCfgPartySearch("");
    setCfgShowAllOutstanding(r.showAllOutstanding === true);
    setCfgCommPct(String(u.commissionPct ?? 5));
  };

  const openCredentials = (u: Doc) => {
    setCredUser(u);
    setCredName(String(u.name ?? ""));
    setCredUsername(String(u.username ?? ""));
    setCredPassword("");
    setCredEmail(String(u.email ?? ""));
    setCredMobile(String(u.mobile ?? ""));
    setCredRole(String(u.role ?? "mr"));
    setCredActive(u.active !== false);
    setShowCredPw(false);
    setCredErr(null);
  };

  const saveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!credUser) return;
    setCredErr(null);
    const uname = credUsername.trim().toLowerCase();
    if (!uname || /\s/.test(uname) || uname.includes("@")) {
      setCredErr("Username is required and cannot contain spaces or @.");
      return;
    }
    if (credUser.hasLogin === false && credPassword.length < 6) {
      setCredErr("Set a password (min 6 characters) to activate this salesman's login.");
      return;
    }
    if (credPassword && credPassword.length < 6) {
      setCredErr("New password must be at least 6 characters.");
      return;
    }
    setBusy(true);
    try {
      await api("updateUser", {
        uid: credUser.id,
        name: credName.trim(),
        username: uname,
        mobile: credMobile.trim(),
        role: credRole,
        active: credActive,
        ...(credEmail.trim() ? { email: credEmail.trim().toLowerCase() } : {}),
        ...(credPassword ? { password: credPassword } : {}),
      });
      invalidate("users");
      refresh();
      const label = credUser.hasLogin === false && credPassword ? `Login created for ${credName.trim()} (@${uname})` : `Updated login for ${credName.trim()} (@${uname})`;
      setCredUser(null);
      setToast(label);
    } catch (err: unknown) {
      setCredErr(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const saveAccessConfig = async () => {
    if (!configUser) return;
    setBusy(true);
    try {
      const existingRules = { ...(saleControls.mrRules ?? {}) };
      const curRule = existingRules[configUser.id] ?? {};
      existingRules[configUser.id] = {
        ...curRule,
        mode: cfgOnlySelectedCos ? "onlySelected" : "all",
        allowedCompanies: cfgOnlySelectedCos ? cfgCompanies : [],
        canGenerateBill: cfgCanBill,
        canAdvanceStage: cfgCanAdvance,
        allowCalculator: cfgAllowCalculator,
        partyMode: cfgPartyMode,
        allowedPartyIds: cfgPartyMode === "selected" ? cfgPartyIds : [],
        showAllOutstanding: cfgShowAllOutstanding,
      };
      await Promise.all([
        setDoc(doc(db, "settings", "saleControls"), { mrRules: existingRules, updatedAt: serverTimestamp() }, { merge: true }),
        api("updateUser", { uid: configUser.id, commissionPct: Number(cfgCommPct) || 0 }),
      ]);
      notifyChanged("settings");
      invalidate("users");
      refresh();
      setConfigUser(null);
      setToast(`Updated access configuration for ${configUser.name}`);
    } catch (e: unknown) {
      setToast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const cols: Column<Doc>[] = [
    {
      key: "name",
      label: "Name",
      render: (u) => (
        <div className="flex items-center gap-3">
          <Avatar name={u.name} size={32} />
          <div>
            <div className="flex flex-wrap items-center gap-1.5 font-semibold">
              <span>{u.name}</span>
              {u.hasLogin === false && <Badge color="amber">No login</Badge>}
              {u.active === false && <Badge color="red">Disabled</Badge>}
            </div>
            <div className="text-xs text-muted">@{u.username || "—"}</div>
          </div>
        </div>
      ),
    },
    { key: "role", label: "Role", render: (u) => <Badge color={u.role === "admin" || u.role === "superadmin" ? "amber" : u.role === "manager" ? "blue" : "green"}>{u.role}</Badge> },
    { key: "commissionPct", label: "Comm %", align: "right", value: (u) => Number(u.commissionPct ?? 5), render: (u) => u.role === "admin" || u.role === "superadmin" ? "—" : <Badge color="violet">{Number(u.commissionPct ?? 5).toFixed(1)}%</Badge> },
    { key: "mobile", label: "Mobile" },
    {
      key: "companies",
      label: "Allowed Companies",
      value: (u) => {
        const r = saleControls.mrRules?.[u.id];
        return r?.mode === "onlySelected" ? (r.allowedCompanies ?? []).join(", ") : "All";
      },
      render: (u) => {
        if (u.role === "admin" || u.role === "superadmin") return <Badge color="amber">All (Admin)</Badge>;
        const r = saleControls.mrRules?.[u.id];
        if (r?.mode !== "onlySelected") return <Badge color="green">All companies</Badge>;
        const cos = r.allowedCompanies ?? [];
        return (
          <div className="flex max-w-52 flex-wrap gap-1">
            {cos.slice(0, 2).map((c) => <Badge key={c} color="blue">{c}</Badge>)}
            {cos.length > 2 && <Badge>+{cos.length - 2}</Badge>}
            {cos.length === 0 && <Badge color="red">None</Badge>}
          </div>
        );
      },
    },
    {
      key: "billAccess",
      label: "Party / O/S / Bill Access",
      value: (u) => {
        const r = saleControls.mrRules?.[u.id];
        return `${r?.partyMode || "own"} ${r?.showAllOutstanding ? "allOS" : "ownOS"} ${r?.canGenerateBill ? "Bill" : ""} ${r?.canAdvanceStage ? "Stage" : ""} ${r?.allowCalculator ? "Calc" : ""}`;
      },
      render: (u) => {
        if (u.role === "admin" || u.role === "superadmin") return <span className="text-xs text-muted">Full access</span>;
        const r = saleControls.mrRules?.[u.id] ?? {};
        const pMode = r.partyMode === "all" ? "All parties" : r.partyMode === "selected" ? `${(r.allowedPartyIds ?? []).length} parties` : "User parties";
        return (
          <div className="flex max-w-64 flex-wrap gap-1">
            <Badge color={r.partyMode === "all" ? "green" : r.partyMode === "selected" ? "blue" : "gray"}>{pMode}</Badge>
            <Badge color={r.showAllOutstanding ? "violet" : "gray"}>{r.showAllOutstanding ? "All O/S ✓" : "Own O/S"}</Badge>
            <Badge color={r.canGenerateBill ? "green" : "gray"}>{r.canGenerateBill ? "Bill ✓" : "Bill ✕"}</Badge>
            <Badge color={r.canAdvanceStage ? "blue" : "gray"}>{r.canAdvanceStage ? "Next stage ✓" : "Next stage ✕"}</Badge>
            {r.allowCalculator && <Badge color="violet">Calc ✓</Badge>}
          </div>
        );
      },
    },
    { key: "areas", label: "Areas", value: (u) => (u.areaIds ?? []).map((id: string) => aMap.get(id)?.name).join(", ") },
    {
      key: "actions",
      label: "",
      render: (u) => (
        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            title="Create or change username & password"
            className={clsx(
              "inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold",
              u.hasLogin === false ? "bg-amber-100 text-amber-800 hover:bg-amber-200" : "bg-slate-100 text-ink hover:bg-slate-200",
            )}
            onClick={(e) => { e.stopPropagation(); openCredentials(u); }}
          >
            <KeyRound className="size-3.5" />
            {u.hasLogin === false ? "Set login" : "Login"}
          </button>
          {u.role !== "admin" && u.role !== "superadmin" && (
            <button type="button" className="rounded-lg bg-brand-50 px-2.5 py-1 text-xs font-bold text-brand-700 hover:bg-brand-100" onClick={(e) => { e.stopPropagation(); openAccessConfig(u); }}>
              Configure
            </button>
          )}
        </div>
      ),
    },
  ];
  const submit = async (f: FormData) => {
    setCreateErr(null);
    setBusy(true);
    try {
      await api("createUser", { ...Object.fromEntries(["name", "username", "email", "mobile", "password", "role"].map((k) => [k, String(f.get(k) ?? "")])), commissionPct: Number(f.get("commissionPct")) || 5 });
      setCreate(false);
      setShowCreatePw(false);
      setToast("User login created");
      invalidate("users");
      refresh();
    } catch (e: unknown) {
      setCreateErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PageHeader title="Salesmen & Access Config" icon={UserCog} tone="amber" subtitle="Create salesman logins, change username/password, manufacturer visibility & permissions" actions={<button className="btn-primary" onClick={() => { setCreateErr(null); setShowCreatePw(false); setCreate(true); }}><UserPlus className="size-4" /> New salesman / user</button>} />
      {error && <ErrorBox error={error} />}
      <DataTable rows={data} columns={cols} onRowClick={(u) => (u.role !== "admin" && u.role !== "superadmin" ? openAccessConfig(u) : openCredentials(u))} exportName="users" initialSort={{ key: "name", dir: "asc" }} searchPlaceholder="Search name, username, code…" />
      <Modal open={create} onClose={() => setCreate(false)} title="Create salesman / app login" subtitle="Username & password work for both Salesman App and Admin Panel">
        <form action={submit} className="grid grid-cols-2 gap-3.5">
          {createErr && <div className="col-span-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">{createErr}</div>}
          <label className="col-span-2"><span className="label">Full name *</span><input name="name" className="input" placeholder="e.g. Pradip Kanani" required /></label>
          <label><span className="label">Username *</span><input name="username" className="input lowercase" placeholder="e.g. pradip" required /></label>
          <label><span className="label">Mobile</span><input name="mobile" className="input" placeholder="Optional" /></label>
          <label>
            <span className="label">Password * (min 6 chars)</span>
            <div className="relative">
              <input name="password" type={showCreatePw ? "text" : "password"} minLength={6} className="input pr-9" required />
              <button type="button" onClick={() => setShowCreatePw((v) => !v)} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink">
                {showCreatePw ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          </label>
          <label><span className="label">Role</span><select name="role" defaultValue="mr" className="input"><option value="mr">Salesman (MR)</option><option value="manager">Manager</option><option value="admin">Admin</option></select></label>
          <label className="col-span-2"><span className="label">Email (optional — auto-generated from username if blank)</span><input name="email" type="email" className="input" placeholder="username@mediport.neosoft.app" /></label>
          <label className="col-span-2"><span className="label">Salesman Commission % (pre-GST)</span><input name="commissionPct" type="number" step="0.1" min={0} max={100} defaultValue={5} className="input" /></label>
          <button className="btn-primary col-span-2 mt-1" disabled={busy}>{busy ? "Creating…" : "Create login"}</button>
        </form>
      </Modal>
      <Modal
        open={!!credUser}
        onClose={() => setCredUser(null)}
        width={520}
        title={credUser?.hasLogin === false ? `Create Login · ${credUser?.name ?? ""}` : `Username & Password · ${credUser?.name ?? ""}`}
        subtitle={credUser?.hasLogin === false ? "Activate Firebase login so this salesman can sign into the app" : "Change username, reset password, or enable/disable this account"}
      >
        {credUser && (
          <form onSubmit={saveCredentials} className="grid grid-cols-2 gap-3.5">
            {credErr && <div className="col-span-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">{credErr}</div>}
            <label className="col-span-2"><span className="label">Full name *</span><input className="input" value={credName} onChange={(e) => setCredName(e.target.value)} required /></label>
            <label><span className="label">Username *</span><input className="input lowercase" value={credUsername} onChange={(e) => setCredUsername(e.target.value)} placeholder="pradip" required /></label>
            <label><span className="label">Mobile</span><input className="input" value={credMobile} onChange={(e) => setCredMobile(e.target.value)} /></label>
            <label className="col-span-2">
              <span className="label">{credUser.hasLogin === false ? "Password * (min 6 chars)" : "New password (leave blank to keep current)"}</span>
              <div className="relative">
                <input
                  type={showCredPw ? "text" : "password"}
                  className="input pr-9"
                  value={credPassword}
                  onChange={(e) => setCredPassword(e.target.value)}
                  minLength={6}
                  required={credUser.hasLogin === false}
                  placeholder={credUser.hasLogin === false ? "Enter password (min 6 characters)" : "Enter new password only if changing…"}
                />
                <button type="button" onClick={() => setShowCredPw((v) => !v)} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink">
                  {showCredPw ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </label>
            <label>
              <span className="label">Role</span>
              <select className="input" value={credRole} onChange={(e) => setCredRole(e.target.value)}>
                <option value="mr">Salesman (MR)</option>
                <option value="manager">Manager</option>
                <option value="admin">Admin</option>
                {credRole === "superadmin" && <option value="superadmin">Superadmin</option>}
              </select>
            </label>
            <label>
              <span className="label">Login email</span>
              <input type="email" className="input" value={credEmail} onChange={(e) => setCredEmail(e.target.value)} placeholder={`${(credUsername || "user").trim().toLowerCase()}@mediport.neosoft.app`} />
            </label>
            <label className="col-span-2 flex cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-slate-50/70 px-3 py-2 text-sm font-semibold">
              <input type="checkbox" checked={credActive} onChange={(e) => setCredActive(e.target.checked)} className="size-4 accent-emerald-600" />
              Account enabled (can sign in)
            </label>
            <div className="col-span-2 flex justify-end gap-2 border-t border-line pt-3">
              <button type="button" className="btn-ghost" onClick={() => setCredUser(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Saving…" : credUser.hasLogin === false ? "Create login" : "Save login changes"}</button>
            </div>
          </form>
        )}
      </Modal>
      <Modal open={!!configUser} onClose={() => setConfigUser(null)} width={680} title={`Salesman Access · ${configUser?.name ?? ""}`} subtitle="Control party access, outstanding visibility, manufacturers, and billing permissions">
        {configUser && (
          <div className="space-y-4">
            <div className="space-y-2 rounded-xl border border-line bg-slate-50/70 p-3.5">
              <div className="text-xs font-extrabold tracking-wide text-ink uppercase">Order, Billing &amp; Outstanding Permissions</div>
              <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold">
                <input type="checkbox" checked={cfgShowAllOutstanding} onChange={(e) => setCfgShowAllOutstanding(e.target.checked)} className="size-4 accent-violet-600" />
                Show all party outstanding (all salesmen&apos;s party dues in Outstanding, Dashboard &amp; Reports)
              </label>
              <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold">
                <input type="checkbox" checked={cfgCanBill} onChange={(e) => setCfgCanBill(e.target.checked)} className="size-4 accent-emerald-600" />
                Salesman can Generate Bill (convert pending order to billed)
              </label>
              <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold">
                <input type="checkbox" checked={cfgCanAdvance} onChange={(e) => setCfgCanAdvance(e.target.checked)} className="size-4 accent-brand-600" />
                Salesman can move order to Next Stage (Product ready / Dispatch / Delivered)
              </label>
              <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold">
                <input type="checkbox" checked={cfgAllowCalculator} onChange={(e) => setCfgAllowCalculator(e.target.checked)} className="size-4 accent-violet-600" />
                Show Calculator in MR App (GST &amp; Scheme / Final Rate calculator)
              </label>
              <label className="block pt-1">
                <span className="mb-1 block text-xs font-bold text-muted">Salesman Commission % (on pre-GST sales)</span>
                <input type="number" step="0.1" min={0} max={100} value={cfgCommPct} onChange={(e) => setCfgCommPct(e.target.value)} className="input h-9 max-w-44 text-sm" />
              </label>
            </div>

            <div className="space-y-2.5 rounded-xl border border-line bg-white p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-extrabold tracking-wide text-ink uppercase">Party Visibility (Parties &amp; Place Order)</span>
                <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-0.5 text-xs">
                  <button type="button" onClick={() => setCfgPartyMode("own")} className={clsx("rounded-md px-2.5 py-1 font-bold", cfgPartyMode === "own" ? "bg-white text-ink shadow-sm" : "text-muted")}>User&apos;s own parties</button>
                  <button type="button" onClick={() => setCfgPartyMode("all")} className={clsx("rounded-md px-2.5 py-1 font-bold", cfgPartyMode === "all" ? "bg-white text-emerald-700 shadow-sm" : "text-muted")}>All parties</button>
                  <button type="button" onClick={() => setCfgPartyMode("selected")} className={clsx("rounded-md px-2.5 py-1 font-bold", cfgPartyMode === "selected" ? "bg-white text-brand-700 shadow-sm" : "text-muted")}>Specific parties ({cfgPartyIds.length})</button>
                </div>
              </div>
              {cfgPartyMode === "own" ? (
                <div className="text-xs text-muted">
                  Salesman sees only parties assigned to <b>{configUser.name}</b> ({activeParties.filter((p) => p.mrId === configUser.id).length} assigned).
                </div>
              ) : cfgPartyMode === "all" ? (
                <div className="text-xs text-emerald-700 font-medium">
                  Salesman sees all active parties ({activeParties.length} parties) when viewing Parties and placing Orders.
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      className="input h-8 flex-1 text-xs"
                      value={cfgPartySearch}
                      onChange={(e) => setCfgPartySearch(e.target.value)}
                      placeholder="Search party name, area, salesman…"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const ownIds = activeParties.filter((p) => p.mrId === configUser.id).map((p) => p.id);
                        setCfgPartyIds((cur) => [...new Set([...cur, ...ownIds])]);
                      }}
                      className="rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-1 text-[11px] font-bold text-brand-700 hover:bg-brand-100"
                    >
                      + Include own ({activeParties.filter((p) => p.mrId === configUser.id).length})
                    </button>
                    {cfgPartyIds.length > 0 && (
                      <button type="button" onClick={() => setCfgPartyIds([])} className="rounded-lg border border-line px-2 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50">
                        Clear all
                      </button>
                    )}
                  </div>
                  <div className="max-h-48 grid grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                    {activeParties
                      .filter((p) => {
                        const q = cfgPartySearch.trim().toLowerCase();
                        return !q || `${p.name} ${p.areaName} ${p.mrName}`.toLowerCase().includes(q);
                      })
                      .slice(0, 120)
                      .map((p) => {
                        const checked = cfgPartyIds.includes(p.id);
                        return (
                          <label key={p.id} className={clsx("flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs", checked ? "border-brand-300 bg-brand-50 text-brand-900" : "border-line hover:bg-slate-50")}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => setCfgPartyIds((cur) => (e.target.checked ? [...cur, p.id] : cur.filter((x) => x !== p.id)))}
                              className="size-3.5 shrink-0 accent-brand-600"
                            />
                            <span className="min-w-0 flex-1 truncate font-semibold">
                              {p.name}{p.areaName ? <span className="font-normal text-muted"> ({p.areaName})</span> : null}
                            </span>
                          </label>
                        );
                      })}
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2 rounded-xl border border-line bg-white p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold tracking-wide text-ink uppercase">Manufacturer / Company Visibility</span>
                <div className="flex gap-1 rounded-lg bg-slate-100 p-0.5 text-xs">
                  <button type="button" onClick={() => setCfgOnlySelectedCos(false)} className={clsx("rounded-md px-2.5 py-1 font-bold", !cfgOnlySelectedCos ? "bg-white text-emerald-700 shadow-sm" : "text-muted")}>All companies</button>
                  <button type="button" onClick={() => setCfgOnlySelectedCos(true)} className={clsx("rounded-md px-2.5 py-1 font-bold", cfgOnlySelectedCos ? "bg-white text-brand-700 shadow-sm" : "text-muted")}>Only selected ({cfgCompanies.length})</button>
                </div>
              </div>
              {cfgOnlySelectedCos ? (
                <div className="max-h-56 grid grid-cols-1 gap-1.5 overflow-y-auto pt-1 sm:grid-cols-2">
                  {allCompanies.map((c) => {
                    const checked = cfgCompanies.includes(c);
                    return (
                      <label key={c} className={clsx("flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-semibold", checked ? "border-brand-300 bg-brand-50 text-brand-900" : "border-line hover:bg-slate-50")}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => setCfgCompanies((cur) => (e.target.checked ? [...cur, c] : cur.filter((x) => x !== c)))}
                          className="size-3.5 accent-brand-600"
                        />
                        <span className="truncate">{c}</span>
                      </label>
                    );
                  })}
                </div>
              ) : (
                <div className="text-xs text-muted">Salesman sees active products from all manufacturers (except globally blocked products).</div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-slate-50 px-3 py-2 text-xs font-bold text-ink hover:bg-slate-100"
                onClick={() => {
                  const target = configUser;
                  setConfigUser(null);
                  openCredentials(target);
                }}
              >
                <KeyRound className="size-3.5" />
                {configUser.hasLogin === false ? "Set username & password" : `Change @${configUser.username} login / password`}
              </button>
              <div className="flex gap-2">
                <button type="button" className="btn-ghost" onClick={() => setConfigUser(null)}>Cancel</button>
                <button type="button" className="btn-primary" disabled={busy} onClick={saveAccessConfig}>Save salesman access</button>
              </div>
            </div>
          </div>
        )}
      </Modal>
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

// =========================================================== Areas
export function Areas() {
  const { data, error, refresh } = useCollection("areas");
  const doctors = useCollection("doctors");
  const parties = useCollection("parties");
  const [edit, setEdit] = useState<Doc | null>(null);
  const count = (rows: Doc[] | null, id: string) => (rows ?? []).filter((r) => r.areaId === id && r.active !== false).length;
  const outstanding = (id: string) => (parties.data ?? []).filter((p) => p.areaId === id).reduce((s, p) => s + Math.max(0, Number(p.outstanding) || 0), 0);
  const cols: Column<Doc>[] = [
    { key: "name", label: "Area", render: (a) => <span className="font-semibold">{a.name}</span> },
    { key: "code", label: "Code" },
    { key: "parties", label: "Parties", align: "right", value: (a) => count(parties.data, a.id) },
    { key: "doctors", label: "Doctors", align: "right", value: (a) => count(doctors.data, a.id) },
    { key: "targetDoctors", label: "Doctor target", align: "right", value: (a) => Number(a.targetDoctors) || 0, render: (a) => (a.targetDoctors ? <Badge color="amber">{a.targetDoctors}</Badge> : "—") },
    { key: "outstanding", label: "Outstanding", align: "right", value: (a) => outstanding(a.id), render: (a) => inrShort(outstanding(a.id)) },
    { key: "edit", label: "", render: (a) => <button className="rounded-lg p-1.5 text-muted hover:bg-brand-50" onClick={(e) => { e.stopPropagation(); setEdit(a); }}><Pencil className="size-4" /></button> },
  ];
  const save = async (f: FormData) => {
    if (!edit) return;
    await updateDoc(doc(db, "areas", edit.id), { targetDoctors: Number(f.get("t")) || 0, name: edit.name, updatedAt: serverTimestamp() });
    setEdit(null);
    invalidate("areas");
    refresh();
  };
  return (
    <>
      <PageHeader title="Areas" icon={MapPinned} tone="rose" subtitle="Territories with party, doctor and outstanding coverage" />
      {error && <ErrorBox error={error} />}
      <DataTable rows={data} columns={cols} exportName="areas" initialSort={{ key: "name", dir: "asc" }} pageSize={50} searchPlaceholder="Search area…" />
      <Modal open={!!edit} onClose={() => setEdit(null)} title={`Doctor target · ${edit?.name ?? ""}`}>
        <form action={save} className="space-y-4">
          <label className="block"><span className="label">Doctors to cover per month</span><input name="t" type="number" defaultValue={edit?.targetDoctors ?? 0} className="input" /></label>
          <button className="btn-primary w-full">Save</button>
        </form>
      </Modal>
    </>
  );
}

// =========================================================== Companies
export function Companies() {
  const { data, error } = useCollection("companies");
  return (
    <>
      <PageHeader title="Companies" icon={Building2} tone="slate" subtitle="Firms and financial years (CompanyMaster)" />
      {error && <ErrorBox error={error} />}
      <div className="grid gap-4 lg:grid-cols-2">
        {(data ?? []).map((c, i) => (
          <Card key={c.id} className="p-6" delay={i * 0.06}>
            <div className="flex items-start gap-4">
              <div className="grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-slate-600 to-slate-800 text-white"><Building2 className="size-6" /></div>
              <div className="flex-1">
                <div className="text-lg font-extrabold">{c.name}</div>
                <div className="text-sm text-muted">{c.id} · {fmtDate(c.fromDate)} – {fmtDate(c.toDate)}</div>
              </div>
              <Badge color={c.toDate && c.toDate.seconds * 1000 > Date.now() ? "green" : "gray"}>{c.toDate && c.toDate.seconds * 1000 > Date.now() ? "Current" : "Closed"}</Badge>
            </div>
            <div className="mt-4">
              <KV label="Address" value={[c.address, c.city, c.state, c.pin].filter(Boolean).join(", ")} />
              <KV label="GSTIN" value={c.gstin} />
              <KV label="Drug licences" value={[c.dlNo1, c.dlNo2].filter(Boolean).join(" / ")} />
              <KV label="Phone" value={c.phone} />
              <KV label="Email" value={c.email} />
              <KV label="Bank" value={[c.bankName, c.bankAcNo, c.ifsc].filter(Boolean).join(" · ")} />
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}

export { statusColor };
