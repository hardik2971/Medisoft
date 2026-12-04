import clsx from "clsx";
import { addDoc, collection, doc, getDoc, getDocs, increment, limit, orderBy, query, serverTimestamp, Timestamp, updateDoc, where, writeBatch } from "firebase/firestore";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown, History, Lock, MapPinPlus, Minus, PackagePlus, Plus, Search, ShoppingBag, ShoppingCart, Stethoscope, Store, Trash2, Wallet, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { useAuth } from "../auth";
import { api, db } from "../firebase";
import { notifyChanged, useCollection, type Doc } from "../lib/data";
import { fmtDate, fmtExpiry, inr, toDate } from "../lib/format";
import { DateInput } from "./DateInput";
import { Badge, Drawer, Toast } from "./ui";

// ------------------------------------------------------------------ create/edit context
export type FormKind = "doctor" | "party" | "order" | "visit" | "product";
interface Open { kind: FormKind; doc?: Doc | null; preset?: Record<string, any> }
const Ctx = createContext<{ open: (kind: FormKind, doc?: Doc | null, preset?: Record<string, any>) => void }>({ open: () => {} });
export const useForms = () => useContext(Ctx);

export function FormsProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Open | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const close = () => setState(null);
  const done = (msg: string) => { setState(null); setToast(msg); };
  const p = { initial: state?.doc ?? null, preset: state?.preset ?? {}, onClose: close, onDone: done };
  return (
    <Ctx.Provider value={{ open: (kind, d, preset) => setState({ kind, doc: d, preset }) }}>
      {children}
      <Drawer open={state?.kind === "doctor"} onClose={close} width={640} title={state?.doc ? "Edit doctor" : "Add doctor"} subtitle={state?.doc?.name ?? "New doctor in the master — visible in the MR app immediately"}>
        {state?.kind === "doctor" && <DoctorForm {...p} />}
      </Drawer>
      <Drawer open={state?.kind === "party"} onClose={close} width={640} title={state?.doc ? "Edit party" : "New party"} subtitle={state?.doc?.name ?? "New billing party / chemist"}>
        {state?.kind === "party" && <PartyForm {...p} />}
      </Drawer>
      <Drawer open={state?.kind === "order"} onClose={close} width={860} title={state?.doc ? `Update order #${state.doc.orderNo}` : "Place order"} subtitle="Rates are applied from the product master by the server">
        {state?.kind === "order" && <OrderForm {...p} />}
      </Drawer>
      <Drawer open={state?.kind === "product"} onClose={close} width={680} title={state?.doc ? "Edit product" : "New product"} subtitle={state?.doc?.name ?? "Batches are added only through a purchase bill"}>
        {state?.kind === "product" && <ProductForm {...p} />}
      </Drawer>
      <Drawer open={state?.kind === "visit"} onClose={close} width={600} title="Add visit" subtitle="Doctor call on behalf of a salesman — ticks the day's tour plan">
        {state?.kind === "visit" && <VisitForm {...p} />}
      </Drawer>
      <Toast message={toast} onDone={() => setToast(null)} />
    </Ctx.Provider>
  );
}

export const RATE_TYPES: [string, string][] = [["net", "Net"], ["retail", "PTR"], ["pts", "PTS"]];
export const RATE_LABEL: Record<string, string> = { net: "Net", retail: "PTR", pts: "PTS", custom: "Prev rate" };
export const GST_SLABS = [0, 5, 12, 18, 28];
export const SCHEME_PRESETS = ["", "10+1", "10+2", "5+1", "15+1", "20+3"];
export const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/;
/**
 * Uppercase, drop spaces, and fix the common O/0 and I/1 mix-ups by position:
 * chars 1–2 and 8–11 must be digits, chars 3–7 and 12 must be letters.
 */
export const normGstin = (v: string) =>
  v.toUpperCase().replace(/\s/g, "").slice(0, 15).split("")
    .map((c, i) => ([0, 1, 7, 8, 9, 10].includes(i) ? ({ O: "0", I: "1", L: "1" } as Record<string, string>)[c] ?? c : [2, 3, 4, 5, 6, 11].includes(i) ? ({ "0": "O", "1": "I" } as Record<string, string>)[c] ?? c : c))
    .join("");
/** GSTIN characters 3–12 are the PAN. */
export const panFromGst = (g: string) => { const n = normGstin(g); return /^\d{2}[A-Z]{5}\d{4}[A-Z]/.test(n) ? n.slice(2, 12) : ""; };
/** Exact reason a GSTIN is wrong (or null when valid). */
export function gstinProblem(g: string): string | null {
  if (!g) return null;
  if (g.length < 15) return `${g.length}/15 characters`;
  if (!/^\d{2}/.test(g)) return "Characters 1–2 must be the state code (digits, e.g. 24)";
  if (!/^\d{2}[A-Z]{5}/.test(g)) return "Characters 3–7 must be letters (start of PAN)";
  if (!/^\d{2}[A-Z]{5}\d{4}/.test(g)) return "Characters 8–11 must be digits (PAN number part)";
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z]/.test(g)) return "Character 12 must be a letter (end of PAN)";
  if (g[13] !== "Z") return "Character 14 must be Z";
  if (!GSTIN_RE.test(g)) return "Invalid GSTIN";
  const cs = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let sum = 0;
  for (let i = 0; i < 14; i++) { const v = cs.indexOf(g[i]) * (i % 2 ? 2 : 1); sum += Math.floor(v / 36) + (v % 36); }
  const check = cs[(36 - (sum % 36)) % 36];
  return g[14] === check ? null : `Check digit doesn't match (expected ${check}) — please re-check the number`;
}

interface FormProps { initial: Doc | null; preset: Record<string, any>; onClose: () => void; onDone: (msg: string) => void }

// ------------------------------------------------------------------ small building blocks
const tsToInput = (v: any) => {
  const d = toDate(v);
  return d ? new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10) : "";
};
const inputToTs = (s: string) => (s ? Timestamp.fromDate(new Date(s + "T00:00:00")) : null);
const nowLocal = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };

function Field({ label, children, span = 1, hint }: { label: string; children: ReactNode; span?: 1 | 2; hint?: ReactNode }) {
  return (
    <label className={clsx("block", span === 2 && "sm:col-span-2")}>
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-muted">{hint}</span>}
    </label>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-3 text-[11px] font-extrabold tracking-[0.14em] text-brand-700 uppercase">{title}</div>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </div>
  );
}

