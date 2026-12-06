import { collection, doc, getDocs, limit, orderBy, query, serverTimestamp, updateDoc, where } from "firebase/firestore";
import { ShieldCheck, Building2, MapPinned, MapPinPlus, Package, Pencil, Percent, ShoppingCart, Stethoscope, Store, UserCog, UserPlus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { DataTable, type Column } from "../components/DataTable";
import { RATE_LABEL, useForms } from "../components/Forms";
import { BillPaymentModal } from "./Accounts";
import { BatchList } from "./Purchase";
import { Avatar, Badge, Card, Drawer, Empty, ErrorBox, KV, Modal, PageHeader, StatCard, statusColor, Toast } from "../components/ui";
import { api, db } from "../firebase";
import { byId, invalidate, notifyChanged, useCollection, type Doc } from "../lib/data";
import { useAuth } from "../auth";
import { fmtDate, inr, inrShort, num } from "../lib/format";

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
  const [appr, setAppr] = useState(params.get("approval") ?? "all");
  const drByParty = useMemo(() => {
    const m = new Map<string, string>();
    (doctors.data ?? []).forEach((d) => {
      if (d.active !== false && d.relatedPartyId && !m.has(d.relatedPartyId)) m.set(d.relatedPartyId, d.name);
    });
    return m;
  }, [doctors.data]);
  const drName = (p: Doc) => String(p.relatedDoctorName || drByParty.get(p.id) || "");
  const rows = useMemo(() => (data ?? []).filter((p) => p.active !== false && (type === "all" || p.partyType === type) && (appr === "all" || approvalOf(p) === appr)), [data, type, appr]);
  const pendingCount = (data ?? []).filter((p) => approvalOf(p) === "pending").length;
  const cols: Column<Doc>[] = [
    { key: "name", label: "Party", render: (p) => <div className="flex items-center gap-3"><Avatar name={p.name} size={32} /><div><div className="font-semibold">{p.name}</div><div className="flex items-center gap-1 text-xs text-muted">{p.code}{approvalOf(p) !== "approved" && <Badge color={statusColor(approvalOf(p))}>{approvalOf(p) === "pending" ? "awaiting approval" : "rejected"}</Badge>}</div></div></div> },
    { key: "partyType", label: "Type", render: (p) => <Badge color={p.partyType === "Doctor" ? "violet" : p.partyType === "Hospital" ? "blue" : "gray"}>{p.partyType}</Badge> },
    { key: "relatedDoctorName", label: "Doctor", value: (p) => drName(p), render: (p) => (drName(p) ? <span className="font-medium text-violet-700">{drName(p)}</span> : "—") },
    { key: "areaName", label: "Area" },
    { key: "mrName", label: "Salesman" },
    { key: "mobile", label: "Mobile" },
    { key: "gstNo", label: "GSTIN" },
    { key: "rateType", label: "Rate", value: (p) => rateLabel(p.rateType) },
    { key: "discountPct", label: "Disc %", align: "right", value: (p) => Number(p.discountPct) || 0 },
    { key: "scheme", label: "Scheme", render: (p) => (p.scheme ? <Badge color="violet">{p.scheme}</Badge> : "—") },
    { key: "lastOrderAt", label: "Last bill", value: (p) => p.lastOrderAt?.seconds ?? 0, render: (p) => fmtDate(p.lastOrderAt) },
    { key: "outstanding", label: "Outstanding", align: "right", value: (p) => Number(p.outstanding) || 0, render: (p) => <b className={p.outstanding > 0 ? "text-rose-600" : "text-emerald-600"}>{inr(p.outstanding)}</b> },
  ];
  const k = (f: (p: Doc) => boolean) => rows.filter(f).length;
  return (
    <>
      <PageHeader title="Parties" icon={Store} subtitle="Sale parties — customers, chemists, doctors and hospitals"
        actions={<button className="btn-primary" onClick={() => openForm("party")}><Store className="size-4" /> New party</button>} />
      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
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
            <div className="rounded-xl bg-rose-50 p-3"><div className="text-xs text-rose-700">Outstanding</div><div className="font-extrabold">{inr(p.outstanding)}</div></div>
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
          {tab === "bills" && extra && (extra.bills.length ? extra.bills.map((o) => (
            <div key={o.id} className="flex items-center justify-between border-b border-slate-100 py-2.5 text-sm">
              <div><b className="text-brand-700">{o.billNo || "#" + o.orderNo}</b> <span className="text-muted">· {fmtDate(o.dateKey)} · {o.items?.length} items</span></div>
              <div className="flex items-center gap-2">{o.isReturn ? <Badge color="violet">return</Badge> : <Badge color={statusColor(o.status)}>{o.status}</Badge>}<b>{inr(o.total)}</b></div>
            </div>
          )) : <Empty title="No bills" />)}
          {tab === "history" && extra && (extra.history.length ? extra.history.map((h) => (
            <div key={h.id} className="border-b border-slate-100 py-2.5">
              <div className="text-sm font-semibold">{h.productName}</div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {(h.entries ?? []).map((e: Doc, i: number) => <Badge key={i} color={i === 0 ? "green" : "gray"}>{fmtDate(e.date)} · {e.qty}{e.free ? `+${e.free}` : ""} @ ₹{e.rate}</Badge>)}
              </div>
            </div>
          )) : <Empty title="No purchase history" />)}
          {tab === "receipts" && extra && (extra.receipts.length ? extra.receipts.map((r) => (
            <div key={r.id} className="flex items-center justify-between border-b border-slate-100 py-2.5 text-sm">
              <div><Badge color={r.mode === "Cash" ? "green" : "blue"}>{r.mode}</Badge> <span className="ml-2 text-muted">{fmtDate(r.date)} · {r.reference}</span></div>
              <b className="text-emerald-600">{inr(r.amount)}</b>
            </div>
          )) : <Empty title="No receipts" />)}
        </div>
      )}
    </Drawer>
  );
}

