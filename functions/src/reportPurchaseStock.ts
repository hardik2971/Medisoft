import { num, round2, str } from "./common";
import {
  byIdMap,
  fmtDmy,
  inc,
  loadBatches,
  loadCompanySettings,
  loadOrdersAll,
  loadProducts,
  loadPurchases,
  loadSampleIssues,
  loadSuppliers,
  ReportParams,
  ReportResult,
  ReportRow,
  Row,
  SOLD_STATUSES,
  splitGst,
  tsToMs,
} from "./reportUtils";

/** #8 Partywise Purchase Report [Only Admin]. */
export async function reportPurchaseParty(p: ReportParams): Promise<ReportResult> {
  const [purchases, suppliers, company] = await Promise.all([
    loadPurchases(p.from, p.to),
    loadSuppliers(),
    loadCompanySettings(),
  ]);
  const supMap = byIdMap(suppliers);
  const compState = str(company.stateCode) || "24";

  const bills = purchases
    .filter((b) => !b.isReturn && (!p.supplierId || b.supplierId === p.supplierId))
    .sort((a, b) => tsToMs(a.billDate) - tsToMs(b.billDate));

  const rows: ReportRow[] = [];
  const bySup = new Map<string, number>();
  let gAmt = 0, gDisc = 0, gGross = 0, gCgst = 0, gSgst = 0, gIgst = 0, gGst = 0, gOther = 0, gNet = 0;

  bills.forEach((b, i) => {
    const sup = supMap.get(str(b.supplierId));
    const gstin = str(sup?.gstNo);
    const gross = round2(num(b.taxable, num(b.gross) - num(b.discount)));
    const disc = round2(num(b.discount));
    const totAmt = round2(num(b.gross, gross + disc));
    const gst = round2(num(b.gst));
    const sp = splitGst(gross, gst, gstin, compState);
    const net = round2(num(b.total));
    const raw = num(b.rawTotal, gross + gst);
    const other = round2(b.roundOff ? net - raw : 0);

    gAmt += totAmt; gDisc += disc; gGross += gross;
    gCgst += sp.cgst; gSgst += sp.sgst; gIgst += sp.igst; gGst += gst; gOther += other; gNet += net;
    inc(bySup, str(b.supplierName), net);

    rows.push({
      _kind: "row",
      srNo: i + 1,
      billDate: fmtDmy(b.billDate),
      invNo: str(b.billNo),
      partyName: str(b.supplierName),
      gstin: gstin || "—",
      totAmt,
      totDiscAmt: disc,
      totGrossAmt: gross,
      totCgst: sp.cgst,
      totSgst: sp.sgst,
      totIgst: sp.igst,
      totGst: gst,
      other,
      netAmt: net,
    });
  });

  rows.push({
    _kind: "grand",
    partyName: `Grand Total (${bills.length} bills)`,
    totAmt: round2(gAmt),
    totDiscAmt: round2(gDisc),
    totGrossAmt: round2(gGross),
    totCgst: round2(gCgst),
    totSgst: round2(gSgst),
    totIgst: round2(gIgst),
    totGst: round2(gGst),
    other: round2(gOther),
    netAmt: round2(gNet),
  });

  return {
    columns: [
      { key: "srNo", label: "Sr No", type: "qty", align: "right" },
      { key: "billDate", label: "Bill Date" },
      { key: "invNo", label: "Inv No" },
      { key: "partyName", label: "Party Name" },
      { key: "gstin", label: "GSTIN" },
      { key: "totAmt", label: "Tot Amt", type: "money", align: "right" },
      { key: "totDiscAmt", label: "Tot Disc Amt", type: "money", align: "right" },
      { key: "totGrossAmt", label: "Tot Gross Amt", type: "money", align: "right" },
      { key: "totCgst", label: "Tot CGST", type: "money", align: "right" },
      { key: "totSgst", label: "Tot SGST", type: "money", align: "right" },
      { key: "totIgst", label: "Tot IGST", type: "money", align: "right" },
      { key: "totGst", label: "Tot GST", type: "money", align: "right" },
      { key: "other", label: "Other", type: "money", align: "right" },
      { key: "netAmt", label: "Net Amt", type: "money", align: "right" },
    ],
    rows,
    chart: [...bySup.entries()].map(([label, value]) => ({ label, value: round2(value) })).sort((a, b) => b.value - a.value).slice(0, 12),
    summary: [
      { label: "Purchase Bills", value: bills.length, type: "qty" },
      { label: "Taxable Purchase", value: round2(gGross), type: "money" },
      { label: "Total GST (ITC)", value: round2(gGst), type: "money" },
      { label: "Net Payable", value: round2(gNet), type: "money" },
    ],
  };
}

