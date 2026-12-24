/**
 * Cash Book & Bank Book import from NeoSoft FACB (MEDI202627.xlsx). Safe to re-run (merge writes).
 *
 *   FAPAR LDG 08 / 09  → cashBankAccounts/{code}   (CASH BOOK A/C, INDUSIND BANK … with opening balance)
 *   FAPAR other ledgers→ ledgers/{code}            (counter accounts: expenses, loans, capital …)
 *   FACB               → bookEntries/cb-{ID}       (book: cash | bank, type: receipt | payment)
 *   FACB on P&L expense ledgers (LDG 22) → expenses/cb-{ID} (Office Expense history, linked to the book entry)
 *
 *   node import_books.js [--excel ..\..\MEDI202627.xlsx] [--dry-run]
 */
const path = require("path");
const XLSX = require("xlsx");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, Timestamp, FieldValue } = require("firebase-admin/firestore");

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : true) : d; };
const excelPath = arg("excel", path.resolve(__dirname, "../../MEDI202627.xlsx"));
const dryRun = !!arg("dry-run", false);

initializeApp();
const db = getFirestore();
const s = (v) => (v == null ? "" : String(v).trim());
const n = (v) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const r2 = (x) => Math.round(x * 100) / 100;
const slug = (v) => s(v).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
const title = (t) => s(t).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const IST = 5.5 * 3600e3;
const serialToDate = (v) => (typeof v === "number" && v > 0 ? new Date(Math.round((Math.floor(v) - 25569) * 864e5) + 12 * 3600e3 - IST) : null);
const dayKey = (v) => new Date(Math.round((Math.floor(v) - 25569) * 864e5)).toISOString().slice(0, 10);

console.log(`Reading ${excelPath} …`);
const wb = XLSX.readFile(excelPath, { dense: true, sheets: ["FACB", "FAPAR", "ACCOHEAD"] });
const sheet = (name) => (wb.Sheets[name] ? XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: null }) : []);
const writer = db.bulkWriter();
let writes = 0;
const put = (ref, data) => { writes++; if (!dryRun) writer.set(ref, data, { merge: true }); };

