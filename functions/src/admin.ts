import { FieldValue } from "firebase-admin/firestore";
import { onCall } from "firebase-functions/v2/https";

import { caller, db, istDayKey, num, requireAdmin, round2, str } from "./common";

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
    const at = c.data()?.computedAt?.toMillis?.() ?? 0;
    if (c.exists && Date.now() - at < CACHE_TTL_MS) return { ...c.data()!.payload, computedAt: at, cached: true };
  }

  const [ordersS, partiesS, productsS, doctorsS, usersS, areasS, paymentsS, rawDbS, visitsCount] = await Promise.all([
    db.collection("orders").get(),
    db.collection("parties").get(),
    db.collection("products").get(),
    db.collection("doctors").get(),
    db.collection("users").get(),
    db.collection("areas").get(),
    db.collection("payments").get(),
    db.collection("rawDatabases").get(),
    db.collection("visits").count().get(),
  ]);

  const orders = ordersS.docs.map((d) => d.data()).filter((o) => o.status !== "cancelled");
  const parties = partiesS.docs.map((d) => d.data()).filter((p) => p.active !== false);
  const products = productsS.docs.map((d) => d.data());
  const today = istDayKey(new Date());
  const month = today.slice(0, 7);

  const inc = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  const byMonth = new Map<string, number>(), byMonthCount = new Map<string, number>();
  const byMr = new Map<string, number>(), byArea = new Map<string, number>(), byProduct = new Map<string, number>(), byProductQty = new Map<string, number>();
  const byWeekday = new Map<string, number>();
  const byDay = new Map<string, number>();
  let fySales = 0, monthSales = 0, todaySales = 0, returns = 0, invoices = 0, pending = 0;
  for (const o of orders) {
    if (o.status === "pending" && !o.isReturn) {
      pending++;
      continue;
    }
    const t = num(o.total);
    const mk = str(o.monthKey), dk = str(o.dateKey);
    fySales += t;
    if (o.isReturn) returns += -t; else invoices++;
    if (mk === month) monthSales += t;
    if (dk === today) todaySales += t;
    inc(byMonth, mk, t);
    if (!o.isReturn) inc(byMonthCount, mk, 1);
    inc(byDay, dk, t);
    inc(byMr, str(o.mrName) || "Unassigned", t);
    inc(byArea, str(o.areaName) || "Unassigned", t);
    if (dk) inc(byWeekday, ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(dk + "T00:00:00Z").getUTCDay()], t);
    for (const it of (o.items ?? []) as Array<Record<string, unknown>>) {
      inc(byProduct, str(it.productName), num(it.amount));
      inc(byProductQty, str(it.productName), num(it.qty));
    }
  }

  const outByMr = new Map<string, number>();
  let outstanding = 0, dueParties = 0, creditAdvance = 0, openingBalance = 0, journalAdjustment = 0;
  for (const d of partiesS.docs) {
    const p = d.data();
    openingBalance += num(p.openingBalance);
    journalAdjustment += num(p.journalAdjustment);
    if (p.active === false) continue;
    const o = num(p.outstanding);
    if (o > 0) {
      outstanding += o;
      dueParties++;
      inc(outByMr, str(p.mrName) || "Unassigned", o);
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
    receipts += num(p.amount);
    const dt = p.date?.toDate?.();
    if (dt) inc(receiptsByMonth, istDayKey(dt).slice(0, 7), num(p.amount));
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

  // ---- inventory, purchase, expense & target health
  const [batchS, alertsS, expS, purS, tgtS] = await Promise.all([
    db.collection("batches").where("stock", ">", 0).get(),
    db.collection("priceAlerts").where("status", "==", "pending").count().get(),
    db.collection("expenses").where("monthKey", "==", month).get(),
    db.collection("purchases").where("billDate", ">=", new Date(Date.parse(month + "-01T00:00:00+05:30"))).get(),
    db.collection("targets").where("monthKey", "==", month).get(),
  ]);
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
      parties: parties.length, products: products.length, doctors: doctorsS.size, salesmen: usersS.docs.filter((u) => u.data().role === "mr").length,
      users: usersS.size, areas: areasS.size, visits: visitsCount.data().count, avgInvoice: invoices ? round2((fySales + returns) / invoices) : 0,
      stockValue: round2(products.reduce((s, p) => s + num(p.stock) * num(p.ptr), 0)),
    },
    monthly: months.map((m) => ({ month: m, sales: round2(byMonth.get(m) ?? 0), receipts: round2(receiptsByMonth.get(m) ?? 0), invoices: byMonthCount.get(m) ?? 0 })),
    daily: days.map((d) => ({ day: d, sales: round2(byDay.get(d) ?? 0) })),
    salesmen: top(byMr, 12),
    areas: top(byArea, 10),
    products: top(byProduct, 10).map((p) => ({ ...p, qty: byProductQty.get(p.name) ?? 0 })),
    outstandingBySalesman: top(outByMr, 12),
    weekday: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => ({ name: d, value: round2(byWeekday.get(d) ?? 0) })),
    categories: top(categories, 12),
    lowStock,
    topDue,
    recent,
    databases: rawDbS.docs.map((d) => ({ id: d.id, name: d.data().name, tables: num(d.data().tables), rows: num(d.data().rows) })),
  };
  await cacheRef.set({ payload, computedAt: FieldValue.serverTimestamp() });
  return { ...payload, computedAt: Date.now(), cached: false };
});
