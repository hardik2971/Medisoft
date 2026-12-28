import { db, num, round2, str } from "./common";
import {
  billNumberOf,
  billPreGstAmount,
  byIdMap,
  fmtDmy,
  inc,
  isRegisteredTaxParty,
  loadAuditLogs,
  loadBatches,
  loadBookEntries,
  loadCashBankAccounts,
  loadCompanySettings,
  loadExpenseCategories,
  loadExpenses,
  loadLedgers,
  loadOrders,
  loadOrdersAll,
  loadParties,
  loadPayments,
  loadProducts,
  loadPurchases,
  loadSampleIssues,
  loadSupplierPayments,
  loadSuppliers,
  ReportParams,
  ReportResult,
  ReportRow,
  Row,
  SOLD_STATUSES,
  splitGst,
  sumKey,
  TAccountSection,
  tsToMs,
} from "./reportUtils";

const drCr = (v: number) => `${round2(Math.abs(v)).toFixed(2)} ${v >= 0 ? "D" : "C"}`;

/** #16 Ledger Report ListWise (Party / Supplier / General Ledger / Expense Category). */
export async function reportLedgerListwise(p: ReportParams): Promise<ReportResult> {
  const fromMs = p.from.getTime();
  const toMs = p.to.getTime();
  const kind = p.ledgerKind || (p.partyId ? "party" : p.supplierId ? "supplier" : "party");

  const [parties, suppliers, ledgers, cats, orders, purchases, payments, supPays, bookEntries, expenses] = await Promise.all([
    loadParties(),
    loadSuppliers(),
    loadLedgers(),
    loadExpenseCategories(),
    loadOrdersAll(),
    loadPurchases(),
    loadPayments(),
    loadSupplierPayments(),
    loadBookEntries(),
    loadExpenses(),
  ]);

  let targetId = p.ledgerId || (kind === "party" ? p.partyId : kind === "supplier" ? p.supplierId : "") || "";
  if (!targetId) {
    targetId = kind === "party" ? (parties[0]?.id ?? "") : kind === "supplier" ? (suppliers[0]?.id ?? "") : kind === "expense" ? (cats[0]?.id ?? "") : (ledgers[0]?.id ?? "");
  }

  interface LedgerTx {
    ms: number;
    billDate: string;
    vouNo: string;
    desc: string;
    chequeBill: string;
    debit: number;
    credit: number;
  }

  let accName = "—";
  let accHead = "GENERAL LEDGER";
  let gstin = "—";
  let pan = "—";
  let address = "—";
  let openingConfig = 0;
  const allTx: LedgerTx[] = [];

  if (kind === "party") {
    const pt = byIdMap(parties).get(targetId);
    accName = str(pt?.name) || "Select Party";
    accHead = "SUNDRY DEBTORS";
    gstin = str(pt?.gstNo) || "—";
    pan = gstin.length >= 12 ? gstin.slice(2, 12) : "—";
    address = str(pt?.address || pt?.areaName) || "—";
    openingConfig = num(pt?.openingBalance);

    for (const o of orders) {
      if (o.partyId !== targetId) continue;
      if (!o.isReturn && !SOLD_STATUSES.has(str(o.status))) continue;
      const ms = tsToMs(o.billedAt ?? o.createdAt);
      const amt = Math.abs(num(o.total));
      if (o.isReturn) {
        allTx.push({ ms, billDate: fmtDmy(ms), vouNo: `SR-${billNumberOf(o)}`, desc: `To Sales Return (${str(o.returnType) || "normal"})`, chequeBill: billNumberOf(o), debit: 0, credit: round2(amt) });
      } else {
        allTx.push({ ms, billDate: fmtDmy(ms), vouNo: `SL-${billNumberOf(o)}`, desc: `To Sales Bill (${str(o.mrName) || "Direct"})`, chequeBill: billNumberOf(o), debit: round2(amt), credit: 0 });
      }
    }
    for (const py of payments) {
      if (py.partyId !== targetId) continue;
      const ms = tsToMs(py.date ?? py.createdAt);
      allTx.push({ ms, billDate: fmtDmy(ms), vouNo: `RC-${py.id.slice(-4).toUpperCase()}`, desc: `By ${str(py.mode) || "Receipt"}${py.reference ? ` · ${str(py.reference)}` : ""}`, chequeBill: str(py.reference) || "—", debit: 0, credit: round2(num(py.amount)) });
    }
    for (const be of bookEntries) {
      if (be.accountKind === "party" && be.accountId === targetId && !be.paymentId) {
        const ms = tsToMs(be.date);
        const amt = round2(num(be.amount));
        const isReceipt = be.type === "receipt";
        allTx.push({ ms, billDate: fmtDmy(ms), vouNo: str(be.voucherNo) || `BK-${be.id.slice(-4)}`, desc: `${isReceipt ? "By" : "To"} ${str(be.narration) || str(be.mode)}`, chequeBill: str(be.chequeNo) || "—", debit: isReceipt ? 0 : amt, credit: isReceipt ? amt : 0 });
      }
    }
  } else if (kind === "supplier") {
    const sup = byIdMap(suppliers).get(targetId);
    accName = str(sup?.name) || "Select Supplier";
    accHead = "SUNDRY CREDITORS";
    gstin = str(sup?.gstNo) || "—";
    pan = gstin.length >= 12 ? gstin.slice(2, 12) : "—";
    address = str(sup?.address || sup?.city) || "—";
    openingConfig = -Math.abs(num(sup?.openingBalance));

    for (const b of purchases) {
      if (b.supplierId !== targetId) continue;
      const ms = tsToMs(b.billDate ?? b.createdAt);
      const amt = Math.abs(num(b.total));
      if (b.isReturn) {
        allTx.push({ ms, billDate: fmtDmy(ms), vouNo: `PR-${str(b.billNo)}`, desc: `To Purchase Return (${str(b.returnType) || "damaged"})`, chequeBill: str(b.billNo), debit: round2(amt), credit: 0 });
      } else {
        allTx.push({ ms, billDate: fmtDmy(ms), vouNo: `PU-${str(b.billNo)}`, desc: `By Purchase Bill`, chequeBill: str(b.billNo), debit: 0, credit: round2(amt) });
      }
    }
    for (const sp of supPays) {
      if (sp.supplierId !== targetId) continue;
      const ms = tsToMs(sp.date ?? sp.createdAt);
      allTx.push({ ms, billDate: fmtDmy(ms), vouNo: `PY-${sp.id.slice(-4).toUpperCase()}`, desc: `To ${str(sp.mode) || "Payment"}${sp.narration ? ` · ${str(sp.narration)}` : ""}`, chequeBill: str(sp.chequeNo || sp.reference) || "—", debit: round2(num(sp.amount)), credit: 0 });
    }
    for (const be of bookEntries) {
      if (be.accountKind === "supplier" && be.accountId === targetId && !be.supplierPaymentId) {
        const ms = tsToMs(be.date);
        const amt = round2(num(be.amount));
        const isPay = be.type === "payment";
        allTx.push({ ms, billDate: fmtDmy(ms), vouNo: str(be.voucherNo) || `BK-${be.id.slice(-4)}`, desc: `${isPay ? "To" : "By"} ${str(be.narration) || str(be.mode)}`, chequeBill: str(be.chequeNo) || "—", debit: isPay ? amt : 0, credit: isPay ? 0 : amt });
      }
    }
  } else if (kind === "expense") {
    const cat = byIdMap(cats).get(targetId);
    accName = str(cat?.name) || "Expense Head";
    accHead = "INDIRECT EXPENSES";
    for (const ex of expenses) {
      if (ex.categoryId !== targetId) continue;
      const ms = tsToMs(ex.date ?? ex.createdAt);
      const amt = round2(num(ex.amount));
      const isIn = ex.type === "in";
      allTx.push({ ms, billDate: fmtDmy(ms), vouNo: `EX-${ex.id.slice(-4).toUpperCase()}`, desc: `${str(ex.paidTo) ? `${str(ex.paidTo)} · ` : ""}${str(ex.note) || str(ex.mode)}`, chequeBill: str(ex.mode), debit: isIn ? 0 : amt, credit: isIn ? amt : 0 });
    }
  } else {
    const led = byIdMap(ledgers).get(targetId);
    accName = str(led?.name) || "Ledger";
    accHead = str(led?.group) || "GENERAL LEDGER";
    openingConfig = num(led?.openingBalance);
    for (const be of bookEntries) {
      if (be.accountKind === "ledger" && be.accountId === targetId) {
        const ms = tsToMs(be.date);
        const amt = round2(num(be.amount));
        const isPay = be.type === "payment";
        allTx.push({ ms, billDate: fmtDmy(ms), vouNo: str(be.voucherNo) || `BK-${be.id.slice(-4)}`, desc: str(be.narration) || str(be.mode), chequeBill: str(be.chequeNo) || "—", debit: isPay ? amt : 0, credit: isPay ? 0 : amt });
      }
    }
  }

  allTx.sort((a, b) => a.ms - b.ms);
  const priorDelta = allTx.filter((t) => t.ms < fromMs).reduce((s, t) => s + t.debit - t.credit, 0);
  const openingBal = round2(openingConfig + priorDelta);
  const inRange = allTx.filter((t) => t.ms >= fromMs && t.ms <= toMs);

  let running = openingBal;
  let totDr = 0, totCr = 0;
  const rows: ReportRow[] = [
    { _kind: "sub", description: "Opening Balance", debitAmt: openingBal >= 0 ? openingBal : 0, creditAmt: openingBal < 0 ? Math.abs(openingBal) : 0, balanceAmt: drCr(openingBal) },
  ];

  for (const t of inRange) {
    running = round2(running + t.debit - t.credit);
    totDr += t.debit; totCr += t.credit;
    rows.push({
      _kind: "row",
      billDate: t.billDate,
      vouNo: t.vouNo,
      description: t.desc,
      chequeBill: t.chequeBill,
      debitAmt: t.debit,
      creditAmt: t.credit,
      balanceAmt: drCr(running),
    });
  }
  rows.push({
    _kind: "grand",
    description: "Closing Balance",
    debitAmt: round2(totDr),
    creditAmt: round2(totCr),
    balanceAmt: drCr(running),
  });

  return {
    columns: [
      { key: "billDate", label: "BillDate" },
      { key: "vouNo", label: "BillVou#" },
      { key: "description", label: "Description" },
      { key: "chequeBill", label: "Cheque/Bill" },
      { key: "debitAmt", label: "DebitAmt.", type: "money", align: "right" },
      { key: "creditAmt", label: "CreditAmt.", type: "money", align: "right" },
      { key: "balanceAmt", label: "BalanceAmt.", align: "right" },
    ],
    rows,
    headerMeta: [
      { label: "Account Name", value: accName },
      { label: "Account Head", value: accHead },
      { label: "PAN No.", value: pan },
      { label: "GSTIN", value: gstin },
      { label: "Address", value: address },
    ],
    summary: [
      { label: "Opening Balance", value: drCr(openingBal) },
      { label: "Total Debit", value: round2(totDr), type: "money" },
      { label: "Total Credit", value: round2(totCr), type: "money" },
      { label: "Closing Balance", value: drCr(running) },
    ],
  };
}