function Footer({ busy, label, onClose, error }: { busy: boolean; label: string; onClose: () => void; error: string | null }) {
  return (
    <div className="sticky -bottom-5 -mx-6 mt-6 border-t border-line bg-white/95 px-6 py-4 backdrop-blur">
      {error && <div className="mb-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div>}
      <div className="flex gap-3">
        <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn-primary flex-1" disabled={busy}>
          {busy ? <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <Check className="size-4" />} {label}
        </button>
      </div>
    </div>
  );
}

export interface Opt { id: string; label: string; sub?: string }

/** Type-ahead select for large masters (parties, doctors, products). */
export function SearchSelect({ options, value, onChange, placeholder = "Search…", disabled, clearable = true }: { options: Opt[]; value: string; onChange: (id: string) => void; placeholder?: string; disabled?: boolean; clearable?: boolean }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const sel = options.find((o) => o.id === value);
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (n ? options.filter((o) => `${o.label} ${o.sub ?? ""}`.toLowerCase().includes(n)) : options).slice(0, 60);
  }, [q, options]);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  return (
    <div ref={ref} className="relative">
      <div className={clsx("input flex items-center gap-2 py-0 pr-2", disabled && "bg-slate-50 text-muted")}>
        <Search className="size-4 shrink-0 text-slate-400" />
        <input className="min-w-0 flex-1 bg-transparent py-2.5 outline-none" disabled={disabled} placeholder={sel ? sel.label : placeholder}
          value={open ? q : sel?.label ?? ""} onFocus={() => { setOpen(true); setQ(""); }} onChange={(e) => { setQ(e.target.value); setOpen(true); }} />
        {sel && clearable && !disabled ? (
          <button type="button" className="rounded p-1 text-slate-400 hover:text-rose-500" onClick={() => onChange("")}><X className="size-4" /></button>
        ) : <ChevronDown className="size-4 text-slate-400" />}
      </div>
      <AnimatePresence>
        {open && !disabled && (
          <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}
            className="absolute z-20 mt-1.5 max-h-72 w-full overflow-y-auto rounded-xl border border-line bg-white p-1 shadow-[var(--shadow-lift)]">
            {list.map((o) => (
              <button type="button" key={o.id} onClick={() => { onChange(o.id); setOpen(false); }}
                className={clsx("flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-brand-50", o.id === value && "bg-brand-50")}>
                <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{o.label}</span>{o.sub && <span className="block truncate text-xs text-muted">{o.sub}</span>}</span>
                {o.id === value && <Check className="size-4 text-brand-600" />}
              </button>
            ))}
            {!list.length && <div className="px-3 py-6 text-center text-sm text-muted">No match</div>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Shared master lookups. */
function useMasters() {
  const areas = useCollection("areas");
  const users = useCollection("users");
  const parties = useCollection("parties");
  const doctors = useCollection("doctors");
  const products = useCollection("products");
  return useMemo(() => {
    const active = (r: Doc[] | null) => (r ?? []).filter((x) => x.active !== false).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return {
      areas: active(areas.data),
      salesmen: active(users.data).filter((u) => u.role === "mr" || u.role === "manager"),
      parties: active(parties.data),
      doctors: active(doctors.data),
      products: active(products.data),
      partyOpts: active(parties.data).map((p) => ({ id: p.id, label: p.name, sub: [p.areaName, p.mrName, p.outstanding ? `O/S ${inr(p.outstanding)}` : ""].filter(Boolean).join(" · ") })),
      doctorOpts: active(doctors.data).map((d) => ({ id: d.id, label: d.name, sub: [d.degree, d.areaName, d.relatedPartyName].filter(Boolean).join(" · ") })),
      productOpts: active(products.data).map((p) => ({ id: p.id, label: p.name, sub: [p.packing, p.company, `MRP ${inr(p.mrp)} · PTR ${inr(p.ptr)} · PTS ${inr(p.pts)} · Net ${inr(p.netRate)}`, `Stock ${p.stock ?? 0}`].filter(Boolean).join(" · ") })),
    };
  }, [areas.data, users.data, parties.data, doctors.data, products.data]);
}

// ------------------------------------------------------------------ Doctor
function DoctorForm({ initial, preset, onClose, onDone }: FormProps) {
  const m = useMasters();
  const { user } = useAuth();
  const d: Record<string, any> = initial ?? {};
  const [areaId, setAreaId] = useState<string>(d.areaId ?? preset.areaId ?? "");
  const initialPartyIds = useMemo(() => {
    const ids = new Set<string>();
    if (Array.isArray(d.relatedPartyIds)) d.relatedPartyIds.forEach((id: string) => id && ids.add(id));
    if (d.relatedPartyId) ids.add(String(d.relatedPartyId));
    if (initial?.id) m.parties.filter((p) => p.relatedDoctorId === initial.id).forEach((p) => ids.add(p.id));
    return [...ids];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial?.id]);
  const [partyIds, setPartyIds] = useState<string[]>(initialPartyIds);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (f: FormData) => {
    const name = String(f.get("name") ?? "").trim();
    if (!name) return setErr("Doctor name is required.");
    setBusy(true); setErr(null);
    try {
      const s = (k: string) => String(f.get(k) ?? "").trim();
      const area = m.areas.find((a) => a.id === areaId);
      const selectedParties = partyIds.map((id) => m.parties.find((p) => p.id === id)).filter((p): p is Doc => !!p);
      const finalPartyIds = selectedParties.map((p) => p.id);
      const finalPartyNames = selectedParties.map((p) => String(p.name));
      const docRef = initial ? doc(db, "doctors", initial.id) : doc(collection(db, "doctors"));

      // Auto-create "<Dr. name> - SELF" party when adding a new doctor (if not already present).
      let selfCreated = false;
      if (!initial) {
        const selfName = `${name} - SELF`;
        const existingSelf = m.parties.find((p) => String(p.name).toLowerCase() === selfName.toLowerCase());
        if (existingSelf) {
          if (!finalPartyIds.includes(existingSelf.id)) {
            finalPartyIds.unshift(existingSelf.id);
            finalPartyNames.unshift(String(existingSelf.name));
          }
        } else {
          const selfRef = await addDoc(collection(db, "parties"), {
            name: selfName,
            nameLower: selfName.toLowerCase(),
            partyType: "Doctor",
            contactPerson: name,
            mobile: s("mobile"),
            email: s("email"),
            address: s("address"),
            areaId,
            areaName: area?.name ?? "",
            discountPct: 0,
            gstNo: "",
            panNo: "",
            dlNo1: "",
            dlNo2: "",
            rateType: "net",
            scheme: "",
            relatedDoctorId: docRef.id,
            relatedDoctorName: name,
            mrId: "",
            mrName: "",
            creditLimit: 0,
            dueDays: 0,
            outstanding: 0,
            approval: "approved",
            approvedBy: user!.uid,
            approvedAt: serverTimestamp(),
            active: true,
            createdBy: user!.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          finalPartyIds.unshift(selfRef.id);
          finalPartyNames.unshift(selfName);
          selfCreated = true;
        }
      }

      const data = {
        name, nameLower: name.toLowerCase(), mobile: s("mobile"), degree: s("degree"), speciality: s("speciality"), address: s("address"),
        areaId, areaName: area?.name ?? "", opdCount: Number(s("opdCount")) || 0,
        birthDate: inputToTs(s("birthDate")), anniversaryDate: inputToTs(s("anniversaryDate")),
        location: s("location"), email: s("email"),
        relatedPartyId: finalPartyIds[0] ?? "", relatedPartyName: finalPartyNames[0] ?? "",
        relatedPartyIds: finalPartyIds, relatedPartyNames: finalPartyNames,
        commissionPct: Number(s("commissionPct")) || 0, active: f.get("active") !== null, updatedAt: serverTimestamp(),
      };

      const batch = writeBatch(db);
      if (initial) batch.update(docRef, data);
      else batch.set(docRef, { ...data, createdBy: user!.uid, createdAt: serverTimestamp(), visitCount: 0 });

      // Sync party -> doctor links for newly attached or detached parties.
      for (const pid of finalPartyIds) {
        if (selfCreated && pid === finalPartyIds[0]) continue;
        batch.update(doc(db, "parties", pid), { relatedDoctorId: docRef.id, relatedDoctorName: name, updatedAt: serverTimestamp() });
      }
      if (initial) {
        for (const oldPid of initialPartyIds) {
          if (!finalPartyIds.includes(oldPid)) {
            batch.update(doc(db, "parties", oldPid), { relatedDoctorId: "", relatedDoctorName: "", updatedAt: serverTimestamp() });
          }
        }
      }
      await batch.commit();
      notifyChanged("doctors", "parties");
      onDone(initial ? "Doctor updated" : `Dr. ${name} & "${name} - SELF" party added`);
    } catch (e: any) { setErr(e.message); setBusy(false); }
  };

  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(new FormData(e.currentTarget)); }} className="space-y-6">
      <Section title="Doctor">
        <Field label="Doctor name *" span={2}><input name="name" defaultValue={d.name} className="input" placeholder="Dr. …" autoFocus /></Field>
        <Field label="Mobile"><input name="mobile" defaultValue={d.mobile} className="input" inputMode="tel" /></Field>
        <Field label="Email"><input name="email" type="email" defaultValue={d.email} className="input" /></Field>
        <Field label="Degree"><input name="degree" defaultValue={d.degree} className="input" placeholder="MBBS, MD…" /></Field>
        <Field label="Speciality"><input name="speciality" defaultValue={d.speciality} className="input" placeholder="Physician, Paediatric…" /></Field>
        <Field label="No. of OPD / day"><input name="opdCount" type="number" min={0} defaultValue={d.opdCount ?? ""} className="input" /></Field>
        <Field label="Location (map / landmark)"><input name="location" defaultValue={d.location} className="input" /></Field>
        <Field label="Address" span={2}><textarea name="address" defaultValue={d.address} rows={2} className="input" /></Field>
      </Section>
      <Section title="Territory & parties">
        <Field label="Area">
          <select className="input" value={areaId} onChange={(e) => setAreaId(e.target.value)}>
            <option value="">— Select area —</option>
            {m.areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
        <Field label="Default commission %"><input name="commissionPct" type="number" step="0.01" min={0} max={100} defaultValue={d.commissionPct ?? ""} className="input" /></Field>
        <div className="sm:col-span-2">
          <span className="label">Related parties (one doctor can have multiple)</span>
          <SearchSelect options={m.partyOpts.filter((o) => !partyIds.includes(o.id))} value="" onChange={(v) => v && setPartyIds((ids) => [...ids, v])} placeholder="Add related party…" clearable={false} />
          {!!partyIds.length && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {partyIds.map((id) => (
                <span key={id} className="chip bg-brand-50 text-brand-700">
                  {m.parties.find((p) => p.id === id)?.name ?? id}
                  <button type="button" onClick={() => setPartyIds((ids) => ids.filter((x) => x !== id))}><X className="size-3" /></button>
                </span>
              ))}
            </div>
          )}
          {!initial && (
            <span className="mt-1.5 block text-[11px] text-muted">A default party named &ldquo;&lt;Doctor name&gt; - SELF&rdquo; will be created automatically when you save.</span>
          )}
        </div>
      </Section>
      <Section title="Greetings">
        <Field label="Birth date"><DateInput name="birthDate" defaultValue={tsToInput(d.birthDate)} /></Field>
        <Field label="Anniversary"><DateInput name="anniversaryDate" defaultValue={tsToInput(d.anniversaryDate)} /></Field>
        <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-2"><input type="checkbox" name="active" defaultChecked={d.active !== false} className="size-4 accent-emerald-500" /> Active (shown in MR app)</label>
      </Section>
      <Footer busy={busy} label={initial ? "Save doctor" : "Add doctor"} onClose={onClose} error={err} />
    </form>
  );
}

// ------------------------------------------------------------------ Party
function PartyForm({ initial, onClose, onDone }: FormProps) {
  const m = useMasters();
  const { user } = useAuth();
  const p: Record<string, any> = initial ?? {};
  const [areaId, setAreaId] = useState<string>(p.areaId ?? "");
  const [mrId, setMrId] = useState<string>(p.mrId ?? "");
  const [drId, setDrId] = useState<string>(p.relatedDoctorId ?? "");
  const [rate, setRate] = useState<string>(p.rateType ?? "net");
  const [scheme, setScheme] = useState<string>(p.scheme ?? "");
  const [customScheme, setCustomScheme] = useState(false);
  const [gst, setGst] = useState<string>(p.gstNo ?? "");
  const [pan, setPan] = useState<string>(p.panNo ?? "");
  const gstErr = gstinProblem(gst);
  const gstOk = !!gst && !gstErr;
  const onGst = (v: string) => { const g = normGstin(v); setGst(g); const pn = panFromGst(g); if (pn) setPan(pn); };
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (f: FormData) => {
    const s = (k: string) => String(f.get(k) ?? "").trim();
    const name = initial ? p.name : s("name");
    if (!name) return setErr("Party name is required.");
    if (!initial && m.parties.some((x) => String(x.name).toLowerCase() === name.toLowerCase())) return setErr("A party with this name already exists.");
    if (gstErr) return setErr(`GSTIN: ${gstErr}`);
    if (scheme && !/^\s*\d+\s*\+\s*\d+\s*$/.test(scheme)) return setErr("Scheme must look like 10+1.");
    setBusy(true); setErr(null);
    try {
      const area = m.areas.find((a) => a.id === areaId);
      const mr = m.salesmen.find((u) => u.id === mrId);
      const dr = m.doctors.find((x) => x.id === drId);
      const data = {
        contactPerson: s("contactPerson"), mobile: s("mobile"), email: s("email"), address: s("address"),
        areaId, areaName: area?.name ?? "", discountPct: Number(s("discountPct")) || 0,
        gstNo: s("gstNo").toUpperCase(), panNo: s("panNo").toUpperCase(), dlNo1: s("dlNo1"), dlNo2: s("dlNo2"),
        rateType: rate, scheme: scheme.replace(/\s/g, ""), partyType: s("partyType") || "Medical", relatedDoctorId: drId, relatedDoctorName: dr?.name ?? "",
        mrId, mrName: mr?.name ?? "", creditLimit: Number(s("creditLimit")) || 0, dueDays: Number(s("dueDays")) || 0,
        active: f.get("active") !== null, updatedAt: serverTimestamp(),
      };
      const partyRef = initial ? doc(db, "parties", initial.id) : doc(collection(db, "parties"));
      const batch = writeBatch(db);
      if (initial) batch.update(partyRef, data);
      else batch.set(partyRef, { ...data, name, nameLower: name.toLowerCase(), outstanding: 0, approval: "approved", approvedBy: user!.uid, approvedAt: serverTimestamp(), createdBy: user!.uid, createdAt: serverTimestamp() });
      // Sync doctor's linked party list if changed.
      const prevDrId = String(p.relatedDoctorId ?? "");
      if (prevDrId && prevDrId !== drId) {
        const oldDr = m.doctors.find((x) => x.id === prevDrId);
        if (oldDr) {
          const remaining = ((oldDr.relatedPartyIds as string[] | undefined) ?? (oldDr.relatedPartyId ? [oldDr.relatedPartyId] : [])).filter((id) => id !== partyRef.id);
          const remNames = remaining.map((id) => m.parties.find((x) => x.id === id)?.name ?? "").filter(Boolean);
          batch.update(doc(db, "doctors", prevDrId), {
            relatedPartyIds: remaining, relatedPartyNames: remNames,
            relatedPartyId: remaining[0] ?? "", relatedPartyName: remNames[0] ?? "",
          });
        }
      }
      if (drId && dr) {
        const curIds = new Set<string>([...((dr.relatedPartyIds as string[] | undefined) ?? []), ...(dr.relatedPartyId ? [String(dr.relatedPartyId)] : []), partyRef.id]);
        const nextIds = [...curIds];
        const nextNames = nextIds.map((id) => (id === partyRef.id ? name : m.parties.find((x) => x.id === id)?.name ?? "")).filter(Boolean);
        batch.update(doc(db, "doctors", drId), {
          relatedPartyIds: nextIds, relatedPartyNames: nextNames,
          relatedPartyId: nextIds[0] ?? "", relatedPartyName: nextNames[0] ?? "",
        });
      }
      await batch.commit();
      notifyChanged("parties", "doctors");
      onDone(initial ? "Party updated" : `${name} added`);
    } catch (e: any) { setErr(e.message); setBusy(false); }
  };

  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(new FormData(e.currentTarget)); }} className="space-y-6">
      <Section title="Party">
        <Field label="Party name *" span={2} hint={initial ? <span className="inline-flex items-center gap-1"><Lock className="size-3" /> Party name can't be changed after creation</span> : undefined}>
          <input name="name" defaultValue={p.name} disabled={!!initial} className={clsx("input", initial && "bg-slate-50 font-semibold text-muted")} autoFocus={!initial} />
        </Field>
        <Field label="Party type">
          <select name="partyType" defaultValue={p.partyType ?? "Medical"} className="input"><option>Medical</option><option>Doctor</option><option>Hospital</option></select>
        </Field>
        <Field label="Contact person"><input name="contactPerson" defaultValue={p.contactPerson} className="input" /></Field>
        <Field label="Mobile"><input name="mobile" defaultValue={p.mobile} className="input" inputMode="tel" /></Field>
        <Field label="Email"><input name="email" type="email" defaultValue={p.email} className="input" /></Field>
        <Field label="Address" span={2}><textarea name="address" defaultValue={p.address} rows={2} className="input" /></Field>
      </Section>
      <Section title="Territory">
        <Field label="Area">
          <select className="input" value={areaId} onChange={(e) => setAreaId(e.target.value)}>
            <option value="">— Select area —</option>
            {m.areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
        <Field label="Salesman">
          <select className="input" value={mrId} onChange={(e) => setMrId(e.target.value)}>
            <option value="">— Unassigned —</option>
            {m.salesmen.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </Field>
        <Field label="Related doctor (optional)" span={2} hint="Leave blank if this party is independent"><SearchSelect options={m.doctorOpts} value={drId} onChange={setDrId} placeholder="Search doctor (optional)…" /></Field>
      </Section>
      <Section title="Billing">
        <Field label="Rate type">
          <select className="input" value={rate} onChange={(e) => setRate(e.target.value)}>
            {RATE_TYPES.map(([v, l]) => <option key={v} value={v}>{v === "net" ? "Net rate" : l}</option>)}
          </select>
        </Field>
        <Field label="Scheme type" hint="Free goods added automatically on every order">
          <select className="input" value={SCHEME_PRESETS.includes(scheme) && !customScheme ? scheme : "custom"}
            onChange={(e) => { const v = e.target.value; setCustomScheme(v === "custom"); if (v !== "custom") setScheme(v); }}>
            {SCHEME_PRESETS.map((v) => <option key={v || "none"} value={v}>{v || "No scheme"}</option>)}
            <option value="custom">Custom…</option>
          </select>
        </Field>
        {(customScheme || (!!scheme && !SCHEME_PRESETS.includes(scheme))) && (
          <Field label="Custom scheme (buy + free)" span={2}><input value={scheme} onChange={(e) => setScheme(e.target.value)} placeholder="e.g. 12+2" className="input" autoFocus /></Field>
        )}
        <Field label="Discount %"><input name="discountPct" type="number" step="0.01" min={0} max={100} defaultValue={p.discountPct ?? ""} className="input" /></Field>
        <Field label="Credit limit ₹"><input name="creditLimit" type="number" min={0} defaultValue={p.creditLimit || ""} className="input" /></Field>
        <Field label="Due days"><input name="dueDays" type="number" min={0} defaultValue={p.dueDays || ""} className="input" /></Field>
        <Field label="GSTIN" hint={gst ? (gstOk ? <span className="font-semibold text-emerald-600">✓ Registered · state code {gst.slice(0, 2)} · PAN filled automatically</span> : <span className={gst.length === 15 ? "text-rose-600" : ""}>{gstErr}</span>) : "Unregistered if blank"}>
          <input name="gstNo" value={gst} onChange={(e) => onGst(e.target.value)} className={clsx("input uppercase", gst.length === 15 && !gstOk && "border-rose-300", gstOk && "border-emerald-300")} maxLength={15} placeholder="24AATCM0989Q1ZE" />
        </Field>
        <Field label="PAN (auto from GSTIN)"><input name="panNo" value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} className="input uppercase" maxLength={10} /></Field>
        <Field label="DL no. 1"><input name="dlNo1" defaultValue={p.dlNo1} className="input" /></Field>
        <Field label="DL no. 2"><input name="dlNo2" defaultValue={p.dlNo2} className="input" /></Field>
        <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-2"><input type="checkbox" name="active" defaultChecked={p.active !== false} className="size-4 accent-emerald-500" /> Active</label>
      </Section>
      <Footer busy={busy} label={initial ? "Save party" : "Create party"} onClose={onClose} error={err} />
    </form>
  );
}

// ------------------------------------------------------------------ Product
const r2 = (x: number) => Math.round(x * 100) / 100;

function ProductForm({ initial, onClose, onDone }: FormProps) {
  const cats = useCollection("productCategories");
  const p: Record<string, any> = initial ?? {};
  const n0 = (v: unknown, d = 0) => (v === undefined || v === null || v === "" ? d : Number(v) || 0);
  const [v, setV] = useState({
    mrp: n0(p.mrp), rm: n0(p.retailMarginPct, 23.81), ptr: n0(p.ptr), wm: n0(p.wholesaleMarginPct, 10), pts: n0(p.pts),
    netRate: n0(p.netRate), purchaseRate: n0(p.purchaseRate), discountPct: n0(p.discountPct),
    purchaseGstPct: n0(p.purchaseGstPct, n0(p.gstPct, 12)), gstPct: n0(p.gstPct, 12), landingCost: n0(p.landingCost),
  });
  const [landingManual, setLandingManual] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const upd = (k: keyof typeof v, val: number) => setV((o) => {
    const x = { ...o, [k]: val };
    if (k === "mrp" || k === "rm") { x.ptr = r2(x.mrp * (1 - x.rm / 100)); x.pts = r2(x.ptr * (1 - x.wm / 100)); }
    if (k === "wm") x.pts = r2(x.ptr * (1 - x.wm / 100));
    if (k === "ptr") { x.rm = x.mrp > 0 ? r2((1 - x.ptr / x.mrp) * 100) : x.rm; x.pts = r2(x.ptr * (1 - x.wm / 100)); }
    if (k === "pts") x.wm = x.ptr > 0 ? r2((1 - x.pts / x.ptr) * 100) : x.wm;
    if (!landingManual && ["purchaseRate", "discountPct", "purchaseGstPct"].includes(k)) x.landingCost = r2(x.purchaseRate * (1 - x.discountPct / 100) * (1 + x.purchaseGstPct / 100));
    return x;
  });
  const num = (k: keyof typeof v, label: string, hint?: ReactNode, step = "0.01") => (
    <Field label={label} hint={hint}>
      <input type="number" step={step} min={0} value={v[k] || v[k] === 0 ? v[k] : ""} onChange={(e) => { if (k === "landingCost") setLandingManual(true); upd(k, Number(e.target.value) || 0); }} className="input tabular-nums" />
    </Field>
  );
  const gst = (k: "gstPct" | "purchaseGstPct", label: string) => (
    <Field label={label}>
      <select className="input" value={v[k]} onChange={(e) => upd(k, Number(e.target.value))}>{GST_SLABS.map((g) => <option key={g} value={g}>{g}%</option>)}</select>
    </Field>
  );
  const marginPts = v.pts - v.landingCost;

  const submit = async (f: FormData) => {
    const s = (k: string) => String(f.get(k) ?? "").trim();
    const name = s("name");
    if (!name) return setErr("Product name is required.");
    if (v.mrp <= 0) return setErr("MRP is required.");
    setBusy(true); setErr(null);
    try {
      const data = {
        name, nameLower: name.toLowerCase(), company: s("company"), packing: s("packing"), category: s("category"), hsn: s("hsn"), drugName: s("drugName"),
        mrp: v.mrp, retailMarginPct: v.rm, ptr: v.ptr, wholesaleMarginPct: v.wm, pts: v.pts, netRate: v.netRate,
        purchaseRate: v.purchaseRate, discountPct: v.discountPct, purchaseGstPct: v.purchaseGstPct, gstPct: v.gstPct, landingCost: v.landingCost,
        minStock: Number(s("minStock")) || 0, active: f.get("active") !== null, updatedAt: serverTimestamp(),
      };
      if (initial) await updateDoc(doc(db, "products", initial.id), data);
      else await addDoc(collection(db, "products"), { ...data, stock: 0, batchCount: 0, createdAt: serverTimestamp(), source: "Admin" });
      notifyChanged("products");
      onDone(initial ? "Product updated — live in the MR app" : `${name} added`);
    } catch (e: any) { setErr(e.message); setBusy(false); }
  };

  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(new FormData(e.currentTarget)); }} className="space-y-6">
      <Section title="Product">
        <Field label="Product name *" span={2}><input name="name" defaultValue={p.name} className="input" autoFocus={!initial} /></Field>
        <Field label="Manufacturer"><input name="company" defaultValue={p.company} className="input" /></Field>
        <Field label="Packing"><input name="packing" defaultValue={p.packing} className="input" placeholder="10*10, 100ML, INJ…" /></Field>
        <Field label="Category">
          <select name="category" defaultValue={p.category ?? ""} className="input">
            <option value="">—</option>
            {(cats.data ?? []).map((c) => String(c.name)).sort().map((c) => <option key={c}>{c}</option>)}
          </select>
        </Field>
        <Field label="HSN code"><input name="hsn" defaultValue={p.hsn} className="input" /></Field>
        <Field label="Composition / drug name" span={2}><input name="drugName" defaultValue={p.drugName} className="input" /></Field>
      </Section>
      <Section title="Sale rates">
        {num("mrp", "MRP *")}
        {num("rm", "Retail margin %", "PTR = MRP − retail margin (default 23.81 %)")}
        {num("ptr", "PTR (price to retailer)")}
        {num("wm", "Wholesale margin %", "PTS = PTR − wholesale margin (default 10 %)")}
        {num("pts", "PTS (price to stockist)")}
        {num("netRate", "Net rate")}
        {gst("gstPct", "Sale GST")}
        <Field label="Min stock alert"><input name="minStock" type="number" min={0} defaultValue={p.minStock || ""} className="input" /></Field>
      </Section>
      <Section title="Purchase & cost">
        {num("purchaseRate", "Purchase rate")}
        {num("discountPct", "Purchase discount %")}
        {gst("purchaseGstPct", "Purchase GST")}
        {num("landingCost", "Landing cost", landingManual ? <button type="button" className="text-brand-700 underline" onClick={() => { setLandingManual(false); upd("purchaseRate", v.purchaseRate); }}>Auto-calculate</button> : "Purchase rate − discount + GST")}
        <div className="grid grid-cols-3 gap-3 sm:col-span-2">
          <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">Stock</div><div className="font-extrabold">{p.stock ?? 0}</div></div>
          <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">Margin on PTS</div><div className={clsx("font-extrabold", marginPts < 0 && "text-rose-600")}>{inr(marginPts)}</div></div>
          <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">Margin %</div><div className="font-extrabold">{v.pts > 0 ? ((marginPts / v.pts) * 100).toFixed(1) : "—"}%</div></div>
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-2"><input type="checkbox" name="active" defaultChecked={p.active !== false} className="size-4 accent-emerald-500" /> Active (shown in MR app)</label>
      </Section>
      <Footer busy={busy} label={initial ? "Save product" : "Add product"} onClose={onClose} error={err} />
    </form>
  );
}