// =========================================================== Products
export function Products() {
  const { data, error, refresh } = useCollection("products");
  const { open: openForm } = useForms();
  const [view, setView] = useState<Doc | null>(null);
  const [edit, setEdit] = useState<Doc | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [cat, setCat] = useState("all");
  const cats = useMemo(() => [...new Set((data ?? []).map((p) => p.category).filter(Boolean))].sort(), [data]);
  const rows = (data ?? []).filter((p) => cat === "all" || p.category === cat);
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
    { key: "saleBlocked", label: "Sale", value: (p) => (p.saleBlocked ? "Blocked" : "Allowed"), render: (p) => <Badge color={p.saleBlocked ? "red" : "green"}>{p.saleBlocked ? "Blocked" : "Allowed"}</Badge> },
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
        actions={<button className="btn-primary" onClick={() => openForm("product")}><Package className="size-4" /> New product</button>} />
      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Products" value={rows.length} icon={Package} tone="sky" />
        <StatCard label="Stock units" value={rows.reduce((s, p) => s + (Number(p.stock) || 0), 0)} icon={Package} tone="emerald" delay={0.05} />
        <StatCard label="Stock value (PTR)" value={rows.reduce((s, p) => s + (Number(p.stock) || 0) * (Number(p.ptr) || 0), 0)} money icon={Percent} tone="violet" delay={0.1} />
        <StatCard label="Out of stock" value={rows.filter((p) => Number(p.stock) <= 0).length} icon={Package} tone="rose" delay={0.15} />
      </div>
      {error && <ErrorBox error={error} />}
      <DataTable rows={data ? rows : null} columns={cols} onRowClick={setView} exportName="products" initialSort={{ key: "name", dir: "asc" }} searchPlaceholder="Search product, company, HSN…"
        toolbar={<select className="input w-auto py-2" value={cat} onChange={(e) => setCat(e.target.value)}><option value="all">All categories</option>{cats.map((c) => <option key={c}>{c}</option>)}</select>} />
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
            <button className="btn-ghost w-full" onClick={() => { const p = view; setView(null); openForm("product", p); }}><Pencil className="size-4" /> Edit product</button>
            <BatchList productId={view.id} />
          </div>
        )}
      </Drawer>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={`Edit rates · ${edit?.name ?? ""}`}>
        {edit && (
          <form action={save} className="grid grid-cols-2 gap-4">
            {[["mrp", "MRP"], ["ptr", "PTR (retail)"], ["pts", "PTS (sales)"], ["netRate", "Net rate"], ["gstPct", "GST %"], ["stock", "Stock"]].map(([k, l]) => (
              <label key={k}><span className="label">{l}</span><input name={k} type="number" step="0.01" defaultValue={edit[k]} className="input" /></label>
            ))}
            <button className="btn-primary col-span-2 mt-2">Save rates</button>
          </form>
        )}
      </Modal>
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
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
    { key: "name", label: "Doctor", render: (d) => <div className="flex items-center gap-3"><Avatar name={d.name} size={32} /><div><div className="font-semibold">{d.name}</div><div className="text-xs text-muted">{d.code || d.degree}</div></div></div> },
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
    { key: "commissionPct", label: "Default %", align: "right", render: (d) => (d.commissionPct ? <Badge color="violet">{d.commissionPct}%</Badge> : "—") },
    { key: "rules", label: "Product rules", align: "right", value: (d) => ruleCount.get(d.id) ?? 0 },
    { key: "visitCount", label: "Visits", align: "right", value: (d) => Number(d.visitCount) || 0 },
    { key: "lastVisitAt", label: "Last visit", value: (d) => d.lastVisitAt?.seconds ?? 0, render: (d) => fmtDate(d.lastVisitAt) },
  ];
  const myRules = (rules.data ?? []).filter((r) => r.drCode === open?.id);
  return (
    <>
      <PageHeader title="Doctors" icon={Stethoscope} tone="violet" subtitle="Doctor master with linked parties and commission rules"
        actions={<><button className="btn-ghost" onClick={() => openForm("visit")}><MapPinPlus className="size-4" /> Add visit</button><button className="btn-primary" onClick={() => openForm("doctor")}><UserPlus className="size-4" /> Add doctor</button></>} />
      {error && <ErrorBox error={error} />}
      <DataTable rows={data ? rows : null} columns={cols} onRowClick={setOpen} exportName="doctors" initialSort={{ key: "name", dir: "asc" }} searchPlaceholder="Search doctor, area, party…" />
      <Drawer open={!!open} onClose={() => setOpen(null)} width={680} title={open?.name} subtitle={open && `${open.areaName || "—"} · ${myRules.length} commission rules`}>
        {open && (
          <div className="space-y-5">
            <div className="flex gap-2">
              <button className="btn-primary flex-1" onClick={() => { const d = open; setOpen(null); openForm("visit", null, { doctorId: d.id }); }}><MapPinPlus className="size-4" /> Add visit</button>
              <button className="btn-ghost" onClick={() => { const d = open; setOpen(null); openForm("doctor", d); }}><Pencil className="size-4" /> Edit doctor</button>
            </div>
            <div>
              <KV label="Doctor code" value={open.code} />
              <KV label="Degree" value={open.degree} />
              <KV label="Mobile" value={open.mobile} />
              <KV label="Linked parties" value={linkedParties(open).length ? <div className="flex flex-wrap gap-1.5">{linkedParties(open).map((n) => <Badge key={n} color="blue">{n}</Badge>)}</div> : ""} />
              <KV label="Default commission" value={open.commissionPct ? `${open.commissionPct}%` : ""} />
              <KV label="Birthdate" value={open.birthDate ? fmtDate(open.birthDate) : ""} />
              <KV label="Anniversary" value={open.anniversaryDate ? fmtDate(open.anniversaryDate) : ""} />
            </div>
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
          </div>
        )}
      </Drawer>
    </>
  );
}

