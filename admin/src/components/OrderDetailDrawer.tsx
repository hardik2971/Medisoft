import clsx from "clsx";
import { Printer, Trash2 } from "lucide-react";

import { api } from "../firebase";
import { notifyChanged, type Doc } from "../lib/data";
import { fmtDateTime, fmtExpiry, inr, inrShort, num } from "../lib/format";
import { expandOrderDisplayItems, printInvoice } from "../lib/invoice";
import { RATE_LABEL } from "./Forms";
import { OrderFlow } from "./OrderFlow";
import { Badge, Drawer, FLOW_LABEL, KV, statusColor } from "./ui";

export function OrderDetailDrawer({
  order: open,
  partySalesman,
  onClose,
  onMessage,
  onChanged,
  onEdit,
  hideRowActions = false,
}: {
  order: Doc | null;
  partySalesman?: string;
  onClose: () => void;
  onMessage: (m: string) => void;
  onChanged: () => void;
  onEdit?: () => void;
  hideRowActions?: boolean;
}) {
  return (
    <Drawer
      open={!!open}
      onClose={onClose}
      width={880}
      title={open ? `${open.isReturn ? "Sales return" : "Invoice"} ${open.billNo || "#" + open.orderNo}` : ""}
      subtitle={open && `${open.partyName} · ${fmtDateTime(open.createdAt)}`}
    >
      {open && (
        <div className="space-y-5">
          <div>
            <KV label="Party" value={open.partyName} />
            <KV label="Area" value={open.areaName} />
            <KV label="Salesman" value={partySalesman || open.mrName} />
            {open.deliveryMrName && <KV label="Deliver by" value={open.deliveryMrName} />}
            <KV label="Rate type" value={RATE_LABEL[open.rateType] ?? "Net"} />
            <KV label="Scheme" value={open.scheme} />
            <KV label="Status" value={<Badge color={statusColor(open.status)}>{FLOW_LABEL[open.status] ?? open.status}</Badge>} />
            {Number(open.paidAmount) > 0 && (
              <KV
                label="Payment"
                value={
                  <span className="font-semibold">
                    Paid {inr(open.paidAmount)} · Due {inr(Math.max(0, Number(open.total) - Number(open.paidAmount)))}
                  </span>
                }
              />
            )}
            <KV label="Remarks" value={open.remarks} />
          </div>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  {["#", "Product", "Batch / Exp", "MRP", "Qty", "Free", "Rate", "Disc %", "GST %", "Amount"].map((h) => (
                    <th key={h} className="th cursor-default">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {expandOrderDisplayItems((open.items ?? []) as Doc[], !!open.isReturn).map((it: Doc, i: number) => (
                  <tr key={i}>
                    <td className="td text-muted">{i + 1}</td>
                    <td className="td">
                      <div className="font-semibold">{it.productName}</div>
                      <div className="flex items-center gap-1.5 text-xs text-muted">
                        <span>{it.packing}</span>
                        {it.returnType && (
                          <Badge color={it.returnType === "normal" ? "green" : it.returnType === "expired" ? "amber" : "red"}>
                            {it.returnType}
                          </Badge>
                        )}
                      </div>
                    </td>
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
                    <td className="td tabular-nums">{num(open.isReturn ? Math.abs(Number(it.qty) || 0) : it.qty)}</td>
                    <td className="td tabular-nums">{num(it.free)}</td>
                    <td className="td tabular-nums">{inr(it.rate)}</td>
                    <td className="td tabular-nums">{it.discPct || 0}</td>
                    <td className="td tabular-nums">{it.gstPct}</td>
                    <td className="td text-right font-bold tabular-nums">{inr(open.isReturn ? Math.abs(Number(it.amount) || 0) : it.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {(() => {
            const taxableAmt = open.isReturn ? Math.abs(Number(open.subTotal) || 0) : Number(open.subTotal) || 0;
            const discAmt = open.isReturn ? Math.abs(Number(open.discount) || 0) : Number(open.discount) || 0;
            const gstAmt = open.isReturn ? Math.abs(Number(open.gst) || 0) : Number(open.gst) || 0;
            const hasStoredRoundOff = open.rawTotal != null;
            const rawTot = hasStoredRoundOff
              ? Math.abs(Number(open.rawTotal) || 0)
              : open.isReturn
                ? Math.abs(Number(open.total) || 0)
                : Number(open.total) || taxableAmt + gstAmt;
            const netRounded = hasStoredRoundOff ? Math.abs(Number(open.total) || 0) : Math.round(rawTot);
            const roundOffAmt = hasStoredRoundOff
              ? open.isReturn
                ? -Number(open.roundOff || 0)
                : Number(open.roundOff || 0)
              : Math.round((netRounded - rawTot) * 100) / 100;
            return (
              <div className={clsx("grid grid-cols-2 gap-3", discAmt > 0.005 ? "sm:grid-cols-5" : "sm:grid-cols-4")}>
                {discAmt > 0.005 && (
                  <div className="rounded-xl bg-amber-50 p-3">
                    <div className="text-xs text-amber-800">Discount</div>
                    <div className="font-extrabold text-amber-900">− {inr(discAmt)}</div>
                  </div>
                )}
                <div className="rounded-xl bg-slate-50 p-3">
                  <div className="text-xs text-muted">Taxable</div>
                  <div className="font-extrabold">{inr(taxableAmt)}</div>
                </div>
                <div className="rounded-xl bg-slate-50 p-3">
                  <div className="text-xs text-muted">GST</div>
                  <div className="font-extrabold">{inr(gstAmt)}</div>
                </div>
                <div className="rounded-xl bg-slate-50 p-3">
                  <div className="text-xs text-muted">Round off</div>
                  <div className="font-extrabold">{roundOffAmt > 0 ? `+${roundOffAmt.toFixed(2)}` : roundOffAmt.toFixed(2)}</div>
                </div>
                <div className={clsx("rounded-xl p-3 text-white", open.isReturn ? "bg-gradient-to-br from-violet-500 to-purple-600" : "bg-gradient-to-br from-emerald-500 to-sky-500")}>
                  <div className="text-xs text-white/80">{open.isReturn ? "Return amount" : "Grand total"}</div>
                  <div className="font-extrabold">{inrShort(netRounded)}</div>
                </div>
              </div>
            );
          })()}
          {!open.isReturn ? (
            <OrderFlow order={open} onMessage={onMessage} onChanged={onChanged} onEdit={onEdit} hideRowActions={hideRowActions} />
          ) : (
            <div className="flex flex-wrap justify-between gap-2">
              <button type="button" className="btn-primary" onClick={() => printInvoice(open).catch((e) => onMessage(e instanceof Error ? e.message : String(e)))}>
                <Printer className="size-4" /> Print credit note
              </button>
              <button
                type="button"
                className="btn-danger"
                onClick={async () => {
                  if (!confirm(`Delete sale return ${open.billNo || "#" + open.orderNo}? Stock and party balance will be reversed.`)) return;
                  try {
                    await api("deleteOrder", { orderId: open.id });
                    notifyChanged("orders", "parties", "products", "batches");
                    onMessage("Sale return deleted ✓");
                    onChanged();
                  } catch (e: unknown) {
                    onMessage(e instanceof Error ? e.message : String(e));
                  }
                }}
              >
                <Trash2 className="size-4" /> Delete sale return
              </button>
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}
