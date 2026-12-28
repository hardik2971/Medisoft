import { collection, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, where, writeBatch } from "firebase/firestore";

import { auth, db } from "../firebase";
import { notifyChanged, type Doc } from "./data";
import { buildInvoiceWhatsAppText, fmtDate, fmtExpiry, toDate, whatsappUrl } from "./format";

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const m2 = (v: unknown) => (Number(v) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const SOLD = ["billed", "ready", "dispatched", "delivered"];

function words(n: number): string {
  const a = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const b = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = (x: number) => (x < 20 ? a[x] : `${b[Math.floor(x / 10)]} ${a[x % 10]}`.trim());
  const three = (x: number) => (x >= 100 ? `${a[Math.floor(x / 100)]} Hundred ${two(x % 100)}` : two(x)).trim();
  n = Math.round(Math.abs(n));
  if (!n) return "Zero";
  const parts: string[] = [];
  const cr = Math.floor(n / 1e7), lk = Math.floor((n % 1e7) / 1e5), th = Math.floor((n % 1e5) / 1e3), rest = n % 1e3;
  if (cr) parts.push(`${three(cr)} Crore`);
  if (lk) parts.push(`${two(lk)} Lakh`);
  if (th) parts.push(`${two(th)} Thousand`);
  if (rest) parts.push(three(rest));
  return parts.join(" ");
}

function outstandingFromDocs(partyData: Record<string, unknown>, billsDocs: Array<{ data: () => Record<string, any> }>) {
  const out: { date: string; amount: number; no: string }[] = [];
  let left = Number(partyData.outstanding) || 0;
  for (const d of billsDocs) {
    const b = d.data();
    if (left <= 0.5) break;
    if (!SOLD.includes(String(b.status ?? "")) || b.isReturn || (Number(b.total) || 0) <= 0) continue;
    const amt = Math.min(Number(b.total) || 0, left);
    out.push({ date: fmtDate(b.createdAt), amount: amt, no: String(b.billNo || `#${b.orderNo}`) });
    left -= amt;
  }
  return out;
}

async function fetchInvoiceDetails(o: Doc, partyOverride?: Doc | null) {
  const [setS, partyS, billsS] = await Promise.all([
    getDoc(doc(db, "settings", "invoice")),
    !partyOverride && o.partyId ? getDoc(doc(db, "parties", o.partyId)) : Promise.resolve(null),
    o.partyId
      ? getDocs(query(collection(db, "orders"), where("partyId", "==", o.partyId), orderBy("createdAt", "desc"), limit(40)))
      : Promise.resolve(null),
  ]);
  const c = (setS.data() ?? {}) as Record<string, unknown>;
  const p = (partyOverride ?? partyS?.data() ?? {}) as Record<string, unknown>;
  return { c, p, out: outstandingFromDocs(p, billsS?.docs ?? []) };
}

export function expandOrderDisplayItems(rawItems: Doc[], isRet = false): Doc[] {
  const out: Doc[] = [];
  for (const it of rawItems) {
    const alloc = Array.isArray(it.alloc) && it.alloc.length > 1 ? (it.alloc as Doc[]) : null;
    if (!alloc) {
      out.push(it);
      continue;
    }
    const origQty = isRet ? Math.abs(Number(it.qty) || 0) : Math.max(0, Number(it.qty) || 0);
    const origFree = Math.max(0, Number(it.free) || 0);
    const rate = Number(it.rate) || 0;
    const discPct = Number(it.discPct) || 0;
    const gstPct = Number(it.gstPct) || 0;
    let remPaid = origQty;
    let remFree = origFree;
    const lastIdx = alloc.length - 1;
    alloc.forEach((a, idx) => {
      const aQty = Math.max(0, Math.floor(Number(a.qty) || 0));
      const cPaid = idx === lastIdx ? remPaid : Math.min(aQty, remPaid);
      remPaid = Math.max(0, remPaid - cPaid);
      const spare = Math.max(0, aQty - cPaid);
      const cFree = idx === lastIdx ? remFree : Math.min(spare, remFree);
      remFree = Math.max(0, remFree - cFree);
      if (cPaid <= 0 && cFree <= 0) return;
      const g = Math.round(cPaid * rate * 100) / 100;
      const d = Math.round(((g * discPct) / 100) * 100) / 100;
      const t = Math.round((g - d) * 100) / 100;
      const gstAmt = Math.round(((t * gstPct) / 100) * 100) / 100;
      out.push({
        ...it,
        batchId: a.batchId ?? it.batchId,
        batchNo: a.batchNo ?? it.batchNo,
        expiry: a.expiry ?? it.expiry,
        mrp: Number(a.mrp) || Number(it.mrp) || 0,
        qty: isRet ? -cPaid : cPaid,
        free: cFree,
        shortQty: idx === lastIdx ? (Number(it.shortQty) || 0) : 0,
        alloc: [a],
        gross: isRet ? -g : g,
        discount: isRet ? -d : d,
        taxable: isRet ? -t : t,
        gst: isRet ? -gstAmt : gstAmt,
        amount: isRet ? -(t + gstAmt) : Math.round((t + gstAmt) * 100) / 100,
      });
    });
  }
  return out;
}

function renderInvoiceWrapHtml(
  o: Doc,
  c: Record<string, unknown>,
  p: Record<string, unknown>,
  out: { date: string; amount: number; no: string }[],
  withPageBreak = false,
): string {
  const isRet = !!o.isReturn;
  const items = expandOrderDisplayItems((o.items ?? []) as Doc[], isRet);
  const isIgst = !!p.gstNo && c.stateCode && String(p.gstNo).slice(0, 2) !== String(c.stateCode);
  const rows = items.map((it, i) => {
    const qtyVal = isRet ? Math.abs(Number(it.qty) || 0) : (Number(it.qty) || 0);
    const grossVal = Math.abs(it.gross ?? qtyVal * (Number(it.rate) || 0));
    const taxableVal = Math.abs(it.taxable ?? grossVal - Math.abs(Number(it.discount) || 0));
    const gstVal = Math.abs(Number(it.gst) || 0);
    const amtVal = Math.abs(Number(it.amount) || 0);
    const alloc = Array.isArray(it.alloc) && it.alloc.length > 1 ? it.alloc : null;
    const expCell = alloc ? alloc.map((a: Doc) => esc(fmtExpiry(a.expiry))).filter(Boolean).join("<br/>") : esc(fmtExpiry(it.expiry));
    const batchCell = alloc ? alloc.map((a: Doc) => `${esc(a.batchNo)} (${a.qty})`).join("<br/>") : esc(it.batchNo);
    return `<tr>
      <td>${i + 1}</td><td class="l"><b>${esc(it.productName)}</b></td><td>${esc(it.hsn)}</td><td>${esc(it.packing)}</td>
      <td>${expCell}</td><td>${batchCell}</td><td class="r">${m2(it.mrp)}</td><td class="r">${qtyVal}</td><td class="r">${it.free || ""}</td>
      <td class="r">${m2(it.rate)}</td><td class="r">${m2(grossVal)}</td><td class="r">${m2(it.discPct)}</td><td class="r">${m2(taxableVal)}</td>
      <td class="r">${m2(it.gstPct)}</td><td class="r">${m2(gstVal)}</td><td class="r"><b>${m2(amtVal)}</b></td></tr>`;
  }).join("");
  const grossTotal = Math.abs(items.reduce((s, it) => s + Math.abs(it.gross ?? (Number(it.qty) || 0) * (Number(it.rate) || 0)), 0));
  const taxable = Math.abs(items.reduce((s, it) => s + (Number(it.taxable ?? (Number(it.gross) || 0) - (Number(it.discount) || 0)) || 0), 0));
  const discountTotal = Math.abs(Number(o.discount) || Math.max(0, Math.round((grossTotal - taxable) * 100) / 100));
  const gst = Math.abs(Number(o.gst) || items.reduce((s, it) => s + (Number(it.gst) || 0), 0));
  const slabs = new Map<number, { taxable: number; gst: number }>();
  items.forEach((it) => {
    const k = Number(it.gstPct) || 0, cur = slabs.get(k) ?? { taxable: 0, gst: 0 };
    cur.taxable += Math.abs(Number(it.taxable ?? (Number(it.gross) || 0) - (Number(it.discount) || 0)) || 0);
    cur.gst += Math.abs(Number(it.gst) || 0);
    slabs.set(k, cur);
  });
  const hasStoredRound = o.rawTotal != null;
  const total = Math.abs(Number(hasStoredRound ? o.rawTotal : o.total) || taxable + gst);
  const netRounded = hasStoredRound ? Math.abs(Number(o.total) || 0) : Math.round(total);
  const roundOff = hasStoredRound ? (isRet ? -Number(o.roundOff || 0) : Number(o.roundOff || 0)) : Math.round((netRounded - total) * 100) / 100;
  const date = toDate(o.billedAt ?? o.createdAt);
  const terms = String(c.terms ?? "").split("\n").filter(Boolean);

  return `<div class="wrap${withPageBreak ? " page-break" : ""}">
<div class="top"><div class="co"><h1>${esc(c.companyName || "")}</h1><div class="tag">${esc(c.tagline || "")}</div>
<div>${esc(c.address || "")}</div><div>${c.phone ? `Ph: ${esc(c.phone)}` : ""} ${c.email ? ` · ${esc(c.email)}` : ""}</div>
<div><b>GSTIN:</b> ${esc(c.gstNo || "")} &nbsp; <b>DL No.:</b> ${esc(c.dlNo || "")}</div></div>
<div class="pt"><div class="small">Bill to</div><h2>${esc(o.partyName)}</h2><div>${esc(p.address || "")}${p.areaName ? `, ${esc(p.areaName)}` : ""}</div>
<div>${p.mobile ? `Ph: ${esc(p.mobile)}` : ""}</div><div><b>GSTIN:</b> ${esc(p.gstNo || "—")} &nbsp; <b>PAN:</b> ${esc(p.panNo || "—")}</div>
<div><b>DL No.:</b> ${esc([p.dlNo1, p.dlNo2].filter(Boolean).join(", ") || "—")}</div></div></div>
<div class="meta"><div>${isRet ? "SALE RETURN / CREDIT NOTE" : "TAX INVOICE"} &nbsp;·&nbsp; Inv. No.: ${esc(o.billNo || "#" + o.orderNo)}${isRet ? ` · ${esc(String(o.returnType || "normal").toUpperCase())}` : " / Credit"} &nbsp;·&nbsp; Deliver by: ${esc(o.deliveryMrName || p.mrName || o.mrName || "")}</div>
<div>Date: ${date ? fmtDate(date) : ""}</div><div>Outstanding: ₹${m2(p.outstanding)}</div></div>
<table><thead><tr><th>Sr</th><th style="text-align:left">Product</th><th>HSN</th><th>Pack</th><th>Exp</th><th>Batch</th><th class="r">MRP</th><th class="r">Qty</th><th class="r">Free</th><th class="r">Rate</th><th class="r">Amount</th><th class="r">Disc%</th><th class="r">Taxable</th><th class="r">GST%</th><th class="r">GST Amt</th><th class="r">Net Amt</th></tr></thead>
<tbody>${rows}</tbody></table>
<div class="bottom">
<div><b>Total items: ${items.length}</b> &nbsp; Qty: ${items.reduce((s, i) => s + (Number(i.qty) || 0), 0)} + ${items.reduce((s, i) => s + (Number(i.free) || 0), 0)} free
<table style="margin-top:6px"><tr><th>Tax type</th><th class="r">Taxable</th><th class="r">${isIgst ? "IGST" : "CGST"}</th><th class="r">${isIgst ? "" : "SGST"}</th></tr>
${[...slabs.entries()].map(([k, sl]) => `<tr><td>GST ${k}%</td><td class="r">${m2(sl.taxable)}</td><td class="r">${m2(isIgst ? sl.gst : sl.gst / 2)}</td><td class="r">${isIgst ? "" : m2(sl.gst / 2)}</td></tr>`).join("")}</table>
${out.length ? `<div style="margin-top:8px"><b>Outstanding bills</b><table>${out.map((b) => `<tr><td class="l">${esc(b.date)}</td><td class="l">${esc(b.no)}</td><td class="r">${m2(b.amount)}</td></tr>`).join("")}</table></div>` : ""}</div>
<div><b>Terms &amp; Conditions</b><ol class="small" style="padding-left:16px;margin:4px 0">${terms.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>
<div class="small" style="margin-top:6px"><b>Bank:</b> ${esc(c.bankName || "")} &nbsp; <b>A/C:</b> ${esc(c.bankAccount || "")}<br><b>IFSC:</b> ${esc(c.ifsc || "")} &nbsp; <b>Branch:</b> ${esc(c.branch || "")}</div>
${o.remarks ? `<div class="small" style="margin-top:6px"><b>Remarks:</b> ${esc(o.remarks)}</div>` : ""}</div>
<div><table class="tot">${discountTotal > 0.005 ? `<tr><td>Gross</td><td class="r">${m2(grossTotal)}</td></tr><tr><td>Discount</td><td class="r">− ${m2(discountTotal)}</td></tr>` : ""}<tr><td>Taxable</td><td class="r">${m2(taxable)}</td></tr><tr><td>GST</td><td class="r">${m2(gst)}</td></tr>
<tr><td>Round off</td><td class="r">${roundOff > 0 ? `+${m2(roundOff)}` : m2(roundOff)}</td></tr><tr><td class="grand">Net amount</td><td class="r grand">₹${m2(netRounded)}</td></tr></table>
<div class="small" style="margin-top:4px">Rupees ${words(netRounded)} only</div>
<div class="sign">For, ${esc(c.companyName || "")}<br><br><span class="small">Authorised signatory</span></div></div>
</div></div>`;
}

/** Opens one print window containing one or multiple TAX INVOICE pages (A4 landscape). */
export async function printInvoices(orders: Doc[], existingWin?: Window | null) {
  if (!orders.length) throw new Error("Select at least one bill or order to print.");
  const win = existingWin && !existingWin.closed ? existingWin : window.open("", "_blank");
  if (!win) throw new Error("Allow pop-ups to print invoices.");
  win.document.open();
  win.document.write(`<p style='font-family:sans-serif;padding:24px'>Preparing ${orders.length} ${orders.length === 1 ? "invoice" : "invoices"}…</p>`);

  try {
    const uniquePartyIds = [...new Set(orders.map((o) => String(o.partyId || "")).filter(Boolean))];
    const [setS, ...partyResults] = await Promise.all([
      getDoc(doc(db, "settings", "invoice")),
      ...uniquePartyIds.map(async (pid) => {
        const [pSnap, bSnap] = await Promise.all([
          getDoc(doc(db, "parties", pid)),
          getDocs(query(collection(db, "orders"), where("partyId", "==", pid), orderBy("createdAt", "desc"), limit(40))),
        ]);
        const pData = (pSnap.data() ?? {}) as Record<string, unknown>;
        return [pid, { p: pData, out: outstandingFromDocs(pData, bSnap.docs) }] as const;
      }),
    ]);
    const c = (setS.data() ?? {}) as Record<string, unknown>;
    const partyCache = new Map(partyResults);
    const bodyHtml = orders
      .map((o, i) => {
        const hit = partyCache.get(String(o.partyId || ""));
        return renderInvoiceWrapHtml(o, c, hit?.p ?? {}, hit?.out ?? [], i < orders.length - 1);
      })
      .join("\n");
    const title = orders.length === 1 ? `Invoice ${esc(orders[0].billNo || orders[0].orderNo)} · ${esc(orders[0].partyName)}` : `${orders.length} Invoices`;

    win.document.open();
    win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>
@page{size:A4 landscape;margin:8mm}
*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#0f172a;margin:0}
.wrap{border:1.5px solid #1e3a5f;border-radius:6px;overflow:hidden}
.page-break{page-break-after:always;break-after:page}
.top{display:grid;grid-template-columns:1.25fr 1fr;border-bottom:1.5px solid #1e3a5f}
.co{padding:10px 12px;background:linear-gradient(135deg,#e0f2fe,#ecfdf5)}
.co h1{margin:0;font-size:22px;letter-spacing:.5px;color:#0c4a6e}.co .tag{color:#047857;font-style:italic;font-size:11px}
.pt{padding:10px 12px;border-left:1.5px solid #1e3a5f}.pt h2{margin:0 0 2px;font-size:14px}
.meta{display:grid;grid-template-columns:1fr auto auto;gap:12px;padding:6px 12px;background:#1e3a5f;color:#fff;font-weight:bold}
table{width:100%;border-collapse:collapse}th{background:#f1f5f9;font-size:10px;border-bottom:1px solid #94a3b8;padding:5px 4px}
td{padding:4px;border-bottom:1px solid #e2e8f0;text-align:center;font-size:10.5px}td.l{text-align:left}td.r,th.r{text-align:right}
.bottom{display:grid;grid-template-columns:1.2fr 1fr 1fr;border-top:1.5px solid #1e3a5f}
.bottom>div{padding:8px 12px}.bottom>div+div{border-left:1px solid #cbd5e1}
.tot td{border:none;padding:2px 4px}.grand{font-size:18px;font-weight:bold;color:#0c4a6e}
.small{font-size:10px;color:#475569}.sign{text-align:right;margin-top:26px;font-weight:bold}
@media screen{body{background:#e2e8f0;padding:20px;display:grid;gap:20px}.wrap{background:#fff;width:100%;max-width:1180px;margin:auto;box-shadow:0 10px 40px rgba(0,0,0,.15)}}
</style></head><body>${bodyHtml}<script>setTimeout(()=>window.print(),350)</script></body></html>`);
    win.document.close();

    const batch = writeBatch(db);
    let dirty = false;
    for (const o of orders) {
      if (!o.id) continue;
      batch.set(
        doc(db, "printedBills", String(o.id)),
        {
          orderId: String(o.id),
          billNo: String(o.billNo || ""),
          printedAt: serverTimestamp(),
          printedBy: auth.currentUser?.uid ?? "",
        },
        { merge: true },
      );
      dirty = true;
    }
    if (dirty) {
      batch.commit().then(() => notifyChanged("printedBills")).catch(() => {});
    }
  } catch (e) {
    win.close();
    throw e;
  }
}

/** Opens a print-ready TAX INVOICE (A4 landscape) for an order — modelled on the Mediport bill format. */
export async function printInvoice(o: Doc, existingWin?: Window | null) {
  return printInvoices([o], existingWin);
}

/** Opens a print-ready Purchase Return / Debit Note with positive figures. */
export async function printPurchaseReturn(p: Doc) {
  const win = window.open("", "_blank");
  if (!win) throw new Error("Allow pop-ups to print the purchase return bill.");
  win.document.write("<p style='font-family:sans-serif;padding:24px'>Preparing purchase return…</p>");

  const [setS, supS] = await Promise.all([
    getDoc(doc(db, "settings", "invoice")),
    p.supplierId ? getDoc(doc(db, "suppliers", p.supplierId)) : Promise.resolve(null),
  ]);
  const c = (setS.data() ?? {}) as Record<string, any>;
  const s = (supS?.data() ?? {}) as Record<string, any>;
  const items = (p.items ?? []) as Doc[];
  const rows = items.map((it, i) => {
    const qtyVal = Math.abs(Number(it.qty) || 1);
    const grossVal = Math.abs(it.gross ?? qtyVal * (Number(it.rate) || 0));
    const taxableVal = Math.abs(it.taxable ?? grossVal - Math.abs(Number(it.discount) || 0));
    const gstVal = Math.abs(Number(it.gst) || 0);
    const amtVal = Math.abs(Number(it.amount) || taxableVal + gstVal);
    return `<tr>
      <td>${i + 1}</td><td class="l"><b>${esc(it.productName)}</b>${it.isCharge ? " <span class='small'>(Charge)</span>" : ""}</td>
      <td>${esc(it.packing)}</td><td>${esc(fmtExpiry(it.expiry))}</td><td>${esc(it.batchNo)}</td>
      <td class="r">${it.mrp ? m2(it.mrp) : "—"}</td><td class="r">${qtyVal}</td>
      <td class="r">${m2(it.rate)}</td><td class="r">${m2(it.discPct)}</td><td class="r">${m2(taxableVal)}</td>
      <td class="r">${m2(it.gstPct)}</td><td class="r">${m2(gstVal)}</td><td class="r"><b>${m2(amtVal)}</b></td></tr>`;
  }).join("");

  const taxable = Math.abs(Number(p.taxable) || items.reduce((acc, it) => acc + Math.abs(Number(it.taxable) || 0), 0));
  const gst = Math.abs(Number(p.gst) || items.reduce((acc, it) => acc + Math.abs(Number(it.gst) || 0), 0));
  const total = Math.abs(Number(p.total) || taxable + gst);
  const dt = toDate(p.billDate ?? p.createdAt);

  win.document.open();
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Purchase Return ${esc(p.billNo)} · ${esc(p.supplierName)}</title>
<style>
@page{size:A4 landscape;margin:8mm}
*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#0f172a;margin:0}
.wrap{border:1.5px solid #4c1d95;border-radius:6px;overflow:hidden}
.top{display:grid;grid-template-columns:1.25fr 1fr;border-bottom:1.5px solid #4c1d95}
.co{padding:10px 12px;background:linear-gradient(135deg,#f5f3ff,#ecfdf5)}
.co h1{margin:0;font-size:22px;color:#4c1d95}
.pt{padding:10px 12px;border-left:1.5px solid #4c1d95}.pt h2{margin:0 0 2px;font-size:14px}
.meta{display:grid;grid-template-columns:1fr auto auto;gap:12px;padding:6px 12px;background:#4c1d95;color:#fff;font-weight:bold}
table{width:100%;border-collapse:collapse}th{background:#f1f5f9;font-size:10px;border-bottom:1px solid #94a3b8;padding:5px 4px}
td{padding:4px;border-bottom:1px solid #e2e8f0;text-align:center;font-size:10.5px}td.l{text-align:left}td.r,th.r{text-align:right}
.bottom{display:grid;grid-template-columns:1.4fr 1fr;border-top:1.5px solid #4c1d95}.bottom>div{padding:8px 12px}.bottom>div+div{border-left:1px solid #cbd5e1}
.tot td{border:none;padding:2px 4px}.grand{font-size:18px;font-weight:bold;color:#4c1d95}
.small{font-size:10px;color:#475569}.sign{text-align:right;margin-top:26px;font-weight:bold}
@media screen{body{background:#e2e8f0;padding:20px}.wrap{background:#fff;max-width:1180px;margin:auto;box-shadow:0 10px 40px rgba(0,0,0,.15)}}
</style></head><body><div class="wrap">
<div class="top"><div class="co"><h1>${esc(c.companyName || "")}</h1>
<div>${esc(c.address || "")}</div><div>${c.phone ? `Ph: ${esc(c.phone)}` : ""}</div>
<div><b>GSTIN:</b> ${esc(c.gstNo || "")} &nbsp; <b>DL No.:</b> ${esc(c.dlNo || "")}</div></div>
<div class="pt"><div class="small">Return to supplier</div><h2>${esc(p.supplierName)}</h2>
<div>${esc([s.address, s.city, s.state].filter(Boolean).join(", "))}</div>
<div>${s.mobile ? `Ph: ${esc(s.mobile)}` : ""}</div><div><b>GSTIN:</b> ${esc(s.gstNo || "—")}</div></div></div>
<div class="meta"><div>PURCHASE RETURN / DEBIT NOTE &nbsp;·&nbsp; Bill No.: ${esc(p.billNo)}</div>
<div>Type: ${esc(String(p.returnType || "damaged").toUpperCase())}</div><div>Date: ${dt ? fmtDate(dt) : ""}</div></div>
<table><thead><tr><th>Sr</th><th style="text-align:left">Product / Charge</th><th>Pack</th><th>Exp</th><th>Batch</th><th class="r">MRP</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Disc%</th><th class="r">Taxable</th><th class="r">GST%</th><th class="r">GST Amt</th><th class="r">Net Amt</th></tr></thead>
<tbody>${rows}</tbody></table>
<div class="bottom">
<div><b>Total lines: ${items.length}</b> &nbsp; Qty: ${items.reduce((acc, it) => acc + Math.abs(Number(it.qty) || 1), 0)}
${p.remarks ? `<div class="small" style="margin-top:6px"><b>Remarks:</b> ${esc(p.remarks)}</div>` : ""}</div>
<div><table class="tot"><tr><td>Taxable</td><td class="r">${m2(taxable)}</td></tr><tr><td>GST</td><td class="r">${m2(gst)}</td></tr>
<tr><td class="grand">Net return bill</td><td class="r grand">₹${m2(total)}</td></tr></table>
<div class="small" style="margin-top:4px">Rupees ${words(total)} only</div>
<div class="sign">For, ${esc(c.companyName || "")}<br><br><span class="small">Authorised signatory</span></div></div>
</div></div>
<script>setTimeout(()=>window.print(),350)</script></body></html>`);
  win.document.close();
}

function pdfEsc(s: string): string {
  return s.replace(/[^\x20-\x7E]/g, " ").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

interface PdfLine { y?: number; text: string; bold?: boolean; size?: number }

function compilePdf(pageStreams: string[], width: number, height: number, fontNormal = "Courier", fontBold = "Courier-Bold"): Blob {
  const objs: string[] = [];
  const addObj = (body: string) => {
    objs.push(body);
    return objs.length;
  };
  const f1 = addObj(`<< /Type /Font /Subtype /Type1 /BaseFont /${fontNormal} >>`);
  const f2 = addObj(`<< /Type /Font /Subtype /Type1 /BaseFont /${fontBold} >>`);
  const pagesId = objs.length + 1 + pageStreams.length * 2;
  const pageIds: number[] = [];
  for (const stream of pageStreams) {
    const contentId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${contentId} 0 R >>`);
    pageIds.push(pageId);
  }
  const actualPagesId = addObj(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`);
  const catalogId = addObj(`<< /Type /Catalog /Pages ${actualPagesId} 0 R >>`);

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  objs.forEach((body, idx) => {
    offsets.push(pdf.length);
    pdf += `${idx + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  return new Blob([pdf], { type: "application/pdf" });
}

function buildPdfBlob(lines: PdfLine[]): Blob {
  const pageStreams: string[] = [];
  const perPage = 48;
  for (let start = 0; start < lines.length; start += perPage) {
    const chunk = lines.slice(start, start + perPage);
    const ops = chunk.map((ln, idx) => {
      const py = 805 - idx * 15;
      const font = ln.bold ? "/F2" : "/F1";
      return `BT ${font} ${ln.size ?? 10} Tf 36 ${py} Td (${pdfEsc(ln.text)}) Tj ET`;
    });
    pageStreams.push(ops.join("\n"));
  }
  return compilePdf(pageStreams, 595, 842, "Courier", "Courier-Bold");
}

function estHelvWidth(text: string, size: number, bold = false): number {
  let w = 0;
  for (const ch of text) {
    if ("il.,:|'! ".includes(ch)) w += 0.27;
    else if ("fjrt()-/".includes(ch)) w += 0.34;
    else if ("MWmw%".includes(ch)) w += 0.86;
    else if (ch >= "A" && ch <= "Z") w += 0.68;
    else if (ch >= "0" && ch <= "9") w += 0.556;
    else w += 0.53;
  }
  return w * size * (bold ? 1.05 : 1);
}

function wrapHelv(text: string, maxWidth: number, size: number, bold = false): string[] {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const wordsArr = clean.split(" ");
  const out: string[] = [];
  let line = "";
  for (const wd of wordsArr) {
    const cand = line ? `${line} ${wd}` : wd;
    if (estHelvWidth(cand, size, bold) <= maxWidth) {
      line = cand;
    } else {
      if (line) out.push(line);
      line = wd;
      while (estHelvWidth(line, size, bold) > maxWidth && line.length > 3) {
        let cut = line.length - 1;
        while (cut > 2 && estHelvWidth(line.slice(0, cut), size, bold) > maxWidth) cut--;
        out.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
  }
  if (line) out.push(line);
  return out;
}

function fitHelv(text: string, maxWidth: number, size: number, bold = false): string {
  const s = String(text ?? "");
  if (estHelvWidth(s, size, bold) <= maxWidth) return s;
  let cut = s.length;
  while (cut > 1 && estHelvWidth(`${s.slice(0, cut)}..`, size, bold) > maxWidth) cut--;
  return cut > 1 ? `${s.slice(0, cut)}..` : s.slice(0, 1);
}

function buildTaxInvoicePdfBlob(o: Doc, c: Record<string, unknown>, p: Record<string, unknown>, out: { date: string; amount: number; no: string }[]): Blob {
  const W = 842, H = 595, M = 22, innerW = W - M * 2; // 798pt usable width
  const isRet = !!o.isReturn;
  const items = expandOrderDisplayItems((o.items ?? []) as Doc[], isRet);
  const isIgst = !!p.gstNo && c.stateCode && String(p.gstNo).slice(0, 2) !== String(c.stateCode);
  const grossTotal = Math.abs(items.reduce((s, it) => s + Math.abs(it.gross ?? (Number(it.qty) || 0) * (Number(it.rate) || 0)), 0));
  const taxable = Math.abs(items.reduce((s, it) => s + (Number(it.taxable ?? (Number(it.gross) || 0) - (Number(it.discount) || 0)) || 0), 0));
  const discountTotal = Math.abs(Number(o.discount) || Math.max(0, Math.round((grossTotal - taxable) * 100) / 100));
  const gst = Math.abs(Number(o.gst) || items.reduce((s, it) => s + (Number(it.gst) || 0), 0));
  const slabs = new Map<number, { taxable: number; gst: number }>();
  items.forEach((it) => {
    const k = Number(it.gstPct) || 0, cur = slabs.get(k) ?? { taxable: 0, gst: 0 };
    cur.taxable += Math.abs(Number(it.taxable ?? (Number(it.gross) || 0) - (Number(it.discount) || 0)) || 0);
    cur.gst += Math.abs(Number(it.gst) || 0);
    slabs.set(k, cur);
  });
  const hasStoredRound = o.rawTotal != null;
  const total = Math.abs(Number(hasStoredRound ? o.rawTotal : o.total) || taxable + gst);
  const netRounded = hasStoredRound ? Math.abs(Number(o.total) || 0) : Math.round(total);
  const roundOff = hasStoredRound ? (isRet ? -Number(o.roundOff || 0) : Number(o.roundOff || 0)) : Math.round((netRounded - total) * 100) / 100;
  const date = toDate(o.billedAt ?? o.createdAt);
  const billLabel = String(o.billNo || `#${o.orderNo}`);
  const terms = String(c.terms ?? "").split("\n").filter(Boolean);

  const cols: Array<{ key: string; label: string; w: number; align: "l" | "c" | "r" }> = [
    { key: "sr", label: "Sr", w: 22, align: "c" },
    { key: "prod", label: "Product", w: 186, align: "l" },
    { key: "hsn", label: "HSN", w: 46, align: "c" },
    { key: "pack", label: "Pack", w: 44, align: "c" },
    { key: "exp", label: "Exp", w: 34, align: "c" },
    { key: "batch", label: "Batch", w: 66, align: "c" },
    { key: "mrp", label: "MRP", w: 44, align: "r" },
    { key: "qty", label: "Qty", w: 28, align: "r" },
    { key: "free", label: "Free", w: 26, align: "r" },
    { key: "rate", label: "Rate", w: 46, align: "r" },
    { key: "amt", label: "Amount", w: 50, align: "r" },
    { key: "disc", label: "Disc%", w: 32, align: "r" },
    { key: "tax", label: "Taxable", w: 52, align: "r" },
    { key: "gstp", label: "GST%", w: 30, align: "r" },
    { key: "gsta", label: "GST Amt", w: 40, align: "r" },
    { key: "net", label: "Net Amt", w: 52, align: "r" },
  ]; // sum = 798

  const pageStreams: string[] = [];
  let ops: string[] = [];
  const rgb = (hex: string) => {
    const n = parseInt(hex, 16);
    return `${((n >> 16) & 255) / 255} ${((n >> 8) & 255) / 255} ${(n & 255) / 255}`;
  };
  const fillRect = (x: number, yBottom: number, w: number, h: number, hex: string) => {
    ops.push(`${rgb(hex)} rg ${x} ${yBottom} ${w} ${h} re f`);
  };
  const strokeRect = (x: number, yBottom: number, w: number, h: number, hex: string, lw = 0.8) => {
    ops.push(`${lw} w ${rgb(hex)} RG ${x} ${yBottom} ${w} ${h} re S`);
  };
  const drawLine = (x1: number, y1: number, x2: number, y2: number, hex: string, lw = 0.6) => {
    ops.push(`${lw} w ${rgb(hex)} RG ${x1} ${y1} m ${x2} ${y2} l S`);
  };
  const txt = (text: string, x: number, y: number, size: number, bold = false, hex = "0f172a", align: "l" | "c" | "r" = "l", colW = 0) => {
    const s = pdfEsc(String(text ?? ""));
    if (!s) return;
    const tw = estHelvWidth(s, size, bold);
    const drawX = align === "r" ? x + colW - tw - 3 : align === "c" ? x + Math.max(0, (colW - tw) / 2) : x;
    ops.push(`BT ${bold ? "/F2" : "/F1"} ${size} Tf ${rgb(hex)} rg ${drawX.toFixed(2)} ${y.toFixed(2)} Td (${s}) Tj ET`);
  };

  const drawHeaderAndTableHead = (pageNo: number): number => {
    const topY = H - M; // 573
    const hdrH = 82;
    const hdrB = topY - hdrH; // 491
    const splitX = M + 455;
    fillRect(M, hdrB, splitX - M, hdrH, "ecfdf5");
    fillRect(splitX, hdrB, M + innerW - splitX, hdrH, "ffffff");
    strokeRect(M, hdrB, innerW, hdrH, "1e3a5f", 1.1);
    drawLine(splitX, hdrB, splitX, topY, "1e3a5f", 1.1);

    // Company side
    let cy = topY - 17;
    txt(fitHelv(String(c.companyName || "MEDIPORT PHARMA PVT. LTD."), 435, 14, true), M + 10, cy, 14, true, "0c4a6e");
    cy -= 11;
    if (c.tagline) {
      txt(fitHelv(String(c.tagline), 435, 8, false), M + 10, cy, 8, false, "047857");
      cy -= 11;
    }
    if (c.address) {
      for (const ln of wrapHelv(String(c.address), 435, 8).slice(0, 2)) {
        txt(ln, M + 10, cy, 8, false, "0f172a");
        cy -= 10;
      }
    }
    const phEmail = [c.phone ? `Ph: ${c.phone}` : "", c.email ? String(c.email) : ""].filter(Boolean).join("  |  ");
    if (phEmail) {
      txt(fitHelv(phEmail, 435, 8), M + 10, cy, 8, false, "0f172a");
      cy -= 10;
    }
    const gstDl = `GSTIN: ${c.gstNo || "-"}   |   DL No.: ${c.dlNo || "-"}`;
    txt(fitHelv(gstDl, 435, 8, true), M + 10, Math.max(hdrB + 6, cy), 8, true, "0f172a");

    // Party side
    let py = topY - 12;
    txt(pageNo > 1 ? `Bill to (Page ${pageNo})` : "Bill to", splitX + 10, py, 7.5, false, "475569");
    py -= 13;
    txt(fitHelv(String(o.partyName || "-"), M + innerW - splitX - 20, 10.5, true), splitX + 10, py, 10.5, true, "0f172a");
    py -= 11;
    const partyAddr = [p.address, p.areaName].filter(Boolean).join(", ");
    if (partyAddr) {
      for (const ln of wrapHelv(partyAddr, M + innerW - splitX - 20, 8).slice(0, 2)) {
        txt(ln, splitX + 10, py, 8, false, "0f172a");
        py -= 10;
      }
    }
    if (p.mobile) {
      txt(`Ph: ${p.mobile}`, splitX + 10, py, 8, false, "0f172a");
      py -= 10;
    }
    txt(fitHelv(`GSTIN: ${p.gstNo || "-"}   PAN: ${p.panNo || "-"}`, M + innerW - splitX - 20, 8, true), splitX + 10, py, 8, true, "0f172a");
    py -= 10;
    txt(fitHelv(`DL No.: ${[p.dlNo1, p.dlNo2].filter(Boolean).join(", ") || "-"}`, M + innerW - splitX - 20, 8), splitX + 10, Math.max(hdrB + 5, py), 8, false, "0f172a");

    // Navy Meta bar
    const metaH = 19;
    const metaB = hdrB - metaH; // 472
    fillRect(M, metaB, innerW, metaH, "1e3a5f");
    const metaLeft = `${isRet ? "SALE RETURN / CREDIT NOTE" : "TAX INVOICE"}   |   Inv. No.: ${billLabel}${isRet ? ` (${String(o.returnType || "normal").toUpperCase()})` : " / Credit"}   |   Deliver by: ${o.deliveryMrName || p.mrName || o.mrName || "-"}`;
    txt(fitHelv(metaLeft, 480, 8.5, true), M + 10, metaB + 6, 8.5, true, "ffffff");
    txt(`Date: ${date ? fmtDate(date) : "-"}`, M + 510, metaB + 6, 8.5, true, "ffffff");
    txt(`Outstanding: Rs. ${m2(p.outstanding)}`, M, metaB + 6, 8.5, true, "ffffff", "r", innerW - 7);

    // Table header
    const thH = 17;
    const thB = metaB - thH; // 455
    fillRect(M, thB, innerW, thH, "f1f5f9");
    drawLine(M, thB, M + innerW, thB, "94a3b8", 0.9);
    let cx = M;
    for (const col of cols) {
      txt(col.label, col.align === "l" ? cx + 4 : cx, thB + 5.5, 7.5, true, "0f172a", col.align, col.w);
      cx += col.w;
    }
    return thB;
  };

  const bottomBoxH = 128;
  const pageBottomMargin = M;
  let pageNo = 1;
  let curY = drawHeaderAndTableHead(pageNo);
  const startTopY = curY + 17 + 19 + 82; // 573

  const finishPage = (minLimitY: number, drawOuterBottom: number) => {
    strokeRect(M, drawOuterBottom, innerW, startTopY - drawOuterBottom, "1e3a5f", 1.1);
    void minLimitY;
    pageStreams.push(ops.join("\n"));
    ops = [];
  };

  items.forEach((it, idx) => {
    const qtyVal = isRet ? Math.abs(Number(it.qty) || 0) : (Number(it.qty) || 0);
    const grossVal = Math.abs(it.gross ?? qtyVal * (Number(it.rate) || 0));
    const taxableVal = Math.abs(it.taxable ?? grossVal - (Number(it.discount) || 0));
    const gstVal = Math.abs(Number(it.gst) || 0);
    const amtVal = Math.abs(Number(it.amount) || taxableVal + gstVal);
    const alloc = Array.isArray(it.alloc) && it.alloc.length > 1 ? it.alloc : null;
    const batchLines = alloc ? alloc.map((a: Doc) => `${a.batchNo} (${a.qty})`) : [String(it.batchNo || "-")];
    const expLines = alloc ? alloc.map((a: Doc) => fmtExpiry(a.expiry) || "-") : [it.expiry ? fmtExpiry(it.expiry) : "-"];
    const lineCount = Math.max(1, batchLines.length);
    const rowH = Math.max(15, lineCount * 10 + 5);

    const minYForBody = pageNo === 1 && items.length <= 16 ? pageBottomMargin + bottomBoxH : pageBottomMargin + 16;
    if (curY - rowH < minYForBody) {
      finishPage(curY, curY);
      pageNo += 1;
      curY = drawHeaderAndTableHead(pageNo);
    }

    const rowB = curY - rowH;
    drawLine(M, rowB, M + innerW, rowB, "e2e8f0", 0.5);
    const textY = curY - 10.5;
    let cx = M;
    const vals: Record<string, string> = {
      sr: String(idx + 1),
      prod: fitHelv(String(it.productName || ""), 180, 8, true),
      hsn: fitHelv(String(it.hsn || "-"), 42, 7.5),
      pack: fitHelv(String(it.packing || "-"), 40, 7.5),
      mrp: m2(it.mrp),
      qty: String(qtyVal),
      free: it.free ? String(it.free) : "",
      rate: m2(it.rate),
      amt: m2(grossVal),
      disc: m2(it.discPct),
      tax: m2(taxableVal),
      gstp: m2(it.gstPct),
      gsta: m2(gstVal),
      net: m2(amtVal),
    };
    for (const col of cols) {
      if (col.key === "exp") {
        expLines.forEach((el, k) => txt(fitHelv(el, col.w - 4, 7.5), cx, textY - k * 9.5, 7.5, false, "0f172a", col.align, col.w));
      } else if (col.key === "batch") {
        batchLines.forEach((bl, k) => txt(fitHelv(bl, col.w - 4, 7.5), cx, textY - k * 9.5, 7.5, false, "0f172a", col.align, col.w));
      } else {
        const isBold = col.key === "prod" || col.key === "net";
        const size = col.key === "prod" || col.key === "net" ? 8 : 7.5;
        txt(vals[col.key] ?? "", col.align === "l" ? cx + 4 : cx, textY, size, isBold, "0f172a", col.align, col.w);
      }
      cx += col.w;
    }
    curY = rowB;
  });

  // Ensure bottom summary box fits cleanly on final page
  if (curY - bottomBoxH < pageBottomMargin) {
    finishPage(curY, curY);
    pageNo += 1;
    curY = drawHeaderAndTableHead(pageNo);
  }

  // Bottom 3-column summary section pinned to bottom (y = pageBottomMargin .. pageBottomMargin + bottomBoxH)
  const bBot = pageBottomMargin;
  const bTop = bBot + bottomBoxH;
  const col1W = 308, col2W = 264;
  const split1 = M + col1W;
  const split2 = split1 + col2W;
  fillRect(M, bBot, innerW, bottomBoxH, "ffffff");
  drawLine(M, bTop, M + innerW, bTop, "1e3a5f", 1.1);
  drawLine(split1, bBot, split1, bTop, "cbd5e1", 0.8);
  drawLine(split2, bBot, split2, bTop, "cbd5e1", 0.8);

  // Bottom Col 1: Items qty + GST breakup + Outstanding bills
  const totQty = items.reduce((s, i) => s + (isRet ? Math.abs(Number(i.qty) || 0) : (Number(i.qty) || 0)), 0);
  const totFree = items.reduce((s, i) => s + (Number(i.free) || 0), 0);
  let y1 = bTop - 13;
  txt(`Total items: ${items.length}     Qty: ${totQty} + ${totFree} free`, M + 10, y1, 8, true, "0f172a");
  y1 -= 12;
  fillRect(M + 10, y1 - 9, col1W - 20, 12, "f1f5f9");
  txt("Tax type", M + 14, y1 - 6, 7.5, true, "0f172a");
  txt("Taxable", M + 95, y1 - 6, 7.5, true, "0f172a", "r", 58);
  txt(isIgst ? "IGST" : "CGST", M + 158, y1 - 6, 7.5, true, "0f172a", "r", 62);
  if (!isIgst) txt("SGST", M + 225, y1 - 6, 7.5, true, "0f172a", "r", 62);
  y1 -= 12;
  for (const [k, sl] of [...slabs.entries()].slice(0, 3)) {
    drawLine(M + 10, y1 - 8, M + col1W - 10, y1 - 8, "e2e8f0", 0.5);
    txt(`GST ${k}%`, M + 14, y1 - 5.5, 7.5, false, "0f172a");
    txt(m2(sl.taxable), M + 95, y1 - 5.5, 7.5, false, "0f172a", "r", 58);
    txt(m2(isIgst ? sl.gst : sl.gst / 2), M + 158, y1 - 5.5, 7.5, false, "0f172a", "r", 62);
    if (!isIgst) txt(m2(sl.gst / 2), M + 225, y1 - 5.5, 7.5, false, "0f172a", "r", 62);
    y1 -= 11;
  }
  if (out.length) {
    y1 -= 6;
    txt("Outstanding bills", M + 10, y1, 7.5, true, "0f172a");
    y1 -= 10;
    for (const ob of out.slice(0, 3)) {
      if (y1 < bBot + 6) break;
      txt(ob.date, M + 12, y1, 7, false, "475569");
      txt(ob.no, M + 66, y1, 7, false, "0f172a");
      txt(m2(ob.amount), M + 140, y1, 7, false, "0f172a", "r", 145);
      y1 -= 9.5;
    }
  }

  // Bottom Col 2: Terms & Conditions + Bank + Remarks
  let y2 = bTop - 13;
  txt("Terms & Conditions", split1 + 10, y2, 8, true, "0f172a");
  y2 -= 11;
  for (const t of terms.slice(0, 4)) {
    for (const ln of wrapHelv(t, col2W - 22, 7)) {
      if (y2 < bBot + 42) break;
      txt(ln, split1 + 12, y2, 7, false, "475569");
      y2 -= 9;
    }
  }
  const bankLine1 = [c.bankName ? `Bank: ${c.bankName}` : "", c.bankAccount ? `A/C: ${c.bankAccount}` : ""].filter(Boolean).join("   ");
  const bankLine2 = [c.ifsc ? `IFSC: ${c.ifsc}` : "", c.branch ? `Branch: ${c.branch}` : ""].filter(Boolean).join("   ");
  if (bankLine1) {
    txt(fitHelv(bankLine1, col2W - 20, 7.5), split1 + 10, bBot + 26, 7.5, false, "0f172a");
  }
  if (bankLine2) {
    txt(fitHelv(bankLine2, col2W - 20, 7.5), split1 + 10, bBot + 16, 7.5, false, "0f172a");
  }
  if (o.remarks) {
    txt(fitHelv(`Remarks: ${o.remarks}`, col2W - 20, 7), split1 + 10, bBot + 6, 7, false, "475569");
  }

  // Bottom Col 3: Gross / Discount / Taxable / GST / Round off / Net Amount + Rupees + Signatory
  const col3W = M + innerW - split2;
  let y3 = bTop - 12;
  if (discountTotal > 0.005) {
    txt("Gross", split2 + 12, y3, 8, false, "0f172a");
    txt(`Rs. ${m2(grossTotal)}`, split2, y3, 8, false, "0f172a", "r", col3W - 10);
    y3 -= 11;
    txt("Discount", split2 + 12, y3, 8, false, "b45309");
    txt(`- Rs. ${m2(discountTotal)}`, split2, y3, 8, false, "b45309", "r", col3W - 10);
    y3 -= 11;
  }
  txt("Taxable", split2 + 12, y3, 8.5, false, "0f172a");
  txt(`Rs. ${m2(taxable)}`, split2, y3, 8.5, false, "0f172a", "r", col3W - 10);
  y3 -= 11;
  txt("GST", split2 + 12, y3, 8.5, false, "0f172a");
  txt(`Rs. ${m2(gst)}`, split2, y3, 8.5, false, "0f172a", "r", col3W - 10);
  y3 -= 11;
  txt("Round off", split2 + 12, y3, 8.5, false, "0f172a");
  txt(m2(roundOff), split2, y3, 8.5, false, "0f172a", "r", col3W - 10);
  y3 -= 5;
  drawLine(split2 + 10, y3, M + innerW - 10, y3, "cbd5e1", 0.7);
  y3 -= 14;
  txt("Net amount", split2 + 12, y3, 11, true, "0c4a6e");
  txt(`Rs. ${m2(netRounded)}`, split2, y3, 12, true, "0c4a6e", "r", col3W - 10);
  y3 -= 11;
  for (const wln of wrapHelv(`Rupees ${words(netRounded)} only`, col3W - 22, 7.5).slice(0, 2)) {
    txt(wln, split2 + 12, y3, 7.5, false, "475569");
    y3 -= 9.5;
  }
  txt(fitHelv(`For, ${c.companyName || ""}`, col3W - 20, 8, true), split2, bBot + 18, 8, true, "0f172a", "r", col3W - 10);
  txt("Authorised signatory", split2, bBot + 7, 7, false, "475569", "r", col3W - 10);

  finishPage(bBot, bBot);
  return compilePdf(pageStreams, W, H, "Helvetica", "Helvetica-Bold");
}

function saveBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Builds a proper A4-landscape TAX INVOICE PDF and shares it via native Share Sheet (with PDF file) or downloads it + opens WhatsApp chat. */
export async function shareInvoicePdf(o: Doc, partyOverride?: Doc | null, openWhatsApp = false): Promise<"shared" | "whatsapp" | "downloaded"> {
  const { c, p, out } = await fetchInvoiceDetails(o, partyOverride);
  const items = (o.items ?? []) as Doc[];
  const taxable = Math.abs(items.reduce((s, it) => s + (Number(it.taxable ?? (Number(it.gross) || 0) - (Number(it.discount) || 0)) || 0), 0));
  const gst = Math.abs(Number(o.gst) || items.reduce((s, it) => s + (Number(it.gst) || 0), 0));
  const netRounded = Math.round(Math.abs(Number(o.total) || taxable + gst));
  const billLabel = String(o.billNo || `#${o.orderNo}`);

  const blob = buildTaxInvoicePdfBlob(o, c, p, out);
  const safeName = `${billLabel.replace(/[^A-Za-z0-9_-]/g, "_")}_${String(o.partyName || "invoice").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 28)}.pdf`;
  const file = new File([blob], safeName, { type: "application/pdf" });
  const nav = navigator as Navigator & { canShare?: (data?: ShareData) => boolean };
  const isTouchDevice = typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  if ((!openWhatsApp || isTouchDevice) && typeof nav.share === "function" && (!nav.canShare || nav.canShare({ files: [file] }))) {
    try {
      await nav.share({
        title: `Invoice ${billLabel} · ${o.partyName}`,
        text: `Invoice ${billLabel} for ${o.partyName} — Rs. ${m2(netRounded)}`,
        files: [file],
      });
      return "shared";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return "shared";
    }
  }
  saveBlobDownload(blob, safeName);
  if (openWhatsApp) {
    const waText = buildInvoiceWhatsAppText({
      partyName: String(o.partyName ?? ""),
      billNo: billLabel,
      date: o.billedAt ?? o.createdAt,
      itemCount: items.length,
      total: Number(o.total) || 0,
      outstanding: p.outstanding != null ? Number(p.outstanding) || 0 : undefined,
    });
    window.open(whatsappUrl(String(p.mobile ?? ""), waText), "_blank", "noopener,noreferrer");
    return "whatsapp";
  }
  return "downloaded";
}

/** Builds a clean single-page or multi-page downloadable A4 PDF for a Purchase Return bill without pop-ups. */
export async function downloadPurchaseReturnPdf(p: Doc) {
  const [setS, supS] = await Promise.all([
    getDoc(doc(db, "settings", "invoice")),
    p.supplierId ? getDoc(doc(db, "suppliers", p.supplierId)) : Promise.resolve(null),
  ]);
  const c = (setS.data() ?? {}) as Record<string, unknown>;
  const s = (supS?.data() ?? {}) as Record<string, unknown>;
  const items = (p.items ?? []) as Doc[];
  const taxable = Math.abs(Number(p.taxable) || items.reduce((acc, it) => acc + Math.abs(Number(it.taxable) || 0), 0));
  const gst = Math.abs(Number(p.gst) || items.reduce((acc, it) => acc + Math.abs(Number(it.gst) || 0), 0));
  const total = Math.abs(Number(p.total) || taxable + gst);
  const dt = toDate(p.billDate ?? p.createdAt);

  const lines: PdfLine[] = [];
  const push = (text: string, size = 10, bold = false) => {
    lines.push({ text, size, bold });
  };
  push(String(c.companyName || "MEDIPORT PHARMA PVT. LTD."), 15, true);
  if (c.address) push(String(c.address), 9);
  if (c.gstNo || c.dlNo) push(`GSTIN: ${c.gstNo || "-"}   DL No.: ${c.dlNo || "-"}`, 9);
  push(`PURCHASE RETURN / DEBIT NOTE   |   Bill No: ${p.billNo || "-"}   |   Type: ${String(p.returnType || "damaged").toUpperCase()}   |   Date: ${dt ? fmtDate(dt) : ""}`, 10, true);
  push(`Return To: ${p.supplierName || "-"}   ${s.gstNo ? `(GSTIN: ${s.gstNo})` : ""}`, 10, true);
  if (s.address || s.city) push(`Address: ${[s.address, s.city, s.state].filter(Boolean).join(", ")}`, 9);

  push("--------------------------------------------------------------------------------------------------------", 9);
  push("Sr  Product / Charge                  Batch       Exp     Qty     Rate    Taxable   GST%    GST     Net", 9, true);
  push("--------------------------------------------------------------------------------------------------------", 9);

  items.forEach((it, i) => {
    const qtyVal = Math.abs(Number(it.qty) || 1);
    const grossVal = Math.abs(it.gross ?? qtyVal * (Number(it.rate) || 0));
    const taxableVal = Math.abs(it.taxable ?? grossVal - Math.abs(Number(it.discount) || 0));
    const gstVal = Math.abs(Number(it.gst) || 0);
    const amtVal = Math.abs(Number(it.amount) || taxableVal + gstVal);
    const name = `${String(it.productName || "").slice(0, 26)}${it.isCharge ? " (Chg)" : ""}`.padEnd(32);
    const row = [
      String(i + 1).padEnd(3),
      name,
      String(it.batchNo || "-").slice(0, 10).padEnd(11),
      String(it.expiry ? fmtExpiry(it.expiry) : "-").padEnd(7),
      String(qtyVal).padStart(4),
      m2(it.rate).padStart(8),
      m2(taxableVal).padStart(10),
      `${Number(it.gstPct) || 0}%`.padStart(5),
      m2(gstVal).padStart(7),
      m2(amtVal).padStart(9),
    ].join(" ");
    push(row, 8.5);
  });

  push("--------------------------------------------------------------------------------------------------------", 9);
  push(`Taxable: Rs. ${m2(taxable)}     GST: Rs. ${m2(gst)}     Net Return Bill: Rs. ${m2(total)}`, 11, true);
  push(`Rupees ${words(total)} only`, 9.5);
  if (p.remarks) push(`Remarks: ${String(p.remarks)}`, 9);

  const blob = buildPdfBlob(lines);
  saveBlobDownload(blob, `${String(p.billNo || "purchase_return").replace(/[^A-Za-z0-9_-]/g, "_")}.pdf`);
}

/** Opens a print-ready Purchase Order PDF under the selected Purchase Company header (Simple or Detailed format, latest date only). */
export async function printPurchaseOrder(po: Doc, company?: Doc | null) {
  const win = window.open("", "_blank");
  if (!win) throw new Error("Allow pop-ups to print the purchase order.");
  win.document.write("<p style='font-family:sans-serif;padding:24px'>Preparing purchase order…</p>");

  let co = company ?? null;
  if (!co) {
    const pcSnap = await getDoc(doc(db, "settings", "purchaseCompanies"));
    const list = (pcSnap.data()?.items ?? []) as Doc[];
    co = list.find((x) => x.id === po.companyId) ?? null;
  }
  const fmtRaw = po.poFormat ?? co?.poFormat;
  const isDetailed = (fmtRaw === "simple" || fmtRaw === "detailed" ? fmtRaw : (/effi/i.test(String(po.companyName ?? "")) ? "simple" : "detailed")) === "detailed";
  const items = ((po.items ?? []) as Doc[]).filter((it) => (Number(it.orderQty) || 0) > 0);
  const totalQty = items.reduce((s, it) => s + (Number(it.orderQty) || 0), 0);
  const rows = items
    .map((it, i) =>
      isDetailed
        ? `<tr><td style="width:42px">${i + 1}</td><td class="l"><b>${esc(it.productName)}</b></td><td class="l">${esc(it.composition || "—")}</td><td>${esc(it.packing || "—")}</td><td class="r">${it.mrp ? m2(it.mrp) : "—"}</td><td class="r">${it.purchaseRate ? m2(it.purchaseRate) : "—"}</td><td class="r" style="width:90px"><b>${Number(it.orderQty) || 0}</b></td></tr>`
        : `<tr><td style="width:48px">${i + 1}</td><td class="l"><b>${esc(it.productName)}</b></td><td class="r" style="width:140px"><b>${Number(it.orderQty) || 0}</b></td></tr>`,
    )
    .join("");
  const latestDt = toDate(po.confirmedAt ?? po.toDate ?? po.updatedAt ?? po.createdAt ?? new Date());
  const headCols = isDetailed
    ? `<tr><th>Sr</th><th class="l">Product Name</th><th class="l">Combination</th><th>Pack</th><th class="r">MRP</th><th class="r">Rate</th><th class="r">Qty</th></tr>`
    : `<tr><th>Sr</th><th class="l">Product Name</th><th class="r">Quantity</th></tr>`;

  win.document.open();
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>PO ${esc(po.poNo)} · ${esc(po.companyName)}</title>
<style>
@page{size:A4 portrait;margin:12mm}
*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#0f172a;margin:0}
.wrap{border:1.5px solid #0f766e;border-radius:6px;overflow:hidden}
.co{padding:14px 16px;background:linear-gradient(135deg,#ecfdf5,#e0f2fe);border-bottom:1.5px solid #0f766e}
.co h1{margin:0 0 4px;font-size:20px;color:#0f766e}
.meta{display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:8px 16px;background:#0f766e;color:#fff;font-weight:bold;font-size:12px}
table{width:100%;border-collapse:collapse}
th{background:#f1f5f9;font-size:11px;border-bottom:1.5px solid #94a3b8;padding:8px 8px;text-align:center}
td{padding:7px 8px;border-bottom:1px solid #e2e8f0;text-align:center;font-size:11.5px}
td.l,th.l{text-align:left}td.r,th.r{text-align:right}
.foot{display:flex;justify-content:space-between;align-items:center;padding:10px 16px;background:#f8fafc;border-top:1.5px solid #0f766e;font-weight:bold}
@media screen{body{background:#e2e8f0;padding:24px}.wrap{background:#fff;max-width:${isDetailed ? "920px" : "780px"};margin:auto;box-shadow:0 10px 40px rgba(0,0,0,.15)}}
</style></head><body><div class="wrap">
<div class="co">
  <h1>${esc(co?.name || po.companyName || "PURCHASE ORDER")}</h1>
  ${co?.address ? `<div>${esc(co.address)}</div>` : ""}
  ${co?.phone || co?.email ? `<div>${co?.phone ? `Ph: ${esc(co.phone)}` : ""}${co?.email ? ` · ${esc(co.email)}` : ""}</div>` : ""}
  ${co?.gstNo || co?.dlNo ? `<div>${co?.gstNo ? `<b>GSTIN:</b> ${esc(co.gstNo)} &nbsp;` : ""}${co?.dlNo ? `<b>DL No.:</b> ${esc(co.dlNo)}` : ""}</div>` : ""}
</div>
<div class="meta">
  <div>PURCHASE ORDER · ${esc(po.poNo)}${po.supplierName ? ` · Supplier: ${esc(po.supplierName)}` : ""}</div>
  <div>Date: ${latestDt ? fmtDate(latestDt) : ""}</div>
</div>
<table>
  <thead>${headCols}</thead>
  <tbody>${rows}</tbody>
</table>
<div class="foot">
  <div>Total Products: ${items.length}</div>
  <div>Total Quantity: ${totalQty}</div>
</div>
</div>
<script>setTimeout(()=>window.print(),300)</script></body></html>`);
  win.document.close();
}