// ------------------------------------------------------------------ Order
interface Line { key: string; productId: string; batchId: string; qty: number; free: number; discPct: number; rate?: number; customRate?: boolean }

function OrderForm({ initial, preset, onClose, onDone }: FormProps) {
  const m = useMasters();
  const batchesQ = useCollection("batches");
  const [partyId, setPartyId] = useState<string>(initial?.partyId ?? preset.partyId ?? "");
  const [mrId, setMrId] = useState<string>(initial?.mrId ?? "");
  const [rateType, setRateType] = useState<string>(initial?.rateType === "retail" || initial?.rateType === "pts" ? initial.rateType : "net");
  const [lines, setLines] = useState<Line[]>(() =>
    (initial?.items ?? []).map((i: Doc, idx: number) => ({
      key: `${i.productId}::${i.batchId || idx}`,
      productId: i.productId,
      batchId: i.batchId ?? "",
      qty: i.qty,
      free: i.free ?? 0,
      discPct: i.discPct ?? 0,
      rate: i.customRate || initial?.rateType === "custom" ? Number(i.rate) || undefined : undefined,
      customRate: !!i.customRate || initial?.rateType === "custom",
    })),
  );
  const [remarks, setRemarks] = useState<string>(initial?.remarks ?? "");
  const [picker, setPicker] = useState("");
  const [past, setPast] = useState<Doc[] | null>(null);
  const [drPast, setDrPast] = useState<Doc[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const party = m.parties.find((p) => p.id === partyId);
  const prodMap = useMemo(() => new Map(m.products.map((p) => [p.id, p])), [m.products]);
  const batchMap = useMemo(() => new Map((batchesQ.data ?? []).map((b) => [b.id, b])), [batchesQ.data]);
  const batchExpiryMs = (b: Doc): number => {
    const lbl = fmtExpiry(b.expiryLabel, b.expiry);
    const mt = /^(\d{2})\/(\d{2})$/.exec(lbl);
    if (mt) return new Date(2000 + Number(mt[2]), Number(mt[1]), 0, 23, 59, 59, 999).getTime();
    return toDate(b.expiry)?.getTime() ?? Infinity;
  };
  const batchesByProd = useMemo(() => {
    const map = new Map<string, Doc[]>();
    const sorted = [...(batchesQ.data ?? [])].sort((a, b) => batchExpiryMs(a) - batchExpiryMs(b) || String(a.batchNo ?? "").localeCompare(String(b.batchNo ?? "")));
    for (const b of sorted) {
      const pid = String(b.productId ?? "");
      if (!pid) continue;
      const arr = map.get(pid) ?? [];
      arr.push(b);
      map.set(pid, arr);
    }
    return map;
  }, [batchesQ.data]);

  // party change → default salesman + rate type, load "product last history" (and linked doctor's parties)
  useEffect(() => {
    setPast(null);
    setDrPast([]);
    if (!partyId) return;
    if (!initial && party) { setMrId((x) => x || party.mrId || ""); setRateType(["retail", "pts"].includes(party.rateType) ? party.rateType : "net"); }
    getDocs(query(collection(db, "partyProductHistory"), where("partyId", "==", partyId), orderBy("lastDate", "desc"), limit(200)))
      .then((s) => setPast(s.docs.map((x) => ({ id: x.id, ...x.data() }))))
      .catch(() => setPast([]));
    if (party?.relatedDoctorId) {
      const siblingIds = m.parties
        .filter((x) => x.id !== partyId && x.relatedDoctorId === party.relatedDoctorId)
        .map((x) => x.id)
        .slice(0, 10);
      if (siblingIds.length) {
        getDocs(query(collection(db, "partyProductHistory"), where("partyId", "in", siblingIds), orderBy("lastDate", "desc"), limit(60)))
          .then((s) => setDrPast(s.docs.map((x) => ({ id: x.id, ...x.data() }))))
          .catch(() => setDrPast([]));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partyId, !!party]);

  const histMap = useMemo(() => new Map((past ?? []).map((h) => [h.productId, h])), [past]);
  const drHistMap = useMemo(() => {
    const map = new Map<string, Doc>();
    for (const h of drPast) {
      if (!map.has(h.productId)) map.set(h.productId, h);
    }
    return map;
  }, [drPast]);
  const lastRateInfo = (productId: string) => {
    const pr = Number(histMap.get(productId)?.entries?.[0]?.rate) || 0;
    if (pr > 0) return { rate: pr, from: "last" as const };
    const dr = Number(drHistMap.get(productId)?.entries?.[0]?.rate) || 0;
    if (dr > 0) return { rate: dr, from: "last" as const };
    return { rate: 0, from: "mrp" as const };
  };
  const defaultNewRate = (productId: string, batchId?: string) => {
    const info = lastRateInfo(productId);
    if (info.rate > 0) return info.rate;
    const p = prodMap.get(productId);
    const b = batchId ? batchMap.get(batchId) : undefined;
    return Number(b?.mrp) || Number(p?.mrp) || 0;
  };
  const rateOf = (p?: Doc, b?: Doc) => {
    if (rateType === "custom") return p ? defaultNewRate(p.id, b?.id) : 0;
    if (b) {
      return Number(rateType === "net" ? (Number(b.netRate) || p?.netRate) : rateType === "pts" ? (Number(b.pts) || p?.pts) : (Number(b.ptr) || p?.ptr)) || 0;
    }
    return Number(rateType === "net" ? p?.netRate : rateType === "pts" ? p?.pts : p?.ptr) || 0;
  };
  const lineRateOf = (l: Line) => {
    const p = prodMap.get(l.productId);
    const b = l.batchId ? batchMap.get(l.batchId) : undefined;
    if (l.customRate || rateType === "custom") return l.rate ?? defaultNewRate(l.productId, l.batchId);
    return rateOf(p, b);
  };
  const batchProductOpts = useMemo<Opt[]>(() => {
    const now = Date.now();
    const out: Opt[] = [];
    for (const p of m.products) {
      const avail = (batchesByProd.get(p.id) ?? []).filter((b) => Number(b.stock) > 0 && batchExpiryMs(b) >= now);
      const lr = lastRateInfo(p.id);
      if (avail.length) {
        for (const b of avail) {
          const mrpVal = Number(b.mrp) || Number(p.mrp) || 0;
          const rateTag = lr.from === "last" && lr.rate > 0
            ? `Prev ${inr(lr.rate)} · MRP ${inr(mrpVal)}`
            : `${RATE_LABEL[rateType] ?? "Net"} ${inr(rateOf(p, b))} · MRP ${inr(mrpVal)}`;
          out.push({
            id: `${p.id}::${b.id}`,
            label: `${p.name} · Batch ${b.batchNo}`,
            sub: `Exp ${fmtExpiry(b.expiryLabel, b.expiry)} · Stock ${b.stock} · ${rateTag}${p.packing ? ` · ${p.packing}` : ""}`,
          });
        }
      } else {
        const mrpVal = Number(p.mrp) || 0;
        const rateTag = lr.from === "last" && lr.rate > 0
          ? `Prev ${inr(lr.rate)} · MRP ${inr(mrpVal)}`
          : `${RATE_LABEL[rateType] ?? "Net"} ${inr(rateOf(p))} · MRP ${inr(mrpVal)}`;
        out.push({
          id: `${p.id}::`,
          label: p.name,
          sub: [p.packing, `Stock ${p.stock ?? 0}`, rateTag].filter(Boolean).join(" · "),
        });
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.products, batchesByProd, rateType, past, drPast]);

  const sch = /^(\d+)\+(\d+)$/.exec(String(party?.scheme ?? "").replace(/\s/g, ""));
  const schemeFree = (qty: number) => (sch ? Math.floor(qty / Number(sch[1])) * Number(sch[2]) : 0);
  const blocked = party?.approval === "pending" ? "This party is awaiting admin approval — approve it from Parties first." : party?.approval === "rejected" ? "This party was rejected." : null;
  const calc = (l: Line) => {
    const p = prodMap.get(l.productId);
    const gross = l.qty * lineRateOf(l);
    const taxable = gross - (gross * l.discPct) / 100;
    return { taxable, gst: (taxable * (Number(p?.gstPct) || 0)) / 100 };
  };
  const totals = lines.reduce((a, l) => { const c = calc(l); return { taxable: a.taxable + c.taxable, gst: a.gst + c.gst }; }, { taxable: 0, gst: 0 });

  const add = (rawId: string, qty = 1, free = 0) => {
    if (!rawId) return;
    const [productId, pickedBatch] = rawId.includes("::") ? rawId.split("::") : [rawId, ""];
    const now = Date.now();
    const prodBatches = batchesByProd.get(productId) ?? [];
    const defaultBatch = prodBatches.find((b) => Number(b.stock) > 0 && batchExpiryMs(b) >= now)?.id
      ?? prodBatches.find((b) => Number(b.stock) > 0)?.id
      ?? "";
    const batchId = rawId.includes("::") && pickedBatch ? pickedBatch : defaultBatch;
    const key = `${productId}::${batchId}`;
    const prev = lastRateInfo(productId);
    const hasPrev = prev.from === "last" && prev.rate > 0;
    const isCustom = hasPrev || rateType === "custom";
    const nr = isCustom ? (hasPrev ? prev.rate : defaultNewRate(productId, batchId)) : undefined;
    setLines((ls) => (ls.some((l) => l.key === key)
      ? ls.map((l) => (l.key === key ? { ...l, qty, free } : l))
      : [...ls, { key, productId, batchId, qty, free: Math.max(free, schemeFree(qty)), discPct: Number(party?.discountPct) || 0, customRate: isCustom, rate: nr }]));
    setPicker("");
  };
  const set = (i: number, k: "qty" | "free" | "discPct", v: number) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v, ...(k === "qty" ? { free: Math.max(schemeFree(v), k === "qty" && l.free > schemeFree(l.qty) ? l.free : 0) } : {}) } : l)));
  const setBatch = (i: number, batchId: string) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, batchId } : l)));
  const applyHistory = (i: number, e: Doc) => {
    const r = Number(e.rate) || 0;
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, qty: Number(e.qty) || 1, free: Number(e.free) || 0, ...(r > 0 ? { customRate: true, rate: r } : {}) } : l)));
  };
  const setLineCustomRate = (i: number, on: boolean, rate?: number) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, customRate: on, rate: on ? (rate ?? l.rate ?? defaultNewRate(l.productId, l.batchId)) : undefined } : l)));

  const submit = async () => {
    if (!partyId) return setErr("Select a party.");
    if (!lines.length) return setErr("Add at least one product.");
    if (blocked) return setErr(blocked);
    setBusy(true); setErr(null);
    try {
      const payloadItems = lines.map((l) => {
        const useCustom = !!l.customRate || rateType === "custom";
        return {
          productId: l.productId,
          ...(l.batchId ? { batchId: l.batchId } : {}),
          qty: l.qty,
          free: l.free,
          discPct: l.discPct,
          ...(useCustom ? { customRate: true, rate: lineRateOf(l) } : {}),
        };
      });
      const r = await api<{ orderNo: number; total: number }>("placeOrder", { orderId: initial?.id ?? null, partyId, rateType, remarks, mrId: mrId || null, items: payloadItems });
      notifyChanged("orders", "parties", "partyProductHistory");
      onDone(`Order #${r.orderNo} ${initial ? "updated" : "placed"} · ${inr(r.total)}`);
    } catch (e: any) { setErr(e.message); setBusy(false); }
  };

  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Party *" span={2}><SearchSelect options={m.partyOpts} value={partyId} onChange={(v) => { setPartyId(v); if (!initial) setLines([]); }} disabled={!!initial} placeholder="Search party / chemist…" /></Field>
        {party && (
          <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="grid grid-cols-3 gap-3 sm:col-span-2">
            <div className="rounded-xl bg-rose-50 p-3"><div className="text-xs text-rose-700">Outstanding</div><div className="font-extrabold">{inr(party.outstanding)}</div></div>
            <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">Last bill</div><div className="font-extrabold">{fmtDate(party.lastOrderAt)}</div></div>
            <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">Discount · Scheme</div><div className="font-extrabold">{party.discountPct || 0}% · {party.scheme || "—"}</div></div>
          </motion.div>
        )}
        {blocked && <div className="rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800 sm:col-span-2">{blocked}</div>}
        <Field label="Salesman">
          <select className="input" value={mrId} onChange={(e) => setMrId(e.target.value)}>
            <option value="">— Admin (me) —</option>
            {m.salesmen.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </Field>
        <Field label="Rate">
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
            {RATE_TYPES.map(([v, l]) => (
              <button type="button" key={v} onClick={() => setRateType(v)} className={clsx("rounded-lg py-2 text-sm font-bold transition", rateType === v ? "bg-white text-brand-700 shadow" : "text-muted")}>{l}</button>
            ))}
          </div>
        </Field>
      </div>

      {partyId && (
        <div>
          <div className="mb-2 flex items-center gap-2 text-[11px] font-extrabold tracking-[0.14em] text-brand-700 uppercase"><History className="size-3.5" /> Product last history · click to add</div>
          {past === null ? <div className="shimmer h-10 rounded-xl" /> : past.length ? (
            <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
              {past.map((h) => {
                const e = h.entries?.[0];
                const inOrder = lines.some((l) => l.productId === h.productId);
                return (
                  <button type="button" key={h.id} onClick={() => add(h.productId, e?.qty ?? 1, e?.free ?? 0)}
                    className={clsx("rounded-full border px-3 py-1 text-xs font-semibold transition", inOrder ? "border-brand-300 bg-brand-50 text-brand-700" : "border-line bg-white hover:border-brand-300 hover:bg-brand-50")}>
                    {h.productName} <span className="text-muted">· {e ? `${e.qty}${e.free ? "+" + e.free : ""} @ ${inr(e.rate)} on ${fmtDate(e.date)}` : ""}</span>
                  </button>
                );
              })}
            </div>
          ) : <div className="text-sm text-muted">No previous purchases for this party.</div>}
        </div>
      )}

      <div>
        <div className="mb-2 text-[11px] font-extrabold tracking-[0.14em] text-brand-700 uppercase">Products (batch-wise stock &amp; price)</div>
        <SearchSelect options={batchProductOpts} value={picker} onChange={(v) => add(v)} placeholder="Search product or batch to add…" clearable={false} disabled={!partyId} />
        <div className="mt-3 space-y-2">
          <AnimatePresence initial={false}>
            {lines.map((l, i) => {
              const p = prodMap.get(l.productId);
              const b = l.batchId ? batchMap.get(l.batchId) : undefined;
              const pBatches = (batchesByProd.get(l.productId) ?? []).filter((x) => Number(x.stock) > 0 || x.id === l.batchId);
              const h = histMap.get(l.productId);
              const c = calc(l);
              const stockShown = b ? Number(b.stock) || 0 : Number(p?.stock) || 0;
              const mrpShown = Number(b?.mrp) || Number(p?.mrp) || 0;
              return (
                <motion.div key={l.key} layout initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20, height: 0 }} className="rounded-xl border border-line bg-white p-3">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="font-bold">{p?.name ?? l.productId}{b ? <span className="ml-2 text-xs font-semibold text-brand-700">· Batch {b.batchNo} (Exp {fmtExpiry(b.expiryLabel, b.expiry)})</span> : null}</div>
                      <div className="text-xs text-muted">
                        {[p?.packing, `${l.customRate || rateType === "custom" ? "Prev rate" : (RATE_LABEL[rateType] ?? "Net")} ${inr(lineRateOf(l))}`, mrpShown ? `MRP ${inr(mrpShown)}` : "", `GST ${p?.gstPct ?? 0}%`, `Stock ${stockShown}`].filter(Boolean).join(" · ")}
                      </div>
                    </div>
                    <div className="text-right font-extrabold tabular-nums">{inr(c.taxable + c.gst)}</div>
                    <button type="button" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="size-4" /></button>
                  </div>
                  {pBatches.length > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-muted">Batch:</span>
                      <select
                        value={l.batchId}
                        onChange={(e) => setBatch(i, e.target.value)}
                        className="rounded-lg border border-line bg-slate-50 px-2.5 py-1 text-xs font-semibold outline-none focus:border-brand-400"
                      >
                        <option value="">Auto (nearest expiry first · total stock {p?.stock ?? 0})</option>
                        {pBatches.map((bx) => (
                          <option key={bx.id} value={bx.id}>
                            {bx.batchNo} · Exp {fmtExpiry(bx.expiryLabel, bx.expiry)} · Stock {bx.stock} · {RATE_LABEL[rateType] ?? "Net"} {inr(rateOf(p, bx))} · MRP {inr(bx.mrp || p?.mrp)}
                          </option>
                        ))}
                      </select>
                      {b && l.qty + l.free > stockShown && (
                        <span className="text-[11px] font-bold text-amber-700">Exceeds batch stock ({stockShown})</span>
                      )}
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <div className="flex items-center rounded-lg border border-line">
                      <button type="button" className="p-1.5 text-muted hover:text-ink" onClick={() => set(i, "qty", Math.max(1, l.qty - 1))}><Minus className="size-3.5" /></button>
                      <input type="number" min={1} value={l.qty} onChange={(e) => set(i, "qty", Math.max(1, Number(e.target.value) || 1))} className="w-14 bg-transparent text-center text-sm font-bold outline-none" />
                      <button type="button" className="p-1.5 text-muted hover:text-ink" onClick={() => set(i, "qty", l.qty + 1)}><Plus className="size-3.5" /></button>
                    </div>
                    <label className="flex items-center gap-1 text-xs text-muted">Free <input type="number" min={0} value={l.free} onChange={(e) => set(i, "free", Math.max(0, Number(e.target.value) || 0))} className="w-14 rounded-lg border border-line px-2 py-1 text-sm text-ink" /></label>
                    <label className="flex items-center gap-1 text-xs text-muted">Disc % <input type="number" min={0} max={100} step="0.01" value={l.discPct} onChange={(e) => set(i, "discPct", Math.min(100, Math.max(0, Number(e.target.value) || 0)))} className="w-16 rounded-lg border border-line px-2 py-1 text-sm text-ink" /></label>
                    {l.customRate || rateType === "custom" ? (
                      <div className="flex items-center gap-1.5">
                        <label className="flex items-center gap-1 text-xs font-semibold text-brand-700">
                          Prev rate ₹
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={l.rate ?? defaultNewRate(l.productId, l.batchId)}
                            onChange={(e) => setLineCustomRate(i, true, Math.max(0, Number(e.target.value) || 0))}
                            className="w-24 rounded-lg border border-brand-300 bg-brand-50/40 px-2 py-1 text-sm font-bold text-ink tabular-nums"
                          />
                        </label>
                        <span className="text-[11px] text-muted">({lastRateInfo(l.productId).from === "last" ? "last party rate" : "MRP"})</span>
                        {rateType !== "custom" && (
                          <button type="button" onClick={() => setLineCustomRate(i, false)} className="rounded-lg border border-line px-2 py-1 text-[11px] font-semibold text-muted hover:bg-slate-50">Reset</button>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setLineCustomRate(i, true)}
                        className="rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-1 text-xs font-bold text-brand-700 transition hover:bg-brand-100"
                      >
                        Prev rate
                      </button>
                    )}
                  </div>
                  {!!h?.entries?.length && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-dashed border-line pt-2">
                      <span className="text-[11px] font-bold text-muted">Last {h.entries.length}:</span>
                      {h.entries.map((e: Doc, k: number) => (
                        <button type="button" key={k} title="Use this qty & prev rate" onClick={() => applyHistory(i, e)}>
                          <Badge color={k === 0 ? "green" : "gray"}>{fmtDate(e.date)} · {e.qty}{e.free ? `+${e.free}` : ""} @ ₹{e.rate}</Badge>
                        </button>
                      ))}
                    </div>
                  )}
                </motion.div>
              );
            })}
          </AnimatePresence>
          {!lines.length && <div className="rounded-xl border border-dashed border-line py-8 text-center text-sm text-muted"><ShoppingCart className="mx-auto mb-2 size-6 text-slate-300" />{partyId ? "Search a product or tap a past purchase above" : "Select a party first"}</div>}
        </div>
      </div>

      <Field label="Remarks"><textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} className="input" maxLength={500} /></Field>

      {!!lines.length && (
        <div className="grid grid-cols-3 gap-3">
          <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">Taxable</div><div className="font-extrabold">{inr(totals.taxable)}</div></div>
          <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">GST</div><div className="font-extrabold">{inr(totals.gst)}</div></div>
          <div className="rounded-xl bg-gradient-to-br from-emerald-500 to-sky-500 p-3 text-white"><div className="text-xs text-white/80">Estimated total · {lines.length} items</div><div className="font-extrabold">{inr(totals.taxable + totals.gst)}</div></div>
        </div>
      )}
      <Footer busy={busy} label={initial ? "Update order" : "Place order"} onClose={onClose} error={err} />
    </form>
  );
}