/** #17 Cash Book Report & #18 Bank Book Report [Only Admin]. */
export async function reportCashBankBook(p: ReportParams, bookKind: "cash" | "bank"): Promise<ReportResult> {
  const fromMs = p.from.getTime();
  const toMs = p.to.getTime();
  const [accounts, entries] = await Promise.all([loadCashBankAccounts(), loadBookEntries()]);
  const matchingAccs = accounts.filter((a) => a.book === bookKind);
  const selectedAcc = (p.bookId ? matchingAccs.find((a) => a.id === p.bookId) : null) ?? matchingAccs[0];
  const accId = selectedAcc?.id;
  const accTitle = str(selectedAcc?.name) || (bookKind === "cash" ? "CASH BOOK A/C" : "BANK BOOK A/C");

  const relevant = entries
    .filter((e) => e.book === bookKind && (!accId || !e.accountBookId || e.accountBookId === accId))
    .map((e) => ({ e, ms: tsToMs(e.date ?? e.createdAt) }))
    .sort((a, b) => a.ms - b.ms);

  const priorNet = relevant
    .filter((x) => x.ms < fromMs)
    .reduce((s, { e }) => s + (e.type === "receipt" ? num(e.amount) : -num(e.amount)), 0);
  const openingBal = round2(num(selectedAcc?.openingBalance) + priorNet);

  let running = openingBal;
  let totDeposit = 0, totWithdraw = 0;
  const rows: ReportRow[] = [
    { _kind: "sub", accountName: "Opening Balance", deposit: openingBal >= 0 ? openingBal : 0, withdraw: openingBal < 0 ? Math.abs(openingBal) : 0, balance: round2(openingBal) },
  ];

  for (const { e, ms } of relevant) {
    if (ms < fromMs || ms > toMs) continue;
    const isDr = e.type === "receipt";
    const amt = round2(num(e.amount));
    const dep = isDr ? amt : 0;
    const wit = isDr ? 0 : amt;
    running = round2(running + dep - wit);
    totDeposit += dep;
    totWithdraw += wit;
    const descParts = [str(e.accountName), str(e.paidTo) ? `(To: ${str(e.paidTo)})` : "", str(e.narration)].filter(Boolean).join(" — ");
    rows.push({
      _kind: "row",
      date: fmtDmy(ms),
      vouNo: str(e.voucherNo) || e.id.slice(-5).toUpperCase(),
      accountName: descParts,
      chequeNo: str(e.chequeNo) || str(e.mode) || "—",
      deposit: dep,
      withdraw: wit,
      balance: running,
    });
  }
  rows.push({
    _kind: "grand",
    accountName: `${accTitle} Total / Closing Balance`,
    deposit: round2(totDeposit),
    withdraw: round2(totWithdraw),
    balance: running,
  });

  return {
    columns: [
      { key: "date", label: "Date" },
      { key: "vouNo", label: "Vou#" },
      { key: "accountName", label: "Account Name / Narration" },
      { key: "chequeNo", label: "ChequeNo. / Mode" },
      { key: "deposit", label: "Deposit (Dr)", type: "money", align: "right" },
      { key: "withdraw", label: "Withdraw (Cr)", type: "money", align: "right" },
      { key: "balance", label: "Balance", type: "money", align: "right" },
    ],
    rows,
    headerMeta: [{ label: "Account Book", value: accTitle }],
    summary: [
      { label: "Opening Balance", value: round2(openingBal), type: "money" },
      { label: "Total Deposit (Dr)", value: round2(totDeposit), type: "money" },
      { label: "Total Withdraw (Cr)", value: round2(totWithdraw), type: "money" },
      { label: "Closing Balance", value: round2(running), type: "money" },
    ],
  };
}

