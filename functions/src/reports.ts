import { onCall } from "firebase-functions/v2/https";

import { caller, db, HttpsError, istDayKey, istStartOfDay, num, round2, str, ts } from "./common";

type Row = Record<string, unknown>;
type Col = { key: string; label: string; type?: "money" | "num" | "pct" | "date" | "text" };
interface Report { columns: Col[]; rows: Row[]; chart?: { label: string; value: number }[]; summary?: { label: string; value: number; type?: string }[] }

async function loadOrders(from: Date, to: Date, mrId?: string) {
  let q: FirebaseFirestore.Query = db.collection("orders").where("createdAt", ">=", ts(from)).where("createdAt", "<=", ts(to));
  if (mrId) q = q.where("mrId", "==", mrId);
  const s = await q.get();
  return s.docs.map((d) => ({ id: d.id, ...d.data() } as unknown as Row & { items: Row[] })).filter((o) => o.status !== "cancelled");
}

async function loadParties(mrId?: string) {
  let q: FirebaseFirestore.Query = db.collection("parties").where("active", "==", true);
  if (mrId) q = q.where("mrId", "==", mrId);
  return (await q.get()).docs.map((d) => ({ id: d.id, ...d.data() } as Row));
}

const sum = (rows: Row[], k: string) => round2(rows.reduce((s, r) => s + num(r[k]), 0));
const sortDesc = (rows: Row[], k: string) => rows.sort((a, b) => num(b[k]) - num(a[k]));
const iso = (v: unknown) => (v && typeof (v as { toDate?: () => Date }).toDate === "function" ? (v as { toDate: () => Date }).toDate().toISOString() : null);

