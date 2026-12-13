const inrFmt = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const inr0 = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const numFmt = new Intl.NumberFormat("en-IN");
const pad2 = (n: number) => String(n).padStart(2, "0");

export const inr = (v: unknown) => inrFmt.format(Number(v) || 0);
export const num = (v: unknown) => numFmt.format(Number(v) || 0);
/** Complete INR amount without L / Cr compact suffixes. */
export function inrShort(v: unknown) {
  return inr0.format(Number(v) || 0);
}

type TsLike = { toDate?: () => Date; seconds?: number } | Date | string | number | null | undefined;
export function toDate(v: TsLike): Date | null {
  if (!v) return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  if (typeof v === "object" && typeof v.toDate === "function") return v.toDate();
  if (typeof v === "object" && typeof v.seconds === "number") return new Date(v.seconds * 1000);
  if (typeof v === "string") {
    const isoDay = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim());
    if (isoDay) return new Date(Number(isoDay[1]), Number(isoDay[2]) - 1, Number(isoDay[3]));
    return isNaN(Date.parse(v)) ? null : new Date(v);
  }
  if (typeof v === "number") return new Date(v);
  return null;
}

const fmtDateParts = (d: Date, utc = false) => {
  const dd = pad2(utc ? d.getUTCDate() : d.getDate());
  const mm = pad2((utc ? d.getUTCMonth() : d.getMonth()) + 1);
  const yy = pad2((utc ? d.getUTCFullYear() : d.getFullYear()) % 100);
  return `${dd}/${mm}/${yy}`;
};

export const fmtDate = (v: TsLike) => {
  const d = toDate(v);
  return d ? fmtDateParts(d) : "—";
};
export const fmtDateTime = (v: TsLike) => {
  const d = toDate(v);
  if (!d) return "—";
  return `${fmtDateParts(d)}, ${d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`;
};
export const monthLabel = (k: string) => {
  const [y, m] = k.split("-").map(Number);
  return y ? new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "short", year: "2-digit" }) : k;
};

/** Formats expiry labels (e.g. "10/2027", "10/27", Date/Timestamp) to universal MM/YY. */
export function fmtExpiry(v: unknown, fallbackDate?: TsLike): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (s) {
    const m = /^(\d{1,2})\s*[/-]\s*(\d{2,4})$/.exec(s);
    if (m) {
      const mo = Number(m[1]);
      if (mo >= 1 && mo <= 12) return `${pad2(mo)}/${m[2].slice(-2).padStart(2, "0")}`;
    }
    const isoM = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(s);
    if (isoM) return `${isoM[2]}/${isoM[1].slice(-2)}`;
    const digits = s.replace(/\D/g, "");
    if (digits.length === 4 || digits.length === 6) {
      const mo = Number(digits.slice(0, 2));
      if (mo >= 1 && mo <= 12) return `${pad2(mo)}/${digits.slice(-2)}`;
    }
  }
  const d = toDate(fallbackDate ?? (typeof v === "object" ? (v as TsLike) : null));
  return d ? `${pad2(d.getMonth() + 1)}/${pad2(d.getFullYear() % 100)}` : s || "—";
}

function validCalendarDate(y: number, m: number, d: number): Date | null {
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? dt : null;
}

const expandTwoDigitYear = (yy: number) => (yy <= (new Date().getFullYear() % 100) + 25 ? 2000 + yy : 1900 + yy);

/**
 * Parses typed/pasted dates such as "12022026" (DDMMYYYY), "12/02/2026",
 * "12/02/26", "2026-02-12", or (when allowSixDigits) "120226".
 */
