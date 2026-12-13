import clsx from "clsx";
import { Calculator, GripVertical, Percent, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { inr } from "../lib/format";

const r2 = (n: number) => Math.round(n * 100) / 100;

export function SchemeCalculator() {
  const [mrpStr, setMrpStr] = useState("100");
  const [ptrManual, setPtrManual] = useState("");
  const [agencyOn, setAgencyOn] = useState<"no" | "yes">("yes");
  const [schemeBuyStr, setSchemeBuyStr] = useState("10");
  const [schemeFreeStr, setSchemeFreeStr] = useState("1");
  const [schemeDiscStr, setSchemeDiscStr] = useState("20");
  const [drCutStr, setDrCutStr] = useState("30");

  const mrp = Number(mrpStr) || 0;
  const autoPtr = r2(mrp * (1 - 23.81 / 100));
  const ptr = ptrManual !== "" ? (Number(ptrManual) || 0) : autoPtr;
  const pts = r2(ptr * 0.9);
  const agencyMarginAmt = agencyOn === "yes" ? r2(ptr * 0.1) : 0;

  const buy = Math.max(1, Number(schemeBuyStr) || 0);
  const free = Math.max(0, Number(schemeFreeStr) || 0);
  const schemeDisc = Math.min(100, Math.max(0, Number(schemeDiscStr) || 0));
  const drCutPct = Math.min(100, Math.max(0, Number(drCutStr) || 0));

  const aVal = r2(mrp * (1 - schemeDisc / 100));
  const bVal = r2(aVal * buy);
  const totalQty = buy + free;
  const schemeRate = totalQty > 0 ? r2(bVal / totalQty) : 0;
  const drCutAmt = r2((ptr * drCutPct) / 100);
  const finalRate = r2(schemeRate - drCutAmt - agencyMarginAmt);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <label className="block">
          <span className="mb-0.5 block text-[11px] font-semibold text-muted">MRP (₹)</span>
          <input
            type="number"
            step="0.01"
            min={0}
            value={mrpStr}
            onChange={(e) => setMrpStr(e.target.value)}
            className="input py-1.5 text-sm font-bold tabular-nums"
          />
        </label>
        <label className="block">
          <span className="mb-0.5 block text-[11px] font-semibold text-muted">PTR (−23.81%)</span>
          <input
            type="number"
            step="0.01"
            min={0}
            placeholder={String(autoPtr)}
            value={ptrManual}
            onChange={(e) => setPtrManual(e.target.value)}
            className="input py-1.5 text-sm font-bold tabular-nums"
          />
        </label>
        <div className="rounded-xl border border-line bg-slate-50 px-2.5 py-1.5">
          <div className="text-[10px] font-semibold text-muted">PTS (−10%)</div>
          <div className="text-sm font-extrabold text-ink tabular-nums">{mrp > 0 ? inr(pts) : "—"}</div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-xl border border-line bg-slate-50/70 p-2">
          <div className="mb-1 text-[11px] font-bold text-ink">Agency Margin (10% fix)</div>
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-200/70 p-0.5">
            {([["yes", "Yes (−10% PTR)"], ["no", "No (0)"]] as const).map(([k, l]) => (
              <button
                key={k}
                type="button"
                onClick={() => setAgencyOn(k)}
                className={clsx("rounded-md py-1 text-[11px] font-bold transition", agencyOn === k ? "bg-white text-brand-700 shadow-sm" : "text-muted")}
              >
                {l}
              </button>
            ))}
          </div>
          <div className="mt-1 text-[11px] font-semibold text-muted">Deducted: <b className="text-ink">{inr(agencyMarginAmt)}</b></div>
        </div>

        <div className="min-w-0 rounded-xl border border-line bg-slate-50/70 p-2">
          <div className="mb-1 flex items-center justify-between gap-1">
            <span className="truncate text-[11px] font-bold text-ink">DR. CUT % (on PTR)</span>
            <span className="shrink-0 text-[11px] font-extrabold text-rose-600">−{inr(drCutAmt)}</span>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {["10", "20", "30"].map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setDrCutStr(p)}
                className={clsx("rounded-md py-1 text-center text-[11px] font-bold transition", drCutStr === p ? "bg-rose-600 text-white" : "border border-line bg-white text-slate-700")}
              >
                {p}%
              </button>
            ))}
            <input
              type="number"
              step="0.01"
              min={0}
              max={100}
              value={drCutStr}
              onChange={(e) => setDrCutStr(e.target.value)}
              className="min-w-0 w-full rounded-md border border-line bg-white px-1 py-1 text-center text-[11px] font-bold tabular-nums outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100"
              title="Custom DR Cut %"
            />
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-violet-200 bg-violet-50/60 p-2.5">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
          <span className="text-[11px] font-extrabold text-violet-900">Scheme (Buy + Free &amp; MRP Disc %)</span>
          <div className="flex items-center gap-1">
            {[[10, 1], [10, 2], [10, 3]].map(([b, f]) => {
              const active = schemeBuyStr === String(b) && schemeFreeStr === String(f);
              return (
                <button
                  key={`${b}+${f}`}
                  type="button"
                  onClick={() => { setSchemeBuyStr(String(b)); setSchemeFreeStr(String(f)); }}
                  className={clsx("rounded-md px-2 py-0.5 text-[11px] font-bold", active ? "bg-violet-600 text-white" : "border border-violet-200 bg-white text-violet-800")}
                >
                  {b}+{f}
                </button>
              );
            })}
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <label className="block">
            <span className="text-[10px] font-semibold text-muted">MRP Disc %</span>
            <input type="number" step="0.01" min={0} max={100} value={schemeDiscStr} onChange={(e) => setSchemeDiscStr(e.target.value)} className="input py-1 text-xs font-bold tabular-nums" />
          </label>
          <label className="block">
            <span className="text-[10px] font-semibold text-muted">Buy Qty</span>
            <input type="number" min={1} value={schemeBuyStr} onChange={(e) => setSchemeBuyStr(e.target.value)} className="input py-1 text-xs font-bold tabular-nums" />
          </label>
          <label className="block">
            <span className="text-[10px] font-semibold text-muted">Free Qty</span>
            <input type="number" min={0} value={schemeFreeStr} onChange={(e) => setSchemeFreeStr(e.target.value)} className="input py-1 text-xs font-bold tabular-nums" />
          </label>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-violet-900">
          <span>A = MRP − {schemeDisc}% = <b>{inr(aVal)}</b></span>
          <span>B = A × {buy} = <b>{inr(bVal)}</b></span>
          <span>Scheme = B / {totalQty} = <b className="text-violet-700">{inr(schemeRate)}</b></span>
        </div>
      </div>

      <div className="flex items-center justify-between rounded-xl bg-gradient-to-br from-emerald-500 to-sky-600 px-3.5 py-2.5 text-white">
        <div>
          <div className="text-[10px] font-bold tracking-wide text-white/80 uppercase">Final Rate</div>
          <div className="text-[11px] text-white/90">
            {inr(schemeRate)} − {inr(drCutAmt)} (Cut){agencyOn === "yes" ? ` − ${inr(agencyMarginAmt)} (Agency)` : ""}
          </div>
        </div>
        <div className="text-xl font-extrabold tabular-nums">{mrp > 0 ? inr(finalRate) : "—"}</div>
      </div>
    </div>
  );
}

