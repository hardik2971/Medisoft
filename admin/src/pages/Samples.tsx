import clsx from "clsx";
import { motion } from "framer-motion";
import { FlaskConical, Pencil, Plus, Printer, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { DataTable, type Column } from "../components/DataTable";
import { DateInput } from "../components/DateInput";
import { SearchSelect } from "../components/Forms";
import { Avatar, Badge, Card, Drawer, ErrorBox, Modal, PageHeader, StatCard, Toast } from "../components/ui";
import { api } from "../firebase";
import { byId, notifyChanged, useCollection, type Doc } from "../lib/data";
import { fmtDate, fmtDateTime, inr, inrShort, num, toDate } from "../lib/format";
import { useFy } from "../lib/fy";

const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const toNum = (v: unknown, fb = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fb;
};
const thisMonthKey = () => iso(new Date()).slice(0, 7);
const shiftMonthKey = (m: string, d: number) => {
  const [y, mo] = m.split("-").map(Number);
  const x = new Date(y, mo - 1 + d, 1);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`;
};

interface SampleLineDraft {
  key: string;
  productId: string;
  batchId: string;
  qty: number;
}

const mkLine = (): SampleLineDraft => ({
  key: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
  productId: "",
  batchId: "",
  qty: 1,
});

const escHtml = (v: unknown) =>
  String(v ?? "").replace(/[&<>'"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[c]!);

function printSampleSlip(sm: Doc) {
  const items = ((sm.items ?? []) as Array<Record<string, unknown>>);
  const rowsHtml = items
    .map(
      (it, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td><b>${escHtml(it.productName)}</b><br/><span style="color:#64748b;font-size:11px">${escHtml(it.packing)} ${it.company ? `· ${escHtml(it.company)}` : ""}</span></td>
        <td>${escHtml(it.batchNo || "—")}</td>
        <td>${escHtml(it.expiry || "—")}</td>
        <td style="text-align:right;font-weight:700">${escHtml(num(toNum(it.qty)))}</td>
        <td style="text-align:right">${escHtml(inr(toNum(it.purchaseRate)))}</td>
        <td style="text-align:right;font-weight:700">${escHtml(inr(toNum(it.purchaseValue)))}</td>
      </tr>`,
    )
    .join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Sample Voucher ${escHtml(sm.voucherNo || sm.id)}</title>
    <style>
      body{font-family:system-ui,-apple-system,sans-serif;padding:24px;color:#0f172a}
      .hdr{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f172a;padding-bottom:12px;margin-bottom:14px}
      .tag{display:inline-block;background:#fef3c7;color:#92400e;border:1px solid #fcd34d;padding:3px 8px;border-radius:6px;font-size:11px;font-weight:700}
      table{width:100%;border-collapse:collapse;margin-top:12px;font-size:13px}
      th,td{border:1px solid #e2e8f0;padding:7px 8px}
      th{background:#f8fafc;text-align:left;font-size:11px;text-transform:uppercase;color:#475569}
      .tot{font-size:14px;font-weight:800;background:#f8fafc}
      @media print{.no-print{display:none}}
    </style></head><body>
    <div class="hdr">
      <div>
        <div class="tag">PRODUCT SAMPLE VOUCHER · STOCK ONLY (NO BILLING / NO REWARD)</div>
        <h2 style="margin:8px 0 2px">${escHtml(sm.voucherNo || sm.id)}</h2>
        <div style="font-size:13px;color:#475569">MR: <b>${escHtml(sm.mrName || "—")}</b> · Date: <b>${escHtml(fmtDate(sm.date))}</b>${sm.doctorName ? ` · Doctor: <b>${escHtml(sm.doctorName)}</b>` : ""}</div>
        ${sm.note ? `<div style="font-size:12px;color:#64748b;margin-top:4px">Note: ${escHtml(sm.note)}</div>` : ""}
      </div>
      <button class="no-print" onclick="window.print()" style="padding:8px 14px;cursor:pointer">Print</button>
    </div>
    <table>
      <thead><tr><th>#</th><th>Product</th><th>Batch</th><th>Exp</th><th style="text-align:right">Qty</th><th style="text-align:right">Purch. Rate</th><th style="text-align:right">Purch. Value</th></tr></thead>
      <tbody>${rowsHtml}</tbody>
      <tfoot><tr class="tot"><td colspan="4">Total (${items.length} products)</td><td style="text-align:right">${escHtml(num(toNum(sm.totalQty)))}</td><td></td><td style="text-align:right">${escHtml(inr(toNum(sm.totalPurchaseValue)))}</td></tr></tfoot>
    </table>
    <script>setTimeout(()=>window.print(),250);</script>
  </body></html>`;
  const w = window.open("", "_blank", "width=820,height=680");
  if (w) {
    w.document.open();
    w.document.write(html);
    w.document.close();
  }
}

export function Samples() {
  const { selectedFy, isClosedView } = useFy();
  const samplesQ = useCollection("sampleIssues");
  const usersQ = useCollection("users");
  const productsQ = useCollection("products");
  const batchesQ = useCollection("batches");
  const doctorsQ = useCollection("doctors");

  const [period, setPeriod] = useState<"thisMonth" | "lastMonth" | "fy" | "all">("thisMonth");
  const [mrFilter, setMrFilter] = useState<string | null>(null);
  const [selected, setSelected] = useState<Doc | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Doc | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const curMonth = thisMonthKey();
  const prevMonth = shiftMonthKey(curMonth, -1);

  const fySamples = useMemo(() => {
    const all = [...(samplesQ.data ?? [])].sort((a, b) => (toDate(b.date ?? b.createdAt)?.getTime() ?? 0) - (toDate(a.date ?? a.createdAt)?.getTime() ?? 0));
    return all.filter((s) => {
      const dk = String(s.dateKey || "");
      const mk = String(s.monthKey || dk.slice(0, 7));
      if (period === "thisMonth") return mk === curMonth;
      if (period === "lastMonth") return mk === prevMonth;
      if (period === "fy") return !dk || (dk >= selectedFy.startKey && dk <= selectedFy.endKey);
      return true;
    });
  }, [samplesQ.data, period, curMonth, prevMonth, selectedFy.startKey, selectedFy.endKey]);

  const mrGroups = useMemo(() => {
    const m = new Map<string, { mrId: string; mrName: string; count: number; qty: number; value: number }>();
    for (const s of fySamples) {
      const id = String(s.mrId || s.mrName || "unassigned");
      const name = String(s.mrName || "Unassigned");
      const g = m.get(id) ?? { mrId: id, mrName: name, count: 0, qty: 0, value: 0 };
      g.count++;
      g.qty += toNum(s.totalQty);
      g.value += toNum(s.totalPurchaseValue);
      m.set(id, g);
    }
    return [...m.values()].sort((a, b) => b.value - a.value);
  }, [fySamples]);

  const rows = useMemo(
    () => (mrFilter ? fySamples.filter((s) => String(s.mrId || s.mrName || "unassigned") === mrFilter) : fySamples),
    [fySamples, mrFilter],
  );

  const totalQty = rows.reduce((s, r) => s + toNum(r.totalQty), 0);
  const totalPurchaseVal = rows.reduce((s, r) => s + toNum(r.totalPurchaseValue), 0);

  const openNew = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const openEdit = (sm: Doc) => {
    setEditing(sm);
    setFormOpen(true);
  };

  const removeSample = async (sm: Doc) => {
    if (!confirm(`Delete sample voucher ${sm.voucherNo || sm.id} (${sm.mrName}, ${num(sm.totalQty)} qty)? Stock will be restored.`)) return;
    setBusy(true);
    try {
      await api("deleteSampleIssue", { id: sm.id });
      notifyChanged("sampleIssues", "products", "batches");
      samplesQ.refresh();
      if (selected?.id === sm.id) setSelected(null);
      setToast(`Deleted ${sm.voucherNo || "sample"} and restored stock`);
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const cols: Column<Doc>[] = [
    {
      key: "voucherNo",
      label: "Voucher",
      value: (r) => r.voucherNo || `SMP-${r.id.slice(-4)}`,
      render: (r) => <b className="text-amber-700">{r.voucherNo || `SMP-${r.id.slice(-4)}`}</b>,
    },
    {
      key: "date",
      label: "Date",
      value: (r) => toDate(r.date ?? r.createdAt)?.getTime() ?? 0,
      exportValue: (r) => fmtDate(r.date ?? r.createdAt),
      render: (r) => fmtDate(r.date ?? r.createdAt),
    },
    { key: "mrName", label: "MR / Salesman", value: (r) => r.mrName || "—", render: (r) => <span className="font-semibold">{r.mrName || "—"}</span> },
    {
      key: "items",
      label: "Products",
      value: (r) =>
        ((r.items ?? []) as Array<Record<string, unknown>>)
          .map((i) => {
            const pName = String(i.productName ?? "").trim();
            const q = num(toNum(i.qty));
            const b = String(i.batchNo ?? "").trim();
            return pName ? `${pName} (${q}${b ? ` · ${b}` : ""})` : "";
          })
          .filter(Boolean)
          .join(", ") || "—",
      render: (r) => {
        const list = ((r.items ?? []) as Array<Record<string, unknown>>);
        const preview = list.slice(0, 2).map((i) => `${String(i.productName ?? "")} (${num(toNum(i.qty))})`).join(", ");
        return (
          <div className="max-w-xs">
            <div className="truncate text-xs font-medium">{preview || "—"}</div>
            {list.length > 2 && <div className="text-[11px] text-muted">+{list.length - 2} more</div>}
          </div>
        );
      },
    },
    {
      key: "note",
      label: "Doctor / Note",
      value: (r) => [r.doctorName, r.note].filter(Boolean).join(" · ") || "—",
      render: (r) => <span className="text-xs text-muted">{[r.doctorName, r.note].filter(Boolean).join(" · ") || "—"}</span>,
    },
    { key: "totalQty", label: "Qty", align: "right", value: (r) => toNum(r.totalQty), render: (r) => <b>{num(toNum(r.totalQty))}</b> },
    { key: "totalPurchaseValue", label: "Purchase Value", align: "right", value: (r) => toNum(r.totalPurchaseValue), render: (r) => <b className="text-rose-700">{inr(toNum(r.totalPurchaseValue))}</b> },
    {
      key: "actions",
      label: "",
      align: "right",
      render: (r) => (
        <div className="flex items-center justify-end gap-1">
          <button type="button" title="Print Sample Slip" className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
            onClick={(e) => { e.stopPropagation(); printSampleSlip(r); }}>
            <Printer className="size-3.5" />
          </button>
          {!isClosedView && (
            <>
              <button type="button" title="Edit Sample" className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                onClick={(e) => { e.stopPropagation(); openEdit(r); }}>
                <Pencil className="size-3.5" />
              </button>
              <button type="button" title="Delete Sample & restore stock" disabled={busy} className="rounded-lg border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50"
                onClick={(e) => { e.stopPropagation(); removeSample(r); }}>
                <Trash2 className="size-3.5" />
              </button>
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Sample"
        icon={FlaskConical}
        tone="amber"
        subtitle="MR-wise product sample vouchers · Stock deduction & Profit report (purchase cost) only — excluded from party billing & Dr. Reward"
        actions={!isClosedView && (
          <button type="button" className="btn-primary" onClick={openNew}>
            <Plus className="size-4" /> Add Sample
          </button>
        )}
      />
      {samplesQ.error && <ErrorBox error={samplesQ.error} />}

      <div className="mb-3 grid gap-3 sm:grid-cols-3">
        <StatCard label="Sample Vouchers" value={rows.length} tone="amber" icon={FlaskConical} />
        <StatCard label="Total Sample Qty" value={totalQty} tone="sky" icon={FlaskConical} />
        <StatCard label="Total Purchase Cost (P&L)" value={totalPurchaseVal} money tone="rose" icon={FlaskConical} />
      </div>

      <Card className="mb-3 p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-bold uppercase tracking-wider text-muted">
            MR-wise Samples <span className="font-medium normal-case">— click MR to filter</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {([
              ["thisMonth", "This Month"],
              ["lastMonth", "Last Month"],
              ["fy", selectedFy.label],
              ["all", "All Time"],
            ] as const).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setPeriod(k)}
                className={clsx(
                  "rounded-lg px-2.5 py-1 text-xs font-bold transition",
                  period === k ? "bg-amber-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200",
                )}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
        {mrGroups.length === 0 ? (
          <div className="py-2 text-xs text-muted">No sample vouchers in this period.</div>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5">
            {mrGroups.map((g, i) => (
              <motion.button
                key={g.mrId}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.02 }}
                onClick={() => setMrFilter(mrFilter === g.mrId ? null : g.mrId)}
                className={clsx(
                  "flex w-full items-center gap-2.5 rounded-xl p-2 text-left transition",
                  mrFilter === g.mrId ? "bg-amber-50 ring-1 ring-amber-400" : "bg-slate-50/70 hover:bg-slate-100",
                )}
              >
                <Avatar name={g.mrName} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-bold">{g.mrName}</div>
                  <div className="text-[11px] text-muted">{g.count} slip · {g.qty} qty</div>
                </div>
                <div className="text-sm font-extrabold text-amber-700 tabular-nums">{inrShort(g.value)}</div>
              </motion.button>
            ))}
          </div>
        )}
      </Card>

      <DataTable
        rows={samplesQ.data ? rows : null}
        columns={cols}
        onRowClick={setSelected}
        exportName="sample-vouchers"
        initialSort={{ key: "date", dir: "desc" }}
        searchPlaceholder="Search voucher, MR, product, doctor…"
        toolbar={mrFilter && <button className="btn-ghost" onClick={() => setMrFilter(null)}>MR Filter ✕</button>}
        footer={(r) => (
          <span className="font-semibold text-ink">
            {r.length} vouchers · {r.reduce((s, x) => s + toNum(x.totalQty), 0)} qty · Purchase Cost {inr(r.reduce((s, x) => s + toNum(x.totalPurchaseValue), 0))}
          </span>
        )}
      />

      <Drawer
        open={!!selected}
        onClose={() => setSelected(null)}
        width={680}
        title={selected ? `Sample Voucher · ${selected.voucherNo || selected.id}` : ""}
        subtitle={selected && `${selected.mrName || "—"} · ${fmtDate(selected.date ?? selected.createdAt)}`}
      >
        {selected && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-950">
              <span>Stock deducted only · Purchase cost flows to P&amp;L Profit Report · Not in party billing or Dr. Reward</span>
              <div className="flex items-center gap-1.5">
                <button type="button" className="btn-ghost border border-slate-200 bg-white" onClick={() => printSampleSlip(selected)}>
                  <Printer className="size-3.5" /> Print Slip
                </button>
                {!isClosedView && (
                  <button type="button" className="btn-ghost border border-slate-200 bg-white" onClick={() => { openEdit(selected); setSelected(null); }}>
                    <Pencil className="size-3.5" /> Edit
                  </button>
                )}
              </div>
            </div>
            {(selected.doctorName || selected.note) && (
              <div className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700">
                {selected.doctorName && <div>Doctor: <b>{selected.doctorName}</b></div>}
                {selected.note && <div>Note: {selected.note}</div>}
              </div>
            )}
            <div className="overflow-x-auto rounded-xl border border-line bg-white">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line bg-slate-50 text-left text-xs text-muted">
                    <th className="px-3 py-2">Product</th>
                    <th className="px-3 py-2">Batch / Exp</th>
                    <th className="px-3 py-2 text-right">Qty</th>
                    <th className="px-3 py-2 text-right">Purch. Rate</th>
                    <th className="px-3 py-2 text-right">Purch. Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {((selected.items ?? []) as Array<Record<string, unknown>>).map((it, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2">
                        <div className="font-semibold">{String(it.productName ?? "")}</div>
                        <div className="text-[11px] text-muted">{[it.packing, it.company].filter(Boolean).join(" · ")}</div>
                      </td>
                      <td className="px-3 py-2 text-xs text-muted">{String(it.batchNo || "—")} · {String(it.expiry || "—")}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums">{num(toNum(it.qty))}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{inr(toNum(it.purchaseRate))}</td>
                      <td className="px-3 py-2 text-right font-extrabold text-rose-700 tabular-nums">{inr(toNum(it.purchaseValue))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {(() => {
              const rawHist = (Array.isArray(selected.history) ? selected.history : []) as Array<Record<string, any>>;
              const hist: Array<Record<string, any>> = rawHist.length > 0
                ? [...rawHist].reverse()
                : [{
                    action: "created",
                    at: selected.createdAt ?? selected.date,
                    by: selected.createdByName || selected.mrName || "System",
                    totalQty: selected.totalQty,
                    prevTotalQty: undefined,
                    changes: [],
                  }];
              return (
                <div className="space-y-2">
                  <div className="text-xs font-extrabold tracking-wide text-muted uppercase">Voucher History ({hist.length})</div>
                  {hist.map((h, i) => (
                    <div key={i} className="rounded-xl border border-line bg-white px-3 py-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Badge color={h.action === "edited" ? "sky" : "emerald"}>{h.action === "edited" ? "Edited" : "Created"}</Badge>
                          <span className="font-semibold text-ink">{String(h.by || selected.mrName || "System")}</span>
                        </div>
                        <span className="text-[11px] text-muted">{fmtDateTime(toDate(h.at))}</span>
                      </div>
                      <div className="mt-1 font-medium text-slate-700">
                        {h.prevTotalQty != null ? `Total Qty: ${num(toNum(h.prevTotalQty))} → ${num(toNum(h.totalQty))}` : `Total Qty: ${num(toNum(h.totalQty))}`}
                      </div>
                      {Array.isArray(h.changes) && h.changes.length > 0 && (
                        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-600">
                          {(h.changes as unknown[]).map((c, ci) => <li key={ci}>{String(c)}</li>)}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        )}
      </Drawer>

      <SampleFormModal
        open={formOpen}
        editing={editing}
        defaultMrId={mrFilter ?? ""}
        users={usersQ.data ?? []}
        products={productsQ.data ?? []}
        batches={batchesQ.data ?? []}
        doctors={doctorsQ.data ?? []}
        onClose={() => setFormOpen(false)}
        onDone={(m) => {
          setFormOpen(false);
          setEditing(null);
          notifyChanged("sampleIssues", "products", "batches");
          samplesQ.refresh();
          setToast(m);
        }}
      />
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

function SampleFormModal({
  open,
  editing,
  defaultMrId,
  users,
  products,
  batches,
  doctors,
  onClose,
  onDone,
}: {
  open: boolean;
  editing: Doc | null;
  defaultMrId: string;
  users: Doc[];
  products: Doc[];
  batches: Doc[];
  doctors: Doc[];
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const activeUsers = useMemo(
    () => users.filter((u) => u.active !== false).sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? ""))),
    [users],
  );
  const activeProducts = useMemo(
    () => products.filter((p) => p.active !== false).sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? ""))),
    [products],
  );
  const prodById = useMemo(() => byId(products), [products]);
  const batchesByProd = useMemo(() => {
    const m = new Map<string, Doc[]>();
    for (const b of batches) {
      if (b.active === false) continue;
      const pid = String(b.productId ?? "");
      if (!pid) continue;
      const list = m.get(pid) ?? [];
      list.push(b);
      m.set(pid, list);
    }
    return m;
  }, [batches]);

  const [mrId, setMrId] = useState("");
  const [dateStr, setDateStr] = useState(iso(new Date()));
  const [doctorId, setDoctorId] = useState("");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<SampleLineDraft[]>([mkLine()]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErr(null);
    if (editing) {
      setMrId(String(editing.mrId || ""));
      setDateStr(String(editing.dateKey || iso(toDate(editing.date ?? editing.createdAt) ?? new Date())));
      setDoctorId(String(editing.doctorId || ""));
      setNote(String(editing.note || ""));
      const edItems = ((editing.items ?? []) as Array<Record<string, unknown>>);
      setLines(
        edItems.length
          ? edItems.map((it) => ({
              key: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              productId: String(it.productId || ""),
              batchId: String(it.batchId || ""),
              qty: Math.max(1, toNum(it.qty, 1)),
            }))
          : [mkLine()],
      );
    } else {
      setMrId(defaultMrId || activeUsers.find((u) => u.role === "mr")?.id || activeUsers[0]?.id || "");
      setDateStr(iso(new Date()));
      setDoctorId("");
      setNote("");
      setLines([mkLine()]);
    }
  }, [open, editing, defaultMrId]); // eslint-disable-line react-hooks/exhaustive-deps

  const estPurchaseVal = useMemo(() => {
    let sum = 0;
    for (const l of lines) {
      if (!l.productId || !(l.qty > 0)) continue;
      const p = prodById.get(l.productId);
      const bList = batchesByProd.get(l.productId) ?? [];
      const b = l.batchId ? bList.find((x) => x.id === l.batchId) : bList.find((x) => toNum(x.stock) > 0) ?? bList[0];
      const rate = toNum(b?.purchaseRate) || toNum(p?.purchaseRate) || toNum(p?.pts);
      sum += l.qty * rate;
    }
    return Math.round(sum * 100) / 100;
  }, [lines, prodById, batchesByProd]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const valid = lines.filter((l) => l.productId && l.qty > 0);
    if (!mrId) return setErr("Select an MR / Salesman.");
    if (!valid.length) return setErr("Add at least one product with qty > 0.");
    setBusy(true);
    setErr(null);
    try {
      const out = await api<{ id: string; voucherNo: string }>("saveSampleIssue", {
        ...(editing ? { id: editing.id } : {}),
        mrId,
        date: new Date(`${dateStr}T12:00:00+05:30`).getTime(),
        doctorId: doctorId || undefined,
        note: note.trim(),
        items: valid.map((l) => ({
          productId: l.productId,
          ...(l.batchId ? { batchId: l.batchId } : {}),
          qty: Math.floor(l.qty),
        })),
      });
      onDone(`${editing ? "Updated" : "Saved"} ${out.voucherNo}`);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={780}
      title={editing ? `Edit Sample · ${editing.voucherNo}` : "Add Sample Voucher"}
      subtitle="Separate MR-wise stock deduction (counted at purchase value in P&L Profit Report)"
    >
      <form onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label>
            <span className="label">MR / Salesman *</span>
            <select className="input" value={mrId} onChange={(e) => setMrId(e.target.value)} required>
              <option value="">Select MR…</option>
              {activeUsers.map((u) => (
                <option key={u.id} value={u.id}>{u.name} ({u.role})</option>
              ))}
            </select>
          </label>
          <label>
            <span className="label">Date *</span>
            <DateInput value={dateStr} onChange={(v) => v && setDateStr(v)} required />
          </label>
          <label>
            <span className="label">Doctor (optional)</span>
            <SearchSelect
              value={doctorId}
              onChange={setDoctorId}
              placeholder="Optional doctor…"
              options={[{ id: "", label: "None / Monthly MR batch" }, ...doctors.map((d) => ({ id: d.id, label: String(d.name ?? ""), sub: String(d.areaName ?? "") }))]}
            />
          </label>
        </div>
        <label className="block">
          <span className="label">Note / Remarks (optional)</span>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Monthly product samples…" />
        </label>

        <div className="rounded-xl border border-line bg-slate-50/70 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-muted">Sample Products ({lines.length})</span>
            <button type="button" onClick={() => setLines((p) => [...p, mkLine()])} className="rounded-lg bg-white px-2.5 py-1 text-xs font-bold text-brand-700 ring-1 ring-line hover:bg-brand-50">
              + Add Product
            </button>
          </div>
          <div className="space-y-2">
            {lines.map((l, idx) => {
              const prod = l.productId ? prodById.get(l.productId) : undefined;
              const bList = l.productId ? (batchesByProd.get(l.productId) ?? []) : [];
              const selBatch = l.batchId ? bList.find((b) => b.id === l.batchId) : bList.find((b) => toNum(b.stock) > 0) ?? bList[0];
              const pRate = toNum(selBatch?.purchaseRate) || toNum(prod?.purchaseRate) || toNum(prod?.pts);
              return (
                <div key={l.key} className="grid grid-cols-12 items-center gap-2 rounded-lg bg-white p-2 ring-1 ring-slate-200/80">
                  <div className="col-span-12 sm:col-span-5">
                    <SearchSelect
                      value={l.productId}
                      onChange={(v) => setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, productId: v, batchId: "" } : x)))}
                      placeholder="Pick product…"
                      options={activeProducts.map((p) => ({ id: p.id, label: String(p.name ?? ""), sub: `Stk ${toNum(p.stock)} · Pur ${inr(toNum(p.purchaseRate) || toNum(p.pts))}` }))}
                    />
                  </div>
                  <div className="col-span-6 sm:col-span-3">
                    <select
                      className="input h-9 text-xs"
                      value={l.batchId}
                      onChange={(e) => setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, batchId: e.target.value } : x)))}
                    >
                      <option value="">Auto batch (FEFO)</option>
                      {bList.map((b) => (
                        <option key={b.id} value={b.id}>{b.batchNo} · Exp {b.expiryLabel} (Stk {toNum(b.stock)})</option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-3 sm:col-span-2">
                    <input
                      type="number"
                      min={1}
                      step={1}
                      className="input h-9 text-right font-bold"
                      value={l.qty}
                      onChange={(e) => setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, qty: Math.max(0, Number(e.target.value) || 0) } : x)))}
                    />
                  </div>
                  <div className="col-span-3 sm:col-span-2 flex items-center justify-end gap-1">
                    <span className="text-xs font-bold text-rose-700 tabular-nums">{pRate > 0 ? inr(l.qty * pRate) : "—"}</span>
                    {lines.length > 1 && (
                      <button type="button" onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))} className="p-1 text-slate-400 hover:text-rose-600">
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {err && <ErrorBox error={err} />}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <Badge color="amber">Est. Purchase Cost (P&amp;L): {inr(estPurchaseVal)}</Badge>
          <div className="flex items-center gap-2">
            <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
            <button type="submit" disabled={busy} className="btn-primary">
              {busy ? "Saving…" : editing ? "Update Sample" : "Save Sample Voucher"}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