export function parseSmartDate(raw: string, allowSixDigits = false): { iso: string; display: string; date: Date } | null {
  const s = raw.trim();
  if (!s) return null;
  let dt: Date | null = null;
  const digitsOnly = /^\d+$/.test(s) ? s : "";
  if (digitsOnly.length === 8) {
    dt = validCalendarDate(Number(digitsOnly.slice(4, 8)), Number(digitsOnly.slice(2, 4)), Number(digitsOnly.slice(0, 2)));
  } else if (allowSixDigits && digitsOnly.length === 6) {
    dt = validCalendarDate(expandTwoDigitYear(Number(digitsOnly.slice(4, 6))), Number(digitsOnly.slice(2, 4)), Number(digitsOnly.slice(0, 2)));
  } else {
    const isoM = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
    if (isoM) {
      dt = validCalendarDate(Number(isoM[1]), Number(isoM[2]), Number(isoM[3]));
    } else {
      const dmy = /^(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{2}|\d{4})$/.exec(s);
      if (dmy) {
        const yRaw = Number(dmy[3]);
        const y = dmy[3].length === 2 ? expandTwoDigitYear(yRaw) : yRaw;
        dt = validCalendarDate(y, Number(dmy[2]), Number(dmy[1]));
      }
    }
  }
  if (!dt) return null;
  return {
    iso: `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`,
    display: fmtDateParts(dt),
    date: dt,
  };
}

/** Excel serial date (NeoSoft raw tables) → readable date, else null. */
export function excelSerial(v: unknown): string | null {
  if (typeof v !== "number" || v < 30000 || v > 60000) return null;
  const d = new Date(Math.round((v - 25569) * 864e5));
  const hasTime = v % 1 !== 0;
  if (!hasTime) return fmtDateParts(d, true);
  return `${fmtDateParts(d, true)}, ${d.toLocaleTimeString("en-IN", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" })}`;
}

export const initials = (name: string) =>
  name.replace(/^dr\.?\s*/i, "").trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";

export function downloadCsv(filename: string, rows: Record<string, unknown>[], columns?: { key: string; label: string }[]) {
  const cols = columns ?? Object.keys(rows[0] ?? {}).map((k) => ({ key: k, label: k }));
  const esc = (v: unknown) => {
    const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.map((c) => esc(c.label)).join(","), ...rows.map((r) => cols.map((c) => esc(r[c.key])).join(","))].join("\n");
  const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename.endsWith(".csv") ? filename : `${filename}.csv` });
  a.click();
  URL.revokeObjectURL(url);
}

const xmlEsc = (v: unknown) =>
  String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Exports an Excel-compatible SpreadsheetML workbook (.xls). */