/** #22 Partywise Outstanding & #23 Salesman - Partywise Outstanding. */
export async function reportOutstanding(p: ReportParams, groupBySalesman: boolean): Promise<ReportResult> {
  const [orders, parties] = await Promise.all([loadOrdersAll(), loadParties(p.mrId)]);
  const partyMap = byIdMap(parties);
  const partyIdsAllowed = p.mrId ? new Set(parties.map((pt) => pt.id)) : null;
  const asOfMs = p.to.getTime();
  const minDays = num(p.inactiveDays, 0);

  const openBills = orders
    .filter((o) => {
      if (o.isReturn || !SOLD_STATUSES.has(str(o.status))) return false;
      if (p.partyId && o.partyId !== p.partyId) return false;
      if (partyIdsAllowed && !partyIdsAllowed.has(str(o.partyId)) && o.mrId !== p.mrId) return false;
      const ms = tsToMs(o.billedAt ?? o.createdAt);
      if (ms > asOfMs) return false;
      const rem = round2(num(o.total) - num(o.paidAmount));
      if (rem <= 0.01) return false;
      const days = Math.max(0, Math.floor((asOfMs - ms) / 864e5));
      if (minDays > 0 && days < minDays) return false;
      return true;
    })
    .sort((a, b) => tsToMs(a.billedAt ?? a.createdAt) - tsToMs(b.billedAt ?? b.createdAt));

  type PartyBucket = { party: Row | undefined; name: string; mr: string; bills: Row[] };
  const buildPartyBlock = (bucket: PartyBucket, rows: ReportRow[]) => {
    const pt = bucket.party;
    const header = `${bucket.name}${pt?.code ? `[${str(pt.code)}]` : ""}${pt?.mobile ? `(${str(pt.mobile)})` : ""}${pt?.address ? `(${str(pt.address)})` : ""}`;
    rows.push({ _kind: "sub", _groupTitle: header });
    let running = 0, pBill = 0, pPaid = 0, pRem = 0;
    for (const o of bucket.bills) {
      const ms = tsToMs(o.billedAt ?? o.createdAt);
      const billAmt = round2(num(o.total));
      const paidAmt = round2(num(o.paidAmount));
      const rem = round2(billAmt - paidAmt);
      running = round2(running + rem);
      pBill += billAmt; pPaid += paidAmt; pRem += rem;
      const days = Math.max(0, Math.floor((asOfMs - ms) / 864e5));
      rows.push({
        _kind: "row",
        ...(days >= 90 ? { _highlight: "red" as const } : days >= 60 ? { _highlight: "yellow" as const } : {}),
        billDate: fmtDmy(ms),
        billNo: billNumberOf(o),
        billAmt,
        paidAmt,
        remaining: rem,
        finalAmt: running,
        days,
        salesman: str(o.mrName) || bucket.mr || "—",
      });
    }
    rows.push({
      _kind: "subtotal",
      billNo: `Total: ${bucket.bills.length}`,
      billAmt: round2(pBill),
      paidAmt: round2(pPaid),
      remaining: round2(pRem),
    });
    return { count: bucket.bills.length, bill: pBill, paid: pPaid, rem: pRem };
  };

  const rows: ReportRow[] = [];
  let gCount = 0, gBill = 0, gPaid = 0, gRem = 0;
  const chartMap = new Map<string, number>();

  if (groupBySalesman) {
    const byMr = new Map<string, Map<string, PartyBucket>>();
    for (const o of openBills) {
      const pt = partyMap.get(str(o.partyId));
      const mr = str(o.mrName) || str(pt?.mrName) || "Unassigned";
      const pid = str(o.partyId) || str(o.partyName);
      if (!byMr.has(mr)) byMr.set(mr, new Map());
      const pMap = byMr.get(mr)!;
      const b = pMap.get(pid) ?? { party: pt, name: str(o.partyName), mr, bills: [] };
      b.bills.push(o);
      pMap.set(pid, b);
    }
    for (const [mr, pMap] of [...byMr.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      rows.push({ _kind: "group", _groupTitle: mr });
      let mCount = 0, mBill = 0, mPaid = 0, mRem = 0;
      for (const bucket of [...pMap.values()].sort((a, b) => a.name.localeCompare(b.name))) {
        const res = buildPartyBlock(bucket, rows);
        mCount += res.count; mBill += res.bill; mPaid += res.paid; mRem += res.rem;
      }
      gCount += mCount; gBill += mBill; gPaid += mPaid; gRem += mRem;
      inc(chartMap, mr, mRem);
      rows.push({
        _kind: "subtotal",
        billNo: `${mr} Total (${mCount} bills)`,
        billAmt: round2(mBill),
        paidAmt: round2(mPaid),
        remaining: round2(mRem),
      });
    }
  } else {
    const byParty = new Map<string, PartyBucket>();
    for (const o of openBills) {
      const pt = partyMap.get(str(o.partyId));
      const pid = str(o.partyId) || str(o.partyName);
      const b = byParty.get(pid) ?? { party: pt, name: str(o.partyName), mr: str(o.mrName), bills: [] };
      b.bills.push(o);
      byParty.set(pid, b);
    }
    for (const bucket of [...byParty.values()].sort((a, b) => a.name.localeCompare(b.name))) {
      const res = buildPartyBlock(bucket, rows);
      gCount += res.count; gBill += res.bill; gPaid += res.paid; gRem += res.rem;
      inc(chartMap, bucket.name, res.rem);
    }
  }

  rows.push({
    _kind: "grand",
    billNo: `GrandTotal: ${gCount}`,
    billAmt: round2(gBill),
    paidAmt: round2(gPaid),
    remaining: round2(gRem),
  });

  return {
    columns: [
      { key: "billDate", label: "BillDate" },
      { key: "billNo", label: "BillNo" },
      { key: "billAmt", label: "BillAmt.", type: "money", align: "right" },
      { key: "paidAmt", label: "PaidAmt.", type: "money", align: "right" },
      { key: "remaining", label: "Remaining", type: "money", align: "right" },
      { key: "finalAmt", label: "FinalAmt", type: "money", align: "right" },
      { key: "days", label: "Days", type: "qty", align: "right" },
      { key: "salesman", label: "Salesman" },
    ],
    rows,
    chart: [...chartMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([label, value]) => ({ label, value: round2(value) })),
    summary: [
      { label: "Open Bills", value: gCount, type: "qty" },
      { label: "Total Bill Amt", value: round2(gBill), type: "money" },
      { label: "Total Paid", value: round2(gPaid), type: "money" },
      { label: "Net Remaining", value: round2(gRem), type: "money" },
    ],
  };
}

/** #24 Entry details Report & #25 Log Report (only change bill Entry) [Only Admin]. */
export async function reportEntryAuditLog(p: ReportParams, onlyEdits: boolean): Promise<ReportResult> {
  const [logs, orders] = await Promise.all([loadAuditLogs(p.from, p.to), loadOrders(p.from, p.to, undefined, true)]);
  const seenDocIds = new Set<string>();
  const rows: ReportRow[] = [];

  for (const l of logs) {
    const entryType = str(l.entryType) || "Add";
    const vouch = str(l.vouchType) || "SL";
    if (onlyEdits && entryType === "Add") continue;
    if (p.entryType && p.entryType !== "all" && entryType !== p.entryType) continue;
    if (p.vouchType && p.vouchType !== "all" && vouch !== p.vouchType) continue;
    if (p.mrId && str(l.userId) !== p.mrId) continue;
    seenDocIds.add(`${str(l.docId)}__${entryType}`);
    rows.push({
      _kind: "row",
      _ms: tsToMs(l.entryDate),
      _highlight: entryType === "Delete" ? ("red" as const) : entryType === "Edit" ? ("yellow" as const) : undefined,
      vouchType: vouch,
      bookCode: str(l.bookCode) || vouch,
      invoiceNo: str(l.invoiceNo) || "—",
      userName: str(l.userName) || "Admin",
      entryDate: fmtDmy(l.entryDate),
      machineName: str(l.machineName) || "Admin Web",
      entryType,
      partyName: str(l.partyName),
      ...(onlyEdits ? { prevAmount: l.prevAmount != null ? num(l.prevAmount) : null, note: str(l.note) || "—" } : {}),
      amount: round2(num(l.amount)),
      invDate: fmtDmy(l.invDate ?? l.entryDate),
    });
  }

  // Fallback backfill from order timeline for historical orders before auditLogs collection existed
  for (const o of orders) {
    const timeline = (o.timeline ?? []) as Array<Record<string, unknown>>;
    const invNo = billNumberOf(o);
    const vouch = o.isReturn ? "SR" : "SL";
    if (p.vouchType && p.vouchType !== "all" && vouch !== p.vouchType) continue;
    for (const tl of timeline) {
      const note = str(tl.note);
      const isEdit = note.toLowerCase().includes("modified") || note.toLowerCase().includes("edit") || note.toLowerCase().includes("billed");
      const entryType = isEdit ? "Edit" : "Add";
      if (onlyEdits && entryType !== "Edit") continue;
      if (p.entryType && p.entryType !== "all" && entryType !== p.entryType) continue;
      if (seenDocIds.has(`${o.id}__${entryType}`)) continue;
      rows.push({
        _kind: "row",
        _ms: tsToMs(tl.at ?? o.createdAt),
        _highlight: entryType === "Edit" ? ("yellow" as const) : undefined,
        vouchType: vouch,
        bookCode: str(o.bookCode) || "SLTICAS",
        invoiceNo: invNo,
        userName: str(tl.by || o.updatedBy || o.mrName) || "Admin",
        entryDate: fmtDmy(tl.at ?? o.createdAt),
        machineName: "Order Timeline",
        entryType,
        partyName: str(o.partyName),
        ...(onlyEdits ? { prevAmount: null, note: note || `Status: ${str(tl.status)}` } : {}),
        amount: round2(num(o.total)),
        invDate: fmtDmy(o.createdAt),
      });
    }
  }

  rows.sort((a, b) => num(b._ms) - num(a._ms));

  return {
    columns: [
      { key: "vouchType", label: "Vouch Type" },
      { key: "bookCode", label: "Book Code" },
      { key: "invoiceNo", label: "Invoice No" },
      { key: "userName", label: "User Name" },
      { key: "entryDate", label: "Entry Date" },
      { key: "machineName", label: "Machine Name" },
      { key: "entryType", label: "Entry Type" },
      { key: "partyName", label: "Party Name" },
      ...(onlyEdits
        ? [
            { key: "prevAmount", label: "Prev Amt", type: "money" as const, align: "right" as const },
            { key: "note", label: "Change Detail" },
          ]
        : []),
      { key: "amount", label: "Amount", type: "money", align: "right" },
      { key: "invDate", label: "Inv Date" },
    ],
    rows,
    summary: [
      { label: onlyEdits ? "Edited / Deleted Entries" : "Total Entries", value: rows.length, type: "qty" },
      { label: "Total Edits", value: rows.filter((r) => r.entryType === "Edit").length, type: "qty" },
      { label: "Total Amount", value: sumKey(rows, "amount"), type: "money" },
    ],
  };
}

/** #26 GST Report - Govt. Format (GSTR-1 B2B / B2CS / CDNR / HSN / Purchase ITC / GSTR-3B) [Only Admin]. */
export async function reportGstGovt(p: ReportParams): Promise<ReportResult> {
  const [orders, purchases, parties, suppliers, products, company] = await Promise.all([
    loadOrders(p.from, p.to),
    loadPurchases(p.from, p.to),
    loadParties(),
    loadSuppliers(),
    loadProducts(),
    loadCompanySettings(),
  ]);
  const partyMap = byIdMap(parties);
  const supMap = byIdMap(suppliers);
  const prodMap = byIdMap(products);
  const compState = str(company.stateCode) || "24";
  const subTab = p.subTab || "b2b";

  const salesBills = orders.filter((o) => !o.isReturn && SOLD_STATUSES.has(str(o.status)));
  const salesReturns = orders.filter((o) => o.isReturn);
  const purBills = purchases.filter((b) => !b.isReturn);
  const purRets = purchases.filter((b) => b.isReturn);

  const b2bRows: ReportRow[] = [];
  const b2csMap = new Map<number, { rate: number; placeOfSupply: string; taxable: number; cgst: number; sgst: number; igst: number; total: number }>();
  const cdnrRows: ReportRow[] = [];
  const hsnMap = new Map<string, { hsn: string; desc: string; qty: number; totalVal: number; taxable: number; cgst: number; sgst: number; igst: number }>();
  const purItcRows: ReportRow[] = [];

  const gstJsonB2b: Array<Record<string, unknown>> = [];
  const gstJsonB2cs: Array<Record<string, unknown>> = [];

  for (const o of salesBills) {
    const pt = partyMap.get(str(o.partyId));
    const gstin = str(pt?.gstNo);
    const reg = isRegisteredTaxParty(pt);
    const taxable = billPreGstAmount(o);
    const gst = round2(num(o.gst));
    const net = round2(num(o.total));
    const sp = splitGst(taxable, gst, gstin, compState);
    const pos = /^\d{2}/.test(gstin) ? gstin.slice(0, 2) : compState;

    if (reg) {
      b2bRows.push({
        _kind: "row",
        gstin,
        receiverName: str(o.partyName),
        invoiceNo: billNumberOf(o),
        invoiceDate: fmtDmy(o.billedAt ?? o.createdAt),
        invoiceValue: net,
        placeOfSupply: `${pos}-State`,
        taxableValue: taxable,
        cgst: sp.cgst,
        sgst: sp.sgst,
        igst: sp.igst,
        totalTax: gst,
      });
      gstJsonB2b.push({ ctin: gstin, inv: [{ inum: billNumberOf(o), idt: fmtDmy(o.billedAt ?? o.createdAt), val: net, pos, inv_typ: "R", txval: taxable, cgst: sp.cgst, sgst: sp.sgst, igst: sp.igst }] });
    } else {
      for (const it of (o.items ?? []) as Array<Record<string, unknown>>) {
        const rate = num(it.gstPct);
        const itTaxable = round2(num(it.taxable, num(it.qty) * num(it.rate) - num(it.discount)));
        const itGst = round2(num(it.gst, (itTaxable * rate) / 100));
        const itSp = splitGst(itTaxable, itGst, "", compState);
        const cur = b2csMap.get(rate) ?? { rate, placeOfSupply: `${compState}-Gujarat`, taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 };
        cur.taxable += itTaxable; cur.cgst += itSp.cgst; cur.sgst += itSp.sgst; cur.igst += itSp.igst; cur.total += itTaxable + itGst;
        b2csMap.set(rate, cur);
      }
    }

    for (const it of (o.items ?? []) as Array<Record<string, unknown>>) {
      const prod = prodMap.get(str(it.productId));
      const hsn = str(it.hsn || prod?.hsn) || "30049099";
      const itTaxable = round2(num(it.taxable, num(it.qty) * num(it.rate) - num(it.discount)));
      const itGst = round2(num(it.gst));
      const itSp = splitGst(itTaxable, itGst, gstin, compState);
      const cur = hsnMap.get(hsn) ?? { hsn, desc: "Pharmaceutical Goods", qty: 0, totalVal: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
      cur.qty += num(it.qty) + num(it.free);
      cur.taxable += itTaxable;
      cur.cgst += itSp.cgst; cur.sgst += itSp.sgst; cur.igst += itSp.igst;
      cur.totalVal += itTaxable + itGst;
      hsnMap.set(hsn, cur);
    }
  }

  for (const r of salesReturns) {
    const pt = partyMap.get(str(r.partyId));
    const gstin = str(pt?.gstNo);
    const taxable = Math.abs(billPreGstAmount(r));
    const gst = round2(Math.abs(num(r.gst)));
    const sp = splitGst(taxable, gst, gstin, compState);
    cdnrRows.push({
      _kind: "row",
      gstin: gstin || "Unregistered",
      partyName: str(r.partyName),
      noteNo: billNumberOf(r),
      noteDate: fmtDmy(r.createdAt),
      noteType: "C (Credit Note)",
      noteValue: round2(Math.abs(num(r.total))),
      taxableValue: taxable,
      cgst: sp.cgst,
      sgst: sp.sgst,
      igst: sp.igst,
    });
  }

  for (const b of purBills) {
    const sup = supMap.get(str(b.supplierId));
    const gstin = str(sup?.gstNo);
    const taxable = round2(num(b.taxable, num(b.gross) - num(b.discount)));
    const gst = round2(num(b.gst));
    const sp = splitGst(taxable, gst, gstin, compState);
    purItcRows.push({
      _kind: "row",
      gstin: gstin || "—",
      supplierName: str(b.supplierName),
      invNo: str(b.billNo),
      invDate: fmtDmy(b.billDate),
      invValue: round2(num(b.total)),
      taxableValue: taxable,
      cgst: sp.cgst,
      sgst: sp.sgst,
      igst: sp.igst,
      totalItc: gst,
    });
  }

  const b2csRows: ReportRow[] = [...b2csMap.values()]
    .sort((a, b) => a.rate - b.rate)
    .map((r) => {
      gstJsonB2cs.push({ typ: "OE", pos: compState, rt: r.rate, txval: round2(r.taxable), camt: round2(r.cgst), samt: round2(r.sgst), iamt: round2(r.igst) });
      return { _kind: "row", ratePct: r.rate, placeOfSupply: r.placeOfSupply, taxableValue: round2(r.taxable), cgst: round2(r.cgst), sgst: round2(r.sgst), igst: round2(r.igst), totalValue: round2(r.total) };
    });

  const hsnRows: ReportRow[] = [...hsnMap.values()]
    .sort((a, b) => b.totalVal - a.totalVal)
    .map((h) => ({ _kind: "row", hsn: h.hsn, desc: h.desc, qty: h.qty, totalValue: round2(h.totalVal), taxableValue: round2(h.taxable), cgst: round2(h.cgst), sgst: round2(h.sgst), igst: round2(h.igst) }));

  const outTaxable = round2(sumKey(b2bRows, "taxableValue") + sumKey(b2csRows, "taxableValue") - sumKey(cdnrRows, "taxableValue"));
  const outCgst = round2(sumKey(b2bRows, "cgst") + sumKey(b2csRows, "cgst") - sumKey(cdnrRows, "cgst"));
  const outSgst = round2(sumKey(b2bRows, "sgst") + sumKey(b2csRows, "sgst") - sumKey(cdnrRows, "sgst"));
  const outIgst = round2(sumKey(b2bRows, "igst") + sumKey(b2csRows, "igst") - sumKey(cdnrRows, "igst"));

  const purRetTax = round2(purRets.reduce((s, r) => s + Math.abs(num(r.gst)), 0));
  const inCgst = round2(sumKey(purItcRows, "cgst") - purRetTax / 2);
  const inSgst = round2(sumKey(purItcRows, "sgst") - purRetTax / 2);
  const inIgst = round2(sumKey(purItcRows, "igst"));

  const gstr3bRows: ReportRow[] = [
    { _kind: "row", section: "3.1(a) Outward Taxable Supplies (Net of Credit Notes)", taxableValue: outTaxable, cgst: outCgst, sgst: outSgst, igst: outIgst, totalTax: round2(outCgst + outSgst + outIgst) },
    { _kind: "row", section: "4(A)(5) Eligible Input Tax Credit (Purchases - Pur. Returns)", taxableValue: round2(sumKey(purItcRows, "taxableValue")), cgst: inCgst, sgst: inSgst, igst: inIgst, totalTax: round2(inCgst + inSgst + inIgst) },
    { _kind: "grand", section: "6.1 Net GST Payable / (ITC Credit Carryforward)", taxableValue: 0, cgst: round2(outCgst - inCgst), sgst: round2(outSgst - inSgst), igst: round2(outIgst - inIgst), totalTax: round2(outCgst + outSgst + outIgst - (inCgst + inSgst + inIgst)) },
  ];

  const gstJson = {
    gstin: str(company.gstNo),
    fp: fmtDmy(p.to).slice(3).replace("/", ""),
    b2b: gstJsonB2b,
    b2cs: gstJsonB2cs,
    hsn: { data: hsnRows },
  };

  const tabMap: Record<string, Pick<ReportResult, "columns" | "rows">> = {
    b2b: {
      columns: [
        { key: "gstin", label: "GSTIN/UIN" }, { key: "receiverName", label: "Receiver Name" },
        { key: "invoiceNo", label: "Invoice No" }, { key: "invoiceDate", label: "Invoice Date" },
        { key: "invoiceValue", label: "Invoice Value", type: "money", align: "right" },
        { key: "placeOfSupply", label: "POS" },
        { key: "taxableValue", label: "Taxable Value", type: "money", align: "right" },
        { key: "cgst", label: "CGST", type: "money", align: "right" },
        { key: "sgst", label: "SGST", type: "money", align: "right" },
        { key: "igst", label: "IGST", type: "money", align: "right" },
      ],
      rows: b2bRows,
    },
    b2cs: {
      columns: [
        { key: "placeOfSupply", label: "Place of Supply" },
        { key: "ratePct", label: "GST Rate %", type: "pct", align: "right" },
        { key: "taxableValue", label: "Taxable Value", type: "money", align: "right" },
        { key: "cgst", label: "CGST", type: "money", align: "right" },
        { key: "sgst", label: "SGST", type: "money", align: "right" },
        { key: "igst", label: "IGST", type: "money", align: "right" },
        { key: "totalValue", label: "Total Value", type: "money", align: "right" },
      ],
      rows: b2csRows,
    },
    cdnr: {
      columns: [
        { key: "gstin", label: "GSTIN" }, { key: "partyName", label: "Party Name" },
        { key: "noteNo", label: "Note No" }, { key: "noteDate", label: "Note Date" },
        { key: "noteType", label: "Note Type" },
        { key: "noteValue", label: "Note Value", type: "money", align: "right" },
        { key: "taxableValue", label: "Taxable Value", type: "money", align: "right" },
        { key: "cgst", label: "CGST", type: "money", align: "right" },
        { key: "sgst", label: "SGST", type: "money", align: "right" },
        { key: "igst", label: "IGST", type: "money", align: "right" },
      ],
      rows: cdnrRows,
    },
    hsn: {
      columns: [
        { key: "hsn", label: "HSN" }, { key: "desc", label: "Description" },
        { key: "qty", label: "Total Qty", type: "qty", align: "right" },
        { key: "totalValue", label: "Total Value", type: "money", align: "right" },
        { key: "taxableValue", label: "Taxable Value", type: "money", align: "right" },
        { key: "cgst", label: "CGST", type: "money", align: "right" },
        { key: "sgst", label: "SGST", type: "money", align: "right" },
        { key: "igst", label: "IGST", type: "money", align: "right" },
      ],
      rows: hsnRows,
    },
    purchaseItc: {
      columns: [
        { key: "gstin", label: "Supplier GSTIN" }, { key: "supplierName", label: "Supplier Name" },
        { key: "invNo", label: "Bill No" }, { key: "invDate", label: "Bill Date" },
        { key: "invValue", label: "Bill Value", type: "money", align: "right" },
        { key: "taxableValue", label: "Taxable", type: "money", align: "right" },
        { key: "cgst", label: "CGST ITC", type: "money", align: "right" },
        { key: "sgst", label: "SGST ITC", type: "money", align: "right" },
        { key: "igst", label: "IGST ITC", type: "money", align: "right" },
        { key: "totalItc", label: "Total ITC", type: "money", align: "right" },
      ],
      rows: purItcRows,
    },
    gstr3b: {
      columns: [
        { key: "section", label: "GSTR-3B Section" },
        { key: "taxableValue", label: "Taxable Value", type: "money", align: "right" },
        { key: "cgst", label: "CGST", type: "money", align: "right" },
        { key: "sgst", label: "SGST", type: "money", align: "right" },
        { key: "igst", label: "IGST", type: "money", align: "right" },
        { key: "totalTax", label: "Total Tax", type: "money", align: "right" },
      ],
      rows: gstr3bRows,
    },
  };

  const chosen = tabMap[subTab] ?? tabMap.b2b;
  return {
    ...chosen,
    gstJson,
    summary: [
      { label: "Outward Tax Liability", value: round2(outCgst + outSgst + outIgst), type: "money" },
      { label: "Input Tax Credit (ITC)", value: round2(inCgst + inSgst + inIgst), type: "money" },
      { label: "Net GST Payable", value: round2(outCgst + outSgst + outIgst - (inCgst + inSgst + inIgst)), type: "money" },
      { label: "B2B Invoices", value: b2bRows.length, type: "qty" },
    ],
  };
}

/** #27 Trading & P&L Account, Trial Balance, and Balance Sheet [Only Admin]. */
export async function reportFinancialStatements(p: ReportParams): Promise<ReportResult> {
  const subTab = p.subTab || "tradingPnl";
  const [orders, purchases, expenses, sampleIssues, drSnap, ruleSnap, parties, suppliers, ledgers, cashBank, bookEntries, batches, products, cats, company] = await Promise.all([
    loadOrders(p.from, p.to),
    loadPurchases(p.from, p.to),
    loadExpenses(p.from, p.to),
    loadSampleIssues(p.from, p.to),
    db.collection("doctors").where("active", "==", true).get(),
    db.collection("doctorCommissions").get(),
    loadParties(),
    loadSuppliers(),
    loadLedgers(),
    loadCashBankAccounts(),
    loadBookEntries(p.from, p.to),
    loadBatches(),
    loadProducts(),
    loadExpenseCategories(),
    loadCompanySettings(),
  ]);

  const catMap = byIdMap(cats);
  const partyAll = parties;
  const compState = str(company.stateCode) || "24";

  // Trading figures (Excl. GST)
  let regularSales = 0, challanSales = 0, salesReturns = 0, purAmt = 0, purReturnAmt = 0;
  let saleRoundOff = 0, purRoundOff = 0;
  let outCgst = 0, outSgst = 0, outIgst = 0, inCgst = 0, inSgst = 0, inIgst = 0;

  for (const o of orders) {
    if (o.isReturn) {
      salesReturns += Math.abs(billPreGstAmount(o));
      continue;
    }
    if (!SOLD_STATUSES.has(str(o.status))) continue;
    const pre = billPreGstAmount(o);
    const code = str(o.bookCode).toUpperCase();
    if (code.includes("CHALLAN") || code.includes("CHLN")) challanSales += pre;
    else regularSales += pre;
    const raw = pre + num(o.gst);
    if (o.roundOff) saleRoundOff += round2(num(o.total) - raw);
    const sp = splitGst(pre, num(o.gst), str(byIdMap(partyAll).get(str(o.partyId))?.gstNo), compState);
    outCgst += sp.cgst; outSgst += sp.sgst; outIgst += sp.igst;
  }

  for (const b of purchases) {
    const pre = Math.abs(num(b.taxable, num(b.gross) - num(b.discount)));
    const sp = splitGst(pre, Math.abs(num(b.gst)), str(byIdMap(suppliers).get(str(b.supplierId))?.gstNo), compState);
    if (b.isReturn) {
      purReturnAmt += pre;
      inCgst -= sp.cgst; inSgst -= sp.sgst; inIgst -= sp.igst;
    } else {
      purAmt += pre;
      inCgst += sp.cgst; inSgst += sp.sgst; inIgst += sp.igst;
      if (b.roundOff) purRoundOff += round2(num(b.total) - num(b.rawTotal, pre + num(b.gst)));
    }
  }

  // Doctor Cut (pre-GST linked sales x rule/default %)
  const doctors = new Map(drSnap.docs.map((d) => [d.id, d.data()]));
  const drByParty = new Map<string, string>();
  partyAll.forEach((pt) => { if (str(pt.relatedDoctorId)) drByParty.set(pt.id, str(pt.relatedDoctorId)); });
  drSnap.docs.forEach((d) => { const rp = str(d.data().relatedPartyId); if (rp && !drByParty.has(rp)) drByParty.set(rp, d.id); });
  const rules = new Map<string, number>();
  ruleSnap.docs.forEach((d) => { const r = d.data(); rules.set(`${r.doctorId}|${r.partyId}|${r.productId}`, num(r.commissionPct)); });

  let doctorCut = 0;
  for (const o of orders) {
    if (!SOLD_STATUSES.has(str(o.status))) continue;
    const dr = drByParty.get(str(o.partyId));
    if (!dr || !doctors.has(dr)) continue;
    const sign = o.isReturn ? -1 : 1;
    for (const it of (o.items ?? []) as Array<Record<string, unknown>>) {
      const pct = rules.get(`${dr}|${o.partyId}|${it.productId}`) ?? num(doctors.get(dr)!.commissionPct);
      const taxable = Math.abs(num(it.taxable, num(it.qty) * num(it.rate) - num(it.discount)));
      doctorCut += sign * ((taxable * pct) / 100);
    }
  }
  doctorCut = round2(doctorCut);

  // Expenses & Vatav Kasar
  let vatavKasar = 0;
  const expenseByHead = new Map<string, number>();
  for (const ex of expenses) {
    const cat = catMap.get(str(ex.categoryId));
    const head = (str(cat?.name || ex.categoryName) || "OFFICE EXPENSES").toUpperCase();
    const amt = (ex.type === "in" ? -1 : 1) * num(ex.amount);
    if (head.includes("VATAV") || head.includes("KASAR") || str(cat?.altName).toUpperCase().includes("VATAV")) {
      vatavKasar += amt;
    } else {
      inc(expenseByHead, head, amt);
    }
  }
  // Check doctor activity expenses already logged vs explicit heads
  if (doctorCut > 0) inc(expenseByHead, "DOCTOR CUT", doctorCut);

  // Stock Valuation (Closing Stock) & Product Samples (at Purchase Value)
  const prodMap = byIdMap(products);
  const samplePurchaseVal = round2(
    sampleIssues.reduce((s, sm) => {
      const stored = num(sm.totalPurchaseValue);
      if (stored > 0) return s + stored;
      const items = (sm.items ?? []) as Array<Record<string, unknown>>;
      return s + items.reduce((isum, it) => isum + num(it.qty) * (num(it.purchaseRate) || num(prodMap.get(str(it.productId))?.purchaseRate) || num(prodMap.get(str(it.productId))?.pts)), 0);
    }, 0),
  );
  if (samplePurchaseVal > 0) inc(expenseByHead, "PRODUCT SAMPLES (PURCHASE VALUE)", samplePurchaseVal);
  const closingStockVal = round2(
    batches.reduce((s, b) => {
      const st = Math.max(0, num(b.stock));
      const rate = num(b.purchaseRate) || num(prodMap.get(str(b.productId))?.purchaseRate);
      return s + st * rate;
    }, 0),
  );
  const openingStockVal = round2(num(company.openingStockValue));

  if (subTab === "tradingPnl") {
    const tradLeft = [
      ...(p.includeStockInPnl ? [{ label: "OPENING STOCK", amount: openingStockVal }] : []),
      { label: "SALES RETURN A/C", amount: round2(salesReturns) },
      { label: "PURCHASE ACCOUNT [T-INVOICE]", amount: round2(Math.max(0, purAmt - purReturnAmt)) },
      ...(vatavKasar ? [{ label: "VATAV KASAR A/C", amount: round2(vatavKasar) }] : []),
      ...(purRoundOff ? [{ label: "PURCHASE ROUND OFF A/C", amount: round2(Math.abs(purRoundOff)) }] : []),
      ...(saleRoundOff ? [{ label: "SALES ROUND OFF A/C", amount: round2(Math.abs(saleRoundOff)) }] : []),
    ];
    const tradRight = [
      { label: "SALES A/C [T-INVOICE]", amount: round2(regularSales) },
      ...(challanSales > 0 ? [{ label: "SALES A/C CHALLAN [T-INVOICE]", amount: round2(challanSales) }] : []),
      ...(p.includeStockInPnl && samplePurchaseVal > 0 ? [{ label: "SAMPLES ISSUED (AT PURCHASE COST)", amount: samplePurchaseVal }] : []),
      ...(p.includeStockInPnl ? [{ label: "CLOSING STOCK", amount: closingStockVal }] : []),
    ];
    const tL = round2(tradLeft.reduce((s, r) => s + r.amount, 0));
    const tR = round2(tradRight.reduce((s, r) => s + r.amount, 0));
    const grossProfit = round2(tR - tL);

    const pnlLeft = [...expenseByHead.entries()]
      .filter(([, amt]) => Math.abs(amt) > 0.01)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([label, amount]) => ({ label, amount: round2(amount) }));
    const pnlRight = [{ label: "Gross Profit", amount: Math.max(0, grossProfit), bold: true }];
    if (grossProfit < 0) pnlLeft.unshift({ label: "Gross Loss", amount: Math.abs(grossProfit) });
    const pL = round2(pnlLeft.reduce((s, r) => s + r.amount, 0));
    const pR = round2(pnlRight.reduce((s, r) => s + r.amount, 0));
    const netProfit = round2(pR - pL);

    const sections: TAccountSection[] = [
      {
        title: "TRADING ACCOUNT",
        leftTitle: "Particulars (Debit)",
        rightTitle: "Particulars (Credit)",
        leftRows: [...tradLeft, ...(grossProfit >= 0 ? [{ label: "Gross Profit c/d", amount: grossProfit, bold: true }] : [])],
        rightRows: [...tradRight, ...(grossProfit < 0 ? [{ label: "Gross Loss c/d", amount: Math.abs(grossProfit), bold: true }] : [])],
        leftTotal: Math.max(tL, tR),
        rightTotal: Math.max(tL, tR),
      },
      {
        title: "PROFIT & LOSS ACCOUNT",
        leftTitle: "Expenses (Debit)",
        rightTitle: "Income (Credit)",
        leftRows: [...pnlLeft, ...(netProfit >= 0 ? [{ label: "Net Profit", amount: netProfit, bold: true }] : [])],
        rightRows: [...pnlRight, ...(netProfit < 0 ? [{ label: "Net Loss", amount: Math.abs(netProfit), bold: true }] : [])],
        leftTotal: Math.max(pL, pR),
        rightTotal: Math.max(pL, pR),
      },
    ];

    const flatRows: ReportRow[] = [
      ...sections[0].leftRows.map((r) => ({ _kind: "row" as const, section: "Trading Debit", account: r.label, debit: r.amount, credit: 0 })),
      ...sections[0].rightRows.map((r) => ({ _kind: "row" as const, section: "Trading Credit", account: r.label, debit: 0, credit: r.amount })),
      ...sections[1].leftRows.map((r) => ({ _kind: "row" as const, section: "P&L Debit", account: r.label, debit: r.amount, credit: 0 })),
      ...sections[1].rightRows.map((r) => ({ _kind: "row" as const, section: "P&L Credit", account: r.label, debit: 0, credit: r.amount })),
    ];

    return {
      columns: [
        { key: "section", label: "Section" },
        { key: "account", label: "Account" },
        { key: "debit", label: "Debit Amt.", type: "money", align: "right" },
        { key: "credit", label: "Credit Amt.", type: "money", align: "right" },
      ],
      rows: flatRows,
      tAccount: { sections },
      summary: [
        { label: "Total Sales (Excl. GST)", value: round2(regularSales + challanSales), type: "money" },
        { label: "Gross Profit", value: grossProfit, type: "money" },
        ...(samplePurchaseVal > 0 ? [{ label: "Samples (Purchase Val)", value: samplePurchaseVal, type: "money" as const }] : []),
        { label: "Indirect Expenses", value: round2(pL), type: "money" },
        { label: "Net Profit", value: netProfit, type: "money" },
      ],
    };
  }

  // Cash & Bank live balances
  const cbDelta = new Map<string, number>();
  for (const be of bookEntries) {
    const id = str(be.accountBookId) || str(be.book);
    inc(cbDelta, id, be.type === "receipt" ? num(be.amount) : -num(be.amount));
  }
  const cbBalances = cashBank.map((cb) => ({
    label: str(cb.name),
    book: str(cb.book),
    balance: round2(num(cb.openingBalance) + (cbDelta.get(cb.id) ?? 0)),
  }));

  if (subTab === "trialBalance") {
    const drList: Array<{ label: string; amount: number }> = [];
    const crList: Array<{ label: string; amount: number }> = [];

    for (const pt of partyAll) {
      const bal = round2(num(pt.outstanding));
      if (bal > 0.01) drList.push({ label: str(pt.name), amount: bal });
      else if (bal < -0.01) crList.push({ label: str(pt.name), amount: Math.abs(bal) });
    }
    for (const sup of suppliers) {
      const bal = round2(num(sup.outstanding));
      if (bal > 0.01) crList.push({ label: str(sup.name), amount: bal });
      else if (bal < -0.01) drList.push({ label: `${str(sup.name)} (Advance)`, amount: Math.abs(bal) });
    }
    for (const cb of cbBalances) {
      if (cb.balance >= 0) drList.push({ label: cb.label, amount: cb.balance });
      else crList.push({ label: cb.label, amount: Math.abs(cb.balance) });
    }
    for (const led of ledgers) {
      const bal = round2(num(led.openingBalance));
      if (bal > 0.01) drList.push({ label: str(led.name), amount: bal });
      else if (bal < -0.01) crList.push({ label: str(led.name), amount: Math.abs(bal) });
    }

    if (salesReturns > 0) drList.push({ label: "SALES RETURN A/C", amount: round2(salesReturns) });
    if (purAmt > 0) drList.push({ label: "PURCHASE ACCOUNT [T-INVOICE]", amount: round2(purAmt) });
    if (regularSales > 0) crList.push({ label: "SALES A/C [T-INVOICE]", amount: round2(regularSales) });
    if (challanSales > 0) crList.push({ label: "SALES A/C CHALLAN [T-INVOICE]", amount: round2(challanSales) });
    if (inIgst > 0) drList.push({ label: "IGST INPUT A/C", amount: round2(inIgst) });
    if (inCgst > 0) drList.push({ label: "CGST INPUT A/C", amount: round2(inCgst) });
    if (inSgst > 0) drList.push({ label: "SGST INPUT A/C", amount: round2(inSgst) });
    if (outCgst > 0) crList.push({ label: "CGST OUTPUT A/C", amount: round2(outCgst) });
    if (outSgst > 0) crList.push({ label: "SGST OUTPUT A/C", amount: round2(outSgst) });
    if (outIgst > 0) crList.push({ label: "IGST OUTPUT A/C", amount: round2(outIgst) });
    if (vatavKasar > 0) drList.push({ label: "VATAV KASAR A/C", amount: round2(vatavKasar) });
    for (const [k, v] of expenseByHead.entries()) {
      if (v > 0.01) drList.push({ label: k, amount: round2(v) });
    }

    const totalDr = round2(drList.reduce((s, x) => s + x.amount, 0));
    const totalCr = round2(crList.reduce((s, x) => s + x.amount, 0));
    const diff = round2(totalDr - totalCr);

    const sections: TAccountSection[] = [
      {
        title: "TRIAL BALANCE REPORT",
        leftTitle: "Account (Debit)",
        rightTitle: "Account (Credit)",
        leftRows: [...drList, ...(diff < 0 ? [{ label: "Opening / Suspense Diff", amount: Math.abs(diff), bold: true }] : [])],
        rightRows: [...crList, ...(diff > 0 ? [{ label: "Opening / Suspense Diff", amount: diff, bold: true }] : [])],
        leftTotal: Math.max(totalDr, totalCr),
        rightTotal: Math.max(totalDr, totalCr),
      },
    ];

    const maxLen = Math.max(drList.length, crList.length);
    const flatRows: ReportRow[] = Array.from({ length: maxLen }, (_, i) => ({
      _kind: "row",
      drParty: drList[i]?.label ?? "",
      debitAmt: drList[i]?.amount ?? null,
      crParty: crList[i]?.label ?? "",
      creditAmt: crList[i]?.amount ?? null,
    }));
    flatRows.push({ _kind: "grand", drParty: "Total Debit", debitAmt: totalDr, crParty: "Total Credit", creditAmt: totalCr });

    return {
      columns: [
        { key: "drParty", label: "Debit Account" },
        { key: "debitAmt", label: "Debit Amt.", type: "money", align: "right" },
        { key: "crParty", label: "Credit Account" },
        { key: "creditAmt", label: "Credit Amt.", type: "money", align: "right" },
      ],
      rows: flatRows,
      tAccount: { sections },
      summary: [
        { label: "Total Debit", value: totalDr, type: "money" },
        { label: "Total Credit", value: totalCr, type: "money" },
        { label: "Difference", value: Math.abs(diff), type: "money" },
      ],
    };
  }

  // Balance Sheet
  const debtorsTotal = round2(partyAll.reduce((s, pt) => s + Math.max(0, num(pt.outstanding)), 0));
  const creditorsTotal = round2(suppliers.reduce((s, sp) => s + Math.max(0, num(sp.outstanding)), 0));
  const supAdvance = round2(suppliers.reduce((s, sp) => s + Math.max(0, -num(sp.outstanding)), 0));
  const cashTotal = round2(cbBalances.filter((c) => c.book === "cash").reduce((s, c) => s + c.balance, 0));
  const bankTotal = round2(cbBalances.filter((c) => c.book === "bank").reduce((s, c) => s + c.balance, 0));
  const netProfitBs = round2((regularSales + challanSales + (p.includeStockInPnl ? samplePurchaseVal : 0) + closingStockVal) - (openingStockVal + salesReturns + purAmt - purReturnAmt + vatavKasar + [...expenseByHead.values()].reduce((s, v) => s + v, 0)));
  const capitalTotal = round2(ledgers.filter((l) => /capital|loan/i.test(str(l.group))).reduce((s, l) => s + Math.abs(num(l.openingBalance)), 0));
  const gstNet = round2((outCgst + outSgst + outIgst) - (inCgst + inSgst + inIgst));

  const liabRows = [
    ...(capitalTotal > 0 ? [{ label: "Capital & Loans A/C", amount: capitalTotal }] : []),
    { label: "Sundry Creditors (Purchase Parties)", amount: creditorsTotal },
    ...(gstNet > 0 ? [{ label: "GST Payable (Net Output Tax)", amount: gstNet }] : []),
    { label: "Current Period Net Profit", amount: Math.max(0, netProfitBs), bold: true },
  ];
  const assetRows = [
    { label: "Closing Stock Valuation", amount: closingStockVal },
    { label: "Sundry Debtors (Receivables)", amount: debtorsTotal },
    ...(supAdvance > 0 ? [{ label: "Supplier Advances", amount: supAdvance }] : []),
    ...(gstNet < 0 ? [{ label: "Input Tax Credit Carryforward", amount: Math.abs(gstNet) }] : []),
    { label: "Cash in Hand (Cash Book)", amount: Math.max(0, cashTotal) },
    { label: "Bank Accounts (Bank Book)", amount: Math.max(0, bankTotal) },
  ];

  const totLiab = round2(liabRows.reduce((s, r) => s + r.amount, 0));
  const totAsset = round2(assetRows.reduce((s, r) => s + r.amount, 0));

  const sections: TAccountSection[] = [
    {
      title: "BALANCE SHEET",
      leftTitle: "Liabilities",
      rightTitle: "Assets",
      leftRows: [...liabRows, ...(totAsset > totLiab ? [{ label: "Capital / Balancing Figure", amount: round2(totAsset - totLiab) }] : [])],
      rightRows: [...assetRows, ...(totLiab > totAsset ? [{ label: "Balancing Difference", amount: round2(totLiab - totAsset) }] : [])],
      leftTotal: Math.max(totLiab, totAsset),
      rightTotal: Math.max(totLiab, totAsset),
    },
  ];

  return {
    columns: [
      { key: "liabilities", label: "Liabilities" },
      { key: "liabAmt", label: "Amount", type: "money", align: "right" },
      { key: "assets", label: "Assets" },
      { key: "assetAmt", label: "Amount", type: "money", align: "right" },
    ],
    rows: Array.from({ length: Math.max(liabRows.length, assetRows.length) }, (_, i) => ({
      _kind: "row",
      liabilities: liabRows[i]?.label ?? "",
      liabAmt: liabRows[i]?.amount ?? null,
      assets: assetRows[i]?.label ?? "",
      assetAmt: assetRows[i]?.amount ?? null,
    })),
    tAccount: { sections },
    summary: [
      { label: "Total Assets", value: totAsset, type: "money" },
      { label: "Total Liabilities", value: totLiab, type: "money" },
      { label: "Closing Stock", value: closingStockVal, type: "money" },
      { label: "Sundry Debtors", value: debtorsTotal, type: "money" },
    ],
  };
}
