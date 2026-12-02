const inrFmt = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const inr0 = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const numFmt = new Intl.NumberFormat("en-IN");

export const inr = (v: unknown) => inrFmt.format(Number(v) || 0);
export const num = (v: unknown) => numFmt.format(Number(v) || 0);
/** ₹1.2 Cr / ₹4.5 L / ₹12,300 */
export function inrShort(v: unknown) {
  const n = Number(v) || 0;
  const a = Math.abs(n);
  if (a >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `₹${(n / 1e5).toFixed(2)} L`;
  return inr0.format(n);
}

type TsLike = { toDate?: () => Date; seconds?: number } | Date | string | number | null | undefined;
export function toDate(v: TsLike): Date | null {
  if (!v) return null;
  if (v instanceof Date) return v;
  if (typeof v === "object" && typeof v.toDate === "function") return v.toDate();
  if (typeof v === "object" && typeof v.seconds === "number") return new Date(v.seconds * 1000);
  if (typeof v === "string") return isNaN(Date.parse(v)) ? null : new Date(v);
  if (typeof v === "number") return new Date(v);
  return null;
}
export const fmtDate = (v: TsLike) => {
  const d = toDate(v);
  return d ? d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
};
export const fmtDateTime = (v: TsLike) => {
  const d = toDate(v);
  return d ? d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
};
export const monthLabel = (k: string) => {
  const [y, m] = k.split("-").map(Number);
  return y ? new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "short", year: "2-digit" }) : k;
};

/** Excel serial date (NeoSoft raw tables) → readable date, else null. */
export function excelSerial(v: unknown): string | null {
  if (typeof v !== "number" || v < 30000 || v > 60000) return null;
  const d = new Date(Math.round((v - 25569) * 864e5));
  const hasTime = v % 1 !== 0;
  return hasTime
    ? d.toLocaleString("en-IN", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("en-IN", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric" });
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

export const todayKey = () => new Date().toISOString().slice(0, 10);
