import clsx from "clsx";
import { collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, Timestamp, updateDoc, where } from "firebase/firestore";
import { motion } from "framer-motion";
import {
  ArrowDownCircle, ArrowLeftRight, ArrowUpCircle, Banknote, CheckCircle2, Clock3, Copy, Download, Landmark, MessageCircle, Minus, Pencil, Plus, ReceiptText, Save, Settings2, Tags, Target, Trash2, Wallet, XCircle,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { DataTable, DateRange, type Column } from "../components/DataTable";
import { DateInput } from "../components/DateInput";
import { SearchSelect } from "../components/Forms";
import { Badge, Card, ChartCard, Empty, ErrorBox, Modal, PageHeader, StatCard, Toast } from "../components/ui";
import { api, db } from "../firebase";
import { notifyChanged, useCollection, type Doc } from "../lib/data";
import { buildPaymentWhatsAppText, downloadCsv, fmtDate, fmtDateTime, inr, inrShort, toDate, whatsappUrl } from "../lib/format";
import { useFy } from "../lib/fy";

const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const thisMonth = () => iso(new Date()).slice(0, 7);
const today = () => iso(new Date());
const shiftMonth = (m: string, d: number) => { const [y, mo] = m.split("-").map(Number); const x = new Date(y, mo - 1 + d, 1); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`; };
const monthRange = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return { start: `${m}-01`, end: iso(new Date(y, mo, 0)) };
};
const monthName = (m: string) => new Date(m + "-01T00:00:00").toLocaleDateString("en-IN", { month: "long", year: "numeric" });
const COLORS = ["#10b981", "#0ea5e9", "#8b5cf6", "#f59e0b", "#f43f5e", "#14b8a6", "#6366f1", "#84cc16", "#ec4899", "#64748b"];
const SOURCE_COLOR: Record<string, "blue" | "green" | "violet" | "amber" | "gray"> = { "NeoSoft FACB": "blue", Manual: "green", "Party receipt": "violet", "Office expense": "amber" };
const srcLabel = (s?: string) => (!s ? "Manual" : s === "NeoSoft FACB" ? "Imported" : s);

type Book = "cash" | "bank";
type EntryModalMode = "payment" | "receipt" | "contra";

interface UnifiedEntry extends Doc {
  book: Book;
  type: "receipt" | "payment";
  dateKey: string;
  amount: number;
  _fromExpenseOnly?: boolean;
}
interface LedgerEntry extends UnifiedEntry {
  bookBalance: number;
  totalBalance: number;
}

function MonthPicker({ value, onChange }: { value: string; onChange: (m: string) => void }) {
  return (
    <div className="flex items-center gap-1 rounded-xl border border-line bg-white p-1">
      <button type="button" className="rounded-lg px-2.5 py-1.5 text-muted hover:bg-slate-100" onClick={() => onChange(shiftMonth(value, -1))}>‹</button>
      <input type="month" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} className="bg-transparent px-1 text-sm font-bold outline-none" />
      <button type="button" className="rounded-lg px-2.5 py-1.5 text-muted hover:bg-slate-100" onClick={() => onChange(shiftMonth(value, 1))}>›</button>
    </div>
  );
}

// =========================================================== Unified Expense (Cash & Bank)
export function Expenses() {
  const { selectedFy } = useFy();
  const accounts = useCollection("cashBankAccounts");
  const booksQ = useCollection("bookEntries");
  const expensesQ = useCollection("expenses");
  const cats = useCollection("expenseCategories");

  const [month, setMonth] = useState(thisMonth());
  const [mode, setMode] = useState<"month" | "range">("month");
  const [from, setFrom] = useState(() => monthRange(thisMonth()).start);
  const [to, setTo] = useState(today());

  const [bookFilter, setBookFilter] = useState<"all" | Book>("all");
  const [typeFilter, setTypeFilter] = useState<"all" | "receipt" | "payment" | "vatav">("all");
  const [bankAccId, setBankAccId] = useState("");
  const [catFilter, setCatFilter] = useState<string[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [view, setView] = useState<"entries" | "ledger">("entries");

  const [modal, setModal] = useState<{ mode: EntryModalMode; entry?: UnifiedEntry } | null>(null);
  const [catModal, setCatModal] = useState(false);
  const [editCatId, setEditCatId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const toggleCat = (id: string) => setCatFilter((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  const { start: startKey, end: endKey } = mode === "month" ? monthRange(month) : { start: from, end: to };
  const period = mode === "month" ? monthName(month) : startKey === endKey ? fmtDate(startKey) : `${fmtDate(startKey)} – ${fmtDate(endKey)}`;

  const cashAccs = useMemo(() => (accounts.data ?? []).filter((a) => a.book === "cash" && a.active !== false), [accounts.data]);
  const bankAccs = useMemo(() => (accounts.data ?? []).filter((a) => a.book === "bank" && a.active !== false), [accounts.data]);
  const catList = useMemo(() => (cats.data ?? []).filter((c) => c.active !== false).sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || String(a.name).localeCompare(String(b.name))), [cats.data]);
  const catById = useMemo(() => new Map(catList.map((c) => [c.id, c])), [catList]);

  // Combine bookEntries (canonical Cash & Bank ledger) with any legacy unlinked expense docs.
  const allEntries = useMemo<UnifiedEntry[]>(() => {
    const bookDocs: UnifiedEntry[] = ((booksQ.data ?? []) as UnifiedEntry[]).map((b) => ({
      ...b,
      accountAltName: b.accountAltName || (b.accountKind === "expense" ? String(catById.get(String(b.accountId))?.altName ?? "") : ""),
    }));
    const linkedExpIds = new Set(bookDocs.map((b) => String(b.expenseId || "")).filter(Boolean));
    const extras: UnifiedEntry[] = (expensesQ.data ?? [])
      .filter((e) => !e.bookEntryId && !linkedExpIds.has(e.id))
      .map((e) => {
        const d = toDate(e.date);
        const dk = d ? iso(d) : String(e.monthKey ?? "") + "-01";
        return {
          id: e.id,
          book: /^cash$/i.test(String(e.mode ?? "")) ? "cash" : "bank",
          type: e.type === "in" ? "receipt" : "payment",
          date: e.date,
          dateKey: dk,
          monthKey: dk.slice(0, 7),
          amount: Number(e.amount) || 0,
          accountKind: "expense",
          accountId: e.categoryId,
          accountName: e.categoryName,
          accountAltName: String(catById.get(String(e.categoryId))?.altName ?? ""),
          accountGroup: "Office Expense",
          paidTo: e.paidTo || "",
          narration: String(e.note || ""),
          mode: e.mode || "Cash",
          chequeNo: "",
          voucherNo: "",
          source: "Office expense",
          expenseId: e.id,
          _fromExpenseOnly: true,
        };
      });
    return [...bookDocs, ...extras].sort((a, b) =>
      a.dateKey === b.dateKey
        ? (toDate(a.date)?.getTime() ?? 0) - (toDate(b.date)?.getTime() ?? 0)
        : a.dateKey < b.dateKey ? -1 : 1,
    );
  }, [booksQ.data, expensesQ.data, catById]);

  const calc = useMemo(() => {
    const scoped = allEntries.filter((e) => e.book === "cash" || !bankAccId || e.accountBookId === bankAccId);
    const sign = (e: UnifiedEntry) => (e.type === "receipt" ? 1 : -1) * (Number(e.amount) || 0);

    const accOpenForFy = (a: Doc) => {
      const m = (a.fyOpeningBalances ?? {}) as Record<string, unknown>;
      return selectedFy.prevFyCode && m[selectedFy.code] != null ? Number(m[selectedFy.code]) || 0 : Number(a.openingBalance) || 0;
    };
    const baseCashOpen = cashAccs.reduce((s, a) => s + accOpenForFy(a), 0);
    const baseBankOpen = (bankAccId ? bankAccs.filter((a) => a.id === bankAccId) : bankAccs).reduce((s, a) => s + accOpenForFy(a), 0);
    const fyStartCutoff = selectedFy.prevFyCode ? selectedFy.startKey : "";

    let cashOpening = baseCashOpen;
    let bankOpening = baseBankOpen;
    const inRange: UnifiedEntry[] = [];

    for (const e of scoped) {
      if (fyStartCutoff && e.dateKey < fyStartCutoff) continue;
      if (e.dateKey < startKey) {
        if (e.book === "cash") cashOpening += sign(e);
        else bankOpening += sign(e);
      } else if (e.dateKey <= endKey) {
        inRange.push(e);
      }
    }

    const sumBook = (b: Book, t: "receipt" | "payment") =>
      inRange.filter((e) => e.book === b && e.type === t).reduce((s, e) => s + (Number(e.amount) || 0), 0);

    const cashReceipts = sumBook("cash", "receipt");
    const cashExpenses = sumBook("cash", "payment");
    const bankReceipts = sumBook("bank", "receipt");
    const bankExpenses = sumBook("bank", "payment");

    // Separate daily charts for Cash, Bank & Combined Office Expenses
    const buildChart = (b: Book | "all", onlyOffice = false) => {
      const m = new Map<string, { day: string; label: string; receipts: number; expenses: number }>();
      for (const e of inRange) {
        if (b !== "all" && e.book !== b) continue;
        if (onlyOffice && e.accountKind !== "expense") continue;
        const row = m.get(e.dateKey) ?? { day: e.dateKey, label: fmtDate(e.dateKey), receipts: 0, expenses: 0 };
        if (e.type === "receipt") row.receipts += Number(e.amount) || 0;
        else row.expenses += Number(e.amount) || 0;
        m.set(e.dateKey, row);
      }
      return [...m.values()].sort((a, b2) => a.day.localeCompare(b2.day));
    };

    const officeEntries = inRange.filter((e) => e.accountKind === "expense");
    const officeCashExpenses = officeEntries.filter((e) => e.book === "cash" && e.type === "payment").reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const officeBankExpenses = officeEntries.filter((e) => e.book === "bank" && e.type === "payment").reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const officeTotalReceipts = officeEntries.filter((e) => e.type === "receipt").reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const officeTotalExpenses = officeCashExpenses + officeBankExpenses;
    const totalVatav = Math.round(inRange.reduce((s, e) => s + (Number(e.vatavAmount) || 0), 0) * 100) / 100;
    const vatavEntries = inRange.filter((e) => Number(e.vatavAmount) > 0);

    // Category summary across expense-kind entries (separated by Cash & Bank + combined total)
    const catMap = new Map<string, { id: string; name: string; altName: string; cashIn: number; cashOut: number; bankIn: number; bankOut: number }>();
    for (const e of inRange) {
      if (e.accountKind !== "expense" || !e.accountId) continue;
      const cid = String(e.accountId);
      const catDoc = catById.get(cid);
      const cur = catMap.get(cid) ?? {
        id: cid,
        name: String(catDoc?.name || e.accountName || "Other"),
        altName: String(catDoc?.altName || e.accountAltName || ""),
        cashIn: 0, cashOut: 0, bankIn: 0, bankOut: 0,
      };
      const amt = Number(e.amount) || 0;
      if (e.book === "cash") {
        if (e.type === "receipt") cur.cashIn += amt;
        else cur.cashOut += amt;
      } else {
        if (e.type === "receipt") cur.bankIn += amt;
        else cur.bankOut += amt;
      }
      catMap.set(cur.id, cur);
    }
    const byCat = [...catMap.values()].sort((a, b) => (b.cashOut + b.bankOut + b.cashIn + b.bankIn) - (a.cashOut + a.bankOut + a.cashIn + a.bankIn));

    // Running balances for Day Book view (cash, bank, combined)
    let cBal = cashOpening;
    let bBal = bankOpening;
    const ledger: LedgerEntry[] = inRange.map((e) => {
      if (e.book === "cash") cBal += sign(e);
      else bBal += sign(e);
      return { ...e, bookBalance: e.book === "cash" ? cBal : bBal, totalBalance: cBal + bBal };
    });

    const filtered = ledger.filter((e) =>
      (bookFilter === "all" || e.book === bookFilter) &&
      (typeFilter === "all" || e.type === typeFilter || (typeFilter === "vatav" && Number(e.vatavAmount) > 0)) &&
      (!catFilter.length || (e.accountKind === "expense" && catFilter.includes(String(e.accountId)))),
    );

    return {
      cashOpening,
      bankOpening,
      cashReceipts,
      cashExpenses,
      cashClosing: cashOpening + cashReceipts - cashExpenses,
      bankReceipts,
      bankExpenses,
      bankClosing: bankOpening + bankReceipts - bankExpenses,
      totalReceipts: cashReceipts + bankReceipts,
      totalExpenses: cashExpenses + bankExpenses,
      totalVatav,
      vatavEntries,
      cashChart: buildChart("cash"),
      bankChart: buildChart("bank"),
      combinedOfficeChart: buildChart("all", true),
      officeCashExpenses,
      officeBankExpenses,
      officeTotalReceipts,
      officeTotalExpenses,
      byCat,
      filtered,
      openingShown: bookFilter === "cash" ? cashOpening : bookFilter === "bank" ? bankOpening : cashOpening + bankOpening,
      closingShown: bookFilter === "cash" ? cashOpening + cashReceipts - cashExpenses : bookFilter === "bank" ? bankOpening + bankReceipts - bankExpenses : (cashOpening + cashReceipts - cashExpenses) + (bankOpening + bankReceipts - bankExpenses),
    };
  }, [allEntries, cashAccs, bankAccs, bankAccId, startKey, endKey, bookFilter, typeFilter, catFilter, catById]);

  const remove = async (e: UnifiedEntry) => {
    if (!confirm(`Delete this ${e.book} ${e.type === "receipt" ? "receipt" : "expense"} of ${inr(e.amount)}?`)) return;
    try {
      if (e._fromExpenseOnly) {
        await deleteDoc(doc(db, "expenses", e.id));
      } else {
        await api("deleteBookEntry", { id: e.id });
      }
      notifyChanged("bookEntries", "expenses", "parties", "suppliers", "payments", "supplierPayments", "orders", "purchases");
      setToast("Entry deleted");
    } catch (err: unknown) {
      setToast(err instanceof Error ? err.message : String(err));
    }
  };

  const addCat = async (f: FormData) => {
    const name = String(f.get("name") ?? "").trim();
    const altName = String(f.get("altName") ?? "").trim();
    if (!name) return;
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || `cat-${Date.now()}`;
    await setDoc(doc(db, "expenseCategories", id), { name, altName, order: 99, active: true }, { merge: true });
    notifyChanged("expenseCategories");
    setToast(`Category "${name}" added`);
  };

  const saveCatEdit = async (id: string, f: FormData) => {
    const name = String(f.get("name") ?? "").trim();
    const altName = String(f.get("altName") ?? "").trim();
    if (!name) return;
    await updateDoc(doc(db, "expenseCategories", id), { name, altName });
    notifyChanged("expenseCategories");
    setEditCatId(null);
    setToast(`Category "${name}" updated`);
  };

  const exportCsv = () =>
    downloadCsv(
      `expense_${startKey}_${endKey}`,
      calc.filtered.map((e) => ({
        date: fmtDate(e.dateKey),
        book: e.book.toUpperCase(),
        type: e.type === "receipt" ? "Receipt" : "Expense",
        voucher: e.voucherNo || "",
        account: e.accountName || "",
        altName: e.accountAltName || catById.get(String(e.accountId))?.altName || "",
        group: e.accountGroup || "",
        paidTo: e.paidTo || "",
        mode: e.mode || "",
        ref: e.chequeNo || "",
        narration: e.narration || "",
        receipt: e.type === "receipt" ? e.amount : "",
        expense: e.type === "payment" ? e.amount : "",
        source: srcLabel(e.source),
      })),
      ["date", "book", "type", "voucher", "account", "altName", "group", "paidTo", "mode", "ref", "narration", "receipt", "expense", "source"].map((k) => ({ key: k, label: k })),
    );

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedRowsStats = useMemo(() => {
    const picked = calc.filtered.filter((e) => selectedIdSet.has(e.id));
    if (!picked.length) return null;
    const rec = picked.filter((e) => e.type === "receipt").reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const exp = picked.filter((e) => e.type === "payment").reduce((s, e) => s + (Number(e.amount) || 0), 0);
    return { count: picked.length, rec, exp, net: rec - exp };
  }, [calc.filtered, selectedIdSet]);

  const cols: Column<UnifiedEntry>[] = [
    {
      key: "_select",
      label: "Sel",
      width: 38,
      value: (e) => (selectedIdSet.has(e.id) ? 1 : 0),
      render: (e) => (
        <input
          type="checkbox"
          checked={selectedIdSet.has(e.id)}
          onClick={(ev) => ev.stopPropagation()}
          onChange={() => setSelectedIds((cur) => (cur.includes(e.id) ? cur.filter((x) => x !== e.id) : [...cur, e.id]))}
          aria-label="Select entry"
          className="size-4 cursor-pointer accent-brand-600"
        />
      ),
    },
    { key: "date", label: "Date", value: (e) => `${e.dateKey}|${toDate(e.date)?.getTime() ?? 0}`, render: (e) => <span className="text-xs font-medium">{fmtDate(e.date ?? e.dateKey)}{e.voucherNo && <div className="text-muted">{e.voucherNo}</div>}</span> },
    {
      key: "book",
      label: "Cash / Bank",
      value: (e) => e.book,
      render: (e) => (
        <Badge color={e.book === "cash" ? "green" : "blue"}>
          <span className="inline-flex items-center gap-1">
            {e.book === "cash" ? <Banknote className="size-3" /> : <Landmark className="size-3" />}
            {e.book === "cash" ? "Cash" : "Bank"}
          </span>
        </Badge>
      ),
    },
    {
      key: "type",
      label: "Type",
      value: (e) => (e.accountGroup === "Contra" ? "Transfer" : e.type === "receipt" ? "Receipt" : "Expense"),
      render: (e) => e.accountGroup === "Contra"
        ? <Badge color="violet">Transfer</Badge>
        : e.type === "receipt"
          ? <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700"><ArrowDownCircle className="size-4" /> Receipt</span>
          : <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-700"><ArrowUpCircle className="size-4" /> Expense</span>,
    },
    {
      key: "accountName",
      label: "Particulars",
      value: (e) => [
        e.accountName,
        e.accountAltName || catById.get(String(e.accountId))?.altName,
        e.accountGroup,
        e.paidTo,
        e.narration,
        e.mode,
        e.chequeNo,
      ].filter(Boolean).join(" "),
      render: (e) => {
        const alt = String(e.accountAltName || (e.accountKind === "expense" ? catById.get(String(e.accountId))?.altName : "") || "");
        return (
          <div className="max-w-72 whitespace-normal">
            <div className="truncate font-semibold">
              {e.accountName || "—"}
              {alt && <span className="ml-1.5 text-xs font-medium text-brand-700">({alt})</span>}
            </div>
            <div className="truncate text-xs text-muted">
              {[e.accountGroup, e.paidTo && `${e.type === "receipt" ? "From" : "Paid to"}: ${e.paidTo}`, e.narration].filter(Boolean).join(" · ") || "—"}
            </div>
          </div>
        );
      },
    },
    {
      key: "mode",
      label: "Mode / Ref",
      value: (e) => [e.mode, e.chequeNo].filter(Boolean).join(" "),
      render: (e) => <span className="text-xs text-muted">{[e.mode, e.chequeNo && `Ref ${e.chequeNo}`].filter(Boolean).join(" · ") || "—"}</span>,
    },
    { key: "source", label: "Source", value: (e) => srcLabel(e.source), render: (e) => <Badge color={SOURCE_COLOR[e.source] ?? "gray"}>{srcLabel(e.source)}</Badge> },
    {
      key: "amount",
      label: "Amount",
      align: "right",
      value: (e) => (e.type === "receipt" ? 1 : -1) * (Number(e.amount) || 0),
      render: (e) => (
        <div className="text-right">
          <b className={clsx("tabular-nums", e.type === "receipt" ? "text-emerald-600" : "text-rose-600")}>{e.type === "receipt" ? "+" : "−"} {inr(e.amount)}</b>
          {Number(e.vatavAmount) > 0 && <div className="text-[11px] font-bold text-amber-700 tabular-nums">Vatav: {inr(e.vatavAmount)}</div>}
        </div>
      ),
    },
    {
      key: "actions",
      label: "",
      render: (e) => (
        <div className="flex items-center justify-end gap-1">
          {(e.accountKind === "party" || e.accountKind === "supplier") && (
            <button type="button" title="Share on WhatsApp" className="rounded-lg p-1.5 text-emerald-600 hover:bg-emerald-50" onClick={(ev) => { ev.stopPropagation(); shareEntryWhatsApp(e); }}>
              <MessageCircle className="size-4" />
            </button>
          )}
          <button type="button" title="Edit entry" className="rounded-lg p-1.5 text-slate-400 hover:bg-brand-50 hover:text-brand-700" onClick={(ev) => { ev.stopPropagation(); setModal({ mode: e.type, entry: e }); }}>
            <Pencil className="size-4" />
          </button>
          <button type="button" title="Delete entry" className="rounded-lg p-1.5 text-slate-300 hover:bg-rose-50 hover:text-rose-600" onClick={(ev) => { ev.stopPropagation(); remove(e); }}>
            <Trash2 className="size-4" />
          </button>
        </div>
      ),
    },
  ];

  const selectedCatStats = useMemo(() => {
    if (!catFilter.length) return null;
    const picked = calc.byCat.filter((c) => catFilter.includes(c.id));
    const exp = picked.reduce((s, c) => s + c.cashOut + c.bankOut, 0);
    const rec = picked.reduce((s, c) => s + c.cashIn + c.bankIn, 0);
    const names = catFilter.map((id) => catList.find((c) => c.id === id)?.name || id);
    return { exp, rec, net: exp - rec, names };
  }, [catFilter, calc.byCat, catList]);

  const pieData = calc.byCat.map((c) => ({ name: c.name, value: c.cashOut + c.bankOut })).filter((c) => c.value > 0);

  const partiesQ = useCollection("parties");
  const suppliersQ = useCollection("suppliers");
  const partyPhoneMap = useMemo(() => new Map((partiesQ.data ?? []).map((p) => [p.id, String(p.mobile ?? "")])), [partiesQ.data]);
  const supplierPhoneMap = useMemo(() => new Map((suppliersQ.data ?? []).map((s) => [s.id, String(s.mobile ?? "")])), [suppliersQ.data]);

  const shareEntryWhatsApp = (e: UnifiedEntry) => {
    const isSup = e.accountKind === "supplier";
    const phone = isSup ? supplierPhoneMap.get(String(e.accountId)) : partyPhoneMap.get(String(e.accountId));
    const bills = Array.isArray(e.billAllocations)
      ? (e.billAllocations as Array<Record<string, unknown>>).map((b) => ({ billNo: String(b.billNo ?? ""), amount: Number(b.amount) || 0 }))
      : undefined;
    const msg = buildPaymentWhatsAppText({
      partyName: String(e.accountName || "Party"),
      amount: e.amount,
      date: e.date ?? e.dateKey,
      mode: String(e.mode ?? ""),
      reference: String(e.chequeNo ?? ""),
      bills,
      isSupplier: isSup,
    });
    window.open(whatsappUrl(phone, msg), "_blank", "noopener,noreferrer");
  };
  const error = booksQ.error || expensesQ.error || accounts.error;

  return (
    <>
      <PageHeader
        title="Expense"
        icon={Wallet}
        tone="violet"
        subtitle="Cash & bank receipts, expenses, transfers and balances in one place"
        actions={<>
          <button type="button" className="btn-ghost" onClick={() => setCatModal(true)}><Tags className="size-4" /> Categories</button>
          <button type="button" className="btn-primary" onClick={() => setModal({ mode: "payment" })}><Plus className="size-4" /> New entry</button>
        </>}
      />

      {/* Period & Book Filters */}
      <Card className="mb-3 flex flex-wrap items-center gap-2 p-2.5">
        <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
          {([["month", "Month-wise"], ["range", "Date-wise"]] as const).map(([k, l]) => (
            <button type="button" key={k} onClick={() => setMode(k)} className={clsx("rounded-lg px-3 py-1.5 text-sm font-bold transition", mode === k ? "bg-white text-brand-700 shadow" : "text-muted")}>{l}</button>
          ))}
        </div>
        {mode === "month" ? <MonthPicker value={month} onChange={setMonth} /> : (
          <>
            <div className="flex flex-wrap gap-1">
              {([["Today", 0, 0], ["Yesterday", 1, 1], ["Last 7 days", 6, 0], ["Last 30 days", 29, 0]] as const).map(([l, a, b]) => {
                const d = (n: number) => { const x = new Date(); x.setDate(x.getDate() - n); return iso(x); };
                const on = from === d(a) && to === d(b);
                return <button type="button" key={l} onClick={() => { setFrom(d(a)); setTo(d(b)); }} className={clsx("chip border py-1.5 transition", on ? "border-brand-300 bg-brand-50 text-brand-700" : "border-line bg-white text-muted hover:border-brand-200")}>{l}</button>;
              })}
            </div>
            <DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
          </>
        )}
        {bankAccs.length > 1 && (
          <select className="input w-auto py-2" value={bankAccId} onChange={(e) => setBankAccId(e.target.value)}>
            <option value="">All bank accounts</option>
            {bankAccs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        )}
        <span className="ml-auto flex flex-wrap items-center gap-2 text-sm font-semibold text-muted">
          <span>{period}</span>
          {catFilter.map((cid) => (
            <button key={cid} type="button" className="chip bg-violet-50 text-violet-700" onClick={() => toggleCat(cid)}>
              {catList.find((c) => c.id === cid)?.name ?? "Category"} ✕
            </button>
          ))}
        </span>
      </Card>

      <PendingPaymentApprovals onChanged={() => notifyChanged("bookEntries", "expenses", "parties", "suppliers", "payments", "supplierPayments", "orders", "purchases")} onMessage={setToast} />

      {/* Cash & Bank KPI cards */}
      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatCard
          label="Cash Balance"
          value={calc.cashClosing}
          money
          icon={Banknote}
          tone="emerald"
          onClick={() => setBookFilter((b) => (b === "cash" ? "all" : "cash"))}
          hint={`Open ${inrShort(calc.cashOpening)} · +${inrShort(calc.cashReceipts)} / −${inrShort(calc.cashExpenses)}`}
        />
        <StatCard
          label="Bank Balance"
          value={calc.bankClosing}
          money
          icon={Landmark}
          tone="sky"
          delay={0.05}
          onClick={() => setBookFilter((b) => (b === "bank" ? "all" : "bank"))}
          hint={`Open ${inrShort(calc.bankOpening)} · +${inrShort(calc.bankReceipts)} / −${inrShort(calc.bankExpenses)}`}
        />
        <StatCard
          label="Total Receipts (+)"
          value={calc.totalReceipts}
          money
          icon={ArrowDownCircle}
          tone="violet"
          delay={0.1}
          onClick={() => setTypeFilter((t) => (t === "receipt" ? "all" : "receipt"))}
          hint={`Cash ${inrShort(calc.cashReceipts)} · Bank ${inrShort(calc.bankReceipts)}`}
        />
        <StatCard
          label="Total Expenses (−)"
          value={calc.totalExpenses}
          money
          icon={ArrowUpCircle}
          tone="rose"
          delay={0.15}
          onClick={() => setTypeFilter((t) => (t === "payment" ? "all" : "payment"))}
          hint={`Cash ${inrShort(calc.cashExpenses)} · Bank ${inrShort(calc.bankExpenses)}`}
        />
      </div>

      {/* Vatav (Bill Diff) display section — does not affect Cash or Bank balance */}
      <div
        onClick={() => setTypeFilter((t) => (t === "vatav" ? "all" : "vatav"))}
        className={clsx(
          "mb-4 flex cursor-pointer flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 transition",
          typeFilter === "vatav" ? "border-amber-400 bg-amber-50 ring-1 ring-amber-300" : "border-amber-200/80 bg-amber-50/50 hover:bg-amber-50",
        )}
      >
        <div className="flex items-center gap-2.5">
          <Badge color="amber">Vatav (Bill Diff)</Badge>
          <span className="text-xs font-semibold text-amber-950">
            {calc.vatavEntries.length} entry(s) with bill difference · Shown for tracking only (not adjusted from Cash or Bank balance)
          </span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-base font-extrabold text-amber-800 tabular-nums">{inr(calc.totalVatav)}</span>
          {typeFilter === "vatav" && <span className="text-xs font-bold text-brand-700 underline">Show all</span>}
        </div>
      </div>

      {/* Cash, Bank & Combined Office Expense Graphs */}
      <div className="mb-5 grid gap-5 lg:grid-cols-3">
        <Card className="p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 font-bold text-ink"><Banknote className="size-4 text-emerald-600" /> Cash</span>
              <span className="font-extrabold text-emerald-600 tabular-nums">+{inr(calc.cashReceipts)}</span>
            </div>
            <span className="font-extrabold text-rose-600 tabular-nums">−{inr(calc.cashExpenses)}</span>
          </div>
          {calc.cashChart.length > 0 ? (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={calc.cashChart}>
                <CartesianGrid strokeDasharray="4 4" stroke="#eef2f7" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => inrShort(v)} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={72} />
                <Tooltip formatter={(v) => inr(v as number)} contentStyle={{ borderRadius: 12 }} cursor={{ fill: "rgb(16 185 129 / 0.08)" }} />
                <Legend />
                <Bar dataKey="receipts" name="Cash Receipt (+)" fill="#10b981" radius={[5, 5, 0, 0]} />
                <Bar dataKey="expenses" name="Cash Expense (−)" fill="#f43f5e" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <Empty title="No cash receipts or expenses" message={`No cash entries in ${period}`} icon={Banknote} />
          )}
        </Card>

        <Card className="p-5" delay={0.05}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 font-bold text-ink"><Landmark className="size-4 text-sky-600" /> Bank</span>
              <span className="font-extrabold text-emerald-600 tabular-nums">+{inr(calc.bankReceipts)}</span>
            </div>
            <span className="font-extrabold text-rose-600 tabular-nums">−{inr(calc.bankExpenses)}</span>
          </div>
          {calc.bankChart.length > 0 ? (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={calc.bankChart}>
                <CartesianGrid strokeDasharray="4 4" stroke="#eef2f7" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => inrShort(v)} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={72} />
                <Tooltip formatter={(v) => inr(v as number)} contentStyle={{ borderRadius: 12 }} cursor={{ fill: "rgb(14 165 233 / 0.08)" }} />
                <Legend />
                <Bar dataKey="receipts" name="Bank Receipt (+)" fill="#0ea5e9" radius={[5, 5, 0, 0]} />
                <Bar dataKey="expenses" name="Bank Expense (−)" fill="#f97316" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <Empty title="No bank receipts or expenses" message={`No bank entries in ${period}`} icon={Landmark} />
          )}
        </Card>

        <Card className="border-violet-200/70 p-5" delay={0.1}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 font-bold text-ink"><Wallet className="size-4 text-violet-600" /> Office Expense (Combined)</span>
            </div>
            <span className="font-extrabold text-rose-600 tabular-nums">−{inr(calc.officeTotalExpenses)}</span>
          </div>
          <div className="mb-3 flex flex-wrap gap-3 text-xs text-muted">
            <span>Cash: <b className="text-rose-600">−{inr(calc.officeCashExpenses)}</b></span>
            <span>Bank: <b className="text-rose-600">−{inr(calc.officeBankExpenses)}</b></span>
            {calc.officeTotalReceipts > 0 && <span>Receipts: <b className="text-emerald-600">+{inr(calc.officeTotalReceipts)}</b></span>}
          </div>
          {calc.combinedOfficeChart.length > 0 ? (
            <ResponsiveContainer width="100%" height={198}>
              <BarChart data={calc.combinedOfficeChart}>
                <CartesianGrid strokeDasharray="4 4" stroke="#eef2f7" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => inrShort(v)} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={72} />
                <Tooltip formatter={(v) => inr(v as number)} contentStyle={{ borderRadius: 12 }} cursor={{ fill: "rgb(139 92 246 / 0.08)" }} />
                <Legend />
                <Bar dataKey="receipts" name="Receipt (+)" fill="#10b981" radius={[5, 5, 0, 0]} />
                <Bar dataKey="expenses" name="Combined Expense (−)" fill="#8b5cf6" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <Empty title="No office expenses" message={`No category entries in ${period}`} icon={Wallet} />
          )}
        </Card>
      </div>

      {/* Category breakdown */}
      {(pieData.length > 0 || calc.byCat.length > 0) && (
        <div className="mb-5 grid gap-5 lg:grid-cols-3">
          <ChartCard title="Expense by category" subtitle={period} className="lg:col-span-1">
            {pieData.length > 0 ? (
              <ResponsiveContainer width="100%" height={220}>
                <PieChart>
                  <Pie data={pieData} dataKey="value" nameKey="name" innerRadius={50} outerRadius={84} paddingAngle={3} animationDuration={900}>
                    {pieData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                  </Pie>
                  <Tooltip formatter={(v) => inr(v as number)} contentStyle={{ borderRadius: 12 }} />
                </PieChart>
              </ResponsiveContainer>
            ) : <div className="grid h-52 place-items-center text-sm text-muted">No category expenses in {period}</div>}
          </ChartCard>
          <Card className="p-5 lg:col-span-2">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold">Category summary <span className="text-xs font-normal text-muted">— select one or more categories for combined total</span></div>
              {!!catFilter.length && <button type="button" className="text-xs font-bold text-brand-700 underline" onClick={() => setCatFilter([])}>Clear selection ({catFilter.length})</button>}
            </div>
            {selectedCatStats && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-200 bg-brand-50/70 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-extrabold tracking-wide text-brand-700 uppercase">Selected categories total ({selectedCatStats.names.length})</div>
                  <div className="truncate text-xs font-semibold text-ink">{selectedCatStats.names.join(" + ")}</div>
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <div className="text-right">
                    <div className="text-[10px] font-bold text-muted uppercase">Total Receipt</div>
                    <div className="text-sm font-extrabold text-emerald-600 tabular-nums">+{inr(selectedCatStats.rec)}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] font-bold text-muted uppercase">Total Expense</div>
                    <div className="text-base font-extrabold text-rose-600 tabular-nums">−{inr(selectedCatStats.exp)}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] font-bold text-muted uppercase">Net</div>
                    <div className={clsx("text-sm font-extrabold tabular-nums", selectedCatStats.rec - selectedCatStats.exp >= 0 ? "text-emerald-700" : "text-rose-700")}>
                      {selectedCatStats.rec - selectedCatStats.exp >= 0 ? `+${inr(selectedCatStats.rec - selectedCatStats.exp)}` : `−${inr(Math.abs(selectedCatStats.rec - selectedCatStats.exp))}`}
                    </div>
                  </div>
                </div>
              </div>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              {catList.map((c, i) => {
                const v = calc.byCat.find((x) => x.id === c.id);
                const totOut = (v?.cashOut ?? 0) + (v?.bankOut ?? 0);
                const totIn = (v?.cashIn ?? 0) + (v?.bankIn ?? 0);
                const selected = catFilter.includes(c.id);
                return (
                  <button type="button" key={c.id} onClick={() => toggleCat(c.id)}
                    className={clsx("flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition", selected ? "border-brand-400 bg-brand-50 ring-1 ring-brand-200" : "border-line hover:bg-slate-50")}>
                    <span className="size-2.5 shrink-0 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold">
                        {c.name}
                        {c.altName && <span className="ml-1.5 text-xs font-medium text-brand-700">({c.altName})</span>}
                      </div>
                      {v && (v.cashOut > 0 || v.bankOut > 0) && (
                        <div className="text-[11px] text-muted">
                          {v.cashOut > 0 && `Cash −${inrShort(v.cashOut)}`}
                          {v.cashOut > 0 && v.bankOut > 0 && " · "}
                          {v.bankOut > 0 && `Bank −${inrShort(v.bankOut)}`}
                        </div>
                      )}
                    </div>
                    {totIn > 0 && <span className="text-xs font-bold text-emerald-600 tabular-nums">+{inrShort(totIn)}</span>}
                    <span className="text-sm font-bold text-rose-600 tabular-nums">{totOut > 0 ? `−${inrShort(totOut)}` : "—"}</span>
                  </button>
                );
              })}
            </div>
          </Card>
        </div>
      )}

      {/* Unified Entries / Day Book */}
      {error && <ErrorBox error={error} />}
      {selectedRowsStats && view === "entries" && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-200 bg-brand-50/80 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-extrabold text-brand-800 uppercase">Selected ({selectedRowsStats.count})</span>
            <button type="button" className="text-xs font-semibold text-brand-700 underline" onClick={() => setSelectedIds(calc.filtered.map((e) => e.id))}>Select all ({calc.filtered.length})</button>
            <button type="button" className="text-xs font-semibold text-muted underline" onClick={() => setSelectedIds([])}>Clear</button>
          </div>
          <div className="flex flex-wrap items-center gap-5 text-sm">
            <div><span className="text-xs text-muted">Total Receipt: </span><b className="text-emerald-600 tabular-nums">+{inr(selectedRowsStats.rec)}</b></div>
            <div><span className="text-xs text-muted">Total Expense: </span><b className="text-rose-600 tabular-nums">−{inr(selectedRowsStats.exp)}</b></div>
            <div><span className="text-xs text-muted">Net: </span><b className={clsx("tabular-nums", selectedRowsStats.net >= 0 ? "text-emerald-700" : "text-rose-700")}>{selectedRowsStats.net >= 0 ? `+${inr(selectedRowsStats.net)}` : `−${inr(Math.abs(selectedRowsStats.net))}`}</b></div>
          </div>
        </div>
      )}
      {view === "entries" ? (
        <DataTable
          rows={booksQ.data || expensesQ.data ? calc.filtered : null}
          columns={cols}
          onRowClick={(e) => setModal({ mode: e.type, entry: e })}
          exportName={`expense_${startKey}_${endKey}`}
          initialSort={{ key: "date", dir: "desc" }}
          searchPlaceholder="Search category, second name, party, paid to, narration, cheque / UTR no…"
          toolbar={
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
                {([["all", "All"], ["cash", "Cash"], ["bank", "Bank"]] as const).map(([k, l]) => (
                  <button type="button" key={k} onClick={() => setBookFilter(k)} className={clsx("rounded-lg px-3 py-1.5 text-xs font-bold", bookFilter === k ? "bg-white text-brand-700 shadow" : "text-muted")}>{l}</button>
                ))}
              </div>
              <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
                {([["all", "All types"], ["receipt", "+ Receipts"], ["payment", "− Expenses"], ["vatav", "Vatav"]] as const).map(([k, l]) => (
                  <button type="button" key={k} onClick={() => setTypeFilter(k)} className={clsx("rounded-lg px-3 py-1.5 text-xs font-bold", typeFilter === k ? "bg-white text-brand-700 shadow" : "text-muted")}>{l}</button>
                ))}
              </div>
              <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
                {([["entries", "Entries"], ["ledger", "Day book"]] as const).map(([k, l]) => (
                  <button type="button" key={k} onClick={() => setView(k)} className={clsx("rounded-lg px-3 py-1.5 text-xs font-bold", view === k ? "bg-white shadow" : "text-muted")}>{l}</button>
                ))}
              </div>
            </div>
          }
          footer={(r) => {
            const rec = r.filter((e) => e.type === "receipt").reduce((s, e) => s + (Number(e.amount) || 0), 0);
            const exp = r.filter((e) => e.type === "payment").reduce((s, e) => s + (Number(e.amount) || 0), 0);
            return <span className="font-semibold text-ink">Total Receipt <b className="text-emerald-600">+{inr(rec)}</b> · Total Expense <b className="text-rose-600">−{inr(exp)}</b> · Net {inr(rec - exp)}</span>;
          }}
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b border-line p-4">
            <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
              {([["all", "All"], ["cash", "Cash"], ["bank", "Bank"]] as const).map(([k, l]) => (
                <button type="button" key={k} onClick={() => setBookFilter(k)} className={clsx("rounded-lg px-3 py-1.5 text-xs font-bold", bookFilter === k ? "bg-white text-brand-700 shadow" : "text-muted")}>{l}</button>
              ))}
            </div>
            <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
              {([["entries", "Entries"], ["ledger", "Day book"]] as const).map(([k, l]) => (
                <button type="button" key={k} onClick={() => setView(k)} className={clsx("rounded-lg px-3 py-1.5 text-xs font-bold", view === k ? "bg-white shadow" : "text-muted")}>{l}</button>
              ))}
            </div>
            <button type="button" className="btn-ghost ml-auto py-2" onClick={exportCsv}><Download className="size-4" /> CSV</button>
          </div>
          <div className="max-h-[640px] overflow-auto">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  {["Date", "Cash / Bank", "Particulars", "Mode / Ref", "Receipt (+)", "Expense (−)", "Balance"].map((h, i) => (
                    <th key={h} className={clsx("th cursor-default", i >= 4 && "text-right")}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr className="bg-slate-50 font-bold">
                  <td className="td" colSpan={4}>Opening balance ({bookFilter === "all" ? "Cash + Bank" : bookFilter === "cash" ? "Cash" : "Bank"})</td>
                  <td className="td" /><td className="td" />
                  <td className="td text-right tabular-nums">{inr(calc.openingShown)}</td>
                </tr>
                {calc.filtered.map((e) => {
                  const bal = bookFilter === "all" ? e.totalBalance : e.bookBalance;
                  return (
                    <tr key={e.id} className="hover:bg-slate-50">
                      <td className="td text-xs">{fmtDate(e.date ?? e.dateKey)}</td>
                      <td className="td"><Badge color={e.book === "cash" ? "green" : "blue"}>{e.book === "cash" ? "Cash" : "Bank"}</Badge></td>
                      <td className="td"><div className="font-semibold">{e.accountName}</div><div className="max-w-80 truncate text-xs text-muted">{e.narration}</div></td>
                      <td className="td text-xs text-muted">{[e.mode, e.chequeNo].filter(Boolean).join(" · ") || "—"}</td>
                      <td className="td text-right font-semibold text-emerald-700 tabular-nums">{e.type === "receipt" ? inr(e.amount) : ""}</td>
                      <td className="td text-right font-semibold text-rose-700 tabular-nums">{e.type === "payment" ? inr(e.amount) : ""}</td>
                      <td className={clsx("td text-right font-bold tabular-nums", bal < 0 && "text-rose-600")}>{inr(bal)}</td>
                    </tr>
                  );
                })}
                <tr className="bg-slate-50 font-extrabold">
                  <td className="td" colSpan={4}>Closing balance</td>
                  <td className="td text-right tabular-nums">{inr(calc.filtered.filter((e) => e.type === "receipt").reduce((s, e) => s + e.amount, 0))}</td>
                  <td className="td text-right tabular-nums">{inr(calc.filtered.filter((e) => e.type === "payment").reduce((s, e) => s + e.amount, 0))}</td>
                  <td className="td text-right tabular-nums">{inr(calc.closingShown)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Unified Entry Modal: asks Cash or Bank on every Expense or Receipt */}
      <Modal
        open={!!modal}
        onClose={() => setModal(null)}
        width={680}
        title={modal?.entry ? "Edit entry" : "New entry"}
      >
        {modal && (
          <ExpenseEntryForm
            key={modal.entry?.id ?? "new"}
            initialKind={modal.mode}
            initialEntry={modal.entry}
            cashAccs={cashAccs}
            bankAccs={bankAccs}
            cats={catList}
            onOpenCategories={() => { setModal(null); setCatModal(true); }}
            onDone={(msg) => {
              setModal(null);
              setToast(msg);
              notifyChanged("bookEntries", "expenses", "parties", "suppliers", "payments", "supplierPayments", "orders", "purchases");
            }}
          />
        )}
      </Modal>

      <Modal open={catModal} onClose={() => { setCatModal(false); setEditCatId(null); }} width={640} title="Expense categories & Second names">
        <div className="mb-4 max-h-64 space-y-1.5 overflow-y-auto pr-1">
          {catList.map((c) => (
            editCatId === c.id ? (
              <form key={c.id} onSubmit={(e) => { e.preventDefault(); saveCatEdit(c.id, new FormData(e.currentTarget)); }} className="flex flex-wrap items-center gap-2 rounded-xl border border-brand-300 bg-brand-50/50 p-2">
                <input name="name" defaultValue={c.name} className="input min-w-36 flex-1 py-1.5 text-sm" placeholder="Primary name" required />
                <input name="altName" defaultValue={c.altName ?? ""} className="input min-w-36 flex-1 py-1.5 text-sm" placeholder="Second name (બીજું નામ)" />
                <button className="btn-primary py-1.5 text-xs">Save</button>
                <button type="button" className="btn-ghost py-1.5 text-xs" onClick={() => setEditCatId(null)}>Cancel</button>
              </form>
            ) : (
              <div key={c.id} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-slate-50/70 px-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <span className="font-semibold text-ink">{c.name}</span>
                  {c.altName && <span className="ml-2 rounded-md bg-violet-50 px-2 py-0.5 text-xs font-semibold text-violet-700">{c.altName}</span>}
                </div>
                <button type="button" className="rounded-lg p-1 text-slate-400 hover:bg-white hover:text-brand-700" onClick={() => setEditCatId(c.id)} title="Edit category / second name">
                  <Pencil className="size-3.5" />
                </button>
              </div>
            )
          ))}
        </div>
        <form onSubmit={(e) => { e.preventDefault(); addCat(new FormData(e.currentTarget)); e.currentTarget.reset(); }} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <input name="name" className="input" placeholder="Category name *" required />
          <input name="altName" className="input" placeholder="Second name (બીજું નામ)" />
          <button className="btn-primary"><Plus className="size-4" /> Add category</button>
        </form>
      </Modal>

      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

const SOLD_STATUSES = new Set(["billed", "ready", "dispatched", "delivered"]);
const normPartyText = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/** Loads sold orders or purchase bills for an account, merging any duplicate same-name party bills. */
export async function fetchAccountBills(
  kind: "party" | "supplier",
  accountId: string,
  accountName?: string,
  areaName?: string,
): Promise<Doc[]> {
  const colName = kind === "party" ? "orders" : "purchases";
  const fieldName = kind === "party" ? "partyId" : "supplierId";
  const queries: Promise<Awaited<ReturnType<typeof getDocs>> | null>[] = [
    getDocs(query(collection(db, colName), where(fieldName, "==", accountId))),
  ];
  const rawName = String(accountName ?? "").trim();
  if (kind === "party" && rawName) {
    queries.push(getDocs(query(collection(db, "orders"), where("partyName", "==", rawName))).catch(() => null));
  }
  const snaps = await Promise.all(queries);
  const merged = new Map<string, Doc>();
  const targetName = normPartyText(rawName);
  const targetArea = normPartyText(areaName);
  for (const snap of snaps) {
    if (!snap) continue;
    for (const d of snap.docs) {
      const row = { id: d.id, ...(d.data() as Record<string, unknown>) } as Doc;
      if (kind === "party") {
        if (row.isReturn || !SOLD_STATUSES.has(String(row.status))) continue;
        if (String(row.partyId ?? "") !== accountId) {
          const rowArea = normPartyText(row.areaName);
          if (!targetName || normPartyText(row.partyName) !== targetName) continue;
          if (targetArea && rowArea && rowArea !== targetArea) continue;
        }
      }
      merged.set(d.id, row);
    }
  }
  return [...merged.values()].sort(
    (a, b) => (toDate(a.billedAt ?? a.billDate ?? a.createdAt)?.getTime() ?? 0) - (toDate(b.billedAt ?? b.billDate ?? b.createdAt)?.getTime() ?? 0),
  );
}

/** Loads open manual Credit/Debit Notes (Sale Return SR-x / Purchase Return PR-x) for an account. */
export async function fetchAvailableCNs(
  kind: "party" | "supplier",
  accountId: string,
  accountName?: string,
  areaName?: string,
): Promise<Doc[]> {
  const colName = kind === "party" ? "orders" : "purchases";
  const fieldName = kind === "party" ? "partyId" : "supplierId";
  const queries: Promise<Awaited<ReturnType<typeof getDocs>> | null>[] = [
    getDocs(query(collection(db, colName), where(fieldName, "==", accountId))),
  ];
  const rawName = String(accountName ?? "").trim();
  if (kind === "party" && rawName) {
    queries.push(getDocs(query(collection(db, "orders"), where("partyName", "==", rawName))).catch(() => null));
  }
  const snaps = await Promise.all(queries);
  const merged = new Map<string, Doc>();
  const targetName = normPartyText(rawName);
  const targetArea = normPartyText(areaName);
  for (const snap of snaps) {
    if (!snap) continue;
    for (const d of snap.docs) {
      const row = { id: d.id, ...(d.data() as Record<string, unknown>) } as Doc;
      if (!row.isReturn || row.cnMode !== "manual") continue;
      if (kind === "party" && String(row.partyId ?? "") !== accountId) {
        const rowArea = normPartyText(row.areaName);
        if (!targetName || normPartyText(row.partyName) !== targetName) continue;
        if (targetArea && rowArea && rowArea !== targetArea) continue;
      }
      merged.set(d.id, row);
    }
  }
  return [...merged.values()].sort(
    (a, b) => (toDate(b.billedAt ?? b.billDate ?? b.createdAt)?.getTime() ?? 0) - (toDate(a.billedAt ?? a.billDate ?? a.createdAt)?.getTime() ?? 0),
  );
}

/** Loads all sold Sale Returns for a party (newest first), including historical adjusted returns and open CNs. */
export async function fetchPartySaleReturns(
  accountId: string,
  accountName?: string,
  areaName?: string,
): Promise<Doc[]> {
  const queries: Promise<Awaited<ReturnType<typeof getDocs>> | null>[] = [
    getDocs(query(collection(db, "orders"), where("partyId", "==", accountId))),
  ];
  const rawName = String(accountName ?? "").trim();
  if (rawName) {
    queries.push(getDocs(query(collection(db, "orders"), where("partyName", "==", rawName))).catch(() => null));
  }
  const snaps = await Promise.all(queries);
  const merged = new Map<string, Doc>();
  const targetName = normPartyText(rawName);
  const targetArea = normPartyText(areaName);
  for (const snap of snaps) {
    if (!snap) continue;
    for (const d of snap.docs) {
      const row = { id: d.id, ...(d.data() as Record<string, unknown>) } as Doc;
      if (!row.isReturn || !SOLD_STATUSES.has(String(row.status))) continue;
      if (String(row.partyId ?? "") !== accountId) {
        const rowArea = normPartyText(row.areaName);
        if (!targetName || normPartyText(row.partyName) !== targetName) continue;
        if (targetArea && rowArea && rowArea !== targetArea) continue;
      }
      merged.set(d.id, row);
    }
  }
  return [...merged.values()].sort(
    (a, b) => (toDate(b.billedAt ?? b.billDate ?? b.createdAt)?.getTime() ?? 0) - (toDate(a.billedAt ?? a.billDate ?? a.createdAt)?.getTime() ?? 0),
  );
}

export function cnAvailOf(cn: Doc, prevUsedMap?: Map<string, number>) {
  const total = Math.round((Number(cn.cnAmount) || Math.abs(Number(cn.total) || 0)) * 100) / 100;
  const usedOther = Math.max(0, Math.round(((Number(cn.cnUsedAmount) || 0) - (prevUsedMap?.get(cn.id) ?? 0)) * 100) / 100);
  const avail = Math.max(0, Math.round((total - usedOther) * 100) / 100);
  return { total, usedOther, avail };
}

/** Reconciles open bill dues against party/supplier ledger outstanding FIFO so historically settled imported bills drop off cleanly without hiding newly generated bills. */
export function computeEffectiveBillDues(
  bills: Doc[],
  prevAllocMap: Map<string, number>,
  ledgerOutstanding: number | undefined,
) {
  const raw = bills.map((b) => {
    const total = Number(b.total) || 0;
    const paidOther = Math.max(0, (Number(b.paidAmount) || 0) - (prevAllocMap.get(b.id) ?? 0));
    return {
      id: b.id,
      total,
      paidOther,
      rawDue: Math.max(0, Math.round((total - paidOther) * 100) / 100),
      isImported: String(b.source ?? "").startsWith("NeoSoft"),
    };
  });
  const map = new Map<string, { total: number; paidOther: number; due: number }>();
  if (ledgerOutstanding === undefined) {
    for (const r of raw) map.set(r.id, { total: r.total, paidOther: r.paidOther, due: r.rawDue });
    return map;
  }
  const rawSum = raw.reduce((s, r) => s + r.rawDue, 0);
  let priorCredit = Math.max(0, Math.round((rawSum - Math.max(0, ledgerOutstanding)) * 100) / 100);
  for (const r of raw) {
    // Only absorb prior credit against imported bills; app-generated bills (!b.source) track paidAmount directly.
    const absorbed = r.isImported ? Math.min(r.rawDue, priorCredit) : 0;
    priorCredit = Math.max(0, Math.round((priorCredit - absorbed) * 100) / 100);
    map.set(r.id, { total: r.total, paidOther: r.paidOther + absorbed, due: Math.max(0, Math.round((r.rawDue - absorbed) * 100) / 100) });
  }
  return map;
}

export function PendingPaymentApprovals({
  filterKind = "all",
  filterCnOnly = false,
  showRequestsOnly = false,
  onChanged,
  onMessage,
}: {
  filterKind?: "all" | "party" | "supplier";
  filterCnOnly?: boolean;
  showRequestsOnly?: boolean;
  onChanged?: () => void;
  onMessage?: (m: string) => void;
}) {
  const payQ = useCollection("payments");
  const supPayQ = useCollection("supplierPayments");
  const colReqQ = useCollection("paymentCollectionRequests");
  const partiesQ = useCollection("parties");
  const suppliersQ = useCollection("suppliers");
  const accountsQ = useCollection("cashBankAccounts");

  const [review, setReview] = useState<(Doc & { _col: "payments" | "supplierPayments" | "paymentCollectionRequests" }) | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reviewBook, setReviewBook] = useState<Book>("cash");
  const [reviewBankId, setReviewBankId] = useState("");
  const [reviewDate, setReviewDate] = useState(today);
  const [reviewVatav, setReviewVatav] = useState("");
  const [reviewBills, setReviewBills] = useState<Doc[] | null>(null);
  const [reviewAllocs, setReviewAllocs] = useState<Record<string, number>>({});
  const [reviewCns, setReviewCns] = useState<Doc[] | null>(null);
  const [reviewCnAllocs, setReviewCnAllocs] = useState<Record<string, number>>({});
  const [mrFilter, setMrFilter] = useState("");
  const usersQ = useCollection("users");

  const bankAccs = useMemo(() => (accountsQ.data ?? []).filter((a) => a.book === "bank" && a.active !== false), [accountsQ.data]);
  const partyMap = useMemo(() => new Map((partiesQ.data ?? []).map((p) => [p.id, p])), [partiesQ.data]);
  const supMap = useMemo(() => new Map((suppliersQ.data ?? []).map((s) => [s.id, s])), [suppliersQ.data]);
  const salesmen = useMemo(
    () => (usersQ.data ?? []).filter((u) => u.active !== false && (u.role === "mr" || u.role === "manager")).sort((a, b) => String(a.name).localeCompare(String(b.name))),
    [usersQ.data],
  );

  const allPending = useMemo(() => {
    const out: Array<Doc & { _col: "payments" | "supplierPayments" | "paymentCollectionRequests"; _kind: "party" | "supplier" }> = [];
    if (filterKind !== "supplier" && !filterCnOnly) {
      for (const r of colReqQ.data ?? []) {
        if (r.status === "requested") {
          out.push({
            ...r,
            mode: "Cash",
            mrId: r.toMrId,
            mrName: r.toMrName,
            _col: "paymentCollectionRequests",
            _kind: "party",
          });
        }
      }
    }
    if (filterKind !== "supplier") {
      for (const p of payQ.data ?? []) {
        if (
          p.approval === "pending" &&
          (!filterCnOnly || (Array.isArray(p.cnAllocations) && p.cnAllocations.length > 0)) &&
          (!showRequestsOnly || Boolean(p.collectionRequestId))
        ) {
          out.push({ ...p, _col: "payments", _kind: "party" });
        }
      }
    }
    if (filterKind !== "party" && !showRequestsOnly) {
      for (const s of supPayQ.data ?? []) {
        if (s.approval === "pending" && (!filterCnOnly || (Array.isArray(s.cnAllocations) && s.cnAllocations.length > 0))) {
          out.push({ ...s, _col: "supplierPayments", _kind: "supplier" });
        }
      }
    }
    return out.sort((a, b) => (toDate(b.date ?? b.createdAt)?.getTime() ?? 0) - (toDate(a.date ?? a.createdAt)?.getTime() ?? 0));
  }, [payQ.data, supPayQ.data, colReqQ.data, filterKind, filterCnOnly, showRequestsOnly]);

  const pending = useMemo(() => {
    if (!mrFilter) return allPending;
    return allPending.filter((item) => {
      const pMr = item._kind === "party" ? (item.mrId || partyMap.get(item.partyId)?.mrId) : "";
      return String(item.mrId || item.createdBy || pMr || "") === mrFilter || String(item.fromMrId || item.requestedByMrId || "") === mrFilter;
    });
  }, [allPending, mrFilter, partyMap]);

  const openReview = async (item: Doc & { _col: "payments" | "supplierPayments" | "paymentCollectionRequests"; _kind: "party" | "supplier" }) => {
    setReview(item);
    setReviewBook(item.book === "bank" ? "bank" : /^cash$/i.test(String(item.mode ?? "")) ? "cash" : "bank");
    setReviewBankId(String(item.accountBookId ?? bankAccs[0]?.id ?? ""));
    const revDt = toDate(item.date ?? item.createdAt);
    setReviewDate(revDt ? iso(revDt) : today());
    setReviewVatav(item.vatavAmount ? String(item.vatavAmount) : "");
    setReviewBills(null);
    setReviewCns(null);
    const seed: Record<string, number> = {};
    if (Array.isArray(item.billAllocations)) {
      for (const a of item.billAllocations as Array<Record<string, unknown>>) {
        const bid = String(a.billId ?? "");
        const q = Number(a.amount) || 0;
        if (bid && q > 0) seed[bid] = q;
      }
    }
    setReviewAllocs(seed);
    const cnSeed: Record<string, number> = {};
    if (Array.isArray(item.cnAllocations)) {
      for (const a of item.cnAllocations as Array<Record<string, unknown>>) {
        const cid = String(a.cnId ?? a.billId ?? "");
        const q = Number(a.amount) || 0;
        if (cid && q > 0) cnSeed[cid] = q;
      }
    }
    setReviewCnAllocs(cnSeed);
    const accId = item._kind === "party" ? item.partyId : item.supplierId;
    const accDoc = item._kind === "party" ? partyMap.get(item.partyId) : supMap.get(item.supplierId);
    const accNm = String(accDoc?.name ?? (item._kind === "party" ? item.partyName : item.supplierName) ?? "");
    const accArea = String(accDoc?.areaName ?? "");
    const [list, cnList] = await Promise.all([
      fetchAccountBills(item._kind === "party" ? "party" : "supplier", accId, accNm, accArea),
      fetchAvailableCNs(item._kind === "party" ? "party" : "supplier", accId, accNm, accArea).catch(() => [] as Doc[]),
    ]);
    setReviewBills(list);
    setReviewCns(cnList);
    if (!Object.keys(seed).length && list.length) {
      const dueMap = computeEffectiveBillDues(list, new Map(), accDoc ? Number(accDoc.outstanding) : undefined);
      let rem = Number(item.amount) || 0;
      const autoSeed: Record<string, number> = {};
      for (const b of list) {
        if (rem <= 0) break;
        const due = dueMap.get(b.id)?.due ?? 0;
        if (due <= 0) continue;
        const q = Math.min(due, Math.round(rem * 100) / 100);
        if (q > 0) {
          autoSeed[b.id] = q;
          rem = Math.round((rem - q) * 100) / 100;
        }
      }
      setReviewAllocs(autoSeed);
    }
  };

  const reviewKind: "party" | "supplier" = review?._col === "supplierPayments" ? "supplier" : "party";
  const reviewAccDoc = review ? (reviewKind === "party" ? partyMap.get(review.partyId) : supMap.get(review.supplierId)) : undefined;
  const reviewDueMap = useMemo(() => {
    if (!reviewBills) return new Map<string, { total: number; paidOther: number; due: number }>();
    return computeEffectiveBillDues(reviewBills, new Map(), reviewAccDoc ? Number(reviewAccDoc.outstanding) : undefined);
  }, [reviewBills, reviewAccDoc]);

  const decide = async (
    item: Doc & { _col: "payments" | "supplierPayments" | "paymentCollectionRequests" },
    approve: boolean,
    allocs?: Array<{ id: string; amount: number }>,
    book?: Book,
    accBookId?: string,
    vatavAmt?: number,
    cnAllocs?: Array<{ id: string; amount: number }>,
    dateMs?: number,
  ) => {
    setBusyId(item.id);
    try {
      if (item._col === "paymentCollectionRequests") {
        await api("decideCollectionRequest", {
          id: item.id,
          approve,
          amount: Number(item.amount) || 0,
          mode: book === "bank" ? "Bank" : "Cash",
          ...(dateMs ? { date: dateMs } : {}),
          ...(allocs ? { billAllocations: allocs } : {}),
          ...(cnAllocs ? { cnAllocations: cnAllocs } : {}),
          ...(book ? { book } : {}),
          ...(accBookId ? { accountBookId: accBookId } : {}),
          ...(vatavAmt && vatavAmt > 0 ? { vatavAmount: vatavAmt } : {}),
        });
      } else {
        await api("decidePaymentApproval", {
          id: item.id,
          col: item._col,
          approve,
          ...(dateMs ? { date: dateMs } : {}),
          ...(allocs ? { billAllocations: allocs } : {}),
          ...(cnAllocs ? { cnAllocations: cnAllocs } : {}),
          ...(book ? { book } : {}),
          ...(accBookId ? { accountBookId: accBookId } : {}),
          ...(vatavAmt && vatavAmt > 0 ? { vatavAmount: vatavAmt } : {}),
        });
      }
      notifyChanged("payments", "supplierPayments", "paymentCollectionRequests", "notifications", "bookEntries", "parties", "suppliers", "orders", "purchases");
      setReview(null);
      onChanged?.();
      onMessage?.(approve ? "Payment approved & bills cleared ✓" : "Payment request rejected");
    } catch (e: unknown) {
      onMessage?.(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  if (!allPending.length) return null;

  return (
    <Card className="mb-5 border-amber-200 bg-amber-50/50 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-extrabold text-amber-900">
          <Clock3 className="size-4 text-amber-600" />
          {showRequestsOnly
            ? "MR Payment Collection Requests"
            : filterCnOnly
              ? "Pending CN adjustment approvals"
              : "Pending payment approvals"} ({pending.length}{mrFilter ? ` / ${allPending.length}` : ""})
          <span className="text-xs font-normal text-amber-800">
            {showRequestsOnly
              ? "— approve to settle payment into party bills"
              : filterCnOnly
                ? "— review & approve CN adjustment directly to clear bills"
                : "— approve after deposit to clear bills & balance"}
          </span>
        </div>
        {salesmen.length > 0 && (
          <select className="input w-auto bg-white py-1 text-xs" value={mrFilter} onChange={(e) => setMrFilter(e.target.value)}>
            <option value="">All salesmen</option>
            {salesmen.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        )}
      </div>
      {!pending.length && <div className="rounded-xl bg-white p-3 text-xs text-muted">No pending payment approvals for this salesman.</div>}
      <div className="grid gap-2.5 lg:grid-cols-2">
        {pending.map((item) => {
          const isSup = item._kind === "supplier";
          const name = isSup ? item.supplierName : item.partyName;
          const phone = isSup ? supMap.get(item.supplierId)?.mobile : partyMap.get(item.partyId)?.mobile;
          const allocs = Array.isArray(item.billAllocations) ? (item.billAllocations as Array<Record<string, unknown>>) : [];
          const cnAllocs = Array.isArray(item.cnAllocations) ? (item.cnAllocations as Array<Record<string, unknown>>) : [];
          const cashAmt = Number(item.amount) || 0;
          const cnAmt = Number(item.cnTotal) || cnAllocs.reduce((s, a) => s + (Number(a.amount) || 0), 0);
          return (
            <div key={`${item._col}-${item.id}`} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-white p-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-bold text-ink">{name}</span>
                  <Badge color={isSup ? "blue" : "violet"}>{isSup ? "Purchase" : "Sale"}</Badge>
                  {item._col === "paymentCollectionRequests" ? (
                    <Badge color="amber">MR Collection Request</Badge>
                  ) : (
                    <Badge color={item.mode === "Cash" ? "green" : cnAmt > 0 && cashAmt <= 0 ? "violet" : "blue"}>{item.mode}</Badge>
                  )}
                  {(item.fromMrName || item.requestedByMrName) && (
                    <Badge color="amber">Req: {item.fromMrName || item.requestedByMrName} → {item.toMrName || item.mrName}</Badge>
                  )}
                </div>
                <div className="mt-0.5 text-xs text-muted">
                  {fmtDateTime(item.date ?? item.createdAt)} · {item._col === "paymentCollectionRequests" ? `assigned to ${item.toMrName || "MR"}` : `by ${item.mrName || item.createdByName || "User"}`}
                  {item.note ? ` · ${item.note}` : ""}
                  {item.reference ? ` · Ref ${item.reference}` : ""}
                </div>
                {!!(allocs.length || cnAllocs.length) && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {cnAllocs.map((a, idx) => (
                      <Badge key={`cn-${idx}`} color="violet">CN {String(a.billNo ?? "")} ({inr(Number(a.amount) || 0)})</Badge>
                    ))}
                    {allocs.map((a, idx) => (
                      <Badge key={idx} color="amber">{String(a.billNo ?? "")} ({inr(Number(a.amount) || 0)})</Badge>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2">
                <div className="text-right font-extrabold tabular-nums">
                  {cashAmt > 0 && <div className="text-emerald-700">{inr(cashAmt)}</div>}
                  {cnAmt > 0 && <div className="text-xs text-violet-700">CN {inr(cnAmt)}</div>}
                </div>
                <button
                  type="button"
                  title="Share on WhatsApp"
                  className="rounded-lg p-1.5 text-emerald-600 hover:bg-emerald-50"
                  onClick={() => {
                    const msg = buildPaymentWhatsAppText({
                      partyName: String(name || "Party"),
                      amount: Number(item.amount) || 0,
                      date: item.date ?? item.createdAt,
                      mode: String(item.mode ?? ""),
                      reference: String(item.reference ?? ""),
                      bills: allocs.map((a) => ({ billNo: String(a.billNo ?? ""), amount: Number(a.amount) || 0 })),
                      pending: true,
                      isSupplier: isSup,
                    });
                    window.open(whatsappUrl(phone, msg), "_blank", "noopener,noreferrer");
                  }}
                >
                  <MessageCircle className="size-4" />
                </button>
                <button type="button" className="btn-primary py-1.5 text-xs" disabled={busyId === item.id} onClick={() => openReview(item)}>
                  <CheckCircle2 className="size-3.5" /> Approve
                </button>
                <button type="button" className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50" title="Reject" disabled={busyId === item.id} onClick={() => confirm("Reject this pending payment?") && decide(item, false)}>
                  <XCircle className="size-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <Modal open={!!review} onClose={() => setReview(null)} width={680} title={review ? `Approve payment · ${reviewKind === "party" ? review.partyName : review.supplierName}` : ""} subtitle="Verify deposit book & bills to clear">
        {review && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-emerald-50 p-3">
                <div className="text-xs text-emerald-700">Payment amount</div>
                <div className="text-lg font-extrabold text-emerald-800">{inr(review.amount)}</div>
              </div>
              <div className="rounded-xl bg-slate-50 p-3">
                <div className="text-xs text-muted">Mode · Date</div>
                <div className="mt-1 flex items-center gap-2">
                  <span className="shrink-0 font-bold">{review.mode}</span>
                  <DateInput value={reviewDate} onChange={(v) => v && setReviewDate(v)} required />
                </div>
                <div className="mt-1 text-[11px] font-medium text-muted">
                  Entry time: {fmtDateTime(review.createdAt ?? review.date)}
                </div>
              </div>
            </div>
            <label className="block">
              <span className="label">Vatav (bill diff ₹ — optional, shown only to Admin)</span>
              <input type="number" step="0.01" min={0} className="input" value={reviewVatav} onChange={(e) => setReviewVatav(e.target.value)} placeholder="0" />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setReviewBook("cash")} className={clsx("flex items-center justify-center gap-2 rounded-xl border p-2 text-xs font-bold", reviewBook === "cash" ? "border-emerald-400 bg-emerald-50 text-emerald-700" : "border-line text-muted")}>
                <Banknote className="size-4" /> Deposit in Cash
              </button>
              <button type="button" onClick={() => setReviewBook("bank")} className={clsx("flex items-center justify-center gap-2 rounded-xl border p-2 text-xs font-bold", reviewBook === "bank" ? "border-sky-400 bg-sky-50 text-sky-700" : "border-line text-muted")}>
                <Landmark className="size-4" /> Deposit in Bank
              </button>
            </div>
            {reviewBook === "bank" && bankAccs.length > 1 && (
              <select className="input" value={reviewBankId} onChange={(e) => setReviewBankId(e.target.value)}>
                {bankAccs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            )}
            <div>
              <div className="mb-1.5 text-xs font-extrabold text-brand-700 uppercase">Bills to clear</div>
              {reviewBills === null ? (
                <div className="shimmer h-16 rounded-lg" />
              ) : (() => {
                const open = reviewBills.filter((b) => (reviewDueMap.get(b.id)?.due ?? 0) > 0.01 || (reviewAllocs[b.id] ?? 0) > 0);
                if (!open.length) return <div className="text-xs text-muted">No open unpaid bills — will reduce balance on-account.</div>;
                return (
                  <div className="max-h-52 overflow-auto rounded-lg border border-line">
                    <table className="w-full text-xs">
                      <thead><tr className="border-b border-line bg-slate-50 text-left text-muted"><th className="px-2 py-1.5"></th><th className="px-2 py-1.5">Bill</th><th className="px-2 py-1.5">Date</th><th className="px-2 py-1.5 text-right">Due</th><th className="px-2 py-1.5 text-right">Remaining</th><th className="px-2 py-1.5 text-right">Clear ₹</th></tr></thead>
                      <tbody className="divide-y divide-slate-100">
                        {open.map((b) => {
                          const due = reviewDueMap.get(b.id)?.due ?? 0;
                          const picked = reviewAllocs[b.id] ?? 0;
                          const remaining = Math.max(0, Math.round((due - picked) * 100) / 100);
                          const isNewBill = !String(b.source ?? "").startsWith("NeoSoft");
                          return (
                            <tr key={b.id} className="transition-colors focus-within:bg-emerald-100/90">
                              <td className="px-2 py-1.5"><input type="checkbox" checked={picked > 0} onChange={() => setReviewAllocs((p) => { const n = { ...p }; if (picked > 0) delete n[b.id]; else n[b.id] = due; return n; })} className="size-3.5 accent-emerald-600" /></td>
                              <td className="px-2 py-1.5 font-bold text-brand-700">
                                <div className="flex items-center gap-1.5">
                                  <span>{reviewKind === "party" ? (b.billNo || `#${b.orderNo}`) : b.billNo}</span>
                                  {isNewBill && <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">New</span>}
                                </div>
                              </td>
                              <td className="px-2 py-1.5 text-muted">{fmtDate(b.billedAt ?? b.billDate ?? b.createdAt)}</td>
                              <td className="px-2 py-1.5 text-right text-rose-600 tabular-nums">{inr(due)}</td>
                              <td className={clsx("px-2 py-1.5 text-right font-semibold tabular-nums", remaining > 0 ? "text-amber-700" : "text-emerald-700")}>{inr(remaining)}</td>
                              <td className="px-2 py-1.5 text-right">
                                <input type="number" min={0} step="0.01" value={picked || ""} placeholder="0" onChange={(e) => setReviewAllocs((p) => ({ ...p, [b.id]: Math.max(0, Number(e.target.value) || 0) }))} className="w-24 rounded border border-line px-2 py-1 text-right font-bold tabular-nums" />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                );
              })()}
            </div>
            {reviewCns && reviewCns.some((c) => cnAvailOf(c).avail > 0.01 || (reviewCnAllocs[c.id] ?? 0) > 0) && (
              <div>
                <div className="mb-1.5 text-xs font-extrabold text-violet-700 uppercase">Credit / Debit Notes (CN Setup)</div>
                <div className="max-h-40 overflow-auto rounded-lg border border-violet-200 bg-violet-50/30">
                  <table className="w-full text-xs">
                    <thead><tr className="border-b border-violet-200 bg-violet-50 text-left text-violet-900"><th className="px-2 py-1.5"></th><th className="px-2 py-1.5">CN No</th><th className="px-2 py-1.5">Date</th><th className="px-2 py-1.5 text-right">Available</th><th className="px-2 py-1.5 text-right">Adjust ₹</th></tr></thead>
                    <tbody className="divide-y divide-violet-100">
                      {reviewCns.filter((c) => cnAvailOf(c).avail > 0.01 || (reviewCnAllocs[c.id] ?? 0) > 0).map((c) => {
                        const { avail } = cnAvailOf(c);
                        const picked = reviewCnAllocs[c.id] ?? 0;
                        return (
                          <tr key={c.id} className="bg-white transition-colors focus-within:bg-emerald-100/90">
                            <td className="px-2 py-1.5"><input type="checkbox" checked={picked > 0} onChange={() => setReviewCnAllocs((p) => { const n = { ...p }; if (picked > 0) delete n[c.id]; else n[c.id] = avail; return n; })} className="size-3.5 accent-violet-600" /></td>
                            <td className="px-2 py-1.5 font-bold text-violet-700">{c.billNo || `#${c.orderNo}`}</td>
                            <td className="px-2 py-1.5 text-muted">{fmtDate(c.billedAt ?? c.billDate ?? c.createdAt)}</td>
                            <td className="px-2 py-1.5 text-right font-semibold text-emerald-700 tabular-nums">{inr(avail)}</td>
                            <td className="px-2 py-1.5 text-right">
                              <input type="number" min={0} max={avail} step="0.01" value={picked || ""} placeholder="0" onChange={(e) => setReviewCnAllocs((p) => ({ ...p, [c.id]: Math.max(0, Math.min(avail, Number(e.target.value) || 0)) }))} className="w-24 rounded border border-line px-2 py-1 text-right font-bold tabular-nums" />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            {(() => {
              const allocSum = Math.round(Object.values(reviewAllocs).reduce((s, v) => s + (Number(v) || 0), 0) * 100) / 100;
              const cnSum = Math.round(Object.values(reviewCnAllocs).reduce((s, v) => s + (Number(v) || 0), 0) * 100) / 100;
              const revAmt = Number(review.amount) || 0;
              const vAmt = Math.max(0, Number(reviewVatav) || 0);
              return (
                <>
                  {(allocSum > 0 || cnSum > 0) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-emerald-700">
                      <span>Allocated: {inr(allocSum)} (Receipt {inr(revAmt)}{cnSum > 0 ? ` + CN ${inr(cnSum)}` : ""}{vAmt > 0 ? ` + Vatav ${inr(vAmt)}` : ""})</span>
                      {allocSum > revAmt + cnSum + 0.01 && Math.abs((allocSum - revAmt - cnSum) - vAmt) > 0.01 && (
                        <div className="flex w-full items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900">
                          <span>Bill &amp; paid amount differ by <b>{inr(allocSum - revAmt - cnSum)}</b> — Want to add in Vatav?</span>
                          <button type="button" onClick={() => setReviewVatav(String(Math.round((allocSum - revAmt - cnSum) * 100) / 100))} className="rounded-md bg-amber-600 px-2 py-0.5 font-bold text-white hover:bg-amber-700">
                            Yes, add {inr(allocSum - revAmt - cnSum)} to Vatav
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                  <div className="flex gap-2 border-t border-line pt-3">
                    <button type="button" className="btn-danger" disabled={busyId === review.id} onClick={() => decide(review, false)}>Reject</button>
                    <button
                      type="button"
                      className="btn-primary flex-1"
                      disabled={busyId === review.id}
                      onClick={() => decide(
                        review,
                        true,
                        Object.entries(reviewAllocs).filter(([, v]) => v > 0).map(([id, amount]) => ({ id, amount })),
                        reviewBook,
                        reviewBook === "bank" ? (reviewBankId || bankAccs[0]?.id) : undefined,
                        vAmt,
                        Object.entries(reviewCnAllocs).filter(([, v]) => v > 0).map(([id, amount]) => ({ id, amount })),
                        new Date((reviewDate || today()) + "T12:00:00+05:30").getTime(),
                      )}
                    >
                      <CheckCircle2 className="size-4" /> Confirm &amp; clear bills
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        )}
      </Modal>
    </Card>
  );
}

export function BillPaymentModal({
  open,
  mode,
  accountId,
  onClose,
  onDone,
}: {
  open: boolean;
  mode: "party" | "supplier";
  accountId?: string;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const accounts = useCollection("cashBankAccounts");
  const cats = useCollection("expenseCategories");
  const cashAccs = useMemo(() => (accounts.data ?? []).filter((a) => a.book === "cash" && a.active !== false), [accounts.data]);
  const bankAccs = useMemo(() => (accounts.data ?? []).filter((a) => a.book === "bank" && a.active !== false), [accounts.data]);
  const catList = useMemo(() => (cats.data ?? []).filter((c) => c.active !== false).sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || String(a.name).localeCompare(String(b.name))), [cats.data]);

  return (
    <Modal open={open} onClose={onClose} width={720} title={mode === "party" ? "Bill-wise Sale Receipt" : "Bill-wise Purchase Payment"} subtitle="Select party and allocate payment against open bills">
      {open && (
        <ExpenseEntryForm
          key={`${mode}-${accountId ?? "pick"}`}
          initialKind={mode === "party" ? "receipt" : "payment"}
          defaultAccKind={mode}
          defaultAccountId={accountId}
          cashAccs={cashAccs}
          bankAccs={bankAccs}
          cats={catList}
          onDone={(msg) => {
            onDone(msg);
            notifyChanged("bookEntries", "expenses", "parties", "suppliers", "payments", "orders", "purchases");
          }}
        />
      )}
    </Modal>
  );
}

function ExpenseEntryForm({
  initialKind,
  initialEntry,
  defaultAccKind,
  defaultAccountId,
  cashAccs,
  bankAccs,
  cats,
  onOpenCategories,
  onDone,
}: {
  initialKind: EntryModalMode;
  initialEntry?: UnifiedEntry;
  defaultAccKind?: "expense" | "party" | "supplier" | "ledger";
  defaultAccountId?: string;
  cashAccs: Doc[];
  bankAccs: Doc[];
  cats: Doc[];
  onOpenCategories?: () => void;
  onDone: (msg: string) => void;
}) {
  const parties = useCollection("parties");
  const suppliers = useCollection("suppliers");
  const ledgers = useCollection("ledgers");
  const bookEntriesQ = useCollection("bookEntries");

  const isContraInit = initialEntry?.accountGroup === "Contra";
  const [kind, setKind] = useState<EntryModalMode>(isContraInit ? "contra" : (initialEntry?.type ?? initialKind));
  const [book, setBook] = useState<Book>(initialEntry?.book ?? "cash");
  const [bankId, setBankId] = useState(() => initialEntry?.accountBookId || (bankAccs.find((a) => a.isDefault) ?? bankAccs[0])?.id || "");
  const [autoBookHint, setAutoBookHint] = useState<string | null>(null);
  const lastAutoKeyRef = useRef<string>("");
  const [contraDir, setContraDir] = useState<"cashToBank" | "bankToCash">(
    isContraInit && initialEntry?.book === "bank" ? "bankToCash" : "cashToBank",
  );
  const initAccKind: "expense" | "party" | "supplier" | "doctor" | "ledger" =
    initialEntry && !isContraInit && ["expense", "party", "supplier", "doctor", "ledger"].includes(String(initialEntry.accountKind))
      ? (initialEntry.accountKind as "expense" | "party" | "supplier" | "doctor" | "ledger")
      : (defaultAccKind ?? "expense");
  const [accKind, setAccKind] = useState<"expense" | "party" | "supplier" | "doctor" | "ledger">(initAccKind);
  const [accountId, setAccountId] = useState<string>(initialEntry && !isContraInit ? String(initialEntry.accountId ?? "") : (defaultAccountId ?? ""));
  const [accountNameInput, setAccountNameInput] = useState<string>(initialEntry?.accountKind === "ledger" && !initialEntry?.accountId ? String(initialEntry.accountName ?? "") : "");
  const [amountStr, setAmountStr] = useState<string>(initialEntry?.amount ? String(initialEntry.amount) : "");
  const [vatavStr, setVatavStr] = useState<string>(initialEntry?.vatavAmount ? String(initialEntry.vatavAmount) : "");
  const [dateStr, setDateStr] = useState<string>(initialEntry?.dateKey || today());
  const [modeVal, setModeVal] = useState<string>(initialEntry?.mode && initialEntry.mode !== "Cash" ? String(initialEntry.mode) : "UPI");
  const [chequeNo, setChequeNo] = useState<string>(String(initialEntry?.chequeNo ?? ""));
  const [paidTo, setPaidTo] = useState<string>(() => {
    if (initialEntry?.paidTo) return String(initialEntry.paidTo);
    const raw = String(initialEntry?.narration ?? "");
    return initialEntry?._fromExpenseOnly && raw.includes(" · ") ? raw.split(" · ")[0] : "";
  });
  const [narration, setNarration] = useState<string>(() => {
    const raw = String(initialEntry?.narration ?? "");
    return initialEntry?._fromExpenseOnly && raw.includes(" · ") ? raw.split(" · ").slice(1).join(" · ") : raw;
  });
  const [isAdvance, setIsAdvance] = useState(Boolean(initialEntry?.isAdvance));
  const [requireApproval, setRequireApproval] = useState(false);
  const [savedReceipt, setSavedReceipt] = useState<{
    partyName: string;
    phone: string;
    amount: number;
    dateStr: string;
    mode: string;
    reference: string;
    bills: Array<{ billNo: string; amount: number }>;
    pending: boolean;
    isSupplier: boolean;
    remainingOutstanding: number;
    msg: string;
  } | null>(null);

  const [bills, setBills] = useState<Doc[] | null>(null);
  const [cns, setCns] = useState<Doc[] | null>(null);
  const [billErr, setBillErr] = useState<string | null>(null);
  const [showAllBills, setShowAllBills] = useState(false);
  const [newestFirst, setNewestFirst] = useState(false);
  const [billSearch, setBillSearch] = useState("");
  const [billAllocs, setBillAllocs] = useState<Record<string, number>>(() => {
    const m: Record<string, number> = {};
    if (Array.isArray(initialEntry?.billAllocations)) {
      for (const a of initialEntry.billAllocations as Array<Record<string, unknown>>) {
        const bid = String(a.billId ?? "");
        const q = Number(a.amount) || 0;
        if (bid && q > 0) m[bid] = q;
      }
    }
    return m;
  });
  const [cnAllocs, setCnAllocs] = useState<Record<string, number>>(() => {
    const m: Record<string, number> = {};
    if (Array.isArray(initialEntry?.cnAllocations)) {
      for (const a of initialEntry.cnAllocations as Array<Record<string, unknown>>) {
        const cid = String(a.cnId ?? a.billId ?? "");
        const q = Number(a.amount) || 0;
        if (cid && q > 0) m[cid] = q;
      }
    }
    return m;
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const cashAccId = (cashAccs.find((a) => a.isDefault) ?? cashAccs[0])?.id;

  const prevBillAllocMap = useMemo(() => {
    const m = new Map<string, number>();
    if (Array.isArray(initialEntry?.billAllocations)) {
      for (const a of initialEntry.billAllocations as Array<Record<string, unknown>>) {
        const bid = String(a.billId ?? "");
        if (bid) m.set(bid, Number(a.amount) || 0);
      }
    }
    return m;
  }, [initialEntry]);

  const prevCnAllocMap = useMemo(() => {
    const m = new Map<string, number>();
    if (Array.isArray(initialEntry?.cnAllocations)) {
      for (const a of initialEntry.cnAllocations as Array<Record<string, unknown>>) {
        const cid = String(a.cnId ?? a.billId ?? "");
        if (cid) m.set(cid, Number(a.amount) || 0);
      }
    }
    return m;
  }, [initialEntry]);

  const selectedAccountDoc = useMemo(() => {
    if (accKind === "party") return (parties.data ?? []).find((p) => p.id === accountId);
    if (accKind === "supplier") return (suppliers.data ?? []).find((s) => s.id === accountId);
    return undefined;
  }, [accKind, accountId, parties.data, suppliers.data]);

  useEffect(() => {
    if (kind === "contra" || (accKind !== "party" && accKind !== "supplier") || !accountId) {
      setBills(null);
      setCns(null);
      setBillErr(null);
      return;
    }
    let alive = true;
    setBills(null);
    setCns(null);
    setBillErr(null);
    const nm = String(selectedAccountDoc?.name ?? "");
    const ar = String(selectedAccountDoc?.areaName ?? "");
    Promise.all([
      fetchAccountBills(accKind, accountId, nm, ar),
      fetchAvailableCNs(accKind, accountId, nm, ar).catch(() => [] as Doc[]),
    ])
      .then(([rows, cnRows]) => {
        if (!alive) return;
        setBills(rows);
        setCns(cnRows);
      })
      .catch((e: unknown) => {
        if (!alive) return;
        setBillErr(e instanceof Error ? e.message : String(e));
        setBills([]);
        setCns([]);
      });
    return () => { alive = false; };
  }, [accKind, accountId, kind, selectedAccountDoc?.name, selectedAccountDoc?.areaName]);

  useEffect(() => {
    if (initialEntry || kind === "contra" || !accountId) {
      if (!accountId) setAutoBookHint(null);
      return;
    }
    if (!bookEntriesQ.data) return;
    const autoKey = `${accKind}:${accountId}`;
    if (lastAutoKeyRef.current === autoKey) return;
    lastAutoKeyRef.current = autoKey;

    const matches = bookEntriesQ.data
      .filter((e) => String(e.accountId ?? "") === accountId && e.accountGroup !== "Contra" && (e.book === "cash" || e.book === "bank"))
      .sort((a, b) => (toDate(b.createdAt ?? b.date)?.getTime() ?? 0) - (toDate(a.createdAt ?? a.date)?.getTime() ?? 0));

    if (matches.length > 0) {
      const last = matches[0];
      const lastBook: Book = last.book === "bank" ? "bank" : "cash";
      setBook(lastBook);
      if (lastBook === "bank") {
        if (last.accountBookId) setBankId(String(last.accountBookId));
        if (last.mode && String(last.mode) !== "Cash") setModeVal(String(last.mode));
      }
      setAutoBookHint(`Auto-selected ${lastBook === "bank" ? "Bank" : "Cash"} from last entry (${fmtDate(last.date ?? last.dateKey)})`);
      return;
    }

    if (accKind === "party") {
      const pDoc = (parties.data ?? []).find((p) => p.id === accountId);
      if (pDoc?.taxCategory === "retail_bank") {
        setBook("bank");
        setAutoBookHint("Auto-selected Bank (Retail with bank Transfer party)");
        return;
      }
    }
    setAutoBookHint(null);
  }, [initialEntry, kind, accKind, accountId, bookEntriesQ.data, parties.data]);

  const opts = useMemo(() => {
    const act = (r: Doc[] | null) => (r ?? []).filter((x) => x.active !== false).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    if (accKind === "party") return act(parties.data).map((p) => ({ id: p.id, label: p.name, sub: [p.areaName, `O/S ${inr(p.outstanding)}`].filter(Boolean).join(" · ") }));
    if (accKind === "supplier") return act(suppliers.data).map((p) => ({ id: p.id, label: p.name, sub: p.outstanding < 0 ? `Advance ${inr(Math.abs(Number(p.outstanding)))}` : `Payable ${inr(p.outstanding)}` }));
    if (accKind === "expense") return cats.map((c) => ({ id: c.id, label: c.name, sub: c.altName ? String(c.altName) : undefined }));
    return act(ledgers.data).filter((l) => l.kind !== "expense").map((l) => ({ id: l.id, label: l.name, sub: l.group }));
  }, [accKind, parties.data, suppliers.data, cats, ledgers.data]);

  const effectiveDueMap = useMemo(() => {
    if (!bills) return new Map<string, { total: number; paidOther: number; due: number }>();
    const prevEntryAmt = initialEntry ? (Number(initialEntry.amount) || 0) : 0;
    const ledgerOs = selectedAccountDoc ? (Number(selectedAccountDoc.outstanding) || 0) + prevEntryAmt : undefined;
    return computeEffectiveBillDues(bills, prevBillAllocMap, ledgerOs);
  }, [bills, selectedAccountDoc, prevBillAllocMap, initialEntry]);

  const billDueOf = (b: Doc) => effectiveDueMap.get(b.id) ?? { total: Number(b.total) || 0, paidOther: 0, due: Number(b.total) || 0 };

  const syncAmountFromAllocs = (nextBills: Record<string, number>, nextCns: Record<string, number> = cnAllocs) => {
    const billSum = Object.values(nextBills).reduce((s, v) => s + (Number(v) || 0), 0);
    const cnSum = Object.values(nextCns).reduce((s, v) => s + (Number(v) || 0), 0);
    if (billSum > 0) setAmountStr(String(Math.max(0, Math.round((billSum - cnSum) * 100) / 100)));
  };

  const toggleBill = (b: Doc) => {
    const { due } = billDueOf(b);
    setBillAllocs((prev) => {
      const cur = prev[b.id] ?? 0;
      const next = { ...prev };
      if (cur > 0) delete next[b.id];
      else next[b.id] = due > 0 ? due : (Number(b.total) || 0);
      syncAmountFromAllocs(next);
      return next;
    });
  };

  const setBillAmt = (bid: string, val: number) => {
    const amt = Math.max(0, Math.round((Number(val) || 0) * 100) / 100);
    setBillAllocs((prev) => {
      const next = { ...prev };
      if (amt <= 0) delete next[bid];
      else next[bid] = amt;
      syncAmountFromAllocs(next);
      return next;
    });
  };

  const toggleCn = (c: Doc) => {
    const { avail } = cnAvailOf(c, prevCnAllocMap);
    setCnAllocs((prev) => {
      const cur = prev[c.id] ?? 0;
      const next = { ...prev };
      if (cur > 0) delete next[c.id];
      else if (avail > 0) next[c.id] = avail;
      syncAmountFromAllocs(billAllocs, next);
      return next;
    });
  };

  const setCnAmt = (cid: string, val: number, maxAvail: number) => {
    const amt = Math.max(0, Math.min(maxAvail, Math.round((Number(val) || 0) * 100) / 100));
    setCnAllocs((prev) => {
      const next = { ...prev };
      if (amt <= 0) delete next[cid];
      else next[cid] = amt;
      syncAmountFromAllocs(billAllocs, next);
      return next;
    });
  };

  const [vatavDismissedDiff, setVatavDismissedDiff] = useState<number | null>(null);
  const totalAllocated = Math.round(Object.values(billAllocs).reduce((s, v) => s + (Number(v) || 0), 0) * 100) / 100;
  const totalCnAllocated = Math.round(Object.values(cnAllocs).reduce((s, v) => s + (Number(v) || 0), 0) * 100) / 100;
  const vatavVal = Math.max(0, Number(vatavStr) || 0);
  const selectedDueTotal = useMemo(() => {
    if (!bills) return 0;
    return Math.round(
      bills
        .filter((b) => (billAllocs[b.id] ?? 0) > 0)
        .reduce((s, b) => s + billDueOf(b).due, 0) * 100,
    ) / 100;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bills, billAllocs, effectiveDueMap]);
  const billPaidDiff = useMemo(() => {
    const paidPlusCn = (Number(amountStr) || 0) + totalCnAllocated;
    const allocDiff = Math.round((totalAllocated - paidPlusCn) * 100) / 100;
    if (allocDiff > 0.01) return allocDiff;
    const partialDiff = Math.round((selectedDueTotal - paidPlusCn) * 100) / 100;
    return partialDiff > 0.01 && totalAllocated > 0 ? partialDiff : 0;
  }, [amountStr, totalCnAllocated, totalAllocated, selectedDueTotal]);

  const autoAllocateOldest = () => {
    let rem = Math.max(0, (Number(amountStr) || 0) + totalCnAllocated + vatavVal);
    if (!(rem > 0) || !bills?.length) return;
    const next: Record<string, number> = {};
    for (const b of bills) {
      if (rem <= 0) break;
      const { due } = billDueOf(b);
      if (due <= 0) continue;
      const q = Math.min(due, Math.round(rem * 100) / 100);
      if (q > 0) {
        next[b.id] = q;
        rem = Math.round((rem - q) * 100) / 100;
      }
    }
    setBillAllocs(next);
  };

  const submit = async () => {
    const amount = Math.max(0, Number(amountStr) || 0);
    if (!(amount > 0) && totalCnAllocated <= 0) return setErr("Enter a positive amount or select a CN to adjust.");
    if (kind !== "contra" && accKind !== "doctor" && !accountId && !(accKind === "ledger" && accountNameInput.trim())) {
      return setErr(accKind === "expense" ? "Select an expense category." : "Select the account.");
    }
    let effectiveVatav = vatavVal;
    if ((accKind === "party" || accKind === "supplier") && totalAllocated > amount + effectiveVatav + totalCnAllocated + 0.01) {
      const missingDiff = Math.round((totalAllocated - amount - totalCnAllocated) * 100) / 100;
      if (confirm(`Bill amount (${inr(totalAllocated)}) and paid amount (${inr(amount + totalCnAllocated)}) differ by ${inr(missingDiff)}.\n\nWant to add ${inr(missingDiff)} in Vatav?`)) {
        effectiveVatav = missingDiff;
        setVatavStr(String(missingDiff));
      } else {
        return setErr(`Bill allocations (${inr(totalAllocated)}) exceed Cash/Bank (${inr(amount)}) + CN (${inr(totalCnAllocated)}) + Vatav (${inr(effectiveVatav)}).`);
      }
    }
    setBusy(true);
    setErr(null);
    try {
      const isContra = kind === "contra";
      const targetBook: Book = isContra ? (contraDir === "cashToBank" ? "cash" : "bank") : book;
      const selectedAccId = targetBook === "cash" ? cashAccId : (bankId || bankAccs[0]?.id);
      const otherBookId = isContra ? (targetBook === "cash" ? (bankId || bankAccs[0]?.id) : cashAccId) : undefined;
      const dateMs = new Date((dateStr || today()) + "T12:00:00+05:30").getTime();

      if (initialEntry?._fromExpenseOnly) {
        const cat = cats.find((c) => c.id === accountId);
        await updateDoc(doc(db, "expenses", initialEntry.id), {
          type: kind === "receipt" ? "in" : "out",
          amount,
          categoryId: accountId,
          categoryName: cat?.name ?? initialEntry.accountName ?? "",
          date: Timestamp.fromMillis(dateMs),
          monthKey: (dateStr || today()).slice(0, 7),
          mode: targetBook === "cash" ? "Cash" : (modeVal || "Bank"),
          paidTo: paidTo.trim(),
          note: narration.trim(),
        });
        onDone(`Expense of ${inr(amount)} updated`);
        return;
      }

      const payload = {
        ...(initialEntry ? { id: initialEntry.id } : {}),
        book: targetBook,
        accountBookId: selectedAccId,
        otherBookId,
        contra: isContra,
        type: isContra ? "payment" : kind,
        amount,
        date: dateMs,
        accountKind: accKind,
        accountId,
        accountName: accountNameInput.trim(),
        mode: targetBook === "cash" ? "Cash" : (modeVal || "Bank"),
        chequeNo: targetBook === "bank" ? chequeNo.trim() : "",
        narration: narration.trim(),
        paidTo: paidTo.trim(),
        vatavAmount: effectiveVatav,
        ...(accKind === "supplier" && kind === "payment" && isAdvance ? { isAdvance: true } : {}),
        ...(!initialEntry && (accKind === "party" || accKind === "supplier") ? { requireApproval } : {}),
        ...(accKind === "party" || accKind === "supplier"
          ? {
              billAllocations: (accKind === "supplier" && isAdvance) ? [] : Object.entries(billAllocs).filter(([, v]) => v > 0).map(([id, amt]) => ({ id, amount: amt })),
              cnAllocations: (accKind === "supplier" && isAdvance) ? [] : Object.entries(cnAllocs).filter(([, v]) => v > 0).map(([id, amt]) => ({ id, amount: amt })),
            }
          : {}),
      };

      await api(initialEntry ? "updateBookEntry" : "postBookEntry", payload);
      const doneMsg = isContra
        ? `Transfer of ${inr(amount)} ${initialEntry ? "updated" : "posted"}`
        : !initialEntry && (accKind === "party" || accKind === "supplier") && requireApproval
          ? `${accKind === "party" ? "Receipt" : "Payment"} of ${inr(amount)} submitted for approval`
          : `${targetBook === "cash" ? "Cash" : "Bank"} ${kind === "receipt" ? "receipt" : "expense"} of ${inr(amount)} ${initialEntry ? "updated" : "saved"}`;

      if (!isContra && (accKind === "party" || accKind === "supplier")) {
        const billMapById = new Map((bills ?? []).map((b) => [b.id, b]));
        const settledBills = Object.entries(billAllocs)
          .filter(([, v]) => v > 0)
          .map(([id, v]) => {
            const b = billMapById.get(id);
            const billNo = accKind === "party" ? (String(b?.billNo || `#${b?.orderNo ?? id}`)) : String(b?.billNo ?? id);
            return { billNo, amount: v };
          });
        const curOs = Number(selectedAccountDoc?.outstanding) || 0;
        const deltaOs = requireApproval ? 0 : (initialEntry ? (Number(initialEntry.amount) || 0) - amount : -amount);
        setSavedReceipt({
          partyName: String(selectedAccountDoc?.name ?? "Party"),
          phone: String(selectedAccountDoc?.mobile ?? ""),
          amount,
          dateStr,
          mode: targetBook === "cash" ? "Cash" : (modeVal || "Bank"),
          reference: chequeNo.trim() || narration.trim(),
          bills: settledBills,
          pending: !initialEntry && requireApproval,
          isSupplier: accKind === "supplier",
          remainingOutstanding: Math.max(0, curOs + deltaOs),
          msg: doneMsg,
        });
        setBusy(false);
        return;
      }

      onDone(doneMsg);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const visibleBills = useMemo(() => {
    if (!bills) return [];
    const q = billSearch.trim().toLowerCase();
    const list = bills.filter((b) => {
      if (!showAllBills && !(billDueOf(b).due > 0.01 || (billAllocs[b.id] ?? 0) > 0)) return false;
      if (!q) return true;
      const label = String(b.billNo || (b.orderNo ? `#${b.orderNo}` : "")).toLowerCase();
      return label.includes(q);
    });
    return newestFirst ? [...list].reverse() : list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bills, showAllBills, newestFirst, billSearch, billAllocs, effectiveDueMap]);

  if (savedReceipt) {
    const waText = buildPaymentWhatsAppText({
      partyName: savedReceipt.partyName,
      amount: savedReceipt.amount,
      date: savedReceipt.dateStr,
      mode: savedReceipt.mode,
      reference: savedReceipt.reference,
      bills: savedReceipt.bills,
      pending: savedReceipt.pending,
      isSupplier: savedReceipt.isSupplier,
      remainingOutstanding: savedReceipt.remainingOutstanding,
    });
    return (
      <div className="space-y-4 py-2">
        <div className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
          <div className="grid size-11 place-items-center rounded-xl bg-emerald-500 text-white">
            <CheckCircle2 className="size-6" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-extrabold text-ink">{savedReceipt.msg}</div>
            <div className="text-xs text-muted">
              {savedReceipt.partyName} · {savedReceipt.mode} · {fmtDate(savedReceipt.dateStr)}
            </div>
          </div>
        </div>
        {savedReceipt.bills.length > 0 && (
          <div className="rounded-xl border border-line bg-slate-50 p-3 text-xs">
            <div className="mb-1 font-bold text-muted uppercase">Bills ({savedReceipt.bills.length})</div>
            <div className="flex flex-wrap gap-1.5">
              {savedReceipt.bills.map((b, idx) => (
                <Badge key={idx} color={savedReceipt.pending ? "amber" : "green"}>{b.billNo} ({inr(b.amount)})</Badge>
              ))}
            </div>
          </div>
        )}
        <div className="flex gap-2 pt-1">
          <button
            type="button"
            className="btn flex-1 bg-emerald-600 text-white hover:bg-emerald-700"
            onClick={() => window.open(whatsappUrl(savedReceipt.phone, waText), "_blank", "noopener,noreferrer")}
          >
            <MessageCircle className="size-4" /> Share on WhatsApp
          </button>
          <button type="button" className="btn-primary" onClick={() => onDone(savedReceipt.msg)}>
            Done
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="grid grid-cols-2 gap-3">
      {/* Entry type */}
      <div className="col-span-2 grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
        {([["payment", "− Expense / Paid"], ["receipt", "+ Receipt"], ["contra", "Cash ↔ Bank"]] as const).map(([k, l]) => (
          <button type="button" key={k} disabled={!!initialEntry && (initialEntry.accountGroup === "Contra") !== (k === "contra")} onClick={() => setKind(k)} className={clsx("rounded-lg py-1.5 text-xs font-bold transition", kind === k ? "bg-white text-brand-700 shadow" : "text-muted")}>{l}</button>
        ))}
      </div>

      {kind === "contra" ? (
        <div className="col-span-2 space-y-2">
          <span className="label">Transfer direction</span>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setContraDir("cashToBank")}
              className={clsx("flex items-center justify-center gap-2 rounded-xl border p-2.5 text-xs font-bold transition", contraDir === "cashToBank" ? "border-brand-400 bg-brand-50 text-brand-700" : "border-line hover:bg-slate-50")}>
              <Banknote className="size-4" /> Cash → Bank (Deposit)
            </button>
            <button type="button" onClick={() => setContraDir("bankToCash")}
              className={clsx("flex items-center justify-center gap-2 rounded-xl border p-2.5 text-xs font-bold transition", contraDir === "bankToCash" ? "border-brand-400 bg-brand-50 text-brand-700" : "border-line hover:bg-slate-50")}>
              <Landmark className="size-4" /> Bank → Cash (Withdraw)
            </button>
          </div>
          {bankAccs.length > 1 && (
            <label className="block"><span className="label">Bank account</span>
              <select className="input" value={bankId} onChange={(e) => setBankId(e.target.value)}>
                {bankAccs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
          )}
        </div>
      ) : (
        <>
          <div className="col-span-2">
            <span className="label">{kind === "receipt" ? "Received in (Cash or Bank) *" : "Paid from (Cash or Bank) *"}</span>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => { setBook("cash"); setAutoBookHint(null); }}
                className={clsx("flex items-center justify-center gap-2 rounded-xl border p-2.5 text-sm font-bold transition", book === "cash" ? "border-emerald-400 bg-emerald-50 text-emerald-700 shadow-sm" : "border-line text-muted hover:bg-slate-50")}>
                <Banknote className="size-4" /> Cash
              </button>
              <button type="button" onClick={() => { setBook("bank"); setAutoBookHint(null); }}
                className={clsx("flex items-center justify-center gap-2 rounded-xl border p-2.5 text-sm font-bold transition", book === "bank" ? "border-sky-400 bg-sky-50 text-sky-700 shadow-sm" : "border-line text-muted hover:bg-slate-50")}>
                <Landmark className="size-4" /> Bank
              </button>
            </div>
            {autoBookHint && (
              <div className="mt-1 text-[11px] font-semibold text-sky-700">{autoBookHint}</div>
            )}
          </div>

          {book === "bank" && bankAccs.length > 1 && (
            <label className="col-span-2"><span className="label">Bank account</span>
              <select className="input" value={bankId} onChange={(e) => setBankId(e.target.value)}>
                {bankAccs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
          )}

          {/* Account / Category type */}
          {accKind === "doctor" ? (
            <div className="col-span-2 rounded-xl border border-violet-200 bg-violet-50/70 px-3 py-2 text-xs">
              <div className="font-bold text-violet-900">
                {String(initialEntry?.accountName || "Doctor Reward / Advance")}
              </div>
              <div className="text-violet-700">
                {paidTo || String(initialEntry?.paidTo || "Linked to Doctor Reward ledger")}
              </div>
            </div>
          ) : (
            <>
              <div className="col-span-2">
                <div className="mb-1 flex items-center justify-between">
                  <span className="label mb-0">Category / Account</span>
                  {accKind === "expense" && onOpenCategories && (
                    <button type="button" className="text-[11px] font-bold text-brand-700 underline" onClick={onOpenCategories}>+ Manage categories</button>
                  )}
                </div>
                <div className="grid grid-cols-4 gap-1 rounded-xl bg-slate-100 p-1">
                  {([["expense", "Expense cat."], ["party", "Sale party"], ["supplier", "Purchase party"], ["ledger", "Other ledger"]] as const).map(([k, l]) => (
                    <button
                      type="button"
                      key={k}
                      onClick={() => {
                        setAccKind(k);
                        setAccountId("");
                        setBillAllocs({});
                        if (!initialEntry && k === "party") setKind("receipt");
                        if (!initialEntry && k === "supplier") setKind("payment");
                      }}
                      className={clsx("rounded-lg py-1.5 text-xs font-bold", accKind === k ? "bg-white text-brand-700 shadow" : "text-muted")}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </div>

              <div className="col-span-2">
                <SearchSelect
                  options={opts}
                  value={accountId}
                  onChange={(v) => { setAccountId(v); setBillAllocs({}); setCnAllocs({}); setIsAdvance(false); setBillSearch(""); }}
                  placeholder={accKind === "expense" ? "Select expense category…" : accKind === "party" ? "Search sale party…" : accKind === "supplier" ? "Search purchase party…" : "Search ledger…"}
                />
                {accKind === "ledger" && !accountId && <input value={accountNameInput} onChange={(e) => setAccountNameInput(e.target.value)} className="input mt-2" placeholder="…or type an account name" />}
              </div>
            </>
          )}

          {accKind === "supplier" && kind === "payment" && accountId && (
            <label className="col-span-2 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs font-semibold text-emerald-900">
              <input
                type="checkbox"
                checked={isAdvance}
                onChange={(e) => {
                  const next = e.target.checked;
                  setIsAdvance(next);
                  if (next) setBillAllocs({});
                }}
                className="size-4 accent-emerald-600"
              />
              Advance Payment (keep unallocated &amp; adjust when future Purchase Bill arrives)
            </label>
          )}

          {/* Bill-wise allocation for Sale Party & Purchase Party */}
          {(accKind === "party" || accKind === "supplier") && accountId && !isAdvance && (
            <div className="col-span-2 rounded-xl border border-line bg-slate-50/70 p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-extrabold tracking-wide text-brand-700 uppercase">
                  <ReceiptText className="size-3.5" /> Bill-wise {accKind === "party" ? "sale bills" : "purchase bills"}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {bills && bills.length > 4 && (
                    <input
                      value={billSearch}
                      onChange={(e) => setBillSearch(e.target.value)}
                      placeholder="Filter bill no…"
                      className="h-7 w-28 rounded-lg border border-line bg-white px-2 text-[11px] outline-none focus:border-brand-400"
                    />
                  )}
                  {bills && bills.length > 1 && (
                    <button type="button" onClick={() => setNewestFirst((n) => !n)} className="text-[11px] font-semibold text-muted underline">
                      {newestFirst ? "Newest first" : "Oldest first"}
                    </button>
                  )}
                  {bills && bills.length > 0 && (
                    <button type="button" onClick={() => setShowAllBills((s) => !s)} className="text-[11px] font-semibold text-muted underline">
                      {showAllBills ? "Unpaid only" : `Show all (${bills.length})`}
                    </button>
                  )}
                  {Number(amountStr) > 0 && bills && bills.length > 0 && (
                    <button type="button" onClick={autoAllocateOldest} className="rounded-lg border border-brand-200 bg-white px-2 py-1 text-[11px] font-bold text-brand-700 hover:bg-brand-50">
                      Auto-allocate oldest
                    </button>
                  )}
                </div>
              </div>
              {billErr && <div className="mb-2 rounded-lg bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700">{billErr}</div>}
              {bills === null ? (
                <div className="shimmer h-14 rounded-lg" />
              ) : visibleBills.length === 0 ? (
                <div className="text-xs text-muted">No unpaid {accKind === "party" ? "sale" : "purchase"} bills — entry will be recorded on account.</div>
              ) : (
                <div className="max-h-52 overflow-auto rounded-lg border border-line bg-white">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-line bg-slate-50 text-left text-muted">
                        <th className="px-2 py-1.5" title="Settle all open bills">
                          <input
                            type="checkbox"
                            checked={visibleBills.length > 0 && visibleBills.every((b) => (billAllocs[b.id] ?? 0) > 0)}
                            onChange={(e) => {
                              if (e.target.checked) {
                                const allNext: Record<string, number> = {};
                                visibleBills.forEach((b) => {
                                  const d = billDueOf(b).due;
                                  if (d > 0) allNext[b.id] = d;
                                });
                                setBillAllocs(allNext);
                                syncAmountFromAllocs(allNext);
                              } else {
                                setBillAllocs({});
                              }
                            }}
                            className="size-3.5 accent-emerald-600"
                          />
                        </th>
                        <th className="px-2 py-1.5">Settle Bill</th>
                        <th className="px-2 py-1.5">Date</th>
                        <th className="px-2 py-1.5 text-right">Bill Amt</th>
                        <th className="px-2 py-1.5 text-right">Due</th>
                        <th className="px-2 py-1.5 text-right">Remaining</th>
                        <th className="px-2 py-1.5 text-right">Pay / Recv ₹</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {visibleBills.map((b) => {
                        const { total, due } = billDueOf(b);
                        const picked = billAllocs[b.id] ?? 0;
                        const remaining = Math.max(0, Math.round((due - picked) * 100) / 100);
                        return (
                          <tr key={b.id} className={clsx("transition-colors focus-within:bg-emerald-100/90", picked > 0 && "bg-brand-50/40")}>
                            <td className="px-2 py-1.5">
                              <input type="checkbox" checked={picked > 0} onChange={() => toggleBill(b)} className="size-3.5 accent-emerald-600" />
                            </td>
                            <td className="px-2 py-1.5 font-bold text-brand-700">
                              <div className="flex items-center gap-1.5">
                                <span>{accKind === "party" ? (b.billNo || `#${b.orderNo}`) : b.billNo}</span>
                                {!String(b.source ?? "").startsWith("NeoSoft") && <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">New</span>}
                              </div>
                            </td>
                            <td className="px-2 py-1.5 text-muted">{fmtDate(b.billedAt ?? b.billDate ?? b.createdAt)}</td>
                            <td className="px-2 py-1.5 text-right tabular-nums">{inr(total)}</td>
                            <td className="px-2 py-1.5 text-right font-semibold text-rose-600 tabular-nums">{inr(due)}</td>
                            <td className={clsx("px-2 py-1.5 text-right font-semibold tabular-nums", remaining > 0 ? "text-amber-700" : "text-emerald-700")}>{inr(remaining)}</td>
                            <td className="px-2 py-1.5 text-right">
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                value={picked || ""}
                                placeholder="0"
                                onChange={(e) => setBillAmt(b.id, Number(e.target.value))}
                                className="w-24 rounded border border-line px-2 py-1 text-right font-bold tabular-nums outline-none focus:border-brand-400"
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {(totalAllocated > 0 || totalCnAllocated > 0) && (
                <div className="mt-1.5 space-y-1.5 text-[11px] font-semibold text-emerald-700">
                  <div>
                    Settled: {inr(totalAllocated)}
                    {totalCnAllocated > 0 && <span className="text-violet-700"> · CN Adjusted: {inr(totalCnAllocated)}</span>}
                    {vatavVal > 0 && <span className="text-amber-700"> · Vatav: {inr(vatavVal)}</span>}
                    {(Number(amountStr) || 0) + totalCnAllocated > totalAllocated + 0.01 && <span className="text-muted"> · On-account: {inr((Number(amountStr) || 0) + totalCnAllocated - totalAllocated)}</span>}
                  </div>
                  {billPaidDiff > 0.01 && Math.abs(billPaidDiff - vatavVal) > 0.01 && vatavDismissedDiff !== billPaidDiff && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-amber-900">
                      <span>Bill amount &amp; paid amount differ by <b>{inr(billPaidDiff)}</b> — Want to add in Vatav?</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setVatavStr(String(billPaidDiff));
                            // Also ensure picked allocations cover full selected due if user entered partial pay
                            if (selectedDueTotal > totalAllocated + 0.01) {
                              const next: Record<string, number> = { ...billAllocs };
                              for (const b of bills ?? []) {
                                if ((next[b.id] ?? 0) > 0) next[b.id] = billDueOf(b).due;
                              }
                              setBillAllocs(next);
                            }
                          }}
                          className="rounded-md bg-amber-600 px-2 py-0.5 font-bold text-white hover:bg-amber-700"
                        >
                          Yes, add {inr(billPaidDiff)} to Vatav
                        </button>
                        <button
                          type="button"
                          onClick={() => setVatavDismissedDiff(billPaidDiff)}
                          className="rounded-md border border-amber-300 bg-white px-2 py-0.5 font-semibold text-amber-800 hover:bg-amber-100"
                        >
                          Keep partial
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Open Credit / Debit Notes (Manual CN Setup) */}
              {cns && cns.some((c) => cnAvailOf(c, prevCnAllocMap).avail > 0.01 || (cnAllocs[c.id] ?? 0) > 0) && (
                <div className="mt-2.5 border-t border-line pt-2.5">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] font-extrabold tracking-wide text-violet-700 uppercase">
                    <span>{accKind === "party" ? "Credit Notes · Sale Return (CN Setup)" : "Debit Notes · Purchase Return (CN Setup)"}</span>
                    {totalCnAllocated > 0 && <span className="font-bold">Adjusted: {inr(totalCnAllocated)}</span>}
                  </div>
                  <div className="max-h-40 overflow-auto rounded-lg border border-violet-200 bg-white">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-violet-100 bg-violet-50/70 text-left text-violet-900">
                          <th className="px-2 py-1"></th>
                          <th className="px-2 py-1">CN No</th>
                          <th className="px-2 py-1">Date</th>
                          <th className="px-2 py-1">Type</th>
                          <th className="px-2 py-1 text-right">CN Bal</th>
                          <th className="px-2 py-1 text-right">Adjust ₹</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-violet-50">
                        {cns.filter((c) => cnAvailOf(c, prevCnAllocMap).avail > 0.01 || (cnAllocs[c.id] ?? 0) > 0).map((c) => {
                          const { avail } = cnAvailOf(c, prevCnAllocMap);
                          const picked = cnAllocs[c.id] ?? 0;
                          return (
                            <tr key={c.id} className={clsx("transition-colors focus-within:bg-emerald-100/90", picked > 0 && "bg-violet-50/50")}>
                              <td className="px-2 py-1"><input type="checkbox" checked={picked > 0} onChange={() => toggleCn(c)} className="size-3.5 accent-violet-600" /></td>
                              <td className="px-2 py-1 font-bold text-violet-700">{c.billNo || `#${c.orderNo}`}</td>
                              <td className="px-2 py-1 text-muted">{fmtDate(c.billedAt ?? c.billDate ?? c.createdAt)}</td>
                              <td className="px-2 py-1 capitalize text-muted">{c.returnType || "return"}</td>
                              <td className="px-2 py-1 text-right font-semibold text-emerald-700 tabular-nums">{inr(avail)}</td>
                              <td className="px-2 py-1 text-right">
                                <input
                                  type="number"
                                  min={0}
                                  max={avail}
                                  step="0.01"
                                  value={picked || ""}
                                  placeholder="0"
                                  onChange={(e) => setCnAmt(c.id, Number(e.target.value), avail)}
                                  className="w-24 rounded border border-line px-2 py-1 text-right font-bold tabular-nums outline-none focus:border-violet-400"
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      <label>
        <span className="label">{totalCnAllocated > 0 ? "Cash / Bank Amount ₹ (0 if full CN)" : "Amount ₹ *"}</span>
        <input type="number" step="0.01" min={totalCnAllocated > 0 ? 0 : 0.01} required={totalCnAllocated <= 0} value={amountStr} onChange={(e) => setAmountStr(e.target.value)} className="input text-lg font-bold" autoFocus={!initialEntry} />
      </label>
      <label><span className="label">Date</span><DateInput value={dateStr} onChange={(v) => v && setDateStr(v)} required /></label>
      {kind !== "contra" && (
        <label className="col-span-2">
          <span className="label">Vatav / Bill Difference ₹ <span className="font-normal text-muted">(shown in Vatav section only — does not reduce Cash/Bank balance)</span></span>
          <input type="number" step="0.01" min={0} value={vatavStr} onChange={(e) => setVatavStr(e.target.value)} placeholder="0" className="input" />
        </label>
      )}

      {book === "bank" && kind !== "contra" && (
        <>
          <label><span className="label">Bank mode</span><select value={modeVal} onChange={(e) => setModeVal(e.target.value)} className="input">{["UPI", "NEFT", "RTGS", "IMPS", "Cheque", "Bank"].map((m) => <option key={m}>{m}</option>)}</select></label>
          <label><span className="label">Cheque / UTR no.</span><input value={chequeNo} onChange={(e) => setChequeNo(e.target.value)} className="input" /></label>
        </>
      )}
      {accKind === "expense" && kind !== "contra" && (
        <label className="col-span-2"><span className="label">{kind === "receipt" ? "Received from" : "Paid to"}</span><input value={paidTo} onChange={(e) => setPaidTo(e.target.value)} className="input" /></label>
      )}
      <label className="col-span-2"><span className="label">Note / Narration</span><input value={narration} onChange={(e) => setNarration(e.target.value)} className="input" /></label>
      {!initialEntry && (accKind === "party" || accKind === "supplier") && kind !== "contra" && (
        <label className="col-span-2 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs font-semibold text-amber-900">
          <input type="checkbox" checked={requireApproval} onChange={(e) => setRequireApproval(e.target.checked)} className="size-4 accent-amber-600" />
          Require admin approval before clearing bills &amp; balance (hold as pending)
        </label>
      )}

      {err && <div className="col-span-2 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</div>}
      <motion.button whileTap={{ scale: 0.98 }} disabled={busy} className={clsx("btn col-span-2 text-white", kind === "receipt" ? "bg-emerald-500" : kind === "payment" ? "bg-rose-500" : "bg-sky-500")}>
        {busy ? <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : kind === "contra" ? <ArrowLeftRight className="size-4" /> : kind === "receipt" ? <Plus className="size-4" /> : <Minus className="size-4" />}
        {initialEntry ? "Save changes" : kind === "contra" ? "Post transfer" : `Save ${book} ${kind === "receipt" ? "receipt" : "expense"}`}
      </motion.button>
    </form>
  );
}

// =========================================================== Salesman targets
interface TRow { mrId: string; mrName: string; target: number; achieved: number; bills: number; pct: number }

export function Targets() {
  const [month, setMonth] = useState(thisMonth());
  const [res, setRes] = useState<{ rows: TRow[]; target: number; achieved: number; pct: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    setRes(null); setEdits({});
    api<typeof res>("getTargets", { month }).then(setRes).catch((e) => setErr(e.message));
  }, [month, tick]);

  const saveAll = async (vals: Record<string, number>) => {
    await Promise.all(Object.entries(vals).map(([mrId, amount]) => {
      const r = res?.rows.find((x) => x.mrId === mrId);
      return setDoc(doc(db, "targets", `${mrId}_${month}`), { mrId, mrName: r?.mrName ?? "", monthKey: month, amount, updatedAt: serverTimestamp() }, { merge: true });
    }));
    setToast(`Targets saved for ${monthName(month)}`);
    setTick((t) => t + 1);
  };
  const copyLast = async () => {
    const prev = shiftMonth(month, -1);
    const vals: Record<string, number> = {};
    await Promise.all((res?.rows ?? []).map(async (r) => { const d = await getDoc(doc(db, "targets", `${r.mrId}_${prev}`)); if (d.exists()) vals[r.mrId] = Number(d.data().amount) || 0; }));
    if (!Object.keys(vals).length) return setToast("No targets in the previous month");
    await saveAll(vals);
  };
  const dirty = Object.keys(edits).length > 0;

  return (
    <>
      <PageHeader title="Sales Targets" icon={Target} tone="emerald" subtitle="Admin sets a monthly target amount per salesman — achievement = billed sales"
        actions={<>
          <button className="btn-ghost" onClick={copyLast}><Copy className="size-4" /> Copy last month</button>
          <button className="btn-primary" disabled={!dirty} onClick={() => saveAll(Object.fromEntries(Object.entries(edits).map(([k, v]) => [k, Number(v) || 0])))}><Save className="size-4" /> Save targets</button>
        </>} />
      <div className="mb-5 flex flex-wrap items-center gap-3"><MonthPicker value={month} onChange={setMonth} /><span className="text-sm text-muted">{monthName(month)}</span></div>
      {err && <ErrorBox error={err} />}
      {!res ? <div className="shimmer h-80 rounded-2xl" /> : (
        <>
          <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            <StatCard label="Total target" value={res.target} money icon={Target} tone="emerald" />
            <StatCard label="Achieved" value={res.achieved} money icon={ArrowDownCircle} tone="sky" delay={0.05} />
            <StatCard label="Achievement %" value={Math.round(res.pct)} icon={Target} tone="violet" delay={0.1} />
            <StatCard label="Salesmen on target" value={res.rows.filter((r) => r.target > 0 && r.achieved >= r.target).length} icon={Target} tone="amber" delay={0.15} />
          </div>
          <ChartCard title="Target vs achieved" subtitle={monthName(month)} className="mb-5">
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={res.rows.filter((r) => r.target || r.achieved)}>
                <CartesianGrid strokeDasharray="4 4" stroke="#eef2f7" vertical={false} />
                <XAxis dataKey="mrName" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => inrShort(v)} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={84} />
                <Tooltip formatter={(v) => inr(v as number)} contentStyle={{ borderRadius: 12 }} /><Legend />
                <Bar dataKey="target" name="Target" fill="#cbd5e1" radius={[6, 6, 0, 0]} />
                <Bar dataKey="achieved" name="Achieved" fill="#10b981" radius={[6, 6, 0, 0]} animationDuration={1100} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
          <Card className="divide-y divide-slate-100">
            {res.rows.map((r, i) => {
              const pct = r.target ? Math.min(100, (r.achieved / r.target) * 100) : 0;
              return (
                <motion.div key={r.mrId} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.03 }} className="flex flex-wrap items-center gap-4 px-5 py-4">
                  <div className="w-40"><div className="font-bold">{r.mrName}</div><div className="text-xs text-muted">{r.bills} bills</div></div>
                  <div className="min-w-48 flex-1">
                    <div className="mb-1 flex justify-between text-xs"><span className="font-semibold">{inr(r.achieved)}</span><span className={clsx("font-bold", r.pct >= 100 ? "text-emerald-600" : r.pct >= 60 ? "text-amber-600" : "text-rose-600")}>{r.target ? `${r.pct.toFixed(0)}%` : "no target"}</span></div>
                    <div className="h-2.5 overflow-hidden rounded-full bg-slate-100"><motion.div className={clsx("h-full rounded-full bg-gradient-to-r", r.pct >= 100 ? "from-emerald-400 to-emerald-600" : "from-sky-400 to-emerald-500")} initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.9, delay: i * 0.03 }} /></div>
                  </div>
                  <label className="flex items-center gap-2 text-sm"><span className="text-muted">Target ₹</span>
                    <input type="number" min={0} step={1000} value={edits[r.mrId] ?? (r.target || "")} placeholder="0" onChange={(e) => setEdits((x) => ({ ...x, [r.mrId]: e.target.value }))}
                      className={clsx("w-36 rounded-xl border px-3 py-2 text-right font-bold tabular-nums outline-none focus:border-brand-400", edits[r.mrId] !== undefined ? "border-amber-300 bg-amber-50" : "border-line")} />
                  </label>
                </motion.div>
              );
            })}
          </Card>
        </>
      )}
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

// =========================================================== Invoice settings & Purchase Companies
interface PurchaseCompany {
  id: string;
  name: string;
  poFormat?: "simple" | "detailed";
  gstNo?: string;
  dlNo?: string;
  phone?: string;
  email?: string;
  address?: string;
  active?: boolean;
}
const defaultPoFormatOf = (name: string, fmt?: string): "simple" | "detailed" =>
  fmt === "simple" || fmt === "detailed" ? fmt : (/effi/i.test(name) ? "simple" : "detailed");

export function Settings() {
  const [s, setS] = useState<Record<string, string | number | undefined> | null>(null);
  const [companies, setCompanies] = useState<PurchaseCompany[] | null>(null);
  const [coModal, setCoModal] = useState<PurchaseCompany | null | undefined>(undefined);
  const [coFormat, setCoFormat] = useState<"simple" | "detailed">("detailed");
  const [coFormatManual, setCoFormatManual] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    getDoc(doc(db, "settings", "invoice")).then((d) => setS(d.data() ?? {}));
    getDoc(doc(db, "settings", "purchaseCompanies")).then((d) => {
      const list = d.data()?.items;
      setCompanies(Array.isArray(list) ? (list as PurchaseCompany[]) : []);
    });
  }, []);

  const save = async (f: FormData) => {
    const data = Object.fromEntries([...f.entries()].map(([k, v]) => [k, k === "interestPct" ? Number(v) || 0 : String(v).trim()]));
    await setDoc(doc(db, "settings", "invoice"), { ...data, updatedAt: serverTimestamp() }, { merge: true });
    setToast("Invoice settings saved");
  };

  const persistCompanies = async (next: PurchaseCompany[], msg: string) => {
    await setDoc(doc(db, "settings", "purchaseCompanies"), { items: next, updatedAt: serverTimestamp() }, { merge: true });
    setCompanies(next);
    notifyChanged("settings");
    setToast(msg);
  };

  const saveCompany = async (f: FormData) => {
    const name = String(f.get("name") ?? "").trim();
    if (!name) return;
    const item: PurchaseCompany = {
      id: coModal?.id || `pc_${Date.now().toString(36)}`,
      name,
      poFormat: defaultPoFormatOf(name, String(f.get("poFormat") ?? coFormat)),
      gstNo: String(f.get("gstNo") ?? "").trim().toUpperCase(),
      dlNo: String(f.get("dlNo") ?? "").trim(),
      phone: String(f.get("phone") ?? "").trim(),
      email: String(f.get("email") ?? "").trim(),
      address: String(f.get("address") ?? "").trim(),
      active: coModal ? coModal.active !== false : true,
    };
    const cur = companies ?? [];
    const next = coModal?.id ? cur.map((c) => (c.id === coModal.id ? item : c)) : [...cur, item];
    await persistCompanies(next, coModal?.id ? "Purchase company updated" : "Purchase company added");
    setCoModal(undefined);
  };

  const F = ([k, l, span]: [string, string, number?]) => <label key={k} className={span === 2 ? "sm:col-span-2" : ""}><span className="label">{l}</span><input name={k} defaultValue={s?.[k] ?? ""} className="input" /></label>;
  return (
    <>
      <PageHeader title="Invoice & PO Settings" icon={Settings2} tone="slate" subtitle="Company header, bank details, terms and purchase companies for Purchase Orders" />
      <div className="space-y-5">
        {!s ? <div className="shimmer h-96 rounded-2xl" /> : (
          <Card className="p-6">
            <h2 className="mb-3 text-sm font-extrabold tracking-wide text-ink uppercase">Sales Invoice Header &amp; Bank Details</h2>
            <form onSubmit={(e) => { e.preventDefault(); save(new FormData(e.currentTarget)); }} className="grid gap-4 sm:grid-cols-2">
              {([["companyName", "Company name", 2], ["tagline", "Tagline"], ["phone", "Phone"], ["address", "Address", 2], ["email", "Email"], ["gstNo", "GSTIN"], ["stateCode", "State code"], ["dlNo", "Drug licence no(s)."],
                ["bankName", "Bank name"], ["bankAccount", "Account no."], ["ifsc", "IFSC"], ["branch", "Branch"], ["jurisdiction", "Jurisdiction city"], ["interestPct", "Late payment interest %"]] as [string, string, number?][]).map(F)}
              <label className="sm:col-span-2"><span className="label">Terms &amp; conditions (one per line)</span><textarea name="terms" rows={4} defaultValue={s.terms ?? ""} className="input" /></label>
              <button className="btn-primary sm:col-span-2"><Save className="size-4" /> Save settings</button>
            </form>
          </Card>
        )}

        <Card className="p-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-extrabold tracking-wide text-ink uppercase">Purchase Companies (for Purchase Orders)</h2>
              <p className="text-xs text-muted">Add multiple companies (e.g., Effia, Mediport) to select when creating Purchase Orders and printing PO PDFs.</p>
            </div>
            <button type="button" className="btn-primary" onClick={() => { setCoFormat("detailed"); setCoFormatManual(false); setCoModal(null); }}>
              <Plus className="size-4" /> Add purchase company
            </button>
          </div>
          {companies === null ? (
            <div className="shimmer h-28 rounded-xl" />
          ) : companies.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line bg-slate-50/70 p-6 text-center text-sm text-muted">
              No purchase companies configured yet. Click <b>Add purchase company</b> (e.g. Effia, Mediport) to enable selection in Purchase Orders.
            </div>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2">
              {companies.map((c) => (
                <div key={c.id} className={clsx("flex items-start justify-between gap-3 rounded-xl border p-3.5", c.active === false ? "border-line bg-slate-50 opacity-65" : "border-line bg-white")}>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-bold text-ink">{c.name}</span>
                      <Badge color={c.active === false ? "gray" : "green"}>{c.active === false ? "Inactive" : "Active"}</Badge>
                      <Badge color={defaultPoFormatOf(c.name, c.poFormat) === "simple" ? "blue" : "violet"}>
                        {defaultPoFormatOf(c.name, c.poFormat) === "simple" ? "Simple PO" : "Detailed PO"}
                      </Badge>
                    </div>
                    {c.gstNo && <div className="mt-0.5 text-xs text-muted">GSTIN: {c.gstNo}{c.dlNo ? ` · DL: ${c.dlNo}` : ""}</div>}
                    {(c.phone || c.address) && <div className="mt-0.5 truncate text-xs text-muted">{[c.phone, c.address].filter(Boolean).join(" · ")}</div>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      className="rounded-lg px-2 py-1 text-[11px] font-semibold text-muted hover:bg-slate-100"
                      onClick={() => persistCompanies(companies.map((x) => (x.id === c.id ? { ...x, active: x.active === false } : x)), c.active === false ? "Company enabled" : "Company disabled")}
                    >
                      {c.active === false ? "Enable" : "Disable"}
                    </button>
                    <button type="button" className="rounded-lg p-1.5 text-muted hover:bg-brand-50 hover:text-brand-700" onClick={() => { setCoFormat(defaultPoFormatOf(c.name, c.poFormat)); setCoFormatManual(true); setCoModal(c); }}><Pencil className="size-4" /></button>
                    <button
                      type="button"
                      className="rounded-lg p-1.5 text-muted hover:bg-rose-50 hover:text-rose-600"
                      onClick={() => confirm(`Remove purchase company "${c.name}"?`) && persistCompanies(companies.filter((x) => x.id !== c.id), "Purchase company removed")}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Modal open={coModal !== undefined} onClose={() => setCoModal(undefined)} title={coModal ? "Edit purchase company" : "Add purchase company"}>
        {coModal !== undefined && (
          <form key={coModal?.id ?? "new-pc"} onSubmit={(e) => { e.preventDefault(); saveCompany(new FormData(e.currentTarget)); }} className="grid gap-3 sm:grid-cols-2">
            <label className="sm:col-span-2">
              <span className="label">Company name *</span>
              <input
                name="name"
                required
                defaultValue={coModal?.name ?? ""}
                placeholder="e.g., Effia / Mediport Pharma"
                onChange={(e) => { if (!coFormatManual) setCoFormat(defaultPoFormatOf(e.target.value)); }}
                className="input"
              />
            </label>
            <label className="sm:col-span-2">
              <span className="label">PO Format</span>
              <select
                name="poFormat"
                value={coFormat}
                onChange={(e) => { setCoFormat(e.target.value === "simple" ? "simple" : "detailed"); setCoFormatManual(true); }}
                className="input font-semibold"
              >
                <option value="simple">Simple — Product Name + Quantity (Effia default)</option>
                <option value="detailed">Detailed — Product + Combination + Pack + MRP + Rate + Quantity</option>
              </select>
            </label>
            <label><span className="label">GSTIN</span><input name="gstNo" defaultValue={coModal?.gstNo ?? ""} className="input uppercase" /></label>
            <label><span className="label">Drug licence no.</span><input name="dlNo" defaultValue={coModal?.dlNo ?? ""} className="input" /></label>
            <label><span className="label">Phone</span><input name="phone" defaultValue={coModal?.phone ?? ""} className="input" /></label>
            <label><span className="label">Email</span><input name="email" defaultValue={coModal?.email ?? ""} className="input" /></label>
            <label className="sm:col-span-2"><span className="label">Address</span><textarea name="address" rows={2} defaultValue={coModal?.address ?? ""} className="input" /></label>
            <div className="flex gap-2 sm:col-span-2">
              <button type="button" className="btn-ghost" onClick={() => setCoModal(undefined)}>Cancel</button>
              <button className="btn-primary flex-1"><Save className="size-4" /> {coModal ? "Save changes" : "Add company"}</button>
            </div>
          </form>
        )}
      </Modal>
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}