// =========================================================== Doctor commission rules
export function Commission() {
  const rules = useCollection("doctorCommissions");
  const doctors = useCollection("doctors");
  const products = useCollection("products");
  const parties = useCollection("parties");
  const dMap = byId(doctors.data), pMap = byId(products.data), ptMap = byId(parties.data);
  const ready = rules.data && doctors.data && products.data && parties.data;
  const rows = useMemo(() => (ready ? rules.data!.map((r): Doc => ({ ...r, doctor: dMap.get(r.drCode)?.name ?? r.doctorName ?? r.drCode, party: ptMap.get(r.partyId)?.name ?? r.partyId, product: pMap.get(r.productId)?.name ?? r.productId })) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ready]);
  const avg = rows?.length ? rows.reduce((s, r) => s + Number(r.pct), 0) / rows.length : 0;
  const cols: Column<Doc>[] = [
    { key: "doctor", label: "Doctor", render: (r) => <span className="font-semibold">{r.doctor}</span> },
    { key: "party", label: "Party" },
    { key: "product", label: "Product" },
    { key: "pct", label: "Commission %", align: "right", value: (r) => Number(r.pct), render: (r) => <Badge color={r.pct >= 50 ? "red" : r.pct >= 35 ? "amber" : "green"}>{r.pct}%</Badge> },
  ];
  return (
    <>
      <PageHeader title="Doctor Commission" icon={Percent} tone="violet" subtitle="Doctor × party × product commission rules (DrCommisionMaster)" />
      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Rules" value={rows?.length ?? 0} icon={Percent} tone="violet" />
        <StatCard label="Doctors" value={new Set(rows?.map((r) => r.drCode)).size} icon={Stethoscope} tone="sky" delay={0.05} />
        <StatCard label="Parties" value={new Set(rows?.map((r) => r.partyId)).size} icon={Store} tone="emerald" delay={0.1} />
        <StatCard label="Average %" value={Math.round(avg)} icon={Percent} tone="amber" delay={0.15} />
      </div>
      <DataTable rows={rows} columns={cols} exportName="doctor_commission_rules" initialSort={{ key: "doctor", dir: "asc" }} pageSize={50} searchPlaceholder="Search doctor, party, product…" />
    </>
  );
}

