/**
 * Imports a NeoSoft company database export (e.g. MEDI202627.xlsx) into Firestore.
 *
 *   $env:GOOGLE_APPLICATION_CREDENTIALS="..\..\secret\neosoftmedicalinventory-firebase.json"
 *   node import_company.js [--excel ..\..\MEDI202627.xlsx] [--keep-demo] [--dry-run]
 *
 * Idempotent: documents are keyed by NeoSoft codes, so re-running updates in place.
 *
 * Mapping
 *   AREAMST TYPE=AM  → areas/{AREA_CODE}
 *   AREAMST TYPE=SM  → users/sm-{CODE}           (salesman profile; a login can later be created with uid sm-{CODE})
 *   AREAMST TYPE=DR  → doctors/{DR_CODE}         (area + related party derived from DrCommisionMaster)
 *   AREAMST TYPE=CM  → productCategories/{slug}
 *   PRODHEAD + FAPRD → products/{PRD_CODE}        (rates from the latest batch: MRP, PTR=RETAILRATE, Net=NET_RATE, PTS=SALES_RATE)
 *   FAPAR (LDG 07)   → parties/{PARTY_CODE}       (outstanding = CURR_BAL, D = receivable)
 *   FAINVCOD + FAINV → orders/inv-{BOOK}-{NO}     (status billed; sales returns as negative)
 *   FAINV            → partyProductHistory         (last 5 purchases per party+product)
 *   FACB (receipts)  → payments/cb-{ID}            (history only; outstanding already net in CURR_BAL)
 *   DrCommisionMaster→ doctorCommissions/{ID}      (doctor × party × product %)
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
const keepDemo = !!arg("keep-demo", false);
const dryRun = !!arg("dry-run", false);

initializeApp();
const db = getFirestore();

// ------------------------------------------------------------------ helpers
const s = (v) => (v == null ? "" : String(v).trim());
const n = (v) => (typeof v === "number" ? v : Number(v) || 0);
const r2 = (x) => Math.round(x * 100) / 100;
const slug = (v) => s(v).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
const IST = 5.5 * 3600e3;
/** Excel serial (IST wall clock) → real instant. */
const serialToDate = (v) => (typeof v === "number" && v > 0 ? new Date(Math.round((v - 25569) * 864e5) - IST) : null);
const serialDayKey = (v) => new Date(Math.round((Math.floor(v) - 25569) * 864e5)).toISOString().slice(0, 10);
const ts = (d) => (d ? Timestamp.fromDate(d) : null);
/** "HARDIK-9712021820" → { name: "Hardik", mobile: "9712021820" } */
function splitSalesman(raw) {
  const t = s(raw);
  const mobile = (t.match(/[6-9]\d{9}/) || [""])[0];
  const name = t.replace(mobile, "").replace(/[-\s]+$/, "").trim() || t;
  return { name: name.charAt(0) + name.slice(1).toLowerCase(), mobile };
}
const title = (t) => s(t).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

console.log(`Reading ${excelPath} …`);
const wb = XLSX.readFile(excelPath, { dense: true });
const sheet = (name) => (wb.Sheets[name] ? XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: null }) : []);

const writer = db.bulkWriter();
let writes = 0;
const put = (ref, data) => {
  writes++;
  if (!dryRun) writer.set(ref, data, { merge: true });
};
const del = (ref) => {
  writes++;
  if (!dryRun) writer.delete(ref);
};

