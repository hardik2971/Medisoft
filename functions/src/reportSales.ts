import { db, istDayKey, num, round2, str, ts } from "./common";
import {
  billNumberOf,
  billPreGstAmount,
  byIdMap,
  fmtDmy,
  formatMonthYear,
  inc,
  isRegisteredTaxParty,
  loadOrders,
  loadParties,
  loadProducts,
  loadUsers,
  ReportParams,
  ReportResult,
  ReportRow,
  Row,
  snapDocs,
  SOLD_STATUSES,
  sumKey,
  tsToMs,
} from "./reportUtils";

const filterBookType = (o: Row, bookType?: string) => {
  if (!bookType || bookType === "all") return true;
  const code = str(o.bookCode).toUpperCase();
  const isChallan = code.includes("CHALLAN") || code.includes("CHLN");
  return bookType === "challan" ? isChallan : !isChallan;
};

const filterMfg = (it: Record<string, unknown>, prodMap: Map<string, Row>, mfg?: string) =>
  !mfg || str(it.mfg || prodMap.get(str(it.productId))?.company) === mfg;

/** #1 Salesman wise Sale Report with Product (Sales BookWise grouped by Salesman & Bill). */
export async function reportSalesmanProductSale(p: ReportParams): Promise<ReportResult> {
  const [orders, prodList] = await Promise.all([loadOrders(p.from, p.to, p.mrId), loadProducts()]);
  const prods = byIdMap(prodList);
  const bills = orders
    .filter((o) => !o.isReturn && (!p.partyId || o.partyId === p.partyId) && filterBookType(o, p.bookType))
    .sort((a, b) => str(a.mrName).localeCompare(str(b.mrName)) || tsToMs(a.createdAt) - tsToMs(b.createdAt) || billNumberOf(a).localeCompare(billNumberOf(b)));

  const rows: ReportRow[] = [];
  const byMr = new Map<string, Row[]>();
  for (const o of bills) {
    const k = str(o.mrName) || "Unassigned";
    const arr = byMr.get(k) ?? [];
    arr.push(o);
    byMr.set(k, arr);
  }

  let gQty = 0, gFree = 0, gAmt = 0, gDisc = 0, gGross = 0, gGst = 0, gNet = 0;
  const chartData: Array<{ label: string; value: number }> = [];

  for (const [mrName, list] of byMr.entries()) {
    rows.push({ _kind: "group", _groupTitle: `Salesman: ${mrName}` });
    let mQty = 0, mFree = 0, mAmt = 0, mDisc = 0, mGross = 0, mGst = 0, mNet = 0;
    for (const o of list) {
      const items = ((o.items ?? []) as Array<Record<string, unknown>>).filter(
        (it) => (!p.productId || str(it.productId) === p.productId) && filterMfg(it, prods, p.manufacturer),
      );
      if (!items.length) continue;
      const bAmt = round2(items.reduce((s, it) => s + num(it.gross, num(it.qty) * num(it.rate)), 0));
      const bDisc = round2(items.reduce((s, it) => s + num(it.discount), 0));
      const bGross = round2(items.reduce((s, it) => s + num(it.taxable, num(it.qty) * num(it.rate) - num(it.discount)), 0));
      const bGst = round2(items.reduce((s, it) => s + num(it.gst), 0));
      const bNet = round2(items.reduce((s, it) => s + num(it.amount, num(it.taxable) + num(it.gst)), 0));

      mAmt += bAmt; mDisc += bDisc; mGross += bGross; mGst += bGst; mNet += bNet;
      gAmt += bAmt; gDisc += bDisc; gGross += bGross; gGst += bGst; gNet += bNet;

      items.forEach((it, idx) => {
        const qty = num(it.qty);
        const free = num(it.free);
        const rate = round2(num(it.rate));
        const amt = round2(num(it.gross, qty * rate));
        mQty += qty; mFree += free;
        gQty += qty; gFree += free;
        rows.push({
          _kind: "row",
          billDate: fmtDmy(o.createdAt),
          invNo: billNumberOf(o),
          partyName: str(o.partyName),
          productName: str(it.productName),
          qty,
          free,
          rate,
          amount: amt,
          totDiscAmt: idx === 0 ? bDisc : null,
          totGrossAmt: idx === 0 ? bGross : null,
          totGst: idx === 0 ? bGst : null,
          netAmt: idx === 0 ? bNet : null,
        });
      });
    }
    if (mNet > 0 || mQty > 0) {
      chartData.push({ label: mrName, value: round2(mGross) });
      rows.push({
        _kind: "subtotal",
        partyName: `${mrName} Total`,
        qty: mQty,
        free: mFree,
        amount: round2(mAmt),
        totDiscAmt: round2(mDisc),
        totGrossAmt: round2(mGross),
        totGst: round2(mGst),
        netAmt: round2(mNet),
      });
    }
  }
  rows.push({
    _kind: "grand",
    partyName: "Grand Total",
    qty: gQty,
    free: gFree,
    amount: round2(gAmt),
    totDiscAmt: round2(gDisc),
    totGrossAmt: round2(gGross),
    totGst: round2(gGst),
    netAmt: round2(gNet),
  });

  return {
    columns: [
      { key: "billDate", label: "Bill Date" },
      { key: "invNo", label: "Inv No" },
      { key: "partyName", label: "Party Name" },
      { key: "productName", label: "Prd Name" },
      { key: "qty", label: "Qty", type: "qty", align: "right" },
      { key: "free", label: "Free", type: "qty", align: "right" },
      { key: "rate", label: "Rate", type: "money", align: "right" },
      { key: "amount", label: "Amount", type: "money", align: "right" },
      { key: "totDiscAmt", label: "Tot Disc Amt", type: "money", align: "right" },
      { key: "totGrossAmt", label: "Tot Gross Amt", type: "money", align: "right" },
      { key: "totGst", label: "Tot GST", type: "money", align: "right" },
      { key: "netAmt", label: "Net Amt", type: "money", align: "right" },
    ],
    rows,
    chart: chartData.sort((a, b) => b.value - a.value),
    summary: [
      { label: "Total Qty", value: gQty, type: "qty" },
      { label: "Total Free", value: gFree, type: "qty" },
      { label: "Taxable (Gross)", value: round2(gGross), type: "money" },
      { label: "Net Amount", value: round2(gNet), type: "money" },
    ],
  };
}

