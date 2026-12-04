import clsx from "clsx";
import { where } from "firebase/firestore";
import { motion } from "framer-motion";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Banknote, Download, Landmark, Minus, Plus, Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { DateRange } from "../components/DataTable";
import { DateInput } from "../components/DateInput";
import { SearchSelect } from "../components/Forms";
import { Badge, Card, ChartCard, Empty, ErrorBox, Modal, PageHeader, StatCard, Toast } from "../components/ui";
import { api } from "../firebase";
import { notifyChanged, useCollection, type Doc } from "../lib/data";
import { downloadCsv, fmtDate, inr, inrShort, toDate } from "../lib/format";

type Book = "cash" | "bank";
const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const monthStart = () => { const d = new Date(); return iso(new Date(d.getFullYear(), d.getMonth(), 1)); };
const SOURCE_COLOR: Record<string, "blue" | "green" | "violet" | "amber" | "gray"> = { "NeoSoft FACB": "blue", Manual: "green", "Party receipt": "violet", "Office expense": "amber" };
const srcLabel = (s: string) => (s === "NeoSoft FACB" ? "Imported" : s);

export const CashBook = () => <BookPage book="cash" />;
export const BankBook = () => <BookPage book="bank" />;

function BookPage({ book }: { book: Book }) {
  const accounts = useCollection("cashBankAccounts");
  const { data, error } = useCollection("bookEntries", [where("book", "==", book)], `bookEntries|${book}`);
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(iso(new Date()));
  const [accId, setAccId] = useState("");
  const [q, setQ] = useState("");
  const [view, setView] = useState<"split" | "ledger">("split");
  const [form, setForm] = useState<null | "receipt" | "payment" | "contra">(null);
  const [toast, setToast] = useState<string | null>(null);

  const accs = (accounts.data ?? []).filter((a) => a.book === book && a.active !== false);
  const acc = accs.find((a) => a.id === accId) ?? accs.find((a) => a.isDefault) ?? accs[0];
  const isCash = book === "cash";
  const title = isCash ? "Cash Book" : "Bank Book";

  const calc = useMemo(() => {
    const all = (data ?? []).filter((e) => !acc || e.accountBookId === acc.id).sort((a, b) => (a.dateKey === b.dateKey ? (toDate(a.date)?.getTime() ?? 0) - (toDate(b.date)?.getTime() ?? 0) : a.dateKey < b.dateKey ? -1 : 1));
    const sign = (e: Doc) => (e.type === "receipt" ? 1 : -1) * (Number(e.amount) || 0);
    const opening = (Number(acc?.openingBalance) || 0) + all.filter((e) => e.dateKey < from).reduce((s, e) => s + sign(e), 0);
    const needle = q.trim().toLowerCase();
    const inRange = all.filter((e) => e.dateKey >= from && e.dateKey <= to);
    const shown = needle ? inRange.filter((e) => `${e.accountName} ${e.narration} ${e.chequeNo} ${e.voucherNo} ${e.mode}`.toLowerCase().includes(needle)) : inRange;
    const receipts = shown.filter((e) => e.type === "receipt"), payments = shown.filter((e) => e.type === "payment");
    const rTot = inRange.filter((e) => e.type === "receipt").reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const pTot = inRange.filter((e) => e.type === "payment").reduce((s, e) => s + (Number(e.amount) || 0), 0);
    let bal = opening;
    const ledger: Doc[] = inRange.map((e) => { bal += sign(e); return { ...e, balance: bal } as Doc; });
    const byDay = new Map<string, { day: string; receipts: number; payments: number }>();
    inRange.forEach((e) => { const d = byDay.get(e.dateKey) ?? { day: fmtDate(e.dateKey), receipts: 0, payments: 0 }; d[e.type === "receipt" ? "receipts" : "payments"] += Number(e.amount) || 0; byDay.set(e.dateKey, d); });
    return { opening, receipts, payments, rTot, pTot, closing: opening + rTot - pTot, ledger: needle ? ledger.filter((e) => shown.includes(e)) : ledger, chart: [...byDay.entries()].sort().map(([, v]) => v) };
  }, [data, acc, from, to, q]);

  const remove = async (e: Doc) => {
    if (!confirm(`Delete this ${e.type} of ${inr(e.amount)}? Linked outstanding / expense will be reversed.`)) return;
    try { await api("deleteBookEntry", { id: e.id }); notifyChanged("bookEntries", "parties", "suppliers", "expenses", "payments"); setToast("Entry deleted"); } catch (err: any) { setToast(err.message); }
  };
  const exportCsv = () => downloadCsv(`${book}book_${from}_${to}`, calc.ledger.map((e) => ({ date: e.dateKey, voucher: e.voucherNo, account: e.accountName, group: e.accountGroup, narration: e.narration, ref: e.chequeNo, receipt: e.type === "receipt" ? e.amount : "", payment: e.type === "payment" ? e.amount : "", balance: Math.round(e.balance * 100) / 100, source: srcLabel(e.source) })),
    ["date", "voucher", "account", "group", "narration", "ref", "receipt", "payment", "balance", "source"].map((k) => ({ key: k, label: k })));

  const Side = ({ kind, rows, total }: { kind: "receipt" | "payment"; rows: Doc[]; total: number }) => {
    const isR = kind === "receipt";
    return (
      <Card className="flex min-h-0 flex-col overflow-hidden" delay={isR ? 0.05 : 0.1}>
        <div className={clsx("flex items-center gap-3 px-5 py-4 text-white", isR ? "bg-gradient-to-r from-emerald-500 to-teal-500" : "bg-gradient-to-r from-rose-500 to-orange-500")}>
          {isR ? <ArrowDownLeft className="size-5" /> : <ArrowUpRight className="size-5" />}
          <div className="flex-1"><div className="font-extrabold">{isR ? "Receipts (Dr)" : "Payments (Cr)"}</div><div className="text-xs text-white/80">{rows.length} entries</div></div>
          <div className="text-xl font-extrabold tabular-nums">{inr(total)}</div>
        </div>
        <div className="max-h-[560px] overflow-auto">
          <table className="w-full border-separate border-spacing-0 text-sm">
            <thead><tr><th className="th cursor-default">Date</th><th className="th cursor-default">Particulars</th><th className="th cursor-default text-right">Amount</th><th className="th cursor-default" /></tr></thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} className="group hover:bg-slate-50">
                  <td className="td align-top text-xs text-muted">{fmtDate(e.date)}<div>{e.voucherNo}</div></td>
                  <td className="td max-w-0 align-top whitespace-normal">
                    <div className="truncate font-semibold">{e.accountName}</div>
                    <div className="truncate text-xs text-muted">{[e.accountGroup, e.narration, e.chequeNo && `Ref ${e.chequeNo}`].filter(Boolean).join(" · ")}</div>
                    <div className="mt-1 flex gap-1"><Badge color={SOURCE_COLOR[e.source] ?? "gray"}>{srcLabel(e.source)}</Badge>{!isCash && e.mode && e.mode !== "Bank" && <Badge>{e.mode}</Badge>}</div>
                  </td>
                  <td className={clsx("td text-right align-top font-bold tabular-nums", isR ? "text-emerald-700" : "text-rose-700")}>{inr(e.amount)}</td>
                  <td className="td w-8 align-top">{!String(e.source).startsWith("NeoSoft") && <button onClick={() => remove(e)} className="rounded-lg p-1 text-slate-300 opacity-0 group-hover:opacity-100 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="size-4" /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <Empty title={`No ${isR ? "receipts" : "payments"} in this period`} />}
        </div>
        <div className="mt-auto flex justify-between border-t border-line bg-slate-50 px-5 py-3 text-sm font-extrabold"><span>Total {isR ? "receipts" : "payments"}</span><span className="tabular-nums">{inr(total)}</span></div>
      </Card>
    );
  };

  return (
    <>
      <PageHeader title={title} icon={isCash ? Banknote : Landmark} tone={isCash ? "emerald" : "sky"}
        subtitle={isCash ? "Cash in hand — cash receipts and cash payments" : `${acc?.name ?? "Bank"} — bank receipts and bank payments${acc?.accountNo ? ` · A/c ${acc.accountNo}` : ""}`}
        actions={<>
          <button className="btn-ghost" onClick={() => setForm("contra")}><ArrowLeftRight className="size-4" /> {isCash ? "Deposit to bank" : "Withdraw cash"}</button>
          <button className="btn-ghost border-emerald-200 text-emerald-700" onClick={() => setForm("receipt")}><Plus className="size-4" /> Receipt</button>
          <button className="btn bg-rose-500 text-white hover:bg-rose-600" onClick={() => setForm("payment")}><Minus className="size-4" /> Payment</button>
        </>} />

      <Card className="mb-5 flex flex-wrap items-center gap-3 p-4">
        <DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
        {accs.length > 1 && <select className="input w-auto py-2" value={acc?.id} onChange={(e) => setAccId(e.target.value)}>{accs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
        <div className="relative min-w-56 flex-1"><Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" /><input className="input pl-9" placeholder="Search account, narration, cheque / ref no…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
          {([["split", "Receipts | Payments"], ["ledger", "Day book"]] as const).map(([k, l]) => <button key={k} onClick={() => setView(k)} className={clsx("rounded-lg px-3 py-1.5 text-sm font-bold", view === k ? "bg-white shadow" : "text-muted")}>{l}</button>)}
        </div>
        <button className="btn-ghost py-2" onClick={exportCsv}><Download className="size-4" /> CSV</button>
      </Card>

      {error && <ErrorBox error={error} />}
      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Opening balance" value={calc.opening} money icon={isCash ? Banknote : Landmark} tone="slate" hint={`as on ${fmtDate(new Date(from + "T00:00:00"))}`} />
        <StatCard label="Receipts (+)" value={calc.rTot} money icon={ArrowDownLeft} tone="emerald" delay={0.05} />
        <StatCard label="Payments (−)" value={calc.pTot} money icon={ArrowUpRight} tone="rose" delay={0.1} />
        <StatCard label="Closing balance" value={calc.closing} money icon={isCash ? Banknote : Landmark} tone={isCash ? "emerald" : "sky"} delay={0.15} hint={`as on ${fmtDate(new Date(to + "T00:00:00"))}`} />
      </div>

      {!data ? <div className="shimmer h-96 rounded-2xl" /> : view === "split" ? (
        <div className="grid gap-5 xl:grid-cols-2">
          <Side kind="receipt" rows={calc.receipts} total={calc.receipts.reduce((s, e) => s + (Number(e.amount) || 0), 0)} />
          <Side kind="payment" rows={calc.payments} total={calc.payments.reduce((s, e) => s + (Number(e.amount) || 0), 0)} />
        </div>
      ) : (
        <Card className="overflow-hidden">
          <div className="max-h-[640px] overflow-auto">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead><tr>{["Date", "Voucher", "Particulars", "Ref", "Receipt", "Payment", "Balance"].map((h, i) => <th key={h} className={clsx("th cursor-default", i >= 4 && "text-right")}>{h}</th>)}</tr></thead>
              <tbody>
                <tr className="bg-slate-50 font-bold"><td className="td" colSpan={4}>Opening balance</td><td className="td" /><td className="td" /><td className="td text-right tabular-nums">{inr(calc.opening)}</td></tr>
                {calc.ledger.map((e) => (
                  <tr key={e.id} className="hover:bg-slate-50">
                    <td className="td text-xs">{fmtDate(e.date)}</td><td className="td text-xs text-muted">{e.voucherNo}</td>
                    <td className="td"><div className="font-semibold">{e.accountName}</div><div className="max-w-80 truncate text-xs text-muted">{e.narration}</div></td>
                    <td className="td text-xs">{e.chequeNo}</td>
                    <td className="td text-right font-semibold text-emerald-700 tabular-nums">{e.type === "receipt" ? inr(e.amount) : ""}</td>
                    <td className="td text-right font-semibold text-rose-700 tabular-nums">{e.type === "payment" ? inr(e.amount) : ""}</td>
                    <td className={clsx("td text-right font-bold tabular-nums", e.balance < 0 && "text-rose-600")}>{inr(e.balance)}</td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-extrabold"><td className="td" colSpan={4}>Total / closing balance</td><td className="td text-right tabular-nums">{inr(calc.rTot)}</td><td className="td text-right tabular-nums">{inr(calc.pTot)}</td><td className="td text-right tabular-nums">{inr(calc.closing)}</td></tr>
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {!!calc.chart.length && (
        <ChartCard title="Daily receipts vs payments" subtitle={title} className="mt-5">
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={calc.chart}>
              <CartesianGrid strokeDasharray="4 4" stroke="#eef2f7" vertical={false} />
              <XAxis dataKey="day" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
              <YAxis tickFormatter={(v) => inrShort(v)} tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={84} />
              <Tooltip formatter={(v) => inr(v as number)} contentStyle={{ borderRadius: 12 }} /><Legend />
              <Bar dataKey="receipts" name="Receipts" fill="#10b981" radius={[5, 5, 0, 0]} />
              <Bar dataKey="payments" name="Payments" fill="#f43f5e" radius={[5, 5, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      )}

      <Modal open={!!form} onClose={() => setForm(null)} title={form === "contra" ? (isCash ? "Cash deposited in bank" : "Cash withdrawn from bank") : `${title} · ${form === "receipt" ? "Receipt" : "Payment"}`}>
        {form && <EntryForm book={book} accId={acc?.id} kind={form} onDone={(m) => { setForm(null); setToast(m); notifyChanged("bookEntries", "parties", "suppliers", "expenses", "payments"); }} />}
      </Modal>
      <Toast message={toast} onDone={() => setToast(null)} />
    </>
  );
}

function EntryForm({ book, accId, kind, onDone }: { book: Book; accId?: string; kind: "receipt" | "payment" | "contra"; onDone: (m: string) => void }) {
  const parties = useCollection("parties");
  const suppliers = useCollection("suppliers");
  const cats = useCollection("expenseCategories");
  const ledgers = useCollection("ledgers");
  const [accKind, setAccKind] = useState(kind === "receipt" ? "party" : "expense");
  const [accountId, setAccountId] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const opts = useMemo(() => {
    const act = (r: Doc[] | null) => (r ?? []).filter((x) => x.active !== false).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    if (accKind === "party") return act(parties.data).map((p) => ({ id: p.id, label: p.name, sub: [p.areaName, `O/S ${inr(p.outstanding)}`].filter(Boolean).join(" · ") }));
    if (accKind === "supplier") return act(suppliers.data).map((p) => ({ id: p.id, label: p.name, sub: `Payable ${inr(p.outstanding)}` }));
    if (accKind === "expense") return act(cats.data).map((c) => ({ id: c.id, label: c.name }));
    return act(ledgers.data).filter((l) => l.kind !== "expense").map((l) => ({ id: l.id, label: l.name, sub: l.group }));
  }, [accKind, parties.data, suppliers.data, cats.data, ledgers.data]);

  const submit = async (f: FormData) => {
    const g = (k: string) => String(f.get(k) ?? "").trim();
    const amount = Number(g("amount"));
    if (!(amount > 0)) return setErr("Enter a positive amount.");
    if (kind !== "contra" && !accountId && !(accKind === "ledger" && g("accountName"))) return setErr("Select the account.");
    setBusy(true); setErr(null);
    try {
      const isContra = kind === "contra";
      await api("postBookEntry", {
        book, accountBookId: accId, contra: isContra,
        // contra from Cash Book = cash paid into bank (payment); from Bank Book = cash withdrawn (payment out of bank)
        type: isContra ? "payment" : kind, amount, date: new Date(g("date") + "T12:00:00+05:30").getTime(),
        accountKind: accKind, accountId, accountName: g("accountName"), mode: g("mode"), chequeNo: g("chequeNo"), narration: g("narration"), paidTo: g("paidTo"),
      });
      onDone(isContra ? `Contra of ${inr(amount)} posted in both books` : `${kind === "receipt" ? "Receipt" : "Payment"} of ${inr(amount)} posted`);
    } catch (e: any) { setErr(e.message); setBusy(false); }
  };

  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(new FormData(e.currentTarget)); }} className="grid grid-cols-2 gap-3">
      {kind === "contra" ? (
        <div className="col-span-2 rounded-xl bg-sky-50 px-3 py-2.5 text-sm text-sky-800">
          {book === "cash" ? "Shows as a payment in the Cash Book and a receipt in the Bank Book." : "Shows as a payment in the Bank Book and a receipt in the Cash Book."}
        </div>
      ) : (
        <>
          <label className="col-span-2"><span className="label">Account type</span>
            <div className="grid grid-cols-4 gap-1 rounded-xl bg-slate-100 p-1">
              {[["party", "Sale party"], ["supplier", "Purchase party"], ["expense", "Expense"], ["ledger", "Other ledger"]].map(([k, l]) => (
                <button type="button" key={k} onClick={() => { setAccKind(k); setAccountId(""); }} className={clsx("rounded-lg py-1.5 text-xs font-bold", accKind === k ? "bg-white text-brand-700 shadow" : "text-muted")}>{l}</button>
              ))}
            </div>
          </label>
          <label className="col-span-2"><span className="label">{accKind === "party" ? "Party (outstanding is adjusted)" : accKind === "supplier" ? "Purchase party (payable is adjusted)" : accKind === "expense" ? "Expense category (also shown in Office Expense)" : "Ledger account"}</span>
            <SearchSelect options={opts} value={accountId} onChange={setAccountId} placeholder="Search account…" />
            {accKind === "ledger" && !accountId && <input name="accountName" className="input mt-2" placeholder="…or type an account name" />}
          </label>
        </>
      )}
      <label><span className="label">Amount ₹ *</span><input name="amount" type="number" step="0.01" min={0.01} required className="input text-lg font-bold" autoFocus /></label>
      <label><span className="label">Date</span><DateInput name="date" defaultValue={iso(new Date())} required /></label>
      {book === "bank" && kind !== "contra" && (
        <>
          <label><span className="label">Mode</span><select name="mode" className="input">{["NEFT", "RTGS", "IMPS", "UPI", "Cheque", "Bank"].map((m) => <option key={m}>{m}</option>)}</select></label>
          <label><span className="label">Cheque / UTR no.</span><input name="chequeNo" className="input" /></label>
        </>
      )}
      {accKind === "expense" && kind !== "contra" && <label className="col-span-2"><span className="label">{kind === "receipt" ? "Received from" : "Paid to"}</span><input name="paidTo" className="input" /></label>}
      <label className="col-span-2"><span className="label">Narration</span><input name="narration" className="input" /></label>
      {err && <div className="col-span-2 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</div>}
      <motion.button whileTap={{ scale: 0.98 }} disabled={busy} className={clsx("btn col-span-2 text-white", kind === "receipt" ? "bg-emerald-500" : kind === "payment" ? "bg-rose-500" : "bg-sky-500")}>
        {busy ? <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : kind === "contra" ? <ArrowLeftRight className="size-4" /> : kind === "receipt" ? <Plus className="size-4" /> : <Minus className="size-4" />} Post entry
      </motion.button>
    </form>
  );
}
