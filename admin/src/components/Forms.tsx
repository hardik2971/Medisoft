import clsx from "clsx";
import { addDoc, collection, doc, getDoc, getDocs, increment, limit, orderBy, query, serverTimestamp, Timestamp, updateDoc, where, writeBatch } from "firebase/firestore";
import { AnimatePresence, motion } from "framer-motion";
import { Camera, Check, CheckCircle2, ChevronDown, FileText, History, Lock, MapPinPlus, MessageCircle, Minus, PackagePlus, Plus, Printer, Receipt, Search, ShieldBan, ShoppingBag, ShoppingCart, Stethoscope, Store, Trash2, Upload, Wallet, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useAuth } from "../auth";
import { api, db } from "../firebase";
import { notifyChanged, useCollection, type Doc } from "../lib/data";
import { fmtDate, fmtExpiry, inr, inrShort, toDate } from "../lib/format";
import { printInvoice, shareInvoicePdf } from "../lib/invoice";
import { deleteOrderDraft, loadOrderDrafts, saveOrderDraft, type OrderDraft } from "../lib/orderDrafts";
import { isProductSaleAllowed, type SaleControlsConfig } from "../lib/saleControls";
import { DateInput } from "./DateInput";
import { Badge, Drawer, Modal, Toast } from "./ui";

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
      <Modal
        open={state?.kind === "order"}
        fullScreen
        onClose={close}
        title={
          state?.doc
            ? state.doc.billNo
              ? `Update bill ${state.doc.billNo} · Order #${state.doc.orderNo}`
              : `Update order #${state.doc.orderNo}`
            : state?.preset?.directBill
              ? "Direct sale bill"
              : "Place order"
        }
        subtitle={state?.preset?.directBill ? "Generates sale bill (A-x) immediately with FIFO batch stock allocation" : "Rates are applied from the product master by the server"}
      >
        {state?.kind === "order" && <OrderForm {...p} />}
      </Modal>
      <Drawer open={state?.kind === "product"} onClose={close} width={740} title={state?.doc ? "Edit product" : "New product"} subtitle={state?.doc?.name ?? "Batches are added only through a purchase bill"}>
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

interface FormProps { initial: Doc | null; preset: Record<string, any>; onClose: () => void; onDone: (msg: string) => void; onSaved?: (id: string) => void }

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
      <div className="mb-2 text-[10.5px] font-extrabold tracking-[0.12em] text-brand-700 uppercase">{title}</div>
      <div className="grid gap-2.5 sm:grid-cols-2">{children}</div>
    </div>
  );
}

function Footer({ busy, label, onClose, error }: { busy: boolean; label: string; onClose: () => void; error: string | null }) {
  return (
    <div className="sticky -bottom-3 -mx-4 mt-4 border-t border-line bg-white/95 px-4 py-2.5 backdrop-blur">
      {error && <div className="mb-2 rounded-lg bg-rose-50 px-3 py-1.5 text-xs text-rose-700">{error}</div>}
      <div className="flex gap-2">
        <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn-primary flex-1" disabled={busy}>
          {busy ? <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <Check className="size-4" />} {label}
        </button>
      </div>
    </div>
  );
}

export interface Opt { id: string; label: string; sub?: string }