/** #2 Month wise Sale Report - Party wise (Salesman wise). */
export async function reportMonthPartySale(p: ReportParams): Promise<ReportResult> {
  const orders = (await loadOrders(p.from, p.to, p.mrId)).filter(
    (o) => !o.isReturn && (!p.partyId || o.partyId === p.partyId) && filterBookType(o, p.bookType),
  );
  const byParty = new Map<string, { name: string; mr: string; months: Map<string, number> }>();
  for (const o of orders) {
    const pid = str(o.partyId) || str(o.partyName);
    const cur = byParty.get(pid) ?? { name: str(o.partyName), mr: str(o.mrName), months: new Map<string, number>() };
    const mk = str(o.monthKey) || istDayKey(new Date(tsToMs(o.createdAt))).slice(0, 7);
    inc(cur.months, mk, num(o.total));
    byParty.set(pid, cur);
  }
  const parties = [...byParty.values()].sort((a, b) => a.name.localeCompare(b.name));
  const rows: ReportRow[] = [];
  const partyChart: Array<{ label: string; value: number }> = [];
  let grand = 0;

  for (const pt of parties) {
    rows.push({ _kind: "group", _groupTitle: `Party Name: ${pt.name}${pt.mr ? ` (${pt.mr})` : ""}` });
    let pTot = 0;
    for (const [mk, amt] of [...pt.months.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const rAmt = round2(amt);
      pTot += rAmt;
      rows.push({ _kind: "row", partyName: pt.name, salesman: pt.mr || "—", billMonth: formatMonthYear(mk), totAmt: rAmt });
    }
    grand += pTot;
    partyChart.push({ label: pt.name, value: round2(pTot) });
    rows.push({ _kind: "subtotal", billMonth: `${pt.name} Total`, totAmt: round2(pTot) });
  }
  rows.push({ _kind: "grand", billMonth: "Grand Total", totAmt: round2(grand) });

  if (p.mobile) {
    const mobileRows = rows
      .filter((r) => r._kind === "row")
      .map((r) => ({ partyName: r.partyName, billMonth: r.billMonth, totAmt: r.totAmt }));
    return {
      columns: [
        { key: "partyName", label: "Party Name" },
        { key: "billMonth", label: "Month" },
        { key: "totAmt", label: "Amount", type: "money", align: "right" },
      ],
      rows: mobileRows,
      summary: [
        { label: "Active Parties", value: parties.length, type: "qty" },
        { label: "Grand Total Sale", value: round2(grand), type: "money" },
      ],
    };
  }

  return {
    columns: [
      { key: "partyName", label: "Party Name" },
      { key: "salesman", label: "Salesman" },
      { key: "billMonth", label: "Bill Date (Month)" },
      { key: "totAmt", label: "Tot Amt", type: "money", align: "right" },
    ],
    rows,
    chart: partyChart.sort((a, b) => b.value - a.value).slice(0, 15),
    summary: [
      { label: "Active Parties", value: parties.length, type: "qty" },
      { label: "Grand Total Sale", value: round2(grand), type: "money" },
    ],
  };
}

/** #3 Month wise Sale - Salesman (every month sale WITHOUT GST). */
export async function reportMonthSalesmanSale(p: ReportParams): Promise<ReportResult> {
  const orders = (await loadOrders(p.from, p.to, p.mrId)).filter(
    (o) => (p.includeReturns ? true : !o.isReturn) && filterBookType(o, p.bookType),
  );
  const byMrMonth = new Map<string, { mr: string; monthKey: string; gross: number; returns: number; bills: number }>();
  for (const o of orders) {
    const mr = str(o.mrName) || "Unassigned";
    const mk = str(o.monthKey) || istDayKey(new Date(tsToMs(o.createdAt))).slice(0, 7);
    const k = `${mr}__${mk}`;
    const cur = byMrMonth.get(k) ?? { mr, monthKey: mk, gross: 0, returns: 0, bills: 0 };
    const preGst = billPreGstAmount(o);
    if (o.isReturn) {
      cur.returns += Math.abs(preGst);
    } else {
      cur.gross += preGst;
      cur.bills += 1;
    }
    byMrMonth.set(k, cur);
  }
  const sorted = [...byMrMonth.values()].sort((a, b) => a.mr.localeCompare(b.mr) || a.monthKey.localeCompare(b.monthKey));
  const rows: ReportRow[] = [];
  const byMr = new Map<string, typeof sorted>();
  for (const r of sorted) {
    const arr = byMr.get(r.mr) ?? [];
    arr.push(r);
    byMr.set(r.mr, arr);
  }

  let gGross = 0, gRet = 0, gNetGross = 0, gBills = 0;
  const chart: Array<{ label: string; value: number }> = [];
  for (const [mr, list] of byMr.entries()) {
    let mGross = 0, mRet = 0, mBills = 0;
    for (const r of list) {
      const netPreGst = round2(r.gross - (p.includeReturns ? r.returns : 0));
      mGross += r.gross; mRet += r.returns; mBills += r.bills;
      rows.push({
        _kind: "row",
        salesman: mr,
        billDate: formatMonthYear(r.monthKey),
        bills: r.bills,
        totGrossAmt: round2(netPreGst),
        ...(p.includeReturns ? { returnsExGst: round2(r.returns) } : {}),
      });
    }
    const mrNet = round2(mGross - (p.includeReturns ? mRet : 0));
    gGross += mGross; gRet += mRet; gNetGross += mrNet; gBills += mBills;
    chart.push({ label: mr, value: mrNet });
    if (byMr.size > 1) {
      rows.push({
        _kind: "subtotal",
        salesman: `${mr} Total`,
        bills: mBills,
        totGrossAmt: mrNet,
        ...(p.includeReturns ? { returnsExGst: round2(mRet) } : {}),
      });
    }
  }
  rows.push({
    _kind: "grand",
    salesman: "Grand Total",
    bills: gBills,
    totGrossAmt: round2(gNetGross),
    ...(p.includeReturns ? { returnsExGst: round2(gRet) } : {}),
  });

  const cols = [
    { key: "salesman", label: "Salesman" },
    { key: "billDate", label: "Bill Date (Month)" },
    { key: "bills", label: "Bills", type: "qty" as const, align: "right" as const },
    { key: "totGrossAmt", label: "Tot Gross Amt (Excl. GST)", type: "money" as const, align: "right" as const },
    ...(p.includeReturns ? [{ key: "returnsExGst", label: "Returns (Excl. GST)", type: "money" as const, align: "right" as const }] : []),
  ];

  return {
    columns: cols,
    rows,
    chart: chart.sort((a, b) => b.value - a.value),
    summary: [
      { label: "Total Bills", value: gBills, type: "qty" },
      { label: "Gross Sale (Excl. GST)", value: round2(gGross), type: "money" },
      ...(p.includeReturns ? [{ label: "Net After Returns", value: round2(gNetGross), type: "money" as const }] : []),
    ],
  };
}

/** #4 & #5 Monthwise Sale Report Unregistered (Retail) / Registered Party [Only Admin]. */
export async function reportTaxCategoryPartySale(p: ReportParams, registered: boolean): Promise<ReportResult> {
  const [orders, parties] = await Promise.all([loadOrders(p.from, p.to, p.mrId), loadParties()]);
  const partyMap = byIdMap(parties);
  const bills = orders
    .filter((o) => {
      if (o.isReturn) return false;
      if (p.partyId && o.partyId !== p.partyId) return false;
      if (!filterBookType(o, p.bookType)) return false;
      const pt = partyMap.get(str(o.partyId));
      return registered ? isRegisteredTaxParty(pt) : !isRegisteredTaxParty(pt);
    })
    .sort((a, b) => tsToMs(a.createdAt) - tsToMs(b.createdAt) || billNumberOf(a).localeCompare(billNumberOf(b)));

  const byBook = new Map<string, Row[]>();
  for (const o of bills) {
    const code = str(o.bookCode).toUpperCase();
    const book = code.includes("CHALLAN") || code.includes("CHLN") ? "SALES A/C CHALLAN [T-INVOICE]" : "SALES A/C [T-INVOICE]";
    const arr = byBook.get(book) ?? [];
    arr.push(o);
    byBook.set(book, arr);
  }

  const rows: ReportRow[] = [];
  let gAmt = 0, gGross = 0, gGst = 0, gNet = 0, gCount = 0;
  const chartMap = new Map<string, number>();

  for (const [book, list] of byBook.entries()) {
    rows.push({ _kind: "group", _groupTitle: `Book Name: ${book}` });
    let bAmt = 0, bGross = 0, bGst = 0, bNet = 0;
    for (const o of list) {
      const pt = partyMap.get(str(o.partyId));
      const preGst = billPreGstAmount(o);
      const disc = round2(num(o.discount));
      const totAmt = round2(preGst + disc);
      const gst = round2(num(o.gst));
      const net = round2(num(o.total));
      bAmt += totAmt; bGross += preGst; bGst += gst; bNet += net;
      const mk = str(o.monthKey) || istDayKey(new Date(tsToMs(o.createdAt))).slice(0, 7);
      inc(chartMap, formatMonthYear(mk), net);
      rows.push({
        _kind: "row",
        invNo: billNumberOf(o),
        billDate: fmtDmy(o.createdAt),
        partyName: str(o.partyName),
        ...(registered ? { gstin: str(pt?.gstNo) || "—" } : {}),
        totAmt,
        totGrossAmt: preGst,
        totGst: gst,
        netAmt: net,
      });
    }
    gAmt += bAmt; gGross += bGross; gGst += bGst; gNet += bNet; gCount += list.length;
    rows.push({
      _kind: "subtotal",
      partyName: `${book} Total (${list.length} bills)`,
      totAmt: round2(bAmt),
      totGrossAmt: round2(bGross),
      totGst: round2(bGst),
      netAmt: round2(bNet),
    });
  }
  rows.push({
    _kind: "grand",
    partyName: `Grand Total (${gCount} bills)`,
    totAmt: round2(gAmt),
    totGrossAmt: round2(gGross),
    totGst: round2(gGst),
    netAmt: round2(gNet),
  });

  return {
    columns: [
      { key: "invNo", label: "Inv No" },
      { key: "billDate", label: "Bill Date" },
      { key: "partyName", label: "Party Name" },
      ...(registered ? [{ key: "gstin", label: "GSTIN" }] : []),
      { key: "totAmt", label: "Tot Amt", type: "money", align: "right" },
      { key: "totGrossAmt", label: "Tot Gross Amt", type: "money", align: "right" },
      { key: "totGst", label: "Tot GST", type: "money", align: "right" },
      { key: "netAmt", label: "Net Amt", type: "money", align: "right" },
    ],
    rows,
    chart: [...chartMap.entries()].map(([label, value]) => ({ label, value: round2(value) })),
    summary: [
      { label: registered ? "Registered Bills" : "Retail / Unreg Bills", value: gCount, type: "qty" },
      { label: "Taxable (Gross)", value: round2(gGross), type: "money" },
      { label: "Total GST", value: round2(gGst), type: "money" },
      { label: "Net Amount", value: round2(gNet), type: "money" },
    ],
  };
}

/** #6 Sales-Return Product + Party wise Report (SalRet BookWise line detail). */
export async function reportSaleReturnProdParty(p: ReportParams): Promise<ReportResult> {
  const [orders, prodList] = await Promise.all([loadOrders(p.from, p.to, p.mrId), loadProducts()]);
  const prods = byIdMap(prodList);
  const rets = orders
    .filter((o) => {
      if (!o.isReturn) return false;
      if (p.partyId && o.partyId !== p.partyId) return false;
      if (p.returnType && p.returnType !== "all") {
        const rt = str(o.returnType || "normal").toLowerCase();
        if (rt !== p.returnType) return false;
      }
      return true;
    })
    .sort((a, b) => tsToMs(a.createdAt) - tsToMs(b.createdAt));

  const rows: ReportRow[] = [];
  let gQty = 0, gFree = 0, gAmt = 0, gDisc = 0, gGross = 0, gGst = 0, gNet = 0, billCount = 0;

  for (const o of rets) {
    const items = ((o.items ?? []) as Array<Record<string, unknown>>).filter(
      (it) => (!p.productId || str(it.productId) === p.productId) && filterMfg(it, prods, p.manufacturer),
    );
    if (!items.length) continue;
    billCount++;
    const bAmt = round2(items.reduce((s, it) => s + Math.abs(num(it.gross, num(it.qty) * num(it.rate))), 0));
    const bDisc = round2(items.reduce((s, it) => s + Math.abs(num(it.discount)), 0));
    const bGross = round2(items.reduce((s, it) => s + Math.abs(num(it.taxable, num(it.qty) * num(it.rate) - num(it.discount))), 0));
    const bGst = round2(items.reduce((s, it) => s + Math.abs(num(it.gst)), 0));
    const bNet = round2(items.reduce((s, it) => s + Math.abs(num(it.amount, num(it.taxable) + num(it.gst))), 0));
    gAmt += bAmt; gDisc += bDisc; gGross += bGross; gGst += bGst; gNet += bNet;

    items.forEach((it, idx) => {
      const rt = str(it.returnType || o.returnType || "normal").toLowerCase();
      const srTag = rt === "expired" ? "E" : rt === "damaged" ? "D" : "R";
      const qty = Math.abs(num(it.qty));
      const free = Math.abs(num(it.free));
      const rate = round2(num(it.rate));
      const amt = round2(Math.abs(num(it.gross, qty * rate)));
      const itemDisc = round2(Math.abs(num(it.discount)));
      const itemNet = round2(Math.abs(num(it.amount, num(it.taxable) + num(it.gst))));
      gQty += qty; gFree += free;
      rows.push({
        _kind: "row",
        srTag,
        billDate: fmtDmy(o.createdAt),
        invNo: billNumberOf(o),
        partyName: str(o.partyName),
        salesman: str(o.mrName) || "—",
        productName: str(it.productName),
        batchNo: str(it.batchNo) || "—",
        qty,
        free,
        rate,
        amount: amt,
        discAmt: itemDisc,
        itemNetAmt: itemNet,
        totAmt: idx === 0 ? bAmt : null,
        totDiscAmt: idx === 0 ? bDisc : null,
        totGrossAmt: idx === 0 ? bGross : null,
        totGst: idx === 0 ? bGst : null,
        netAmt: idx === 0 ? bNet : null,
      });
    });
  }
  rows.push({
    _kind: "grand",
    partyName: `Grand Total (${billCount} returns)`,
    qty: gQty,
    free: gFree,
    amount: round2(gAmt),
    discAmt: round2(gDisc),
    itemNetAmt: round2(gNet),
    totAmt: round2(gAmt),
    totDiscAmt: round2(gDisc),
    totGrossAmt: round2(gGross),
    totGst: round2(gGst),
    netAmt: round2(gNet),
  });

  return {
    columns: [
      { key: "srTag", label: "SR" },
      { key: "billDate", label: "Bill Date" },
      { key: "invNo", label: "Inv No" },
      { key: "partyName", label: "Party Name" },
      { key: "productName", label: "Prd Name" },
      { key: "batchNo", label: "Batch No" },
      { key: "qty", label: "Qty", type: "qty", align: "right" },
      { key: "free", label: "Free", type: "qty", align: "right" },
      { key: "rate", label: "Rate", type: "money", align: "right" },
      { key: "amount", label: "Amount", type: "money", align: "right" },
      { key: "discAmt", label: "Disc Amt", type: "money", align: "right" },
      { key: "itemNetAmt", label: "Item Net", type: "money", align: "right" },
      { key: "totAmt", label: "Tot Amt", type: "money", align: "right" },
      { key: "totGrossAmt", label: "Tot Gross Amt", type: "money", align: "right" },
      { key: "totGst", label: "Tot GST", type: "money", align: "right" },
      { key: "netAmt", label: "Net Amt", type: "money", align: "right" },
      { key: "salesman", label: "Salesman" },
    ],
    rows,
    summary: [
      { label: "Return Notes", value: billCount, type: "qty" },
      { label: "Return Qty", value: gQty, type: "qty" },
      { label: "Taxable Returned", value: round2(gGross), type: "money" },
      { label: "Net Credit Note", value: round2(gNet), type: "money" },
    ],
  };
}

/** #7 Party wise Sale-Return Report (bill summary with GSTIN & Salesman). */
export async function reportSaleReturnParty(p: ReportParams): Promise<ReportResult> {
  const [orders, parties] = await Promise.all([loadOrders(p.from, p.to, p.mrId), loadParties()]);
  const partyMap = byIdMap(parties);
  const rets = orders
    .filter((o) => {
      if (!o.isReturn) return false;
      if (p.partyId && o.partyId !== p.partyId) return false;
      if (p.returnType && p.returnType !== "all" && str(o.returnType || "normal") !== p.returnType) return false;
      return true;
    })
    .sort((a, b) => tsToMs(a.createdAt) - tsToMs(b.createdAt));

  const rows: ReportRow[] = [];
  const byParty = new Map<string, number>();
  let gAmt = 0, gDisc = 0, gGross = 0, gGst = 0, gNet = 0;

  for (const o of rets) {
    const pt = partyMap.get(str(o.partyId));
    const preGst = Math.abs(billPreGstAmount(o));
    const disc = round2(Math.abs(num(o.discount)));
    const totAmt = round2(preGst + disc);
    const gst = round2(Math.abs(num(o.gst)));
    const net = round2(Math.abs(num(o.total)));
    gAmt += totAmt; gDisc += disc; gGross += preGst; gGst += gst; gNet += net;
    inc(byParty, str(o.partyName), net);
    rows.push({
      _kind: "row",
      billDate: fmtDmy(o.createdAt),
      invNo: billNumberOf(o),
      partyName: str(o.partyName),
      gstin: str(pt?.gstNo),
      returnType: str(o.returnType || "normal"),
      totAmt,
      totDiscAmt: disc,
      totGrossAmt: preGst,
      totGst: gst,
      netAmt: net,
      salesman: str(o.mrName),
    });
  }
  rows.push({
    _kind: "grand",
    partyName: `Grand Total (${rets.length} bills)`,
    totAmt: round2(gAmt),
    totDiscAmt: round2(gDisc),
    totGrossAmt: round2(gGross),
    totGst: round2(gGst),
    netAmt: round2(gNet),
  });

  return {
    columns: [
      { key: "billDate", label: "Bill Date" },
      { key: "invNo", label: "Inv No" },
      { key: "partyName", label: "Party Name" },
      { key: "gstin", label: "GSTIN" },
      { key: "returnType", label: "Type" },
      { key: "totAmt", label: "Tot Amt", type: "money", align: "right" },
      { key: "totDiscAmt", label: "Tot Disc Amt", type: "money", align: "right" },
      { key: "totGrossAmt", label: "Tot Gross Amt", type: "money", align: "right" },
      { key: "totGst", label: "Tot GST", type: "money", align: "right" },
      { key: "netAmt", label: "Net Amt", type: "money", align: "right" },
      { key: "salesman", label: "Salesman" },
    ],
    rows,
    chart: [...byParty.entries()].map(([label, value]) => ({ label, value: round2(value) })).sort((a, b) => b.value - a.value).slice(0, 12),
    summary: [
      { label: "Total Returns", value: rets.length, type: "qty" },
      { label: "Gross Returned", value: round2(gGross), type: "money" },
      { label: "Total GST", value: round2(gGst), type: "money" },
      { label: "Net Return Amt", value: round2(gNet), type: "money" },
    ],
  };
}

/** #11 Product + Partywise List Report (Invoice-by-invoice items grouped by Party). */
export async function reportProdPartyList(p: ReportParams): Promise<ReportResult> {
  const [orders, prodList] = await Promise.all([loadOrders(p.from, p.to, p.mrId), loadProducts()]);
  const prods = byIdMap(prodList);
  const bills = orders
    .filter((o) => !o.isReturn && (!p.partyId || o.partyId === p.partyId))
    .sort((a, b) => str(a.partyName).localeCompare(str(b.partyName)) || tsToMs(a.createdAt) - tsToMs(b.createdAt));

  const byParty = new Map<string, Array<{ prod: string; invDate: string; invNo: string; qty: number; rate: number; amt: number }>>();
  for (const o of bills) {
    for (const it of (o.items ?? []) as Array<Record<string, unknown>>) {
      if (p.productId && str(it.productId) !== p.productId) continue;
      if (!filterMfg(it, prods, p.manufacturer)) continue;
      const key = str(o.partyName);
      const arr = byParty.get(key) ?? [];
      arr.push({
        prod: str(it.productName),
        invDate: fmtDmy(o.createdAt),
        invNo: billNumberOf(o),
        qty: num(it.qty) + num(it.free),
        rate: round2(num(it.rate)),
        amt: round2(num(it.amount, num(it.taxable) + num(it.gst))),
      });
      byParty.set(key, arr);
    }
  }

  const rows: ReportRow[] = [];
  let gQty = 0, gAmt = 0;
  const chart: Array<{ label: string; value: number }> = [];
  for (const [party, lines] of byParty.entries()) {
    rows.push({ _kind: "group", _groupTitle: party });
    let pQty = 0, pAmt = 0;
    for (const l of lines) {
      pQty += l.qty; pAmt += l.amt;
      rows.push({ _kind: "row", partyName: party, productName: l.prod, invNo: l.invNo, invDate: l.invDate, saleQty: l.qty, rate: l.rate, totalAmt: l.amt });
    }
    gQty += pQty; gAmt += pAmt;
    chart.push({ label: party, value: round2(pAmt) });
    rows.push({ _kind: "subtotal", invDate: `${party} Total`, saleQty: pQty, totalAmt: round2(pAmt) });
  }
  rows.push({ _kind: "grand", invDate: "Grand Total", saleQty: gQty, totalAmt: round2(gAmt) });

  if (p.mobile) {
    const byProd = new Map<string, Array<{ partyName: string; invDate: string; saleQty: number }>>();
    for (const o of bills) {
      for (const it of (o.items ?? []) as Array<Record<string, unknown>>) {
        if (p.productId && str(it.productId) !== p.productId) continue;
        if (!filterMfg(it, prods, p.manufacturer)) continue;
        const prodName = str(it.productName) || "Product";
        const arr = byProd.get(prodName) ?? [];
        arr.push({
          partyName: str(o.partyName),
          invDate: fmtDmy(o.createdAt),
          saleQty: num(it.qty) + num(it.free),
        });
        byProd.set(prodName, arr);
      }
    }
    const mobileRows: ReportRow[] = [];
    for (const [prodName, lines] of [...byProd.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      mobileRows.push({ _kind: "group", _groupTitle: prodName });
      let prodQty = 0;
      for (const l of lines) {
        prodQty += l.saleQty;
        mobileRows.push({ _kind: "row", partyName: l.partyName, saleQty: l.saleQty, invDate: l.invDate });
      }
      mobileRows.push({ _kind: "subtotal", partyName: `${prodName} Total`, saleQty: prodQty });
    }
    return {
      columns: [
        { key: "partyName", label: "Party Name" },
        { key: "saleQty", label: "Qty", type: "qty", align: "right" },
        { key: "invDate", label: "Date" },
      ],
      rows: mobileRows,
      summary: [
        { label: "Products", value: byProd.size, type: "qty" },
        { label: "Total Units", value: gQty, type: "qty" },
        { label: "Grand Total", value: round2(gAmt), type: "money" },
      ],
    };
  }

  return {
    columns: [
      { key: "productName", label: "Product" },
      { key: "invNo", label: "Bill No" },
      { key: "invDate", label: "InvDate" },
      { key: "saleQty", label: "SaleQty.", type: "qty", align: "right" },
      { key: "rate", label: "Rate", type: "money", align: "right" },
      { key: "totalAmt", label: "TotalAmt", type: "money", align: "right" },
    ],
    rows,
    chart: chart.sort((a, b) => b.value - a.value).slice(0, 15),
    summary: [
      { label: "Parties", value: byParty.size, type: "qty" },
      { label: "Total Units", value: gQty, type: "qty" },
      { label: "Grand Total", value: round2(gAmt), type: "money" },
    ],
  };
}

/** #12 Monthwise Product & Party Sale Report - Whole Financial Year (Mfg -> Product -> Party x Month). */
export async function reportMonthProdPartyFY(p: ReportParams): Promise<ReportResult> {
  const [orders, prodList] = await Promise.all([loadOrders(p.from, p.to, p.mrId), loadProducts()]);
  const prods = byIdMap(prodList);
  const tree = new Map<string, Map<string, Map<string, { qty: number; amt: number }>>>();

  for (const o of orders) {
    if (o.isReturn) continue;
    if (p.partyId && o.partyId !== p.partyId) continue;
    const mk = str(o.monthKey) || istDayKey(new Date(tsToMs(o.createdAt))).slice(0, 7);
    for (const it of (o.items ?? []) as Array<Record<string, unknown>>) {
      if (p.productId && str(it.productId) !== p.productId) continue;
      const mfg = str(it.mfg || prods.get(str(it.productId))?.company) || "OTHER";
      if (p.manufacturer && mfg !== p.manufacturer) continue;
      const prod = str(it.productName) || "Unknown";
      const pmKey = `${str(o.partyName)}||${mk}`;
      if (!tree.has(mfg)) tree.set(mfg, new Map());
      const pMap = tree.get(mfg)!;
      if (!pMap.has(prod)) pMap.set(prod, new Map());
      const mMap = pMap.get(prod)!;
      const cur = mMap.get(pmKey) ?? { qty: 0, amt: 0 };
      cur.qty += num(it.qty) + num(it.free);
      cur.amt += num(it.amount, num(it.taxable) + num(it.gst));
      mMap.set(pmKey, cur);
    }
  }

  const rows: ReportRow[] = [];
  let gQty = 0, gAmt = 0;
  const chart: Array<{ label: string; value: number }> = [];

  for (const [mfg, pMap] of [...tree.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    rows.push({ _kind: "group", _groupTitle: mfg });
    let mQty = 0, mAmt = 0;
    for (const [prod, mMap] of [...pMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      rows.push({ _kind: "sub", _groupTitle: `Product: ${prod}` });
      let prQty = 0, prAmt = 0;
      const entries = [...mMap.entries()].sort((a, b) => a[0].localeCompare(b[0]));
      for (const [pmKey, v] of entries) {
        const [party, mk] = pmKey.split("||");
        prQty += v.qty; prAmt += v.amt;
        rows.push({ _kind: "row", partyName: party, invDate: formatMonthYear(mk), saleQty: v.qty, totalAmt: round2(v.amt) });
      }
      mQty += prQty; mAmt += prAmt;
      rows.push({ _kind: "subtotal", invDate: `${prod} Total`, saleQty: prQty, totalAmt: round2(prAmt) });
    }
    gQty += mQty; gAmt += mAmt;
    chart.push({ label: mfg, value: round2(mAmt) });
    rows.push({ _kind: "subtotal", invDate: `Mfg Total: ${mfg}`, saleQty: mQty, totalAmt: round2(mAmt) });
  }
  rows.push({ _kind: "grand", invDate: "Grand Total", saleQty: gQty, totalAmt: round2(gAmt) });

  return {
    columns: [
      { key: "partyName", label: "Party" },
      { key: "invDate", label: "InvDate (Month)" },
      { key: "saleQty", label: "SaleQty.", type: "qty", align: "right" },
      { key: "totalAmt", label: "TotalAmt", type: "money", align: "right" },
    ],
    rows,
    chart: chart.sort((a, b) => b.value - a.value).slice(0, 12),
    summary: [
      { label: "Manufacturers", value: tree.size, type: "qty" },
      { label: "Total Qty", value: gQty, type: "qty" },
      { label: "Grand Total Sale", value: round2(gAmt), type: "money" },
    ],
  };
}

/** #13 Salesman Commission Report (based on pre-GST bill amount x configured commission %). */
export async function reportSalesmanCommission(p: ReportParams): Promise<ReportResult> {
  const [orders, users] = await Promise.all([loadOrders(p.from, p.to, p.mrId), loadUsers()]);
  const userMap = byIdMap(users);

  const filtered = orders
    .filter((o) => {
      if (!p.includeReturns && o.isReturn) return false;
      if (p.isCash === "cash" && !o.isCash) return false;
      if (p.isCash === "credit" && o.isCash) return false;
      return true;
    })
    .sort((a, b) => str(a.mrName).localeCompare(str(b.mrName)) || tsToMs(a.createdAt) - tsToMs(b.createdAt));

  const byMr = new Map<string, { mrId: string; mrName: string; list: Row[] }>();
  for (const o of filtered) {
    const mrId = str(o.mrId) || "unassigned";
    const cur = byMr.get(mrId) ?? { mrId, mrName: str(o.mrName) || str(userMap.get(mrId)?.name) || "Unassigned", list: [] };
    cur.list.push(o);
    byMr.set(mrId, cur);
  }

  const rows: ReportRow[] = [];
  const chart: Array<{ label: string; value: number }> = [];
  let gAmt = 0, gComm = 0;

  for (const { mrId, mrName, list } of byMr.values()) {
    const u = userMap.get(mrId);
    const defaultPct = p.commPctOverride != null && p.commPctOverride > 0 ? p.commPctOverride : num(u?.commissionPct, 5);
    rows.push({ _kind: "group", _groupTitle: `smanname: ${mrName} (${defaultPct.toFixed(1)}%)` });
    let mAmt = 0, mComm = 0;
    for (const o of list) {
      const preGst = billPreGstAmount(o);
      const comm = round2((preGst * defaultPct) / 100);
      mAmt += preGst; mComm += comm;
      rows.push({
        _kind: "row",
        commPct: defaultPct,
        billNo: billNumberOf(o),
        billDate: fmtDmy(o.createdAt),
        partyName: str(o.partyName),
        vouchType: o.isReturn ? "Sales Return" : "Sales",
        amount: round2(preGst),
        commAmt: comm,
        isCash: Boolean(o.isCash) ? "Yes" : "No",
      });
    }
    gAmt += mAmt; gComm += mComm;
    chart.push({ label: mrName, value: round2(mComm) });
    rows.push({ _kind: "subtotal", partyName: `${mrName} Total`, amount: round2(mAmt), commAmt: round2(mComm) });
  }
  rows.push({ _kind: "grand", partyName: "Grand Total", amount: round2(gAmt), commAmt: round2(gComm) });

  return {
    columns: [
      { key: "commPct", label: "Comm %", type: "pct", align: "right" },
      { key: "billNo", label: "Bill No" },
      { key: "billDate", label: "Bill Date" },
      { key: "partyName", label: "Party Name" },
      { key: "vouchType", label: "Voucher" },
      { key: "amount", label: "Amount (Excl. GST)", type: "money", align: "right" },
      { key: "commAmt", label: "Commission Amt", type: "money", align: "right" },
      { key: "isCash", label: "IsCash", align: "center" },
    ],
    rows,
    chart: chart.sort((a, b) => b.value - a.value),
    summary: [
      { label: "Commission Base (Pre-GST)", value: round2(gAmt), type: "money" },
      { label: "Total Commission", value: round2(gComm), type: "money" },
      { label: "Salesmen Count", value: byMr.size, type: "qty" },
    ],
  };
}

/** #14 Salesman wise Top Selling Product. */
export async function reportSalesmanTopProducts(p: ReportParams): Promise<ReportResult> {
  const [orders, prodList, scSnap] = await Promise.all([
    loadOrders(p.from, p.to, p.mrId),
    loadProducts(),
    p.mobile ? db.doc("settings/saleControls").get() : Promise.resolve(null),
  ]);
  const prods = byIdMap(prodList);
  const byProd = new Map<string, { name: string; mfg: string; qty: number; free: number; amount: number }>();

  for (const o of orders) {
    if (o.isReturn) continue;
    for (const it of (o.items ?? []) as Array<Record<string, unknown>>) {
      const pid = str(it.productId);
      const mfg = str(it.mfg || prods.get(pid)?.company);
      if (p.manufacturer && mfg !== p.manufacturer) continue;
      const cur = byProd.get(pid || str(it.productName)) ?? { name: str(it.productName), mfg, qty: 0, free: 0, amount: 0 };
      cur.qty += num(it.qty);
      cur.free += num(it.free);
      cur.amount += num(it.taxable, num(it.qty) * num(it.rate) - num(it.discount));
      byProd.set(pid || str(it.productName), cur);
    }
  }

  const rows: ReportRow[] = [...byProd.values()]
    .map((r) => ({ ...r, totalQty: r.qty + r.free, amount: round2(r.amount) }))
    .sort((a, b) => b.totalQty - a.totalQty || b.amount - a.amount);

  if (p.mobile) {
    const soldCount = rows.length;
    const sc = (scSnap?.data() ?? {}) as Record<string, any>;
    const globalBlockedCos = new Set(((sc.blockedCompanies as unknown[]) ?? []).map((c) => str(c).trim().toLowerCase()));
    const globalAllowed = sc.mode === "onlySelected" ? new Set(((sc.allowedProductIds as unknown[]) ?? []).map(str)) : null;
    const mrRule = p.mrId ? ((sc.mrRules ?? {})[p.mrId] as Record<string, any> | undefined) : undefined;
    const mrBlockedProds = new Set(((mrRule?.blockedProductIds as unknown[]) ?? []).map(str));
    const mrBlockedCos = new Set(((mrRule?.blockedCompanies as unknown[]) ?? []).map((c) => str(c).trim().toLowerCase()));
    const mrAllowedProds = mrRule?.mode === "onlySelected" ? new Set(((mrRule?.allowedProductIds as unknown[]) ?? []).map(str)) : null;
    const mrAllowedCos = mrRule?.mode === "onlySelected" ? new Set(((mrRule?.allowedCompanies as unknown[]) ?? []).map((c) => str(c).trim().toLowerCase())) : null;

    const zeroRows: ReportRow[] = prodList
      .filter((prod) => {
        if (prod.active === false || prod.saleBlocked === true) return false;
        if (p.mrId && Array.isArray(prod.blockedMrIds) && prod.blockedMrIds.includes(p.mrId)) return false;
        const mfg = str(prod.company);
        if (p.manufacturer && mfg !== p.manufacturer) return false;
        const co = mfg.trim().toLowerCase();
        if (co && globalBlockedCos.has(co)) return false;
        if (globalAllowed && !globalAllowed.has(prod.id)) return false;
        if (mrRule) {
          if (mrBlockedProds.has(prod.id)) return false;
          if (co && mrBlockedCos.has(co)) return false;
          if (mrAllowedProds && !mrAllowedProds.has(prod.id) && !(co && mrAllowedCos?.has(co))) return false;
        }
        const name = str(prod.name);
        return !byProd.has(prod.id) && !byProd.has(name);
      })
      .map((prod) => ({
        name: str(prod.name),
        mfg: str(prod.company),
        qty: 0,
        free: 0,
        totalQty: 0,
        amount: 0,
      }))
      .sort((a, b) => str(a.name).localeCompare(str(b.name)));

    const allRows = [...rows, ...zeroRows];
    return {
      columns: [
        { key: "name", label: "Product Name" },
        { key: "qty", label: "Sold Qty", type: "qty", align: "right" },
        { key: "free", label: "Free", type: "qty", align: "right" },
        { key: "totalQty", label: "Total Qty", type: "qty", align: "right" },
        { key: "amount", label: "Amount (Excl. GST)", type: "money", align: "right" },
      ],
      rows: allRows,
      summary: [
        { label: "Products Sold", value: soldCount, type: "qty" },
        { label: "Total Qty + Free", value: sumKey(rows, "totalQty"), type: "qty" },
        { label: "Total Value", value: sumKey(rows, "amount"), type: "money" },
      ],
    };
  }

  return {
    columns: [
      { key: "name", label: "Product Name" },
      { key: "mfg", label: "Manufacturer" },
      { key: "qty", label: "Sold Qty", type: "qty", align: "right" },
      { key: "free", label: "Free", type: "qty", align: "right" },
      { key: "totalQty", label: "Total Qty", type: "qty", align: "right" },
      { key: "amount", label: "Amount (Excl. GST)", type: "money", align: "right" },
    ],
    rows,
    chart: rows.slice(0, 15).map((r) => ({ label: str(r.name), value: num(r.amount) })),
    summary: [
      { label: "Products Sold", value: rows.length, type: "qty" },
      { label: "Total Qty + Free", value: sumKey(rows, "totalQty"), type: "qty" },
      { label: "Total Value", value: sumKey(rows, "amount"), type: "money" },
    ],
  };
}

/** #15 No Bill Party list - last N days (default 90 days). */
export async function reportNoBillParties(p: ReportParams): Promise<ReportResult> {
  const daysThreshold = Math.max(1, num(p.inactiveDays, 90));
  const cutoffMs = Date.now() - daysThreshold * 864e5;
  const [recentOrders, parties] = await Promise.all([
    loadOrders(new Date(cutoffMs), new Date(), p.mrId),
    loadParties(p.mrId),
  ]);
  const billedInWindow = new Set(recentOrders.filter((o) => !o.isReturn).map((o) => str(o.partyId)));

  const rows: ReportRow[] = parties
    .filter((pt) => !billedInWindow.has(pt.id))
    .map((pt) => {
      const lastMs = tsToMs(pt.lastOrderAt);
      const daysIdle = lastMs ? Math.floor((Date.now() - lastMs) / 864e5) : 999;
      return {
        _highlight: (daysIdle >= daysThreshold ? "yellow" : undefined) as "yellow" | undefined,
        partyName: str(pt.name),
        partyType: str(pt.partyType) || "Party",
        areaName: str(pt.areaName) || "—",
        mobile: str(pt.mobile) || "—",
        salesman: str(pt.mrName) || "—",
        lastBillDate: lastMs ? fmtDmy(lastMs) : "Never",
        daysInactive: lastMs ? daysIdle : "90+ (Never)",
        outstanding: round2(num(pt.outstanding)),
      };
    })
    .sort((a, b) => num(b.outstanding) - num(a.outstanding) || str(a.partyName).localeCompare(str(b.partyName)));

  if (p.mobile) {
    return {
      columns: [
        { key: "partyName", label: "Party Name" },
        { key: "lastBillDate", label: "Last Bill Date" },
        { key: "daysInactive", label: "Days", align: "right" },
        { key: "outstanding", label: "Outstanding", type: "money", align: "right" },
      ],
      rows,
      summary: [
        { label: `Non-Billed (${daysThreshold}+ days)`, value: rows.length, type: "qty" },
        { label: "Total Active Parties", value: parties.length, type: "qty" },
        { label: "Due on Idle Parties", value: sumKey(rows, "outstanding"), type: "money" },
      ],
    };
  }

  return {
    columns: [
      { key: "partyName", label: "Party Name" },
      { key: "partyType", label: "Type" },
      { key: "areaName", label: "Area" },
      { key: "mobile", label: "Mobile" },
      { key: "salesman", label: "Salesman" },
      { key: "lastBillDate", label: "Last Bill Date" },
      { key: "daysInactive", label: "Days Idle", align: "right" },
      { key: "outstanding", label: "Outstanding", type: "money", align: "right" },
    ],
    rows,
    summary: [
      { label: `Non-Billed (${daysThreshold}+ days)`, value: rows.length, type: "qty" },
      { label: "Total Active Parties", value: parties.length, type: "qty" },
      { label: "Due on Idle Parties", value: sumKey(rows, "outstanding"), type: "money" },
    ],
  };
}

// =========================================================================
// Legacy Flutter Mobile App Report Aliases (kept so mobile app never breaks)
// =========================================================================

export async function reportLegacySalesByDate(p: ReportParams): Promise<ReportResult> {
  const orders = await loadOrders(p.from, p.to, p.mrId);
  if (p.mobile) {
    const byDay = new Map<string, { date: string; bills: number; total: number }>();
    for (const o of orders) {
      const d = str(o.dateKey);
      const cur = byDay.get(d) ?? { date: d, bills: 0, total: 0 };
      cur.bills += 1;
      cur.total = round2(cur.total + num(o.total));
      byDay.set(d, cur);
    }
    const rows = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
    return {
      columns: [
        { key: "date", label: "Date", type: "date" },
        { key: "bills", label: "Bills", type: "qty", align: "right" },
        { key: "total", label: "Net Sales", type: "money", align: "right" },
      ],
      rows,
      chart: [],
      summary: [
        { label: "Total sales", value: sumKey(rows, "total"), type: "money" },
        { label: "Bills", value: sumKey(rows, "bills"), type: "qty" },
      ],
    };
  }
  const byDayMr = new Map<string, { date: string; salesman: string; bills: number; total: number }>();
  const chartDay = new Map<string, number>();
  for (const o of orders) {
    const d = str(o.dateKey);
    const mr = str(o.mrName) || "Admin";
    const cur = byDayMr.get(`${d}|${mr}`) ?? { date: d, salesman: mr, bills: 0, total: 0 };
    cur.bills += 1;
    cur.total = round2(cur.total + num(o.total));
    byDayMr.set(`${d}|${mr}`, cur);
    inc(chartDay, d, num(o.total));
  }
  const rows = [...byDayMr.values()].sort((a, b) => a.date.localeCompare(b.date));
  return {
    columns: [
      { key: "date", label: "Date", type: "date" },
      { key: "salesman", label: "Salesman" },
      { key: "bills", label: "Bills", type: "qty", align: "right" },
      { key: "total", label: "Net Sales", type: "money", align: "right" },
    ],
    rows,
    chart: [...chartDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([label, value]) => ({ label: `${label.slice(8, 10)}/${label.slice(5, 7)}`, value: round2(value) })),
    summary: [
      { label: "Total sales", value: sumKey(rows, "total"), type: "money" },
      { label: "Bills", value: sumKey(rows, "bills"), type: "qty" },
    ],
  };
}

export async function reportOutstandingCollection(p: ReportParams): Promise<ReportResult> {
  const q = db.collection("payments").where("date", ">=", ts(p.from)).where("date", "<=", ts(p.to));
  const raw = snapDocs(await q.get()).filter((pay) => {
    if (str(pay.approval) === "rejected") return false;
    if (p.mrId && str(pay.mrId) !== p.mrId) return false;
    if (p.partyId && str(pay.partyId) !== p.partyId) return false;
    return true;
  });
  raw.sort((a, b) => tsToMs(b.date) - tsToMs(a.date));
  let approvedAmt = 0;
  let pendingAmt = 0;
  const rows: ReportRow[] = raw.map((pay) => {
    const amt = round2(num(pay.amount));
    const status = str(pay.approval) === "pending" ? "Pending" : "Approved";
    if (status === "Pending") pendingAmt = round2(pendingAmt + amt);
    else approvedAmt = round2(approvedAmt + amt);
    const allocs = Array.isArray(pay.billAllocations) ? (pay.billAllocations as Array<Record<string, unknown>>) : [];
    const billList = allocs.map((a) => str(a.billNo)).filter(Boolean);
    const cnAllocs = Array.isArray(pay.cnAllocations) ? (pay.cnAllocations as Array<Record<string, unknown>>) : [];
    const cnList = cnAllocs.map((a) => str(a.billNo)).filter(Boolean).map((n) => `CN ${n}`);
    const billNos = [...billList, ...cnList].join(", ") || "On-account";
    return {
      date: fmtDmy(pay.date),
      partyName: str(pay.partyName),
      billNos,
      salesman: str(pay.mrName) || "Admin",
      mode: str(pay.mode) || "Cash",
      amount: amt,
      status,
    };
  });
  return {
    columns: p.mobile
      ? [
          { key: "date", label: "Date" },
          { key: "partyName", label: "Party Name" },
          { key: "billNos", label: "Bill No." },
          { key: "mode", label: "Mode" },
          { key: "amount", label: "Amount", type: "money", align: "right" },
          { key: "status", label: "Status" },
        ]
      : [
          { key: "date", label: "Date" },
          { key: "partyName", label: "Party Name" },
          { key: "billNos", label: "Bill No." },
          { key: "salesman", label: "Salesman" },
          { key: "mode", label: "Mode" },
          { key: "amount", label: "Amount", type: "money", align: "right" },
          { key: "status", label: "Status" },
        ],
    rows,
    summary: [
      { label: "Total Collected", value: round2(approvedAmt + pendingAmt), type: "money" },
      { label: "Approved", value: round2(approvedAmt), type: "money" },
      { label: "Pending", value: round2(pendingAmt), type: "money" },
    ],
  };
}

export async function reportLegacyMrManufacturer(p: ReportParams): Promise<ReportResult> {
  const [orders, prodSnap] = await Promise.all([loadOrders(p.from, p.to, p.mrId), loadProducts()]);
  const mfgByProd = new Map(prodSnap.map((d) => [d.id, str(d.company)]));
  const acc = new Map<string, { mr: string; company: string; bills: Set<string>; qty: number; free: number; amount: number }>();
  const chartMap = new Map<string, number>();
  for (const o of orders) {
    const mr = str(o.mrName) || "Admin";
    for (const it of (o.items ?? []) as Array<Record<string, unknown>>) {
      const company = str(it.mfg) || mfgByProd.get(str(it.productId)) || "Other";
      if (p.manufacturer && company !== p.manufacturer) continue;
      const k = `${mr}|${company}`;
      const a = acc.get(k) ?? { mr, company, bills: new Set<string>(), qty: 0, free: 0, amount: 0 };
      a.bills.add(o.id);
      a.qty += num(it.qty);
      a.free += num(it.free);
      a.amount += num(it.amount, num(it.qty) * num(it.rate));
      acc.set(k, a);
      inc(chartMap, company, num(it.amount, num(it.qty) * num(it.rate)));
    }
  }
  const rows: ReportRow[] = [...acc.values()].map((a) => ({ mr: a.mr, company: a.company, bills: a.bills.size, qty: a.qty, free: a.free, amount: round2(a.amount) })).sort((a, b) => num(b.amount) - num(a.amount));
  return {
    columns: [
      { key: "mr", label: "Salesman" },
      { key: "company", label: "Manufacturer" },
      { key: "bills", label: "Bills", type: "qty", align: "right" },
      { key: "qty", label: "Qty", type: "qty", align: "right" },
      { key: "free", label: "Free", type: "qty", align: "right" },
      { key: "amount", label: "Amount", type: "money", align: "right" },
    ],
    rows,
    chart: [...chartMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([label, value]) => ({ label, value: round2(value) })),
    summary: [{ label: "Total sales", value: sumKey(rows, "amount"), type: "money" }, { label: "Companies", value: chartMap.size, type: "qty" }],
  };
}

export async function reportLegacyDoctorCommission(p: ReportParams): Promise<ReportResult> {
  const [orders, drSnap, partySnap, ruleSnap, overrideSnap, prodList] = await Promise.all([
    loadOrders(p.from, p.to, p.mrId),
    db.collection("doctors").where("active", "==", true).get(),
    db.collection("parties").where("active", "==", true).get(),
    db.collection("doctorCommissions").get(),
    db.collection("doctorRewardOverrides").get(),
    loadProducts(),
  ]);
  const doctors = new Map(drSnap.docs.map((d) => [d.id, d.data()]));
  const partyMap = new Map(partySnap.docs.map((d) => [d.id, d.data()]));
  const prodMap = byIdMap(prodList);
  const fromKey = istDayKey(p.from);
  const toKey = istDayKey(p.to);

  const partyToDrs = new Map<string, Set<string>>();
  const link = (drId: string, partyId: string) => {
    if (!drId || !partyId || !doctors.has(drId) || !partyMap.has(partyId)) return;
    const set = partyToDrs.get(partyId) ?? new Set<string>();
    set.add(drId);
    partyToDrs.set(partyId, set);
  };
  for (const d of drSnap.docs) {
    const data = d.data();
    const rp = str(data.relatedPartyId);
    if (rp) link(d.id, rp);
    if (Array.isArray(data.relatedPartyIds)) {
      for (const pid of data.relatedPartyIds) link(d.id, str(pid));
    }
  }
  for (const ps of partySnap.docs) {
    const r = str(ps.data().relatedDoctorId);
    if (r) link(r, ps.id);
  }

  const rules = new Map<string, number>();
  for (const d of ruleSnap.docs) {
    const r = d.data();
    const drKey = str(r.drCode || r.doctorId);
    const pctVal = r.pct != null ? num(r.pct) : num(r.commissionPct);
    if (drKey) rules.set(`${drKey}|${str(r.partyId)}|${str(r.productId)}`, pctVal);
  }

  const ovByKey = new Map<string, Array<Record<string, unknown>>>();
  for (const os of overrideSnap.docs) {
    const ov = os.data();
    const k = `${str(ov.drId)}|${str(ov.partyId)}|${str(ov.productId)}`;
    const list = ovByKey.get(k) ?? [];
    list.push(ov);
    ovByKey.set(k, list);
  }

  interface PartyProdAcc { productId: string; productName: string; qty: number; free: number; taxable: number; incentive: number; pctSet: Set<number> }
  interface ProdAcc { productId: string; productName: string; qty: number; free: number; taxable: number; incentive: number; pctSet: Set<number> }
  interface DrAcc {
    sales: number;
    commission: number;
    parties: Map<string, string>;
    orderIds: Set<string>;
    partyProducts: Map<string, PartyProdAcc>;
  }
  const acc = new Map<string, DrAcc>();

  for (const o of orders) {
    if (!SOLD_STATUSES.has(str(o.status)) && !o.isReturn) continue;
    const partyId = str(o.partyId);
    const linked = partyToDrs.get(partyId);
    if (!linked || linked.size === 0) continue;

    for (const it of (o.items ?? []) as Array<Record<string, unknown>>) {
      const pid = str(it.productId);
      const prodDoc = prodMap.get(pid);
      const pName = str(it.productName || prodDoc?.name || pid || "Product");
      const gstPct = num(it.gstPct ?? prodDoc?.gstPct);
      let taxable = 0;
      if (it.taxable != null) {
        taxable = num(it.taxable);
      } else if (it.gross != null) {
        taxable = num(it.gross) - num(it.discount);
      } else if (it.gst != null) {
        taxable = num(it.amount) - num(it.gst);
      } else {
        const amt = num(it.amount);
        taxable = gstPct > 0 ? round2(amt / (1 + gstPct / 100)) : amt;
      }
      if (o.isReturn && taxable > 0) taxable = -taxable;
      const sign = o.isReturn ? -1 : 1;
      const qty = sign * Math.abs(num(it.qty));
      const free = sign * Math.abs(num(it.free));

      for (const drId of linked) {
        const drData = doctors.get(drId);
        if (!drData) continue;
        const isBizMode = str(drData.rewardMode) === "biz";
        const pct = isBizMode ? 100 : (rules.get(`${drId}|${partyId}|${pid}`) ?? num(drData.commissionPct));
        const lineIncentive = isBizMode ? taxable : (taxable * pct) / 100;

        let a = acc.get(drId);
        if (!a) {
          a = { sales: 0, commission: 0, parties: new Map(), orderIds: new Set(), partyProducts: new Map() };
          acc.set(drId, a);
        }
        a.parties.set(partyId, str(o.partyName || partyMap.get(partyId)?.name || partyId));
        a.orderIds.add(o.id);

        const ppKey = `${partyId}|${pid}`;
        const pa = a.partyProducts.get(ppKey) ?? { productId: pid, productName: pName, qty: 0, free: 0, taxable: 0, incentive: 0, pctSet: new Set<number>() };
        pa.qty += qty;
        pa.free += free;
        pa.taxable += taxable;
        pa.incentive += lineIncentive;
        pa.pctSet.add(pct);
        a.partyProducts.set(ppKey, pa);
      }
    }
  }

  const doctorDetails = [...acc.entries()]
    .map(([drId, a]) => {
      const dr = doctors.get(drId)!;
      const mergedProds = new Map<string, ProdAcc>();
      const byParty = new Map<string, { partyId: string; partyName: string; sales: number; incentive: number; products: Map<string, ProdAcc> }>();
      let adjDrSales = 0;
      let adjDrCommission = 0;

      for (const [ppKey, pa] of a.partyProducts.entries()) {
        const partyId = ppKey.split("|")[0] ?? "";
        const partyName = a.parties.get(partyId) ?? partyId;
        const ovList = ovByKey.get(`${drId}|${partyId}|${pa.productId}`) ?? [];
        const exactOv = ovList.find((o) => str(o.from) === fromKey && str(o.to) === toKey);
        let effQty = pa.qty;
        if (exactOv) {
          effQty = num(exactOv.adjustedQty);
        } else {
          const contained = ovList.filter((o) => str(o.from) >= fromKey && str(o.to) <= toKey && num(o.deltaQty) !== 0);
          if (contained.length > 0) {
            effQty = pa.qty + contained.reduce((s, o) => s + num(o.deltaQty), 0);
          }
        }
        const factor = effQty !== pa.qty && pa.qty !== 0 ? effQty / pa.qty : 1;
        const isBizDr = str(dr.rewardMode) === "biz";
        const adjTaxable = pa.taxable * factor;
        const adjInc = Math.round(isBizDr ? adjTaxable : pa.incentive * factor);
        adjDrSales += adjTaxable;
        adjDrCommission += adjInc;

        const ptAcc = byParty.get(partyId) ?? {
          partyId,
          partyName,
          sales: 0,
          incentive: 0,
          products: new Map<string, ProdAcc>(),
        };
        ptAcc.sales += adjTaxable;
        ptAcc.incentive += adjInc;
        const ppAcc = ptAcc.products.get(pa.productId) ?? {
          productId: pa.productId,
          productName: pa.productName,
          qty: 0,
          free: 0,
          taxable: 0,
          incentive: 0,
          pctSet: new Set<number>(),
        };
        ppAcc.qty += effQty;
        ppAcc.free += pa.free;
        ppAcc.taxable += adjTaxable;
        ppAcc.incentive += adjInc;
        pa.pctSet.forEach((v) => ppAcc.pctSet.add(v));
        ptAcc.products.set(pa.productId, ppAcc);
        byParty.set(partyId, ptAcc);

        const m = mergedProds.get(pa.productId) ?? {
          productId: pa.productId,
          productName: pa.productName,
          qty: 0,
          free: 0,
          taxable: 0,
          incentive: 0,
          pctSet: new Set<number>(),
        };
        m.qty += effQty;
        m.free += pa.free;
        m.taxable += adjTaxable;
        m.incentive += adjInc;
        pa.pctSet.forEach((v) => m.pctSet.add(v));
        mergedProds.set(pa.productId, m);
      }

      const sales = round2(adjDrSales);
      const incentive = Math.round(adjDrCommission);
      const isBizDr = str(dr.rewardMode) === "biz";
      const pct = isBizDr ? 100 : (Math.abs(sales) > 0.01 ? round2((incentive / sales) * 100) : num(dr.commissionPct));
      const mapProd = (pa: ProdAcc) => ({
        productId: pa.productId,
        productName: pa.productName,
        qty: round2(pa.qty),
        free: pa.free,
        taxable: round2(pa.taxable),
        pct: isBizDr ? 100 : (Math.abs(pa.taxable) > 0.01 ? round2((pa.incentive / pa.taxable) * 100) : ([...pa.pctSet][0] ?? 0)),
        incentive: Math.round(pa.incentive),
      });
      const products = [...mergedProds.values()]
        .map(mapProd)
        .sort((x, y) => Math.abs(y.incentive) - Math.abs(x.incentive) || x.productName.localeCompare(y.productName));
      const parties = [...byParty.values()]
        .map((pt) => ({
          partyId: pt.partyId,
          partyName: pt.partyName,
          sales: round2(pt.sales),
          incentive: Math.round(pt.incentive),
          products: [...pt.products.values()]
            .map(mapProd)
            .sort((x, y) => x.productName.localeCompare(y.productName)),
        }))
        .sort((x, y) => x.partyName.localeCompare(y.partyName));
      return {
        drId,
        drName: str(dr.name),
        drArea: str(dr.areaName),
        defaultPct: num(dr.commissionPct),
        rewardMode: isBizDr ? "biz" : "pct",
        billCount: a.orderIds.size,
        parties,
        sales,
        pct,
        incentive,
        products,
      };
    })
    .sort((a, b) => b.incentive - a.incentive || b.sales - a.sales);

  const rows: ReportRow[] = doctorDetails.map((d) => ({
    doctor: d.drName,
    party: d.parties.map((x) => x.partyName).slice(0, 3).join(", "),
    sales: d.sales,
    pct: d.pct,
    commission: d.incentive,
  }));

  return {
    columns: [
      { key: "doctor", label: "Doctor" },
      { key: "party", label: "Party" },
      { key: "sales", label: "Sales (Pre-GST)", type: "money", align: "right" },
      { key: "pct", label: "Comm %", type: "pct", align: "right" },
      { key: "commission", label: "Incentive", type: "money", align: "right" },
    ],
    rows,
    chart: rows.slice(0, 10).map((r) => ({ label: str(r.doctor), value: num(r.commission) })),
    summary: [
      { label: "Total incentive", value: sumKey(rows, "commission"), type: "money" },
      { label: "Linked sales", value: sumKey(rows, "sales"), type: "money" },
    ],
    doctors: doctorDetails,
  };
}

export async function reportLegacyVisitSummary(p: ReportParams): Promise<ReportResult> {
  let q: FirebaseFirestore.Query = db.collection("visits").where("visitAt", ">=", ts(p.from)).where("visitAt", "<=", ts(p.to));
  if (p.mrId) q = q.where("mrId", "==", p.mrId);
  const visits = snapDocs(await q.get());
  const acc = new Map<string, { salesman: string; visits: number; doctors: Set<string>; days: Set<string> }>();
  for (const v of visits) {
    const k = str(v.mrName) || "Unknown";
    const a = acc.get(k) ?? { salesman: k, visits: 0, doctors: new Set<string>(), days: new Set<string>() };
    a.visits += 1;
    a.doctors.add(str(v.doctorName));
    a.days.add(str(v.dateKey));
    acc.set(k, a);
  }
  const rows: ReportRow[] = [...acc.values()]
    .map((a) => ({ salesman: a.salesman, visits: a.visits, uniqueDoctors: a.doctors.size, activeDays: a.days.size, avgPerDay: round2(a.visits / Math.max(1, a.days.size)) }))
    .sort((a, b) => num(b.visits) - num(a.visits));
  return {
    columns: [
      { key: "salesman", label: "Salesman" }, { key: "visits", label: "Visits", type: "qty", align: "right" },
      { key: "uniqueDoctors", label: "Doctors", type: "qty", align: "right" }, { key: "activeDays", label: "Days", type: "qty", align: "right" },
      { key: "avgPerDay", label: "Avg/day", type: "qty", align: "right" },
    ],
    rows,
    chart: rows.map((r) => ({ label: str(r.salesman), value: num(r.visits) })),
    summary: [{ label: "Total visits", value: sumKey(rows, "visits"), type: "qty" }],
  };
}
