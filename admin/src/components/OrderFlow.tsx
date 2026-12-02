import clsx from "clsx";
import { motion } from "framer-motion";
import { Check, CheckCircle2, ClipboardCheck, PackageCheck, Pencil, Printer, Receipt, ShoppingCart, Truck, XCircle } from "lucide-react";
import { useState } from "react";

import { api } from "../firebase";
import type { Doc } from "../lib/data";
import { notifyChanged } from "../lib/data";
import { fmtDateTime } from "../lib/format";
import { printInvoice } from "../lib/invoice";
import { FLOW_LABEL, Modal, ORDER_FLOW } from "./ui";

const ICON = { pending: ShoppingCart, billed: Receipt, ready: PackageCheck, dispatched: Truck, delivered: ClipboardCheck } as const;
const NEXT_LABEL: Record<string, string> = { billed: "Generate bill", ready: "Mark product ready", dispatched: "Dispatch", delivered: "Mark delivered" };

/** SM order → Bill → Product ready → Dispatch → Deliver, with timeline, actions and invoice print. */
export function OrderFlow({ order, onChanged, onEdit, onMessage }: { order: Doc; onChanged: () => void; onEdit?: () => void; onMessage: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [dispatch, setDispatch] = useState(false);
  const cancelled = order.status === "cancelled";
  const idx = ORDER_FLOW.indexOf(order.status);
  const next = !cancelled && idx >= 0 && idx < ORDER_FLOW.length - 1 ? ORDER_FLOW[idx + 1] : null;
  const timeline = (order.timeline ?? []) as Doc[];
  const when = (st: string) => [...timeline].reverse().find((t) => t.status === st);

  const move = async (status: string, extra: Record<string, string> = {}) => {
    setBusy(true);
    try {
      await api("setOrderStatus", { orderId: order.id, status, ...extra });
      notifyChanged("orders", "parties", "products", "batches");
      onMessage(`${FLOW_LABEL[status]} ✓`);
      onChanged();
    } catch (e: any) {
      onMessage(e.message);
    } finally {
      setBusy(false);
      setDispatch(false);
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

      <div className="flex flex-wrap gap-2">
        {next && (
          <button className="btn-primary flex-1" disabled={busy} onClick={() => (next === "dispatched" ? setDispatch(true) : move(next))}>
            {busy ? <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <CheckCircle2 className="size-4" />} {NEXT_LABEL[next]}
          </button>
        )}
        {idx >= 1 && !cancelled && <button className="btn-ghost" onClick={() => printInvoice(order).catch((e) => onMessage(e.message))}><Printer className="size-4" /> Print invoice</button>}
        {order.status === "pending" && onEdit && <button className="btn-ghost" onClick={onEdit}><Pencil className="size-4" /> Update</button>}
        {!cancelled && !order.isReturn && order.status !== "delivered" && (
          <button className="btn-danger" disabled={busy} onClick={() => confirm("Cancel this order? Stock and outstanding will be reversed.") && move("cancelled")}><XCircle className="size-4" /> Cancel</button>
        )}
      </div>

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