export function FloatingGstCalculator() {
  const [withGstStr, setWithGstStr] = useState("");
  const [gstPct, setGstPct] = useState<number>(5);
  const withGst = Number(withGstStr) || 0;
  const withoutGst = withGst > 0 ? r2(withGst / (1 + gstPct / 100)) : 0;
  const gstAmt = withGst > 0 ? r2(withGst - withoutGst) : 0;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-sky-900">Select GST Slab</span>
        <div className="flex items-center gap-1">
          {[5, 18, 12, 28].map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setGstPct(g)}
              className={clsx(
                "rounded-lg px-2.5 py-1 text-xs font-bold transition",
                gstPct === g ? "bg-sky-600 text-white shadow-sm" : "border border-sky-200 bg-white text-sky-700 hover:bg-sky-50",
              )}
            >
              {g}%
            </button>
          ))}
        </div>
      </div>
      <label className="block">
        <span className="mb-1 block text-[11px] font-semibold text-muted">Rate WITH {gstPct}% GST (₹)</span>
        <input
          type="number"
          step="0.01"
          min={0}
          value={withGstStr}
          onChange={(e) => setWithGstStr(e.target.value)}
          placeholder="e.g. 105 or 118"
          className="input text-base font-bold tabular-nums"
          autoFocus
        />
      </label>
      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
          <div className="text-[11px] font-semibold text-muted">Without GST Rate</div>
          <div className="text-lg font-extrabold text-emerald-700 tabular-nums">{withGst > 0 ? inr(withoutGst) : "—"}</div>
        </div>
        <div className="rounded-xl border border-line bg-slate-50 p-3">
          <div className="text-[11px] font-semibold text-muted">GST ({gstPct}%) Included</div>
          <div className="text-base font-bold text-slate-700 tabular-nums">{withGst > 0 ? inr(gstAmt) : "—"}</div>
        </div>
      </div>
    </div>
  );
}

const CALC_POS_KEY = "medisoft_calc_pos_v1";
const BTN_W = 144;
const BTN_H = 40;

