import clsx from "clsx";
import { motion } from "framer-motion";
import { Check, CheckCircle2, ClipboardCheck, Layers, MessageCircle, PackageCheck, Pencil, Printer, Receipt, RotateCcw, ShoppingCart, Trash2, Truck, XCircle } from "lucide-react";
import { doc, getDoc } from "firebase/firestore";
import { useCallback, useEffect, useMemo, useState } from "react";

import { api, db } from "../firebase";
import { notifyChanged, useCollection, type Doc } from "../lib/data";
import { fmtDateTime, fmtExpiry, inr, toDate } from "../lib/format";
import { printInvoice, shareInvoicePdf } from "../lib/invoice";
import { FLOW_LABEL, Modal, ORDER_FLOW } from "./ui";

const ICON = { pending: ShoppingCart, billed: Receipt, ready: PackageCheck, dispatched: Truck, delivered: ClipboardCheck } as const;
const NEXT_LABEL: Record<string, string> = { billed: "Generate bill", ready: "Mark product ready", dispatched: "Dispatch", delivered: "Mark delivered" };

const batchExpiryMs = (b: Doc): number => {
  const lbl = fmtExpiry(b.expiryLabel, b.expiry);
  const mt = /^(\d{2})\/(\d{2})$/.exec(lbl);
  if (mt) return new Date(2000 + Number(mt[2]), Number(mt[1]), 0, 23, 59, 59, 999).getTime();
  return toDate(b.expiry)?.getTime() ?? Infinity;
};

