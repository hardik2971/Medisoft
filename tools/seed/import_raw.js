/**
 * Full backup import: every sheet of the NeoSoft Excel exports → Firestore, row for row,
 * for the Admin Panel "Data Explorer".
 *
 *   $env:GOOGLE_APPLICATION_CREDENTIALS="..\..\secret\neosoftmedicalinventory-firebase.json"
 *   node --max-old-space-size=6144 import_raw.js                      # both default files
 *   node --max-old-space-size=6144 import_raw.js --only MEDI202627     # one database
 *
 * Layout
 *   rawDatabases/{dbId}                 name, file, tables, rows, importedAt
 *   rawTables/{dbId}__{table}           db, table, rows, columns[{name,type,length,nullable,key}]
 *   rawTables/{dbId}__{table}/rows/{r000001}   the row (+ _i index for ordering)
 *
 * Credentials are masked: columns named *PWD* / *PASSWORD*, encrypted Table_1 values and
 * parameter rows whose code mentions a password. Everything else is stored as-is.
 * Firestore rules restrict these collections to admins.
 */
const path = require("path");
const XLSX = require("xlsx");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

const args = process.argv.slice(2);
const only = (() => { const i = args.indexOf("--only"); return i >= 0 ? args[i + 1] : null; })();
const root = path.resolve(__dirname, "../..");
const FILES = [
  { id: "NeoSoftMaster", name: "NeoSoft Master DB", file: "NeoSoftMedicalInventoryMaster_db_Tables.xlsx", skip: ["Tables"] },
  { id: "MEDI202627", name: "Mediport Pharma FY 2026-27", file: "MEDI202627.xlsx", skip: ["Summary"] },
].filter((f) => !only || f.id === only);

initializeApp();
const db = getFirestore();
const MASK = "••••••";
const isSecretCol = (c) => /(pwd|password|passwd)/i.test(c) && !/date/i.test(c);
const safeKey = (k, i) => (String(k ?? "").trim() || `Column${i + 1}`).replace(/[.\/\[\]*`~]/g, "_");
const pad = (n) => "r" + String(n).padStart(6, "0");

function clean(table, row) {
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (v === null || v === undefined || v === "") continue;
    out[k] = isSecretCol(k) || table === "Table_1" && /^Column\d/.test(k) ? MASK : v;
  }
  const code = String(out.Code ?? out.ParameterCode ?? out.Name ?? out.ParameterName ?? "");
  if (/password/i.test(code)) {
    if ("Value" in out) out.Value = MASK;
    if ("StrValue" in out) out.StrValue = MASK;
  }
  return out;
}

(async () => {
  const writer = db.bulkWriter();
  let written = 0;
  writer.onWriteResult(() => { if (++written % 5000 === 0) console.log(`    … ${written} rows written`); });

  for (const f of FILES) {
    const t0 = Date.now();
    console.log(`\n=== ${f.name} (${f.file})`);
    const wb = XLSX.readFile(path.join(root, f.file), { dense: true });

    // Column schema (master file has a "Columns" sheet with SQL types).
    const schema = new Map();
    if (wb.Sheets.Columns) {
      for (const c of XLSX.utils.sheet_to_json(wb.Sheets.Columns, { defval: null })) {
        if (!schema.has(c.Table)) schema.set(c.Table, []);
        schema.get(c.Table).push({ name: c.Column, type: c.Type, length: c.Length, nullable: c.Nullable === "YES", key: c.Key || "", identity: c.Identity === "YES" });
      }
    }

    let tables = 0, rows = 0;
    for (const sheetName of wb.SheetNames) {
      if (f.skip.includes(sheetName)) continue;
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: null, raw: true });
      const header = (aoa[0] || []).map(safeKey);
      const data = aoa.slice(1).filter((r) => r.some((v) => v !== null && v !== ""));
      const id = `${f.id}__${sheetName}`;
      const cols = schema.get(sheetName) || header.map((h) => ({ name: h }));
      await db.doc(`rawTables/${id}`).set({
        db: f.id, dbName: f.name, table: sheetName, rows: data.length, columnCount: header.length,
        columns: cols.map((c) => ({ ...c, secret: isSecretCol(c.name) })), header,
        importedAt: FieldValue.serverTimestamp(),
      });
      data.forEach((arr, i) => {
        const obj = {};
        header.forEach((h, j) => (obj[h] = arr[j]));
        writer.set(db.doc(`rawTables/${id}/rows/${pad(i + 1)}`), { _i: i + 1, ...clean(sheetName, obj) });
      });
      tables++;
      rows += data.length;
      console.log(`  ${sheetName.padEnd(32)} ${String(data.length).padStart(6)} rows  ${header.length} cols`);
      await writer.flush();
    }
    await db.doc(`rawDatabases/${f.id}`).set({ name: f.name, file: f.file, tables, rows, importedAt: FieldValue.serverTimestamp() });
    console.log(`  → ${tables} tables, ${rows} rows in ${Math.round((Date.now() - t0) / 1000)}s`);
  }
  await writer.close();
  console.log(`\nDone. ${written} rows written.`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