/** #9 Party + Product wise Purchase Report [Only Admin]. */
export async function reportPurchaseProdParty(p: ReportParams): Promise<ReportResult> {
  const [purchases, prodList] = await Promise.all([loadPurchases(p.from, p.to), loadProducts()]);
  const prods = byIdMap(prodList);
  const bills = purchases
    .filter((b) => !b.isReturn && (!p.supplierId || b.supplierId === p.supplierId))
    .sort((a, b) => str(a.supplierName).localeCompare(str(b.supplierName)) || tsToMs(a.billDate) - tsToMs(b.billDate));

  const bySup = new Map<string, Row[]>();
  for (const b of bills) {
    const k = str(b.supplierName) || "Unknown Supplier";
    const arr = bySup.get(k) ?? [];
    arr.push(b);
    bySup.set(k, arr);
  }

  const rows: ReportRow[] = [];
  const chart: Array<{ label: string; value: number }> = [];
  let gQty = 0, gFree = 0, gGross = 0, gGst = 0, gNet = 0;

  for (const [supName, list] of bySup.entries()) {
    rows.push({ _kind: "group", _groupTitle: supName });
    let sQty = 0, sFree = 0, sGross = 0, sGst = 0, sNet = 0;
    for (const b of list) {
      for (const it of (b.items ?? []) as Array<Record<string, unknown>>) {
        const pid = str(it.productId);
        if (p.productId && pid !== p.productId) continue;
        const mfg = str(it.mfg || prods.get(pid)?.company);
        if (p.manufacturer && mfg !== p.manufacturer) continue;
        const qty = num(it.qty);
        const free = num(it.free);
        const rate = round2(num(it.purchaseRate ?? it.rate));
        const gross = round2(num(it.taxable, qty * rate - num(it.discount)));
        const gst = round2(num(it.gst));
        const net = round2(num(it.amount, gross + gst));
        sQty += qty; sFree += free; sGross += gross; sGst += gst; sNet += net;
        rows.push({
          _kind: "row",
          billDate: fmtDmy(b.billDate),
          invNo: str(b.billNo),
          supplierName: supName,
          productName: str(it.productName),
          batchNo: str(it.batchNo) || "—",
          expiry: str(it.expiry) || "—",
          qty,
          free,
          rate,
          grossAmt: gross,
          gstAmt: gst,
          netAmt: net,
        });
      }
    }
    if (sQty > 0 || sNet > 0) {
      gQty += sQty; gFree += sFree; gGross += sGross; gGst += sGst; gNet += sNet;
      chart.push({ label: supName, value: round2(sNet) });
      rows.push({
        _kind: "subtotal",
        productName: `${supName} Total`,
        qty: sQty,
        free: sFree,
        grossAmt: round2(sGross),
        gstAmt: round2(sGst),
        netAmt: round2(sNet),
      });
    }
  }
  rows.push({
    _kind: "grand",
    productName: "Grand Total",
    qty: gQty,
    free: gFree,
    grossAmt: round2(gGross),
    gstAmt: round2(gGst),
    netAmt: round2(gNet),
  });

  return {
    columns: [
      { key: "billDate", label: "Bill Date" },
      { key: "invNo", label: "Inv No" },
      { key: "productName", label: "Product Name" },
      { key: "batchNo", label: "Batch No" },
      { key: "expiry", label: "Exp" },
      { key: "qty", label: "Qty", type: "qty", align: "right" },
      { key: "free", label: "Free", type: "qty", align: "right" },
      { key: "rate", label: "Pur Rate", type: "money", align: "right" },
      { key: "grossAmt", label: "Gross Amt", type: "money", align: "right" },
      { key: "gstAmt", label: "GST", type: "money", align: "right" },
      { key: "netAmt", label: "Net Amt", type: "money", align: "right" },
    ],
    rows,
    chart: chart.sort((a, b) => b.value - a.value).slice(0, 12),
    summary: [
      { label: "Suppliers", value: chart.length, type: "qty" },
      { label: "Purchased Units", value: gQty + gFree, type: "qty" },
      { label: "Taxable Purchase", value: round2(gGross), type: "money" },
      { label: "Net Total", value: round2(gNet), type: "money" },
    ],
  };
}

