/**
 * Inventory / purchase import from a NeoSoft company export (MEDI202627.xlsx). Safe to re-run (merge writes).
 *
 *   FAPRD                → batches/{PRD_CODE}__{BATCH_NO}  (expiry, stock, MRP / PTR / PTS / purchase rate)
 *                          + products: purchaseRate, purchaseGstPct, retailMarginPct, wholesaleMarginPct, landingCost, discountPct
 *   FAPAR (LDG 11)       → suppliers/{PARTY_CODE}          (purchase parties, payable balance)
 *   FAPURCOD + FAPUR     → purchases/pur-{ID}              (purchase bills with batch lines)
 *   COMP                 → settings/invoice                (invoice header / bank details — editable in admin)
 *   seed                 → expenseCategories               (Doctor activity, Doctor CUT, Donation, Interest, Office expense, Salary, Transport)
 *   --patch-invoices     → adds MRP / expiry / HSN / mfg to the imported NeoSoft invoice lines (for invoice printing)
 *
 *   node --max-old-space-size=4096 import_inventory.js [--excel ..\..\MEDI202627.xlsx] [--patch-invoices] [--dry-run]
 */
const path = require("path");
const XLSX = require("xlsx");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, Timestamp, FieldValue } = require("firebase-admin/firestore");

const args = process.argv.slice(2);
const arg = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : true) : d;
};
const excelPath = arg("excel", path.resolve(__dirname, "../../MEDI202627.xlsx"));
const dryRun = !!arg("dry-run", false);
const patchInvoices = !!arg("patch-invoices", false);

initializeApp();
const db = getFirestore();

const s = (v) => (v == null ? "" : String(v).trim());
const n = (v) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const r2 = (x) => Math.round(x * 100) / 100;
const slug = (v) => s(v).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
const IST = 5.5 * 3600e3;
const serialToDate = (v) => (typeof v === "number" && v > 0 ? new Date(Math.round((v - 25569) * 864e5) - IST) : null);
const ts = (d) => (d ? Timestamp.fromDate(d) : null);
const title = (t) => s(t).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
function expiry(label) {
  const m = /^(\d{1,2})\s*[/-]\s*(\d{2,4})$/.exec(s(label));
  if (!m) return null;
  let y = Number(m[2]);
  if (y < 100) y += 2000;
  return new Date(Date.UTC(y, Number(m[1]), 0, 12));
}
const batchId = (p, b) => `${p}__${s(b).replace(/[^A-Za-z0-9._-]/g, "_")}`;

console.log(`Reading ${excelPath} …`);
const wb = XLSX.readFile(excelPath, { dense: true, sheets: ["FAPRD", "PRODHEAD", "FAPAR", "FAPURCOD", "FAPUR", "COMP", "FAINV", "FAINVCOD"] });
const sheet = (name) => (wb.Sheets[name] ? XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: null }) : []);

const writer = db.bulkWriter();
let writes = 0;
const put = (ref, data) => { writes++; if (!dryRun) writer.set(ref, data, { merge: true }); };

