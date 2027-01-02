import clsx from "clsx";
import { addDoc, collection, doc, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { Award, Check, ChevronDown, ChevronRight, Download, History, Pencil, Percent, RotateCcw, Stethoscope, Trash2, Wallet, X } from "lucide-react";
import { useMemo, useState } from "react";

import { useAuth } from "../auth";
import { DataTable, DateRange, type Column } from "../components/DataTable";
import { Badge, Drawer, Empty, ErrorBox, KV, PageHeader, StatCard, Toast } from "../components/ui";
import { api, db } from "../firebase";
import { notifyChanged, useCollection, useRange, type Doc } from "../lib/data";
import { downloadCsv, fmtDate, fmtDateTime, inr, inrShort, toDate } from "../lib/format";
import { useFy } from "../lib/fy";

const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const monthStart = (d = new Date()) => iso(new Date(d.getFullYear(), d.getMonth(), 1));
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtMonthLabel = (mk: string) => {
  const m = /^(\d{4})-(\d{2})$/.exec(mk);
  if (!m) return mk || "—";
  const mo = Number(m[2]);
  return `${MONTHS_SHORT[(mo - 1) % 12] ?? m[2]}-${m[1].slice(2)}`;
};
const shiftMonthRange = (offset: number) => {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const end = offset === 0 ? now : new Date(now.getFullYear(), now.getMonth() + offset + 1, 0);
  return { start: iso(start), end: iso(end) };
};

const SOLD_STATUSES = new Set(["billed", "ready", "dispatched", "delivered"]);
const r2 = (n: number) => Math.round(n * 100) / 100;
const r0 = (n: number) => Math.round(n);

interface ProductLineBreakdown {
  productId: string;
  productName: string;
  qty: number;
  billedQty: number;
  qtyDelta: number;
  free: number;
  taxable: number;
  grossAmt: number;
  pct: number;
  pctMixed: boolean;
  hasRule: boolean;
  reward: number;
  overrideNote?: string;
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
  drRewardMode: "pct" | "biz";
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
  qtyAdjustedLines: number;
  products: ProductLineBreakdown[];
  bills: BillBreakdown[];
}

interface DrSummaryRow extends Record<string, unknown> {
  id: string;
  drId: string;
  drName: string;
  drArea: string;
  drDefaultPct: number;
  drRewardMode: "pct" | "biz";
  partyNames: string[];
  partyPairs: Array<{ key: string; name: string }>;
  partyCount: number;
  billCount: number;
  taxableSales: number;
  grossSales: number;
  effectivePct: number;
  reward: number;
  openingNet: number;
  fySettled: number;
  advBal: number;
  fyPending: number;
  netPending: number;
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
  netPending: number;
}

export default function DrReward() {
  const { profile } = useAuth();
  const { selectedFy, isClosedView } = useFy();
  const [from, setFrom] = useState(() => monthStart());
  const [to, setTo] = useState(() => iso(new Date()));
  const [view, setView] = useState<"doctor" | "yearend">("doctor");
  const [mrFilter, setMrFilter] = useState("");
  const [billedOnly, setBilledOnly] = useState(true);
  const [showZero, setShowZero] = useState(false);

  const [selectedPairKey, setSelectedPairKey] = useState<string | null>(null);
  const [editingRuleProdId, setEditingRuleProdId] = useState<string | null>(null);
  const [rulePctInput, setRulePctInput] = useState("");
  const [editingQtyProdId, setEditingQtyProdId] = useState<string | null>(null);
  const [qtyInput, setQtyInput] = useState("");
  const [qtyNoteInput, setQtyNoteInput] = useState("");
  const [editingDefaultPct, setEditingDefaultPct] = useState(false);
  const [defaultPctInput, setDefaultPctInput] = useState("");
  const [settleDrId, setSettleDrId] = useState<string | null>(null);
  const [settleAmt, setSettleAmt] = useState("");
  const [settleMonth, setSettleMonth] = useState("");
  const [settleDate, setSettleDate] = useState(() => iso(new Date()));
  const [settleMode, setSettleMode] = useState<"Cash" | "UPI" | "NEFT" | "Cheque">("Cash");
  const [settleBookId, setSettleBookId] = useState("");
  const [settleRef, setSettleRef] = useState("");
  const [settleNote, setSettleNote] = useState("");
  const [settleBillsReversed, setSettleBillsReversed] = useState(true);
  const [settleBusy, setSettleBusy] = useState(false);
  const [expandedDrIds, setExpandedDrIds] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const ordersQ = useRange("orders", "createdAt", from, to);
  const fyOrdersQ = useRange("orders", "createdAt", selectedFy.startKey, selectedFy.endKey);
  const doctorsQ = useCollection("doctors");
  const partiesQ = useCollection("parties");
  const rulesQ = useCollection("doctorCommissions");
  const overridesQ = useCollection("doctorRewardOverrides");
  const qtyHistoryQ = useCollection("doctorRewardQtyHistory");
  const productsQ = useCollection("products");
  const usersQ = useCollection("users");
  const yeDrBalQ = useCollection("yearEndDoctorBalances");
  const settlementsQ = useCollection("doctorSettlements");
  const cashBankQ = useCollection("cashBankAccounts");

  const yearEndRows = useMemo<DrYearEndRow[]>(() => {
    const snapMap = new Map((yeDrBalQ.data ?? []).filter((d) => d.fyCode === selectedFy.code).map((d) => [String(d.doctorId), d]));
    if (isClosedView && snapMap.size > 0) {
      return [...snapMap.values()].map((d) => ({
        drId: String(d.doctorId),
        drName: String(d.doctorName),
        drArea: String(d.areaName || ""),
        openingPayable: 0,
        openingAdvance: 0,
        fyEarned: r0(Number(d.totalEarned) || 0),
        advCut: r0(Number(d.totalAdvanceCut) || 0),
        fySettled: r0(Number(d.totalSettled) || 0),
        closingPayable: r0(Number(d.closingPayable) || 0),
        closingAdvance: r0(Number(d.closingAdvanceBalance) || 0),
        netPending: r0((Number(d.closingPayable) || 0) - (Number(d.closingAdvanceBalance) || 0)),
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

    const prodMap = new Map((productsQ.data ?? []).map((p) => [p.id, p]));
    const itemTaxable = (it: Record<string, unknown>, sign: number) => {
      const pid = String(it.productId ?? "");
      const gstPct = Number(it.gstPct ?? prodMap.get(pid)?.gstPct) || 0;
      let t = 0;
      if (it.taxable != null) t = Number(it.taxable) || 0;
      else if (it.gross != null) t = (Number(it.gross) || 0) - (Number(it.discount) || 0);
      else if (it.gst != null) t = (Number(it.amount) || 0) - (Number(it.gst) || 0);
      else {
        const amt = Number(it.amount) || 0;
        t = gstPct > 0 ? r2(amt / (1 + gstPct / 100)) : amt;
      }
      if (sign < 0 && t > 0) return -t;
      return sign < 0 ? t : Math.abs(t) === t ? t : t;
    };
    const earnedByDr = new Map<string, number>();
    (fyOrdersQ.data ?? []).forEach((o) => {
      if (o.status === "cancelled" || (!SOLD_STATUSES.has(String(o.status)) && !o.isReturn)) return;
      const partyId = String(o.partyId ?? "");
      const sign = o.isReturn ? -1 : 1;
      for (const it of (o.items ?? []) as Array<Record<string, unknown>>) {
        const lineDrCode = String(it.drCode ?? "").trim();
        const targets: string[] = [];
        if (lineDrCode && drMap.has(lineDrCode)) targets.push(lineDrCode);
        else {
          const linked = partyToDrs.get(partyId);
          if (linked?.size) targets.push(...linked);
        }
        if (!targets.length) continue;
        const lt = itemTaxable(it, sign);
        for (const drId of targets) {
          const dr = drMap.get(drId);
          if (!dr) continue;
          const isBiz = String(dr.rewardMode ?? "pct") === "biz";
          const pct = isBiz ? 100 : (ruleMap.get(`${drId}|${partyId}|${String(it.productId ?? "")}`) ?? (Number(dr.commissionPct) || 0));
          earnedByDr.set(drId, r2((earnedByDr.get(drId) ?? 0) + (isBiz ? lt : (lt * pct) / 100)));
        }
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
        const openingPayable = r0(Number(prev?.closingPayable ?? 0));
        const openingAdvance = r0(Number(prev?.closingAdvanceBalance ?? 0));
        const fyEarned = r0(earnedByDr.get(drId) ?? 0);
        const fySettled = r0((settledByDr.get(drId) ?? 0) + (advGivenByDr.get(drId) ?? 0));
        const advAvail = r0(openingAdvance + (advGivenByDr.get(drId) ?? 0));
        const rawAfterSettle = r0(openingPayable - openingAdvance + fyEarned - fySettled);
        const grossDue = r0(Math.max(0, openingPayable + fyEarned - (settledByDr.get(drId) ?? 0)));
        const advCut = r0(Math.min(grossDue, advAvail));
        const closingPayable = r0(Math.max(0, rawAfterSettle));
        const closingAdvance = r0(Math.max(0, -rawAfterSettle));
        const netPending = rawAfterSettle;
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
          netPending,
        };
      })
      .sort((a, b) => b.netPending - a.netPending || a.drName.localeCompare(b.drName));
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

    // Quantity overrides for reward calculation only (never modifies bills/orders)
    const ovByProdKey = new Map<string, Doc[]>();
    for (const ov of overridesQ.data ?? []) {
      const k = `${String(ov.drId ?? "")}|${String(ov.partyId ?? "")}|${String(ov.productId ?? "")}`;
      const arr = ovByProdKey.get(k) ?? [];
      arr.push(ov);
      ovByProdKey.set(k, arr);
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
          const dr = drMap.get(drId)!;
          const acc = ensurePair(drId, partyId, String(o.partyName ?? ""), String(o.mrName ?? ""));

          const isBiz = String(dr.rewardMode ?? "pct") === "biz";
          const rulePct = ruleMap.get(`${drId}|${partyId}|${pid}`);
          const hasRule = !isBiz && rulePct !== undefined;
          const pct = isBiz ? 100 : (hasRule ? rulePct : (Number(dr.commissionPct) || 0));
          const lineReward = isBiz ? taxable : (taxable * pct) / 100;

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
      const dr = drMap.get(acc.drId);
      if (!dr) continue;
      const party = partyMap.get(acc.partyId);
      if (mrFilter && party && String(party.mrId ?? "") !== mrFilter && acc.billAcc.size === 0) continue;

      const hasActivity = acc.billAcc.size > 0 || Math.abs(acc.taxableSales) > 0.001;
      if (!showZero && !hasActivity) continue;

      const products: ProductLineBreakdown[] = [...acc.prodAcc.values()]
        .map((pa) => {
          const ovList = ovByProdKey.get(`${acc.drId}|${acc.partyId}|${pa.productId}`) ?? [];
          const exactOv = ovList.find((o) => String(o.from ?? "") === from && String(o.to ?? "") === to);
          let effectiveQty = pa.qty;
          let overrideNote = "";
          if (exactOv) {
            effectiveQty = Number(exactOv.adjustedQty);
            overrideNote = String(exactOv.note ?? "");
          } else {
            const contained = ovList.filter((o) => String(o.from ?? "") >= from && String(o.to ?? "") <= to && (Number(o.deltaQty) || 0) !== 0);
            if (contained.length > 0) {
              const sumDelta = contained.reduce((s, o) => s + (Number(o.deltaQty) || 0), 0);
              effectiveQty = pa.qty + sumDelta;
              overrideNote = String(contained[contained.length - 1].note ?? "");
            }
          }
          const qtyDelta = r2(effectiveQty - pa.qty);
          const factor = qtyDelta !== 0 && pa.qty !== 0 ? effectiveQty / pa.qty : 1;
          const adjTaxable = r2(pa.taxable * factor);
          const adjGross = r2(pa.grossAmt * factor);
          const adjReward = r0(pa.reward * factor);
          return {
            productId: pa.productId,
            productName: pa.productName,
            qty: effectiveQty,
            billedQty: pa.qty,
            qtyDelta,
            free: pa.free,
            taxable: adjTaxable,
            grossAmt: adjGross,
            pct: Math.abs(pa.taxable) > 0.01 ? r2((pa.reward / pa.taxable) * 100) : ([...pa.pcts][0] ?? 0),
            pctMixed: pa.pcts.size > 1,
            hasRule: pa.hasRule,
            reward: adjReward,
            overrideNote,
          };
        })
        .sort((a, b) => Math.abs(b.reward) - Math.abs(a.reward));

      const adjPairTaxable = r2(products.reduce((s, p) => s + p.taxable, 0));
      const adjPairGross = r2(products.reduce((s, p) => s + p.grossAmt, 0));
      const adjPairReward = r0(products.reduce((s, p) => s + p.reward, 0));
      const effectivePct = Math.abs(adjPairTaxable) > 0.01 ? r2((adjPairReward / adjPairTaxable) * 100) : (Number(dr.commissionPct) || 0);
      const qtyAdjustedLines = products.filter((p) => p.qtyDelta !== 0).length;

      const bills: BillBreakdown[] = [...acc.billAcc.values()]
        .map((b) => ({ ...b, taxable: r2(b.taxable), grossAmt: r2(b.grossAmt), reward: r0(b.reward) }))
        .sort((a, b) => (toDate(b.date)?.getTime() ?? 0) - (toDate(a.date)?.getTime() ?? 0));

      pairRows.push({
        key: `${acc.drId}|${acc.partyId}`,
        drId: acc.drId,
        drName: String(dr.name ?? ""),
        drArea: String(dr.areaName ?? ""),
        drDefaultPct: Number(dr.commissionPct) || 0,
        drRewardMode: String(dr.rewardMode ?? "pct") === "biz" ? "biz" : "pct",
        partyId: acc.partyId,
        partyName: String(party?.name || acc.partyNameFallback || acc.partyId),
        partyArea: String(party?.areaName ?? ""),
        mrName: String(party?.mrName || acc.mrNameFallback || ""),
        billCount: acc.orderIds.size,
        returnCount: acc.returnOrderIds.size,
        taxableSales: adjPairTaxable,
        grossSales: adjPairGross,
        effectivePct,
        reward: adjPairReward,
        ruleLines: acc.ruleLines,
        qtyAdjustedLines,
        products,
        bills,
      });
    }

    pairRows.sort((a, b) => b.reward - a.reward || a.drName.localeCompare(b.drName) || a.partyName.localeCompare(b.partyName));

    // Consolidate across multiple parties per doctor
    const yearEndMap = new Map(yearEndRows.map((r) => [r.drId, r]));
    const drAgg = new Map<string, DrSummaryRow>();
    for (const row of pairRows) {
      const ye = yearEndMap.get(row.drId);
      const cur = drAgg.get(row.drId) ?? {
        id: row.drId,
        drId: row.drId,
        drName: row.drName,
        drArea: row.drArea,
        drDefaultPct: row.drDefaultPct,
        drRewardMode: row.drRewardMode,
        partyNames: [],
        partyPairs: [],
        partyCount: 0,
        billCount: 0,
        taxableSales: 0,
        grossSales: 0,
        effectivePct: row.drDefaultPct,
        reward: 0,
        openingNet: r2((ye?.openingPayable ?? 0) - (ye?.openingAdvance ?? 0)),
        fySettled: ye?.fySettled ?? 0,
        advBal: ye?.closingAdvance ?? 0,
        fyPending: ye?.closingPayable ?? 0,
        netPending: ye?.netPending ?? 0,
      };
      cur.partyNames.push(row.partyName);
      cur.partyPairs.push({ key: row.key, name: row.partyName });
      cur.partyCount += 1;
      cur.billCount += row.billCount;
      cur.taxableSales = r2(cur.taxableSales + row.taxableSales);
      cur.grossSales = r2(cur.grossSales + row.grossSales);
      cur.reward = r0(cur.reward + row.reward);
      cur.effectivePct = Math.abs(cur.taxableSales) > 0.01 ? r2((cur.reward / cur.taxableSales) * 100) : cur.drDefaultPct;
      drAgg.set(row.drId, cur);
    }

    // Ensure doctors with Last Year Carry Forward or FY Paid/Pending appear even with ₹0 sales in this date filter.
    for (const ye of yearEndRows) {
      if (drAgg.has(ye.drId)) continue;
      const openingNet = r0(ye.openingPayable - ye.openingAdvance);
      if (Math.abs(openingNet) <= 0.01 && Math.abs(ye.netPending) <= 0.01 && ye.fySettled <= 0.01) continue;
      const dr = drMap.get(ye.drId);
      if (!dr) continue;
      const pids = [...(drToParties.get(ye.drId) ?? [])];
      if (mrFilter && pids.length > 0 && !pids.some((pid) => String(partyMap.get(pid)?.mrId ?? "") === mrFilter)) continue;
      const partyPairs = pids.map((pid) => ({ key: `${ye.drId}|${pid}`, name: String(partyMap.get(pid)?.name || pid) }));
      drAgg.set(ye.drId, {
        id: ye.drId,
        drId: ye.drId,
        drName: ye.drName,
        drArea: ye.drArea,
        drDefaultPct: Number(dr.commissionPct) || 0,
        drRewardMode: String(dr.rewardMode ?? "pct") === "biz" ? "biz" : "pct",
        partyNames: partyPairs.map((p) => p.name),
        partyPairs,
        partyCount: partyPairs.length,
        billCount: 0,
        taxableSales: 0,
        grossSales: 0,
        effectivePct: Number(dr.commissionPct) || 0,
        reward: 0,
        openingNet,
        fySettled: ye.fySettled,
        advBal: ye.closingAdvance,
        fyPending: ye.closingPayable,
        netPending: ye.netPending,
      });
    }

    const doctorRows = [...drAgg.values()].sort((a, b) => b.reward - a.reward || Math.abs(b.netPending) - Math.abs(a.netPending) || a.drName.localeCompare(b.drName));

    const totalReward = r0(pairRows.reduce((s, r) => s + r.reward, 0));
    const totalSales = r2(pairRows.reduce((s, r) => s + r.taxableSales, 0));
    const activeDrCount = new Set(pairRows.filter((r) => r.billCount > 0 || r.returnCount > 0).map((r) => r.drId)).size;

    return { pairRows, doctorRows, totalReward, totalSales, activeDrCount };
  }, [ordersQ.data, doctorsQ.data, partiesQ.data, rulesQ.data, overridesQ.data, productsQ.data, activeDoctors, mrFilter, billedOnly, showZero, from, to, yearEndRows]);

  const selectedPair = useMemo(
    () => (selectedPairKey && computed ? computed.pairRows.find((r) => r.key === selectedPairKey) ?? null : null),
    [selectedPairKey, computed],
  );

  const pairQtyHistory = useMemo(() => {
    if (!selectedPair) return [];
    return (qtyHistoryQ.data ?? [])
      .filter((h) => String(h.drId ?? "") === selectedPair.drId && String(h.partyId ?? "") === selectedPair.partyId)
      .sort((a, b) => (toDate(b.changedAt)?.getTime() ?? 0) - (toDate(a.changedAt)?.getTime() ?? 0));
  }, [qtyHistoryQ.data, selectedPair]);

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

  const saveProductQty = async (pair: DrPartyRow, prod: ProductLineBreakdown, targetQty?: number, noteOverride?: string) => {
    const newQty = targetQty !== undefined ? targetQty : Math.round((Number(qtyInput) || 0) * 100) / 100;
    if (!Number.isFinite(newQty)) {
      setToast("Enter a valid quantity");
      return;
    }
    if (newQty === prod.qty) {
      setEditingQtyProdId(null);
      return;
    }
    setBusy(true);
    try {
      const ovId = `${pair.drId}__${pair.partyId}__${prod.productId}__${from}_${to}`;
      const deltaFromBill = r2(newQty - prod.billedQty);
      const editDelta = r2(newQty - prod.qty);
      const note = (noteOverride ?? qtyNoteInput).trim();
      await setDoc(doc(db, "doctorRewardOverrides", ovId), {
        drId: pair.drId,
        drName: pair.drName,
        partyId: pair.partyId,
        partyName: pair.partyName,
        productId: prod.productId,
        productName: prod.productName,
        from,
        to,
        billedQty: prod.billedQty,
        adjustedQty: newQty,
        deltaQty: deltaFromBill,
        note,
        updatedBy: profile?.uid ?? "",
        updatedByName: profile?.name ?? "Admin",
        updatedAt: serverTimestamp(),
      }, { merge: true });
      await addDoc(collection(db, "doctorRewardQtyHistory"), {
        drId: pair.drId,
        drName: pair.drName,
        partyId: pair.partyId,
        partyName: pair.partyName,
        productId: prod.productId,
        productName: prod.productName,
        from,
        to,
        billedQty: prod.billedQty,
        previousQty: prod.qty,
        newQty,
        deltaQty: editDelta,
        netDeltaFromBill: deltaFromBill,
        note,
        changedBy: profile?.uid ?? "",
        changedByName: profile?.name ?? "Admin",
        changedAt: serverTimestamp(),
      });
      notifyChanged("doctorRewardOverrides", "doctorRewardQtyHistory");
      setEditingQtyProdId(null);
      setQtyNoteInput("");
      setToast(`Updated ${prod.productName} qty (${prod.qty} → ${newQty}) · Bill untouched`);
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

  const saveDoctorRewardMode = async (drId: string, mode: "pct" | "biz") => {
    setBusy(true);
    try {
      await updateDoc(doc(db, "doctors", drId), { rewardMode: mode, updatedAt: serverTimestamp() });
      notifyChanged("doctors");
      setToast(mode === "biz" ? "Switched to Biz Count (Direct Pre-GST Amt, no %)" : "Switched to Commission %");
    } catch (e: unknown) {
      setToast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const openPairKey = (key: string) => {
    setSelectedPairKey(key);
    setEditingRuleProdId(null);
    setEditingQtyProdId(null);
    setEditingDefaultPct(false);
  };

  const cashBankAccounts = useMemo(
    () => (cashBankQ.data ?? []).filter((a) => a.active !== false),
    [cashBankQ.data],
  );
  const pickDefaultBookId = (mode: "Cash" | "UPI" | "NEFT" | "Cheque") => {
    const book = mode === "Cash" ? "cash" : "bank";
    const matching = cashBankAccounts.filter((a) => a.book === book);
    return String((matching.find((a) => a.isDefault) ?? matching[0])?.id ?? "");
  };

  const openSettleDrawer = (drId: string, suggestAmt?: number, monthKey = "") => {
    const ye = yearEndRows.find((r) => r.drId === drId);
    const drRow = computed?.doctorRows.find((r) => r.drId === drId);
    const defAmt = suggestAmt ?? (ye && ye.netPending > 0.01 ? ye.netPending : drRow?.reward || 0);
    setSettleDrId(drId);
    setSettleMonth(monthKey);
    setSettleAmt(defAmt > 0.01 ? String(r2(defAmt)) : "");
    setSettleDate(iso(new Date()));
    setSettleMode("Cash");
    setSettleBookId(pickDefaultBookId("Cash"));
    setSettleRef("");
    setSettleNote("");
  };

  const submitSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleDrId) return;
    const amt = r2(Number(settleAmt) || 0);
    if (amt <= 0) {
      setToast("Enter a valid amount greater than 0");
      return;
    }
    setSettleBusy(true);
    try {
      const dateMs = settleDate ? new Date(`${settleDate}T12:00:00+05:30`).getTime() : undefined;
      await api("recordDoctorSettlement", {
        doctorId: settleDrId,
        type: "settlement",
        amount: amt,
        mode: settleMode,
        ...(settleBookId ? { accountBookId: settleBookId } : {}),
        ...(settleMonth ? { settledMonth: settleMonth } : {}),
        reference: settleRef.trim(),
        note: settleNote.trim(),
        ...(dateMs ? { date: dateMs } : {}),
      });
      notifyChanged("doctorSettlements", "bookEntries");
      setSettleAmt("");
      setSettleMonth("");
      setSettleRef("");
      setSettleNote("");
      setToast(`Payment ${inr(amt)}${settleMonth ? ` (${fmtMonthLabel(settleMonth)})` : ""} recorded & synced to Cash/Bank Book ✓`);
    } catch (err: unknown) {
      setToast(err instanceof Error ? err.message : String(err));
    } finally {
      setSettleBusy(false);
    }
  };

  const removeSettlement = async (entryId: string, amt: number, isAdv: boolean) => {
    if (!confirm(`Delete this ${isAdv ? "advance" : "settlement"} of ${inr(amt)}? This will also remove the entry from Cash/Bank Book.`)) return;
    setSettleBusy(true);
    try {
      await api("deleteDoctorSettlement", { id: entryId });
      notifyChanged("doctorSettlements", "bookEntries");
      setToast("Settlement entry & Cash/Bank Book entry deleted ✓");
    } catch (err: unknown) {
      setToast(err instanceof Error ? err.message : String(err));
    } finally {
      setSettleBusy(false);
    }
  };

  const getDoctorMonthData = (drId: string) => {
    const dr = (doctorsQ.data ?? []).find((d) => d.id === drId);
    const ye = yearEndRows.find((r) => r.drId === drId);
    const history = (settlementsQ.data ?? [])
      .filter((s) => String(s.doctorId ?? "") === drId)
      .filter((s) => {
        const dk = String(s.dateKey || "");
        return s.fyCode ? s.fyCode === selectedFy.code : (!dk || (dk >= selectedFy.startKey && dk <= selectedFy.endKey));
      })
      .sort((a, b) => (toDate(b.date)?.getTime() ?? 0) - (toDate(a.date)?.getTime() ?? 0));

    const drPartyIds = new Set<string>();
    if (dr?.relatedPartyId) drPartyIds.add(String(dr.relatedPartyId));
    if (Array.isArray(dr?.relatedPartyIds)) dr.relatedPartyIds.forEach((pid: string) => drPartyIds.add(String(pid)));
    (partiesQ.data ?? []).forEach((p) => { if (String(p.relatedDoctorId ?? "") === drId) drPartyIds.add(p.id); });

    const drRules = new Map<string, number>();
    (rulesQ.data ?? []).forEach((r) => {
      if (String(r.drCode || r.doctorId) === drId) {
        drRules.set(`${String(r.partyId ?? "")}|${String(r.productId ?? "")}`, Number(r.pct ?? r.commissionPct) || 0);
      }
    });
    const defaultPct = Number(dr?.commissionPct) || 0;

    const prodMap = new Map((productsQ.data ?? []).map((p) => [p.id, p]));
    const partyMap = new Map((partiesQ.data ?? []).map((p) => [p.id, p]));
    const mMap = new Map<string, { monthKey: string; bills: number; sales: number; earned: number }>();
    const billList: Array<{ orderId: string; billNo: string; dateMs: number; date: Parameters<typeof fmtDate>[0]; partyName: string; status: string; isReturn: boolean; taxable: number; reward: number }> = [];
    for (const o of fyOrdersQ.data ?? []) {
      if (o.status === "cancelled" || (!SOLD_STATUSES.has(String(o.status)) && !o.isReturn)) continue;
      const pid = String(o.partyId ?? "");
      const dt = toDate(o.billedAt ?? o.createdAt);
      const mk = String(o.monthKey || (dt ? iso(dt).slice(0, 7) : "")).slice(0, 7);
      if (!mk) continue;
      const sign = o.isReturn ? -1 : 1;
      let ordSales = 0, ordEarned = 0, matchedAny = drPartyIds.has(pid);
      for (const it of (o.items ?? []) as Array<Record<string, unknown>>) {
        const lineDrCode = String(it.drCode ?? "").trim();
        const itemForThisDr = lineDrCode ? lineDrCode === drId : drPartyIds.has(pid);
        if (!itemForThisDr) continue;
        matchedAny = true;
        const prodId = String(it.productId ?? "");
        const gstPct = Number(it.gstPct ?? prodMap.get(prodId)?.gstPct) || 0;
        let lt = 0;
        if (it.taxable != null) lt = Number(it.taxable) || 0;
        else if (it.gross != null) lt = (Number(it.gross) || 0) - (Number(it.discount) || 0);
        else if (it.gst != null) lt = (Number(it.amount) || 0) - (Number(it.gst) || 0);
        else {
          const amt = Number(it.amount) || 0;
          lt = gstPct > 0 ? r2(amt / (1 + gstPct / 100)) : amt;
        }
        if (o.isReturn && lt > 0) lt = -lt;
        if (sign < 0 && lt > 0) lt = -lt;
        const isBiz = String(dr?.rewardMode ?? "pct") === "biz";
        const pct = isBiz ? 100 : (drRules.get(`${pid}|${prodId}`) ?? defaultPct);
        ordSales += lt;
        ordEarned += isBiz ? lt : (lt * pct) / 100;
      }
      if (!matchedAny) continue;
      const cur = mMap.get(mk) ?? { monthKey: mk, bills: 0, sales: 0, earned: 0 };
      const billRewardRounded = r0(ordEarned);
      if (!o.isReturn) cur.bills += 1;
      cur.sales = r2(cur.sales + ordSales);
      cur.earned = r0(cur.earned + billRewardRounded);
      mMap.set(mk, cur);
      billList.push({
        orderId: o.id,
        billNo: String(o.billNo || `#${o.orderNo ?? o.id.slice(0, 6)}`),
        dateMs: dt?.getTime() ?? 0,
        date: o.billedAt ?? o.createdAt,
        partyName: String(partyMap.get(pid)?.name || o.partyName || pid),
        status: o.isReturn ? "return" : String(o.status || "billed"),
        isReturn: Boolean(o.isReturn),
        taxable: r2(ordSales),
        reward: billRewardRounded,
      });
    }

    const explicitByMonth = new Map<string, number>();
    let generalPool = r0(ye?.openingAdvance ?? 0);
    for (const s of history) {
      const amt = r0(Number(s.amount) || 0);
      const sm = String(s.settledMonth ?? "");
      if (sm && /^\d{4}-\d{2}$/.test(sm)) {
        explicitByMonth.set(sm, r0((explicitByMonth.get(sm) ?? 0) + amt));
        if (!mMap.has(sm)) mMap.set(sm, { monthKey: sm, bills: 0, sales: 0, earned: 0 });
      } else {
        generalPool = r0(generalPool + amt);
      }
    }

    let opDueRem = r0(ye?.openingPayable ?? 0);
    let opCut = 0;
    if (opDueRem > 0.01 && generalPool > 0.01) {
      opCut = r0(Math.min(opDueRem, generalPool));
      opDueRem = r0(opDueRem - opCut);
      generalPool = r0(generalPool - opCut);
    }
    const openingPayable = r0(ye?.openingPayable ?? 0);
    const openingAdvance = r0(ye?.openingAdvance ?? 0);
    const openingRow = openingPayable > 0.01 || openingAdvance > 0.01
      ? {
          label: `Last Year C/F${selectedFy.prevFyCode ? ` (${selectedFy.prevFyCode})` : ""}`,
          earned: openingPayable,
          paid: r0(openingAdvance + opCut),
          pending: openingAdvance > 0.01 && openingPayable <= 0.01 ? r0(-openingAdvance) : opDueRem,
        }
      : null;

    const monthRowsChron = [...mMap.values()]
      .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
      .map((m) => {
        const direct = explicitByMonth.get(m.monthKey) ?? 0;
        let bal = r0(m.earned - direct);
        let fifoPaid = 0;
        if (bal > 0.01 && generalPool > 0.01) {
          fifoPaid = r0(Math.min(bal, generalPool));
          generalPool = r0(generalPool - fifoPaid);
          bal = r0(bal - fifoPaid);
        }
        return {
          monthKey: m.monthKey,
          label: fmtMonthLabel(m.monthKey),
          bills: m.bills,
          sales: m.sales,
          earned: r0(m.earned),
          paid: r0(direct + fifoPaid),
          pending: bal,
        };
      });
    return {
      dr,
      ye,
      history,
      openingRow,
      monthRows: [...monthRowsChron].reverse(),
      bills: [...billList].sort((a, b) => b.dateMs - a.dateMs),
    };
  };

  const renderMonthWiseTable = (
    drId: string,
    monthRows: Array<{ monthKey: string; label: string; bills: number; sales: number; earned: number; paid: number; pending: number }>,
    onPickMonth: (mk: string, amt: number) => void,
    activeMonth?: string,
    openingRow?: { label: string; earned: number; paid: number; pending: number } | null,
  ) => (
    monthRows.length > 0 || openingRow ? (
      <div className="overflow-x-auto rounded-xl border border-line bg-white">
        <table className="w-full text-xs">
          <thead className="bg-slate-50">
            <tr>
              <th className="px-3 py-2 text-left">Month</th>
              <th className="px-3 py-2 text-right">Sales</th>
              <th className="px-3 py-2 text-right">Earned</th>
              <th className="px-3 py-2 text-right">Paid</th>
              <th className="px-3 py-2 text-right">Balance</th>
              {!isClosedView && <th className="px-3 py-2 text-right" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {openingRow && (
              <tr className="bg-amber-50/50">
                <td className="px-3 py-2 font-bold text-amber-900 whitespace-nowrap">{openingRow.label}</td>
                <td className="px-3 py-2 text-right text-muted tabular-nums">—</td>
                <td className="px-3 py-2 text-right font-bold text-ink tabular-nums">{openingRow.earned > 0.01 ? inrShort(openingRow.earned) : "—"}</td>
                <td className="px-3 py-2 text-right font-semibold text-emerald-700 tabular-nums">{openingRow.paid > 0.01 ? inrShort(openingRow.paid) : "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {openingRow.pending > 0.01 ? (
                    <b className="text-amber-700">{inrShort(openingRow.pending)}</b>
                  ) : openingRow.pending < -0.01 ? (
                    <b className="text-violet-700">{inrShort(openingRow.pending)}</b>
                  ) : (
                    <Badge color="green">Settled</Badge>
                  )}
                </td>
                {!isClosedView && (
                  <td className="px-3 py-2 text-right">
                    {openingRow.pending > 0.01 && (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); onPickMonth("", openingRow.pending); }}
                        className="rounded-lg border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800 hover:bg-amber-100"
                      >
                        Settle
                      </button>
                    )}
                  </td>
                )}
              </tr>
            )}
            {monthRows.map((m) => (
              <tr key={`${drId}-${m.monthKey}`} className={activeMonth === m.monthKey ? "bg-emerald-50/70" : undefined}>
                <td className="px-3 py-2 font-bold text-ink whitespace-nowrap">
                  {m.label}
                  <span className="ml-1.5 text-[10.5px] font-normal text-muted">({m.bills}b)</span>
                </td>
                <td className="px-3 py-2 text-right text-muted tabular-nums">{inr(m.sales)}</td>
                <td className="px-3 py-2 text-right font-bold text-ink tabular-nums">{inrShort(m.earned)}</td>
                <td className="px-3 py-2 text-right font-semibold text-emerald-700 tabular-nums">{m.paid > 0.01 ? inrShort(m.paid) : "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {m.pending > 0.01 ? (
                    <b className="text-rose-600">{inrShort(m.pending)}</b>
                  ) : m.pending < -0.01 ? (
                    <b className="text-violet-700">{inrShort(m.pending)}</b>
                  ) : (
                    <Badge color="green">Settled</Badge>
                  )}
                </td>
                {!isClosedView && (
                  <td className="px-3 py-2 text-right">
                    {m.pending > 0.01 && (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); onPickMonth(m.monthKey, m.pending); }}
                        className="rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100"
                      >
                        Settle
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ) : (
      <div className="rounded-xl border border-dashed border-line bg-white p-3 text-center text-xs text-muted">
        No month-wise orders found in {selectedFy.label}.
      </div>
    )
  );

  const settleLedger = useMemo(() => {
    if (!settleDrId) return null;
    const periodRow = computed?.doctorRows.find((r) => r.drId === settleDrId);
    const { dr, ye, history, openingRow, monthRows, bills } = getDoctorMonthData(settleDrId);

    return {
      drId: settleDrId,
      drName: String(dr?.name || ye?.drName || periodRow?.drName || settleDrId),
      drArea: String(dr?.areaName || ye?.drArea || periodRow?.drArea || ""),
      periodReward: periodRow?.reward ?? 0,
      openingPayable: ye?.openingPayable ?? 0,
      openingAdvance: ye?.openingAdvance ?? 0,
      fyEarned: ye?.fyEarned ?? 0,
      advCut: ye?.advCut ?? 0,
      fySettled: ye?.fySettled ?? 0,
      closingPayable: ye?.closingPayable ?? 0,
      closingAdvance: ye?.closingAdvance ?? 0,
      netPending: ye?.netPending ?? 0,
      openingRow,
      monthRows,
      bills,
      history,
    };
  }, [settleDrId, doctorsQ.data, partiesQ.data, productsQ.data, rulesQ.data, fyOrdersQ.data, yearEndRows, computed, settlementsQ.data, selectedFy]);

  const drCols: Column<DrSummaryRow>[] = [
    {
      key: "drName",
      label: "Doctor",
      value: (r) => `${r.drName} ${r.drArea}`,
      render: (r) => {
        const open = expandedDrIds.has(r.drId);
        return (
          <div className="flex items-center gap-2">
            {open ? <ChevronDown className="size-4 shrink-0 text-emerald-700" /> : <ChevronRight className="size-4 shrink-0 text-slate-400" />}
            <div>
              <div className="font-bold text-ink">{r.drName}</div>
              <div className="text-xs text-muted">{r.drArea || "—"}</div>
            </div>
          </div>
        );
      },
    },
    {
      key: "partyNames",
      label: "Associated Parties",
      value: (r) => r.partyNames.join(", "),
      render: (r) => (
        <div className="flex max-w-md flex-wrap gap-1">
          {r.partyPairs.slice(0, 4).map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={(e) => { e.stopPropagation(); openPairKey(p.key); }}
              title="Open product rules & qty breakdown"
              className="rounded-md bg-sky-50 px-2 py-0.5 text-[11px] font-bold text-sky-700 ring-1 ring-sky-200 transition hover:bg-sky-100"
            >
              {p.name}
            </button>
          ))}
          {r.partyPairs.length > 4 && <Badge>+{r.partyPairs.length - 4}</Badge>}
        </div>
      ),
    },
    { key: "billCount", label: "Bills", align: "center", value: (r) => r.billCount },
    { key: "taxableSales", label: "Total Sales (Without Tax)", align: "right", value: (r) => r.taxableSales, render: (r) => <span className="font-semibold tabular-nums">{inr(r.taxableSales)}</span> },
    { key: "effectivePct", label: "Avg % / Mode", align: "right", value: (r) => (r.drRewardMode === "biz" ? 100 : r.effectivePct), render: (r) => (r.drRewardMode === "biz" ? <Badge color="blue">Biz (Excl. GST)</Badge> : <Badge color="violet">{r.effectivePct}%</Badge>) },
    { key: "reward", label: "Period Reward", align: "right", value: (r) => r.reward, render: (r) => <b className="text-base text-emerald-600 tabular-nums">{inrShort(r.reward)}</b> },
    {
      key: "openingNet",
      label: "Last Year C/F",
      align: "right",
      value: (r) => r.openingNet,
      render: (r) =>
        r.openingNet > 0.01 ? (
          <b className="text-amber-700 tabular-nums">{inrShort(r.openingNet)}</b>
        ) : r.openingNet < -0.01 ? (
          <b className="text-violet-700 tabular-nums">{inrShort(r.openingNet)}</b>
        ) : (
          <span className="text-muted">—</span>
        ),
    },
    { key: "fySettled", label: "FY Paid", align: "right", value: (r) => r.fySettled, render: (r) => <span className="font-semibold text-emerald-700 tabular-nums">{r.fySettled > 0.01 ? inrShort(r.fySettled) : "—"}</span> },
    {
      key: "netPending",
      label: "FY Pending",
      align: "right",
      value: (r) => r.netPending,
      render: (r) =>
        r.netPending > 0.01 ? (
          <b className="text-rose-600 tabular-nums">{inrShort(r.netPending)}</b>
        ) : r.netPending < -0.01 ? (
          <b className="text-violet-700 tabular-nums">{inrShort(r.netPending)}</b>
        ) : (
          <Badge color="green">Settled</Badge>
        ),
    },
    {
      key: "actions",
      label: "",
      align: "right",
      value: () => "",
      render: (r) => (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); openSettleDrawer(r.drId); }}
          className="inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
        >
          <Wallet className="size-3.5" /> {isClosedView ? "History" : "Settle"}
        </button>
      ),
    },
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
          {r.openingPayable > 0.01 && <Badge color="amber">Due {inrShort(r.openingPayable)}</Badge>}
          {r.openingAdvance > 0.01 && <Badge color="violet">Adv {inrShort(r.openingAdvance)}</Badge>}
          {r.openingPayable <= 0.01 && r.openingAdvance <= 0.01 && <span className="text-muted">—</span>}
        </div>
      ),
    },
    { key: "fyEarned", label: `${selectedFy.label} Earned`, align: "right", value: (r) => r.fyEarned, render: (r) => <span className="font-semibold tabular-nums">{inrShort(r.fyEarned)}</span> },
    { key: "advCut", label: "Adv Cut", align: "right", value: (r) => r.advCut, render: (r) => <span className="font-semibold text-violet-700 tabular-nums">{r.advCut > 0 ? inrShort(r.advCut) : "—"}</span> },
    { key: "fySettled", label: `Settled (${selectedFy.label})`, align: "right", value: (r) => r.fySettled, render: (r) => <span className="font-semibold text-emerald-700 tabular-nums">{r.fySettled > 0 ? inrShort(r.fySettled) : "—"}</span> },
    {
      key: "netPending",
      label: "Closing Balance",
      align: "right",
      value: (r) => r.netPending,
      render: (r) => (
        <div className="flex flex-col items-end gap-0.5">
          {r.netPending > 0.01 && <b className="text-rose-600 tabular-nums">Payable {inr(r.netPending)}</b>}
          {r.netPending < -0.01 && <b className="text-violet-700 tabular-nums">{inr(r.netPending)}</b>}
          {Math.abs(r.netPending) <= 0.01 && <Badge color="green">Settled</Badge>}
        </div>
      ),
    },
    {
      key: "actions",
      label: "",
      align: "right",
      value: () => "",
      render: (r) => (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); openSettleDrawer(r.drId); }}
          className="inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
        >
          <Wallet className="size-3.5" /> {isClosedView ? "History" : "Settle"}
        </button>
      ),
    },
  ];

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
              onClick={() => { setFrom(selectedFy.startKey); setTo(selectedFy.endKey); }}
            >
              Full FY ({selectedFy.label})
            </button>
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
        <StatCard label="Period Dr Reward" value={computed?.totalReward ?? 0} money tone="emerald" />
        <StatCard label={`Paid (${selectedFy.label})`} value={r2(yearEndRows.reduce((s, r) => s + r.fySettled, 0))} money tone="sky" delay={0.05} />
        <StatCard label="Active Doctors" value={computed?.activeDrCount ?? 0} tone="violet" delay={0.1} />
        <StatCard label={`Net Pending (${selectedFy.label})`} value={r2(yearEndRows.reduce((s, r) => s + r.netPending, 0))} money tone="rose" delay={0.15} onClick={() => setView("doctor")} />
      </div>

      {error && <ErrorBox error={error} />}

      {view === "doctor" ? (
        <DataTable
          rows={computed ? computed.doctorRows : null}
          columns={drCols}
          onRowClick={(r) => {
            setExpandedDrIds((cur) => {
              const next = new Set(cur);
              if (next.has(r.drId)) next.delete(r.drId);
              else next.add(r.drId);
              return next;
            });
          }}
          renderExpanded={(r) => {
            if (!expandedDrIds.has(r.drId)) return null;
            const { openingRow, monthRows } = getDoctorMonthData(r.drId);
            return (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-extrabold tracking-wide text-muted uppercase">
                    Month-Wise Reward · {r.drName} ({monthRows.length} {monthRows.length === 1 ? "month" : "months"})
                  </div>
                  <div className="flex items-center gap-2">
                    {r.partyPairs.length > 0 && (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); openPairKey(r.partyPairs[0].key); }}
                        className="rounded-lg border border-sky-200 bg-white px-2.5 py-1 text-[11px] font-bold text-sky-700 hover:bg-sky-50"
                      >
                        Product Rules &amp; Qty
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); openSettleDrawer(r.drId); }}
                      className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100"
                    >
                      {isClosedView ? "View History" : "Open Settlement"}
                    </button>
                  </div>
                </div>
                {renderMonthWiseTable(r.drId, monthRows, (mk, amt) => openSettleDrawer(r.drId, amt, mk), undefined, openingRow)}
              </div>
            );
          }}
          exportName={`doctor_final_reward_${from}_${to}`}
          initialSort={{ key: "reward", dir: "desc" }}
          pageSize={30}
          searchPlaceholder="Search doctor or associated party…"
          toolbar={
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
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
            return <span className="font-semibold text-ink">Total Sales {inr(sSales)} · Final Doctor Reward <b className="text-emerald-700">{inrShort(sRew)}</b></span>;
          }}
        />
      ) : (
        <DataTable
          rows={yearEndRows}
          columns={yeCols}
          exportName={`doctor_yearend_balance_${selectedFy.code}`}
          initialSort={{ key: "netPending", dir: "desc" }}
          pageSize={30}
          searchPlaceholder="Search doctor…"
          toolbar={
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
                <button type="button" onClick={() => setView("doctor")} className="rounded-lg px-3 py-1.5 text-xs font-bold text-muted">Doctor Total</button>
                <button type="button" onClick={() => setView("yearend")} className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-brand-700 shadow">Year-End Balance</button>
              </div>
              <Badge color={isClosedView ? "gray" : "green"}>{selectedFy.label}{isClosedView ? " (Closed 🔒)" : " (Active)"}</Badge>
            </div>
          }
          footer={(rows) => {
            const sPay = rows.reduce((s, r) => s + r.closingPayable, 0);
            const sAdv = rows.reduce((s, r) => s + r.closingAdvance, 0);
            return <span className="font-semibold text-ink">Payable <b className="text-rose-600">{inrShort(sPay)}</b> · Advance B/F <b className="text-violet-700">{inrShort(sAdv)}</b></span>;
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
              <div className="rounded-xl bg-gradient-to-br from-emerald-500 to-teal-500 p-3 text-white"><div className="text-xs text-white/80">Calculated Reward</div><div className="font-extrabold tabular-nums">{inrShort(selectedPair.reward)}</div></div>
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
                ) : selectedPair.drRewardMode === "biz" ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Badge color="blue">Biz (Direct Pre-GST Amt)</Badge>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => saveDoctorRewardMode(selectedPair.drId, "pct")}
                      className="rounded-lg border border-line bg-white px-2 py-0.5 text-[11px] font-bold text-ink hover:bg-slate-100"
                    >
                      Switch to %
                    </button>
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
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => saveDoctorRewardMode(selectedPair.drId, "biz")}
                      className="rounded-lg border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-bold text-sky-700 hover:bg-sky-100"
                      title="Count Pre-GST Invoice Biz directly instead of %"
                    >
                      Use Biz Count
                    </button>
                  </span>
                )}
              </div>
              <button
                type="button"
                className="btn-ghost py-1 text-xs"
                onClick={() => openSettleDrawer(selectedPair.drId, selectedPair.reward)}
              >
                <Wallet className="size-3.5 text-emerald-700" /> Settle / History
              </button>
              <button
                type="button"
                className="btn-ghost py-1 text-xs"
                onClick={() => downloadCsv(
                  `reward_${selectedPair.drName}_${selectedPair.partyName}_${from}_${to}`,
                  selectedPair.products.map((p) => ({
                    doctor: selectedPair.drName,
                    party: selectedPair.partyName,
                    product: p.productName,
                    billedQty: p.billedQty,
                    adjustedQty: p.qty,
                    qtyDelta: p.qtyDelta,
                    free: p.free,
                    taxable: p.taxable,
                    pct: p.pct,
                    source: p.hasRule ? "Product rule" : "Default %",
                    reward: p.reward,
                  })),
                  ["doctor", "party", "product", "billedQty", "adjustedQty", "qtyDelta", "free", "taxable", "pct", "source", "reward"].map((k) => ({ key: k, label: k })),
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
                        const isEditQty = editingQtyProdId === p.productId;
                        return (
                          <tr key={p.productId}>
                            <td className="px-3 py-2 font-semibold">{p.productName}</td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {isEditQty ? (
                                <div className="inline-flex flex-col items-end gap-1">
                                  <span className="inline-flex items-center gap-1">
                                    <input
                                      type="number"
                                      step="any"
                                      value={qtyInput}
                                      onChange={(e) => setQtyInput(e.target.value)}
                                      className="w-20 rounded border border-brand-300 px-1.5 py-0.5 text-right font-bold tabular-nums"
                                      autoFocus
                                    />
                                    <button type="button" disabled={busy} onClick={() => saveProductQty(selectedPair, p)} className="rounded bg-emerald-600 p-1 text-white" title="Save quantity (bill unchanged)"><Check className="size-3" /></button>
                                    <button type="button" onClick={() => { setEditingQtyProdId(null); setQtyNoteInput(""); }} className="rounded bg-slate-200 p-1 text-slate-600" title="Cancel"><X className="size-3" /></button>
                                  </span>
                                  <input
                                    type="text"
                                    placeholder="Reason (optional)…"
                                    value={qtyNoteInput}
                                    onChange={(e) => setQtyNoteInput(e.target.value)}
                                    className="w-36 rounded border border-line px-1.5 py-0.5 text-[11px]"
                                  />
                                </div>
                              ) : (
                                <span className="inline-flex items-center justify-end gap-1">
                                  <button
                                    type="button"
                                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-slate-100"
                                    onClick={() => { setEditingQtyProdId(p.productId); setQtyInput(String(p.qty)); setQtyNoteInput(p.overrideNote ?? ""); }}
                                    title="Edit quantity for Dr Reward (bill stays unchanged)"
                                  >
                                    <span className={clsx("font-bold", p.qtyDelta !== 0 && "text-amber-700")}>
                                      {p.qty}{p.free ? `+${p.free}` : ""}
                                    </span>
                                    <Pencil className="size-3 text-slate-400" />
                                  </button>
                                  {p.qtyDelta !== 0 && (
                                    <>
                                      <Badge color={p.qtyDelta > 0 ? "green" : "amber"}>
                                        Bill {p.billedQty} ({p.qtyDelta > 0 ? `+${p.qtyDelta}` : p.qtyDelta})
                                      </Badge>
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => saveProductQty(selectedPair, p, p.billedQty, "Reset to bill qty")}
                                        className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-ink"
                                        title="Reset to bill quantity"
                                      >
                                        <RotateCcw className="size-3" />
                                      </button>
                                    </>
                                  )}
                                </span>
                              )}
                            </td>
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
                              {inrShort(p.reward)}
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
                          <td className={clsx("px-3 py-2 text-right font-bold tabular-nums", b.reward >= 0 ? "text-emerald-600" : "text-rose-600")}>{inrShort(b.reward)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="text-xs text-muted">No bills for this Dr − Party pair in the selected dates.</div>
              )}
            </div>

            <div>
              <h4 className="mb-2 flex items-center gap-1.5 text-xs font-extrabold tracking-wide text-muted uppercase">
                <History className="size-3.5 text-amber-600" /> Qty Change History ({pairQtyHistory.length})
              </h4>
              {pairQtyHistory.length > 0 ? (
                <div className="overflow-x-auto rounded-xl border border-line">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50">
                      <tr>
                        <th className="px-3 py-2 text-left">When</th>
                        <th className="px-3 py-2 text-left">Product</th>
                        <th className="px-3 py-2 text-right">Change</th>
                        <th className="px-3 py-2 text-right">Diff</th>
                        <th className="px-3 py-2 text-left">Period / Note</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {pairQtyHistory.map((h) => {
                        const d = Number(h.deltaQty) || 0;
                        return (
                          <tr key={h.id}>
                            <td className="px-3 py-2 whitespace-nowrap text-muted">
                              <div>{fmtDateTime(h.changedAt)}</div>
                              <div className="text-[11px]">{String(h.changedByName || "Admin")}</div>
                            </td>
                            <td className="px-3 py-2 font-semibold">{String(h.productName || h.productId)}</td>
                            <td className="px-3 py-2 text-right font-bold tabular-nums">
                              {Number(h.previousQty) || 0} → <span className="text-brand-700">{Number(h.newQty) || 0}</span>
                              <div className="text-[10px] font-normal text-muted">Bill: {Number(h.billedQty) || 0}</div>
                            </td>
                            <td className="px-3 py-2 text-right">
                              <Badge color={d > 0 ? "green" : d < 0 ? "red" : "gray"}>{d > 0 ? `+${d}` : d}</Badge>
                            </td>
                            <td className="px-3 py-2 text-muted">
                              <div className="text-[11px]">{fmtDate(String(h.from || ""))} – {fmtDate(String(h.to || ""))}</div>
                              {h.note ? <div className="text-ink">{String(h.note)}</div> : null}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="text-xs text-muted">No quantity edits recorded for this Dr − Party pair yet.</div>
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

      <Drawer
        open={!!settleLedger}
        onClose={() => setSettleDrId(null)}
        width={680}
        title={settleLedger ? `Dr Reward Settlement · ${settleLedger.drName}` : ""}
        subtitle={settleLedger ? `${[settleLedger.drArea, selectedFy.label].filter(Boolean).join(" · ")} · Separate from sales bills · Synced with Cash/Bank Book & MR App` : undefined}
      >
        {settleLedger && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-xl bg-slate-50 p-2.5">
                <div className="text-[11px] text-muted">Period Reward</div>
                <div className="font-extrabold text-ink tabular-nums">{inrShort(settleLedger.periodReward)}</div>
              </div>
              <div className="rounded-xl bg-slate-50 p-2.5">
                <div className="text-[11px] text-muted">FY Earned{settleLedger.openingPayable > 0.01 ? " + B/F" : ""}</div>
                <div className="font-extrabold text-ink tabular-nums">{inrShort(r0(settleLedger.fyEarned + settleLedger.openingPayable))}</div>
              </div>
              <div className="rounded-xl bg-emerald-50 p-2.5">
                <div className="text-[11px] text-emerald-700">FY Paid{settleLedger.openingAdvance > 0.01 ? " + Adv B/F" : ""}</div>
                <div className="font-extrabold text-emerald-700 tabular-nums">{inrShort(r0(settleLedger.fySettled + settleLedger.openingAdvance))}</div>
              </div>
              <div className={clsx("rounded-xl p-2.5 text-white", settleLedger.netPending > 0.01 ? "bg-gradient-to-br from-rose-500 to-amber-500" : settleLedger.netPending < -0.01 ? "bg-gradient-to-br from-violet-600 to-indigo-600" : "bg-gradient-to-br from-emerald-500 to-teal-500")}>
                <div className="text-[11px] text-white/85">Net Pending</div>
                <div className="font-extrabold tabular-nums">{inrShort(settleLedger.netPending)}</div>
              </div>
            </div>
            {settleLedger.netPending < -0.01 && (
              <div className="rounded-xl border border-violet-200 bg-violet-50 px-3 py-2 text-xs font-semibold text-violet-800">
                Overpaid / Credit balance of <b>{inrShort(Math.abs(settleLedger.netPending))}</b> ({inrShort(settleLedger.netPending)}) — automatically settles against future earned bills.
              </div>
            )}

            {!isClosedView ? (
              <form onSubmit={submitSettlement} className="space-y-3 rounded-2xl border border-line bg-slate-50/70 p-4">
                {(settleLedger.netPending > 0.01 || (settleLedger.periodReward > 0.01 && settleLedger.periodReward !== settleLedger.netPending)) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-muted uppercase">Add Payment</span>
                    <div className="flex flex-wrap gap-1.5">
                      {settleLedger.netPending > 0.01 && (
                        <button type="button" onClick={() => setSettleAmt(String(settleLedger.netPending))} className="rounded-lg border border-emerald-300 bg-white px-2 py-1 font-bold text-emerald-700 hover:bg-emerald-50">
                          Fill Pending {inrShort(settleLedger.netPending)}
                        </button>
                      )}
                      {settleLedger.periodReward > 0.01 && settleLedger.periodReward !== settleLedger.netPending && (
                        <button type="button" onClick={() => setSettleAmt(String(settleLedger.periodReward))} className="rounded-lg border border-sky-300 bg-white px-2 py-1 font-bold text-sky-700 hover:bg-sky-50">
                          Fill Period {inrShort(settleLedger.periodReward)}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-muted uppercase">Amount (₹)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={settleAmt}
                      onChange={(e) => setSettleAmt(e.target.value)}
                      placeholder="0.00"
                      className="input bg-white font-extrabold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-muted uppercase">For Month</label>
                    <select
                      value={settleMonth}
                      onChange={(e) => {
                        const mk = e.target.value;
                        setSettleMonth(mk);
                        const mr = settleLedger.monthRows.find((x) => x.monthKey === mk);
                        if (mr && mr.pending > 0.01) setSettleAmt(String(mr.pending));
                      }}
                      className="input bg-white font-semibold"
                    >
                      <option value="">Auto FIFO (All)</option>
                      {settleLedger.monthRows.map((m) => (
                        <option key={m.monthKey} value={m.monthKey}>
                          {m.label}{m.pending > 0.01 ? ` (${inrShort(m.pending)})` : " (Settled)"}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-muted uppercase">Date</label>
                    <input
                      type="date"
                      required
                      value={settleDate}
                      onChange={(e) => setSettleDate(e.target.value)}
                      className="input bg-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-muted uppercase">Mode</label>
                    <select
                      value={settleMode}
                      onChange={(e) => {
                        const m = e.target.value as "Cash" | "UPI" | "NEFT" | "Cheque";
                        setSettleMode(m);
                        setSettleBookId(pickDefaultBookId(m));
                      }}
                      className="input bg-white font-semibold"
                    >
                      <option value="Cash">Cash</option>
                      <option value="UPI">UPI</option>
                      <option value="NEFT">NEFT / RTGS</option>
                      <option value="Cheque">Cheque</option>
                    </select>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-muted uppercase">Cash / Bank Account (auto-deducted)</label>
                    <select
                      value={settleBookId}
                      onChange={(e) => setSettleBookId(e.target.value)}
                      className="input bg-white font-semibold"
                    >
                      {cashBankAccounts.filter((a) => a.book === (settleMode === "Cash" ? "cash" : "bank")).length === 0 && (
                        <option value="">Default {settleMode === "Cash" ? "Cash" : "Bank"} Book</option>
                      )}
                      {cashBankAccounts
                        .filter((a) => a.book === (settleMode === "Cash" ? "cash" : "bank"))
                        .map((a) => (
                          <option key={a.id} value={a.id}>{String(a.name)}</option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-bold text-muted uppercase">Reference / UTR (optional)</label>
                    <input
                      type="text"
                      value={settleRef}
                      onChange={(e) => setSettleRef(e.target.value)}
                      placeholder="UTR / Cheque / Receipt ref"
                      className="input bg-white"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <input
                    type="text"
                    value={settleNote}
                    onChange={(e) => setSettleNote(e.target.value)}
                    placeholder="Optional note (e.g. Dec month reward settled)"
                    className="input flex-1 bg-white"
                  />
                  <button type="submit" disabled={settleBusy} className="btn-primary shrink-0">
                    {settleBusy ? "Saving…" : "Record Payment"}
                  </button>
                </div>
              </form>
            ) : (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
                Financial year {selectedFy.label} is closed. View-only history.
              </div>
            )}

            <div>
              <h4 className="mb-2 text-xs font-extrabold tracking-wide text-muted uppercase">
                Month-Wise Reward ({settleLedger.monthRows.length})
              </h4>
              {renderMonthWiseTable(
                settleLedger.drId,
                settleLedger.monthRows,
                (mk, amt) => { setSettleMonth(mk); setSettleAmt(String(amt)); },
                settleMonth,
                settleLedger.openingRow,
              )}
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <h4 className="text-xs font-extrabold tracking-wide text-muted uppercase">
                  All FY Bills &amp; Returns ({settleLedger.bills.length})
                </h4>
                {settleLedger.bills.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setSettleBillsReversed((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                  >
                    <RotateCcw className="size-3" />
                    {settleBillsReversed ? "Oldest first (FIFO)" : "Newest first"}
                  </button>
                )}
              </div>
              {settleLedger.bills.length > 0 ? (() => {
                const orderedBills = settleBillsReversed ? [...settleLedger.bills].reverse() : settleLedger.bills;
                return (
                  <div className="max-h-64 overflow-y-auto rounded-xl border border-line bg-white">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 bg-slate-50">
                        <tr>
                          <th className="px-3 py-2 text-left">Bill / Date</th>
                          <th className="px-3 py-2 text-left">Party</th>
                          <th className="px-3 py-2 text-right">Taxable</th>
                          <th className="px-3 py-2 text-right">Reward</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {orderedBills.map((b) => (
                          <tr key={b.orderId} className={b.isReturn ? "bg-rose-50/40" : undefined}>
                            <td className="px-3 py-1.5 whitespace-nowrap">
                              <span className="font-bold text-brand-700">{b.billNo}</span>
                              <div className="text-[10.5px] text-muted">{fmtDate(b.date)}</div>
                            </td>
                            <td className="px-3 py-1.5">
                              <div className="max-w-44 truncate font-semibold text-ink">{b.partyName}</div>
                              {b.isReturn && <Badge color="red">Return</Badge>}
                            </td>
                            <td className="px-3 py-1.5 text-right tabular-nums">{inr(b.taxable)}</td>
                            <td className={clsx("px-3 py-1.5 text-right font-extrabold tabular-nums", b.reward >= 0 ? "text-emerald-700" : "text-rose-600")}>
                              {inrShort(b.reward)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })() : (
                <div className="rounded-xl border border-dashed border-line p-3 text-center text-xs text-muted">
                  No bills recorded for linked parties in {selectedFy.label}.
                </div>
              )}
            </div>

            <div>
              <h4 className="mb-2 flex items-center gap-1.5 text-xs font-extrabold tracking-wide text-muted uppercase">
                <History className="size-3.5 text-brand-700" /> Settlement &amp; Advance History ({settleLedger.history.length})
              </h4>
              {settleLedger.history.length > 0 ? (
                <div className="overflow-x-auto rounded-xl border border-line">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50">
                      <tr>
                        <th className="px-3 py-2 text-left">Date</th>
                        <th className="px-3 py-2 text-left">Type / Mode</th>
                        <th className="px-3 py-2 text-left">Account / Note</th>
                        <th className="px-3 py-2 text-right">Amount</th>
                        {!isClosedView && <th className="px-3 py-2 text-right" />}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {settleLedger.history.map((s) => {
                        const isAdv = s.type === "advance";
                        const amt = Number(s.amount) || 0;
                        return (
                          <tr key={s.id}>
                            <td className="px-3 py-2 whitespace-nowrap text-muted">
                              <div className="font-semibold text-ink">{fmtDate(s.date)}</div>
                              <div className="text-[10.5px]">{String(s.createdByName || "Admin")}</div>
                            </td>
                            <td className="px-3 py-2">
                              <div className="flex flex-wrap items-center gap-1">
                                <Badge color={isAdv ? "violet" : "green"}>{isAdv ? "Advance" : "Settled"}</Badge>
                                {s.settledMonth ? <Badge color="blue">{fmtMonthLabel(String(s.settledMonth))}</Badge> : null}
                                <span className="font-semibold text-ink">{String(s.mode || "Cash")}</span>
                              </div>
                              {s.reference ? <div className="mt-0.5 text-[10.5px] text-muted">Ref: {String(s.reference)}</div> : null}
                            </td>
                            <td className="px-3 py-2 text-muted">
                              {s.accountBookName ? <div className="font-semibold text-ink">{String(s.accountBookName)}</div> : null}
                              {s.note ? <div>{String(s.note)}</div> : (!s.accountBookName ? "—" : null)}
                            </td>
                            <td className={clsx("px-3 py-2 text-right font-extrabold tabular-nums", isAdv ? "text-violet-700" : "text-emerald-700")}>
                              {inrShort(amt)}
                            </td>
                            {!isClosedView && (
                              <td className="px-3 py-2 text-right">
                                <button
                                  type="button"
                                  disabled={settleBusy}
                                  onClick={() => removeSettlement(String(s.id), amt, isAdv)}
                                  className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                  title="Delete settlement entry"
                                >
                                  <Trash2 className="size-3.5" />
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-line p-4 text-center text-xs text-muted">
                  No settlements or advances recorded for {settleLedger.drName} in {selectedFy.label}.
                </div>
              )}
            </div>
          </div>
        )}
      </Drawer>

      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}