/** Type-ahead select for large masters (parties, doctors, products) with full Arrow/Enter/Tab/Escape keyboard support. */
export function SearchSelect({ options, value, onChange, placeholder = "Search…", disabled, clearable = true }: { options: Opt[]; value: string; onChange: (id: string) => void; placeholder?: string; disabled?: boolean; clearable?: boolean }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [rect, setRect] = useState<{ top: number; bottom: number; left: number; width: number; flipUp: boolean; maxH: number } | null>(null);
  const movedRef = useRef(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const optRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const listId = useId();
  const sel = options.find((o) => o.id === value);
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (n ? options.filter((o) => `${o.label} ${o.sub ?? ""}`.toLowerCase().includes(n)) : options).slice(0, 60);
  }, [q, options]);

  useEffect(() => {
    const h = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current && !ref.current.contains(t) && (!menuRef.current || !menuRef.current.contains(t))) setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  useLayoutEffect(() => {
    if (!open || disabled) return;
    const update = () => {
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const spaceBelow = Math.max(80, window.innerHeight - r.bottom - 12);
      const spaceAbove = Math.max(80, r.top - 12);
      const flipUp = spaceBelow < 180 && spaceAbove > spaceBelow;
      const maxH = Math.min(288, flipUp ? spaceAbove : spaceBelow);
      setRect({ top: r.top, bottom: r.bottom, left: r.left, width: r.width, flipUp, maxH });
    };
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [open, disabled, list.length]);

  useEffect(() => {
    if (!open) return;
    optRefs.current[hi]?.scrollIntoView({ block: "nearest" });
  }, [hi, open]);

  const openDropdown = () => {
    const idx = value ? list.findIndex((o) => o.id === value) : 0;
    setHi(idx >= 0 ? idx : 0);
    movedRef.current = false;
    setQ("");
    setOpen(true);
  };

  const choose = (id: string) => {
    onChange(id);
    setQ("");
    movedRef.current = false;
    setOpen(false);
  };

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) {
        openDropdown();
      } else if (list.length) {
        movedRef.current = true;
        setHi((i) => Math.min(list.length - 1, i + 1));
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        openDropdown();
      } else if (list.length) {
        movedRef.current = true;
        setHi((i) => Math.max(0, i - 1));
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      if (!open) {
        openDropdown();
      } else if (list[hi]) {
        choose(list[hi].id);
      }
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    } else if (e.key === "Tab") {
      if (open) {
        if (list[hi] && (q.trim() !== "" || movedRef.current)) {
          choose(list[hi].id);
        } else {
          setOpen(false);
        }
      }
    }
  };

  return (
    <div
      ref={ref}
      className="relative"
      onBlur={(e) => {
        const rt = e.relatedTarget as Node | null;
        if (!ref.current?.contains(rt) && (!menuRef.current || !menuRef.current.contains(rt))) setOpen(false);
      }}
    >
      <div className={clsx("input flex items-center gap-2 py-0 pr-2", disabled && "bg-slate-50 text-muted")}>
        <Search className="size-4 shrink-0 text-slate-400" />
        <input
          role="combobox"
          aria-expanded={open && !disabled}
          aria-controls={listId}
          aria-activedescendant={open && list[hi] ? `${listId}-opt-${hi}` : undefined}
          className="min-w-0 flex-1 bg-transparent py-2.5 outline-none"
          disabled={disabled}
          placeholder={sel ? sel.label : placeholder}
          value={open ? q : sel?.label ?? ""}
          onClick={() => { if (!disabled && !open) openDropdown(); }}
          onChange={(e) => { setQ(e.target.value); setHi(0); setOpen(true); }}
          onKeyDown={onInputKeyDown}
        />
        {sel && clearable && !disabled ? (
          <button type="button" tabIndex={-1} className="rounded p-1 text-slate-400 hover:text-rose-500" onClick={() => onChange("")}><X className="size-4" /></button>
        ) : <ChevronDown className="size-4 text-slate-400" />}
      </div>
      {typeof document !== "undefined" && createPortal(
        <AnimatePresence>
          {open && !disabled && rect && (
            <motion.div
              ref={menuRef}
              id={listId}
              role="listbox"
              initial={{ opacity: 0, y: rect.flipUp ? 4 : -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: rect.flipUp ? 4 : -4 }}
              style={{
                position: "fixed",
                left: rect.left,
                width: rect.width,
                ...(rect.flipUp ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }),
                maxHeight: rect.maxH,
                zIndex: 9999,
              }}
              className="overflow-y-auto rounded-xl border border-line bg-white p-1 shadow-[var(--shadow-lift)]"
            >
              {list.map((o, i) => (
                <button
                  ref={(el) => { optRefs.current[i] = el; }}
                  id={`${listId}-opt-${i}`}
                  role="option"
                  aria-selected={o.id === value}
                  type="button"
                  tabIndex={-1}
                  key={o.id}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setHi(i)}
                  onClick={() => choose(o.id)}
                  className={clsx(
                    "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors",
                    i === hi ? "bg-brand-100/80 ring-1 ring-inset ring-brand-300" : o.id === value ? "bg-brand-50" : "hover:bg-brand-50",
                  )}
                >
                  <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{o.label}</span>{o.sub && <span className="block truncate text-xs text-muted">{o.sub}</span>}</span>
                  {o.id === value && <Check className="size-4 text-brand-600" />}
                </button>
              ))}
              {!list.length && <div className="px-3 py-6 text-center text-sm text-muted">No match</div>}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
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
export async function compressImageToDataUrl(file: File, maxDim = 1000, maxBytes = 240_000): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not read image file."));
      el.src = url;
    });
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unsupported.");
    ctx.drawImage(img, 0, 0, w, h);
    for (const q of [0.78, 0.64, 0.5, 0.36]) {
      const out = canvas.toDataURL("image/jpeg", q);
      if (out.length <= maxBytes) return out;
    }
    return canvas.toDataURL("image/jpeg", 0.3);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function ProductGallerySlot({ values, onChange, onError }: { values: string[]; onChange: (v: string[]) => void; onError: (m: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const pick = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setLoading(true);
    try {
      const next = [...values];
      for (const file of Array.from(files)) {
        if (next.length >= 6) break;
        const dataUrl = await compressImageToDataUrl(file, 960, 0.72);
        next.push(dataUrl);
      }
      onChange(next);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };
  return (
    <div className="rounded-xl border border-line bg-slate-50/70 p-2.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[10.5px] font-extrabold tracking-[0.12em] text-brand-700 uppercase">Product Gallery ({values.length}/6)</span>
        <button
          type="button"
          disabled={loading || values.length >= 6}
          onClick={() => inputRef.current?.click()}
          className="inline-flex items-center gap-1 rounded-lg border border-brand-200 bg-white px-2.5 py-1 text-xs font-bold text-brand-700 hover:bg-brand-50 disabled:opacity-50"
        >
          <Upload className="size-3.5" /> {loading ? "Uploading…" : "Add Images"}
        </button>
      </div>
      <input ref={inputRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => pick(e.target.files)} />
      {values.length > 0 ? (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {values.map((src, idx) => (
            <div key={idx} className="group relative overflow-hidden rounded-lg border border-line bg-white">
              <a href={src} target="_blank" rel="noreferrer" title={`Preview image ${idx + 1}`}>
                <img src={src} alt={`Product ${idx + 1}`} className="h-20 w-full object-cover" />
              </a>
              <button
                type="button"
                title="Remove image"
                onClick={() => onChange(values.filter((_, i) => i !== idx))}
                className="absolute top-1 right-1 rounded bg-white/90 p-0.5 text-rose-600 shadow hover:bg-rose-50"
              >
                <Trash2 className="size-3" />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <div className="text-xs text-muted">Upload product photos (shown via “View Image” in MR app).</div>
      )}
    </div>
  );
}

function DoctorPhotoSlot({ label, value, onChange, onError }: { label: string; value: string; onChange: (v: string) => void; onError: (m: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const pick = async (file?: File | null) => {
    if (!file) return;
    setLoading(true);
    try {
      const dataUrl = await compressImageToDataUrl(file);
      onChange(dataUrl);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };
  return (
    <div className="rounded-xl border border-line bg-slate-50/70 p-2.5">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-ink">{label}</span>
        {value && (
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => inputRef.current?.click()} className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-brand-700 hover:bg-brand-50">Replace</button>
            <button type="button" onClick={() => onChange("")} className="rounded p-0.5 text-rose-600 hover:bg-rose-50" title="Remove photo"><Trash2 className="size-3.5" /></button>
          </div>
        )}
      </div>
      <input ref={inputRef} type="file" accept="image/*" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
      {value ? (
        <a href={value} target="_blank" rel="noreferrer" title={`Open ${label}`} className="block overflow-hidden rounded-lg border border-line bg-white">
          <img src={value} alt={label} className="h-32 w-full object-contain" />
        </a>
      ) : (
        <button
          type="button"
          disabled={loading}
          onClick={() => inputRef.current?.click()}
          className="flex h-32 w-full flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-white text-xs font-semibold text-muted transition hover:border-brand-400 hover:text-brand-700"
        >
          {loading ? <span className="size-5 animate-spin rounded-full border-2 border-brand-200 border-t-brand-600" /> : <><Camera className="size-5" /><span><Upload className="mr-1 inline size-3.5" />Upload {label}</span></>}
        </button>
      )}
    </div>
  );
}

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
  const [certificatePhoto, setCertificatePhoto] = useState<string>(String(d.certificatePhoto ?? ""));
  const [letterheadPhoto, setLetterheadPhoto] = useState<string>(String(d.letterheadPhoto ?? ""));
  const [newPartyOpen, setNewPartyOpen] = useState(false);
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
        certificatePhoto, letterheadPhoto,
        commissionPct: Number(s("commissionPct")) || 0,
        rewardMode: s("rewardMode") === "biz" ? "biz" : "pct",
        active: f.get("active") !== null, updatedAt: serverTimestamp(),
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
    <>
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
        <Field label="Reward calculation">
          <select name="rewardMode" defaultValue={d.rewardMode === "biz" ? "biz" : "pct"} className="input">
            <option value="pct">Commission %</option>
            <option value="biz">Biz Count (Direct Pre-GST Invoice Amt, no %)</option>
          </select>
        </Field>
        <div className="sm:col-span-2">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="label mb-0">Related parties (one doctor can have multiple)</span>
            <button type="button" onClick={() => setNewPartyOpen(true)} className="inline-flex items-center gap-1 rounded-lg bg-brand-50 px-2.5 py-1 text-xs font-bold text-brand-700 hover:bg-brand-100">
              <Plus className="size-3.5" /> Add new party
            </button>
          </div>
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
      <Section title="Documents (Photos)">
        <DoctorPhotoSlot label="Certificate photo" value={certificatePhoto} onChange={setCertificatePhoto} onError={setErr} />
        <DoctorPhotoSlot label="Letterhead photo" value={letterheadPhoto} onChange={setLetterheadPhoto} onError={setErr} />
      </Section>
      <Footer busy={busy} label={initial ? "Save doctor" : "Add doctor"} onClose={onClose} error={err} />
      </form>
      <Modal open={newPartyOpen} onClose={() => setNewPartyOpen(false)} width={640} title="Add new party" subtitle="Party will be attached to this doctor automatically">
        {newPartyOpen && (
          <PartyForm
            initial={null}
            preset={{ areaId }}
            onClose={() => setNewPartyOpen(false)}
            onDone={() => setNewPartyOpen(false)}
            onSaved={(pid) => {
              setPartyIds((ids) => (ids.includes(pid) ? ids : [...ids, pid]));
              setNewPartyOpen(false);
            }}
          />
        )}
      </Modal>
    </>
  );
}

// ------------------------------------------------------------------ Party
export const PARTY_TAX_CATEGORIES = [
  ["retail_party", "Retail Party"],
  ["tax_party", "Tax Party"],
  ["retail_bank", "Retail with bank Transfer"],
] as const;

export function partyTaxCategoryOf(taxCategory?: string, gstNo?: string): "retail_party" | "tax_party" | "retail_bank" {
  if (String(gstNo ?? "").trim()) return "tax_party";
  if (taxCategory === "tax_party" || taxCategory === "retail_bank" || taxCategory === "retail_party") return taxCategory;
  return "retail_party";
}

export function partyTaxCategoryLabel(taxCategory?: string, gstNo?: string): string {
  const c = partyTaxCategoryOf(taxCategory, gstNo);
  return PARTY_TAX_CATEGORIES.find(([k]) => k === c)?.[1] ?? "Retail Party";
}

function PartyForm({ initial, preset, onClose, onDone, onSaved }: FormProps) {
  const m = useMasters();
  const { user } = useAuth();
  const p: Record<string, any> = initial ?? {};
  const [areaId, setAreaId] = useState<string>(p.areaId ?? preset.areaId ?? "");
  const [mrId, setMrId] = useState<string>(p.mrId ?? "");
  const [drId, setDrId] = useState<string>(p.relatedDoctorId ?? "");
  const [rate, setRate] = useState<string>(p.rateType ?? "net");
  const [scheme, setScheme] = useState<string>(p.scheme ?? "");
  const [customScheme, setCustomScheme] = useState(false);
  const [gst, setGst] = useState<string>(p.gstNo ?? "");
  const [pan, setPan] = useState<string>(p.panNo ?? "");
  const [taxCategory, setTaxCategory] = useState<"retail_party" | "tax_party" | "retail_bank">(() =>
    partyTaxCategoryOf(p.taxCategory, p.gstNo),
  );
  const gstErr = gstinProblem(gst);
  const gstOk = !!gst && !gstErr;
  const onGst = (v: string) => {
    const g = normGstin(v);
    setGst(g);
    const pn = panFromGst(g);
    if (pn) setPan(pn);
    if (g.trim().length > 0) setTaxCategory("tax_party");
  };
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
      const gstVal = s("gstNo").toUpperCase();
      const effectiveTaxCategory = gstVal ? "tax_party" : taxCategory;
      const data = {
        contactPerson: s("contactPerson"), mobile: s("mobile"), email: s("email"), address: s("address"),
        areaId, areaName: area?.name ?? "", discountPct: Number(s("discountPct")) || 0,
        gstNo: gstVal, panNo: s("panNo").toUpperCase(), dlNo1: s("dlNo1"), dlNo2: s("dlNo2"),
        taxCategory: effectiveTaxCategory,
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
      onSaved?.(partyRef.id);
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
          <select name="partyType" defaultValue={p.partyType ?? "Medical"} className="input"><option>Medical</option><option>Doctor</option><option>Hospital</option><option>Sample</option></select>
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
      <Section title="Billing & Tax category">
        <Field label="Billing category (Admin)" span={2} hint={gst.trim() ? <span className="font-semibold text-sky-700">GSTIN present → automatically classified as Tax Party</span> : "Retail Party, Tax Party, or Retail with bank Transfer"}>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {PARTY_TAX_CATEGORIES.map(([key, label]) => {
              const hasGst = gst.trim().length > 0;
              const selected = (hasGst ? "tax_party" : taxCategory) === key;
              const disabled = hasGst && key !== "tax_party";
              return (
                <button
                  key={key}
                  type="button"
                  disabled={disabled}
                  onClick={() => setTaxCategory(key)}
                  className={clsx(
                    "rounded-xl border px-3 py-2 text-left text-xs font-bold transition",
                    selected ? "border-brand-400 bg-brand-50 text-brand-800 shadow-sm" : "border-line bg-white text-slate-700 hover:bg-slate-50",
                    disabled && "cursor-not-allowed opacity-45",
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </Field>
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

export function ProductForm({ initial, onClose, onDone, onSaved }: FormProps) {
  const cats = useCollection("productCategories");
  const m = useMasters();
  const p: Record<string, any> = initial ?? {};
  const n0 = (v: unknown, d = 0) => (v === undefined || v === null || v === "" ? d : Number(v) || 0);
  const [v, setV] = useState({
    mrp: n0(p.mrp), rm: n0(p.retailMarginPct, 23.81), ptr: n0(p.ptr), wm: n0(p.wholesaleMarginPct, 10), pts: n0(p.pts),
    netRate: n0(p.netRate), purchaseRate: n0(p.purchaseRate), discountPct: n0(p.discountPct),
    gstPct: n0(p.gstPct, 5), landingCost: n0(p.landingCost),
  });
  const [transportPct, setTransportPct] = useState(1.5);
  const [transportStr, setTransportStr] = useState("1.5");
  const [numBuf, setNumBuf] = useState<Record<string, string>>({});
  const [blockedMrIds, setBlockedMrIds] = useState<string[]>(() => (Array.isArray(p.blockedMrIds) ? p.blockedMrIds.map(String) : []));
  const [images, setImages] = useState<string[]>(() => (Array.isArray(p.images) ? p.images.map(String).filter(Boolean) : []));
  const [landingManual, setLandingManual] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const upd = (k: keyof typeof v, val: number) => setV((o) => {
    const x = { ...o, [k]: val };
    if (k === "mrp" || k === "rm") { x.ptr = r2(x.mrp * (1 - x.rm / 100)); x.pts = r2(x.ptr * (1 - x.wm / 100)); }
    if (k === "wm") x.pts = r2(x.ptr * (1 - x.wm / 100));
    if (k === "ptr") { x.rm = x.mrp > 0 ? r2((1 - x.ptr / x.mrp) * 100) : x.rm; x.pts = r2(x.ptr * (1 - x.wm / 100)); }
    if (k === "pts") x.wm = x.ptr > 0 ? r2((1 - x.pts / x.ptr) * 100) : x.wm;
    if (!landingManual && ["purchaseRate", "discountPct"].includes(k)) {
      x.landingCost = r2(x.purchaseRate * (1 - x.discountPct / 100) * (1 + transportPct / 100));
    }
    return x;
  });
  const num = (k: keyof typeof v, label: string, hint?: ReactNode, step = "0.01", titleHint?: string) => {
    const shown = numBuf[k] !== undefined ? numBuf[k] : (v[k] ? String(v[k]) : "");
    return (
      <label className="block" title={titleHint}>
        <span className="label">{label}</span>
        <input
          type="number"
          step={step}
          min={0}
          value={shown}
          placeholder="0"
          onChange={(e) => {
            const raw = e.target.value;
            setNumBuf((b) => ({ ...b, [k]: raw }));
            if (k === "landingCost") setLandingManual(true);
            const parsed = raw.trim() === "" ? 0 : Number(raw);
            if (Number.isFinite(parsed)) upd(k, parsed);
          }}
          onBlur={() => setNumBuf((b) => { const next = { ...b }; delete next[k]; return next; })}
          className="input h-9 py-1 text-sm tabular-nums"
        />
        {hint && <span className="mt-0.5 block text-[10px] leading-tight text-muted">{hint}</span>}
      </label>
    );
  };
  const gst = (k: "gstPct", label: string) => (
    <label className="block">
      <span className="label">{label}</span>
      <select className="input h-9 py-1 text-sm" value={v[k]} onChange={(e) => upd(k, Number(e.target.value))}>{GST_SLABS.map((g) => <option key={g} value={g}>{g}%</option>)}</select>
    </label>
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
        purchaseRate: v.purchaseRate, discountPct: v.discountPct, purchaseGstPct: v.gstPct, gstPct: v.gstPct, landingCost: v.landingCost,
        minStock: Number(s("minStock")) || 0, active: f.get("active") !== null, saleBlocked: f.get("saleBlocked") !== null, blockedMrIds, images, updatedAt: serverTimestamp(),
      };
      let savedId = initial?.id as string | undefined;
      if (initial) await updateDoc(doc(db, "products", initial.id), data);
      else savedId = (await addDoc(collection(db, "products"), { ...data, stock: 0, batchCount: 0, createdAt: serverTimestamp(), source: "Admin" })).id;
      notifyChanged("products");
      if (savedId) onSaved?.(savedId);
      onDone(initial ? "Product updated — live in the MR app" : `${name} added`);
    } catch (e: any) { setErr(e.message); setBusy(false); }
  };

  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(new FormData(e.currentTarget)); }} className="space-y-3.5">
      <div>
        <div className="mb-1.5 text-[10.5px] font-extrabold tracking-[0.12em] text-brand-700 uppercase">Product</div>
        <div className="grid gap-2 sm:grid-cols-12">
          <label className="sm:col-span-6"><span className="label">Product name *</span><input name="name" defaultValue={p.name} className="input h-9 py-1 text-sm" autoFocus={!initial} /></label>
          <label className="sm:col-span-3"><span className="label">Manufacturer</span><input name="company" defaultValue={p.company} className="input h-9 py-1 text-sm" /></label>
          <label className="sm:col-span-3"><span className="label">Packing</span><input name="packing" defaultValue={p.packing} className="input h-9 py-1 text-sm" placeholder="10*10, 100ML" /></label>
          <label className="sm:col-span-3"><span className="label">Category</span>
            <select name="category" defaultValue={p.category ?? ""} className="input h-9 py-1 text-sm">
              <option value="">—</option>
              {(cats.data ?? []).map((c) => String(c.name)).sort().map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label className="sm:col-span-2"><span className="label">HSN</span><input name="hsn" defaultValue={p.hsn} className="input h-9 py-1 text-sm" /></label>
          <label className="sm:col-span-7"><span className="label">Composition / drug name</span><input name="drugName" defaultValue={p.drugName} className="input h-9 py-1 text-sm" /></label>
        </div>
      </div>

      <div>
        <div className="mb-1.5 text-[10.5px] font-extrabold tracking-[0.12em] text-brand-700 uppercase">Sale rates</div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {num("mrp", "MRP *")}
          {num("rm", "Retail %", undefined, "0.01", "PTR = MRP − retail margin (default 23.81%)")}
          {num("ptr", "PTR")}
          {num("wm", "Wholesale %", undefined, "0.01", "PTS = PTR − wholesale margin (default 10%)")}
          {num("pts", "PTS")}
          {num("netRate", "Net rate")}
          {gst("gstPct", "GST %")}
          <label className="block"><span className="label">Min stock</span><input name="minStock" type="number" min={0} placeholder="0" defaultValue={p.minStock || ""} className="input h-9 py-1 text-sm tabular-nums" /></label>
        </div>
      </div>

      <div>
        <div className="mb-1.5 text-[10.5px] font-extrabold tracking-[0.12em] text-brand-700 uppercase">Purchase &amp; cost</div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {num("purchaseRate", "Purchase rate")}
          {num("discountPct", "Pur. disc %")}
          <label className="block">
            <span className="label">Transport %</span>
            <input
              type="number"
              step="0.1"
              min={0}
              value={transportStr}
              placeholder="0"
              onChange={(e) => {
                const raw = e.target.value;
                setTransportStr(raw);
                const parsed = raw.trim() === "" ? 0 : Number(raw);
                if (!Number.isFinite(parsed)) return;
                const tp = Math.max(0, parsed);
                setTransportPct(tp);
                if (!landingManual) setV((x) => ({ ...x, landingCost: r2(x.purchaseRate * (1 - x.discountPct / 100) * (1 + tp / 100)) }));
              }}
              onBlur={() => setTransportStr((s) => (s.trim() === "" ? "" : String(transportPct)))}
              className="input h-9 py-1 text-sm tabular-nums"
            />
          </label>
          {num("landingCost", "Landing cost", landingManual ? <button type="button" className="text-brand-700 underline" onClick={() => { setLandingManual(false); setNumBuf((b) => { const next = { ...b }; delete next.landingCost; return next; }); setV((x) => ({ ...x, landingCost: r2(x.purchaseRate * (1 - x.discountPct / 100) * (1 + transportPct / 100)) })); }}>Auto</button> : `+${transportPct}% trp`, "0.01", "Purchase rate + Transport %")}
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border border-line bg-slate-50/80 px-3 py-2 text-xs">
          <span><span className="text-muted">Stock:</span> <b className="text-ink">{p.stock ?? 0}</b></span>
          <span><span className="text-muted">PTS Margin:</span> <b className={marginPts < 0 ? "text-rose-600" : "text-emerald-700"}>{inr(marginPts)} ({v.pts > 0 ? ((marginPts / v.pts) * 100).toFixed(1) : "—"}%)</b></span>
          <div className="ml-auto flex flex-wrap items-center gap-4">
            <label className="flex cursor-pointer items-center gap-1.5 font-semibold"><input type="checkbox" name="active" defaultChecked={p.active !== false} className="size-3.5 accent-emerald-500" /> Active (MR app)</label>
            <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-rose-700"><input type="checkbox" name="saleBlocked" defaultChecked={p.saleBlocked === true} className="size-3.5 accent-rose-500" /> Block from sale</label>
          </div>
        </div>

        {m.salesmen.length > 0 && (
          <div className="mt-2 rounded-xl border border-line bg-slate-50/70 p-2.5">
            <div className="mb-1 flex items-center gap-1.5 text-[10.5px] font-extrabold text-muted uppercase">
              <ShieldBan className="size-3 text-rose-600" /> Hide / Block for specific salesmen
            </div>
            <div className="flex flex-wrap gap-1">
              {m.salesmen.map((u) => {
                const blocked = blockedMrIds.includes(u.id);
                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => setBlockedMrIds((cur) => (cur.includes(u.id) ? cur.filter((x) => x !== u.id) : [...cur, u.id]))}
                    className={clsx("rounded-md border px-2 py-0.5 text-[11px] font-semibold transition", blocked ? "border-rose-300 bg-rose-50 text-rose-700" : "border-line bg-white text-muted hover:bg-slate-50")}
                  >
                    {blocked ? `Blocked: ${u.name}` : u.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <div className="mt-2">
          <ProductGallerySlot values={images} onChange={setImages} onError={setErr} />
        </div>
      </div>
      <Footer busy={busy} label={initial ? "Save product" : "Add product"} onClose={onClose} error={err} />
    </form>
  );
}

// ------------------------------------------------------------------ Order
interface Line {
  productId: string;
  qty: number;
  free: number;
  discPct: number;
  gstPct?: number;
  rate?: number;
  savedRate?: number;
  customRate?: boolean;
  freeCustom?: boolean;
  ptrToNet?: boolean;
  batchId?: string;
  alloc?: Array<{ batchId: string; qty: number }>;
  qtyStr?: string;
  freeStr?: string;
  discStr?: string;
  rateStr?: string;
}

function OrderForm({ initial, preset, onClose, onDone }: FormProps) {
  const m = useMasters();
  const batchesQ = useCollection("batches");
  const settingsQ = useCollection("settings");
  const saleControls = useMemo(
    () => (settingsQ.data ?? []).find((s) => s.id === "saleControls") as SaleControlsConfig | undefined,
    [settingsQ.data],
  );
  const startDraft = preset.draft as OrderDraft | undefined;
  const initPartyId = initial?.partyId ?? startDraft?.partyId ?? preset.partyId ?? "";
  const draftIdRef = useRef<string>(startDraft?.id || (initPartyId ? `draft_${initPartyId}` : `draft-${Date.now()}`));
  const [drafts, setDrafts] = useState<OrderDraft[]>(() => loadOrderDrafts());
  const { user } = useAuth();
  const [partyId, setPartyId] = useState<string>(initial?.partyId ?? startDraft?.partyId ?? preset.partyId ?? "");
  const [mrId, setMrId] = useState<string>(initial?.mrId ?? startDraft?.mrId ?? "");
  const [billDate, setBillDate] = useState<string>(() =>
    initial && initial.status !== "pending"
      ? (tsToInput(initial?.billedAt ?? initial?.createdAt) || nowLocal().slice(0, 10))
      : nowLocal().slice(0, 10),
  );
  const [rateType, setRateType] = useState<string>(
    initial?.rateType === "retail" || initial?.rateType === "pts"
      ? initial.rateType
      : startDraft?.rateType === "retail" || startDraft?.rateType === "pts"
        ? startDraft.rateType
        : "net",
  );
  const [ptrToNet, setPtrToNet] = useState<boolean>(() => (initial ? (initial.items ?? []).some((i: Doc) => !!i.ptrToNet) : !!startDraft?.ptrToNet));
  const [directBill, setDirectBill] = useState<boolean>(() => !initial && !!preset.directBill);
  const isPendingOrder = !!initial && initial.status === "pending";
  const isEditingSold = !!initial && ["billed", "ready", "dispatched", "delivered"].includes(String(initial.status));
  const canPickBatch = isEditingSold || isPendingOrder || (!initial && directBill);
  const [splitEditIdx, setSplitEditIdx] = useState<number | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [lines, setLines] = useState<Line[]>(() =>
    initial
      ? (initial.items ?? []).map((i: Doc) => ({
          productId: i.productId,
          qty: i.qty,
          free: i.free ?? 0,
          discPct: i.discPct ?? 0,
          gstPct: i.gstPct != null ? Number(i.gstPct) : undefined,
          rate: i.customRate || initial?.rateType === "custom" ? Number(i.rate) || undefined : undefined,
          savedRate: (!Array.isArray(i.alloc) || i.alloc.length <= 1) && Number(i.rate) > 0 ? Number(i.rate) : undefined,
          customRate: !!i.customRate || initial?.rateType === "custom",
          freeCustom: (Number(i.free) || 0) > 0,
          ptrToNet: !!i.ptrToNet,
          batchId: i.batchId || (Array.isArray(i.alloc) && i.alloc[0]?.batchId ? String(i.alloc[0].batchId) : undefined),
          alloc: Array.isArray(i.alloc) && i.alloc.length > 0
            ? (i.alloc as Doc[]).map((a) => ({ batchId: String(a.batchId ?? ""), qty: Number(a.qty) || 0 })).filter((a) => a.batchId && a.qty > 0)
            : undefined,
        }))
      : (startDraft?.lines ?? []),
  );
  const [remarks, setRemarks] = useState<string>(initial?.remarks ?? startDraft?.remarks ?? "");
  const [picker, setPicker] = useState("");
  const [prodFilter, setProdFilter] = useState("all");
  const [extraProds, setExtraProds] = useState<Doc[]>([]);
  const [newProdOpen, setNewProdOpen] = useState(false);
  const [histOpen, setHistOpen] = useState(true);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [openLineHist, setOpenLineHist] = useState<Record<string, boolean>>({});
  const [past, setPast] = useState<Doc[] | null>(null);
  const [drPast, setDrPast] = useState<Doc[]>([]);
  const [extraHist, setExtraHist] = useState<Record<string, Doc>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [billedOrder, setBilledOrder] = useState<Doc | null>(null);
  const [billedMsg, setBilledMsg] = useState("");
  const party = m.parties.find((p) => p.id === partyId);
  const allProducts = useMemo(() => {
    const ids = new Set(m.products.map((p) => p.id));
    return [...m.products, ...extraProds.filter((p) => !ids.has(p.id))];
  }, [m.products, extraProds]);
  const prodMap = useMemo(() => new Map(allProducts.map((p) => [p.id, p])), [allProducts]);
  const batchExpiryMs = (b: Doc): number => {
    const lbl = fmtExpiry(b.expiryLabel, b.expiry);
    const mt = /^(\d{2})\/(\d{2})$/.exec(lbl);
    if (mt) return new Date(2000 + Number(mt[2]), Number(mt[1]), 0, 23, 59, 59, 999).getTime();
    return toDate(b.expiry)?.getTime() ?? Infinity;
  };
  const batchesByProd = useMemo(() => {
    const map = new Map<string, Doc[]>();
    for (const b of batchesQ.data ?? []) {
      const pid = String(b.productId ?? "");
      if (!pid) continue;
      const arr = map.get(pid) ?? [];
      arr.push(b);
      map.set(pid, arr);
    }
    return map;
  }, [batchesQ.data]);
  const totalStockOf = (p?: Doc) => {
    if (!p) return 0;
    const all = batchesByProd.get(p.id);
    if (!all || !all.length) return Number(p.stock) || 0;
    const now = Date.now();
    return all.filter((b) => Number(b.stock) > 0 && batchExpiryMs(b) >= now).reduce((s, b) => s + (Number(b.stock) || 0), 0);
  };

  // party change → default salesman + rate type, load "product last history" (and linked doctor's parties)
  useEffect(() => {
    setPast(null);
    setDrPast([]);
    setExtraHist({});
    if (!partyId) return;
    if (!initial && !startDraft && party) {
      draftIdRef.current = `draft_${party.id}`;
      const existingPartyDraft = loadOrderDrafts().find((d) => d.partyId === party.id);
      if (existingPartyDraft && lines.length === 0 && existingPartyDraft.lines.length > 0) {
        draftIdRef.current = existingPartyDraft.id;
        setMrId(existingPartyDraft.mrId || party.mrId || "");
        setRateType(["retail", "pts"].includes(existingPartyDraft.rateType) ? existingPartyDraft.rateType : "net");
        setPtrToNet(existingPartyDraft.ptrToNet);
        setRemarks(existingPartyDraft.remarks);
        setLines(existingPartyDraft.lines);
      } else {
        setMrId(party.mrId || "");
        setRateType(["retail", "pts"].includes(party.rateType) ? party.rateType : "net");
        setPtrToNet(false);
      }
    }
    getDocs(query(collection(db, "partyProductHistory"), where("partyId", "==", partyId), orderBy("lastDate", "desc"), limit(1000)))
      .then((s) => setPast(s.docs.map((x) => ({ id: x.id, ...x.data() }))))
      .catch(() => setPast([]));
    if (party?.relatedDoctorId) {
      const siblingIds = m.parties
        .filter((x) => x.id !== partyId && x.relatedDoctorId === party.relatedDoctorId)
        .map((x) => x.id)
        .slice(0, 10);
      if (siblingIds.length) {
        getDocs(query(collection(db, "partyProductHistory"), where("partyId", "in", siblingIds), orderBy("lastDate", "desc"), limit(200)))
          .then((s) => setDrPast(s.docs.map((x) => ({ id: x.id, ...x.data() }))))
          .catch(() => setDrPast([]));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partyId, !!party]);

  useEffect(() => {
    const onD = () => setDrafts(loadOrderDrafts());
    window.addEventListener("order-drafts-changed", onD);
    return () => window.removeEventListener("order-drafts-changed", onD);
  }, []);

  const histMap = useMemo(() => {
    const map = new Map((past ?? []).map((h) => [h.productId, h]));
    for (const [pid, h] of Object.entries(extraHist)) {
      if (!map.has(pid)) map.set(pid, h);
    }
    return map;
  }, [past, extraHist]);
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
  const fetchDirectHistory = async (pid: string): Promise<Doc | null> => {
    if (!partyId) return null;
    try {
      const own = await getDoc(doc(db, "partyProductHistory", `${partyId}_${pid}`));
      if (own.exists() && Array.isArray(own.data().entries) && own.data().entries.length) {
        const d = { id: own.id, ...own.data() } as Doc;
        setExtraHist((cur) => ({ ...cur, [pid]: d }));
        return d;
      }
      if (party?.relatedDoctorId) {
        const siblings = m.parties.filter((x) => x.id !== partyId && x.relatedDoctorId === party.relatedDoctorId).slice(0, 10);
        for (const sp of siblings) {
          const sd = await getDoc(doc(db, "partyProductHistory", `${sp.id}_${pid}`));
          if (sd.exists() && Array.isArray(sd.data().entries) && sd.data().entries.length) {
            const d = { id: sd.id, ...sd.data() } as Doc;
            setExtraHist((cur) => ({ ...cur, [pid]: d }));
            return d;
          }
        }
      }
      const ordSnap = await getDocs(query(collection(db, "orders"), where("partyId", "==", partyId), orderBy("createdAt", "desc"), limit(50)));
      const found: Doc[] = [];
      for (const od of ordSnap.docs) {
        const o = od.data();
        if (o.status === "cancelled" || o.isReturn) continue;
        const item = ((o.items ?? []) as Doc[]).find((it) => it.productId === pid && Number(it.rate) > 0);
        if (item) {
          found.push({ id: od.id, orderId: od.id, orderNo: o.orderNo, date: o.createdAt, qty: Number(item.qty) || 1, free: Number(item.free) || 0, rate: Number(item.rate) });
          if (found.length >= 5) break;
        }
      }
      if (found.length) {
        const d = { id: `${partyId}_${pid}`, partyId, productId: pid, entries: found } as Doc;
        setExtraHist((cur) => ({ ...cur, [pid]: d }));
        return d;
      }
    } catch {
      // Ignore transient read error.
    }
    return null;
  };
  const defaultNewRate = (productId: string) => {
    const info = lastRateInfo(productId);
    if (info.rate > 0) return info.rate;
    return Number(prodMap.get(productId)?.mrp) || 0;
  };
  const sch = /^(\d+)\+(\d+)$/.exec(String(party?.scheme ?? "").replace(/\s/g, ""));
  const schBuy = sch ? Number(sch[1]) : 0;
  const schFree = sch ? Number(sch[2]) : 0;
  const schemeFree = (qty: number) => (ptrToNet ? 0 : schBuy > 0 && qty >= schBuy ? Math.floor(qty / schBuy) * schFree : 0);
  const schemeProportionalRate = (base: number) => (schBuy > 0 && base > 0 ? r2((base * schBuy) / (schBuy + schFree)) : base);
  const histNetPerUnit = (e: Doc, fallbackGstPct = 0) => {
    const totQty = (Number(e?.qty) || 0) + (Number(e?.free) || 0);
    if (totQty <= 0) return 0;
    if (Number(e?.amount) > 0) return Number(e.amount) / totQty;
    const gst = Number(e?.gstPct ?? fallbackGstPct) || 0;
    const disc = Number(e?.discPct) || 0;
    const qty = Number(e?.qty) || 0;
    const rate = Number(e?.rate) || 0;
    return (qty * rate * (1 - disc / 100) * (1 + gst / 100)) / totQty;
  };
  const batchRateInfo = (p?: Doc, batchId?: string) => {
    const batches = p ? (batchesByProd.get(p.id) ?? []) : [];
    const selectedBatch = batchId ? batches.find((b) => b.id === batchId) : undefined;
    const now = Date.now();
    const fifoBatch = [...batches]
      .filter((b) => batchExpiryMs(b) >= now)
      .sort((a, b) => (Number(a.stock) > 0 ? 0 : 1) - (Number(b.stock) > 0 ? 0 : 1) || batchExpiryMs(a) - batchExpiryMs(b))[0]
      ?? batches[0];
    const refBatch = selectedBatch ?? fifoBatch;
    const mrp = Number(refBatch?.mrp) || Number(p?.mrp) || 0;
    const rm = Number(p?.retailMarginPct) || 0;
    const ptr = Number(refBatch?.ptr) || (mrp > 0 && rm > 0 ? r2(mrp * (1 - rm / 100)) : 0) || Number(p?.ptr) || 0;
    const wm = Number(p?.wholesaleMarginPct) || 0;
    const pts = Number(refBatch?.pts) || (ptr > 0 && wm > 0 ? r2(ptr * (1 - wm / 100)) : 0) || Number(p?.pts) || 0;
    const netRate = Number(refBatch?.netRate) || Number(p?.netRate) || 0;
    return { mrp, ptr, pts, netRate };
  };

  const ptrAdjustedNet = (p?: Doc, batchId?: string) => {
    const r = batchRateInfo(p, batchId);
    if (!schBuy || r.ptr <= 0) return r.netRate || r.ptr;
    return r2((r.ptr * schBuy) / (schBuy + schFree));
  };
  const rateOf = (p?: Doc, batchId?: string) => {
    const r = batchRateInfo(p, batchId);
    if (ptrToNet) return ptrAdjustedNet(p, batchId) || r.netRate;
    if (rateType === "custom") return p ? defaultNewRate(p.id) : 0;
    return Number(rateType === "net" ? r.netRate : rateType === "pts" ? r.pts : r.ptr) || 0;
  };
  const isLinePropNet = (l: Line) =>
    !l.customRate && rateType !== "custom" && (ptrToNet || !!l.ptrToNet || (rateType === "retail" && schBuy > 0 && l.qty < schBuy));
  const effLineBatchId = (l: Line) => l.batchId || l.alloc?.[0]?.batchId || undefined;
  const lineRateOf = (l: Line) => {
    const p = prodMap.get(l.productId);
    const bid = effLineBatchId(l);
    if (l.customRate || rateType === "custom") return l.rate ?? defaultNewRate(l.productId);
    if (l.savedRate != null && l.savedRate > 0 && !l.ptrToNet) return l.savedRate;
    if (ptrToNet || l.ptrToNet) return ptrAdjustedNet(p, bid) || batchRateInfo(p, bid).netRate;
    const base = rateOf(p, bid);
    if (schBuy > 0 && l.qty < schBuy) return schemeProportionalRate(base);
    return base;
  };
  const saleProducts = useMemo(
    () => allProducts.filter((p) => isProductSaleAllowed(p, saleControls, mrId || undefined)),
    [allProducts, saleControls, mrId],
  );
  const prodCompanies = useMemo(
    () => [...new Set(saleProducts.map((p) => String(p.company ?? "").trim()).filter(Boolean))].sort(),
    [saleProducts],
  );
  const filteredSaleProducts = useMemo(
    () => (prodFilter === "all" ? saleProducts : saleProducts.filter((p) => String(p.company ?? "").trim() === prodFilter)),
    [saleProducts, prodFilter],
  );
  const productOpts = useMemo<Opt[]>(
    () =>
      filteredSaleProducts.map((p) => {
        const lr = lastRateInfo(p.id);
        const br = batchRateInfo(p);
        const mrpVal = br.mrp || Number(p.mrp) || 0;
        const rateTag = rateType === "custom" && lr.from === "last" && lr.rate > 0
          ? `Prev ${inr(lr.rate)}`
          : `${ptrToNet ? "Net (sch.)" : (RATE_LABEL[rateType] ?? "Net")} ${inr(rateOf(p))}`;
        return {
          id: p.id,
          label: p.name,
          sub: [p.packing, `Stock ${totalStockOf(p)}`, rateTag, mrpVal ? `MRP ${inr(mrpVal)}` : "", p.purchaseRate ? `Pur ${inr(p.purchaseRate)}` : ""].filter(Boolean).join(" · "),
        };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  [filteredSaleProducts, batchesByProd, rateType, ptrToNet, past, drPast, extraHist, party?.scheme]);

  const hardBlocked = party?.approval === "rejected" ? "This party was rejected." : null;
  const partyPendingApproval = party?.approval === "pending";
  const [approvingParty, setApprovingParty] = useState(false);
  const approveCurrentParty = async () => {
    if (!party || party.approval !== "pending") return;
    setApprovingParty(true);
    setErr(null);
    try {
      await updateDoc(doc(db, "parties", party.id), {
        approval: "approved",
        approvedBy: user?.uid ?? "",
        approvedAt: serverTimestamp(),
      });
      notifyChanged("parties");
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setApprovingParty(false);
    }
  };
  const lineGstOf = (l: Line) => {
    if (l.gstPct != null) return l.gstPct;
    const p = prodMap.get(l.productId);
    return p?.gstPct != null ? Number(p.gstPct) : 5;
  };
  const lineRateForBatch = (l: Line, p?: Doc, batchId?: string) => {
    if (l.customRate || rateType === "custom") return l.rate ?? defaultNewRate(l.productId);
    if (l.savedRate != null && l.savedRate > 0 && !l.ptrToNet && (!batchId || batchId === l.batchId) && (!l.alloc || l.alloc.length <= 1)) return l.savedRate;
    if (ptrToNet || l.ptrToNet) return ptrAdjustedNet(p, batchId) || batchRateInfo(p, batchId).netRate;
    const base = rateOf(p, batchId);
    if (schBuy > 0 && l.qty < schBuy) return schemeProportionalRate(base);
    return base;
  };
  const prodBatchesOf = (productId: string) => {
    const origAllocMap = new Map<string, number>();
    for (const oit of (initial?.items ?? []) as Doc[]) {
      if (oit.productId !== productId) continue;
      for (const a of (oit.alloc ?? []) as Doc[]) {
        const bid = String(a.batchId ?? "");
        if (bid) origAllocMap.set(bid, (origAllocMap.get(bid) ?? 0) + (Number(a.qty) || 0));
      }
    }
    return [...(batchesByProd.get(productId) ?? [])]
      .map((b): Doc & { _avail: number; _expMs: number } => ({
        ...b,
        _avail: (Number(b.stock) || 0) + (origAllocMap.get(b.id) ?? 0),
        _expMs: batchExpiryMs(b),
      }))
      .sort((a, b) => a._expMs - b._expMs);
  };

  const computeFifoAlloc = (
    prodBatches: Array<Doc & { _avail: number; _expMs: number }>,
    needQty: number,
    prefIds: string[] = [],
  ): Array<{ batchId: string; qty: number }> => {
    const now = Date.now();
    const active = prodBatches.filter((b) => b._expMs >= now);
    const pool = active.length ? active : prodBatches;
    const prefSet = new Set(prefIds.filter(Boolean));
    const ordered = [
      ...prefIds.map((id) => pool.find((b) => b.id === id)).filter((b): b is Doc & { _avail: number; _expMs: number } => !!b),
      ...pool.filter((b) => !prefSet.has(b.id)),
    ];
    const res: Array<{ batchId: string; qty: number }> = [];
    let rem = Math.max(0, needQty);
    for (const b of ordered) {
      if (rem <= 0) break;
      const avail = Math.max(0, b._avail);
      if (avail <= 0) continue;
      const q = Math.min(avail, rem);
      res.push({ batchId: b.id, qty: q });
      rem -= q;
    }
    if (rem > 0 && ordered.length > 0) {
      const target = res.length ? ordered.find((b) => b.id === res[0].batchId) ?? ordered[0] : ordered[0];
      const existing = res.find((a) => a.batchId === target.id);
      if (existing) existing.qty += rem;
      else res.push({ batchId: target.id, qty: rem });
    }
    return res;
  };

  const resolveLineAlloc = (
    l: Line,
    prodBatches = prodBatchesOf(l.productId),
  ): Array<{ batchId: string; qty: number }> => {
    const needQty = Math.max(1, Number(l.qty) || 1) + Math.max(0, Number(l.free) || 0);
    const now = Date.now();
    const raw = l.alloc && l.alloc.length > 0 ? l.alloc : null;
    if (!raw) return computeFifoAlloc(prodBatches, needQty, l.batchId ? [l.batchId] : []);
    // Rebalance if any picked batch is expired or exceeds its available stock while another batch has positive stock.
    const batchMap = new Map(prodBatches.map((b) => [b.id, b]));
    const needsRebalance = raw.some((a) => {
      const b = batchMap.get(a.batchId);
      if (!b) return true;
      const hasOtherPositive = prodBatches.some(
        (x) => x.id !== b.id && x._expMs >= now && x._avail > 0,
      );
      if (b._expMs < now && prodBatches.some((x) => x._expMs >= now && x._avail > 0)) return true;
      return hasOtherPositive && a.qty > Math.max(0, b._avail);
    });
    if (!needsRebalance) return raw;
    return computeFifoAlloc(
      prodBatches,
      needQty,
      raw.map((a) => a.batchId),
    );
  };

  const splitAllocForLine = (l: Line, prodBatches: Array<Doc & { _avail: number; _expMs: number }>) => {
    const alloc = resolveLineAlloc(l, prodBatches);
    const p = prodMap.get(l.productId);
    let remPaid = Math.max(1, Number(l.qty) || 1);
    let remFree = Math.max(0, Number(l.free) || 0);
    return alloc.map((a) => {
      const b = prodBatches.find((x) => x.id === a.batchId);
      const bQty = Math.min(a.qty, remPaid);
      remPaid -= bQty;
      const bFree = Math.min(Math.max(0, a.qty - bQty), remFree);
      remFree -= bFree;
      const rate = lineRateForBatch(l, p, a.batchId);
      const mrp = Number(b?.mrp) || Number(p?.mrp) || 0;
      return { batchId: a.batchId, batchNo: String(b?.batchNo ?? ""), totalQty: a.qty, qty: bQty, free: bFree, rate, mrp };
    });
  };
  const allocBatchesDiffer = (l: Line, prodBatches: Array<Doc & { _avail: number; _expMs: number }>) => {
    if (l.customRate || rateType === "custom") return false;
    if (l.savedRate != null && l.savedRate > 0 && (!l.alloc || l.alloc.length <= 1)) return false;
    const chunks = splitAllocForLine(l, prodBatches).filter((c) => c.totalQty > 0);
    if (chunks.length < 2) return false;
    const r0 = chunks[0].rate, m0 = chunks[0].mrp;
    return chunks.some((c) => Math.abs(c.rate - r0) > 0.009 || (m0 > 0 && c.mrp > 0 && Math.abs(c.mrp - m0) > 0.009));
  };
  const calc = (l: Line) => {
    const prodBatches = canPickBatch ? prodBatchesOf(l.productId) : [];
    if (canPickBatch && prodBatches.length > 1 && allocBatchesDiffer(l, prodBatches)) {
      const chunks = splitAllocForLine(l, prodBatches);
      let gross = 0, disc = 0;
      for (const ch of chunks) {
        const g = ch.qty * ch.rate;
        const d = (g * l.discPct) / 100;
        gross += g;
        disc += d;
      }
      const taxable = gross - disc;
      return { gross, disc, taxable, gst: (taxable * lineGstOf(l)) / 100 };
    }
    const gross = l.qty * lineRateOf(l);
    const disc = (gross * l.discPct) / 100;
    const taxable = gross - disc;
    return { gross, disc, taxable, gst: (taxable * lineGstOf(l)) / 100 };
  };
  const totals = lines.reduce(
    (a, l) => {
      const c = calc(l);
      return { gross: a.gross + c.gross, discount: a.discount + c.disc, taxable: a.taxable + c.taxable, gst: a.gst + c.gst };
    },
    { gross: 0, discount: 0, taxable: 0, gst: 0 },
  );

  // Auto-save draft whenever a new order has party & items so accidental Back/Close never loses it.
  useEffect(() => {
    if (initial || !partyId || lines.length === 0) return;
    draftIdRef.current = `draft_${partyId}`;
    saveOrderDraft({
      id: draftIdRef.current,
      partyId,
      partyName: party?.name ?? "Party",
      mrId,
      rateType,
      ptrToNet,
      remarks,
      lines,
      estimatedTotal: r2(totals.taxable + totals.gst),
      updatedAt: Date.now(),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial, partyId, mrId, rateType, ptrToNet, remarks, lines, totals.taxable, totals.gst]);

  const add = async (productId: string, qty = 1, free = 0) => {
    if (!productId) return;
    const prod = prodMap.get(productId);
    if (!prod || !isProductSaleAllowed(prod, saleControls, mrId || undefined)) {
      return setErr(`${prod?.name ?? "Product"} is blocked or not enabled for sale.`);
    }
    // Prefetch party history for 1-click "Prev rate" availability, without overriding standard batch PTR/PTS/Net rate.
    if (lastRateInfo(productId).from !== "last") {
      void fetchDirectHistory(productId);
    }
    const isCustom = rateType === "custom";
    const nr = isCustom ? defaultNewRate(productId) : undefined;
    const effFree = ptrToNet ? 0 : Math.max(free, schemeFree(qty));
    const usePtrToNet = ptrToNet;
    const defaultBatchId = canPickBatch ? computeFifoAlloc(prodBatchesOf(productId), Math.max(1, qty) + effFree)[0]?.batchId : undefined;
    setLines((ls) => [
      { productId, qty, free: effFree, freeCustom: free > 0 && schBuy === 0, discPct: Number(party?.discountPct) || 0, gstPct: prod.gstPct != null ? Number(prod.gstPct) : 5, customRate: isCustom, rate: nr, ptrToNet: usePtrToNet, ...(defaultBatchId ? { batchId: defaultBatchId } : {}) },
      ...ls,
    ]);
    setSelectedIdx(0);
    setPicker("");
  };
  const togglePtrToNet = (on: boolean) => {
    setPtrToNet(on);
    if (on) {
      setRateType("net");
      setLines((ls) => ls.map((l) => (l.customRate ? l : { ...l, savedRate: undefined, free: 0, ptrToNet: true })));
    } else {
      setRateType(party?.rateType === "pts" ? "pts" : "retail");
      const rawSch = sch ? (qty: number) => Math.floor(qty / Number(sch[1])) * Number(sch[2]) : () => 0;
      setLines((ls) => ls.map((l) => (l.customRate ? l : { ...l, savedRate: undefined, ptrToNet: false, free: Math.max(l.free, rawSch(l.qty)) })));
    }
  };
  const resumeDraft = (d: OrderDraft) => {
    draftIdRef.current = d.id;
    setPartyId(d.partyId);
    setMrId(d.mrId);
    setRateType(d.rateType === "retail" || d.rateType === "pts" ? d.rateType : "net");
    setPtrToNet(d.ptrToNet);
    setRemarks(d.remarks);
    setLines(d.lines);
    setErr(null);
  };
  const set = (i: number, k: "qty" | "free" | "discPct", v: number) => setLines((ls) => ls.map((l, j) => {
    if (j !== i) return l;
    if (k === "qty") {
      const useScheme = schBuy > 0 && !ptrToNet && !l.freeCustom && !l.customRate && rateType !== "custom";
      const nextFree = ptrToNet ? 0 : (useScheme ? (v < schBuy ? 0 : schemeFree(v)) : l.free);
      return { ...l, qty: v, qtyStr: undefined, free: nextFree, freeStr: undefined, alloc: undefined };
    }
    return { ...l, [k]: v, ...(k === "free" ? { freeStr: undefined, freeCustom: true, alloc: undefined } : { discStr: undefined }) };
  }));
  const setRaw = (i: number, key: "qtyStr" | "freeStr" | "discStr" | "rateStr", raw: string) => {
    setLines((ls) => ls.map((l, j) => {
      if (j !== i) return l;
      if (key === "qtyStr") {
        const parsed = Number(raw);
        if (raw.trim() === "" || !Number.isFinite(parsed) || parsed < 0) return { ...l, qtyStr: raw };
        const q = Math.floor(parsed);
        const useScheme = schBuy > 0 && !ptrToNet && !l.freeCustom && !l.customRate && rateType !== "custom";
        const nextFree = ptrToNet ? 0 : (useScheme ? (q < schBuy ? 0 : schemeFree(q)) : l.free);
        return { ...l, qty: q, qtyStr: raw, free: nextFree, freeStr: undefined, alloc: undefined };
      }
      if (key === "freeStr") {
        const parsed = Math.max(0, Math.floor(Number(raw) || 0));
        return { ...l, free: raw.trim() === "" ? 0 : parsed, freeStr: raw, freeCustom: true, alloc: undefined };
      }
      if (key === "discStr") {
        const parsed = Math.min(100, Math.max(0, Number(raw) || 0));
        return { ...l, discPct: raw.trim() === "" ? 0 : parsed, discStr: raw };
      }
      const parsed = Math.max(0, Number(raw) || 0);
      return { ...l, customRate: true, savedRate: undefined, rate: raw.trim() === "" ? 0 : parsed, rateStr: raw };
    }));
  };
  const applyHistory = (i: number, e: Doc) => {
    const r = Number(e.rate) || 0;
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, qty: Number(e.qty) || 1, free: Number(e.free) || 0, freeCustom: (Number(e.free) || 0) > 0, qtyStr: undefined, freeStr: undefined, rateStr: undefined, ...(r > 0 ? { customRate: true, savedRate: undefined, rate: r } : {}) } : l)));
  };
  const setLineCustomRate = (i: number, on: boolean, rate?: number) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, customRate: on, savedRate: undefined, rate: on ? (rate ?? l.rate ?? defaultNewRate(l.productId)) : undefined, rateStr: undefined } : l)));

  const submit = async (andGenerateBill = false, andPrint = false) => {
    if (!partyId) return setErr("Select a party.");
    if (!lines.length) return setErr("Add at least one product.");
    for (const l of lines) {
      const qVal = Math.max(0, Number(l.qty) || 0);
      const fVal = l.freeStr === "" ? 0 : Math.max(0, Number(l.free) || 0);
      if (qVal <= 0 && fVal <= 0) {
        const pName = prodMap.get(l.productId)?.name ?? "Product";
        return setErr(`${pName}: Qty and Free cannot both be 0.`);
      }
    }
    if (hardBlocked) return setErr(hardBlocked);
    const shouldBill = (!initial && directBill) || (andGenerateBill && isPendingOrder);
    if (partyPendingApproval && shouldBill) {
      return setErr("New party is awaiting approval — click 'Approve Party' above before generating the bill.");
    }
    // Open print window synchronously on user gesture so Safari/Chrome pop-up blockers don't block it after await.
    const preWin = andPrint ? window.open("", "_blank") : null;
    if (preWin) {
      preWin.document.open();
      preWin.document.write("<p style='font-family:sans-serif;padding:24px'>Saving and preparing print…</p>");
    }
    setBusy(true); setErr(null);
    try {
      const expandedLines: Line[] = [];
      for (const l of lines) {
        const prodBatches = canPickBatch ? prodBatchesOf(l.productId) : [];
        const resolved = canPickBatch && prodBatches.length > 1 ? resolveLineAlloc(l, prodBatches) : [];
        const shouldSplitLine =
          canPickBatch &&
          prodBatches.length > 1 &&
          resolved.length > 1 &&
          (shouldBill || isEditingSold || directBill || allocBatchesDiffer(l, prodBatches));
        if (shouldSplitLine) {
          const chunks = splitAllocForLine(l, prodBatches).filter((c) => c.totalQty > 0);
          for (const ch of chunks) {
            if (ch.qty <= 0 && ch.free <= 0) continue;
            expandedLines.push({
              ...l,
              qty: ch.qty,
              free: ch.free,
              batchId: ch.batchId,
              alloc: [{ batchId: ch.batchId, qty: ch.totalQty }],
              savedRate: undefined,
            });
          }
        } else {
          expandedLines.push(l);
        }
      }
      const payloadItems = expandedLines.map((l) => {
        const p = prodMap.get(l.productId);
        const effAlloc = canPickBatch ? resolveLineAlloc(l) : [];
        const effBatchId = l.batchId || effAlloc[0]?.batchId;
        const stdRate = rateOf(p, effBatchId);
        const keepSavedRate = l.savedRate != null && l.savedRate > 0 && Math.abs(l.savedRate - stdRate) > 0.01;
        const useCustom = !!l.customRate || rateType === "custom" || keepSavedRate;
        const freeVal = l.freeStr === "" ? 0 : Math.max(0, Number(l.free) || 0);
        const qtyVal = Math.max(0, Number(l.qty) || 0);
        return {
          productId: l.productId,
          qty: qtyVal,
          free: freeVal,
          discPct: l.discStr === "" ? 0 : Math.min(100, Math.max(0, Number(l.discPct) || 0)),
          gstPct: lineGstOf(l),
          ...(useCustom ? { customRate: true, rate: lineRateOf(l) } : {}),
          ...(!useCustom && (ptrToNet || l.ptrToNet) ? { ptrToNet: true } : {}),
          ...(effBatchId ? { batchId: effBatchId } : {}),
          ...(effAlloc.length > 0 ? { alloc: effAlloc } : {}),
        };
      });
      const billDateMs = billDate ? new Date(billDate + "T12:00:00+05:30").getTime() : 0;
      const r = await api<{ orderId?: string; orderNo: number; billNo?: string; total: number }>("placeOrder", {
        orderId: initial?.id ?? null,
        partyId,
        rateType,
        remarks,
        mrId: mrId || null,
        ...(!initial && directBill ? { directBill: true } : {}),
        ...(billDateMs > 0 ? { billDate: billDateMs } : {}),
        items: payloadItems,
      });
      let finalBillNo = r.billNo;
      const targetOrderId = r.orderId || initial?.id;
      if (shouldBill && !finalBillNo && targetOrderId) {
        const allocations = expandedLines.map((l) => {
          const eff = resolveLineAlloc(l);
          return eff.length > 0 ? eff : [];
        });
        const billed = await api<{ billNo?: string }>("setOrderStatus", {
          orderId: targetOrderId,
          status: "billed",
          allocations,
          ...(billDateMs > 0 ? { billDate: billDateMs } : {}),
        });
        finalBillNo = billed.billNo || `#${r.orderNo}`;
      }
      if (!initial) deleteOrderDraft(draftIdRef.current, partyId);
      notifyChanged("orders", "parties", "products", "batches", "partyProductHistory");
      const msg = shouldBill
        ? `Sale bill ${finalBillNo || `#${r.orderNo}`} generated · ${inr(r.total)}`
        : initial?.billNo
          ? `Bill ${initial.billNo} (Order #${r.orderNo}) updated · ${inr(r.total)}`
          : `Order #${r.orderNo} ${initial ? "updated" : "placed"} · ${inr(r.total)}`;
      if ((shouldBill || andPrint) && targetOrderId) {
        const snap = await getDoc(doc(db, "orders", targetOrderId)).catch(() => null);
        const fresh: Doc = snap?.exists()
          ? { id: snap.id, ...snap.data() }
          : {
              id: targetOrderId,
              orderNo: r.orderNo,
              billNo: finalBillNo || initial?.billNo || `#${r.orderNo}`,
              partyId,
              partyName: party?.name ?? "",
              areaName: party?.areaName ?? "",
              mrName: m.salesmen.find((u) => u.id === mrId)?.name ?? party?.mrName ?? "",
              rateType,
              scheme: party?.scheme ?? "",
              status: shouldBill ? "billed" : (initial?.status ?? "pending"),
              total: r.total,
              subTotal: totals.taxable,
              discount: totals.discount,
              gst: totals.gst,
              items: payloadItems.map((it) => {
                const p = prodMap.get(it.productId);
                return { ...it, productName: p?.name ?? it.productId, packing: p?.packing ?? "", mrp: p?.mrp ?? 0, rate: it.rate ?? rateOf(p, it.batchId) };
              }),
            };
        setBusy(false);
        if (andPrint) {
          try {
            await printInvoice(fresh, preWin);
            onDone(msg);
            return;
          } catch (pe: unknown) {
            preWin?.close();
            setErr(pe instanceof Error ? pe.message : String(pe));
          }
        }
        setBilledMsg(msg);
        setBilledOrder(fresh);
        return;
      }
      preWin?.close();
      onDone(msg);
    } catch (e: any) { preWin?.close(); setErr(e.message); setBusy(false); }
  };

  const handleNewProductSaved = async (pid: string) => {
    setNewProdOpen(false);
    const snap = await getDoc(doc(db, "products", pid));
    const p = snap.exists() ? ({ id: snap.id, ...snap.data() } as Doc) : null;
    if (p) {
      setExtraProds((cur) => [...cur.filter((x) => x.id !== p.id), p]);
      if (prodFilter !== "all" && String(p.company ?? "").trim() !== prodFilter) setProdFilter("all");
      if (partyId && isProductSaleAllowed(p, saleControls, mrId || undefined)) {
        const r = ptrToNet
          ? (ptrAdjustedNet(p) || Number(p.netRate) || 0)
          : (rateType === "pts" ? Number(p.pts) || 0 : rateType === "retail" ? Number(p.ptr) || 0 : Number(p.netRate) || 0);
        setLines((ls) => [
          { productId: pid, qty: 1, free: schemeFree(1), discPct: Number(party?.discountPct) || 0, gstPct: p.gstPct != null ? Number(p.gstPct) : 5, customRate: rateType === "custom", rate: rateType === "custom" ? (Number(p.mrp) || 0) : (r || undefined), ptrToNet },
          ...ls,
        ]);
      }
    }
  };

  return (
    <>
    <form
      onSubmit={(e) => { e.preventDefault(); submit(isPendingOrder); }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.defaultPrevented && e.target instanceof HTMLInputElement && e.target.type !== "submit") {
          e.preventDefault();
          const els = [...e.currentTarget.querySelectorAll<HTMLElement>("input:not([disabled]):not([type='hidden']), select:not([disabled]), textarea:not([disabled]), button:not([disabled]):not([tabindex='-1'])")].filter((el) => el.tabIndex !== -1);
          const idx = els.indexOf(e.target);
          if (idx >= 0 && idx + 1 < els.length) els[idx + 1].focus();
        }
      }}
      className="space-y-2.5"
    >
      {/* Mode Switch (when creating new: Pending Order vs Direct Sale Bill) */}
      {!initial && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-slate-50/70 px-3 py-1.5">
          <div className="text-xs font-bold text-ink">
            {directBill ? "Direct Sale Bill — generates A-n invoice, deducts stock & updates party outstanding immediately" : "Pending Order — saved as order first; generate bill later"}
          </div>
          <div className="grid shrink-0 grid-cols-2 gap-1 rounded-lg bg-slate-200/70 p-0.5 text-xs">
            <button type="button" onClick={() => setDirectBill(false)} className={clsx("rounded-md px-2.5 py-1 font-bold transition", !directBill ? "bg-white text-brand-700 shadow-sm" : "text-muted hover:text-ink")}>
              Place order
            </button>
            <button type="button" onClick={() => setDirectBill(true)} className={clsx("rounded-md px-2.5 py-1 font-bold transition", directBill ? "bg-emerald-600 text-white shadow-sm" : "text-muted hover:text-ink")}>
              Direct sale bill
            </button>
          </div>
        </div>
      )}

      {/* Compact Header Row: Party + Salesman + Date + Rate */}
      <div className="grid gap-2 md:grid-cols-12 md:items-end">
        <div className="md:col-span-5">
          <span className="label">Party *</span>
          <SearchSelect options={m.partyOpts} value={partyId} onChange={(v) => { setPartyId(v); const np = m.parties.find((x) => x.id === v); if (!initial) { setLines([]); setMrId(np?.mrId || ""); } }} placeholder="Search party / chemist…" />
        </div>
        <label className="md:col-span-3">
          <span className="label truncate">{party?.mrId ? `Salesman (${party.mrName || "Default"})` : "Salesman"}</span>
          <select className="input h-10 py-1.5 text-sm" value={mrId} onChange={(e) => setMrId(e.target.value)}>
            <option value="">{party?.mrId ? `Party salesman (${party.mrName || "Assigned"})` : "— Admin (me) —"}</option>
            {m.salesmen.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>
        <label className="md:col-span-2">
          <span className="label">Bill date</span>
          <DateInput value={billDate} onChange={(v) => v && setBillDate(v)} required />
        </label>
        <div className="md:col-span-2">
          <span className="label">Rate</span>
          <div className="grid h-10 grid-cols-3 gap-0.5 rounded-xl bg-slate-100 p-1" role="radiogroup" aria-label="Rate type">
            {RATE_TYPES.map(([v, l], idx) => (
              <button
                type="button"
                key={v}
                role="radio"
                aria-checked={!ptrToNet && rateType === v}
                onClick={() => { setPtrToNet(false); setRateType(v); setLines((ls) => ls.map((l) => ({ ...l, savedRate: undefined }))); }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                    e.preventDefault();
                    const nextIdx = (idx + (e.key === "ArrowRight" ? 1 : -1) + RATE_TYPES.length) % RATE_TYPES.length;
                    setPtrToNet(false);
                    setRateType(RATE_TYPES[nextIdx][0]);
                    setLines((ls) => ls.map((l) => ({ ...l, savedRate: undefined })));
                    (e.currentTarget.parentElement?.children[nextIdx] as HTMLElement | undefined)?.focus();
                  }
                }}
                className={clsx("rounded-lg text-xs font-bold transition", !ptrToNet && rateType === v ? "bg-white text-brand-700 shadow-sm" : "text-muted hover:text-ink")}
              >
                {l}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Slim Party Strip (replaces 3-card block) */}
      {(party || hardBlocked || partyPendingApproval) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border border-line bg-slate-50/80 px-3 py-1.5 text-xs">
          {party && (
            <>
              <span><span className="text-muted">Outstanding:</span> <b className={Number(party.outstanding) < 0 ? "text-red-600" : Number(party.outstanding) > 0 ? "text-rose-700" : "text-emerald-700"}>{inr(party.outstanding)}</b></span>
              <span><span className="text-muted">Last bill:</span> <b className="text-ink">{fmtDate(party.lastOrderAt)}</b></span>
              <span><span className="text-muted">Disc · Scheme:</span> <b className="text-ink">{party.discountPct || 0}% · {party.scheme || "—"}</b></span>
              {party.rateType === "retail" && sch && (
                <button
                  type="button"
                  onClick={() => togglePtrToNet(!ptrToNet)}
                  className={clsx(
                    "ml-auto inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-0.5 text-[11px] font-bold transition",
                    ptrToNet ? "border-brand-400 bg-brand-50 text-brand-700" : "border-line bg-white text-muted hover:text-ink",
                  )}
                >
                  <span>PTR + {party.scheme} → Net</span>
                  <span className={clsx("rounded-full px-1.5 py-0.2 text-[10px]", ptrToNet ? "bg-brand-600 text-white" : "bg-slate-100 text-muted")}>{ptrToNet ? "On" : "Off"}</span>
                </button>
              )}
            </>
          )}
          {hardBlocked && <span className="font-semibold text-rose-700">{hardBlocked}</span>}
        </div>
      )}
      {party && partyPendingApproval && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs">
          <div className="min-w-0 flex-1 text-amber-950">
            <div className="font-extrabold">New Party Awaiting Admin Approval — verify details before billing</div>
            <div className="mt-0.5 text-[11px] text-amber-900">
              {[party.partyType || "Medical", partyTaxCategoryLabel(party.taxCategory, party.gstNo), party.areaName, party.mobile && `Ph ${party.mobile}`, party.gstNo && `GST ${party.gstNo}`, `Rate ${RATE_LABEL[party.rateType ?? "net"] ?? "Net"}`, party.mrName && `Added by ${party.mrName}`].filter(Boolean).join(" · ")}
            </div>
          </div>
          <button
            type="button"
            disabled={approvingParty}
            onClick={approveCurrentParty}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50"
          >
            <Check className="size-3.5" /> {approvingParty ? "Approving…" : "Approve Party"}
          </button>
        </div>
      )}

      {partyId && (() => {
        const visiblePast = (past ?? []).filter((h) => {
          const p = prodMap.get(h.productId);
          return !!p && isProductSaleAllowed(p, saleControls, mrId || undefined);
        });
        return (
          <div className="rounded-xl border border-line/80 bg-white px-2.5 py-1.5">
            <div className="flex items-center justify-between gap-2">
              <button type="button" tabIndex={-1} onClick={() => setHistOpen((v) => !v)} className="flex items-center gap-1.5 text-[11px] font-extrabold tracking-wide text-brand-700 uppercase">
                <History className="size-3.5" />
                Product last history {past !== null ? `(${visiblePast.length})` : ""} · click to add
                <span className="text-muted">{histOpen ? "▾" : "▸"}</span>
              </button>
            </div>
            {histOpen && (
              past === null ? <div className="shimmer mt-1.5 h-7 rounded-lg" /> : visiblePast.length ? (
                <div className="mt-1.5 flex max-h-20 flex-wrap gap-1 overflow-y-auto">
                  {visiblePast.map((h) => {
                    const e = h.entries?.[0];
                    const inOrder = lines.some((l) => l.productId === h.productId);
                    const p = prodMap.get(h.productId);
                    const netStrip = e ? histNetPerUnit(e, Number(p?.gstPct) || 5) : 0;
                    return (
                      <button type="button" tabIndex={-1} key={h.id} onClick={() => add(h.productId, e?.qty ?? 1, e?.free ?? 0)}
                        className={clsx("rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition", inOrder ? "border-brand-300 bg-brand-50 text-brand-700" : "border-line bg-slate-50/70 hover:border-brand-300 hover:bg-brand-50")}>
                        {h.productName} <span className="text-muted">· {e ? `${e.qty}${e.free ? "+" + e.free : ""} @ ${inr(e.rate)} · ${fmtDate(e.date)}${netStrip > 0 ? ` · ${inr(netStrip)} Net` : ""}` : ""}</span>
                      </button>
                    );
                  })}
                </div>
              ) : <div className="mt-1 text-xs text-muted">No previous purchases for this party.</div>
            )}
          </div>
        );
      })()}

      {/* Single Compact Products Filter + Search + New Product Bar */}
      <div>
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-brand-200 bg-brand-50/30 p-2">
          <select
            className="input h-9 w-full py-1 text-xs font-semibold sm:w-44"
            value={prodFilter}
            onChange={(e) => setProdFilter(e.target.value)}
            aria-label="Filter product by company"
          >
            <option value="all">All companies</option>
            {prodCompanies.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <div className="min-w-60 flex-1">
            <SearchSelect options={productOpts} value={picker} onChange={(v) => add(v)} placeholder="Search product to add…" clearable={false} disabled={!partyId} />
          </div>
          <button type="button" className="btn-primary h-9 shrink-0 px-3 text-xs" onClick={() => setNewProdOpen(true)}>
            <PackagePlus className="size-3.5" /> New product
          </button>
        </div>
        <div className="mt-1.5 space-y-1">
          <AnimatePresence initial={false}>
            {lines.map((l, i) => {
              const p = prodMap.get(l.productId);
              const h = histMap.get(l.productId);
              const c = calc(l);
              const stockShown = totalStockOf(p);
              const br = batchRateInfo(p, effLineBatchId(l));
              const mrpShown = br.mrp || Number(p?.mrp) || 0;
              const infoText = [
                p?.packing,
                `${l.customRate || rateType === "custom" ? "Prev" : isLinePropNet(l) ? (schBuy > 0 ? `Net (${party?.scheme})` : "Net") : (RATE_LABEL[rateType] ?? "Net")} ${inr(lineRateOf(l))}`,
                mrpShown ? `MRP ${inr(mrpShown)}` : "",
                `GST ${lineGstOf(l)}%`,
                `Stk ${stockShown}`,
              ].filter(Boolean).join(" · ");
              const lineHistOpen = !!openLineHist[l.productId];
              const isRowSelected = selectedIdx === i;
              return (
                <motion.div
                  key={`${l.productId}-${i}`}
                  layout
                  initial={{ opacity: 0, x: 16 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -16, height: 0 }}
                  onClick={() => setSelectedIdx(i)}
                  onFocusCapture={() => setSelectedIdx(i)}
                  className={clsx(
                    "cursor-pointer rounded-lg border px-2.5 py-1.5 transition-colors focus-within:border-emerald-600 focus-within:bg-emerald-100/90",
                    isRowSelected ? "border-emerald-600 bg-emerald-100/90 ring-1 ring-emerald-400" : "border-line bg-white hover:border-emerald-300",
                  )}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="min-w-[220px] flex-1">
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        <span className="text-[13px] font-bold text-ink">{p?.name ?? l.productId}</span>
                        {infoText && <span className="text-[11px] text-muted">({infoText})</span>}
                        {!!h?.entries?.length && (
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => setOpenLineHist((prev) => ({ ...prev, [l.productId]: !prev[l.productId] }))}
                            title="View last history"
                            className={clsx(
                              "inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[10.5px] font-bold transition",
                              lineHistOpen
                                ? "border-brand-300 bg-brand-50 text-brand-700"
                                : "border-line bg-slate-50 text-muted hover:border-brand-200 hover:text-brand-700",
                            )}
                          >
                            <History className="size-3" />
                            Last {h.entries.length}
                            <ChevronDown className={clsx("size-3 transition-transform", lineHistOpen && "rotate-180")} />
                          </button>
                        )}
                        {l.qty + l.free > stockShown && (
                          <span className="text-[10.5px] font-bold text-amber-700">· Exceeds stk ({stockShown})</span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <div className="flex items-center rounded-md border border-line bg-slate-50/50">
                        <button type="button" tabIndex={-1} className="px-1.5 py-1 text-muted hover:text-ink" onClick={() => set(i, "qty", Math.max(0, l.qty - 1))}><Minus className="size-3" /></button>
                        <input
                          type="number"
                          min={0}
                          value={l.qtyStr !== undefined ? l.qtyStr : String(l.qty)}
                          onChange={(e) => setRaw(i, "qtyStr", e.target.value)}
                          onBlur={() => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, qty: Math.max(0, Math.floor(Number(x.qtyStr ?? x.qty) || 0)), qtyStr: undefined } : x)))}
                          className="w-11 bg-transparent text-center text-xs font-bold outline-none tabular-nums"
                        />
                        <button type="button" tabIndex={-1} className="px-1.5 py-1 text-muted hover:text-ink" onClick={() => set(i, "qty", l.qty + 1)}><Plus className="size-3" /></button>
                      </div>
                      <label className="flex items-center gap-1 text-[11px] text-muted">
                        Free
                        <input
                          type="number"
                          min={0}
                          value={l.freeStr !== undefined ? l.freeStr : String(l.free)}
                          onChange={(e) => setRaw(i, "freeStr", e.target.value)}
                          onBlur={() => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, freeStr: undefined } : x)))}
                          className="w-11 rounded-md border border-line px-1.5 py-1 text-xs font-semibold text-ink tabular-nums"
                        />
                      </label>
                      <label className="flex items-center gap-1 text-[11px] text-muted">
                        Disc%
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step="0.01"
                          value={l.discStr !== undefined ? l.discStr : String(l.discPct)}
                          onChange={(e) => setRaw(i, "discStr", e.target.value)}
                          onBlur={() => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, discStr: undefined } : x)))}
                          className="w-12 rounded-md border border-line px-1.5 py-1 text-xs font-semibold text-ink tabular-nums"
                        />
                      </label>
                      <label className="flex items-center gap-1 text-[11px] text-muted">
                        GST
                        <select
                          value={lineGstOf(l)}
                          onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, gstPct: Number(e.target.value) } : x)))}
                          className="rounded-md border border-line bg-white px-1 py-1 text-xs font-semibold text-ink"
                        >
                          {GST_SLABS.map((g) => <option key={g} value={g}>{g}%</option>)}
                        </select>
                      </label>
                      {l.customRate || rateType === "custom" ? (
                        <div className="flex items-center gap-1">
                          <label className="flex items-center gap-1 text-[11px] font-semibold text-brand-700" title={lastRateInfo(l.productId).from === "last" ? "Last party rate" : "MRP"}>
                            ₹
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              value={l.rateStr !== undefined ? l.rateStr : String(l.rate ?? defaultNewRate(l.productId))}
                              onChange={(e) => setRaw(i, "rateStr", e.target.value)}
                              onBlur={() => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, rateStr: undefined } : x)))}
                              className="w-20 rounded-md border border-brand-300 bg-brand-50/40 px-1.5 py-1 text-xs font-bold text-ink tabular-nums"
                            />
                          </label>
                          <span className="text-[10px] text-muted">({lastRateInfo(l.productId).from === "last" ? "last" : "MRP"})</span>
                          {rateType !== "custom" && (
                            <button type="button" onClick={() => setLineCustomRate(i, false)} className="rounded-md border border-line px-1.5 py-0.5 text-[10px] font-semibold text-muted hover:bg-slate-50">Reset</button>
                          )}
                        </div>
                      ) : (
                        <div className="flex items-center gap-1">
                          <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-700" title={`${RATE_LABEL[rateType] ?? "Net"} rate (edit to override)`}>
                            Rate
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              value={String(lineRateOf(l))}
                              onChange={(e) => setRaw(i, "rateStr", e.target.value)}
                              className="w-20 rounded-md border border-line bg-slate-50 px-1.5 py-1 text-xs font-bold text-ink tabular-nums focus:border-brand-400 focus:bg-white"
                            />
                          </label>
                          {lastRateInfo(l.productId).from === "last" && lastRateInfo(l.productId).rate > 0 && (
                            <button
                              type="button"
                              onClick={() => setLineCustomRate(i, true, lastRateInfo(l.productId).rate)}
                              className="rounded-md border border-brand-200 bg-brand-50 px-2 py-1 text-[11px] font-bold text-brand-700 transition hover:bg-brand-100"
                              title="Apply last rate given to this party"
                            >
                              Prev {inr(lastRateInfo(l.productId).rate)}
                            </button>
                          )}
                        </div>
                      )}
                      {rateType === "retail" && !l.customRate && (
                        <button
                          type="button"
                          onClick={() =>
                            setLines((ls) =>
                              ls.map((x, j) => {
                                if (j !== i) return x;
                                const nextOn = !x.ptrToNet;
                                const nextFree = nextOn ? 0 : Math.max(0, schBuy > 0 && x.qty >= schBuy ? Math.floor(x.qty / schBuy) * schFree : 0);
                                return { ...x, ptrToNet: nextOn, free: nextFree, freeStr: undefined, freeCustom: nextOn, savedRate: undefined };
                              }),
                            )
                          }
                          title={schBuy > 0 ? `Apply Net (${party?.scheme}) rate` : "Apply Net rate"}
                          className={clsx(
                            "rounded-md border px-2 py-1 text-[11px] font-bold transition",
                            isLinePropNet(l)
                              ? "border-emerald-400 bg-emerald-50 text-emerald-800"
                              : "border-line bg-white text-muted hover:border-emerald-300 hover:text-emerald-700",
                          )}
                        >
                          {schBuy > 0 ? `Net (${party?.scheme})` : "Net"}
                        </button>
                      )}
                    </div>

                    <div className="ml-auto flex shrink-0 items-center gap-2">
                      <div className="text-right leading-tight">
                        <div className="text-sm font-extrabold tabular-nums">{inr(c.taxable + c.gst)}</div>
                        {(l.qty + l.free > 0) && (
                          <div className="text-[10px] font-bold text-emerald-700 tabular-nums">
                            {inr((c.taxable + c.gst) / Math.max(1, l.qty + l.free))}/u Net
                          </div>
                        )}
                        {Number(p?.purchaseRate) > 0 && (
                          <div className="text-[10px] font-bold text-sky-700 tabular-nums">
                            Pur {inr(p?.purchaseRate)}{Number(p?.landingCost) > 0 ? ` · L ${inr(p?.landingCost)}` : ""}
                          </div>
                        )}
                      </div>
                      <button type="button" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} className="rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="size-3.5" /></button>
                    </div>
                  </div>
                  {canPickBatch && (() => {
                    const needQty = Math.max(0, l.qty) + Math.max(0, l.free);
                    const now = Date.now();
                    const prodBatches = prodBatchesOf(l.productId);
                    const effectiveAlloc = resolveLineAlloc(l, prodBatches);
                    const pickedAllocSum = effectiveAlloc.reduce((s, a) => s + a.qty, 0);
                    const batchRateSummary = (bId: string) => {
                      const br = batchRateInfo(p, bId);
                      const useNet = l.ptrToNet || ptrToNet || rateType === "net";
                      const rateText = useNet
                        ? `Net ${inr(ptrToNet || l.ptrToNet ? ptrAdjustedNet(p, bId) : br.netRate)}`
                        : rateType === "pts"
                          ? `PTS ${inr(br.pts)}`
                          : rateType === "retail"
                            ? `PTR ${inr(br.ptr)}`
                            : [br.netRate > 0 ? `Net ${inr(br.netRate)}` : "", br.ptr > 0 ? `PTR ${inr(br.ptr)}` : ""].filter(Boolean).join(" · ");
                      return [rateText, br.mrp > 0 ? `MRP ${inr(br.mrp)}` : ""].filter(Boolean).join(" · ");
                    };
                    return (
                      <div className="mt-1.5 rounded-lg border border-sky-200/80 bg-sky-50/40 px-2.5 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-sky-900">Batch:</span>
                            <select
                              value={l.batchId ?? ""}
                              onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, batchId: e.target.value || undefined, customRate: rateType === "custom", rate: undefined, rateStr: undefined, savedRate: undefined, alloc: undefined } : x)))}
                              className="h-7 rounded-md border border-line bg-white px-2 text-xs font-semibold outline-none focus:border-brand-400"
                            >
                              <option value="">Auto (nearest expiry FIFO)</option>
                              {prodBatches.map((b) => {
                                const rs = batchRateSummary(b.id);
                                return (
                                  <option key={b.id} value={b.id} disabled={b._expMs < now} style={{ color: b._avail > 0 && b._expMs >= now ? "#047857" : "#be123c" }}>
                                    {b.batchNo} · Exp {fmtExpiry(b.expiryLabel, b.expiry)} · Avail {b._avail}{rs ? ` · ${rs}` : ""}{b._expMs < now ? " (Expired)" : b._avail <= 0 ? " (Out — goes negative)" : ""}
                                  </option>
                                );
                              })}
                            </select>
                            {(effectiveAlloc.length > 1 || (l.alloc && l.alloc.length > 0)) && effectiveAlloc.length > 0 && (
                              <span className="font-semibold text-emerald-700">
                                Split: {effectiveAlloc.map((a) => {
                                  const b = prodBatches.find((x) => x.id === a.batchId);
                                  const bRate = lineRateForBatch(l, p, a.batchId);
                                  return `${b?.batchNo ?? a.batchId} (${a.qty}${allocBatchesDiffer(l, prodBatches) ? ` @ ${inr(bRate)}` : ""})`;
                                }).join(" + ")}
                              </span>
                            )}
                            {allocBatchesDiffer(l, prodBatches) && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                                Different MRP/Rate — bills per batch rate
                              </span>
                            )}
                          </div>
                          {prodBatches.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setSplitEditIdx((cur) => (cur === i ? null : i))}
                              className="rounded-md border border-sky-300 bg-white px-2 py-0.5 text-[11px] font-bold text-sky-800 hover:bg-sky-50"
                            >
                              {splitEditIdx === i ? "Hide split" : "Split batches"}
                            </button>
                          )}
                        </div>
                        {splitEditIdx === i && (
                          <div className="mt-2 space-y-1 border-t border-sky-200/70 pt-2">
                            <div className="flex items-center justify-between text-[10.5px] text-muted">
                              <span>Pick qty across batches (Need: <b>{needQty}</b> · Picked: <b className={pickedAllocSum === needQty ? "text-emerald-700" : "text-amber-700"}>{pickedAllocSum}</b>)</span>
                              {l.alloc && l.alloc.length > 0 && (
                                <button type="button" onClick={() => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, alloc: undefined } : x)))} className="font-semibold text-rose-600 underline">
                                  Reset to Auto FIFO
                                </button>
                              )}
                            </div>
                            {prodBatches.map((b) => {
                              const qVal = effectiveAlloc.find((a) => a.batchId === b.id)?.qty ?? 0;
                              const expiredBatch = b._expMs < now;
                              const outBatch = b._avail <= 0;
                              const rs = batchRateSummary(b.id);
                              return (
                                <div key={b.id} className={clsx("flex items-center justify-between gap-2 rounded px-2 py-1 text-xs transition-colors focus-within:bg-emerald-100/90", expiredBatch || outBatch ? "bg-rose-50/70 text-rose-700" : "bg-white")}>
                                  <span className="truncate font-semibold">
                                    {b.batchNo} · Exp {fmtExpiry(b.expiryLabel, b.expiry)} · <span className={expiredBatch || outBatch ? "text-rose-700" : "text-emerald-700"}>Avail {b._avail}{outBatch && !expiredBatch ? " (goes negative)" : ""}</span>{rs ? <span className="text-muted"> · {rs}</span> : null}
                                  </span>
                                  <input
                                    type="number"
                                    min={0}
                                    disabled={expiredBatch}
                                    value={qVal || ""}
                                    placeholder="0"
                                    onChange={(e) => {
                                      const v = Math.max(0, Math.floor(Number(e.target.value) || 0));
                                      setLines((ls) => ls.map((x, j) => {
                                        if (j !== i) return x;
                                        const curAlloc = resolveLineAlloc(x, prodBatches);
                                        const curMap = new Map(curAlloc.map((a) => [a.batchId, a.qty]));
                                        if (v > 0) curMap.set(b.id, v);
                                        else curMap.delete(b.id);
                                        const nextAlloc = [...curMap.entries()].map(([batchId, qty]) => ({ batchId, qty }));
                                        return { ...x, batchId: nextAlloc[0]?.batchId ?? x.batchId, alloc: nextAlloc.length ? nextAlloc : undefined };
                                      }));
                                    }}
                                    className="w-20 rounded border border-line px-2 py-0.5 text-right font-bold tabular-nums"
                                  />
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                  {lineHistOpen && !!h?.entries?.length && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1 border-t border-dashed border-line pt-1.5">
                      <span className="text-[10.5px] font-bold text-muted">Last {h.entries.length}:</span>
                      {h.entries.map((e: Doc, k: number) => {
                        const netStrip = histNetPerUnit(e, lineGstOf(l));
                        return (
                          <button type="button" tabIndex={-1} key={k} title="Use this qty & prev rate" onClick={() => applyHistory(i, e)}>
                            <Badge color={k === 0 ? "green" : "gray"}>{fmtDate(e.date)} · {e.qty}{e.free ? `+${e.free}` : ""} @ ₹{e.rate}{netStrip > 0 ? ` · ${inr(netStrip)} Net` : ""}</Badge>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </motion.div>
              );
            })}
          </AnimatePresence>
          {!lines.length && <div className="rounded-xl border border-dashed border-line py-5 text-center text-xs text-muted"><ShoppingCart className="mx-auto mb-1.5 size-5 text-slate-300" />{partyId ? "Search a product or tap a past purchase above" : "Select a party first"}</div>}
        </div>
      </div>

      {/* Compact Remarks + Totals on one row */}
      <div className="grid gap-2 lg:grid-cols-12 lg:items-end">
        <label className={lines.length ? "lg:col-span-5" : "lg:col-span-12"}>
          <span className="label">Remarks</span>
          <input value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Optional order note…" className="input h-10 py-1.5 text-sm" maxLength={500} />
        </label>
        {!!lines.length && (() => {
          const rawTot = totals.taxable + totals.gst;
          const netRounded = Math.round(rawTot);
          const roundOff = Math.round((netRounded - rawTot) * 100) / 100;
          return (
            <div className={clsx("grid grid-cols-2 gap-2 lg:col-span-7", totals.discount > 0.005 ? "sm:grid-cols-5" : "sm:grid-cols-4")}>
              {totals.discount > 0.005 && (
                <div className="rounded-xl bg-amber-50 px-3 py-1.5"><div className="text-[10.5px] text-amber-800">Discount</div><div className="text-sm font-extrabold text-amber-900 tabular-nums">− {inr(totals.discount)}</div></div>
              )}
              <div className="rounded-xl bg-slate-50 px-3 py-1.5"><div className="text-[10.5px] text-muted">Taxable</div><div className="text-sm font-extrabold tabular-nums">{inr(totals.taxable)}</div></div>
              <div className="rounded-xl bg-slate-50 px-3 py-1.5"><div className="text-[10.5px] text-muted">GST</div><div className="text-sm font-extrabold tabular-nums">{inr(totals.gst)}</div></div>
              <div className="rounded-xl bg-slate-50 px-3 py-1.5"><div className="text-[10.5px] text-muted">Round off</div><div className="text-sm font-extrabold tabular-nums">{roundOff > 0 ? `+${roundOff.toFixed(2)}` : roundOff.toFixed(2)}</div></div>
              <div className="rounded-xl bg-gradient-to-br from-emerald-500 to-sky-500 px-3 py-1.5 text-white"><div className="text-[10.5px] text-white/80">Grand total · {lines.length} items</div><div className="text-sm font-extrabold tabular-nums">{inrShort(netRounded)}</div></div>
            </div>
          );
        })()}
      </div>

      {/* Collapsible 1-line Drafts bar */}
      {!initial && drafts.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-3 py-1.5">
          <div className="flex items-center justify-between gap-2">
            <button type="button" onClick={() => setDraftsOpen((v) => !v)} className="flex items-center gap-1.5 text-xs font-extrabold text-amber-800">
              <FileText className="size-3.5" /> Saved Drafts ({drafts.length})
              <span className="text-muted">{draftsOpen ? "▾" : "▸"}</span>
            </button>
            {lines.length > 0 && (
              <button type="button" onClick={() => { deleteOrderDraft(draftIdRef.current, partyId); setLines([]); setRemarks(""); }} className="text-xs font-semibold text-rose-700 hover:underline">
                Discard current
              </button>
            )}
          </div>
          {draftsOpen && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {drafts.map((d) => (
                <div key={d.id} className={clsx("flex items-center gap-1.5 rounded-lg border bg-white px-2.5 py-1 text-xs", d.id === draftIdRef.current && lines.length > 0 ? "border-amber-400 ring-1 ring-amber-300" : "border-line")}>
                  <button type="button" onClick={() => resumeDraft(d)} className="text-left hover:text-brand-700">
                    <span className="font-bold">{d.partyName}</span>
                    <span className="ml-1 text-muted">· {d.lines.length} · {inr(d.estimatedTotal)}</span>
                  </button>
                  <button type="button" title="Delete draft" onClick={() => deleteOrderDraft(d.id)} className="rounded p-0.5 text-slate-400 hover:text-rose-600"><X className="size-3" /></button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="sticky -bottom-3 -mx-4 mt-4 border-t border-line bg-white/95 px-4 py-2.5 backdrop-blur">
        {err && <div className="mb-2 rounded-lg bg-rose-50 px-3 py-1.5 text-xs text-rose-700">{err}</div>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          {isPendingOrder ? (
            <>
              <button type="button" disabled={busy} onClick={() => submit(false, false)} className="btn-ghost border border-line bg-white hover:bg-slate-50">
                Update order
              </button>
              <button type="submit" disabled={busy} className="btn-ghost border border-emerald-200 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100">
                {busy ? <span className="size-4 animate-spin rounded-full border-2 border-emerald-500/40 border-t-emerald-700" /> : <Check className="size-4" />} Generate bill
              </button>
              <button type="button" disabled={busy} onClick={() => submit(true, true)} className="btn-primary flex-1">
                {busy ? <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <Printer className="size-4" />} Generate &amp; Print bill
              </button>
            </>
          ) : initial ? (
            <>
              <button type="submit" disabled={busy} className="btn-ghost border border-line bg-white hover:bg-slate-50">
                {initial.billNo ? `Update bill ${initial.billNo}` : "Update order"}
              </button>
              <button type="button" disabled={busy} onClick={() => submit(false, true)} className="btn-primary flex-1">
                {busy ? <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <Printer className="size-4" />} {initial.billNo ? "Update & Print bill" : "Update & Print"}
              </button>
            </>
          ) : directBill ? (
            <>
              <button type="submit" disabled={busy} className="btn-ghost border border-line bg-white hover:bg-slate-50">
                Generate sale bill
              </button>
              <button type="button" disabled={busy} onClick={() => submit(false, true)} className="btn-primary flex-1">
                {busy ? <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <Printer className="size-4" />} Save &amp; Print bill
              </button>
            </>
          ) : (
            <button type="submit" disabled={busy} className="btn-primary flex-1">
              {busy ? <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <Check className="size-4" />} Place order
            </button>
          )}
        </div>
      </div>
    </form>
    <Modal open={newProdOpen} onClose={() => setNewProdOpen(false)} width={720} title="New product">
      {newProdOpen && <ProductForm initial={null} preset={{}} onClose={() => setNewProdOpen(false)} onDone={() => {}} onSaved={handleNewProductSaved} />}
    </Modal>
    <Modal
      open={!!billedOrder}
      onClose={() => { const msg = billedMsg; setBilledOrder(null); onDone(msg); }}
      width={460}
      title={`Bill generated · ${billedOrder?.billNo || `#${billedOrder?.orderNo ?? ""}`}`}
      subtitle={billedOrder ? `${billedOrder.partyName} — ${inr(billedOrder.total)}` : undefined}
    >
      {billedOrder && (
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
            <div className="grid size-11 place-items-center rounded-xl bg-emerald-500 text-white">
              <CheckCircle2 className="size-6" />
            </div>
            <div>
              <div className="font-extrabold text-ink">Bill {billedOrder.billNo || `#${billedOrder.orderNo}`} saved</div>
              <div className="text-xs text-muted">Print the tax invoice PDF or share directly on WhatsApp.</div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              className="btn-primary"
              onClick={() => printInvoice(billedOrder).catch((e) => setErr(e instanceof Error ? e.message : String(e)))}
            >
              <Printer className="size-4" /> Print PDF
            </button>
            <button
              type="button"
              className="btn bg-emerald-600 text-white hover:bg-emerald-700"
              onClick={() => shareInvoicePdf(billedOrder, party, true).catch((e) => setErr(e instanceof Error ? e.message : String(e)))}
            >
              <MessageCircle className="size-4" /> Share WhatsApp
            </button>
          </div>
          <button
            type="button"
            className="btn-ghost w-full"
            onClick={() => { const msg = billedMsg; setBilledOrder(null); onDone(msg); }}
          >
            Done
          </button>
        </div>
      )}
    </Modal>
    </>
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
export const QUICK: { kind?: FormKind; preset?: Record<string, unknown>; to?: string; label: string; icon: typeof Store; tone: string }[] = [
  { kind: "order", preset: { directBill: true }, label: "Direct sale bill", icon: Receipt, tone: "from-emerald-500 to-sky-600" },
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
  const open = (q: (typeof QUICK)[number]) => (q.kind ? openForm(q.kind, null, q.preset ?? {}) : navigate(q.to!));
  const [show, setShow] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setShow(false);
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  return (
    <div
      ref={ref}
      className="relative"
      onKeyDown={(e) => {
        if (e.key === "Escape" && show) {
          e.preventDefault();
          setShow(false);
        } else if (show && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
          e.preventDefault();
          const btns = [...(ref.current?.querySelectorAll<HTMLButtonElement>("[role='menuitem']") ?? [])];
          if (!btns.length) return;
          const idx = btns.indexOf(document.activeElement as HTMLButtonElement);
          const next = idx < 0 ? (e.key === "ArrowDown" ? 0 : btns.length - 1) : (idx + (e.key === "ArrowDown" ? 1 : -1) + btns.length) % btns.length;
          btns[next]?.focus();
        }
      }}
    >
      <button type="button" aria-expanded={show} aria-haspopup="menu" onClick={() => setShow((s) => !s)} className="btn-primary px-3 py-2"><Plus className={clsx("size-4 transition", show && "rotate-45")} /><span className="hidden sm:inline">New</span></button>
      <AnimatePresence>
        {show && (
          <motion.div role="menu" initial={{ opacity: 0, y: -6, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.97 }}
            className="absolute right-0 z-40 mt-2 w-56 rounded-2xl border border-line bg-white p-1.5 shadow-[var(--shadow-lift)]">
            {QUICK.map((q, i) => (
              <motion.button role="menuitem" key={q.label} initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.04 }}
                onClick={() => { setShow(false); open(q); }} className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-sm font-semibold hover:bg-slate-50 focus:bg-slate-100 focus:outline-none">
                <span className={clsx("grid size-8 place-items-center rounded-lg bg-gradient-to-br text-white", q.tone)}><q.icon className="size-4" /></span>{q.label}
              </motion.button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