(async () => {
  // ---------------------------------------------------------------- batches + product purchase fields
  const prodName = new Map(sheet("PRODHEAD").map((p) => [s(p.PRD_CODE), s(p.PRD_NAME)]));
  const batches = sheet("FAPRD");
  const latest = new Map();
  const count = new Map();
  const batchAgg = new Map();
  let withStock = 0;
  for (const b of batches) {
    const pid = s(b.PRD_CODE), bn = s(b.BATCH_NO);
    if (!pid || !bn || !prodName.has(pid)) continue;
    const cur = latest.get(pid);
    if (!cur || n(b.ID) > n(cur.ID)) latest.set(pid, b);
    const id = batchId(pid, bn);
    const prev = batchAgg.get(id);
    if (!prev) count.set(pid, (count.get(pid) || 0) + 1);
    const exp = expiry(b.EXP_DATE);
    const pur = n(b.PUR_RATE), pg = n(b.PTAX_TAKA) + n(b.PSCHG_TAKA);
    const stock = (prev?.rawStock || 0) + n(b.CLOS_STOCK);
    batchAgg.set(id, {
      productId: pid, productName: prodName.get(pid), batchNo: bn,
      expiry: ts(exp), expiryLabel: exp ? `${String(exp.getUTCMonth() + 1).padStart(2, "0")}/${exp.getUTCFullYear()}` : s(b.EXP_DATE),
      mrp: n(b.MRP_RATE), ptr: n(b.RETAILRATE), pts: n(b.SALES_RATE), netRate: n(b.NET_RATE),
      purchaseRate: pur, purchaseGstPct: pg, landingCost: r2(n(b.PurRateIncTax) || pur * (1 + pg / 100)),
      rawStock: stock, stock: Math.round(stock),
      source: "NeoSoft FAPRD", neoQtyCode: s(b.QTY_CODE), updatedAt: FieldValue.serverTimestamp(),
    });
  }
  for (const [id, { rawStock: _raw, ...docData }] of batchAgg) {
    if (docData.stock > 0) withStock++;
    put(db.doc(`batches/${id}`), docData);
  }
  for (const [pid, b] of latest) {
    const mrp = n(b.MRP_RATE), ptr = n(b.RETAILRATE), pts = n(b.SALES_RATE), pur = n(b.PUR_RATE);
    const pg = n(b.PTAX_TAKA) + n(b.PSCHG_TAKA);
    put(db.doc(`products/${pid}`), {
      purchaseRate: pur, purchaseGstPct: pg, discountPct: n(b.SDISC_TAKA),
      retailMarginPct: mrp > 0 && ptr > 0 ? r2((1 - ptr / mrp) * 100) : 23.81,
      wholesaleMarginPct: ptr > 0 && pts > 0 ? r2((1 - pts / ptr) * 100) : 10,
      landingCost: r2(n(b.PurRateIncTax) || pur * (1 + pg / 100)), batchCount: count.get(pid) || 0,
    });
  }
  console.log(`  batches: ${batches.length} (${withStock} with stock) · products updated: ${latest.size}`);

  // ---------------------------------------------------------------- suppliers (sundry creditors)
  const sup = sheet("FAPAR").filter((r) => s(r.LDG_CODE) === "11");
  const supName = new Map();
  for (const r of sup) {
    const code = s(r.PARTY_CODE), name = s(r.PARTY_NAME);
    supName.set(code, name);
    const bal = n(r.CURR_BAL);
    put(db.doc(`suppliers/${code}`), {
      name, nameLower: name.toLowerCase(), code,
      address: [r.ADDRESS_1, r.ADDRESS_2, r.ADDRESS_3].map(s).filter(Boolean).join(", "), city: title(r.CITY), state: s(r.STATE),
      mobile: s(r.SMS_MOBILENO) || s(r.PHONE_NO), email: s(r.EMAIL_ID), contactPerson: s(r.CONTACTPER),
      gstNo: s(r.GSTInNumber), panNo: s(r.I_TAX_NO), dlNo1: s(r.DLNO1), dlNo2: s(r.DLNO2),
      outstanding: r2(s(r.CC_DD) === "C" ? bal : -bal), dueDays: n(r.DUE_DAYS),
      active: true, source: "NeoSoft FAPAR 11", updatedAt: FieldValue.serverTimestamp(),
    });
  }
  console.log(`  suppliers: ${sup.length}`);

  // ---------------------------------------------------------------- purchase bills
  const lines = new Map();
  for (const l of sheet("FAPUR")) {
    const k = n(l.BillID);
    if (!lines.has(k)) lines.set(k, []);
    lines.get(k).push(l);
  }
  let bills = 0;
  for (const h of sheet("FAPURCOD")) {
    if (n(h.IsDeleted)) continue;
    const ls = (lines.get(n(h.ID)) || []).sort((a, b) => n(a.SrNo) - n(b.SrNo));
    if (!ls.length) continue;
    const items = ls.map((l) => {
      // NeoSoft stores QUANTITY = billed qty + FREE_QNTY.
      const paidQty = n(l.QUANTITY) - n(l.FREE_QNTY);
      const freeQty = n(l.FREE_QNTY);
      const gross = paidQty * n(l.RATE), disc = n(l.DISC_AMT);
      const taxable = l.NETT_SALE != null ? n(l.NETT_SALE) : gross - disc;
      const exp = expiry(l.EXP_DATE);
      const d1 = n(l.DISC_TAKA1), d2 = n(l.DISC_TAKA2);
      const discPct = d1 && d2 ? r2(100 - ((100 - d1) * (100 - d2)) / 100) : r2(d1 + d2);
      return {
        productId: s(l.PRD_CODE), productName: prodName.get(s(l.PRD_CODE)) || s(l.PRD_CODE), packing: s(l.PACKING),
        batchNo: s(l.BATCH_NO), expiry: exp ? `${String(exp.getUTCMonth() + 1).padStart(2, "0")}/${exp.getUTCFullYear()}` : s(l.EXP_DATE),
        qty: paidQty, free: freeQty, rate: n(l.RATE), mrp: n(l.MRP_RATE), discPct,
        gstPct: n(l.STAX_TAKA1) + n(l.STAX_TAKA2), gross: r2(gross), discount: r2(disc), taxable: r2(taxable),
        gst: r2(n(l.STAX_AMT)), amount: r2(taxable + n(l.STAX_AMT)),
      };
    });
    const code = s(h.PARTY_CODE);
    const pSerial = n(h.BILL_DATE) || n(h.INV_DATE);
    const pDk = pSerial > 0 ? new Date(Math.round((Math.floor(pSerial) - 25569) * 864e5)).toISOString().slice(0, 10) : "";
    const pFy = pDk ? (() => { const y = Number(pDk.slice(0, 4)), m = Number(pDk.slice(5, 7)); const sy = m >= 4 ? y : y - 1; return `FY${sy}-${String(sy + 1).slice(-2)}`; })() : "";
    put(db.doc(`purchases/pur-${n(h.ID)}`), {
      supplierId: code, supplierName: supName.get(code) || s(h.PARTY_NAME), billNo: s(h.BILL_NO), pvNo: n(h.PVNo),
      billDate: ts(serialToDate(pSerial)), dateKey: pDk, fyCode: pFy, items, productIds: [...new Set(items.map((i) => i.productId))],
      gross: r2(n(h.GROSS_AMT)), discount: r2(n(h.DISC_AMT)), taxable: r2(n(h.AMOUNT) - n(h.DISC_AMT)), gst: r2(n(h.STAX_AMT)),
      roundOff: r2(n(h.ROUND_OFF)), total: r2(n(h.NET_AMT)), remarks: s(h.NARRATION), source: "NeoSoft FAPURCOD", priceAlerts: 0,
      createdAt: ts(serialToDate(n(h.CreatedAt) || n(h.INV_DATE))),
    });
    bills++;
  }
  console.log(`  purchase bills: ${bills}`);

  // ---------------------------------------------------------------- expense categories
  const cats = ["Doctor activity", "Doctor CUT", "Donation", "Interest", "Office expense", "Salary", "Transport"];
  cats.forEach((c, i) => put(db.doc(`expenseCategories/${slug(c)}`), { name: c, order: i + 1, active: true }));

  // ---------------------------------------------------------------- invoice settings (only fills missing fields)
  const comp = sheet("COMP")[0] || {};
  const cur = (await db.doc("settings/invoice").get()).data() || {};
  const def = {
    companyName: s(comp.COMP_NAME), tagline: "Healing hands, caring hearts.",
    address: [comp.COMP_ADD1, comp.COMP_ADD2, comp.COMP_ADD3].map(s).filter(Boolean).join(", ") || "A-8,KAMALPARK SOCIETY-2,KAPODRA,VARACHHA ROAD,SURAT",
    phone: s(comp.COMP_TELE1), email: s(comp.COMP_EMAIL).toLowerCase(), gstNo: s(comp.GSTInNumber), stateCode: s(comp.StateCode),
    dlNo: [comp.COMP_DLNO1, comp.COMP_DLNO2].map(s).filter(Boolean).join(", "),
    bankName: s(comp.BANK_NAME), bankAccount: s(comp.BANK_ACNO), ifsc: s(comp.RTGS_NO), branch: "Hirabaug",
    jurisdiction: s(comp.JURI_CITY) || "Surat", interestPct: 24,
    terms: "Goods once sold will not be taken back or exchanged.\nBills not paid by the due date will attract 24% interest.\nAll disputes subject to Surat jurisdiction only.",
  };
  put(db.doc("settings/invoice"), Object.fromEntries(Object.entries(def).filter(([k]) => cur[k] === undefined || cur[k] === "")));

  // ---------------------------------------------------------------- invoice line details for printing
  if (patchInvoices) {
    const hsn = new Map(sheet("PRODHEAD").map((p) => [s(p.PRD_CODE), { hsn: s(p.HSN_CODE), mfg: s(p.MFG_NAME) }]));
    const byBillId = new Map();
    for (const l of sheet("FAINV")) {
      const k = s(l.BillID) || `${s(l.BOOK_CODE)}|${s(l.INVOICE_NO)}`;
      if (!byBillId.has(k)) byBillId.set(k, []);
      byBillId.get(k).push(l);
    }
    const ordersById = new Map((await db.collection("orders").get()).docs.map((d) => [d.id, d]));
    let patched = 0;
    for (const h of sheet("FAINVCOD")) {
      if (n(h.IsDeleted)) continue;
      const ls = (byBillId.get(s(h.ID)) || byBillId.get(`${s(h.BOOK_CODE)}|${s(h.INVOICE_NO)}`) || []).sort((a, b) => n(a.SrNo) - n(b.SrNo));
      if (!ls.length) continue;
      const docId = `inv-${s(h.BOOK_CODE)}-${s(h.INVOICE_NO)}`;
      const snap = ordersById.get(docId);
      if (!snap) continue;
      const items = (snap.data().items || []).map((it, i) => {
        const l = ls[i] || {};
        const e = expiry(l.EXP_DATE);
        return { ...it, mrp: n(l.MRP_RATE), expiry: e ? `${String(e.getUTCMonth() + 1).padStart(2, "0")}/${String(e.getUTCFullYear()).slice(2)}` : s(l.EXP_DATE), ...(hsn.get(s(it.productId)) || {}) };
      });
      writes++;
      if (!dryRun) writer.update(snap.ref, { items });
      patched++;
    }
    console.log(`  invoices patched: ${patched}`);
  }

  await writer.close();
  console.log(`${dryRun ? "[dry-run] " : ""}done — ${writes} writes`);
})().catch((e) => { console.error(e); process.exit(1); });