// =========================================================== Salesmen & users
export function Team() {
  const { data, error, refresh } = useCollection("users");
  const areas = useCollection("areas");
  const [create, setCreate] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const aMap = byId(areas.data);
  const cols: Column<Doc>[] = [
    { key: "name", label: "Name", render: (u) => <div className="flex items-center gap-3"><Avatar name={u.name} size={32} /><div><div className="font-semibold">{u.name}</div><div className="text-xs text-muted">@{u.username}</div></div></div> },
    { key: "role", label: "Role", render: (u) => <Badge color={u.role === "admin" || u.role === "superadmin" ? "amber" : u.role === "manager" ? "blue" : "green"}>{u.role}</Badge> },
    { key: "mobile", label: "Mobile" },
    { key: "email", label: "Login email", render: (u) => u.email || <span className="text-muted">—</span> },
    { key: "salesmanCode", label: "Salesman code" },
    { key: "login", label: "App login", value: (u) => (u.hasLogin === false ? "No" : "Yes"), render: (u) => <Badge color={u.hasLogin === false ? "gray" : "green"}>{u.hasLogin === false ? "Not created" : "Active"}</Badge> },
    { key: "areas", label: "Areas", value: (u) => (u.areaIds ?? []).map((id: string) => aMap.get(id)?.name).join(", ") },
  ];
  const submit = async (f: FormData) => {
    setBusy(true);
    try {
      await api("createUser", Object.fromEntries(["name", "username", "email", "mobile", "password", "role"].map((k) => [k, String(f.get(k) ?? "")])));
      setCreate(false);
      setToast("User created");
      invalidate("users");
      refresh();
    } catch (e: any) {
      setToast(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PageHeader title="Salesmen & Users" icon={UserCog} tone="amber" subtitle="Salesmen and app logins" actions={<button className="btn-primary" onClick={() => setCreate(true)}><UserPlus className="size-4" /> New user</button>} />
      {error && <ErrorBox error={error} />}
      <DataTable rows={data} columns={cols} exportName="users" initialSort={{ key: "name", dir: "asc" }} searchPlaceholder="Search name, username, code…" />
      <Modal open={create} onClose={() => setCreate(false)} title="Create app login">
        <form action={submit} className="grid grid-cols-2 gap-4">
          <label className="col-span-2"><span className="label">Full name</span><input name="name" className="input" required /></label>
          <label><span className="label">Username</span><input name="username" className="input" required /></label>
          <label><span className="label">Mobile</span><input name="mobile" className="input" /></label>
          <label className="col-span-2"><span className="label">Email</span><input name="email" type="email" className="input" required /></label>
          <label><span className="label">Temporary password</span><input name="password" minLength={6} className="input" required /></label>
          <label><span className="label">Role</span><select name="role" className="input"><option value="mr">Medical rep</option><option value="manager">Manager</option><option value="admin">Admin</option></select></label>
          <button className="btn-primary col-span-2 mt-2" disabled={busy}>{busy ? "Creating…" : "Create user"}</button>
        </form>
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