/** SM order → Bill → Product ready → Dispatch → Deliver, with timeline, actions and invoice print. */
export function OrderFlow({ order, onChanged, onEdit, onDeleted, onMessage, hideRowActions = false }: { order: Doc; onChanged: () => void; onEdit?: () => void; onDeleted?: () => void; onMessage: (m: string) => void; hideRowActions?: boolean }) {
  const partiesQ = useCollection("parties");
  const [busy, setBusy] = useState(false);
  const [dispatch, setDispatch] = useState(false);
  const [billing, setBilling] = useState(false);
  const [billedResult, setBilledResult] = useState<{ billNo: string; freshOrder?: Doc } | null>(null);
  const cancelled = order.status === "cancelled";
  const idx = ORDER_FLOW.indexOf(order.status);
  const next = !cancelled && idx >= 0 && idx < ORDER_FLOW.length - 1 ? ORDER_FLOW[idx + 1] : null;
  const timeline = (order.timeline ?? []) as Doc[];
  const when = (st: string) => [...timeline].reverse().find((t) => t.status === st);
  const partyDoc = useMemo(() => (partiesQ.data ?? []).find((p) => p.id === order.partyId), [partiesQ.data, order.partyId]);

  const shareWhatsApp = (billNoOverride?: string) => {
    const targetOrder = billNoOverride ? { ...order, billNo: billNoOverride } : order;
    shareInvoicePdf(targetOrder, partyDoc, true)
      .then((mode) =>
        onMessage(
          mode === "shared"
            ? "Invoice PDF shared ✓"
            : "Invoice PDF downloaded & WhatsApp opened — attach PDF in chat ✓",
        ),
      )
      .catch((e) => onMessage(e instanceof Error ? e.message : String(e)));
  };

  const removeOrder = async () => {
    if (!confirm(`Delete ${order.isReturn ? "return" : "bill / order"} ${order.billNo || "#" + order.orderNo}? Stock and party balance will be reversed.`)) return;
    setBusy(true);
    try {
      await api("deleteOrder", { orderId: order.id });
      notifyChanged("orders", "parties", "products", "batches");
      onMessage("Bill deleted & stock restored ✓");
      if (onDeleted) onDeleted();
      else onChanged();
    } catch (e: unknown) {
      onMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const move = async (status: string, extra: Record<string, unknown> = {}) => {
    setBusy(true);
    try {
      const res = await api<{ billNo?: string }>("setOrderStatus", { orderId: order.id, status, ...extra });
      notifyChanged("orders", "parties", "products", "batches");
      onMessage(`${FLOW_LABEL[status]} ✓`);
      setBilling(false);
      setDispatch(false);
      if (status === "billed") {
        const snap = await getDoc(doc(db, "orders", order.id)).catch(() => null);
        const freshOrder = snap?.exists() ? ({ id: snap.id, ...snap.data() } as Doc) : undefined;
        setBilledResult({ billNo: res?.billNo || freshOrder?.billNo || order.billNo || `#${order.orderNo}`, freshOrder });
      } else {
        onChanged();
      }
    } catch (e: any) {
      onMessage(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className={clsx("rounded-2xl border p-4", cancelled ? "border-rose-200 bg-rose-50/60" : "border-line bg-white")}>
        <div className="grid grid-cols-5 gap-1">
          {ORDER_FLOW.map((st, i) => {
            const Icon = ICON[st];
            const done = !cancelled && i <= idx;
            const t = when(st);
            return (
              <div key={st} className="relative flex flex-col items-center text-center">
                {i > 0 && (
                  <div className="absolute top-5 right-1/2 h-1 w-full -translate-y-1/2 rounded-full bg-slate-100">
                    <motion.div className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-sky-500" initial={{ width: 0 }} animate={{ width: done ? "100%" : 0 }} transition={{ delay: i * 0.12, duration: 0.4 }} />
                  </div>
                )}
                <motion.div initial={{ scale: 0.6 }} animate={{ scale: 1 }} transition={{ delay: i * 0.1, type: "spring" }}
                  className={clsx("relative z-10 grid size-10 place-items-center rounded-full ring-4 ring-white", done ? "bg-gradient-to-br from-emerald-500 to-sky-500 text-white shadow-lg" : "bg-slate-100 text-slate-400", i === idx && !cancelled && "animate-pulse")}>
                  {done && i < idx ? <Check className="size-5" /> : <Icon className="size-5" />}
                </motion.div>
                <div className={clsx("mt-2 text-[11px] leading-tight font-bold", done ? "text-ink" : "text-muted")}>{FLOW_LABEL[st]}</div>
                <div className="text-[10px] text-muted">{t ? fmtDateTime(t.at) : st === "billed" && order.source && done ? "Imported" : ""}</div>
              </div>
            );
          })}
        </div>
        {cancelled && <div className="mt-3 text-center text-sm font-bold text-rose-600">Cancelled {when("cancelled") ? `· ${fmtDateTime(when("cancelled")!.at)} by ${when("cancelled")!.by}` : ""}</div>}
        {(order.transport || order.lrNo) && <div className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800"><Truck className="mr-1 inline size-3.5" /> {order.transport} {order.lrNo && `· LR ${order.lrNo}`}</div>}
      </div>

      {(next || (!hideRowActions && ((idx >= 1 && !cancelled) || (!order.isReturn && onEdit))) || (!cancelled && !order.isReturn && order.status !== "delivered") || !hideRowActions) && (
        <div className="flex flex-wrap gap-2">
          {next && (
            <button
              className="btn-primary flex-1"
              disabled={busy}
              onClick={() => (next === "dispatched" ? setDispatch(true) : next === "billed" ? setBilling(true) : move(next))}
            >
              {busy ? <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <CheckCircle2 className="size-4" />} {NEXT_LABEL[next]}
            </button>
          )}
          {!hideRowActions && idx >= 1 && !cancelled && (
            <>
              <button className="btn-ghost" onClick={() => printInvoice(order).catch((e) => onMessage(e.message))}><Printer className="size-4" /> Print PDF</button>
              <button className="btn-ghost text-emerald-700 hover:bg-emerald-50" onClick={() => shareWhatsApp()}><MessageCircle className="size-4" /> Share PDF on WhatsApp</button>
            </>
          )}
          {!hideRowActions && !order.isReturn && onEdit && <button className="btn-ghost" onClick={onEdit}><Pencil className="size-4" /> {order.status === "pending" ? "Update" : "Edit bill"}</button>}
          {!cancelled && !order.isReturn && order.status !== "delivered" && (
            <button className="btn-danger" disabled={busy} onClick={() => confirm("Cancel this order? Stock and outstanding will be reversed.") && move("cancelled")}><XCircle className="size-4" /> Cancel</button>
          )}
          {!hideRowActions && (
            <button className="btn-danger" disabled={busy} onClick={removeOrder} title="Delete invoice and restore stock"><Trash2 className="size-4" /> Delete</button>
          )}
        </div>
      )}

      {!!timeline.length && (
        <div className="rounded-xl bg-slate-50 p-3">
          <div className="mb-2 text-[11px] font-extrabold tracking-[0.14em] text-muted uppercase">Timeline</div>
          {timeline.map((t, i) => (
            <div key={i} className="flex gap-3 py-1 text-sm">
              <span className="w-36 shrink-0 text-xs text-muted">{fmtDateTime(t.at)}</span>
              <span><b>{FLOW_LABEL[t.status] ?? t.status}</b> <span className="text-muted">· {t.by}</span>{t.note && <span className="block text-xs text-muted">{t.note}</span>}</span>
            </div>
          ))}
        </div>
      )}

      {billing && (
        <BillBatchModal
          order={order}
          busy={busy}
          onClose={() => setBilling(false)}
          onConfirm={(allocations) => move("billed", { allocations })}
        />
      )}

      <Modal open={!!billedResult} onClose={() => { setBilledResult(null); onChanged(); }} width={460} title={`Bill generated · ${billedResult?.billNo ?? ""}`} subtitle={`${order.partyName} — ${inr(order.total)}`}>
        {billedResult && (
          <div className="space-y-4">
            <div className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
              <div className="grid size-11 place-items-center rounded-xl bg-emerald-500 text-white">
                <CheckCircle2 className="size-6" />
              </div>
              <div>
                <div className="font-extrabold text-ink">Bill {billedResult.billNo} ready</div>
                <div className="text-xs text-muted">Generate the invoice PDF or share bill details directly on WhatsApp.</div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                className="btn-primary"
                onClick={() => printInvoice(billedResult.freshOrder ?? { ...order, status: "billed", billNo: billedResult.billNo }).catch((e) => onMessage(e.message))}
              >
                <Printer className="size-4" /> Generate PDF
              </button>
              <button
                type="button"
                className="btn bg-emerald-600 text-white hover:bg-emerald-700"
                onClick={() => {
                  const target = billedResult.freshOrder ?? { ...order, status: "billed", billNo: billedResult.billNo };
                  shareInvoicePdf(target, partyDoc, true)
                    .then((mode) => onMessage(mode === "shared" ? "Invoice PDF shared ✓" : "Invoice PDF downloaded & WhatsApp opened — attach PDF in chat ✓"))
                    .catch((e) => onMessage(e instanceof Error ? e.message : String(e)));
                }}
              >
                <MessageCircle className="size-4" /> Share WhatsApp
              </button>
            </div>
            <button type="button" className="btn-ghost w-full" onClick={() => { setBilledResult(null); onChanged(); }}>
              Done
            </button>
          </div>
        )}
      </Modal>

      <Modal open={dispatch} onClose={() => setDispatch(false)} title="Dispatch order">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); move("dispatched", { transport: String(f.get("transport") ?? ""), lrNo: String(f.get("lrNo") ?? ""), note: String(f.get("note") ?? "") }); }}>
          <label className="block"><span className="label">Transport / courier / delivery person</span><input name="transport" className="input" autoFocus /></label>
          <label className="block"><span className="label">LR / docket no.</span><input name="lrNo" className="input" /></label>
          <label className="block"><span className="label">Note</span><input name="note" className="input" /></label>
          <button className="btn-primary w-full" disabled={busy}><Truck className="size-4" /> Dispatch</button>
        </form>
      </Modal>
    </div>
  );
}

export type PickAlloc = Array<Array<{ batchId: string; qty: number }>>;

export function BillBatchModal({ order, busy, onClose, onConfirm }: {
  order: Doc;
  busy: boolean;
  onClose: () => void;
  onConfirm: (allocations: PickAlloc) => void;
}) {
  const batchesQ = useCollection("batches");
  const items = useMemo(() => (order.items ?? []) as Doc[], [order.items]);
  const [picks, setPicks] = useState<Array<Record<string, number>>>([]);
  const [seeded, setSeeded] = useState(false);

  const batchesByProd = useMemo(() => {
    const map = new Map<string, Doc[]>();
    const now = Date.now();
    // Show ALL batches for the product (available non-expired sorted nearest-expiry first, then 0-stock / expired).
    const sorted = [...(batchesQ.data ?? [])].sort((a, b) => {
      const aOk = Number(a.stock) > 0 && batchExpiryMs(a) >= now ? 0 : 1;
      const bOk = Number(b.stock) > 0 && batchExpiryMs(b) >= now ? 0 : 1;
      if (aOk !== bOk) return aOk - bOk;
      return batchExpiryMs(a) - batchExpiryMs(b) || String(a.batchNo ?? "").localeCompare(String(b.batchNo ?? ""));
    });
    for (const b of sorted) {
      const pid = String(b.productId ?? "");
      if (!pid) continue;
      const arr = map.get(pid) ?? [];
      arr.push(b);
      map.set(pid, arr);
    }
    return map;
  }, [batchesQ.data]);

  const computeFefo = useCallback(() => {
    const now = Date.now();
    const taken = new Map<string, number>();
    return items.map((it) => {
      let rem = (Number(it.qty) || 0) + (Number(it.free) || 0);
      const map: Record<string, number> = {};
      const prodBatches = batchesByProd.get(String(it.productId)) ?? [];
      const batchMap = new Map(prodBatches.map((b) => [b.id, b]));

      // 1) Honor explicit batch allocations (`it.alloc`) if already picked on the order.
      if (Array.isArray(it.alloc) && it.alloc.length > 0) {
        for (const a of it.alloc as Doc[]) {
          if (rem <= 0) break;
          const bid = String(a.batchId ?? "");
          const qWant = Math.min(rem, Math.max(0, Math.floor(Number(a.qty) || 0)));
          if (!bid || qWant <= 0 || !batchMap.has(bid)) continue;
          map[bid] = (map[bid] ?? 0) + qWant;
          taken.set(bid, (taken.get(bid) ?? 0) + qWant);
          rem -= qWant;
        }
      } else if (it.batchId && batchMap.has(String(it.batchId))) {
        // 2) Honor pre-selected single batch (`it.batchId`) first before falling back to FIFO.
        const bid = String(it.batchId);
        const b = batchMap.get(bid)!;
        if (batchExpiryMs(b) >= now) {
          const avail = (Number(b.stock) || 0) - (taken.get(bid) ?? 0);
          const q = avail > 0 ? Math.min(avail, rem) : 0;
          if (q > 0) {
            map[bid] = q;
            taken.set(bid, (taken.get(bid) ?? 0) + q);
            rem -= q;
          } else if (prodBatches.length === 1 || avail <= 0) {
            // If user explicitly chose this batch even with 0 stock, keep it pre-selected unless other stock exists.
            const hasPositiveAlt = prodBatches.some((x) => x.id !== bid && batchExpiryMs(x) >= now && (Number(x.stock) || 0) - (taken.get(x.id) ?? 0) > 0);
            if (!hasPositiveAlt) {
              map[bid] = rem;
              taken.set(bid, (taken.get(bid) ?? 0) + rem);
              rem = 0;
            }
          }
        }
      }

      // 3) Spill any remaining qty to nearest-expiry FIFO batches.
      for (const b of prodBatches) {
        if (rem <= 0) break;
        if (batchExpiryMs(b) < now) continue;
        const avail = (Number(b.stock) || 0) - (taken.get(b.id) ?? 0);
        if (avail <= 0) continue;
        const q = Math.min(avail, rem);
        if (q > 0) {
          map[b.id] = (map[b.id] ?? 0) + q;
          taken.set(b.id, (taken.get(b.id) ?? 0) + q);
          rem -= q;
        }
      }
      return map;
    });
  }, [items, batchesByProd]);

  useEffect(() => {
    if (!seeded && batchesQ.data !== null) {
      setPicks(computeFefo());
      setSeeded(true);
    }
  }, [seeded, batchesQ.data, computeFefo]);

  const setBatchQty = (lineIdx: number, batchId: string, val: number) => {
    setPicks((prev) =>
      prev.map((m, idx) => (idx === lineIdx ? { ...m, [batchId]: Math.max(0, Math.floor(val) || 0) } : m)),
    );
  };

  // Total taken per batch across all lines to catch cross-line overuse of the same batch.
  const totalUsedByBatch = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of picks) {
      for (const [bid, q] of Object.entries(m)) map.set(bid, (map.get(bid) ?? 0) + q);
    }
    return map;
  }, [picks]);

  const batchLookup = useMemo(() => new Map((batchesQ.data ?? []).map((b) => [b.id, b])), [batchesQ.data]);

  let hasInvalid = false;
  let totalShort = 0;
  let hasNegativeStock = false;
  for (let i = 0; i < items.length; i++) {
    const need = (Number(items[i].qty) || 0) + (Number(items[i].free) || 0);
    const lineAlloc = Object.values(picks[i] ?? {}).reduce((s, q) => s + q, 0);
    if (lineAlloc > need) hasInvalid = true;
    if (lineAlloc < need) totalShort += need - lineAlloc;
  }
  for (const [bid, used] of totalUsedByBatch.entries()) {
    const st = Number(batchLookup.get(bid)?.stock) || 0;
    if (used > st) hasNegativeStock = true;
  }

  return (
    <Modal open onClose={onClose} width={760} title={`Generate bill · #${order.orderNo}`} subtitle={`${order.partyName} — pick quantity batch-wise (near expiry selected by default)`}>
      <div className="space-y-4">
        {batchesQ.data === null ? (
          <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="shimmer h-20 rounded-xl" />)}</div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs text-muted">
              <span className="flex items-center gap-1.5 font-medium"><Layers className="size-3.5 text-brand-700" /> Auto-picks nearest expiry batch first and spills remaining qty to next batches.</span>
              <button type="button" onClick={() => setPicks(computeFefo())} className="btn-ghost py-1 text-xs">
                <RotateCcw className="size-3.5" /> Reset near expiry
              </button>
            </div>

            <div className="space-y-3">
              {items.map((it, i) => {
                const need = (Number(it.qty) || 0) + (Number(it.free) || 0);
                const list = batchesByProd.get(String(it.productId)) ?? [];
                const linePicks = picks[i] ?? {};
                const picked = Object.values(linePicks).reduce((s, q) => s + q, 0);
                const over = picked > need;
                const short = Math.max(0, need - picked);
                return (
                  <div key={`${it.productId}-${i}`} className="rounded-xl border border-line bg-white p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-bold">{it.productName}</div>
                        <div className="text-xs text-muted">
                          Bill Qty: <b>{it.qty}</b>{Number(it.free) > 0 ? <> · Free: <b>{it.free}</b> · Stock to pick: <b>{need}</b> pcs</> : null}{it.packing ? ` · ${it.packing}` : ""}
                        </div>
                      </div>
                      <span className={clsx(
                        "rounded-full px-2.5 py-1 text-xs font-bold",
                        over ? "bg-rose-100 text-rose-700" : short > 0 ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-700",
                      )}>
                        {over ? `Over by ${picked - need}` : short > 0 ? `Stock ${picked}/${need} · Short ${short}` : `Stock ${picked}/${need} pcs`}
                      </span>
                    </div>

                    {list.length === 0 ? (
                      <div className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
                        No non-expired batches found — this line will still bill (product stock goes negative).
                      </div>
                    ) : (
                      <div className="mt-2.5 space-y-1.5">
                        {list.map((b, bi) => {
                          const q = linePicks[b.id] ?? 0;
                          const stock = Number(b.stock) || 0;
                          const usedElsewhere = (totalUsedByBatch.get(b.id) ?? 0) - q;
                          const maxBatchAvail = stock - usedElsewhere;
                          const remNeed = Math.max(0, need - (picked - q));
                          const fillQty = remNeed;
                          const goesNegative = q > 0 && q > maxBatchAvail;
                          const afterStock = maxBatchAvail - q;
                          return (
                            <div key={b.id} className={clsx("flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors focus-within:border-emerald-600 focus-within:bg-emerald-100/90", q > 0 ? (goesNegative ? "border-amber-300 bg-amber-50/40" : "border-brand-300 bg-brand-50/30") : "border-line bg-slate-50/50")}>
                              <div className="min-w-0 flex-1">
                                <div className="font-bold text-ink">
                                  {b.batchNo}
                                  {bi === 0 && <span className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-extrabold text-emerald-700">Nearest expiry</span>}
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 text-muted">
                                  <span>Exp {fmtExpiry(b.expiryLabel, b.expiry)}</span>
                                  <span>·</span>
                                  <span className={clsx("font-bold", maxBatchAvail > 0 ? "text-emerald-700" : "text-rose-700")}>
                                    {maxBatchAvail > 0 ? `Stock ${maxBatchAvail}` : maxBatchAvail < 0 ? `Stock ${maxBatchAvail} (Negative)` : "Out of stock (0)"}
                                  </span>
                                  {goesNegative && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">After bill: {afterStock}</span>}
                                  {order.rateType === "retail"
                                    ? (Number(b.ptr) > 0 ? <span>· PTR {inr(b.ptr)}</span> : null)
                                    : order.rateType === "pts"
                                      ? (Number(b.pts) > 0 ? <span>· PTS {inr(b.pts)}</span> : null)
                                      : (Number(b.netRate) > 0 ? <span>· Net {inr(b.netRate)}</span> : null)}
                                  {b.mrp ? <span>· MRP {inr(b.mrp)}</span> : null}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5">
                                {fillQty > 0 && q !== fillQty && (
                                  <button type="button" onClick={() => setBatchQty(i, b.id, fillQty)} className="rounded-md border border-brand-200 bg-white px-2 py-1 text-[11px] font-bold text-brand-700 hover:bg-brand-50">
                                    Fill {fillQty}
                                  </button>
                                )}
                                {q > 0 && (
                                  <button type="button" onClick={() => setBatchQty(i, b.id, 0)} className="rounded-md border border-line bg-white px-2 py-1 text-[11px] font-semibold text-muted hover:bg-slate-50">
                                    0
                                  </button>
                                )}
                                <input
                                  type="number"
                                  min={0}
                                  placeholder="0"
                                  value={q || ""}
                                  onChange={(e) => setBatchQty(i, b.id, Number(e.target.value) || 0)}
                                  className={clsx("w-20 rounded-lg border px-2 py-1 text-right text-sm font-bold tabular-nums", goesNegative ? "border-amber-400 bg-amber-50 text-amber-800" : "border-line bg-white")}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {hasNegativeStock && !hasInvalid && (
              <div className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
                Out-of-stock batch selected — billing will proceed and batch stock will go negative.
              </div>
            )}
            {totalShort > 0 && !hasInvalid && (
              <div className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
                Total unallocated / short quantity across order: <b>{totalShort}</b> pcs (will auto-deduct from non-expired batch or mark short).
              </div>
            )}
            {hasInvalid && (
              <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                Allocated quantity exceeds the ordered quantity on one or more lines.
              </div>
            )}

            <div className="flex gap-3 border-t border-line pt-4">
              <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
              <button
                type="button"
                className="btn-primary flex-1"
                disabled={busy || hasInvalid}
                onClick={() => onConfirm(items.map((_, i) => Object.entries(picks[i] ?? {}).filter(([, q]) => q > 0).map(([batchId, qty]) => ({ batchId, qty }))))}
              >
                {busy ? <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <CheckCircle2 className="size-4" />} Confirm &amp; generate bill
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