const builders: Record<string, (from: Date, to: Date, mrId?: string, manufacturer?: string) => Promise<Report>> = {
  /** Date-wise sale, salesman-wise. */
  async salesByDate(from, to, mrId) {
    const orders = await loadOrders(from, to, mrId);
    const m = new Map<string, Row>();
    for (const o of orders) {
      const k = `${o.dateKey}|${o.mrName}`;
      const r = m.get(k) ?? { date: o.dateKey, mr: o.mrName, orders: 0, total: 0 };
      r.orders = num(r.orders) + 1;
      r.total = round2(num(r.total) + num(o.total));
      m.set(k, r);
    }
    const rows = [...m.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const byDate = new Map<string, number>();
    rows.forEach((r) => byDate.set(String(r.date), (byDate.get(String(r.date)) ?? 0) + num(r.total)));
    return {
      columns: [{ key: "date", label: "Date", type: "date" }, { key: "mr", label: "Salesman" }, { key: "orders", label: "Orders", type: "num" }, { key: "total", label: "Sales", type: "money" }],
      rows,
      chart: [...byDate.entries()].sort().slice(-12).map(([label, value]) => ({ label: label.slice(5), value: round2(value) })),
      chart: [...byDate.entries()].sort().slice(-12).map(([label, value]) => ({ label: `${label.slice(8, 10)}/${label.slice(5, 7)}/${label.slice(2, 4)}`, value: round2(value) })),
      summary: [{ label: "Total sales", value: sum(rows, "total"), type: "money" }, { label: "Orders", value: orders.length }],
    };
  },

  /** Product + party report, salesman-wise. */
  async partyProduct(from, to, mrId) {
    const orders = await loadOrders(from, to, mrId);
    const m = new Map<string, Row>();
    for (const o of orders) for (const it of o.items) {
      const k = `${o.partyId}|${it.productId}`;
      const r = m.get(k) ?? { party: o.partyName, product: it.productName, mr: o.mrName, qty: 0, free: 0, amount: 0 };
      r.qty = num(r.qty) + num(it.qty);
      r.free = num(r.free) + num(it.free);
      r.amount = round2(num(r.amount) + num(it.amount));
      m.set(k, r);
    }
    const rows = [...m.values()].sort((a, b) => String(a.party).localeCompare(String(b.party)) || num(b.amount) - num(a.amount));
    return {
      columns: [{ key: "party", label: "Party" }, { key: "product", label: "Product" }, { key: "mr", label: "Salesman" }, { key: "qty", label: "Qty", type: "num" }, { key: "free", label: "Free", type: "num" }, { key: "amount", label: "Amount", type: "money" }],
      rows,
      summary: [{ label: "Total", value: sum(rows, "amount"), type: "money" }, { label: "Parties", value: new Set(rows.map((r) => r.party)).size }],
    };
  },

  /** Sales report salesman + product wise (with manufacturer column & optional manufacturer filter). */
  async mrProduct(from, to, mrId, manufacturer) {
    const [orders, prodSnap] = await Promise.all([loadOrders(from, to, mrId), db.collection("products").get()]);
    const mfgMap = new Map(prodSnap.docs.map((d) => [d.id, str(d.data().company)]));
    const m = new Map<string, Row>();
    for (const o of orders) for (const it of o.items) {
      const mfg = str(it.mfg) || mfgMap.get(String(it.productId)) || "—";
      if (manufacturer && mfg !== manufacturer) continue;
      const k = `${o.mrId}|${it.productId}`;
      const r = m.get(k) ?? { mr: o.mrName, manufacturer: mfg, product: it.productName, qty: 0, amount: 0 };
      r.qty = num(r.qty) + num(it.qty);
      r.amount = round2(num(r.amount) + num(it.amount));
      m.set(k, r);
    }
    const rows = [...m.values()].sort((a, b) => String(a.mr).localeCompare(String(b.mr)) || num(b.amount) - num(a.amount));
    const byMr = new Map<string, number>();
    rows.forEach((r) => byMr.set(String(r.mr), (byMr.get(String(r.mr)) ?? 0) + num(r.amount)));
    return {
      columns: [
        { key: "mr", label: "Salesman" },
        { key: "manufacturer", label: "Manufacturer" },
        { key: "product", label: "Product" },
        { key: "qty", label: "Qty", type: "num" },
        { key: "amount", label: "Amount", type: "money" },
      ],
      rows,
      chart: [...byMr.entries()].map(([label, value]) => ({ label, value: round2(value) })),
      summary: [{ label: "Total", value: sum(rows, "amount"), type: "money" }, { label: "Products", value: rows.length }],
    };
  },

  /** Salesman + manufacturer wise summary. */
  async mrManufacturer(from, to, mrId, manufacturer) {
    const [orders, prodSnap] = await Promise.all([loadOrders(from, to, mrId), db.collection("products").get()]);
    const mfgMap = new Map(prodSnap.docs.map((d) => [d.id, str(d.data().company)]));
    const m = new Map<string, Row & { products: Set<string>; orders: Set<string> }>();
    for (const o of orders) for (const it of o.items) {
      const mfg = str(it.mfg) || mfgMap.get(String(it.productId)) || "Unassigned";
      if (manufacturer && mfg !== manufacturer) continue;
      const k = `${o.mrId}|${mfg}`;
      const r = m.get(k) ?? { mr: o.mrName, manufacturer: mfg, qty: 0, free: 0, amount: 0, products: new Set<string>(), orders: new Set<string>() };
      r.qty = num(r.qty) + num(it.qty);
      r.free = num(r.free) + num(it.free);
      r.amount = round2(num(r.amount) + num(it.amount));
      r.products.add(String(it.productId));
      r.orders.add(String(o.id));
      m.set(k, r);
    }
    const total = [...m.values()].reduce((s, r) => s + num(r.amount), 0) || 1;
    const rows = [...m.values()]
      .map((r) => ({
        mr: r.mr,
        manufacturer: r.manufacturer,
        products: r.products.size,
        bills: r.orders.size,
        qty: r.qty,
        free: r.free,
        amount: r.amount,
        share: round2((num(r.amount) / total) * 100),
      }))
      .sort((a, b) => String(a.mr).localeCompare(String(b.mr)) || num(b.amount) - num(a.amount));
    const byMfg = new Map<string, number>();
    rows.forEach((r) => byMfg.set(String(r.manufacturer), (byMfg.get(String(r.manufacturer)) ?? 0) + num(r.amount)));
    return {
      columns: [
        { key: "mr", label: "Salesman" },
        { key: "manufacturer", label: "Manufacturer" },
        { key: "products", label: "Products", type: "num" },
        { key: "bills", label: "Bills", type: "num" },
        { key: "qty", label: "Qty", type: "num" },
        { key: "free", label: "Free", type: "num" },
        { key: "amount", label: "Amount", type: "money" },
        { key: "share", label: "Share", type: "pct" },
      ],
      rows,
      chart: [...byMfg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([label, value]) => ({ label, value: round2(value) })),
      summary: [
        { label: "Total sales", value: round2(sum(rows, "amount")), type: "money" },
        { label: "Manufacturers", value: byMfg.size },
      ],
    };
  },

  /** Top selling products. */
  async topProducts(from, to, mrId) {
    const orders = await loadOrders(from, to, mrId);
    const m = new Map<string, Row>();
    for (const o of orders) for (const it of o.items) {
      const r = m.get(String(it.productId)) ?? { product: it.productName, qty: 0, amount: 0, parties: new Set<string>() };
      r.qty = num(r.qty) + num(it.qty);
      r.amount = round2(num(r.amount) + num(it.amount));
      (r.parties as Set<string>).add(String(o.partyId));
      m.set(String(it.productId), r);
    }
    const total = [...m.values()].reduce((s, r) => s + num(r.amount), 0) || 1;
    const rows = sortDesc([...m.values()], "amount").map((r, i) => ({ rank: i + 1, product: r.product, qty: r.qty, parties: (r.parties as Set<string>).size, amount: r.amount, share: round2((num(r.amount) / total) * 100) }));
    return {
      columns: [{ key: "rank", label: "#", type: "num" }, { key: "product", label: "Product" }, { key: "qty", label: "Qty", type: "num" }, { key: "parties", label: "Parties", type: "num" }, { key: "amount", label: "Amount", type: "money" }, { key: "share", label: "Share", type: "pct" }],
      rows,
      chart: rows.slice(0, 10).map((r) => ({ label: String(r.product), value: num(r.amount) })),
      summary: [{ label: "Products sold", value: rows.length }, { label: "Total", value: round2(total), type: "money" }],
    };
  },

  /** Non-billed party list — active parties with no order in the range. */
  async nonBilledParties(from, to, mrId) {
    const [orders, parties] = await Promise.all([loadOrders(from, to, mrId), loadParties(mrId)]);
    const billed = new Set(orders.map((o) => String(o.partyId)));
    const rows = parties
      .filter((p) => !billed.has(String(p.id)))
      .map((p) => ({ party: p.name, area: p.areaName, mr: p.mrName, lastOrder: iso(p.lastOrderAt), outstanding: num(p.outstanding) }))
      .sort((a, b) => String(a.lastOrder ?? "").localeCompare(String(b.lastOrder ?? "")));
    return {
      columns: [{ key: "party", label: "Party" }, { key: "area", label: "Area" }, { key: "mr", label: "Salesman" }, { key: "lastOrder", label: "Last order", type: "date" }, { key: "outstanding", label: "Outstanding", type: "money" }],
      rows,
      summary: [{ label: "Non-billed", value: rows.length }, { label: "Billed", value: billed.size }],
    };
  },

  /**
   * Doctor commission.
   * Invoice lines carrying a doctor code (NeoSoft DR_CODE) use the doctor × party × product % from
   * `doctorCommissions` (fallback: doctor's default %), on the taxable value.
   * App orders without a doctor code fall back to: related party's sales × doctor's default %.
   */
  async doctorCommission(from, to, mrId) {
    const [orders, docsSnap, partiesSnap, rulesSnap] = await Promise.all([
      loadOrders(from, to, mrId),
      db.collection("doctors").where("active", "==", true).get(),
      db.collection("parties").where("active", "==", true).get(),
      db.collection("doctorCommissions").get(),
    ]);
    const doctors = new Map(docsSnap.docs.map((d) => [d.id, d.data()]));
    const byParty = new Map<string, string>();
    doctors.forEach((d, id) => {
      if (d.relatedPartyId) byParty.set(String(d.relatedPartyId), id);
      if (Array.isArray(d.relatedPartyIds)) {
        for (const pid of d.relatedPartyIds) {
          if (pid) byParty.set(String(pid), id);
        }
      }
    });
    partiesSnap.docs.forEach((pDoc) => {
      const dr = str(pDoc.data().relatedDoctorId);
      if (dr && doctors.has(dr)) byParty.set(pDoc.id, dr);
    });
    const rules = new Map(rulesSnap.docs.map((d) => { const r = d.data(); return [`${r.drCode}|${r.partyId}|${r.productId}`, num(r.pct)]; }));

    const acc = new Map<string, { sales: number; commission: number; parties: Set<string> }>();
    const add = (dr: string, party: string, sales: number, pct: number) => {
      const a = acc.get(dr) ?? { sales: 0, commission: 0, parties: new Set<string>() };
      a.sales += sales;
      a.commission += (sales * pct) / 100;
      a.parties.add(party);
      acc.set(dr, a);
    };
    for (const o of orders) {
      const party = String(o.partyId);
      for (const it of o.items) {
        const dr = str(it.drCode) || byParty.get(party) || "";
        if (!dr || !doctors.has(dr)) continue;
        const taxable = it.taxable != null ? num(it.taxable) : num(it.amount) - num(it.gst);
        const pct = rules.get(`${dr}|${party}|${it.productId}`) ?? num(doctors.get(dr)!.commissionPct);
        add(dr, String(o.partyName), taxable, pct);
      }
    }
    const rows = [...acc.entries()].map(([dr, a]) => ({
      doctor: doctors.get(dr)!.name,
      party: [...a.parties].slice(0, 2).join(", ") + (a.parties.size > 2 ? ` +${a.parties.size - 2}` : ""),
      sales: round2(a.sales),
      pct: a.sales ? round2((a.commission / a.sales) * 100) : 0,
      commission: round2(a.commission),
    }));
    sortDesc(rows, "commission");
    return {
      columns: [{ key: "doctor", label: "Doctor" }, { key: "party", label: "Party" }, { key: "sales", label: "Sales", type: "money" }, { key: "pct", label: "Comm %", type: "pct" }, { key: "commission", label: "Commission", type: "money" }],
      rows,
      chart: rows.slice(0, 10).map((r) => ({ label: String(r.doctor), value: r.commission })),
      summary: [{ label: "Total commission", value: sum(rows, "commission"), type: "money" }, { label: "Linked sales", value: sum(rows, "sales"), type: "money" }],
    };
  },

  /** Party analysis — monthly sale per party, salesman-wise. */
  async partyAnalysis(from, to, mrId) {
    const orders = await loadOrders(from, to, mrId);
    const months = [...new Set(orders.map((o) => String(o.monthKey)))].sort();
    const m = new Map<string, Row>();
    for (const o of orders) {
      const r = m.get(String(o.partyId)) ?? { party: o.partyName, mr: o.mrName, total: 0 };
      r[String(o.monthKey)] = round2(num(r[String(o.monthKey)]) + num(o.total));
      r.total = round2(num(r.total) + num(o.total));
      m.set(String(o.partyId), r);
    }
    const rows = sortDesc([...m.values()], "total");
    return {
      columns: [{ key: "party", label: "Party" }, { key: "mr", label: "Salesman" }, ...months.map((k) => ({ key: k, label: k, type: "money" as const })), { key: "total", label: "Total", type: "money" }],
      rows,
      chart: rows.slice(0, 10).map((r) => ({ label: String(r.party), value: num(r.total) })),
      summary: [{ label: "Parties", value: rows.length }, { label: "Total", value: sum(rows, "total"), type: "money" }],
    };
  },

  /** Outstanding — salesman-wise, all parties. */
  async outstanding(_from, _to, mrId) {
    const parties = await loadParties(mrId);
    const rows = parties
      .filter((p) => num(p.outstanding) > 0)
      .map((p) => ({ mr: p.mrName || "Unassigned", party: p.name, area: p.areaName, outstanding: round2(num(p.outstanding)), lastOrder: iso(p.lastOrderAt) }))
      .sort((a, b) => String(a.mr).localeCompare(String(b.mr)) || b.outstanding - a.outstanding);
    const byMr = new Map<string, number>();
    rows.forEach((r) => byMr.set(String(r.mr), (byMr.get(String(r.mr)) ?? 0) + r.outstanding));
    return {
      columns: [{ key: "mr", label: "Salesman" }, { key: "party", label: "Party" }, { key: "area", label: "Area" }, { key: "outstanding", label: "Outstanding", type: "money" }, { key: "lastOrder", label: "Last order", type: "date" }],
      rows,
      chart: [...byMr.entries()].map(([label, value]) => ({ label, value: round2(value) })),
      summary: [{ label: "Total outstanding", value: sum(rows, "outstanding"), type: "money" }, { label: "Parties", value: rows.length }],
    };
  },

  /** Visit summary — doctor calls per salesman. */
  async visitSummary(from, to, mrId) {
    let q: FirebaseFirestore.Query = db.collection("visits").where("visitAt", ">=", ts(from)).where("visitAt", "<=", ts(to));
    if (mrId) q = q.where("mrId", "==", mrId);
    const visits = (await q.get()).docs.map((d) => d.data());
    const m = new Map<string, Row & { doctors: Set<string>; days: Set<string> }>();
    for (const v of visits) {
      const r = m.get(v.mrId) ?? { mr: v.mrName, visits: 0, other: 0, doctors: new Set<string>(), days: new Set<string>() };
      r.visits = num(r.visits) + 1;
      if (v.isOtherDoctor) r.other = num(r.other) + 1;
      r.doctors.add(v.doctorId || v.doctorName);
      r.days.add(istDayKey(v.visitAt.toDate()));
      m.set(v.mrId, r);
    }
    const rows = [...m.values()].map((r) => ({ mr: r.mr, visits: r.visits, doctors: r.doctors.size, other: r.other, days: r.days.size, perDay: round2(num(r.visits) / Math.max(1, r.days.size)) }));
    sortDesc(rows, "visits");
    return {
      columns: [{ key: "mr", label: "Salesman" }, { key: "visits", label: "Visits", type: "num" }, { key: "doctors", label: "Doctors", type: "num" }, { key: "other", label: "Other DR", type: "num" }, { key: "days", label: "Field days", type: "num" }, { key: "perDay", label: "Calls/day", type: "num" }],
      rows,
      chart: rows.map((r) => ({ label: String(r.mr), value: num(r.visits) })),
      summary: [{ label: "Total visits", value: visits.length }],
    };
  },
};

/** getReport({type, from, to, mrId}) — MRs are always restricted to their own data. */
export const getReport = onCall({ memory: "512MiB", timeoutSeconds: 120 }, async (req) => {
  const me = await caller(req);
  const type = str(req.data?.type);
  const build = builders[type];
  if (!build) throw new HttpsError("invalid-argument", `Unknown report: ${type}`);
  const from = new Date(num(req.data?.from, Date.now() - 30 * 864e5));
  const to = new Date(num(req.data?.to, Date.now()));
  if (to.getTime() - from.getTime() > 400 * 864e5) throw new HttpsError("invalid-argument", "Range too large (max ~13 months).");
  const mrId = me.canSeeAll ? (str(req.data?.mrId) || undefined) : me.uid;
  const manufacturer = str(req.data?.manufacturer) || undefined;
  return build(from, to, mrId, manufacturer);
});

/** Dashboard KPIs for the caller's scope. */
export const getDashboard = onCall(async (req) => {
  const me = await caller(req);
  const mrId = me.canSeeAll ? undefined : me.uid;
  const now = new Date();
  const todayStart = istStartOfDay(now);
  const monthStart = new Date(Date.parse(istDayKey(now).slice(0, 8) + "01T00:00:00Z") - 5.5 * 3600e3);
  const weekStart = new Date(todayStart.getTime() - 6 * 864e5);
  const rangeStart = monthStart < weekStart ? monthStart : weekStart;

  let vq: FirebaseFirestore.Query = db.collection("visits").where("visitAt", ">=", ts(todayStart));
  if (mrId) vq = vq.where("mrId", "==", mrId);

  const [orders, parties, visitsToday] = await Promise.all([loadOrders(rangeStart, now, mrId), loadParties(mrId), vq.count().get()]);
  const todayKey = istDayKey(now);
  const monthOrders = orders.filter((o) => (o.createdAt as FirebaseFirestore.Timestamp).toDate() >= monthStart);
  const todayOrders = orders.filter((o) => o.dateKey === todayKey);

  const trend = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart.getTime() + i * 864e5 + 6 * 3600e3);
    const k = istDayKey(d);
    return { label: k.slice(8) + "/" + k.slice(5, 7), total: round2(orders.filter((o) => o.dateKey === k).reduce((s, o) => s + num(o.total), 0)) };
    return { label: `${k.slice(8, 10)}/${k.slice(5, 7)}/${k.slice(2, 4)}`, total: round2(orders.filter((o) => o.dateKey === k).reduce((s, o) => s + num(o.total), 0)) };
  });

  // Monthly target (set by admin) vs billed sales this month.
  const monthKey = todayKey.slice(0, 7);
  const tq = mrId ? db.collection("targets").where("mrId", "==", mrId).where("monthKey", "==", monthKey) : db.collection("targets").where("monthKey", "==", monthKey);
  const targetAmount = (await tq.get()).docs.reduce((s, d) => s + num(d.data().amount), 0);
  const sold = new Set(["billed", "ready", "dispatched", "delivered"]);
  const achieved = round2(monthOrders.filter((o) => sold.has(String(o.status))).reduce((s, o) => s + num(o.total), 0));

  return {
    target: { month: monthKey, amount: targetAmount, achieved, pct: targetAmount > 0 ? round2((achieved / targetAmount) * 100) : 0 },
    todaySales: round2(todayOrders.reduce((s, o) => s + num(o.total), 0)),
    monthSales: round2(monthOrders.reduce((s, o) => s + num(o.total), 0)),
    ordersToday: todayOrders.length,
    pendingOrders: orders.filter((o) => o.status === "pending").length,
    visitsToday: visitsToday.data().count,
    outstanding: round2(parties.reduce((s, p) => s + Math.max(0, num(p.outstanding)), 0)),
    activeParties: new Set(monthOrders.map((o) => o.partyId)).size,
    trend,
  };
});