// ------------------------------------------------------------------ Visit
function VisitForm({ preset, onClose, onDone }: FormProps) {
  const m = useMasters();
  const [mrId, setMrId] = useState<string>(preset.mrId ?? "");
  const [other, setOther] = useState(false);
  const [doctorId, setDoctorId] = useState<string>(preset.doctorId ?? "");
  const [prods, setProds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const dr = m.doctors.find((d) => d.id === doctorId);

  const submit = async (f: FormData) => {
    const s = (k: string) => String(f.get(k) ?? "").trim();
    const mr = m.salesmen.find((u) => u.id === mrId);
    if (!mr) return setErr("Select the salesman who made the visit.");
    if (!other && !dr) return setErr("Select a doctor (or tick “Other doctor”).");
    const otherName = s("otherName");
    if (other && !otherName) return setErr("Enter the doctor's name.");
    const when = new Date(`${s("visitDate") || nowLocal().slice(0, 10)}T${s("visitTime") || nowLocal().slice(11, 16)}:00`);
    setBusy(true); setErr(null);
    try {
      const b = writeBatch(db);
      b.set(doc(collection(db, "visits")), {
        doctorId: other ? "" : dr!.id, doctorName: other ? otherName : dr!.name, areaName: other ? s("otherArea") : dr!.areaName ?? "",
        mrId: mr.id, mrName: mr.name, visitAt: Timestamp.fromDate(when), note: s("note"), isOtherDoctor: other,
        productsDetailed: prods.map((id) => m.products.find((p) => p.id === id)?.name ?? id), createdAt: serverTimestamp(), createdBy: "admin",
      });
      if (!other) {
        const prev = toDate(dr!.lastVisitAt);
        b.update(doc(db, "doctors", dr!.id), { visitCount: increment(1), ...(!prev || when > prev ? { lastVisitAt: Timestamp.fromDate(when) } : {}) });
        const dk = new Date(when.getTime() - when.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
        const tpRef = doc(db, "tourPlans", `${mr.id}_${dk}`);
        const tp = await getDoc(tpRef);
        if (tp.exists() && (tp.data().doctors ?? []).some((x: Doc) => x.doctorId === dr!.id))
          b.update(tpRef, { doctors: (tp.data().doctors as Doc[]).map((x) => (x.doctorId === dr!.id ? { ...x, visited: true } : x)) });
      }
      await b.commit();
      notifyChanged("visits", "doctors");
      onDone(`Visit logged for ${other ? otherName : dr!.name}`);
    } catch (e: any) { setErr(e.message); setBusy(false); }
  };

  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(new FormData(e.currentTarget)); }} className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Salesman *">
          <select className="input" value={mrId} onChange={(e) => setMrId(e.target.value)}>
            <option value="">— Select —</option>
            {m.salesmen.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </Field>
        <Field label="Date & time">
          <div className="flex gap-2">
            <DateInput name="visitDate" defaultValue={nowLocal().slice(0, 10)} required />
            <input type="time" name="visitTime" defaultValue={nowLocal().slice(11, 16)} className="input w-32 shrink-0" />
          </div>
        </Field>
        <div className="sm:col-span-2">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="label mb-0">Doctor *</span>
            <label className="flex items-center gap-1.5 text-xs font-semibold text-muted"><input type="checkbox" checked={other} onChange={(e) => setOther(e.target.checked)} className="accent-violet-500" /> Other doctor (not in list)</label>
          </div>
          {other ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <input name="otherName" className="input" placeholder="Doctor name" />
              <input name="otherArea" className="input" placeholder="Area" />
            </div>
          ) : <SearchSelect options={m.doctorOpts} value={doctorId} onChange={setDoctorId} placeholder="Search doctor…" />}
          {dr && !other && (
            <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
              <Badge color="violet">{dr.areaName || "No area"}</Badge>
              <Badge color="gray">{dr.visitCount ?? 0} visits</Badge>
              <Badge color={dr.lastVisitAt ? "green" : "amber"}>{dr.lastVisitAt ? `Last ${fmtDate(dr.lastVisitAt)}` : "Never visited"}</Badge>
            </div>
          )}
        </div>
      </div>
      <div>
        <span className="label">Products detailed</span>
        <SearchSelect options={m.productOpts.filter((o) => !prods.includes(o.id))} value="" onChange={(v) => v && setProds((p) => [...p, v])} placeholder="Add product…" clearable={false} />
        <div className="mt-2 flex flex-wrap gap-1.5">
          {prods.map((id) => (
            <span key={id} className="chip bg-brand-50 text-brand-700">{m.products.find((p) => p.id === id)?.name}
              <button type="button" onClick={() => setProds((p) => p.filter((x) => x !== id))}><X className="size-3" /></button>
            </span>
          ))}
        </div>
      </div>
      <Field label="Note"><textarea name="note" rows={3} className="input" placeholder="Discussion, samples given, next follow-up…" /></Field>
      <Footer busy={busy} label="Save visit" onClose={onClose} error={err} />
    </form>
  );
}