/** #10 Partywise Purchase Return Report [Only Admin]. */
export async function reportPurchaseReturnParty(p: ReportParams): Promise<ReportResult> {
  const [purchases, suppliers] = await Promise.all([loadPurchases(p.from, p.to), loadSuppliers()]);
  const supMap = byIdMap(suppliers);
  const rets = purchases
    .filter((b) => b.isReturn && (!p.supplierId || b.supplierId === p.supplierId))
    .sort((a, b) => tsToMs(a.billDate) - tsToMs(b.billDate));

  const byBook = new Map<string, Row[]>();
  for (const r of rets) {
    const book = r.returnType === "rate_diff" ? "RATE DIFFERENCE CN" : "PURCHASE RETURN ACCOUNT";
    const arr = byBook.get(book) ?? [];
    arr.push(r);
    byBook.set(book, arr);
  }

  const rows: ReportRow[] = [];
  let gAmt = 0, gGross = 0, gGst = 0, gNet = 0;

  for (const [book, list] of byBook.entries()) {
    rows.push({ _kind: "group", _groupTitle: `Book Name: ${book}` });
    let bAmt = 0, bGross = 0, bGst = 0, bNet = 0;
    for (const r of list) {
      const sup = supMap.get(str(r.supplierId));
      const gross = round2(Math.abs(num(r.taxable, num(r.gross))));
      const amt = round2(Math.abs(num(r.gross, gross)));
      const gst = round2(Math.abs(num(r.gst)));
      const net = round2(Math.abs(num(r.total)));
      bAmt += amt; bGross += gross; bGst += gst; bNet += net;
      rows.push({
        _kind: "row",
        billDate: fmtDmy(r.billDate),
        invNo: str(r.billNo),
        partyName: str(r.supplierName),
        returnType: str(r.returnType) || "damaged",
        state: str(sup?.state || sup?.city) || "Gujarat",
        gstin: str(sup?.gstNo) || "—",
        totAmt: amt,
        totGrossAmt: gross,
        totGst: gst,
        netAmt: net,
      });
    }
    gAmt += bAmt; gGross += bGross; gGst += bGst; gNet += bNet;
    rows.push({
      _kind: "subtotal",
      partyName: `${book} Total`,
      totAmt: round2(bAmt),
      totGrossAmt: round2(bGross),
      totGst: round2(bGst),
      netAmt: round2(bNet),
    });
  }
  rows.push({
    _kind: "grand",
    partyName: `Grand Total (${rets.length} returns)`,
    totAmt: round2(gAmt),
    totGrossAmt: round2(gGross),
    totGst: round2(gGst),
    netAmt: round2(gNet),
  });

  return {
    columns: [
      { key: "billDate", label: "Bill Date" },
      { key: "invNo", label: "Inv No" },
      { key: "partyName", label: "Party Name" },
      { key: "returnType", label: "Reason" },
      { key: "state", label: "State" },
      { key: "gstin", label: "GSTIN" },
      { key: "totAmt", label: "Tot Amt", type: "money", align: "right" },
      { key: "totGrossAmt", label: "Tot Gross Amt", type: "money", align: "right" },
      { key: "totGst", label: "Tot GST", type: "money", align: "right" },
      { key: "netAmt", label: "Net Amt", type: "money", align: "right" },
    ],
    rows,
    summary: [
      { label: "Purchase Returns", value: rets.length, type: "qty" },
      { label: "Gross Return", value: round2(gGross), type: "money" },
      { label: "GST Reversed", value: round2(gGst), type: "money" },
      { label: "Net Debit Note", value: round2(gNet), type: "money" },
    ],
  };
}

// =========================================================================
// #19 Stock Report & #20 Stock Report Batchwise (with 90d Non-Moving yellow)
// =========================================================================

interface StockMove {
  purchase: number;
  purReturn: number;
  sales: number;
  samples: number;
  salesRetNormal: number;
  expDmg: number;
  shortage: number;
}
const emptyMove = (): StockMove => ({ purchase: 0, purReturn: 0, sales: 0, samples: 0, salesRetNormal: 0, expDmg: 0, shortage: 0 });
const netSellableDelta = (m: StockMove) => m.purchase - m.purReturn - m.sales - m.samples + m.salesRetNormal - m.shortage;