(async () => {
  const groups = new Map(sheet("ACCOHEAD").map((a) => [s(a.LDG_CODE), title(a.LDG_NAME)]));
  const par = sheet("FAPAR");
  const acct = new Map(par.map((r) => [s(r.PARTY_CODE), r]));
  const kindOf = (ldg) => (ldg === "07" ? "party" : ldg === "11" ? "supplier" : ldg === "22" ? "expense" : ldg === "08" ? "cash" : ldg === "09" ? "bank" : "ledger");

  // ---------------------------------------------------------------- cash & bank accounts
  const books = par.filter((r) => ["08", "09"].includes(s(r.LDG_CODE)));
  for (const r of books) {
    const bal = (v, cd) => r2(s(cd) === "C" ? -n(v) : n(v)); // Dr = positive (money in hand / at bank)
    put(db.doc(`cashBankAccounts/${s(r.PARTY_CODE)}`), {
      name: title(r.PARTY_NAME).replace(/A\/c/i, "A/c"), book: s(r.LDG_CODE) === "08" ? "cash" : "bank",
      openingBalance: bal(r.OPEN_BAL, r.C_D), neoClosing: bal(r.CURR_BAL, r.CC_DD),
      accountNo: s(r.BankAccNo), ifsc: s(r.BankIFSCCode), isDefault: true, active: true, source: "NeoSoft FAPAR", updatedAt: FieldValue.serverTimestamp(),
    });
  }
  console.log(`  cash/bank accounts: ${books.map((b) => b.PARTY_NAME).join(", ")}`);

  // ---------------------------------------------------------------- other ledgers (counter accounts)
  let ledgers = 0;
  for (const r of par) {
    const ldg = s(r.LDG_CODE);
    if (["07", "11", "08", "09"].includes(ldg)) continue;
    put(db.doc(`ledgers/${s(r.PARTY_CODE)}`), { name: s(r.PARTY_NAME), groupCode: ldg, group: groups.get(ldg) || ldg, kind: kindOf(ldg), active: true });
    ledgers++;
  }
  console.log(`  ledgers: ${ledgers}`);

  // ---------------------------------------------------------------- expense categories by name
  const catSnap = await db.collection("expenseCategories").get();
  const cats = new Map(catSnap.docs.map((d) => [slug(d.data().name), { id: d.id, name: d.data().name }]));
  const catFor = (name) => {
    const k = slug(name);
    if (!cats.has(k)) { cats.set(k, { id: k, name: title(name) }); put(db.doc(`expenseCategories/${k}`), { name: title(name), order: 50, active: true }); }
    return cats.get(k);
  };

  // ---------------------------------------------------------------- vouchers
  const tot = { cash: { receipt: 0, payment: 0 }, bank: { receipt: 0, payment: 0 } };
  let exp = 0;
  for (const r of sheet("FACB")) {
    const book = s(r.CB_CODE) === "CS" ? "cash" : "bank";
    const type = s(r.TRANSACTION_TYPE) === "R" ? "receipt" : "payment";
    const a = acct.get(s(r.PARTY_CODE)) || {};
    const ldg = s(a.LDG_CODE);
    const amount = r2(n(r.AMOUNT));
    const vd = n(r.VOUCH_DATE) || n(r.INV_DATE);
    const dk = dayKey(vd);
    const fy = (() => { const y = Number(dk.slice(0, 4)), m = Number(dk.slice(5, 7)); const sy = m >= 4 ? y : y - 1; return `FY${sy}-${String(sy + 1).slice(-2)}`; })();
    const bookAcc = book === "cash" ? "CASHBOOKAC" : s(r.BANK_CODE) && s(r.BANK_CODE) !== "CASHBOOKAC" ? s(r.BANK_CODE) : "NKFH843Q21";
    tot[book][type] += amount;
    const kind = kindOf(ldg);
    const date = Timestamp.fromDate(serialToDate(vd));
    const entry = {
      book, accountBookId: bookAcc, type, amount, date, dateKey: dk, monthKey: dk.slice(0, 7), fyCode: fy,
      voucherNo: `${s(r.VOUCH_TYPE)}-${s(r.VOUCH_NO)}`, accountKind: kind, accountId: s(r.PARTY_CODE), accountName: s(a.PARTY_NAME) || s(r.PARTY_CODE),
      accountGroup: groups.get(ldg) || "", narration: s(r.NARRATION), chequeNo: s(r.CHEQUE_NO), bankName: s(r.BANK_NAME),
      mode: book === "cash" ? "Cash" : s(r.CHEQUE_NO).toUpperCase().replace(/[^A-Z]/g, "").slice(0, 8) || "Bank",
      source: "NeoSoft FACB", createdBy: s(r.UserName), createdAt: date,
    };
    if (kind === "expense") {
      const c = catFor(a.PARTY_NAME);
      entry.expenseId = `cb-${s(r.ID)}`;
      put(db.doc(`expenses/cb-${s(r.ID)}`), {
        type: type === "receipt" ? "in" : "out", amount, categoryId: c.id, categoryName: c.name, date, dateKey: dk, monthKey: dk.slice(0, 7), fyCode: fy,
        mode: book === "cash" ? "Cash" : "Bank", paidTo: "", note: s(r.NARRATION), bookEntryId: `cb-${s(r.ID)}`,
        createdBy: "neosoft", createdByName: "NeoSoft", createdAt: date, source: "NeoSoft FACB",
      });
      exp++;
    }
    put(db.doc(`bookEntries/cb-${s(r.ID)}`), entry);
  }
  const fmt = (x) => r2(x).toLocaleString("en-IN");
  console.log(`  cash book: receipts ${fmt(tot.cash.receipt)} · payments ${fmt(tot.cash.payment)}`);
  console.log(`  bank book: receipts ${fmt(tot.bank.receipt)} · payments ${fmt(tot.bank.payment)}`);
  console.log(`  office-expense entries linked: ${exp}`);
  await writer.close();
  console.log(`${dryRun ? "[dry-run] " : ""}done — ${writes} writes`);
})().catch((e) => { console.error(e); process.exit(1); });