// ------------------------------------------------------------------ quick-create menu for the top bar
export const QUICK: { kind?: FormKind; to?: string; label: string; icon: typeof Store; tone: string }[] = [
  { kind: "order", label: "Place order", icon: ShoppingCart, tone: "from-emerald-500 to-teal-500" },
  { kind: "party", label: "New party", icon: Store, tone: "from-sky-500 to-blue-500" },
  { kind: "doctor", label: "Add doctor", icon: Stethoscope, tone: "from-violet-500 to-fuchsia-500" },
  { kind: "visit", label: "Add visit", icon: MapPinPlus, tone: "from-amber-500 to-orange-500" },
  { kind: "product", label: "New product", icon: PackagePlus, tone: "from-cyan-500 to-sky-600" },
  { to: "/purchases?new=1", label: "New purchase bill", icon: ShoppingBag, tone: "from-indigo-500 to-blue-600" },
  { to: "/expenses", label: "Expense / Receipt", icon: Wallet, tone: "from-rose-500 to-pink-500" },
];

export function QuickCreate() {
  const { open: openForm } = useForms();
  const navigate = useNavigate();
  const open = (q: (typeof QUICK)[number]) => (q.kind ? openForm(q.kind) : navigate(q.to!));
  const [show, setShow] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setShow(false);
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setShow((s) => !s)} className="btn-primary px-3 py-2"><Plus className={clsx("size-4 transition", show && "rotate-45")} /><span className="hidden sm:inline">New</span></button>
      <AnimatePresence>
        {show && (
          <motion.div initial={{ opacity: 0, y: -6, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.97 }}
            className="absolute right-0 z-40 mt-2 w-56 rounded-2xl border border-line bg-white p-1.5 shadow-[var(--shadow-lift)]">
            {QUICK.map((q, i) => (
              <motion.button key={q.label} initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.04 }}
                onClick={() => { setShow(false); open(q); }} className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-sm font-semibold hover:bg-slate-50">
                <span className={clsx("grid size-8 place-items-center rounded-lg bg-gradient-to-br text-white", q.tone)}><q.icon className="size-4" /></span>{q.label}
              </motion.button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
