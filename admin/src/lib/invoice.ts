import { collection, doc, getDoc, getDocs, limit, orderBy, query, where } from "firebase/firestore";

import { db } from "../firebase";
import type { Doc } from "./data";
import { fmtDate, fmtExpiry, toDate } from "./format";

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

/** Opens a print-ready TAX INVOICE (A4 landscape) for an order — modelled on the Mediport bill format. */
export async function printInvoice(o: Doc) {
  const win = window.open("", "_blank");
  if (!win) throw new Error("Allow pop-ups to print the invoice.");
  win.document.write("<p style='font-family:sans-serif;padding:24px'>Preparing invoice…</p>");

  const [setS, partyS, billsS] = await Promise.all([
    getDoc(doc(db, "settings", "invoice")),
    getDoc(doc(db, "parties", o.partyId)),
    getDocs(query(collection(db, "orders"), where("partyId", "==", o.partyId), orderBy("createdAt", "desc"), limit(40))),
  ]);
  const c = (setS.data() ?? {}) as Record<string, any>;
  const p = (partyS.data() ?? {}) as Record<string, any>;
  // Outstanding bills: newest billed bills until their total covers the party balance.
  const out: { date: string; amount: number; no: string }[] = [];
  let left = Number(p.outstanding) || 0;
  for (const d of billsS.docs) {
    const b = d.data();
    if (left <= 0.5) break;
    if (!SOLD.includes(b.status) || b.isReturn || (Number(b.total) || 0) <= 0) continue;
    const amt = Math.min(Number(b.total) || 0, left);
    out.push({ date: fmtDate(b.createdAt), amount: amt, no: b.billNo || `#${b.orderNo}` });
    left -= amt;
  }

  const items = (o.items ?? []) as Doc[];
  const isRet = !!o.isReturn;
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
      <td>${i + 1}</td><td class="l"><b>${esc(it.productName)}</b></td><td>${esc(it.hsn)}</td><td>${esc((it.mfg || "").split(" ")[0])}</td><td>${esc(it.packing)}</td>
      <td>${expCell}</td><td>${batchCell}</td><td class="r">${m2(it.mrp)}</td><td class="r">${qtyVal}</td><td class="r">${it.free || ""}</td>
      <td class="r">${m2(it.rate)}</td><td class="r">${m2(grossVal)}</td><td class="r">${m2(it.discPct)}</td><td class="r">${m2(taxableVal)}</td>
      <td class="r">${m2(it.gstPct)}</td><td class="r">${m2(gstVal)}</td><td class="r"><b>${m2(amtVal)}</b></td></tr>`;
  }).join("");
  const taxable = Math.abs(items.reduce((s, it) => s + (Number(it.taxable ?? (Number(it.gross) || 0) - (Number(it.discount) || 0)) || 0), 0));
  const gst = Math.abs(Number(o.gst) || items.reduce((s, it) => s + (Number(it.gst) || 0), 0));
  const slabs = new Map<number, { taxable: number; gst: number }>();
  items.forEach((it) => {
    const k = Number(it.gstPct) || 0, cur = slabs.get(k) ?? { taxable: 0, gst: 0 };
    cur.taxable += Math.abs(Number(it.taxable ?? (Number(it.gross) || 0) - (Number(it.discount) || 0)) || 0);
    cur.gst += Math.abs(Number(it.gst) || 0);
    slabs.set(k, cur);
  });
  const total = Math.abs(Number(o.total) || taxable + gst);
  const roundOff = Math.round(total) - total;
  const date = toDate(o.billedAt ?? o.createdAt);
  const terms = String(c.terms ?? "").split("\n").filter(Boolean);

  win.document.open();
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Invoice ${esc(o.billNo || o.orderNo)} · ${esc(o.partyName)}</title>
<style>
@page{size:A4 landscape;margin:8mm}
*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#0f172a;margin:0}
.wrap{border:1.5px solid #1e3a5f;border-radius:6px;overflow:hidden}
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
@media screen{body{background:#e2e8f0;padding:20px}.wrap{background:#fff;max-width:1180px;margin:auto;box-shadow:0 10px 40px rgba(0,0,0,.15)}}
</style></head><body><div class="wrap">
<div class="top"><div class="co"><h1>${esc(c.companyName || "")}</h1><div class="tag">${esc(c.tagline || "")}</div>
<div>${esc(c.address || "")}</div><div>${c.phone ? `Ph: ${esc(c.phone)}` : ""} ${c.email ? ` · ${esc(c.email)}` : ""}</div>
<div><b>GSTIN:</b> ${esc(c.gstNo || "")} &nbsp; <b>DL No.:</b> ${esc(c.dlNo || "")}</div></div>
<div class="pt"><div class="small">Bill to</div><h2>${esc(o.partyName)}</h2><div>${esc(p.address || "")}${p.areaName ? `, ${esc(p.areaName)}` : ""}</div>
<div>${p.mobile ? `Ph: ${esc(p.mobile)}` : ""}</div><div><b>GSTIN:</b> ${esc(p.gstNo || "—")} &nbsp; <b>PAN:</b> ${esc(p.panNo || "—")}</div>
<div><b>DL No.:</b> ${esc([p.dlNo1, p.dlNo2].filter(Boolean).join(", ") || "—")}</div></div></div>
<div class="meta"><div>${isRet ? "SALE RETURN / CREDIT NOTE" : "TAX INVOICE"} &nbsp;·&nbsp; Inv. No.: ${esc(o.billNo || "#" + o.orderNo)}${isRet ? ` · ${esc(String(o.returnType || "normal").toUpperCase())}` : " / Credit"} &nbsp;·&nbsp; Deliver by: ${esc(o.mrName || "")}</div>
<div>Date: ${date ? fmtDate(date) : ""}</div><div>Outstanding: ₹${m2(p.outstanding)}</div></div>
<table><thead><tr><th>Sr</th><th style="text-align:left">Product</th><th>HSN</th><th>Mfg</th><th>Pack</th><th>Exp</th><th>Batch</th><th class="r">MRP</th><th class="r">Qty</th><th class="r">Free</th><th class="r">Rate</th><th class="r">Amount</th><th class="r">Disc%</th><th class="r">Taxable</th><th class="r">GST%</th><th class="r">GST Amt</th><th class="r">Net Amt</th></tr></thead>
<tbody>${rows}</tbody></table>
<div class="bottom">
<div><b>Total items: ${items.length}</b> &nbsp; Qty: ${items.reduce((s, i) => s + (Number(i.qty) || 0), 0)} + ${items.reduce((s, i) => s + (Number(i.free) || 0), 0)} free
<table style="margin-top:6px"><tr><th>Tax type</th><th class="r">Taxable</th><th class="r">${isIgst ? "IGST" : "CGST"}</th><th class="r">${isIgst ? "" : "SGST"}</th></tr>
${[...slabs.entries()].map(([k, sl]) => `<tr><td>GST ${k}%</td><td class="r">${m2(sl.taxable)}</td><td class="r">${m2(isIgst ? sl.gst : sl.gst / 2)}</td><td class="r">${isIgst ? "" : m2(sl.gst / 2)}</td></tr>`).join("")}</table>
${out.length ? `<div style="margin-top:8px"><b>Outstanding bills</b><table>${out.map((b) => `<tr><td class="l">${esc(b.date)}</td><td class="l">${esc(b.no)}</td><td class="r">${m2(b.amount)}</td></tr>`).join("")}</table></div>` : ""}</div>
<div><b>Terms &amp; Conditions</b><ol class="small" style="padding-left:16px;margin:4px 0">${terms.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>
<div class="small" style="margin-top:6px"><b>Bank:</b> ${esc(c.bankName || "")} &nbsp; <b>A/C:</b> ${esc(c.bankAccount || "")}<br><b>IFSC:</b> ${esc(c.ifsc || "")} &nbsp; <b>Branch:</b> ${esc(c.branch || "")}</div>
${o.remarks ? `<div class="small" style="margin-top:6px"><b>Remarks:</b> ${esc(o.remarks)}</div>` : ""}</div>
<div><table class="tot"><tr><td>Taxable</td><td class="r">${m2(taxable)}</td></tr><tr><td>GST</td><td class="r">${m2(gst)}</td></tr>
<tr><td>Round off</td><td class="r">${m2(roundOff)}</td></tr><tr><td class="grand">Net amount</td><td class="r grand">₹${m2(Math.round(total))}</td></tr></table>
<div class="small" style="margin-top:4px">Rupees ${words(total)} only</div>
<div class="sign">For, ${esc(c.companyName || "")}<br><br><span class="small">Authorised signatory</span></div></div>
</div></div>
<script>setTimeout(()=>window.print(),350)</script></body></html>`);
  win.document.close();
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

  const lines: Array<{ y: number; text: string; bold?: boolean; size?: number }> = [];
  let y = 800;
  const push = (text: string, size = 10, bold = false, gap = 14) => {
    lines.push({ y, text, size, bold });
    y -= gap;
  };
  push(String(c.companyName || "MEDIPORT PHARMA PVT. LTD."), 15, true, 18);
  if (c.address) push(String(c.address), 9, false, 12);
  if (c.gstNo || c.dlNo) push(`GSTIN: ${c.gstNo || "-"}   DL No.: ${c.dlNo || "-"}`, 9, false, 16);
  push(`PURCHASE RETURN / DEBIT NOTE   |   Bill No: ${p.billNo || "-"}   |   Type: ${String(p.returnType || "damaged").toUpperCase()}   |   Date: ${dt ? fmtDate(dt) : ""}`, 10, true, 16);
  push(`Return To: ${p.supplierName || "-"}   ${s.gstNo ? `(GSTIN: ${s.gstNo})` : ""}`, 10, true, 14);
  if (s.address || s.city) push(`Address: ${[s.address, s.city, s.state].filter(Boolean).join(", ")}`, 9, false, 16);

  push("--------------------------------------------------------------------------------------------------------", 9, false, 12);
  push("Sr  Product / Charge                  Batch       Exp     Qty     Rate    Taxable   GST%    GST     Net", 9, true, 13);
  push("--------------------------------------------------------------------------------------------------------", 9, false, 12);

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
    push(row, 8.5, false, 13);
  });

  push("--------------------------------------------------------------------------------------------------------", 9, false, 14);
  push(`Taxable: Rs. ${m2(taxable)}     GST: Rs. ${m2(gst)}     Net Return Bill: Rs. ${m2(total)}`, 11, true, 16);
  push(`Rupees ${words(total)} only`, 9.5, false, 16);
  if (p.remarks) push(`Remarks: ${String(p.remarks)}`, 9, false, 14);

  const pageStreams: string[] = [];
  const perPage = 48;
  for (let start = 0; start < lines.length; start += perPage) {
    const chunk = lines.slice(start, start + perPage);
    const pageOffset = Math.floor(start / perPage) * perPage;
    const ops = chunk.map((ln, idx) => {
      const py = 805 - idx * 15;
      const font = ln.bold ? "/F2" : "/F1";
      return `BT ${font} ${ln.size ?? 10} Tf 36 ${py} Td (${pdfEsc(ln.text)}) Tj ET`;
    });
    if (pageOffset === 0) {
      // keep exact line order
    }
    pageStreams.push(ops.join("\n"));
  }

  // Build minimal valid PDF 1.4
  const objs: string[] = [];
  const addObj = (body: string) => {
    objs.push(body);
    return objs.length;
  };
  const f1 = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>");
  const f2 = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>");
  const pagesId = objs.length + 1 + pageStreams.length * 2;
  const pageIds: number[] = [];
  for (const stream of pageStreams) {
    const contentId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${contentId} 0 R >>`);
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

  const blob = new Blob([pdf], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${String(p.billNo || "purchase_return").replace(/[^A-Za-z0-9_-]/g, "_")}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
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