function clampPos(x: number, y: number) {
  const maxX = Math.max(8, (typeof window !== "undefined" ? window.innerWidth : 1280) - BTN_W - 8);
  const maxY = Math.max(8, (typeof window !== "undefined" ? window.innerHeight : 800) - BTN_H - 8);
  return { x: Math.min(Math.max(8, x), maxX), y: Math.min(Math.max(8, y), maxY) };
}

function defaultCalcPos() {
  if (typeof window === "undefined") return { x: 560, y: 740 };
  return clampPos(Math.round(window.innerWidth / 2 - BTN_W / 2), window.innerHeight - BTN_H - 10);
}

function loadCalcPos() {
  try {
    const raw = localStorage.getItem(CALC_POS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as { x?: unknown; y?: unknown };
      if (typeof p.x === "number" && Number.isFinite(p.x) && typeof p.y === "number" && Number.isFinite(p.y)) {
        return clampPos(p.x, p.y);
      }
    }
  } catch { /* ignore */ }
  return defaultCalcPos();
}

/** Floating calculator dock outside all inner forms and page layouts (GST + Scheme). */
export function FloatingCalculators() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"gst" | "scheme">("gst");
  const [pos, setPos] = useState(loadCalcPos);
  const [dragging, setDragging] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ sx: number; sy: number; ix: number; iy: number; moved: boolean } | null>(null);

  useEffect(() => {
    const onResize = () => setPos((p) => clampPos(p.x, p.y));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const onBtnPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { sx: e.clientX, sy: e.clientY, ix: pos.x, iy: pos.y, moved: false };
    setDragging(true);
  };

  const onBtnPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) > 5) d.moved = true;
    if (d.moved) setPos(clampPos(d.ix + dx, d.iy + dy));
  };

  const onBtnPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!d) return;
    if (d.moved) {
      const finalPos = clampPos(d.ix + (e.clientX - d.sx), d.iy + (e.clientY - d.sy));
      setPos(finalPos);
      try { localStorage.setItem(CALC_POS_KEY, JSON.stringify(finalPos)); } catch { /* ignore */ }
    } else {
      setOpen((v) => !v);
    }
  };

  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const popW = Math.min(420, vw - 24);
  const popLeft = Math.min(Math.max(12, pos.x + BTN_W / 2 - popW / 2), vw - popW - 12);
  const openAbove = pos.y > vh / 2;

  return (
    <div ref={wrapRef} className="z-[80]">
      {open && (
        <div
          style={{
            left: popLeft,
            width: popW,
            ...(openAbove ? { bottom: Math.max(12, vh - pos.y + 8) } : { top: Math.min(vh - 80, pos.y + BTN_H + 8) }),
          }}
          className="fixed z-[80] max-h-[calc(100vh-80px)] overflow-y-auto rounded-2xl border border-line bg-white/95 p-4 shadow-2xl backdrop-blur-xl"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setTab("gst")}
                className={clsx("flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition", tab === "gst" ? "bg-white text-sky-700 shadow" : "text-muted")}
              >
                <Calculator className="size-3.5" /> GST Calc (5% / 18%)
              </button>
              <button
                type="button"
                onClick={() => setTab("scheme")}
                className={clsx("flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition", tab === "scheme" ? "bg-white text-violet-700 shadow" : "text-muted")}
              >
                <Percent className="size-3.5" /> Scheme Calc
              </button>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-lg p-1.5 text-muted hover:bg-slate-100"
              title="Close"
            >
              <X className="size-4" />
            </button>
          </div>
          {tab === "gst" ? <FloatingGstCalculator /> : <SchemeCalculator />}
        </div>
      )}

      <button
        type="button"
        onPointerDown={onBtnPointerDown}
        onPointerMove={onBtnPointerMove}
        onPointerUp={onBtnPointerUp}
        onPointerCancel={onBtnPointerUp}
        style={{ left: pos.x, top: pos.y }}
        title="Click to open · Drag to move"
        className={clsx(
          "fixed z-[80] flex touch-none select-none items-center gap-1.5 rounded-full border border-line px-3.5 py-2 text-xs font-extrabold shadow-lg backdrop-blur transition-colors",
          dragging ? "cursor-grabbing scale-105" : "cursor-grab",
          open ? "border-brand-600 bg-brand-600 text-white" : "bg-white/95 text-ink hover:bg-slate-50",
        )}
      >
        <GripVertical className={clsx("size-3.5", open ? "text-white/75" : "text-slate-400")} />
        <Calculator className={clsx("size-4", open ? "text-white" : "text-sky-600")} />
        <span>Calculator</span>
      </button>
    </div>
  );
}
