import clsx from "clsx";
import { doc, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { Award, Check, Download, Pencil, Percent, Stethoscope, Store } from "lucide-react";
import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { DataTable, DateRange, type Column } from "../components/DataTable";
import { Badge, ChartCard, Drawer, Empty, ErrorBox, KV, PageHeader, StatCard, Toast } from "../components/ui";
import { db } from "../firebase";
import { notifyChanged, useCollection, useRange, type Doc } from "../lib/data";
import { downloadCsv, fmtDate, inr, inrShort, toDate } from "../lib/format";
import { useFy } from "../lib/fy";

const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const monthStart = (d = new Date()) => iso(new Date(d.getFullYear(), d.getMonth(), 1));
const shiftMonthRange = (offset: number) => {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const end = offset === 0 ? now : new Date(now.getFullYear(), now.getMonth() + offset + 1, 0);
  return { start: iso(start), end: iso(end) };
};

const SOLD_STATUSES = new Set(["billed", "ready", "dispatched", "delivered"]);
const r2 = (n: number) => Math.round(n * 100) / 100;
const COLORS = ["#8b5cf6", "#10b981", "#0ea5e9", "#f59e0b", "#f43f5e", "#14b8a6", "#6366f1", "#ec4899"];

interface ProductLineBreakdown {
  productId: string;
  productName: string;
  qty: number;
  free: number;
  taxable: number;
  grossAmt: number;
  pct: number;
  pctMixed: boolean;
  hasRule: boolean;
  reward: number;
}

interface BillBreakdown {
  orderId: string;
  billNo: string;
  date: Parameters<typeof fmtDate>[0];
  status: string;
  isReturn: boolean;
  taxable: number;
  grossAmt: number;
  reward: number;
}

interface DrPartyRow extends Record<string, unknown> {
  key: string;
  drId: string;
  drName: string;
  drArea: string;
  drDefaultPct: number;
  partyId: string;
  partyName: string;
  partyArea: string;
  mrName: string;
  billCount: number;
  returnCount: number;
  taxableSales: number;
  grossSales: number;
  effectivePct: number;
  reward: number;
  ruleLines: number;
  products: ProductLineBreakdown[];
  bills: BillBreakdown[];
}

interface DrSummaryRow extends Record<string, unknown> {
  drId: string;
  drName: string;
  drArea: string;
  drDefaultPct: number;
  partyNames: string[];
  partyCount: number;
  billCount: number;
  taxableSales: number;
  grossSales: number;
  effectivePct: number;
  reward: number;
}

interface DrYearEndRow extends Record<string, unknown> {
  drId: string;
  drName: string;
  drArea: string;
  openingPayable: number;
  openingAdvance: number;
  fyEarned: number;
  advCut: number;
  fySettled: number;
  closingPayable: number;
  closingAdvance: number;
}

export default function DrReward() {
  const { selectedFy, isClosedView } = useFy();
  const [from, setFrom] = useState(() => monthStart());
  const [to, setTo] = useState(() => iso(new Date()));
  const [view, setView] = useState<"pair" | "doctor" | "yearend">("pair");
  const [drFilter, setDrFilter] = useState("");
  const [mrFilter, setMrFilter] = useState("");
  const [billedOnly, setBilledOnly] = useState(true);
  const [showZero, setShowZero] = useState(false);

  const [selectedPairKey, setSelectedPairKey] = useState<string | null>(null);
  const [editingRuleProdId, setEditingRuleProdId] = useState<string | null>(null);
  const [rulePctInput, setRulePctInput] = useState("");
  const [editingDefaultPct, setEditingDefaultPct] = useState(false);
  const [defaultPctInput, setDefaultPctInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const ordersQ = useRange("orders", "createdAt", from, to);
  const fyOrdersQ = useRange("orders", "createdAt", selectedFy.startKey, selectedFy.endKey);
  const doctorsQ = useCollection("doctors");
  const partiesQ = useCollection("parties");
  const rulesQ = useCollection("doctorCommissions");
  const productsQ = useCollection("products");
  const usersQ = useCollection("users");
  const yeDrBalQ = useCollection("yearEndDoctorBalances");
  const settlementsQ = useCollection("doctorSettlements");

  const yearEndRows = useMemo<DrYearEndRow[]>(() => {
    const snapMap = new Map((yeDrBalQ.data ?? []).filter((d) => d.fyCode === selectedFy.code).map((d) => [String(d.doctorId), d]));
    if (isClosedView && snapMap.size > 0) {
      return [...snapMap.values()].map((d) => ({
        drId: String(d.doctorId),
        drName: String(d.doctorName),
        drArea: String(d.areaName || ""),
        openingPayable: 0,
        openingAdvance: 0,
        fyEarned: Number(d.totalEarned) || 0,
        advCut: Number(d.totalAdvanceCut) || 0,
        fySettled: Number(d.totalSettled) || 0,
        closingPayable: Number(d.closingPayable) || 0,
        closingAdvance: Number(d.closingAdvanceBalance) || 0,
      }));
    }

    const prevMap = new Map((yeDrBalQ.data ?? []).filter((d) => d.fyCode === selectedFy.prevFyCode).map((d) => [String(d.doctorId), d]));
    const drMap = new Map((doctorsQ.data ?? []).map((d) => [d.id, d]));
    const partyMap = new Map((partiesQ.data ?? []).map((p) => [p.id, p]));
    const partyToDrs = new Map<string, Set<string>>();
    const link = (drId: string, pid: string) => {
      if (!drId || !pid || !drMap.has(drId) || !partyMap.has(pid)) return;
      const set = partyToDrs.get(pid) ?? new Set<string>();
      set.add(drId);
      partyToDrs.set(pid, set);
    };
    (doctorsQ.data ?? []).forEach((d) => {
      if (d.relatedPartyId) link(d.id, String(d.relatedPartyId));
      if (Array.isArray(d.relatedPartyIds)) d.relatedPartyIds.forEach((pid: string) => link(d.id, String(pid)));
    });
    (partiesQ.data ?? []).forEach((p) => { if (p.relatedDoctorId) link(String(p.relatedDoctorId), p.id); });

    const ruleMap = new Map<string, number>();
    (rulesQ.data ?? []).forEach((r) => {
      const k = `${r.drCode || r.doctorId}|${r.partyId}|${r.productId}`;
      ruleMap.set(k, Number(r.pct ?? r.commissionPct) || 0);
    });

    const earnedByDr = new Map<string, number>();
    (fyOrdersQ.data ?? []).forEach((o) => {
      if (o.status === "cancelled" || (!SOLD_STATUSES.has(String(o.status)) && !o.isReturn)) return;
      const linked = partyToDrs.get(String(o.partyId));
      if (!linked?.size) return;
      const sign = o.isReturn ? -1 : 1;
      for (const drId of linked) {
        const dr = drMap.get(drId);
        if (!dr) continue;
        let inc = 0;
        for (const it of (o.items ?? []) as Array<Record<string, unknown>>) {
          const lt = sign * (Number(it.taxable) || 0);
          const pct = ruleMap.get(`${drId}|${o.partyId}|${it.productId}`) ?? (Number(dr.commissionPct) || 0);
          inc += (lt * pct) / 100;
        }
        earnedByDr.set(drId, r2((earnedByDr.get(drId) ?? 0) + inc));
      }
    });

    const settledByDr = new Map<string, number>();
    const advGivenByDr = new Map<string, number>();
    (settlementsQ.data ?? []).forEach((s) => {
      const dk = String(s.dateKey || "");
      const inFy = s.fyCode ? s.fyCode === selectedFy.code : (!dk || (dk >= selectedFy.startKey && dk <= selectedFy.endKey));
      if (!inFy) return;
      const drId = String(s.doctorId);
      const amt = Number(s.amount) || 0;
      if (s.type === "advance") advGivenByDr.set(drId, r2((advGivenByDr.get(drId) ?? 0) + amt));
      else settledByDr.set(drId, r2((settledByDr.get(drId) ?? 0) + amt));
    });

    const allIds = new Set([...prevMap.keys(), ...earnedByDr.keys(), ...settledByDr.keys(), ...advGivenByDr.keys()]);
    return [...allIds]
      .filter((id) => drMap.has(id))
      .map((drId) => {
        const dr = drMap.get(drId)!;
        const prev = prevMap.get(drId);
        const openingPayable = Number(prev?.closingPayable ?? 0);
        const openingAdvance = Number(prev?.closingAdvanceBalance ?? 0);
        const fyEarned = earnedByDr.get(drId) ?? 0;
        const fySettled = settledByDr.get(drId) ?? 0;
        const advAvail = r2(openingAdvance + (advGivenByDr.get(drId) ?? 0));
        const grossDue = r2(Math.max(0, openingPayable + fyEarned - fySettled));
        const advCut = r2(Math.min(grossDue, advAvail));
        const closingPayable = r2(Math.max(0, grossDue - advCut));
        const closingAdvance = r2(Math.max(0, advAvail - advCut));
        return {
          drId,
          drName: String(dr.name),
          drArea: String(dr.areaName || ""),
          openingPayable,
          openingAdvance,
          fyEarned,
          advCut,
          fySettled,
          closingPayable,
          closingAdvance,
        };
      })
      .sort((a, b) => b.closingPayable - a.closingPayable || b.closingAdvance - a.closingAdvance || a.drName.localeCompare(b.drName));
  }, [yeDrBalQ.data, selectedFy, isClosedView, doctorsQ.data, partiesQ.data, rulesQ.data, fyOrdersQ.data, settlementsQ.data]);

  const error = ordersQ.error || doctorsQ.error || partiesQ.error || rulesQ.error;

  const activeDoctors = useMemo(
    () => (doctorsQ.data ?? []).filter((d) => d.active !== false).sort((a, b) => String(a.name).localeCompare(String(b.name))),
    [doctorsQ.data],
  );
  const salesmen = useMemo(
    () => (usersQ.data ?? []).filter((u) => u.active !== false && (u.role === "mr" || u.role === "manager")).sort((a, b) => String(a.name).localeCompare(String(b.name))),
    [usersQ.data],
  );

  const computed = useMemo(() => {
    if (!ordersQ.data || !doctorsQ.data || !partiesQ.data || !rulesQ.data) return null;

    const drMap = new Map<string, Doc>();
    activeDoctors.forEach((d) => drMap.set(d.id, d));

    const partyMap = new Map<string, Doc>();
    (partiesQ.data ?? []).filter((p) => p.active !== false).forEach((p) => partyMap.set(p.id, p));

    const prodMap = new Map<string, Doc>();
    (productsQ.data ?? []).forEach((p) => prodMap.set(p.id, p));

    // Bidirectional Doctor <-> Party mapping supporting multiple parties per doctor.
    const partyToDrs = new Map<string, Set<string>>();
    const drToParties = new Map<string, Set<string>>();
    const link = (drId: string, partyId: string) => {
      if (!drId || !partyId || !drMap.has(drId) || !partyMap.has(partyId)) return;
      if (!partyToDrs.has(partyId)) partyToDrs.set(partyId, new Set());
      partyToDrs.get(partyId)!.add(drId);
      if (!drToParties.has(drId)) drToParties.set(drId, new Set());
      drToParties.get(drId)!.add(partyId);
    };

    for (const d of activeDoctors) {
      if (d.relatedPartyId) link(d.id, String(d.relatedPartyId));
      if (Array.isArray(d.relatedPartyIds)) {
        for (const pid of d.relatedPartyIds) if (pid) link(d.id, String(pid));
      }
    }
    for (const p of partyMap.values()) {
      if (p.relatedDoctorId) link(String(p.relatedDoctorId), p.id);
    }

    // Rule map: `${drCode}|${partyId}|${productId}` -> pct
    const ruleMap = new Map<string, number>();
    for (const r of rulesQ.data) {
      const k = `${String(r.drCode ?? "")}|${String(r.partyId ?? "")}|${String(r.productId ?? "")}`;
      ruleMap.set(k, Number(r.pct) || 0);
    }

    type PairAcc = {
      drId: string;
      partyId: string;
      partyNameFallback: string;
      mrNameFallback: string;
      orderIds: Set<string>;
      returnOrderIds: Set<string>;
      taxableSales: number;
      grossSales: number;
      reward: number;
      ruleLines: number;
      prodAcc: Map<string, {
        productId: string;
        productName: string;
        qty: number;
        free: number;
        taxable: number;
        grossAmt: number;
        reward: number;
        pcts: Set<number>;
        hasRule: boolean;
      }>;
      billAcc: Map<string, BillBreakdown>;
    };

    const pairs = new Map<string, PairAcc>();
    const ensurePair = (drId: string, partyId: string, partyNameFallback = "", mrNameFallback = ""): PairAcc => {
      const k = `${drId}|${partyId}`;
      let acc = pairs.get(k);
      if (!acc) {
        acc = {
          drId,
          partyId,
          partyNameFallback,
          mrNameFallback,
          orderIds: new Set(),
          returnOrderIds: new Set(),
          taxableSales: 0,
          grossSales: 0,
          reward: 0,
          ruleLines: 0,
          prodAcc: new Map(),
          billAcc: new Map(),
        };
        pairs.set(k, acc);
      }
      return acc;
    };

    // Seed all known Dr - Party links so 0-sale pairs are optionally inspectable.
    for (const [drId, pIds] of drToParties.entries()) {
      for (const pid of pIds) ensurePair(drId, pid);
    }

    for (const o of ordersQ.data) {
      if (o.status === "cancelled") continue;
      if (billedOnly && !o.isReturn && !SOLD_STATUSES.has(String(o.status))) continue;
      if (mrFilter && String(o.mrId ?? "") !== mrFilter) continue;

      const partyId = String(o.partyId ?? "");
      if (!partyId) continue;

      const items = Array.isArray(o.items) ? (o.items as Doc[]) : [];
      for (const it of items) {
        const lineDrCode = String(it.drCode ?? "").trim();
        const targetDrs: string[] = [];
        if (lineDrCode && drMap.has(lineDrCode)) {
          targetDrs.push(lineDrCode);
        } else {
          const linked = partyToDrs.get(partyId);
          if (linked && linked.size > 0) targetDrs.push(...linked);
        }
        if (!targetDrs.length) continue;

        const pid = String(it.productId ?? "");
        const pName = String(it.productName || prodMap.get(pid)?.name || pid || "Product");
        const gstPct = Number(it.gstPct ?? prodMap.get(pid)?.gstPct) || 0;
        let taxable = 0;
        if (it.taxable != null) {
          taxable = Number(it.taxable) || 0;
        } else if (it.gross != null) {
          taxable = (Number(it.gross) || 0) - (Number(it.discount) || 0);
        } else if (it.gst != null) {
          taxable = (Number(it.amount) || 0) - (Number(it.gst) || 0);
        } else {
          const amt = Number(it.amount) || 0;
          taxable = gstPct > 0 ? r2(amt / (1 + gstPct / 100)) : amt;
        }
        let grossAmt = it.amount != null ? Number(it.amount) || 0 : taxable + (Number(it.gst) || 0);
        if (o.isReturn) {
          if (taxable > 0) taxable = -taxable;
          if (grossAmt > 0) grossAmt = -grossAmt;
        }
        const qty = (o.isReturn ? -1 : 1) * (Math.abs(Number(it.qty) || 0));
        const free = (o.isReturn ? -1 : 1) * (Math.abs(Number(it.free) || 0));

        for (const drId of targetDrs) {
          if (drFilter && drId !== drFilter) continue;
          const dr = drMap.get(drId)!;
          const acc = ensurePair(drId, partyId, String(o.partyName ?? ""), String(o.mrName ?? ""));

          const rulePct = ruleMap.get(`${drId}|${partyId}|${pid}`);
          const hasRule = rulePct !== undefined;
          const pct = hasRule ? rulePct : (Number(dr.commissionPct) || 0);
          const lineReward = (taxable * pct) / 100;

          if (o.isReturn) acc.returnOrderIds.add(o.id);
          else acc.orderIds.add(o.id);

          acc.taxableSales += taxable;
          acc.grossSales += grossAmt;
          acc.reward += lineReward;
          if (hasRule) acc.ruleLines += 1;

          const pAcc = acc.prodAcc.get(pid) ?? {
            productId: pid,
            productName: pName,
            qty: 0,
            free: 0,
            taxable: 0,
            grossAmt: 0,
            reward: 0,
            pcts: new Set<number>(),
            hasRule: false,
          };
          pAcc.qty += qty;
          pAcc.free += free;
          pAcc.taxable += taxable;
          pAcc.grossAmt += grossAmt;
          pAcc.reward += lineReward;
          pAcc.pcts.add(pct);
          if (hasRule) pAcc.hasRule = true;
          acc.prodAcc.set(pid, pAcc);

          const bAcc = acc.billAcc.get(o.id) ?? {
            orderId: o.id,
            billNo: String(o.billNo || `#${o.orderNo ?? o.id.slice(0, 6)}`),
            date: o.billedAt ?? o.createdAt,
            status: o.isReturn ? "return" : String(o.status || "billed"),
            isReturn: Boolean(o.isReturn),
            taxable: 0,
            grossAmt: 0,
            reward: 0,
          };
          bAcc.taxable += taxable;
          bAcc.grossAmt += grossAmt;
          bAcc.reward += lineReward;
          acc.billAcc.set(o.id, bAcc);
        }
      }
    }

    const pairRows: DrPartyRow[] = [];
    for (const acc of pairs.values()) {
      if (drFilter && acc.drId !== drFilter) continue;
      const dr = drMap.get(acc.drId);
      if (!dr) continue;
      const party = partyMap.get(acc.partyId);
      if (mrFilter && party && String(party.mrId ?? "") !== mrFilter && acc.billAcc.size === 0) continue;

      const hasActivity = acc.billAcc.size > 0 || Math.abs(acc.taxableSales) > 0.001;
      if (!showZero && !hasActivity) continue;

      const taxableSales = r2(acc.taxableSales);
      const reward = r2(acc.reward);
      const effectivePct = Math.abs(taxableSales) > 0.01 ? r2((reward / taxableSales) * 100) : (Number(dr.commissionPct) || 0);

      const products: ProductLineBreakdown[] = [...acc.prodAcc.values()]
        .map((pa) => ({
          productId: pa.productId,
          productName: pa.productName,
          qty: pa.qty,
          free: pa.free,
          taxable: r2(pa.taxable),
          grossAmt: r2(pa.grossAmt),
          pct: Math.abs(pa.taxable) > 0.01 ? r2((pa.reward / pa.taxable) * 100) : ([...pa.pcts][0] ?? 0),
          pctMixed: pa.pcts.size > 1,
          hasRule: pa.hasRule,
          reward: r2(pa.reward),
        }))
        .sort((a, b) => Math.abs(b.reward) - Math.abs(a.reward));

      const bills: BillBreakdown[] = [...acc.billAcc.values()]
        .map((b) => ({ ...b, taxable: r2(b.taxable), grossAmt: r2(b.grossAmt), reward: r2(b.reward) }))
        .sort((a, b) => (toDate(b.date)?.getTime() ?? 0) - (toDate(a.date)?.getTime() ?? 0));

      pairRows.push({
        key: `${acc.drId}|${acc.partyId}`,
        drId: acc.drId,
        drName: String(dr.name ?? ""),
        drArea: String(dr.areaName ?? ""),
        drDefaultPct: Number(dr.commissionPct) || 0,
        partyId: acc.partyId,
        partyName: String(party?.name || acc.partyNameFallback || acc.partyId),
        partyArea: String(party?.areaName ?? ""),
        mrName: String(party?.mrName || acc.mrNameFallback || ""),
        billCount: acc.orderIds.size,
        returnCount: acc.returnOrderIds.size,
        taxableSales,
        grossSales: r2(acc.grossSales),
        effectivePct,
        reward,
        ruleLines: acc.ruleLines,
        products,
        bills,
      });
    }

    pairRows.sort((a, b) => b.reward - a.reward || a.drName.localeCompare(b.drName) || a.partyName.localeCompare(b.partyName));

    // Consolidate across multiple parties per doctor
    const drAgg = new Map<string, DrSummaryRow>();
    for (const row of pairRows) {
      const cur = drAgg.get(row.drId) ?? {
        drId: row.drId,
        drName: row.drName,
        drArea: row.drArea,
        drDefaultPct: row.drDefaultPct,
        partyNames: [],
        partyCount: 0,
        billCount: 0,
        taxableSales: 0,
        grossSales: 0,
        effectivePct: row.drDefaultPct,
        reward: 0,
      };
      cur.partyNames.push(row.partyName);
      cur.partyCount += 1;
      cur.billCount += row.billCount;
      cur.taxableSales = r2(cur.taxableSales + row.taxableSales);
      cur.grossSales = r2(cur.grossSales + row.grossSales);
      cur.reward = r2(cur.reward + row.reward);
      cur.effectivePct = Math.abs(cur.taxableSales) > 0.01 ? r2((cur.reward / cur.taxableSales) * 100) : cur.drDefaultPct;
      drAgg.set(row.drId, cur);
    }
    const doctorRows = [...drAgg.values()].sort((a, b) => b.reward - a.reward || a.drName.localeCompare(b.drName));

    const totalReward = r2(pairRows.reduce((s, r) => s + r.reward, 0));
    const totalSales = r2(pairRows.reduce((s, r) => s + r.taxableSales, 0));
    const activeDrCount = new Set(pairRows.filter((r) => r.billCount > 0 || r.returnCount > 0).map((r) => r.drId)).size;

    return { pairRows, doctorRows, totalReward, totalSales, activeDrCount };
  }, [ordersQ.data, doctorsQ.data, partiesQ.data, rulesQ.data, productsQ.data, activeDoctors, drFilter, mrFilter, billedOnly, showZero]);

  const selectedPair = useMemo(
    () => (selectedPairKey && computed ? computed.pairRows.find((r) => r.key === selectedPairKey) ?? null : null),
    [selectedPairKey, computed],
  );

  const saveProductRule = async (drId: string, partyId: string, productId: string) => {
    const pct = Math.max(0, Math.min(100, Number(rulePctInput) || 0));
    setBusy(true);
    try {
      const ruleId = `${drId}__${partyId}__${productId}`;
      await setDoc(doc(db, "doctorCommissions", ruleId), {
        drCode: drId,
        partyId,
        productId,
        pct,
        updatedAt: serverTimestamp(),
      }, { merge: true });
      notifyChanged("doctorCommissions");
      setEditingRuleProdId(null);
      setToast(`Saved ${pct}% rule for product`);
    } catch (e: unknown) {
      setToast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const saveDoctorDefaultPct = async (drId: string) => {
    const pct = Math.max(0, Math.min(100, Number(defaultPctInput) || 0));
    setBusy(true);
    try {
      await updateDoc(doc(db, "doctors", drId), { commissionPct: pct, updatedAt: serverTimestamp() });
      notifyChanged("doctors");
      setEditingDefaultPct(false);
      setToast(`Updated doctor default commission to ${pct}%`);
    } catch (e: unknown) {
      setToast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const pairCols: Column<DrPartyRow>[] = [
    {
      key: "drName",
      label: "Doctor",
      value: (r) => `${r.drName} ${r.drArea}`,
      render: (r) => (
        <div>
          <div className="font-bold text-ink">{r.drName}</div>
          <div className="text-xs text-muted">{[r.drArea, `Default ${r.drDefaultPct}%`].filter(Boolean).join(" · ")}</div>
        </div>
      ),
    },
    {
      key: "partyName",
      label: "Associated Party",
      value: (r) => `${r.partyName} ${r.partyArea}`,
      render: (r) => (
        <div>
          <div className="font-semibold text-brand-700">{r.partyName}</div>
          <div className="text-xs text-muted">{[r.partyArea, r.mrName].filter(Boolean).join(" · ") || "—"}</div>
        </div>
      ),
    },
    {
      key: "billCount",
      label: "Bills",
      align: "center",
      value: (r) => r.billCount,
      render: (r) => (
        <div className="flex items-center justify-center gap-1">
          <span className="font-semibold tabular-nums">{r.billCount}</span>
          {r.returnCount > 0 && <Badge color="violet">−{r.returnCount} ret</Badge>}
        </div>
      ),
    },
    {
      key: "taxableSales",
      label: "Sales (Without Tax)",
      align: "right",
      value: (r) => r.taxableSales,
      render: (r) => <span className="font-semibold tabular-nums">{inr(r.taxableSales)}</span>,
    },
    {
      key: "effectivePct",
      label: "Comm %",
      align: "right",
      value: (r) => r.effectivePct,
      render: (r) => (
        <div className="flex items-center justify-end gap-1">
          <Badge color={r.ruleLines > 0 ? "violet" : "gray"}>{r.effectivePct}%</Badge>
        </div>
      ),
    },
    {
      key: "reward",
      label: "Calculated Reward",
      align: "right",
      value: (r) => r.reward,
      render: (r) => (
        <b className={clsx("text-base tabular-nums", r.reward > 0 ? "text-emerald-600" : r.reward < 0 ? "text-rose-600" : "text-muted")}>
          {inr(r.reward)}
        </b>
      ),
    },
  ];

  const drCols: Column<DrSummaryRow>[] = [
    {
      key: "drName",
      label: "Doctor",
      value: (r) => `${r.drName} ${r.drArea}`,
      render: (r) => (
        <div>
          <div className="font-bold text-ink">{r.drName}</div>
          <div className="text-xs text-muted">{r.drArea || "—"}</div>
        </div>
      ),
    },
    {
      key: "partyNames",
      label: "Associated Parties",
      value: (r) => r.partyNames.join(", "),
      render: (r) => (
        <div className="flex max-w-md flex-wrap gap-1">
          {r.partyNames.slice(0, 4).map((p) => <Badge key={p} color="blue">{p}</Badge>)}
          {r.partyNames.length > 4 && <Badge>+{r.partyNames.length - 4}</Badge>}
        </div>
      ),
    },
    { key: "billCount", label: "Bills", align: "center", value: (r) => r.billCount },
    { key: "taxableSales", label: "Total Sales (Without Tax)", align: "right", value: (r) => r.taxableSales, render: (r) => <span className="font-semibold tabular-nums">{inr(r.taxableSales)}</span> },
    { key: "effectivePct", label: "Avg %", align: "right", value: (r) => r.effectivePct, render: (r) => <Badge color="violet">{r.effectivePct}%</Badge> },
    { key: "reward", label: "Final Dr Reward", align: "right", value: (r) => r.reward, render: (r) => <b className="text-base text-emerald-600 tabular-nums">{inr(r.reward)}</b> },
  ];

  const yeCols: Column<DrYearEndRow>[] = [
    {
      key: "drName",
      label: "Doctor",
      render: (r) => (
        <div>
          <div className="font-bold text-ink">{r.drName}</div>
          <div className="text-xs text-muted">{r.drArea || "—"}</div>
        </div>
      ),
    },
    {
      key: "openingPayable",
      label: "Opening B/F",
      align: "right",
      value: (r) => r.openingPayable - r.openingAdvance,
      render: (r) => (
        <div className="flex flex-col items-end gap-0.5 text-xs">
          {r.openingPayable > 0.01 && <Badge color="amber">Due {inr(r.openingPayable)}</Badge>}
          {r.openingAdvance > 0.01 && <Badge color="violet">Adv {inr(r.openingAdvance)}</Badge>}
          {r.openingPayable <= 0.01 && r.openingAdvance <= 0.01 && <span className="text-muted">—</span>}
        </div>
      ),
    },
    { key: "fyEarned", label: `${selectedFy.label} Earned`, align: "right", value: (r) => r.fyEarned, render: (r) => <span className="font-semibold tabular-nums">{inr(r.fyEarned)}</span> },
    { key: "advCut", label: "Adv Cut", align: "right", value: (r) => r.advCut, render: (r) => <span className="font-semibold text-violet-700 tabular-nums">{r.advCut > 0 ? inr(r.advCut) : "—"}</span> },
    { key: "fySettled", label: `Settled (${selectedFy.label})`, align: "right", value: (r) => r.fySettled, render: (r) => <span className="font-semibold text-emerald-700 tabular-nums">{r.fySettled > 0 ? inr(r.fySettled) : "—"}</span> },
    {
      key: "closingPayable",
      label: "Closing Balance",
      align: "right",
      value: (r) => r.closingPayable - r.closingAdvance,
      render: (r) => (
        <div className="flex flex-col items-end gap-0.5">
          {r.closingPayable > 0.01 && <b className="text-rose-600 tabular-nums">Payable {inr(r.closingPayable)}</b>}
          {r.closingAdvance > 0.01 && <b className="text-violet-700 tabular-nums">Adv B/F {inr(r.closingAdvance)}</b>}
          {r.closingPayable <= 0.01 && r.closingAdvance <= 0.01 && <Badge color="green">Settled</Badge>}
        </div>
      ),
    },
  ];

  const chartData = (computed?.doctorRows ?? []).filter((d) => d.reward > 0).slice(0, 10);

  return (
    <>
      <PageHeader
        title="Reward"
        icon={Award}
        tone="violet"
        subtitle="Final doctor commission calculated on Without-Tax (pre-GST) sales across all linked parties"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn-ghost py-1.5 text-xs"
              onClick={() => { const r = shiftMonthRange(0); setFrom(r.start); setTo(r.end); }}
            >
              This month
            </button>
            <button
              type="button"
              className="btn-ghost py-1.5 text-xs"
              onClick={() => { const r = shiftMonthRange(-1); setFrom(r.start); setTo(r.end); }}
            >
              Last month
            </button>
            <DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
          </div>
        }
      />

      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatCard label="Final Dr Reward" value={computed?.totalReward ?? 0} money icon={Award} tone="emerald" />
        <StatCard label="Linked Sales (Without Tax)" value={computed?.totalSales ?? 0} money icon={Stethoscope} tone="violet" delay={0.05} />
        <StatCard label="Active Doctors" value={computed?.activeDrCount ?? 0} icon={Stethoscope} tone="sky" delay={0.1} />
        <StatCard label="Dr − Party Pairs" value={computed?.pairRows.length ?? 0} icon={Store} tone="amber" delay={0.15} />
      </div>

      {chartData.length > 0 && (
        <ChartCard title="Top doctors by calculated reward" subtitle={`${fmtDate(from)} – ${fmtDate(to)}`} className="mb-4">
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="4 4" stroke="#eef2f7" vertical={false} />
              <XAxis dataKey="drName" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
              <YAxis tickFormatter={(v) => inrShort(v)} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={80} />
              <Tooltip formatter={(v) => inr(v as number)} contentStyle={{ borderRadius: 12 }} cursor={{ fill: "rgb(139 92 246 / 0.08)" }} />
              <Bar dataKey="reward" name="Final Reward" radius={[6, 6, 0, 0]}>
                {chartData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      )}

      {error && <ErrorBox error={error} />}

      {view === "pair" ? (
        <DataTable
          rows={computed ? computed.pairRows : null}
          columns={pairCols}
          onRowClick={(r) => {
            setSelectedPairKey(r.key);
            setEditingRuleProdId(null);
            setEditingDefaultPct(false);
          }}
          exportName={`dr_party_reward_${from}_${to}`}
          initialSort={{ key: "reward", dir: "desc" }}
          pageSize={30}
          searchPlaceholder="Search doctor, party, area, salesman…"
          toolbar={
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
                <button type="button" onClick={() => setView("pair")} className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-brand-700 shadow">Dr − Party</button>
                <button type="button" onClick={() => setView("doctor")} className="rounded-lg px-3 py-1.5 text-xs font-bold text-muted">Doctor Total</button>
                <button type="button" onClick={() => setView("yearend")} className="rounded-lg px-3 py-1.5 text-xs font-bold text-muted">Year-End Balance</button>
              </div>
              <select className="input w-auto py-1.5 text-xs" value={drFilter} onChange={(e) => setDrFilter(e.target.value)}>
                <option value="">All doctors ({activeDoctors.length})</option>
                {activeDoctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
              <select className="input w-auto py-1.5 text-xs" value={mrFilter} onChange={(e) => setMrFilter(e.target.value)}>
                <option value="">All salesmen</option>
                {salesmen.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
              <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold">
                <input type="checkbox" checked={billedOnly} onChange={(e) => setBilledOnly(e.target.checked)} className="size-3.5 accent-emerald-600" />
                Billed only
              </label>
              <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold">
                <input type="checkbox" checked={showZero} onChange={(e) => setShowZero(e.target.checked)} className="size-3.5 accent-brand-600" />
                Show ₹0 parties
              </label>
            </div>
          }
          footer={(rows) => {
            const sSales = rows.reduce((s, r) => s + r.taxableSales, 0);
            const sRew = rows.reduce((s, r) => s + r.reward, 0);
            return <span className="font-semibold text-ink">Total Sales {inr(sSales)} · Final Reward <b className="text-emerald-700">{inr(sRew)}</b></span>;
          }}
        />
      ) : view === "doctor" ? (
        <DataTable
          rows={computed ? computed.doctorRows : null}
          columns={drCols}
          onRowClick={(r) => { setDrFilter(r.drId); setView("pair"); }}
          exportName={`doctor_final_reward_${from}_${to}`}
          initialSort={{ key: "reward", dir: "desc" }}
          pageSize={30}
          searchPlaceholder="Search doctor or associated party…"
          toolbar={
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
                <button type="button" onClick={() => setView("pair")} className="rounded-lg px-3 py-1.5 text-xs font-bold text-muted">Dr − Party</button>
                <button type="button" onClick={() => setView("doctor")} className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-brand-700 shadow">Doctor Total</button>
                <button type="button" onClick={() => setView("yearend")} className="rounded-lg px-3 py-1.5 text-xs font-bold text-muted">Year-End Balance</button>
              </div>
              <select className="input w-auto py-1.5 text-xs" value={mrFilter} onChange={(e) => setMrFilter(e.target.value)}>
                <option value="">All salesmen</option>
                {salesmen.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
              <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold">
                <input type="checkbox" checked={billedOnly} onChange={(e) => setBilledOnly(e.target.checked)} className="size-3.5 accent-emerald-600" />
                Billed only
              </label>
              <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold">
                <input type="checkbox" checked={showZero} onChange={(e) => setShowZero(e.target.checked)} className="size-3.5 accent-brand-600" />
                Show ₹0 parties
              </label>
            </div>
          }
          footer={(rows) => {
            const sSales = rows.reduce((s, r) => s + r.taxableSales, 0);
            const sRew = rows.reduce((s, r) => s + r.reward, 0);
            return <span className="font-semibold text-ink">Total Sales {inr(sSales)} · Final Doctor Reward <b className="text-emerald-700">{inr(sRew)}</b></span>;
          }}
        />
      ) : (
        <DataTable
          rows={yearEndRows}
          columns={yeCols}
          exportName={`doctor_yearend_balance_${selectedFy.code}`}
          initialSort={{ key: "closingPayable", dir: "desc" }}
          pageSize={30}
          searchPlaceholder="Search doctor…"
          toolbar={
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
                <button type="button" onClick={() => setView("pair")} className="rounded-lg px-3 py-1.5 text-xs font-bold text-muted">Dr − Party</button>
                <button type="button" onClick={() => setView("doctor")} className="rounded-lg px-3 py-1.5 text-xs font-bold text-muted">Doctor Total</button>
                <button type="button" onClick={() => setView("yearend")} className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-brand-700 shadow">Year-End Balance</button>
              </div>
              <Badge color={isClosedView ? "gray" : "green"}>{selectedFy.label}{isClosedView ? " (Closed 🔒)" : " (Active)"}</Badge>
            </div>
          }
          footer={(rows) => {
            const sPay = rows.reduce((s, r) => s + r.closingPayable, 0);
            const sAdv = rows.reduce((s, r) => s + r.closingAdvance, 0);
            return <span className="font-semibold text-ink">Payable <b className="text-rose-600">{inr(sPay)}</b> · Advance B/F <b className="text-violet-700">{inr(sAdv)}</b></span>;
          }}
        />
      )}

      <Drawer
        open={!!selectedPair}
        onClose={() => setSelectedPairKey(null)}
        width={740}
        title={selectedPair ? `${selectedPair.drName} → ${selectedPair.partyName}` : ""}
        subtitle={selectedPair ? `${fmtDate(from)} – ${fmtDate(to)} · ${selectedPair.billCount} bills` : undefined}
      >
        {selectedPair && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">Taxable Sales</div><div className="font-extrabold tabular-nums">{inr(selectedPair.taxableSales)}</div></div>
              <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">Bill Total</div><div className="font-extrabold tabular-nums">{inr(selectedPair.grossSales)}</div></div>
              <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-muted">Effective %</div><div className="font-extrabold text-violet-700 tabular-nums">{selectedPair.effectivePct}%</div></div>
              <div className="rounded-xl bg-gradient-to-br from-emerald-500 to-teal-500 p-3 text-white"><div className="text-xs text-white/80">Calculated Reward</div><div className="font-extrabold tabular-nums">{inr(selectedPair.reward)}</div></div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-slate-50/70 px-3.5 py-2.5 text-sm">
              <div>
                <span className="text-xs font-bold text-muted uppercase">Doctor default rate: </span>
                {editingDefaultPct ? (
                  <span className="inline-flex items-center gap-1.5">
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      max={100}
                      value={defaultPctInput}
                      onChange={(e) => setDefaultPctInput(e.target.value)}
                      className="input w-20 py-1 text-xs font-bold tabular-nums"
                      autoFocus
                    />
                    <button type="button" disabled={busy} onClick={() => saveDoctorDefaultPct(selectedPair.drId)} className="rounded-lg bg-brand-600 px-2.5 py-1 text-xs font-bold text-white">Save</button>
                    <button type="button" onClick={() => setEditingDefaultPct(false)} className="text-xs text-muted underline">Cancel</button>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 font-bold text-violet-700">
                    {selectedPair.drDefaultPct}%
                    <button
                      type="button"
                      className="rounded p-1 text-slate-400 hover:bg-white hover:text-brand-700"
                      onClick={() => { setDefaultPctInput(String(selectedPair.drDefaultPct)); setEditingDefaultPct(true); }}
                      title="Edit doctor default commission %"
                    >
                      <Pencil className="size-3.5" />
                    </button>
                  </span>
                )}
              </div>
              <button
                type="button"
                className="btn-ghost py-1 text-xs"
                onClick={() => downloadCsv(
                  `reward_${selectedPair.drName}_${selectedPair.partyName}_${from}_${to}`,
                  selectedPair.products.map((p) => ({
                    doctor: selectedPair.drName,
                    party: selectedPair.partyName,
                    product: p.productName,
                    qty: p.qty,
                    free: p.free,
                    taxable: p.taxable,
                    pct: p.pct,
                    source: p.hasRule ? "Product rule" : "Default %",
                    reward: p.reward,
                  })),
                  ["doctor", "party", "product", "qty", "free", "taxable", "pct", "source", "reward"].map((k) => ({ key: k, label: k })),
                )}
              >
                <Download className="size-3.5" /> Export product breakdown
              </button>
            </div>

            <div>
              <h4 className="mb-2 flex items-center gap-1.5 text-xs font-extrabold tracking-wide text-muted uppercase">
                <Percent className="size-3.5 text-violet-600" /> Product-wise Commission Breakdown ({selectedPair.products.length})
              </h4>
              {selectedPair.products.length > 0 ? (
                <div className="overflow-x-auto rounded-xl border border-line">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50">
                      <tr>
                        <th className="px-3 py-2 text-left">Product</th>
                        <th className="px-3 py-2 text-right">Qty</th>
                        <th className="px-3 py-2 text-right">Taxable</th>
                        <th className="px-3 py-2 text-right">Rule %</th>
                        <th className="px-3 py-2 text-right">Reward ₹</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {selectedPair.products.map((p) => {
                        const isEdit = editingRuleProdId === p.productId;
                        return (
                          <tr key={p.productId}>
                            <td className="px-3 py-2 font-semibold">{p.productName}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{p.qty}{p.free ? `+${p.free}` : ""}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{inr(p.taxable)}</td>
                            <td className="px-3 py-2 text-right">
                              {isEdit ? (
                                <span className="inline-flex items-center gap-1">
                                  <input
                                    type="number"
                                    step="0.01"
                                    min={0}
                                    max={100}
                                    value={rulePctInput}
                                    onChange={(e) => setRulePctInput(e.target.value)}
                                    className="w-16 rounded border border-brand-300 px-1.5 py-0.5 text-right font-bold tabular-nums"
                                    autoFocus
                                  />
                                  <button type="button" disabled={busy} onClick={() => saveProductRule(selectedPair.drId, selectedPair.partyId, p.productId)} className="rounded bg-emerald-600 p-1 text-white" title="Save rule"><Check className="size-3" /></button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-slate-100"
                                  onClick={() => { setEditingRuleProdId(p.productId); setRulePctInput(String(p.pct)); }}
                                  title="Override Doctor × Party × Product %"
                                >
                                  <Badge color={p.hasRule ? "violet" : "gray"}>{p.pct}%{p.hasRule ? " rule" : ""}</Badge>
                                  <Pencil className="size-3 text-slate-400" />
                                </button>
                              )}
                            </td>
                            <td className={clsx("px-3 py-2 text-right font-bold tabular-nums", p.reward >= 0 ? "text-emerald-600" : "text-rose-600")}>
                              {inr(p.reward)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty title="No product lines in this period" icon={Stethoscope} />
              )}
            </div>

            <div>
              <h4 className="mb-2 text-xs font-extrabold tracking-wide text-muted uppercase">Bills &amp; Returns Included ({selectedPair.bills.length})</h4>
              {selectedPair.bills.length > 0 ? (
                <div className="overflow-x-auto rounded-xl border border-line">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50">
                      <tr>
                        <th className="px-3 py-2 text-left">Bill</th>
                        <th className="px-3 py-2 text-left">Date</th>
                        <th className="px-3 py-2 text-left">Status</th>
                        <th className="px-3 py-2 text-right">Taxable</th>
                        <th className="px-3 py-2 text-right">Reward</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {selectedPair.bills.map((b) => (
                        <tr key={b.orderId}>
                          <td className="px-3 py-2 font-bold text-brand-700">{b.billNo}</td>
                          <td className="px-3 py-2 text-muted">{fmtDate(b.date)}</td>
                          <td className="px-3 py-2"><Badge color={b.isReturn ? "violet" : "green"}>{b.status}</Badge></td>
                          <td className="px-3 py-2 text-right tabular-nums">{inr(b.taxable)}</td>
                          <td className={clsx("px-3 py-2 text-right font-bold tabular-nums", b.reward >= 0 ? "text-emerald-600" : "text-rose-600")}>{inr(b.reward)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="text-xs text-muted">No bills for this Dr − Party pair in the selected dates.</div>
              )}
            </div>

            <div className="border-t border-line pt-2 text-xs text-muted">
              <KV label="Doctor" value={selectedPair.drName} />
              <KV label="Party" value={selectedPair.partyName} />
              <KV label="Salesman" value={selectedPair.mrName} />
            </div>
          </div>
        )}
      </Drawer>

      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}
