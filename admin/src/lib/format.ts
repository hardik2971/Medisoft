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

const inr2Fmt = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmtDateDash = (v: unknown) => {
  const d = toDate(v as TsLike);
  if (!d) return "—";
  return `${pad2(d.getDate())}-${pad2(d.getMonth() + 1)}-${d.getFullYear()}`;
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

/** Downloads any object/array as pretty JSON (e.g. Govt GSTR-1 JSON). */
export function downloadJson(filename: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename.endsWith(".json") ? filename : `${filename}.json` });
  a.click();
  URL.revokeObjectURL(url);
}

/** Exports an Excel-compatible SpreadsheetML workbook (.xls), preserving group/subtotal/highlight rows when present. */
export function downloadExcel(
  filename: string,
  sheetTitle: string,
  rows: Record<string, unknown>[],
  columns?: { key: string; label: string; type?: string }[],
) {
  const cols = columns ?? Object.keys(rows[0] ?? {}).map((k) => ({ key: k, label: k }));
  const head = cols.map((c) => `<Cell ss:StyleID="hdr"><Data ss:Type="String">${xmlEsc(c.label)}</Data></Cell>`).join("");
  const body = rows.map((r) => {
    const kind = String(r._kind ?? "row");
    const hl = String(r._highlight ?? "");
    if (kind === "group" || kind === "sub") {
      const styleId = kind === "group" ? "grp" : "sub";
      return `<Row><Cell ss:StyleID="${styleId}" ss:MergeAcross="${Math.max(0, cols.length - 1)}"><Data ss:Type="String">${xmlEsc(r._groupTitle ?? "")}</Data></Cell></Row>`;
    }
    const styleAttr =
      kind === "grand" ? ` ss:StyleID="tot"`
      : kind === "subtotal" ? ` ss:StyleID="subtot"`
      : hl === "yellow" ? ` ss:StyleID="hlYellow"`
      : hl === "red" ? ` ss:StyleID="hlRed"`
      : "";
    const cells = cols.map((c) => {
      const raw = r[c.key];
      const isNum = typeof raw === "number" && Number.isFinite(raw);
      return isNum
        ? `<Cell${styleAttr}><Data ss:Type="Number">${raw}</Data></Cell>`
        : `<Cell${styleAttr}><Data ss:Type="String">${xmlEsc(raw == null ? "" : raw)}</Data></Cell>`;
    }).join("");
    return `<Row>${cells}</Row>`;
  }).join("");
  const xml = `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Styles>
<Style ss:ID="hdr"><Font ss:Bold="1"/><Interior ss:Color="#E2E8F0" ss:Pattern="Solid"/></Style>
<Style ss:ID="grp"><Font ss:Bold="1" ss:Color="#0C4A6E"/><Interior ss:Color="#E0F2FE" ss:Pattern="Solid"/></Style>
<Style ss:ID="sub"><Font ss:Bold="1"/><Interior ss:Color="#FEF3C7" ss:Pattern="Solid"/></Style>
<Style ss:ID="subtot"><Font ss:Bold="1"/><Interior ss:Color="#F1F5F9" ss:Pattern="Solid"/></Style>
<Style ss:ID="tot"><Font ss:Bold="1"/><Interior ss:Color="#CBD5E1" ss:Pattern="Solid"/></Style>
<Style ss:ID="hlYellow"><Interior ss:Color="#FEF08A" ss:Pattern="Solid"/></Style>
<Style ss:ID="hlRed"><Interior ss:Color="#FECACA" ss:Pattern="Solid"/></Style>
</Styles>
<Worksheet ss:Name="${xmlEsc(sheetTitle.slice(0, 31) || "Sheet1")}"><Table><Row>${head}</Row>${body}</Table></Worksheet></Workbook>`;
  const url = URL.createObjectURL(new Blob([xml], { type: "application/vnd.ms-excel;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename.endsWith(".xls") ? filename : `${filename}.xls` });
  a.click();
  URL.revokeObjectURL(url);
}

/** Opens a print-ready A4 PDF view with summary cards, grouped/highlighted rows, or two-sided T-accounts. */
export function printPdfReport(opts: {
  title: string;
  subtitle?: string;
  headerMeta?: Array<{ label: string; value: string }>;
  summary?: Array<{ label: string; value: string }>;
  columns?: Array<{ key: string; label: string; align?: "right" }>;
  rows?: Array<Record<string, unknown>>;
  tAccount?: {
    sections: Array<{
      title: string;
      leftTitle: string;
      rightTitle: string;
      leftRows: Array<{ label: string; amount: number; bold?: boolean }>;
      rightRows: Array<{ label: string; amount: number; bold?: boolean }>;
      leftTotal: number;
      rightTotal: number;
    }>;
  };
}) {
  const win = window.open("", "_blank");
  if (!win) throw new Error("Allow pop-ups to export PDF.");
  const metaHtml = (opts.headerMeta ?? []).length
    ? `<div class="meta">${opts.headerMeta!.map((m) => `<span><b>${xmlEsc(m.label)}:</b> ${xmlEsc(m.value)}</span>`).join("")}</div>`
    : "";
  const sumHtml = (opts.summary ?? []).length
    ? `<div class="cards">${opts.summary!.map((s) => `<div class="card"><div class="lbl">${xmlEsc(s.label)}</div><div class="val">${xmlEsc(s.value)}</div></div>`).join("")}</div>`
    : "";
  let bodyHtml = "";
  if (opts.tAccount?.sections?.length) {
    bodyHtml = opts.tAccount.sections.map((sec) => {
      const n = Math.max(sec.leftRows.length, sec.rightRows.length);
      const trs = Array.from({ length: n }, (_, i) => {
        const l = sec.leftRows[i];
        const r = sec.rightRows[i];
        return `<tr>
          <td class="${l?.bold ? "b" : ""}">${l ? xmlEsc(l.label) : ""}</td>
          <td class="r ${l?.bold ? "b" : ""}">${l ? xmlEsc(l.amount.toFixed(2)) : ""}</td>
          <td class="${r?.bold ? "b" : ""}">${r ? xmlEsc(r.label) : ""}</td>
          <td class="r ${r?.bold ? "b" : ""}">${r ? xmlEsc(r.amount.toFixed(2)) : ""}</td>
        </tr>`;
      }).join("");
      return `<h3 class="sec">${xmlEsc(sec.title)}</h3><table><thead><tr><th>${xmlEsc(sec.leftTitle)}</th><th class="r">Amount</th><th>${xmlEsc(sec.rightTitle)}</th><th class="r">Amount</th></tr></thead><tbody>${trs}<tr class="tot"><td class="b">Total</td><td class="r b">${sec.leftTotal.toFixed(2)}</td><td class="b">Total</td><td class="r b">${sec.rightTotal.toFixed(2)}</td></tr></tbody></table>`;
    }).join("");
  } else if (opts.columns?.length && opts.rows) {
    const colSpan = opts.columns.length;
    const bodyRows = opts.rows.map((r) => {
      if (r._kind === "group") return `<tr class="grp"><td colspan="${colSpan}">${xmlEsc(r._groupTitle ?? "")}</td></tr>`;
      if (r._kind === "sub") return `<tr class="sub"><td colspan="${colSpan}">${xmlEsc(r._groupTitle ?? r.description ?? r.accountName ?? "")}</td></tr>`;
      const cls = [
        r._kind === "subtotal" ? "subtot" : r._kind === "grand" ? "tot" : "",
        r._highlight === "yellow" ? "hly" : r._highlight === "red" ? "hlr" : "",
      ].filter(Boolean).join(" ");
      return `<tr class="${cls}">${opts.columns!.map((c) => `<td class="${c.align === "right" ? "r" : ""}">${xmlEsc(r[c.key] ?? "")}</td>`).join("")}</tr>`;
    }).join("");
    bodyHtml = `<table><thead><tr>${opts.columns.map((c) => `<th class="${c.align === "right" ? "r" : ""}">${xmlEsc(c.label)}</th>`).join("")}</tr></thead><tbody>${bodyRows}</tbody></table>`;
  }
  win.document.open();
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${xmlEsc(opts.title)}</title>
<style>
@page{size:A4 landscape;margin:10mm}
*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#0f172a;margin:0;padding:16px}
h1{margin:0;font-size:17px;color:#0c4a6e}.sub{color:#475569;margin-bottom:8px;font-size:11.5px}
.meta{display:flex;flex-wrap:wrap;gap:14px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:6px;padding:7px 12px;margin-bottom:10px;font-size:11px}
.cards{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:12px}
.card{border:1px solid #cbd5e1;border-radius:8px;padding:7px 12px;background:#f8fafc;min-width:130px}
.lbl{font-size:9.5px;text-transform:uppercase;color:#64748b;font-weight:bold}.val{font-size:14px;font-weight:bold;margin-top:2px}
h3.sec{margin:14px 0 6px;font-size:13px;color:#0c4a6e;text-transform:uppercase}
table{width:100%;border-collapse:collapse;margin-bottom:10px}th{background:#f1f5f9;border:1px solid #94a3b8;padding:5px 6px;text-align:left;font-size:10px}
td{border:1px solid #cbd5e1;padding:4px 6px}th.r,td.r{text-align:right}.b{font-weight:bold}
tr.grp td{background:#dbeafe;color:#1e3a8a;font-weight:bold;font-size:11px}
tr.sub td{background:#ffedd5;color:#7c2d12;font-weight:bold}
tr.subtot td{background:#f1f5f9;font-weight:bold}
tr.tot td{background:#cbd5e1;font-weight:bold}
tr.hly td{background:#fef08a}tr.hlr td{background:#fee2e2}
</style></head><body><h1>MEDIPORT PHARMA PVT. LTD. · ${xmlEsc(opts.title)}</h1>${opts.subtitle ? `<div class="sub">${xmlEsc(opts.subtitle)}</div>` : ""}${metaHtml}${sumHtml}${bodyHtml}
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
  const statusLine = opts.isSupplier
    ? (opts.pending ? "⏳ *Payment Submitted*" : "✅ *Payment Confirmed*")
    : "✅ *Payment Receipt Confirmed*";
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

export function buildInvoiceWhatsAppText(opts: {
  partyName: string;
  billNo: string;
  date?: unknown;
  itemCount?: number;
  total: number;
  outstanding?: number;
  companyName?: string;
}) {
  const lines = [
    `*${opts.companyName || "MEDIPORT PHARMA PVT. LTD."}*`,
    `🧾 *Tax Invoice: ${opts.billNo}*`,
    "────────────────────",
    `Party: *${opts.partyName}*`,
    `Date: ${fmtDate(opts.date ?? new Date())}`,
    opts.itemCount ? `Items: ${opts.itemCount}` : "",
    `Bill Amount: *${inr(Math.round(opts.total))}*`,
    opts.outstanding !== undefined
      ? `Total Outstanding: *${inr(Math.max(0, opts.outstanding))}*`
      : "",
    "────────────────────",
    "Thank you for your business!",
  ];
  return lines.filter(Boolean).join("\n");
}

export function buildOutstandingWhatsAppText(opts: {
  partyName: string;
  outstanding: number;
  bills?: Array<{ billNo: string; date?: unknown; due: number }>;
}) {
  const bal = inr2Fmt.format(Math.max(0, opts.outstanding));
  const lines: string[] = [
    "...OUTSTANDING PAYMENT REMINDER...",
    "",
    `Dear ${opts.partyName},`,
    "",
    `Your total Outstanding Balance as of ${fmtDateDash(new Date())} is ${bal}`,
  ];
  const bills = opts.bills ?? [];
  if (bills.length > 0) {
    lines.push("", "Pending Bills:");
    for (const b of bills) {
      const dueStr = Number.isInteger(b.due) ? b.due.toFixed(1) : b.due.toFixed(2);
      lines.push("-------------*-------------");
      lines.push(`Invoice No : ${b.billNo}`);
      lines.push(`Date : ${fmtDateDash(b.date)}`);
      lines.push(`Due Amount : ${dueStr}`);
    }
    lines.push("-------------*-------------");
  }
  lines.push(
    "",
    `Total pending Amount: ${bal} rs.`,
    "",
    "We kindly request you to clear the pending amount at the earliest.",
    "",
    "Thank you for your continued support.",
    "",
    "Regards,",
    "Mediport Pharma Pvt Ltd",
  );
  return lines.join("\n");
}
