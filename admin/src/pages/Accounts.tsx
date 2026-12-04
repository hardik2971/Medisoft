import clsx from "clsx";
import { doc, getDoc, serverTimestamp, setDoc, deleteDoc } from "firebase/firestore";
import { motion } from "framer-motion";
import {
  ArrowDownCircle, ArrowLeftRight, ArrowUpCircle, Banknote, Copy, Download, Landmark, Minus, Plus, Save, Settings2, Tags, Target, Trash2, Wallet,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { DataTable, DateRange, type Column } from "../components/DataTable";
import { DateInput } from "../components/DateInput";
import { SearchSelect } from "../components/Forms";
import { Badge, Card, ChartCard, Empty, ErrorBox, Modal, PageHeader, StatCard, Toast } from "../components/ui";
import { api, db } from "../firebase";
import { notifyChanged, useCollection, type Doc } from "../lib/data";
import { downloadCsv, fmtDate, inr, inrShort, toDate } from "../lib/format";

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
  const accounts = useCollection("cashBankAccounts");
  const booksQ = useCollection("bookEntries");
  const expensesQ = useCollection("expenses");
  const cats = useCollection("expenseCategories");

  const [month, setMonth] = useState(thisMonth());
  const [mode, setMode] = useState<"month" | "range">("month");
  const [from, setFrom] = useState(() => monthRange(thisMonth()).start);
  const [to, setTo] = useState(today());

  const [bookFilter, setBookFilter] = useState<"all" | Book>("all");
  const [typeFilter, setTypeFilter] = useState<"all" | "receipt" | "payment">("all");
  const [bankAccId, setBankAccId] = useState("");
  const [catFilter, setCatFilter] = useState("");
  const [view, setView] = useState<"entries" | "ledger">("entries");

  const [modal, setModal] = useState<EntryModalMode | null>(null);
  const [catModal, setCatModal] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const { start: startKey, end: endKey } = mode === "month" ? monthRange(month) : { start: from, end: to };
  const period = mode === "month" ? monthName(month) : startKey === endKey ? fmtDate(startKey) : `${fmtDate(startKey)} – ${fmtDate(endKey)}`;

  const cashAccs = useMemo(() => (accounts.data ?? []).filter((a) => a.book === "cash" && a.active !== false), [accounts.data]);
  const bankAccs = useMemo(() => (accounts.data ?? []).filter((a) => a.book === "bank" && a.active !== false), [accounts.data]);
  const catList = useMemo(() => (cats.data ?? []).filter((c) => c.active !== false).sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || String(a.name).localeCompare(String(b.name))), [cats.data]);

  // Combine bookEntries (canonical Cash & Bank ledger) with any legacy unlinked expense docs.
  const allEntries = useMemo<UnifiedEntry[]>(() => {
    const bookDocs = (booksQ.data ?? []) as UnifiedEntry[];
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
          accountGroup: "Office Expense",
          narration: [e.paidTo, e.note].filter(Boolean).join(" · "),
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
  }, [booksQ.data, expensesQ.data]);

  const calc = useMemo(() => {
    const scoped = allEntries.filter((e) => e.book === "cash" || !bankAccId || e.accountBookId === bankAccId);
    const sign = (e: UnifiedEntry) => (e.type === "receipt" ? 1 : -1) * (Number(e.amount) || 0);

    const baseCashOpen = cashAccs.reduce((s, a) => s + (Number(a.openingBalance) || 0), 0);
    const baseBankOpen = (bankAccId ? bankAccs.filter((a) => a.id === bankAccId) : bankAccs).reduce((s, a) => s + (Number(a.openingBalance) || 0), 0);

    let cashOpening = baseCashOpen;
    let bankOpening = baseBankOpen;
    const inRange: UnifiedEntry[] = [];

    for (const e of scoped) {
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

    // Separate daily charts for Cash and Bank (Receipts vs Expense)
    const buildChart = (b: Book) => {
      const m = new Map<string, { day: string; label: string; receipts: number; expenses: number }>();
      for (const e of inRange) {
        if (e.book !== b) continue;
        const row = m.get(e.dateKey) ?? { day: e.dateKey, label: fmtDate(e.dateKey), receipts: 0, expenses: 0 };
        if (e.type === "receipt") row.receipts += Number(e.amount) || 0;
        else row.expenses += Number(e.amount) || 0;
        m.set(e.dateKey, row);
      }
      return [...m.values()].sort((a, b2) => a.day.localeCompare(b2.day));
    };

    // Category summary across expense-kind entries (separated by Cash & Bank)
    const catMap = new Map<string, { id: string; name: string; cashIn: number; cashOut: number; bankIn: number; bankOut: number }>();
    for (const e of inRange) {
      if (e.accountKind !== "expense" || !e.accountId) continue;
      const cur = catMap.get(String(e.accountId)) ?? { id: String(e.accountId), name: String(e.accountName || "Other"), cashIn: 0, cashOut: 0, bankIn: 0, bankOut: 0 };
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
      (typeFilter === "all" || e.type === typeFilter) &&
      (!catFilter || (e.accountKind === "expense" && e.accountId === catFilter)),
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
      cashChart: buildChart("cash"),
      bankChart: buildChart("bank"),
      byCat,
      filtered,
      openingShown: bookFilter === "cash" ? cashOpening : bookFilter === "bank" ? bankOpening : cashOpening + bankOpening,
      closingShown: bookFilter === "cash" ? cashOpening + cashReceipts - cashExpenses : bookFilter === "bank" ? bankOpening + bankReceipts - bankExpenses : (cashOpening + cashReceipts - cashExpenses) + (bankOpening + bankReceipts - bankExpenses),
    };
  }, [allEntries, cashAccs, bankAccs, bankAccId, startKey, endKey, bookFilter, typeFilter, catFilter]);

  const remove = async (e: UnifiedEntry) => {
    if (!confirm(`Delete this ${e.book} ${e.type === "receipt" ? "receipt" : "expense"} of ${inr(e.amount)}?`)) return;
    try {
      if (e._fromExpenseOnly) {
        await deleteDoc(doc(db, "expenses", e.id));
      } else {
        await api("deleteBookEntry", { id: e.id });
      }
      notifyChanged("bookEntries", "expenses", "parties", "suppliers", "payments");
      setToast("Entry deleted");
    } catch (err: unknown) {
      setToast(err instanceof Error ? err.message : String(err));
    }
  };

  const addCat = async (f: FormData) => {
    const name = String(f.get("name") ?? "").trim();
    if (!name) return;
    await setDoc(doc(db, "expenseCategories", name.toLowerCase().replace(/[^a-z0-9]+/g, "-")), { name, order: 99, active: true });
    notifyChanged("expenseCategories");
    setCatModal(false);
    setToast(`Category "${name}" added`);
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
        group: e.accountGroup || "",
        mode: e.mode || "",
        ref: e.chequeNo || "",
        narration: e.narration || "",
        receipt: e.type === "receipt" ? e.amount : "",
        expense: e.type === "payment" ? e.amount : "",
        source: srcLabel(e.source),
      })),
      ["date", "book", "type", "voucher", "account", "group", "mode", "ref", "narration", "receipt", "expense", "source"].map((k) => ({ key: k, label: k })),
    );

  const cols: Column<UnifiedEntry>[] = [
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
      render: (e) => (
        <div className="max-w-72 whitespace-normal">
          <div className="truncate font-semibold">{e.accountName || "—"}</div>
          <div className="truncate text-xs text-muted">{[e.accountGroup, e.narration].filter(Boolean).join(" · ") || "—"}</div>
        </div>
      ),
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
      render: (e) => <b className={clsx("tabular-nums", e.type === "receipt" ? "text-emerald-600" : "text-rose-600")}>{e.type === "receipt" ? "+" : "−"} {inr(e.amount)}</b>,
    },
    {
      key: "del",
      label: "",
      render: (e) => !String(e.source ?? "").startsWith("NeoSoft") && (
        <button type="button" className="rounded-lg p-1.5 text-slate-300 hover:bg-rose-50 hover:text-rose-600" onClick={(ev) => { ev.stopPropagation(); remove(e); }}>
          <Trash2 className="size-4" />
        </button>
      ),
    },
  ];

  const pieData = calc.byCat.map((c) => ({ name: c.name, value: c.cashOut + c.bankOut })).filter((c) => c.value > 0);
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
          <button type="button" className="btn-primary" onClick={() => setModal("payment")}><Plus className="size-4" /> New entry</button>
        </>}
      />

      {/* Period & Book Filters */}
      <Card className="mb-5 flex flex-wrap items-center gap-3 p-3.5">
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
          {catFilter && <button type="button" className="chip bg-violet-50 text-violet-700" onClick={() => setCatFilter("")}>{catList.find((c) => c.id === catFilter)?.name ?? "Category"} ✕</button>}
        </span>
      </Card>

      {/* Cash & Bank KPI cards */}
      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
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

      {/* Separate Graphs for Cash and Bank (Receipts & Expense) */}
      <div className="mb-5 grid gap-5 lg:grid-cols-2">
        <Card className="p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 font-bold text-ink"><Banknote className="size-4 text-emerald-600" /> Cash</span>
              <span className="font-extrabold text-emerald-600 tabular-nums">+{inr(calc.cashReceipts)}</span>
            </div>
            <span className="font-extrabold text-rose-600 tabular-nums">−{inr(calc.cashExpenses)}</span>
          </div>
          {calc.cashChart.length > 0 ? (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={calc.cashChart}>
                <CartesianGrid strokeDasharray="4 4" stroke="#eef2f7" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => inrShort(v)} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={86} />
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
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={calc.bankChart}>
                <CartesianGrid strokeDasharray="4 4" stroke="#eef2f7" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => inrShort(v)} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={86} />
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
            <div className="mb-3 flex items-center justify-between">
              <div className="font-bold">Category summary <span className="text-xs font-normal text-muted">— click to filter entries</span></div>
              {catFilter && <button type="button" className="text-xs font-bold text-brand-700 underline" onClick={() => setCatFilter("")}>Show all</button>}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {catList.map((c, i) => {
                const v = calc.byCat.find((x) => x.id === c.id);
                const totOut = (v?.cashOut ?? 0) + (v?.bankOut ?? 0);
                const totIn = (v?.cashIn ?? 0) + (v?.bankIn ?? 0);
                return (
                  <button type="button" key={c.id} onClick={() => setCatFilter(catFilter === c.id ? "" : c.id)}
                    className={clsx("flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition", catFilter === c.id ? "border-brand-300 bg-brand-50" : "border-line hover:bg-slate-50")}>
                    <span className="size-2.5 shrink-0 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold">{c.name}</div>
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
      {view === "entries" ? (
        <DataTable
          rows={booksQ.data || expensesQ.data ? calc.filtered : null}
          columns={cols}
          exportName={`expense_${startKey}_${endKey}`}
          initialSort={{ key: "date", dir: "desc" }}
          searchPlaceholder="Search category, party, narration, cheque / UTR no…"
          toolbar={
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
                {([["all", "All"], ["cash", "Cash"], ["bank", "Bank"]] as const).map(([k, l]) => (
                  <button type="button" key={k} onClick={() => setBookFilter(k)} className={clsx("rounded-lg px-3 py-1.5 text-xs font-bold", bookFilter === k ? "bg-white text-brand-700 shadow" : "text-muted")}>{l}</button>
                ))}
              </div>
              <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
                {([["all", "All types"], ["receipt", "+ Receipts"], ["payment", "− Expenses"]] as const).map(([k, l]) => (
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
            return <span className="font-semibold text-ink">Receipts +{inr(rec)} · Expenses −{inr(exp)} · Net {inr(rec - exp)}</span>;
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
        title="New entry"
      >
        {modal && (
          <ExpenseEntryForm
            initialKind={modal}
            cashAccs={cashAccs}
            bankAccs={bankAccs}
            cats={catList}
            onOpenCategories={() => { setModal(null); setCatModal(true); }}
            onDone={(msg) => {
              setModal(null);
              setToast(msg);
              notifyChanged("bookEntries", "expenses", "parties", "suppliers", "payments");
            }}
          />
        )}
      </Modal>

      <Modal open={catModal} onClose={() => setCatModal(false)} title="Expense categories">
        <div className="mb-4 flex flex-wrap gap-1.5">{catList.map((c) => <Badge key={c.id} color="violet">{c.name}</Badge>)}</div>
        <form onSubmit={(e) => { e.preventDefault(); addCat(new FormData(e.currentTarget)); }} className="flex gap-2">
          <input name="name" className="input" placeholder="New category name" required />
          <button className="btn-primary"><Plus className="size-4" /> Add</button>
        </form>
      </Modal>

      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

function ExpenseEntryForm({
  initialKind,
  cashAccs,
  bankAccs,
  cats,
  onOpenCategories,
  onDone,
}: {
  initialKind: EntryModalMode;
  cashAccs: Doc[];
  bankAccs: Doc[];
  cats: Doc[];
  onOpenCategories: () => void;
  onDone: (msg: string) => void;
}) {
  const parties = useCollection("parties");
  const suppliers = useCollection("suppliers");
  const ledgers = useCollection("ledgers");

  const [kind, setKind] = useState<EntryModalMode>(initialKind);
  const [book, setBook] = useState<Book>("cash");
  const [bankId, setBankId] = useState(() => (bankAccs.find((a) => a.isDefault) ?? bankAccs[0])?.id ?? "");
  const [contraDir, setContraDir] = useState<"cashToBank" | "bankToCash">("cashToBank");
  const [accKind, setAccKind] = useState<"expense" | "party" | "supplier" | "ledger">("expense");
  const [accountId, setAccountId] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const cashAccId = (cashAccs.find((a) => a.isDefault) ?? cashAccs[0])?.id;

  const opts = useMemo(() => {
    const act = (r: Doc[] | null) => (r ?? []).filter((x) => x.active !== false).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    if (accKind === "party") return act(parties.data).map((p) => ({ id: p.id, label: p.name, sub: [p.areaName, `O/S ${inr(p.outstanding)}`].filter(Boolean).join(" · ") }));
    if (accKind === "supplier") return act(suppliers.data).map((p) => ({ id: p.id, label: p.name, sub: `Payable ${inr(p.outstanding)}` }));
    if (accKind === "expense") return cats.map((c) => ({ id: c.id, label: c.name }));
    return act(ledgers.data).filter((l) => l.kind !== "expense").map((l) => ({ id: l.id, label: l.name, sub: l.group }));
  }, [accKind, parties.data, suppliers.data, cats, ledgers.data]);

  const submit = async (f: FormData) => {
    const g = (k: string) => String(f.get(k) ?? "").trim();
    const amount = Number(g("amount"));
    if (!(amount > 0)) return setErr("Enter a positive amount.");
    if (kind !== "contra" && !accountId && !(accKind === "ledger" && g("accountName"))) {
      return setErr(accKind === "expense" ? "Select an expense category." : "Select the account.");
    }
    setBusy(true);
    setErr(null);
    try {
      const isContra = kind === "contra";
      const targetBook: Book = isContra ? (contraDir === "cashToBank" ? "cash" : "bank") : book;
      const selectedAccId = targetBook === "cash" ? cashAccId : (bankId || bankAccs[0]?.id);
      const otherBookId = isContra ? (targetBook === "cash" ? (bankId || bankAccs[0]?.id) : cashAccId) : undefined;
      await api("postBookEntry", {
        book: targetBook,
        accountBookId: selectedAccId,
        otherBookId,
        contra: isContra,
        // contra from cash = deposit to bank (payment from cash, receipt in bank); from bank = withdraw cash (payment from bank, receipt in cash)
        type: isContra ? "payment" : kind,
        amount,
        date: new Date((g("date") || today()) + "T12:00:00+05:30").getTime(),
        accountKind: accKind,
        accountId,
        accountName: g("accountName"),
        mode: targetBook === "cash" ? "Cash" : (g("mode") || "Bank"),
        chequeNo: targetBook === "bank" ? g("chequeNo") : "",
        narration: g("narration"),
        paidTo: g("paidTo"),
      });
      onDone(
        isContra
          ? `Transfer of ${inr(amount)} posted (${contraDir === "cashToBank" ? "Cash → Bank" : "Bank → Cash"})`
          : `${targetBook === "cash" ? "Cash" : "Bank"} ${kind === "receipt" ? "receipt" : "expense"} of ${inr(amount)} saved`,
      );
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(new FormData(e.currentTarget)); }} className="grid grid-cols-2 gap-3">
      {/* Entry type */}
      <div className="col-span-2 grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
        {([["payment", "− Expense"], ["receipt", "+ Receipt"], ["contra", "Cash ↔ Bank"]] as const).map(([k, l]) => (
          <button type="button" key={k} onClick={() => setKind(k)} className={clsx("rounded-lg py-1.5 text-xs font-bold transition", kind === k ? "bg-white text-brand-700 shadow" : "text-muted")}>{l}</button>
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
          {/* Explicitly ask Cash or Bank */}
          <div className="col-span-2">
            <span className="label">{kind === "receipt" ? "Received in (Cash or Bank) *" : "Paid from (Cash or Bank) *"}</span>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setBook("cash")}
                className={clsx("flex items-center justify-center gap-2 rounded-xl border p-2.5 text-sm font-bold transition", book === "cash" ? "border-emerald-400 bg-emerald-50 text-emerald-700 shadow-sm" : "border-line text-muted hover:bg-slate-50")}>
                <Banknote className="size-4" /> Cash
              </button>
              <button type="button" onClick={() => setBook("bank")}
                className={clsx("flex items-center justify-center gap-2 rounded-xl border p-2.5 text-sm font-bold transition", book === "bank" ? "border-sky-400 bg-sky-50 text-sky-700 shadow-sm" : "border-line text-muted hover:bg-slate-50")}>
                <Landmark className="size-4" /> Bank
              </button>
            </div>
          </div>

          {book === "bank" && bankAccs.length > 1 && (
            <label className="col-span-2"><span className="label">Bank account</span>
              <select className="input" value={bankId} onChange={(e) => setBankId(e.target.value)}>
                {bankAccs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
          )}

          {/* Account / Category type */}
          <div className="col-span-2">
            <div className="mb-1 flex items-center justify-between">
              <span className="label mb-0">Category / Account</span>
              {accKind === "expense" && (
                <button type="button" className="text-[11px] font-bold text-brand-700 underline" onClick={onOpenCategories}>+ Manage categories</button>
              )}
            </div>
            <div className="grid grid-cols-4 gap-1 rounded-xl bg-slate-100 p-1">
              {([["expense", "Expense cat."], ["party", "Sale party"], ["supplier", "Purchase party"], ["ledger", "Other ledger"]] as const).map(([k, l]) => (
                <button type="button" key={k} onClick={() => { setAccKind(k); setAccountId(""); }} className={clsx("rounded-lg py-1.5 text-xs font-bold", accKind === k ? "bg-white text-brand-700 shadow" : "text-muted")}>{l}</button>
              ))}
            </div>
          </div>

          <div className="col-span-2">
            <SearchSelect
              options={opts}
              value={accountId}
              onChange={setAccountId}
              placeholder={accKind === "expense" ? "Select expense category…" : accKind === "party" ? "Search sale party…" : accKind === "supplier" ? "Search purchase party…" : "Search ledger…"}
            />
            {accKind === "ledger" && !accountId && <input name="accountName" className="input mt-2" placeholder="…or type an account name" />}
          </div>
        </>
      )}

      <label><span className="label">Amount ₹ *</span><input name="amount" type="number" step="0.01" min={0.01} required className="input text-lg font-bold" autoFocus /></label>
      <label><span className="label">Date</span><DateInput name="date" defaultValue={today()} required /></label>

      {book === "bank" && kind !== "contra" && (
        <>
          <label><span className="label">Bank mode</span><select name="mode" className="input">{["UPI", "NEFT", "RTGS", "IMPS", "Cheque", "Bank"].map((m) => <option key={m}>{m}</option>)}</select></label>
          <label><span className="label">Cheque / UTR no.</span><input name="chequeNo" className="input" /></label>
        </>
      )}
      {accKind === "expense" && kind !== "contra" && (
        <label className="col-span-2"><span className="label">{kind === "receipt" ? "Received from" : "Paid to"}</span><input name="paidTo" className="input" /></label>
      )}
      <label className="col-span-2"><span className="label">Note / Narration</span><input name="narration" className="input" /></label>

      {err && <div className="col-span-2 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</div>}
      <motion.button whileTap={{ scale: 0.98 }} disabled={busy} className={clsx("btn col-span-2 text-white", kind === "receipt" ? "bg-emerald-500" : kind === "payment" ? "bg-rose-500" : "bg-sky-500")}>
        {busy ? <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : kind === "contra" ? <ArrowLeftRight className="size-4" /> : kind === "receipt" ? <Plus className="size-4" /> : <Minus className="size-4" />}
        {kind === "contra" ? "Post transfer" : `Save ${book} ${kind === "receipt" ? "receipt" : "expense"}`}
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
          <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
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

// =========================================================== Invoice settings
export function Settings() {
  const [s, setS] = useState<Record<string, string | number | undefined> | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => { getDoc(doc(db, "settings", "invoice")).then((d) => setS(d.data() ?? {})); }, []);
  const save = async (f: FormData) => {
    const data = Object.fromEntries([...f.entries()].map(([k, v]) => [k, k === "interestPct" ? Number(v) || 0 : String(v).trim()]));
    await setDoc(doc(db, "settings", "invoice"), { ...data, updatedAt: serverTimestamp() }, { merge: true });
    setToast("Invoice settings saved");
  };
  const F = ([k, l, span]: [string, string, number?]) => <label key={k} className={span === 2 ? "sm:col-span-2" : ""}><span className="label">{l}</span><input name={k} defaultValue={s?.[k] ?? ""} className="input" /></label>;
  return (
    <>
      <PageHeader title="Invoice Settings" icon={Settings2} tone="slate" subtitle="Company header, bank details and terms printed on every invoice (admin panel & MR app)" />
      {!s ? <div className="shimmer h-96 rounded-2xl" /> : (
        <Card className="p-6">
          <form onSubmit={(e) => { e.preventDefault(); save(new FormData(e.currentTarget)); }} className="grid gap-4 sm:grid-cols-2">
            {([["companyName", "Company name", 2], ["tagline", "Tagline"], ["phone", "Phone"], ["address", "Address", 2], ["email", "Email"], ["gstNo", "GSTIN"], ["stateCode", "State code"], ["dlNo", "Drug licence no(s)."],
              ["bankName", "Bank name"], ["bankAccount", "Account no."], ["ifsc", "IFSC"], ["branch", "Branch"], ["jurisdiction", "Jurisdiction city"], ["interestPct", "Late payment interest %"]] as [string, string, number?][]).map(F)}
            <label className="sm:col-span-2"><span className="label">Terms & conditions (one per line)</span><textarea name="terms" rows={4} defaultValue={s.terms ?? ""} className="input" /></label>
            <button className="btn-primary sm:col-span-2"><Save className="size-4" /> Save settings</button>
          </form>
        </Card>
      )}
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}