export async function reportStockStatement(p: ReportParams, batchwise: boolean): Promise<ReportResult> {
  const fromMs = p.from.getTime();
  const toMs = p.to.getTime();
  const nonMovingCutoffMs = toMs - Math.max(1, num(p.inactiveDays, 90)) * 864e5;

  const [prodList, batchList, purchases, orders, sampleIssues] = await Promise.all([
    loadProducts(),
    loadBatches(),
    loadPurchases(),
    loadOrdersAll(),
    loadSampleIssues(),
  ]);
  const prods = byIdMap(prodList);

  const inRangeProd = new Map<string, StockMove>();
  const afterToProd = new Map<string, StockMove>();
  const inRangeBatch = new Map<string, StockMove>();
  const afterToBatch = new Map<string, StockMove>();
  const lastSoldProdMs = new Map<string, number>();

  const bump = (map: Map<string, StockMove>, key: string, field: keyof StockMove, val: number) => {
    if (!key || !val) return;
    const cur = map.get(key) ?? emptyMove();
    cur[field] += val;
    map.set(key, cur);
  };

  for (const pur of purchases) {
    const ms = tsToMs(pur.billDate ?? pur.createdAt);
    if (!ms || ms < fromMs) continue;
    const targetP = ms <= toMs ? inRangeProd : afterToProd;
    const targetB = ms <= toMs ? inRangeBatch : afterToBatch;
    for (const it of (pur.items ?? []) as Array<Record<string, unknown>>) {
      const pid = str(it.productId);
      const bKey = `${pid}__${str(it.batchNo).toUpperCase()}`;
      const q = Math.abs(num(it.qty)) + Math.abs(num(it.free));
      if (pur.isReturn) {
        if (str(pur.returnType) === "expired" || str(pur.returnType) === "damaged") {
          bump(targetP, pid, "purReturn", q);
          bump(targetB, bKey, "purReturn", q);
        } else {
          bump(targetP, pid, "purReturn", q);
          bump(targetB, bKey, "purReturn", q);
        }
      } else {
        bump(targetP, pid, "purchase", q);
        bump(targetB, bKey, "purchase", q);
      }
    }
  }

  for (const o of orders) {
    const ms = tsToMs(o.createdAt);
    if (!ms) continue;
    if (!o.isReturn && SOLD_STATUSES.has(str(o.status)) && ms <= toMs) {
      for (const it of (o.items ?? []) as Array<Record<string, unknown>>) {
        const pid = str(it.productId);
        if ((lastSoldProdMs.get(pid) ?? 0) < ms) lastSoldProdMs.set(pid, ms);
      }
    }
    if (ms < fromMs) continue;
    const targetP = ms <= toMs ? inRangeProd : afterToProd;
    const targetB = ms <= toMs ? inRangeBatch : afterToBatch;

    if (o.isReturn) {
      for (const it of (o.items ?? []) as Array<Record<string, unknown>>) {
        const pid = str(it.productId);
        const q = Math.abs(num(it.qty)) + Math.abs(num(it.free));
        const rt = str(it.returnType || o.returnType || "normal").toLowerCase();
        const bKey = `${pid}__${str(it.batchNo).toUpperCase()}`;
        if (rt === "normal") {
          bump(targetP, pid, "salesRetNormal", q);
          bump(targetB, bKey, "salesRetNormal", q);
        } else {
          bump(targetP, pid, "expDmg", q);
          bump(targetB, bKey, "expDmg", q);
        }
      }
    } else if (SOLD_STATUSES.has(str(o.status))) {
      for (const it of (o.items ?? []) as Array<Record<string, unknown>>) {
        const pid = str(it.productId);
        const totalOut = num(it.qty) + num(it.free);
        bump(targetP, pid, "sales", totalOut);
        const allocs = (it.alloc ?? []) as Array<Record<string, unknown>>;
        if (allocs.length) {
          for (const a of allocs) {
            const bKey = `${pid}__${str(a.batchNo).toUpperCase()}`;
            bump(targetB, bKey, "sales", num(a.qty));
          }
        } else if (it.batchNo) {
          const bKey = `${pid}__${str(it.batchNo).toUpperCase()}`;
          bump(targetB, bKey, "sales", totalOut);
        }
      }
    }
  }

  for (const sm of sampleIssues) {
    const ms = tsToMs(sm.date ?? sm.createdAt);
    if (!ms || ms < fromMs) continue;
    const targetP = ms <= toMs ? inRangeProd : afterToProd;
    const targetB = ms <= toMs ? inRangeBatch : afterToBatch;
    for (const it of (sm.items ?? []) as Array<Record<string, unknown>>) {
      const pid = str(it.productId);
      const q = Math.max(0, num(it.qty));
      bump(targetP, pid, "samples", q);
      const allocs = (it.alloc ?? []) as Array<Record<string, unknown>>;
      if (allocs.length) {
        for (const a of allocs) {
          const bKey = `${pid}__${str(a.batchNo).toUpperCase()}`;
          bump(targetB, bKey, "samples", num(a.qty));
        }
      } else if (it.batchNo) {
        const bKey = `${pid}__${str(it.batchNo).toUpperCase()}`;
        bump(targetB, bKey, "samples", q);
      }
    }
  }

  const rows: ReportRow[] = [];
  let gOpen = 0, gPur = 0, gTot = 0, gSale = 0, gSamp = 0, gRet = 0, gExp = 0, gShort = 0, gClose = 0, gVal = 0;
  let nonMovingCount = 0;
  const chartMfg = new Map<string, number>();

  if (batchwise) {
    const byMfg = new Map<string, Row[]>();
    for (const b of batchList) {
      const pid = str(b.productId);
      if (p.productId && pid !== p.productId) continue;
      const prod = prods.get(pid);
      if (!prod) continue;
      const mfg = str(prod.company) || "OTHER";
      if (p.manufacturer && mfg !== p.manufacturer) continue;
      const arr = byMfg.get(mfg) ?? [];
      arr.push({ ...b, _prodName: str(prod.name), _mfg: mfg, _rate: num(b.purchaseRate) || num(prod.purchaseRate) || num(prod.pts), _mrp: num(b.mrp) || num(prod.mrp) });
      byMfg.set(mfg, arr);
    }

    for (const [mfg, list] of [...byMfg.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      list.sort((a, b) => str(a._prodName).localeCompare(str(b._prodName)) || str(a.batchNo).localeCompare(str(b.batchNo)));
      let mOpen = 0, mPur = 0, mTot = 0, mSale = 0, mSamp = 0, mRet = 0, mExp = 0, mShort = 0, mClose = 0, mVal = 0;
      const groupRows: ReportRow[] = [];

      for (const b of list) {
        const pid = str(b.productId);
        const bKey = `${pid}__${str(b.batchNo).toUpperCase()}`;
        const curStock = num(b.stock);
        const after = afterToBatch.get(bKey) ?? emptyMove();
        const curAtTo = curStock - netSellableDelta(after);
        const inR = inRangeBatch.get(bKey) ?? emptyMove();
        const opening = curAtTo - netSellableDelta(inR);
        const totalAvail = opening + inR.purchase;
        const closing = curAtTo;
        const isNonMoving = (lastSoldProdMs.get(pid) ?? 0) < nonMovingCutoffMs && closing > 0;
        if (p.nonMovingOnly && !isNonMoving) continue;
        if (p.hideZeroStock && opening === 0 && inR.purchase === 0 && inR.sales === 0 && inR.samples === 0 && closing === 0) continue;

        const val = round2(Math.max(0, closing) * num(b._rate));
        if (isNonMoving) nonMovingCount++;
        mOpen += opening; mPur += inR.purchase; mTot += totalAvail; mSale += inR.sales; mSamp += inR.samples; mRet += inR.salesRetNormal; mExp += inR.expDmg; mShort += inR.purReturn; mClose += closing; mVal += val;

        groupRows.push({
          _kind: "row",
          ...(isNonMoving ? { _highlight: "yellow" as const } : {}),
          productName: str(b._prodName),
          mrp: round2(num(b._mrp)),
          batchNo: str(b.batchNo),
          expDate: str(b.expiryLabel) || "—",
          opening,
          purchase: inR.purchase,
          total: totalAvail,
          sales: inR.sales,
          samples: inR.samples,
          salesRet: inR.salesRetNormal,
          expDmg: inR.expDmg,
          shortage: inR.purReturn,
          closingStock: closing,
          stockValue: val,
        });
      }
      if (groupRows.length) {
        rows.push({ _kind: "group", _groupTitle: mfg });
        rows.push(...groupRows);
        rows.push({
          _kind: "subtotal",
          productName: `${mfg} Total`,
          opening: mOpen, purchase: mPur, total: mTot, sales: mSale, samples: mSamp, salesRet: mRet, expDmg: mExp, shortage: mShort, closingStock: mClose, stockValue: round2(mVal),
        });
        gOpen += mOpen; gPur += mPur; gTot += mTot; gSale += mSale; gSamp += mSamp; gRet += mRet; gExp += mExp; gShort += mShort; gClose += mClose; gVal += mVal;
        inc(chartMfg, mfg, mVal);
      }
    }
  } else {
    const byMfg = new Map<string, Row[]>();
    for (const prod of prodList) {
      if (p.productId && prod.id !== p.productId) continue;
      const mfg = str(prod.company) || "OTHER";
      if (p.manufacturer && mfg !== p.manufacturer) continue;
      const arr = byMfg.get(mfg) ?? [];
      arr.push(prod);
      byMfg.set(mfg, arr);
    }

    for (const [mfg, list] of [...byMfg.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      list.sort((a, b) => str(a.name).localeCompare(str(b.name)));
      let mOpen = 0, mPur = 0, mTot = 0, mSale = 0, mSamp = 0, mRet = 0, mExp = 0, mShort = 0, mClose = 0, mVal = 0;
      const groupRows: ReportRow[] = [];

      for (const prod of list) {
        const pid = prod.id;
        const curStock = num(prod.stock);
        const after = afterToProd.get(pid) ?? emptyMove();
        const curAtTo = curStock - netSellableDelta(after);
        const inR = inRangeProd.get(pid) ?? emptyMove();
        const opening = curAtTo - netSellableDelta(inR);
        const totalAvail = opening + inR.purchase;
        const closing = curAtTo;
        const isNonMoving = (lastSoldProdMs.get(pid) ?? 0) < nonMovingCutoffMs && closing > 0;
        if (p.nonMovingOnly && !isNonMoving) continue;
        if (p.hideZeroStock && opening === 0 && inR.purchase === 0 && inR.sales === 0 && inR.samples === 0 && closing === 0) continue;

        const rate = num(prod.purchaseRate) || num(prod.pts);
        const val = round2(Math.max(0, closing) * rate);
        if (isNonMoving) nonMovingCount++;
        mOpen += opening; mPur += inR.purchase; mTot += totalAvail; mSale += inR.sales; mSamp += inR.samples; mRet += inR.salesRetNormal; mExp += inR.expDmg; mShort += inR.purReturn; mClose += closing; mVal += val;

        groupRows.push({
          _kind: "row",
          ...(isNonMoving ? { _highlight: "yellow" as const } : {}),
          productName: str(prod.name),
          opening,
          purchase: inR.purchase,
          total: totalAvail,
          sales: inR.sales,
          samples: inR.samples,
          salesRet: inR.salesRetNormal,
          expDmg: inR.expDmg,
          shortage: inR.purReturn,
          closingStock: closing,
          stockValue: val,
        });
      }
      if (groupRows.length) {
        rows.push({ _kind: "group", _groupTitle: mfg });
        rows.push(...groupRows);
        rows.push({
          _kind: "subtotal",
          productName: `${mfg} Total`,
          opening: mOpen, purchase: mPur, total: mTot, sales: mSale, samples: mSamp, salesRet: mRet, expDmg: mExp, shortage: mShort, closingStock: mClose, stockValue: round2(mVal),
        });
        gOpen += mOpen; gPur += mPur; gTot += mTot; gSale += mSale; gSamp += mSamp; gRet += mRet; gExp += mExp; gShort += mShort; gClose += mClose; gVal += mVal;
        inc(chartMfg, mfg, mVal);
      }
    }
  }

  rows.push({
    _kind: "grand",
    productName: "Grand Total",
    opening: gOpen, purchase: gPur, total: gTot, sales: gSale, samples: gSamp, salesRet: gRet, expDmg: gExp, shortage: gShort, closingStock: gClose, stockValue: round2(gVal),
  });

  return {
    columns: [
      { key: "productName", label: "Product" },
      ...(batchwise
        ? [
            { key: "mrp", label: "MRP", type: "money" as const, align: "right" as const },
            { key: "batchNo", label: "BatchNo" },
            { key: "expDate", label: "ExpDate" },
          ]
        : []),
      { key: "opening", label: "Opening", type: "qty", align: "right" },
      { key: "purchase", label: "Purchase", type: "qty", align: "right" },
      { key: "total", label: "Total", type: "qty", align: "right" },
      { key: "sales", label: "Sales", type: "qty", align: "right" },
      { key: "samples", label: "Samples", type: "qty", align: "right" },
      { key: "salesRet", label: "SalesRet.", type: "qty", align: "right" },
      { key: "expDmg", label: "Exp/Dmg", type: "qty", align: "right" },
      { key: "shortage", label: "PurRet/Adj", type: "qty", align: "right" },
      { key: "closingStock", label: "Closing Stock", type: "qty", align: "right" },
      { key: "stockValue", label: "Stock Value", type: "money", align: "right" },
    ],
    rows,
    chart: [...chartMfg.entries()].map(([label, value]) => ({ label, value: round2(value) })).sort((a, b) => b.value - a.value).slice(0, 12),
    headerMeta: [{ label: "Yellow Highlight", value: "Non-Moving Products for 90+ Days" }],
    summary: [
      { label: "Closing Units", value: gClose, type: "qty" },
      { label: "Closing Valuation", value: round2(gVal), type: "money" },
      { label: "Non-Moving (90d)", value: nonMovingCount, type: "qty" },
      { label: "Period Sales Qty", value: gSale, type: "qty" },
    ],
  };
}

/** #21 Product Ledger Report (Stock Ledger Report chronological In/Out with running stock). */
export async function reportProductLedger(p: ReportParams): Promise<ReportResult> {
  const [prodList, purchases, orders, sampleIssues] = await Promise.all([loadProducts(), loadPurchases(), loadOrdersAll(), loadSampleIssues()]);
  const prods = byIdMap(prodList);
  const targetProd = p.productId ? prods.get(p.productId) : prodList[0];
  if (!targetProd) {
    return { columns: [], rows: [], summary: [] };
  }
  const pid = targetProd.id;
  const fromMs = p.from.getTime();
  const toMs = p.to.getTime();

  interface TxEvent {
    ms: number;
    module: string;
    vouchType: string;
    type: string;
    partyName: string;
    batchNo: string;
    invNo: string;
    invDate: string;
    delta: number;
  }

  const events: TxEvent[] = [];
  let afterToDelta = 0;

  for (const pur of purchases) {
    const ms = tsToMs(pur.billDate ?? pur.createdAt);
    if (!ms || ms < fromMs) continue;
    for (const it of (pur.items ?? []) as Array<Record<string, unknown>>) {
      if (str(it.productId) !== pid) continue;
      const q = Math.abs(num(it.qty)) + Math.abs(num(it.free));
      const delta = pur.isReturn ? -q : q;
      if (ms > toMs) {
        afterToDelta += delta;
        continue;
      }
      events.push({
        ms,
        module: pur.isReturn ? "PurRet" : "Purchase",
        vouchType: pur.isReturn ? "PR" : "PU",
        type: pur.isReturn ? (str(pur.returnType) || "Return") : "Purchase",
        partyName: str(pur.supplierName),
        batchNo: str(it.batchNo) || "—",
        invNo: str(pur.billNo),
        invDate: fmtDmy(ms),
        delta,
      });
    }
  }

  for (const o of orders) {
    const ms = tsToMs(o.createdAt);
    if (!ms || ms < fromMs) continue;
    if (o.isReturn) {
      for (const it of (o.items ?? []) as Array<Record<string, unknown>>) {
        if (str(it.productId) !== pid) continue;
        const rt = str(it.returnType || o.returnType || "normal").toLowerCase();
        const q = Math.abs(num(it.qty)) + Math.abs(num(it.free));
        const delta = rt === "normal" ? q : 0;
        if (ms > toMs) {
          afterToDelta += delta;
          continue;
        }
        events.push({
          ms,
          module: "SaleRet",
          vouchType: "SR",
          type: rt === "normal" ? "Normal Return" : rt === "expired" ? "Expired Return (No Stock)" : "Damaged (No Stock)",
          partyName: str(o.partyName),
          batchNo: str(it.batchNo) || "—",
          invNo: str(o.billNo) || `#${num(o.orderNo)}`,
          invDate: fmtDmy(ms),
          delta,
        });
      }
    } else if (SOLD_STATUSES.has(str(o.status))) {
      for (const it of (o.items ?? []) as Array<Record<string, unknown>>) {
        if (str(it.productId) !== pid) continue;
        const q = num(it.qty) + num(it.free);
        const delta = -q;
        if (ms > toMs) {
          afterToDelta += delta;
          continue;
        }
        events.push({
          ms,
          module: "Sales",
          vouchType: "SL",
          type: "Bill",
          partyName: str(o.partyName),
          batchNo: str(it.batchNo) || "—",
          invNo: str(o.billNo) || `#${num(o.orderNo)}`,
          invDate: fmtDmy(ms),
          delta,
        });
      }
    }
  }

  for (const sm of sampleIssues) {
    const ms = tsToMs(sm.date ?? sm.createdAt);
    if (!ms || ms < fromMs) continue;
    for (const it of (sm.items ?? []) as Array<Record<string, unknown>>) {
      if (str(it.productId) !== pid) continue;
      const q = Math.max(0, num(it.qty));
      if (!q) continue;
      const delta = -q;
      if (ms > toMs) {
        afterToDelta += delta;
        continue;
      }
      events.push({
        ms,
        module: "Sample",
        vouchType: "SM",
        type: "Sample Issue",
        partyName: str(sm.mrName) || "MR",
        batchNo: str(it.batchNo) || "—",
        invNo: str(sm.voucherNo) || `SMP-${sm.id.slice(-4)}`,
        invDate: fmtDmy(ms),
        delta,
      });
    }
  }

  events.sort((a, b) => a.ms - b.ms);
  const inRangeNet = events.reduce((s, e) => s + e.delta, 0);
  const closingAtTo = num(targetProd.stock) - afterToDelta;
  let running = closingAtTo - inRangeNet;
  const openingAtFrom = running;

  const rows: ReportRow[] = [
    { _kind: "group", _groupTitle: `Product: ${str(targetProd.name)} (${str(targetProd.company) || "—"})` },
  ];

  let totIn = 0, totOut = 0;
  for (const ev of events) {
    const open = running;
    running += ev.delta;
    if (ev.delta > 0) totIn += ev.delta;
    else totOut += Math.abs(ev.delta);
    rows.push({
      _kind: "row",
      module: ev.module,
      vouchType: ev.vouchType,
      type: ev.type,
      partyName: ev.partyName,
      batchNo: ev.batchNo,
      invNo: ev.invNo,
      invDate: ev.invDate,
      openStock: open,
      currentStock: ev.delta > 0 ? `+${ev.delta}` : String(ev.delta),
      closingStock: running,
    });
  }

  rows.push({
    _kind: "grand",
    partyName: "Closing Stock",
    openStock: openingAtFrom,
    currentStock: `+${totIn} / -${totOut}`,
    closingStock: running,
  });

  return {
    columns: [
      { key: "module", label: "Module" },
      { key: "vouchType", label: "VouchType" },
      { key: "type", label: "Type" },
      { key: "partyName", label: "Party Name" },
      { key: "batchNo", label: "Batch No" },
      { key: "invNo", label: "Inv No" },
      { key: "invDate", label: "Inv Date" },
      { key: "openStock", label: "Open Stock", type: "qty", align: "right" },
      { key: "currentStock", label: "Movement (+/-)", align: "right" },
      { key: "closingStock", label: "Closing Stock", type: "qty", align: "right" },
    ],
    rows,
    headerMeta: [
      { label: "Product", value: str(targetProd.name) },
      { label: "Manufacturer", value: str(targetProd.company) || "—" },
      { label: "Opening Stock", value: String(openingAtFrom) },
      { label: "Closing Stock", value: String(running) },
    ],
    summary: [
      { label: "Opening Stock", value: openingAtFrom, type: "qty" },
      { label: "Total Inward (+)", value: totIn, type: "qty" },
      { label: "Total Outward (-)", value: totOut, type: "qty" },
      { label: "Closing Stock", value: running, type: "qty" },
    ],
  };
}
