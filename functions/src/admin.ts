import { FieldValue } from "firebase-admin/firestore";
import { onCall } from "firebase-functions/v2/https";

import { caller, db, istDayKey, num, requireAdmin, round2, str } from "./common";
import { billPreGstAmount } from "./reportUtils";

const CACHE_TTL_MS = 10 * 60 * 1000;

/**
 * getAdminDashboard({force?}) — every KPI and chart for the Admin Panel in one call.
 * Cached in adminCache/dashboard for 10 minutes (pass force:true to recompute).
 */
export const getAdminDashboard = onCall({ memory: "1GiB", timeoutSeconds: 120 }, async (req) => {
  const me = await caller(req);
  requireAdmin(me);
  const cacheRef = db.doc("adminCache/dashboard");
  if (!req.data?.force) {
    const c = await cacheRef.get();
    const cData = c.data();
    const at = cData?.computedAt?.toMillis?.() ?? 0;
    if (c.exists && cData?.payload && !cData?.stale && Date.now() - at < CACHE_TTL_MS) {
      return { ...cData.payload, computedAt: at, cached: true };
    }
  }

  const today = istDayKey(new Date());
  const month = today.slice(0, 7);
  const monthStart = new Date(Date.parse(month + "-01T00:00:00+05:30"));

  const [ordersS, partiesS, productsS, doctorsCount, usersS, areasCount, paymentsS, rawDbS, visitsCount, batchS, alertsS, expS, purS, tgtS] = await Promise.all([
    db.collection("orders")
      .select("status", "total", "subTotal", "gst", "isReturn", "monthKey", "dateKey", "partyId", "partyName", "mrName", "areaName", "items", "createdAt", "billNo", "orderNo", "source")
      .get(),
    db.collection("parties")
      .select("name", "areaName", "mrName", "active", "outstanding", "openingBalance", "journalAdjustment", "approval")
      .get(),
    db.collection("products")
      .select("stock", "ptr", "category", "name", "company")
      .get(),
    db.collection("doctors").count().get(),
    db.collection("users").select("role").get(),
    db.collection("areas").count().get(),
    db.collection("payments")
      .select("approval", "amount", "date", "monthKey", "partyId", "mrId", "mrName")
      .get(),
    db.collection("rawDatabases").select("name", "tables", "rows").get(),
    db.collection("visits").count().get(),
    db.collection("batches").where("stock", ">", 0).select("stock", "ptr", "expiry", "expiryLabel", "productName", "batchNo").get(),
    db.collection("priceAlerts").where("status", "==", "pending").count().get(),
    db.collection("expenses").where("monthKey", "==", month).select("type", "amount").get(),
    db.collection("purchases").where("billDate", ">=", monthStart).select("total").get(),
    db.collection("targets").where("monthKey", "==", month).select("amount").get(),
  ]);

  const orders = ordersS.docs.map((d) => d.data()).filter((o) => o.status !== "cancelled");
  const partyById = new Map(partiesS.docs.map((d) => [d.id, d.data()]));
  const adminUids = new Set(usersS.docs.filter((u) => u.data().role === "admin").map((u) => u.id));
  const parties = partiesS.docs.map((d) => d.data()).filter((p) => p.active !== false);
  const products = productsS.docs.map((d) => d.data());

  const inc = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  const byMonth = new Map<string, number>(), byMonthCount = new Map<string, number>();
  const byMr = new Map<string, number>(), byArea = new Map<string, number>(), byProduct = new Map<string, number>(), byProductQty = new Map<string, number>();
  const byWeekday = new Map<string, number>();
  const byDay = new Map<string, number>();
  type MrPerfAcc = { sales: number; returns: number; netSales: number; receipts: number; invoices: number };
  const mrYearAcc = new Map<string, MrPerfAcc & { outstanding: number }>();
  const mrMonthAcc = new Map<string, Map<string, MrPerfAcc>>();
  const ensureMrYear = (name: string) => {
    let cur = mrYearAcc.get(name);
    if (!cur) {
      cur = { sales: 0, returns: 0, netSales: 0, receipts: 0, invoices: 0, outstanding: 0 };
      mrYearAcc.set(name, cur);
    }
    return cur;
  };
  const ensureMrMonth = (mk: string, name: string) => {
    let mm = mrMonthAcc.get(mk);
    if (!mm) {
      mm = new Map<string, MrPerfAcc>();
      mrMonthAcc.set(mk, mm);
    }
    let cur = mm.get(name);
    if (!cur) {
      cur = { sales: 0, returns: 0, netSales: 0, receipts: 0, invoices: 0 };
      mm.set(name, cur);
    }
    return cur;
  };

  let fySales = 0, monthSales = 0, todaySales = 0, returns = 0, invoices = 0, pending = 0;
  for (const o of orders) {
    if (o.status === "pending" && !o.isReturn) {
      pending++;
      continue;
    }
    const t = num(o.total);
    const preGst = Math.abs(billPreGstAmount({ id: "", ...o })) * (o.isReturn ? -1 : 1);
    const mk = str(o.monthKey), dk = str(o.dateKey);
    const party = o.partyId ? partyById.get(str(o.partyId)) : undefined;
    const mrLabel = str(party?.mrName) || str(o.mrName) || "Unassigned";
    fySales += t;
    if (o.isReturn) returns += -t; else invoices++;
    if (mk === month) monthSales += t;
    if (dk === today) todaySales += t;
    inc(byMonth, mk, t);
    if (!o.isReturn) inc(byMonthCount, mk, 1);
    inc(byDay, dk, t);
    inc(byMr, mrLabel, t);
    inc(byArea, str(o.areaName) || "Unassigned", t);

    const yrRow = ensureMrYear(mrLabel);
    yrRow.netSales += preGst;
    if (o.isReturn) yrRow.returns += -preGst;
    else {
      yrRow.sales += preGst;
      yrRow.invoices += 1;
    }
    if (mk) {
      const mRow = ensureMrMonth(mk, mrLabel);
      mRow.netSales += preGst;
      if (o.isReturn) mRow.returns += -preGst;
      else {
        mRow.sales += preGst;
        mRow.invoices += 1;
      }
    }

    if (dk) inc(byWeekday, ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(dk + "T00:00:00Z").getUTCDay()], t);
    for (const it of (o.items ?? []) as Array<Record<string, unknown>>) {
      inc(byProduct, str(it.productName), num(it.amount));
      inc(byProductQty, str(it.productName), num(it.qty));
    }
  }

  const outByMr = new Map<string, number>();
  const duePartiesByMr = new Map<string, number>();
  let outstanding = 0, dueParties = 0, creditAdvance = 0, openingBalance = 0, journalAdjustment = 0;
  for (const d of partiesS.docs) {
    const p = d.data();
    openingBalance += num(p.openingBalance);
    journalAdjustment += num(p.journalAdjustment);
    if (p.active === false) continue;
    const o = num(p.outstanding);
    const pMr = str(p.mrName) || "Unassigned";
    if (o > 0) {
      outstanding += o;
      dueParties++;
      inc(outByMr, pMr, o);
      inc(duePartiesByMr, pMr, 1);
      ensureMrYear(pMr).outstanding += o;
    } else if (o < 0) {
      creditAdvance += -o;
    }
  }
  const topDue = parties.filter((p) => num(p.outstanding) > 0).sort((a, b) => num(b.outstanding) - num(a.outstanding)).slice(0, 8)
    .map((p) => ({ name: p.name, area: p.areaName, mr: p.mrName, value: round2(num(p.outstanding)) }));

  const receiptsByMonth = new Map<string, number>();
  let receipts = 0;
  for (const d of paymentsS.docs) {
    const p = d.data();
    if (p.approval === "rejected") continue;
    const amt = num(p.amount);
    receipts += amt;
    const dt = p.date?.toDate?.();
    const mk = dt ? istDayKey(dt).slice(0, 7) : str(p.monthKey);
    if (mk) inc(receiptsByMonth, mk, amt);
    const party = p.partyId ? partyById.get(str(p.partyId)) : undefined;
    const payMr = (party && str(party.mrName)) || (!adminUids.has(str(p.mrId)) ? str(p.mrName) : "") || str(p.mrName) || "Unassigned";
    ensureMrYear(payMr).receipts += amt;
    if (mk) ensureMrMonth(mk, payMr).receipts += amt;
  }

  const mrYearly = [...mrYearAcc.entries()]
    .map(([mrName, v]) => ({
      mrName,
      sales: round2(v.sales),
      returns: round2(v.returns),
      netSales: round2(v.netSales),
      receipts: round2(v.receipts),
      invoices: v.invoices,
      outstanding: round2(v.outstanding),
      collectionPct: v.netSales > 0 ? Math.round((v.receipts / v.netSales) * 100) : 0,
    }))
    .filter((r) => r.netSales !== 0 || r.receipts !== 0 || r.outstanding !== 0)
    .sort((a, b) => b.netSales - a.netSales || b.receipts - a.receipts);

  const mrMonthsSorted = [...mrMonthAcc.keys()].filter(Boolean).sort((a, b) => b.localeCompare(a)).slice(0, 12);
  const mrByMonth: Record<string, Array<{ mrName: string; sales: number; returns: number; netSales: number; receipts: number; invoices: number; collectionPct: number }>> = {};
  for (const mk of mrMonthsSorted) {
    mrByMonth[mk] = [...(mrMonthAcc.get(mk)?.entries() ?? [])]
      .map(([mrName, v]) => ({
        mrName,
        sales: round2(v.sales),
        returns: round2(v.returns),
        netSales: round2(v.netSales),
        receipts: round2(v.receipts),
        invoices: v.invoices,
        collectionPct: v.netSales > 0 ? Math.round((v.receipts / v.netSales) * 100) : 0,
      }))
      .filter((r) => r.netSales !== 0 || r.receipts !== 0)
      .sort((a, b) => b.netSales - a.netSales || b.receipts - a.receipts);
  }

  const top = (m: Map<string, number>, n: number) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, value]) => ({ name, value: round2(value) }));
  const months = [...new Set([...byMonth.keys(), ...receiptsByMonth.keys()])].filter(Boolean).sort().slice(-12);
  const days = [...byDay.keys()].filter(Boolean).sort().slice(-30);

  const categories = new Map<string, number>();
  products.forEach((p) => inc(categories, str(p.category) || "Uncategorised", 1));
  const lowStock = products.filter((p) => num(p.stock) <= 50).sort((a, b) => num(a.stock) - num(b.stock)).slice(0, 8).map((p) => ({ name: p.name, value: num(p.stock), company: p.company }));

  const recent = ordersS.docs
    .map((d) => ({ id: d.id, ...d.data() } as Record<string, unknown>))
    .sort((a, b) => num((b.createdAt as FirebaseFirestore.Timestamp)?.toMillis?.()) - num((a.createdAt as FirebaseFirestore.Timestamp)?.toMillis?.()))
    .slice(0, 8)
    .map((o) => ({ id: o.id, no: o.billNo || o.orderNo, party: o.partyName, mr: o.mrName, total: num(o.total), status: o.status, date: o.dateKey }));

  // ---- inventory, purchase, expense & target health (fetched in initial parallel batch)
  const nowMs = Date.now(), sixMonths = nowMs + 183 * 864e5;
  const batches = batchS.docs.map((d) => d.data());
  const expMs = (b: Record<string, any>) => b.expiry?.toMillis?.() ?? Infinity;
  const expired = batches.filter((b) => expMs(b) < nowMs);
  const nearExpiry = batches.filter((b) => expMs(b) >= nowMs && expMs(b) <= sixMonths);
  const expiryList = nearExpiry.sort((a, b) => expMs(a) - expMs(b)).slice(0, 8)
    .map((b) => ({ name: b.productName, batch: b.batchNo, expiry: b.expiryLabel, stock: num(b.stock) }));
  const exps = expS.docs.map((d) => d.data());
  const sold = new Set(["billed", "ready", "dispatched", "delivered"]);
  const monthBilled = orders.filter((o) => o.monthKey === month && sold.has(String(o.status))).reduce((s, o) => s + num(o.total), 0);
  const targetAmt = tgtS.docs.reduce((s, d) => s + num(d.data().amount), 0);
  const flow = ["pending", "billed", "ready", "dispatched", "delivered"].map((st) => ({ name: st, value: orders.filter((o) => o.status === st && !o.source).length }));

  const payload = {
    inventory: {
      expiredBatches: expired.length, expiredValue: round2(expired.reduce((s, b) => s + num(b.stock) * num(b.ptr), 0)),
      nearExpiryBatches: nearExpiry.length, nearExpiryValue: round2(nearExpiry.reduce((s, b) => s + num(b.stock) * num(b.ptr), 0)),
      priceAlerts: alertsS.data().count, pendingApprovals: partiesS.docs.filter((d) => d.data().approval === "pending").length,
      monthPurchases: round2(purS.docs.reduce((s, d) => s + num(d.data().total), 0)), purchaseBills: purS.size,
      expenseIn: round2(exps.filter((e) => e.type === "in").reduce((s, e) => s + num(e.amount), 0)),
      expenseOut: round2(exps.filter((e) => e.type !== "in").reduce((s, e) => s + num(e.amount), 0)),
      target: round2(targetAmt), targetAchieved: round2(monthBilled), targetPct: targetAmt ? round2((monthBilled / targetAmt) * 100) : 0,
    },
    expiryList,
    orderFlow: flow,
    kpis: {
      fySales: round2(fySales), monthSales: round2(monthSales), todaySales: round2(todaySales), returns: round2(returns),
      invoices, pending, outstanding: round2(outstanding), creditAdvance: round2(creditAdvance),
      netOutstanding: round2(outstanding - creditAdvance), openingBalance: round2(openingBalance),
      journalAdjustment: round2(journalAdjustment), dueParties, receipts: round2(receipts),
      parties: parties.length, products: products.length, doctors: doctorsCount.data().count, salesmen: usersS.docs.filter((u) => u.data().role === "mr").length,
      users: usersS.size, areas: areasCount.data().count, visits: visitsCount.data().count, avgInvoice: invoices ? round2((fySales + returns) / invoices) : 0,
      stockValue: round2(products.reduce((s, p) => s + num(p.stock) * num(p.ptr), 0)),
    },
    monthly: months.map((m) => ({ month: m, sales: round2(byMonth.get(m) ?? 0), receipts: round2(receiptsByMonth.get(m) ?? 0), invoices: byMonthCount.get(m) ?? 0 })),
    daily: days.map((d) => ({ day: d, sales: round2(byDay.get(d) ?? 0) })),
    salesmen: top(byMr, 12),
    mrMonthly: { months: mrMonthsSorted, byMonth: mrByMonth },
    mrYearly,
    areas: top(byArea, 10),
    products: top(byProduct, 10).map((p) => ({ ...p, qty: byProductQty.get(p.name) ?? 0 })),
    outstandingBySalesman: top(outByMr, 20).map((x) => ({ ...x, parties: duePartiesByMr.get(x.name) ?? 0 })),
    weekday: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => ({ name: d, value: round2(byWeekday.get(d) ?? 0) })),
    categories: top(categories, 12),
    lowStock,
    topDue,
    recent,
    databases: rawDbS.docs.map((d) => ({ id: d.id, name: d.data().name, tables: num(d.data().tables), rows: num(d.data().rows) })),
  };
  await cacheRef.set({ payload, stale: false, computedAt: FieldValue.serverTimestamp() });
  return { ...payload, computedAt: Date.now(), cached: false };
});