export function downloadExcel(
  filename: string,
  sheetTitle: string,
  rows: Record<string, unknown>[],
  columns?: { key: string; label: string; type?: string }[],
) {
  const cols = columns ?? Object.keys(rows[0] ?? {}).map((k) => ({ key: k, label: k }));
  const head = cols.map((c) => `<Cell ss:StyleID="hdr"><Data ss:Type="String">${xmlEsc(c.label)}</Data></Cell>`).join("");
  const body = rows.map((r) => {
    const cells = cols.map((c) => {
      const raw = r[c.key];
      const isNum = typeof raw === "number" && Number.isFinite(raw);
      return isNum
        ? `<Cell><Data ss:Type="Number">${raw}</Data></Cell>`
        : `<Cell><Data ss:Type="String">${xmlEsc(raw == null ? "" : raw)}</Data></Cell>`;
    }).join("");
    return `<Row>${cells}</Row>`;
  }).join("");
  const xml = `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Styles><Style ss:ID="hdr"><Font ss:Bold="1"/><Interior ss:Color="#E2E8F0" ss:Pattern="Solid"/></Style></Styles>
<Worksheet ss:Name="${xmlEsc(sheetTitle.slice(0, 31) || "Sheet1")}"><Table><Row>${head}</Row>${body}</Table></Worksheet></Workbook>`;
  const url = URL.createObjectURL(new Blob([xml], { type: "application/vnd.ms-excel;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename.endsWith(".xls") ? filename : `${filename}.xls` });
  a.click();
  URL.revokeObjectURL(url);
}

/** Opens a print-ready A4 PDF view with summary cards and optional data table. */
export function printPdfReport(opts: {
  title: string;
  subtitle?: string;
  summary?: Array<{ label: string; value: string }>;
  columns?: Array<{ key: string; label: string; align?: "right" }>;
  rows?: Array<Record<string, string>>;
}) {
  const win = window.open("", "_blank");
  if (!win) throw new Error("Allow pop-ups to export PDF.");
  const sumHtml = (opts.summary ?? []).length
    ? `<div class="cards">${opts.summary!.map((s) => `<div class="card"><div class="lbl">${xmlEsc(s.label)}</div><div class="val">${xmlEsc(s.value)}</div></div>`).join("")}</div>`
    : "";
  const tableHtml = opts.columns?.length && opts.rows
    ? `<table><thead><tr>${opts.columns.map((c) => `<th class="${c.align === "right" ? "r" : ""}">${xmlEsc(c.label)}</th>`).join("")}</tr></thead><tbody>${opts.rows.map((r) => `<tr>${opts.columns!.map((c) => `<td class="${c.align === "right" ? "r" : ""}">${xmlEsc(r[c.key] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody></table>`
    : "";
  win.document.open();
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${xmlEsc(opts.title)}</title>
<style>
@page{size:A4 landscape;margin:10mm}
*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#0f172a;margin:0;padding:16px}
h1{margin:0;font-size:18px;color:#0c4a6e}.sub{color:#475569;margin-bottom:12px;font-size:12px}
.cards{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:14px}
.card{border:1px solid #cbd5e1;border-radius:8px;padding:8px 14px;background:#f8fafc;min-width:140px}
.lbl{font-size:10px;text-transform:uppercase;color:#64748b;font-weight:bold}.val{font-size:15px;font-weight:bold;margin-top:2px}
table{width:100%;border-collapse:collapse}th{background:#f1f5f9;border-bottom:1.5px solid #94a3b8;padding:6px;text-align:left;font-size:10.5px}
td{border-bottom:1px solid #e2e8f0;padding:5px 6px}th.r,td.r{text-align:right}
</style></head><body><h1>MEDIPORT PHARMA PVT. LTD. · ${xmlEsc(opts.title)}</h1>${opts.subtitle ? `<div class="sub">${xmlEsc(opts.subtitle)}</div>` : ""}${sumHtml}${tableHtml}
<script>setTimeout(()=>window.print(),200);</script></body></html>`);
  win.document.close();
}

export const todayKey = () => new Date().toISOString().slice(0, 10);

export function whatsappUrl(mobile: unknown, text: string): string {
  const digits = String(mobile ?? "").replace(/\D/g, "");
  const phone = digits.length === 10 ? `91${digits}` : digits;
  const q = encodeURIComponent(text);
  return phone ? `https://wa.me/${phone}?text=${q}` : `https://wa.me/?text=${q}`;
}

export function buildPaymentWhatsAppText(opts: {
  partyName: string;
  amount: number;
  date?: unknown;
  mode?: string;
  reference?: string;
  bills?: Array<{ billNo: string; amount: number }>;
  pending?: boolean;
  isSupplier?: boolean;
  remainingOutstanding?: number;
}) {
  const statusLine = opts.pending
    ? (opts.isSupplier ? "⏳ *Payment Submitted (Pending Approval)*" : "⏳ *Receipt Recorded (Pending Admin Approval)*")
    : (opts.isSupplier ? "✅ *Payment Confirmed*" : "✅ *Payment Receipt Confirmed*");
  const lines = [
    "*MEDIPORT PHARMA PVT. LTD.*",
    statusLine,
    "────────────────────",
    `${opts.isSupplier ? "Supplier" : "Party"}: *${opts.partyName}*`,
    `Date: ${fmtDate(opts.date ?? new Date())}`,
    `Amount: *${inr(opts.amount)}*`,
    opts.mode ? `Mode: ${opts.mode}${opts.reference ? ` (Ref: ${opts.reference})` : ""}` : "",
    opts.bills?.length
      ? `Settled Bills:\n${opts.bills.map((b) => `• ${b.billNo} — ${inr(b.amount)}`).join("\n")}`
      : "",
    opts.remainingOutstanding !== undefined
      ? `${opts.isSupplier ? "Balance Payable" : "Current Outstanding"}: *${inr(Math.max(0, opts.remainingOutstanding))}*`
      : "",
    "────────────────────",
    "Thank you!",
  ];
  return lines.filter(Boolean).join("\n");
}