(async () => {
  const areamst = sheet("AREAMST");

  // ---------------------------------------------------------------- areas
  const targets = { BOTAD: 50, GADHADA: 5, VINCHHIYA: 15, PALIYAD: 10 }; // from the requirement notes
  const areas = areamst.filter((r) => r.TYPE === "AM" && s(r.PRD_NAME) && s(r.PRD_NAME) !== "AREA NAME");
  const areaName = new Map(areas.map((r) => [s(r.PRD_CODE), title(r.PRD_NAME)]));
  for (const r of areas) {
    const name = title(r.PRD_NAME);
    put(db.doc(`areas/${s(r.PRD_CODE)}`), { name, nameLower: name.toLowerCase(), code: s(r.PRD_CODE), targetDoctors: targets[s(r.PRD_NAME).toUpperCase()] || 0, active: true, source: "NeoSoft AREAMST" });
  }
  // Seeded note-areas that now exist for real → remove the duplicates (keep Vinchhiya / Paliyad which are not in NeoSoft yet).
  const realNames = new Set(areas.map((r) => s(r.PRD_NAME).toUpperCase()));
  for (const id of ["botad", "gadhada", "vinchhiya", "paliyad"]) if (realNames.has(id.toUpperCase())) del(db.doc(`areas/${id}`));
  console.log(`  areas: ${areas.length}`);

  // ---------------------------------------------------------------- salesmen → user profiles
  const existingUsers = new Map((await db.collection("users").get()).docs.map((d) => [d.id, d.data() || {}]));
  const salesmen = areamst.filter((r) => r.TYPE === "SM");
  const smName = new Map();
  for (const r of salesmen) {
    const code = s(r.PRD_CODE);
    const { name, mobile } = splitSalesman(r.PRD_NAME);
    smName.set(code, name);
    const docId = `sm-${code}`;
    const prev = existingUsers.get(docId);
    if (prev && (prev.hasLogin === true || s(prev.email))) {
      // Preserve active Auth login fields (email, hasLogin, areaIds, username, role).
      put(db.doc(`users/${docId}`), {
        salesmanCode: code,
        mobile: s(prev.mobile) || mobile,
        companyList: Array.isArray(prev.companyList) && prev.companyList.length ? prev.companyList : ["MEDI202627"],
        source: "NeoSoft AREAMST SM",
      });
    } else {
      put(db.doc(`users/${docId}`), {
        name, username: slug(name).replace(/-/g, ""), email: "", mobile, role: "mr",
        salesmanCode: code, hasLogin: false, areaIds: [], companyList: ["MEDI202627"], active: true, source: "NeoSoft AREAMST SM",
      });
    }
  }
  const mrOf = (code) => (s(code) ? { mrId: `sm-${s(code)}`, mrName: smName.get(s(code)) || s(code) } : { mrId: "", mrName: "" });
  console.log(`  salesmen: ${salesmen.length}`);

  // ---------------------------------------------------------------- categories
  const cats = areamst.filter((r) => r.TYPE === "CM");
  const catName = new Map(cats.map((r) => [s(r.PRD_CODE), title(r.PRD_NAME)]));
  for (const [, name] of catName) put(db.doc(`productCategories/${slug(name)}`), { name });

  // ---------------------------------------------------------------- products (PRODHEAD + latest FAPRD batch)
  const batches = sheet("FAPRD");
  const latest = new Map();
  for (const b of batches) {
    const cur = latest.get(s(b.PRD_CODE));
    if (!cur || n(b.ID) > n(cur.ID)) latest.set(s(b.PRD_CODE), b);
  }
  const prodName = new Map();
  const prodGst = new Map();
  for (const p of sheet("PRODHEAD")) {
    const code = s(p.PRD_CODE);
    const b = latest.get(code) || {};
    const gst = n(p.STAX_TAKA) + n(p.SSCHG_TAKA);
    prodName.set(code, s(p.PRD_NAME));
    prodGst.set(code, gst);
    put(db.doc(`products/${code}`), {
      name: s(p.PRD_NAME), nameLower: s(p.PRD_NAME).toLowerCase(), code,
      company: s(p.MFG_NAME), packing: s(p.PACKING), hsn: s(p.HSN_CODE),
      category: catName.get(s(p.Category) || s(p.PrdCategory)) || "",
      mrp: n(b.MRP_RATE), ptr: n(b.RETAILRATE), netRate: n(b.NET_RATE), pts: n(b.SALES_RATE),
      gstPct: gst, stock: Math.round(n(p.CLOS_STOCK)),
      batchNo: s(b.BATCH_NO), expiry: s(b.EXP_DATE), drugName: s(b.DRUG_NAME),
      active: true, source: "NeoSoft PRODHEAD/FAPRD", updatedAt: FieldValue.serverTimestamp(),
    });
  }
  console.log(`  products: ${prodName.size} (rates from ${latest.size} latest batches)`);

  // ---------------------------------------------------------------- parties (sundry debtors)
  const parties = sheet("FAPAR").filter((r) => s(r.LDG_CODE) === "07");
  const jfByParty = new Map();
  for (const r of sheet("FAJF")) {
    const code = s(r.PARTY_CODE);
    if (!code) continue;
    jfByParty.set(code, (jfByParty.get(code) || 0) + n(r.AMOUNT) * (s(r.C_D) === "C" ? -1 : 1));
  }
  const partyInfo = new Map();
  const rateMap = { N: "net", R: "retail", S: "retail" };
  for (const r of parties) {
    const code = s(r.PARTY_CODE);
    const name = s(r.PARTY_NAME);
    const areaId = s(r.AREA_CODE);
    const mr = mrOf(r.SALESMAN_CODE);
    const openingBalance = r2(n(r.OPEN_BAL) * (s(r.C_D) === "C" ? -1 : 1));
    const journalAdjustment = r2(jfByParty.get(code) || 0);
    const outstanding = r2(n(r.CURR_BAL) * (s(r.CC_DD) === "C" ? -1 : 1));
    const partyType = /^DR[ .]/i.test(name) ? "Doctor" : /HOSP/i.test(name) ? "Hospital" : "Medical";
    const info = { name, areaId, areaName: areaName.get(areaId) || title(r.AREA_NAME), rateType: rateMap[s(r.RateType)] || "net", ...mr };
    partyInfo.set(code, info);
    put(db.doc(`parties/${code}`), {
      name, nameLower: name.toLowerCase(), code,
      contactPerson: s(r.CONTACTPER), mobile: s(r.SMS_MOBILENO) || s(r.PHONE_NO), email: s(r.EMAIL_ID),
      address: [r.ADDRESS_1, r.ADDRESS_2, r.ADDRESS_3, r.CITY].map(s).filter(Boolean).join(", "),
      areaId, areaName: info.areaName,
      discountPct: n(r.DISC_TAKA), gstNo: s(r.GSTInNumber), panNo: s(r.I_TAX_NO), dlNo1: s(r.DLNO1), dlNo2: s(r.DLNO2),
      rateType: info.rateType, neoRateType: s(r.RateType), partyType,
      relatedDoctorId: "", relatedDoctorName: "",
      ...mr, openingBalance, journalAdjustment, outstanding, creditLimit: n(r.CreditLimit), dueDays: n(r.DUE_DAYS),
      active: !(n(r.IsDelete) || n(r.IsHide)), billStop: !!n(r.BillStop),
      source: "NeoSoft FAPAR", createdBy: "import", updatedAt: FieldValue.serverTimestamp(),
    });
  }
  console.log(`  parties: ${parties.length}, receivable ₹${r2(parties.filter((r) => s(r.CC_DD) !== "C").reduce((a, r) => a + n(r.CURR_BAL), 0))}`);

  // ---------------------------------------------------------------- doctors + commission rules
  const comm = sheet("DrCommisionMaster");
  const byDr = new Map();
  for (const c of comm) {
    const dr = s(c.DrCode);
    if (!byDr.has(dr)) byDr.set(dr, { parties: new Map(), pcts: new Map() });
    const e = byDr.get(dr);
    e.parties.set(s(c.PartyCode), (e.parties.get(s(c.PartyCode)) || 0) + 1);
    e.pcts.set(n(c.Percentage), (e.pcts.get(n(c.Percentage)) || 0) + 1);
    put(db.doc(`doctorCommissions/${s(c.ID)}`), { drCode: dr, partyId: s(c.PartyCode), productId: s(c.PrdCode), pct: n(c.Percentage) });
  }
  const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const doctors = areamst.filter((r) => r.TYPE === "DR");
  const drName = new Map();
  for (const r of doctors) {
    const code = s(r.PRD_CODE);
    const name = title(r.PRD_NAME).replace(/^Dr\.?\s*/i, "Dr. ");
    drName.set(code, name);
    const e = byDr.get(code);
    const partyId = e ? top(e.parties) : "";
    const p = partyInfo.get(partyId);
    put(db.doc(`doctors/${code}`), {
      name, nameLower: name.toLowerCase(), code,
      areaId: p?.areaId || "", areaName: p?.areaName || "",
      relatedPartyId: p ? partyId : "", relatedPartyName: p?.name || "",
      commissionPct: e ? n(top(e.pcts)) : 0,
      active: !n(r.IsDelete), createdBy: "import", source: "NeoSoft AREAMST DR", updatedAt: FieldValue.serverTimestamp(),
    });
    if (p) put(db.doc(`parties/${partyId}`), { relatedDoctorId: code, relatedDoctorName: name });
  }
  for (const c of comm) put(db.doc(`doctorCommissions/${s(c.ID)}`), { doctorName: drName.get(s(c.DrCode)) || "" });
  console.log(`  doctors: ${doctors.length}, commission rules: ${comm.length}`);

  // ---------------------------------------------------------------- invoices → orders
  const fyCodeFromDayKey = (dk) => {
    const y = Number(dk.slice(0, 4)), m = Number(dk.slice(5, 7));
    const sy = m >= 4 ? y : y - 1;
    return `FY${sy}-${String(sy + 1).slice(-2)}`;
  };
  const linesByBillId = new Map();
  for (const l of sheet("FAINV")) {
    const k = s(l.BillID) || `${s(l.BOOK_CODE)}|${s(l.INVOICE_NO)}`;
    if (!linesByBillId.has(k)) linesByBillId.set(k, []);
    linesByBillId.get(k).push(l);
  }
  const hist = new Map(); // party|product → entries
  const lastOrder = new Map(); // party → {date,total}
  let invCount = 0, retCount = 0, skipped = 0;
  for (const h of sheet("FAINVCOD")) {
    if (n(h.IsDeleted)) { skipped++; continue; }
    const book = s(h.BOOK_CODE);
    const isReturn = book === "SLRETACCT";
    const sign = isReturn ? -1 : 1;
    const party = partyInfo.get(s(h.PARTY_CODE));
    const lines = (linesByBillId.get(s(h.ID)) || linesByBillId.get(`${book}|${s(h.INVOICE_NO)}`) || []).sort((a, b) => n(a.SrNo) - n(b.SrNo));
    if (!lines.length) { skipped++; continue; }
    const created = serialToDate(n(h.CreatedAt) || n(h.INV_DATE));
    const dateKey = serialDayKey(n(h.INV_DATE));
    const id = `inv-${book}-${s(h.INVOICE_NO)}`;
    const items = lines.map((l) => {
      // NeoSoft stores QUANTITY = billed qty + FREE_QNTY; AMOUNT = billed qty * RATE.
      const totalQty = n(l.QUANTITY);
      const freeQty = n(l.FREE_QNTY);
      const paidQty = totalQty - freeQty;
      const gross = paidQty * n(l.RATE);
      const taxable = l.NETT_SALE != null ? n(l.NETT_SALE) : gross - n(l.DISC_AMT);
      const d1 = n(l.DISC_TAKA1), d2 = n(l.DISC_TAKA2);
      const discPct = d1 && d2 ? r2(100 - ((100 - d1) * (100 - d2)) / 100) : r2(d1 + d2);
      return {
        productId: s(l.PRD_CODE), productName: prodName.get(s(l.PRD_CODE)) || s(l.PRD_CODE), packing: s(l.PACKING),
        qty: sign * paidQty, free: sign * freeQty, rate: n(l.RATE), discPct, discount: r2(sign * n(l.DISC_AMT)),
        gstPct: n(l.STAX_TAKA1) + n(l.STAX_TAKA2), taxable: r2(sign * taxable), gst: r2(sign * n(l.STAX_AMT)),
        amount: r2(sign * (taxable + n(l.STAX_AMT))), batchNo: s(l.BATCH_NO), drCode: s(l.DR_CODE),
      };
    });
    const mr = mrOf(h.SALESMAN_CODE || lines[0].SALESMAN_CODE);
    const total = r2(sign * n(h.NET_AMT));
    put(db.doc(`orders/${id}`), {
      orderNo: n(h.INVOICE_NO), billNo: `${s(h.BillPrefix)}${s(h.INVOICE_NO)}`, bookCode: book, isReturn,
      partyId: s(h.PARTY_CODE), partyName: party?.name || s(h.PARTY_NAME), areaName: party?.areaName || "",
      ...mr, rateType: party?.rateType || "net",
      items, productIds: [...new Set(items.map((i) => i.productId))],
      subTotal: r2(sign * n(h.GROSS_AMT)), discount: r2(sign * n(h.DISC_AMT)), gst: r2(sign * n(h.STAX_AMT)),
      roundOff: r2(sign * n(h.ROUND_OFF)), total,
      status: "billed", remarks: isReturn ? "Sales return" : "", dateKey, monthKey: dateKey.slice(0, 7), fyCode: fyCodeFromDayKey(dateKey),
      createdAt: ts(created), source: "NeoSoft invoice",
    });
    isReturn ? retCount++ : invCount++;
    if (isReturn) continue;
    const lo = lastOrder.get(s(h.PARTY_CODE));
    if (!lo || created > lo.date) lastOrder.set(s(h.PARTY_CODE), { date: created, total });
    for (const it of items) {
      const k = `${s(h.PARTY_CODE)}|${it.productId}`;
      if (!hist.has(k)) hist.set(k, []);
      hist.get(k).push({ orderId: id, orderNo: n(h.INVOICE_NO), date: created, qty: it.qty, free: it.free, rate: it.rate, productName: it.productName });
    }
  }
  for (const [code, lo] of lastOrder) if (partyInfo.has(code)) put(db.doc(`parties/${code}`), { lastOrderAt: ts(lo.date), lastOrderTotal: lo.total });
  for (const [k, list] of hist) {
    const [partyId, productId] = k.split("|");
    list.sort((a, b) => b.date - a.date);
    const entries = list.slice(0, 5).map(({ productName, date, ...e }) => ({ ...e, date: ts(date) }));
    put(db.doc(`partyProductHistory/${partyId}_${productId}`), { partyId, productId, productName: list[0].productName, lastDate: entries[0].date, entries });
  }
  console.log(`  invoices: ${invCount}, sales returns: ${retCount}, skipped (no lines): ${skipped}, product-history docs: ${hist.size}`);

  // ---------------------------------------------------------------- receipts → payments (history)
  let pay = 0;
  for (const r of sheet("FACB")) {
    if (s(r.TRANSACTION_TYPE) !== "R" || s(r.C_D) !== "D" || !partyInfo.has(s(r.PARTY_CODE))) continue;
    const p = partyInfo.get(s(r.PARTY_CODE));
    const pSerial = n(r.VOUCH_DATE) || n(r.INV_DATE);
    const pDateKey = serialDayKey(pSerial);
    put(db.doc(`payments/cb-${s(r.ID)}`), {
      partyId: s(r.PARTY_CODE), partyName: p.name, amount: n(r.AMOUNT),
      mode: s(r.CB_CODE) === "CS" ? "Cash" : "Bank", reference: s(r.CHEQUE_NO) || s(r.NARRATION).slice(0, 80),
      date: ts(serialToDate(pSerial)), dateKey: pDateKey, fyCode: fyCodeFromDayKey(pDateKey),
      mrId: p.mrId, mrName: p.mrName, source: "NeoSoft FACB",
    });
    pay++;
  }
  console.log(`  receipts: ${pay}`);

  // ---------------------------------------------------------------- remove demo data
  if (!keepDemo) {
    const demo = [];
    for (const col of ["products", "doctors", "parties"]) {
      const snap = await db.collection(col).get();
      snap.docs.filter((d) => d.id.startsWith("demo-") || (col === "products" && !d.data().source)).forEach((d) => demo.push(d.ref));
    }
    demo.forEach(del);
    console.log(`  demo docs removed: ${demo.length}`);
  }

  // App-placed orders get their own number range, clear of NeoSoft invoice numbers.
  const counter = await db.doc("counters/orders").get();
  if (!counter.exists || n(counter.data().next) < 100001) put(db.doc("counters/orders"), { next: 100001 });

  if (!dryRun) await writer.close();
  console.log(`${dryRun ? "[dry-run] " : ""}Done — ${writes} writes.`);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
